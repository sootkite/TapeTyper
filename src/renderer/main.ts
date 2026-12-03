// SPDX-License-Identifier: GPL-3.0-or-later
// Renderer entry: builds the app (list, editor, bottom bar) and wires window-level events.

import './styles.css';
import { renderSheet } from './render/fontsheet.ts';
import { renderStyleSheet } from './render/stylesheet.ts';
import { cssFont, type RenderedLabel } from './render/rasterize.ts';
import { App, DPI, FALLBACK_FONT, type RenderTiming } from './ui/app.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { loadBundledFonts } from './ui/bundledfonts.ts';
import { warmUpFonts } from './ui/fontwarmup.ts';
import { BUNDLED_FAMILY, fontChoices, fontName, hasFamily, loadLocalFonts, withBundled, type FontChoice } from './ui/fonts.ts';
import type { ListView } from './ui/list.ts';
import type { FontSetting } from '../shared/types.ts';
import { isShortcutKey } from './platform.ts';
import { showStartError } from './starterror.ts';

/** Dev overlay: time of the last re-render and the worst of the last 50. */
function devOverlay(view: ListView): (t: RenderTiming | null, label: RenderedLabel) => void {
  const el = document.createElement('div');
  el.id = 'dev-overlay';
  document.body.append(el);
  const recent: number[] = [];
  let last: RenderTiming = { raster: 0, display: 0 };
  return (t, label) => {
    if (t) {
      last = t;
      recent.push(t.raster + t.display);
      if (recent.length > 50) recent.shift();
    }
    const ms = last.raster + last.display;
    const worst = recent.length ? Math.max(...recent) : 0;
    el.textContent = `render ${ms.toFixed(2)} ms (raster ${last.raster.toFixed(2)} + display ${last.display.toFixed(2)})`
      + ` · worst ${worst.toFixed(2)} ms of last ${recent.length}`
      + ` · ${label.bitmap.width}×${label.bitmap.height} dots · scale ${view.scale.toFixed(2)}`;
    el.classList.toggle('slow', ms >= 8);
  };
}

async function start(): Promise<void> {
  const list = document.getElementById('list') as HTMLElement;
  const bar = document.getElementById('bar') as HTMLElement;
  // A list file handed over by a second launch while the app is still starting waits for it.
  let app: App | null = null;
  const early: string[] = [];
  window.tapetyper.onListFile((path) => (app ? app.openListFile(path) : early.push(path)));

  const [loaded, local, info, bundled] = await Promise.all([
    window.tapetyper.listsStart(),
    loadLocalFonts(),
    window.tapetyper.appInfo(),
    loadBundledFonts(),
  ]);
  // Start-up notices (code review v0.8.1, bug 2): "nothing is saved" stays all session; other
  // start-up facts (file renamed, font missing) stay until the first change.
  const lasting: string[] = [];
  const once: string[] = [];
  if (info.readOnlyFolder) lasting.push('App folder is read-only; the Scratchpad and the app settings are not saved this session.');
  for (const n of loaded.notices) (loaded.canSave && loaded.list.canSave ? once : lasting).push(n);

  // Installed fonts; without queryLocalFonts only a few standard Windows fonts are offered.
  // Plus the bundled font, once it has loaded (bundledfonts.ts).
  const installed: FontChoice[] = local
    ? fontChoices(local)
    : [
        { family: 'Arial', weight: 400 },
        { family: 'Arial', weight: 700 },
        { family: 'Segoe UI', weight: 400 },
        { family: 'Segoe UI', weight: 600 },
        { family: 'Segoe UI', weight: 700 },
      ].map((f) => ({ ...f, name: fontName(f.family, f.weight) }));
  const fonts = bundled ? withBundled(installed) : installed;

  // A missing font falls back to the default with a small notice (plan section 2): at start and
  // for every list that is opened (v0.32.0). The default is the bundled DIN Dortmund; if that
  // failed to load, Segoe UI Semibold (v0.17.0).
  const saved = loaded.list.file;
  const defaultFont = hasFamily(fonts, DEFAULT_SETTINGS.font.family) ? DEFAULT_SETTINGS.font : FALLBACK_FONT;
  const fontCheck = (wanted: FontSetting): { font: FontSetting; notice: string } | null => {
    // Without the installed-font list only a failed bundled font is known to be missing.
    const missing = local ? !hasFamily(fonts, wanted.family) : !bundled && wanted.family === BUNDLED_FAMILY;
    if (!missing) return null;
    return {
      font: { ...defaultFont },
      notice: `Font "${fontName(wanted.family, wanted.weight)}" is not installed; using ${fontName(defaultFont.family, defaultFont.weight)}.`,
    };
  };
  const fallback = fontCheck(saved.settings.font);
  if (fallback) once.push(fallback.notice);

  // System fonts need no download, but make sure the face is resolved before measuring.
  const font = fallback ? fallback.font : saved.settings.font;
  await document.fonts.load(cssFont(font, 100), 'ÄÖÜÅÉÊÇgjpqyß|').catch(() => undefined);

  app = new App(list, bar, { list: loaded.list, recent: loaded.recent, tapeDots: loaded.tapeDots, canSave: loaded.canSave, fonts, fontCheck, version: info.version });
  if (fallback) app.replaceSettings({ ...saved.settings, font: fallback.font });
  if (lasting.length) app.bar.setNotice('nosave', lasting.join(' '));
  if (once.length) app.bar.setNotice('startup', once.join(' '), false, true);
  // A save error stays until a save succeeds again (bug 5).
  // Main names the file ("Could not save Kitchen: …", bug hunt after v0.34.0).
  window.tapetyper.onStoreError((msg) => app?.bar.setNotice('save', msg, true));
  // Printer: `ptouch info` at startup (plan section 9); later on Print and on the status dot.
  window.tapetyper.onPrinterState((s) => app.onPrinterState(s));
  void app.checkPrinter();
  if (import.meta.env.DEV) {
    const report = devOverlay(app.view);
    app.onRender = (t, label) => report(t, label);
    // Dev builds only: for driving the app from DevTools/CDP in tests.
    (window as unknown as { __app: App }).__app = app;
  }
  // Recent lists at a cold start (v0.32.0), not when started with a list file.
  if (!loaded.withFile) app.showRecentAtStart();
  // The window opens with the caret in the first label.
  app.editor.focus();
  app.editor.syncFromDoc();
  // The Font list opens faster the first time: its fonts are loaded while the app is idle
  // (v0.21.1).
  void warmUpFonts(fonts);


  let resizeQueued = false;
  // A big list's waiting save goes before the window closes (robustness review).
  window.addEventListener('beforeunload', () => app?.flushPersist());

  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      app.relayout();
    });
  });

  // Ctrl+- and Ctrl++ zoom, Ctrl+0 returns to the standard size (v0.17.0). By the character, so
  // the + and - keys of a German keyboard work too; the number pad as well. Not with Alt
  // (AltGr is Ctrl+Alt on Windows). Cmd instead of Ctrl on macOS, here and for the shortcuts below.
  document.addEventListener('keydown', (e) => {
    if (!isShortcutKey(e) || e.altKey || app.modal) return;
    const k = e.key;
    let act: (() => void) | null = null;
    if (k === '-' || e.code === 'NumpadSubtract') act = () => app.zoomBy(-1);
    else if (k === '+' || k === '=' || e.code === 'NumpadAdd') act = () => app.zoomBy(1);
    else if (k === '0' || e.code === 'Numpad0') act = () => app.zoomAuto();
    if (!act) return;
    e.preventDefault();
    act();
  }, true);

  // F1: the sheet "Keys and about" (v0.22.0); in the sheet it closes it again.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F1' || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (!app.modal) app.openHelp();
  });

  // Ctrl+wheel zooms too (and blocks Chromium's page zoom).
  list.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    if (app.modal) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    app.zoomBy(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  // Ctrl+Shift+T: export the style test strip (v0.12.0) at the current font, size and tape.
  // Ctrl+Alt+Shift+T: the font test sheet (v0.3.0, used in the hardware session).
  document.addEventListener('keydown', async (e) => {
    if (!(isShortcutKey(e) && e.shiftKey && e.code === 'KeyT')) return;
    e.preventDefault();
    await app.withDialog(async () => {
      const params = app.params();
      const res = e.altKey
        ? await window.tapetyper.exportPng(renderSheet(params.heightDots, DPI), 'TapeTyper_font-sheet')
        : await window.tapetyper.exportPng(renderStyleSheet(params), 'TapeTyper_style-sheet');
      if (res.ok) app.bar.setResult(`Exported ${res.path}`);
      else if (!res.canceled) app.bar.setResult(`Export failed: ${res.error}`, true);
    });
    app.editor.focus();
  });

  // Lists (v0.32.0): Ctrl+O opens a list, Ctrl+S saves it under a name (Import list… has no
  // shortcut any more), Ctrl+N makes a new one (v0.37.0). Ctrl+P prints as the Print button
  // does (v0.37.0). A list file handed to the running app (a second launch) opens too.
  document.addEventListener('keydown', async (e) => {
    if (!isShortcutKey(e) || e.shiftKey || e.altKey || app.modal) return;
    if (e.code === 'KeyP') {
      e.preventDefault();
      app.printShortcut();
    } else if (e.code === 'KeyN') {
      e.preventDefault();
      await app.newList();
    } else if (e.code === 'KeyO') {
      e.preventDefault();
      await app.openList();
    } else if (e.code === 'KeyS') {
      e.preventDefault();
      await app.saveListAs();
    }
  });
  for (const path of early.splice(0)) app.openListFile(path);
  // Right-click menu on the list: Delete label (on a label) and Import list.
  list.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    app.contextMenu(e.clientX, e.clientY, app.view.rowIdAt(e.clientY));
  });
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles(e) ? 'copy' : 'none';
    document.body.classList.toggle('drop-target', hasFiles(e));
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) document.body.classList.remove('drop-target');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    document.body.classList.remove('drop-target');
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0 || app.modal) return;
    // A dropped list file opens (v0.32.0); with several files the first list opens and the
    // rest is left. Without a list file every file is imported, as before.
    const paths = files.map((f) => window.tapetyper.pathForFile(f));
    const listFile = paths.find((p) => p.toLowerCase().endsWith('.tapetyper'));
    if (listFile) {
      await app.openList(listFile);
      if (paths.length > 1) app.bar.setResult(`Opened ${listFile.replace(/^.*[\\/]/, '').replace(/\.tapetyper$/i, '')}; the other dropped files were left`);
      return;
    }
    const results = [];
    for (const p of paths) results.push(await window.tapetyper.importRead(p));
    app.importResults(results);
  });

  // Escape always brings the focus back to the label (plan section 4, keyboard focus); an open
  // menu handles its own Escape first.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.activeElement !== document.getElementById('hidden-input')) app.editor.focus();
  });

  // Clicks on empty parts of the bottom bar keep the caret where it is.
  bar.addEventListener('mousedown', (e) => {
    if (e.target === bar || (e.target as HTMLElement).id === 'status') e.preventDefault();
  });
}

// A start that fails shows why instead of leaving the window empty (v0.36.2).
start().catch(showStartError);
