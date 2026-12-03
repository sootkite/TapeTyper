// SPDX-License-Identifier: GPL-3.0-or-later
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session } from 'electron';
import { rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { importPath } from './importFile.ts';
import { errorLine } from './parse.ts';
import { exportFileName, removeLeftoverPrintFiles, resolveDataPaths } from './paths.ts';
import { encodePng } from './png.ts';
import { MSG, Printer, printRefusal } from './printer.ts';
import { Ptouch, commandFor, locatePtouch } from './ptouch.ts';
import { LIST_EXT } from './lists.ts';
import { ListSession, type DialogPick } from './session.ts';
import { WINDOW_DEFAULT, WINDOW_MIN, placeWindow } from './windowState.ts';
import type { AppInfo, ExportResult, ImportResult, ListOpenResult, ListSaveAsResult, ListsStart, PrintReply } from '../shared/api.ts';
import type { Bitmap, PrinterState } from '../shared/types.ts';

// Must run before the app is ready: nothing may be written to %APPDATA%.
// Packaged: next to TapeTyper.exe. Dev: the project folder (the exe there is inside
// node_modules). TAPETYPER_APP_DIR overrides it in dev only, to try the read-only fallback.
const appDir = app.isPackaged
  ? dirname(app.getPath('exe'))
  : process.env.TAPETYPER_APP_DIR || app.getAppPath();
const paths = resolveDataPaths(appDir, app.getPath('temp'));
app.setPath('userData', paths.userData);
app.setPath('sessionData', paths.userData);
app.setPath('crashDumps', join(paths.userData, 'Crashpad'));

// Single instance (plan section 2): a second launch focuses the existing window, so two
// instances can never overwrite each other's tapetyper.json. The lock lives in userData.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Lists (v0.32.0, plan section 4): tapetyper.json keeps the app state; every list is a
// `.tapetyper` file, the Scratchpad in `Lists` next to the exe (session.ts).
const lists = new ListSession({ appDir: paths.appDir, readOnly: paths.readOnly, argv: process.argv, onTitle: (name) => showTitle(name) });

let win: BrowserWindow | null = null;

app.on('second-instance', (_e, argv, workingDirectory) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  // A second launch with a list file (double-click, a drop on the exe) opens it here.
  const file = lists.secondLaunch(argv, workingDirectory);
  if (file) win.webContents.send('lists:file', file);
});

function createWindow(): void {
  // The size and place it had when it last closed (v0.37.0), if that still lies on a screen.
  const saved = lists.savedWindow();
  const place = placeWindow(saved, screen.getAllDisplays().map((d) => d.workArea));
  win = new BrowserWindow({
    ...(place ?? WINDOW_DEFAULT),
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    title: `TapeTyper ${app.getVersion()}`,
    // The packaged exe carries the app icon; in dev the window takes it from assets/. On
    // Windows the .ico, so the title bar gets the 16 px drawing instead of the 256 px PNG
    // shrunk by Windows (its cut marks turned into stray pixels).
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), 'assets', 'icon', process.platform === 'win32' ? 'tapetyper.ico' : 'tapetyper-256.png') }),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f3f2ee',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  if (app.isPackaged) win.removeMenu();
  win.once('ready-to-show', () => {
    if (place && saved?.maximized) win?.maximize();
    win?.show();
  });
  // Kept in tapetyper.json (written with the rest when the app quits): the size before
  // maximising or minimising, and whether it was maximised.
  win.on('close', () => {
    if (win) lists.saveWindow({ ...win.getNormalBounds(), maximized: win.isMaximized() });
  });
  win.on('closed', () => { win = null; });
  // A file dropped outside the drop handling must never replace the app with the file.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // The window title carries the version (plan section 2); the page's <title> must not replace it.
  win.on('page-title-updated', (e) => e.preventDefault());
  // Nor may anything open a new window (links, window.open).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

function isBitmap(b: unknown): b is Bitmap {
  if (!b || typeof b !== 'object') return false;
  const { width, height, px } = b as Bitmap;
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && px instanceof Uint8Array && px.length === width * height;
}

ipcMain.handle('app:info', (): AppInfo => ({ readOnlyFolder: paths.readOnly, version: app.getVersion() }));

/** The window title: the list's name and the version (plan section 2). */
function showTitle(name: string): void {
  if (win && !win.isDestroyed()) win.setTitle(`${name} – TapeTyper ${app.getVersion()}`);
}

/**
 * check:app only (never in the packaged app): TAPETYPER_TEST_FAIL=start makes the window's start
 * fail, =main throws an error nothing catches in this process 2 s after start (v0.36.2).
 */
const testFail = !app.isPackaged ? process.env.TAPETYPER_TEST_FAIL : undefined;

ipcMain.handle('lists:start', (): ListsStart => {
  if (testFail === 'start') throw new Error('test: the start failed');
  return lists.start();
});
ipcMain.on('lists:save', (_e, path: unknown, file: unknown) => lists.save(path, file));
ipcMain.on('app:tapeDots', (_e, tapeDots: unknown) => lists.saveTapeDots(tapeDots));

const LIST_FILTER = [{ name: 'TapeTyper lists', extensions: [LIST_EXT.slice(1)] }];

/**
 * check:app only (never in the packaged app): the open and save dialogs (lists, Export PNG)
 * cannot be driven, so TAPETYPER_TEST_DIALOG names a file whose content is the path a dialog
 * returns ('' = Cancel).
 */
function testDialog(): DialogPick | null {
  const f = !app.isPackaged ? process.env.TAPETYPER_TEST_DIALOG : undefined;
  if (!f) return null;
  const path = existsSync(f) ? readFileSync(f, 'utf8').trim() : '';
  return { canceled: !path, path };
}

ipcMain.handle('lists:open', async (_e, path: unknown): Promise<ListOpenResult> => {
  if (typeof path === 'string' && path) return lists.open(path);
  const opts: Electron.OpenDialogOptions = { title: 'Open list', defaultPath: lists.startFolder(), filters: LIST_FILTER, properties: ['openFile'] };
  const t = testDialog();
  const res = t ? { canceled: t.canceled, filePaths: [t.path] } : win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  return lists.open(res.filePaths[0]);
});

ipcMain.handle('lists:scratchpad', (): ListOpenResult => lists.scratchpad());

/** The save dialog for Save list as…, suggesting `defaultPath`. */
async function pickListFile(defaultPath: string, title = 'Save list as'): Promise<DialogPick> {
  const t = testDialog();
  if (t) return t;
  const opts: Electron.SaveDialogOptions = { title, defaultPath, filters: LIST_FILTER };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return { canceled: res.canceled || !res.filePath, path: res.filePath ?? '' };
}

ipcMain.handle('lists:saveAs', (_e, raw: unknown): Promise<ListSaveAsResult> => lists.saveAs(raw, pickListFile));
ipcMain.handle('lists:new', (_e, raw: unknown): Promise<ListOpenResult> => lists.newList(raw, (p) => pickListFile(p, 'New list')));

/**
 * An error nothing caught in this process (v0.36.2; left open from the code review of v0.8.1).
 * Pending saves are written, and the user is told once, in plain words, with the error for a
 * report. The app keeps running, as Electron's own default does: most such errors break one
 * action, not the app.
 */
let mainErrorShown = false;
function onMainError(err: unknown): void {
  console.error(err);
  try { flushStore(); } catch { /* the error may be in saving itself */ }
  if (mainErrorShown) return;
  mainErrorShown = true;
  const what = err instanceof Error ? err.message || err.name : String(err);
  dialog.showErrorBox('TapeTyper', `TapeTyper ran into an error: ${what}\n\nIf something no longer works, close TapeTyper and start it again.`);
}
process.on('uncaughtException', onMainError);
process.on('unhandledRejection', onMainError);

function flushStore(): void {
  lists.flush();
  const err = lists.saveError();
  if (err && win && !win.isDestroyed()) {
    win.webContents.send('store:error', err);
  }
}

/** Folder of the last export this session; the first export suggests Documents. */
let exportDir: string | null = null;

ipcMain.handle('export:png', async (_e, bitmap: unknown, prefix: unknown): Promise<ExportResult> => {
  if (!isBitmap(bitmap)) return { ok: false, canceled: false, error: 'Invalid bitmap' };
  const name = exportFileName(typeof prefix === 'string' && /^[\w.-]+$/.test(prefix) ? prefix : 'TapeTyper', new Date());
  const opts = {
    title: 'Export PNG',
    defaultPath: join(exportDir ?? app.getPath('documents'), name),
    filters: [{ name: 'PNG image', extensions: ['png'] }],
  };
  const t = testDialog();
  const res = t ? { canceled: t.canceled, filePath: t.path } : win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    await writeFile(res.filePath, encodePng(bitmap));
    exportDir = dirname(res.filePath);
    return { ok: true, path: res.filePath };
  } catch (err) {
    return { ok: false, canceled: false, error: err instanceof Error ? err.message : String(err) };
  }
});

// -- printing (plan sections 3, 8) ------------------------------------------------------------

function sendPrinterState(s: PrinterState): void {
  if (win && !win.isDestroyed()) win.webContents.send('printer:state', s);
}

function makePrinter(): Printer {
  const path = locatePtouch({ packaged: app.isPackaged, exeDir: dirname(app.getPath('exe')), appDir, env: process.env });
  return new Printer(path ? new Ptouch(commandFor(path)) : null, sendPrinterState);
}

let printer = makePrinter();

ipcMain.handle('printer:refresh', (): Promise<PrinterState> => {
  // ptouch.exe may have been put next to the app since the last check.
  if (printer.state.message === MSG.missing) printer = makePrinter();
  return printer.refresh();
});

ipcMain.handle('print:start', async (_e, bitmap: unknown): Promise<PrintReply> => {
  const fail = (message: string): PrintReply => ({ ok: false, unconfirmed: false, code: null, message, stdout: '', stderr: '' });
  if (!isBitmap(bitmap)) return fail('Invalid bitmap');
  const st = printer.state;
  const refusal = printRefusal(st, bitmap.height);
  if (refusal !== null) return fail(refusal);
  const file = join(app.getPath('temp'), `TapeTyper-print-${process.pid}-${Date.now()}.png`);
  try {
    await writeFile(file, encodePng(bitmap));
    const mm = (bitmap.width / (st.dpi ?? 180)) * 25.4;
    const r = await printer.print(file, mm);
    const message = r.unconfirmed
      ? `Sent to the printer (${mm.toFixed(1)} mm of tape), not confirmed by the printer`
      : r.ok
        ? r.stdout.trim().split(/\r?\n/).pop() ?? ''
        : errorLine(r.stderr) || `ptouch exited with code ${r.code}`;
    return { ok: r.ok, unconfirmed: r.unconfirmed, code: r.code, message, stdout: r.stdout, stderr: r.stderr };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
});

// -- import (plan section 9): importFile.ts ------------------------------------------------

ipcMain.handle('import:pick', async (): Promise<ImportResult> => {
  const opts = {
    title: 'Import labels',
    defaultPath: app.getPath('documents'),
    filters: [{ name: 'Text or CSV', extensions: ['txt', 'csv'] }],
    properties: ['openFile' as const],
  };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || res.filePaths.length === 0) return { ok: false, canceled: true };
  return importPath(res.filePaths[0]);
});

ipcMain.handle('import:read', (_e, path: unknown): Promise<ImportResult> => {
  if (typeof path !== 'string' || path === '') return Promise.resolve({ ok: false, canceled: false, name: '', error: 'not a file' });
  return importPath(path);
});

app.whenReady().then(() => {
  void removeLeftoverPrintFiles(app.getPath('temp'));
  // Installed fonts via queryLocalFonts() (plan section 9, Fonts); every other permission is denied.
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'local-fonts'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'local-fonts');
  // macOS always has a menu bar, and Electron's default one has Undo, Redo and zoom items whose
  // Cmd keys would bypass the app's own undo and zoom. A small one instead (2026-11-29, untested).
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { label: 'Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { role: 'windowMenu' },
    ]));
  }
  createWindow();
  if (testFail === 'main') setTimeout(() => { throw new Error('test: an error in the main process'); }, 2000);
  // Surface a write error soon after it happens (once per distinct message), and null once a
  // save succeeds again, so the renderer's notice lasts exactly as long as the problem (bug 5).
  let reported: string | null = null;
  setInterval(() => {
    const err = lists.saveError();
    if (err !== reported && win && !win.isDestroyed()) {
      reported = err;
      win.webContents.send('store:error', reported);
    }
  }, 1000).unref();
});
app.on('window-all-closed', () => {
  flushStore();
  app.quit();
});
app.on('will-quit', () => {
  lists.flush();
});
