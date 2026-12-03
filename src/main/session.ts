// SPDX-License-Identifier: GPL-3.0-or-later
// The lists of a session (v0.32.0, plan section 4, Lists): the app file, the open list's store,
// opening, switching, Save list as…, the start file and a second launch. No Electron imports
// and the file system injected, so it is unit-tested (test review after v0.34.1); index.ts
// wires it to IPC and the dialogs.

import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { decode } from './importFile.ts';
import { MAX_LABELS, MAX_LIST_FILE_BYTES } from '../shared/settings.ts';
import { dirname, join } from 'node:path';
import { APP_KIND, FILE_NAME, LIST_KIND, SAVE_DEBOUNCE_MS, isNewerList, Store, nodeFs, readAppFile, readListFile, type StoreFs, type StoreKind } from './store.ts';
import { LIST_EXT, SCRATCHPAD_NAME, addRecent, dropRecent, listArg, listName, listsDir, samePath, scratchPath, withListExt } from './lists.ts';
import type { ListOpenResult, ListSaveAsResult, ListsStart, OpenedList, RecentList } from '../shared/api.ts';
import type { AppFile, ListFile, WindowState } from '../shared/types.ts';

/** The file system a session uses: the store's, plus a file's size and bytes and making a folder. */
export interface SessionFs extends StoreFs {
  /** Size in bytes; a folder counts as 0 (reading it then fails). */
  size(path: string): number;
  readBytes(path: string): Uint8Array;
  mkdir(path: string): void;
}

export const nodeSessionFs: SessionFs = {
  ...nodeFs,
  size: (p) => statSync(p).size,
  readBytes: (p) => readFileSync(p),
  mkdir: (p) => mkdirSync(p, { recursive: true }),
};

export interface SessionOptions {
  /** The folder of tapetyper.json and `Lists`. */
  appDir: string;
  /** The app folder cannot be written: the Scratchpad and the app file are not saved. */
  readOnly: boolean;
  /** The command line TapeTyper was started with (a list file in it opens at start). */
  argv: readonly string[];
  cwd?: string;
  fs?: SessionFs;
  debounceMs?: number;
  now?: () => Date;
  /** The window title shows the open list's name. */
  onTitle?: (name: string) => void;
}

/** What a save dialog returned. */
export interface DialogPick {
  canceled: boolean;
  path: string;
}

export class ListSession {
  readonly scratch: string;
  readonly appStore: Store<AppFile>;
  /** The open list's store; the Scratchpad until a list is opened. */
  listStore: Store<ListFile>;
  appFile: AppFile = APP_KIND.empty();
  /** The list file TapeTyper was started with; used once, at the first `start`. */
  startFile: string | null;
  started = false;
  private readonly fs: SessionFs;

  constructor(private readonly o: SessionOptions) {
    this.fs = o.fs ?? nodeSessionFs;
    this.scratch = scratchPath(o.appDir);
    this.appStore = this.store(join(o.appDir, FILE_NAME), !o.readOnly, APP_KIND);
    this.listStore = this.store(this.scratch, !o.readOnly, LIST_KIND);
    this.startFile = listArg(o.argv, (p) => this.fs.exists(p), o.cwd);
  }

  private store<T>(path: string, canWrite: boolean, kind: StoreKind<T>, debounce = this.o.debounceMs ?? SAVE_DEBOUNCE_MS): Store<T> {
    return new Store<T>(path, canWrite, kind, this.fs, debounce, this.o.now);
  }

  private listKind(name: string): StoreKind<ListFile> {
    return { ...LIST_KIND, title: name };
  }

  /** The recent lists with their names, for the list menu. */
  recentLists(): RecentList[] {
    return this.appFile.recent.map((path) => ({ path, name: listName(path) }));
  }

  private saveApp(): void {
    this.appStore.save(this.appFile);
  }

  /** The open list's name in messages: "the Scratchpad", "Kitchen". */
  listTitle(): string {
    return samePath(this.listStore.path, this.scratch) ? 'the Scratchpad' : listName(this.listStore.path);
  }

  /** The save error to show, naming its file (bug hunt after v0.34.0); null when saving works. */
  saveError(): string | null {
    if (this.listStore.lastError) return `Could not save ${this.listTitle()}: ${this.listStore.lastError}`;
    if (this.appStore.lastError) return `Could not save ${FILE_NAME}: ${this.appStore.lastError}`;
    return null;
  }

  /**
   * Before another list is opened: the open list's pending changes are written, and a failure
   * is said, since the open list's store (and so its error) is replaced right after.
   */
  private flushList(notices: string[]): void {
    this.listStore.flush();
    if (this.listStore.lastError) notices.push(`Could not save ${this.listTitle()}: ${this.listStore.lastError}; its last changes are not saved.`);
  }

  /** The Scratchpad, read from disk; a missing one is empty. */
  private openScratchpad(notices: string[]): OpenedList {
    this.flushList(notices);
    this.listStore = this.store(this.scratch, !this.o.readOnly, LIST_KIND);
    const loaded = this.listStore.load();
    if (loaded.notice) notices.push(loaded.notice);
    this.o.onTitle?.(SCRATCHPAD_NAME);
    return { path: this.scratch, name: SCRATCHPAD_NAME, scratch: true, file: loaded.file, canSave: this.listStore.canSave };
  }

  /**
   * A list file. It is read and checked before anything switches; a file that cannot be read
   * stays untouched (a user's list is never renamed) and the open list stays open.
   */
  open(path: string): ListOpenResult {
    const notices: string[] = [];
    if (samePath(path, this.scratch)) return { ok: true, list: this.openScratchpad(notices), recent: this.recentLists(), notices };
    const name = listName(path);
    // Pending changes first: reopening the open list must read them back (bug hunt after v0.34.0).
    this.listStore.flush();
    if (!this.fs.exists(path)) {
      this.appFile = { ...this.appFile, recent: dropRecent(this.appFile.recent, path) };
      this.saveApp();
      return { ok: false, canceled: false, error: `${name} was not found; removed from the recent lists.`, recent: this.recentLists() };
    }
    // Too large to be a list: not read at all (security review: it was read whole into memory).
    let size = 0;
    try { size = this.fs.size(path); } catch { /* reading it fails below */ }
    if (size > MAX_LIST_FILE_BYTES) {
      return { ok: false, canceled: false, error: `Could not open ${name}: the file is larger than ${MAX_LIST_FILE_BYTES / 1024 / 1024} MB.`, recent: this.recentLists() };
    }
    let raw: unknown = null;
    try {
      // Decoded like an import: UTF-8, or UTF-16 with its BOM (Notepad's "Unicode").
      raw = JSON.parse(decode(this.fs.readBytes(path)));
    } catch { /* not readable or not JSON */ }
    // More labels than a list holds: refused, the file left as it is (robustness review).
    const labels = raw !== null && typeof raw === 'object' ? (raw as { labels?: unknown }).labels : undefined;
    if (Array.isArray(labels) && labels.length > MAX_LABELS) {
      return { ok: false, canceled: false, error: `Could not open ${name}: it has more than ${MAX_LABELS.toLocaleString('en')} labels.`, recent: this.recentLists() };
    }
    const file = readListFile(raw);
    if (!file) return { ok: false, canceled: false, error: `Could not open ${name}: not a TapeTyper list.`, recent: this.recentLists() };
    // Saved by a newer TapeTyper: not opened, since every change is saved at once and would
    // drop what this version does not know (v0.36.2). The file stays as it is.
    if (isNewerList(raw)) {
      return { ok: false, canceled: false, error: `Could not open ${name}: it was saved by a newer TapeTyper.`, recent: this.recentLists() };
    }
    this.flushList(notices);
    this.listStore = this.store(path, true, this.listKind(name));
    this.appFile = { ...this.appFile, recent: addRecent(this.appFile.recent, path, this.scratch), lastFolder: dirname(path) };
    this.saveApp();
    this.o.onTitle?.(name);
    return { ok: true, list: { path, name, scratch: false, file, canSave: this.listStore.canSave }, recent: this.recentLists(), notices };
  }

  /** Back to the Scratchpad (the list menu); its notices (could not be read, renamed) included. */
  scratchpad(): ListOpenResult {
    const notices: string[] = [];
    const list = this.openScratchpad(notices);
    return { ok: true, list, recent: this.recentLists(), notices };
  }

  /**
   * At start (and on a renderer reload): the app file, then the Scratchpad, or the list file
   * TapeTyper was started with. A reload keeps the list that is open.
   */
  start(): ListsStart {
    this.listStore.flush();
    this.appStore.flush();
    const notices: string[] = [];
    const app0 = this.appStore.load();
    this.appFile = app0.file;
    if (app0.notice) notices.push(app0.notice);
    if (!this.o.readOnly) {
      try { this.fs.mkdir(listsDir(this.o.appDir)); } catch { /* reported when saving */ }
    }
    const reopen = this.started && !samePath(this.listStore.path, this.scratch) ? this.listStore.path : this.startFile;
    const fromStartFile = !this.started && this.startFile !== null;
    this.started = true;
    this.startFile = null;
    let list: OpenedList | null = null;
    if (reopen) {
      const r = this.open(reopen);
      if (r.ok) {
        list = r.list;
        notices.push(...r.notices);
      } else if (!r.canceled) {
        notices.push(r.error);
      }
    }
    // Started with a file that opened: no recent lists at start. A file that failed falls back
    // to the Scratchpad, which offers them (bug hunt after v0.34.0).
    const withFile = fromStartFile && list !== null;
    list ??= this.openScratchpad(notices);
    return { list, recent: this.recentLists(), tapeDots: this.appFile.tapeDots, canSave: this.appStore.canSave, notices, withFile };
  }

  /**
   * Every change sends the whole list with its path; the store debounces the writes. A save for
   * the list that was open before a switch is dropped, so it never lands in the list opened
   * since (bug hunt after v0.34.0).
   */
  save(path: unknown, file: unknown): void {
    if (typeof path !== 'string' || !samePath(path, this.listStore.path)) return;
    const f = readListFile(file);
    if (f) this.listStore.save(f);
  }

  /**
   * The window's last size and place (v0.37.0), read before the window is made: straight from
   * tapetyper.json, without a notice or a repair (start() does those).
   */
  savedWindow(): WindowState | undefined {
    try {
      return readAppFile(JSON.parse(this.fs.read(this.appStore.path)))?.window;
    } catch {
      return undefined;
    }
  }

  /**
   * Kept when the window closes (v0.37.0). Only after start: before it the app file is not
   * loaded, and saving would replace the recent lists with none. A read-only folder: not saved.
   */
  saveWindow(w: WindowState): void {
    if (!this.started) return;
    this.appFile = { ...this.appFile, window: w };
    this.saveApp();
  }

  /** Learned tape heights, kept in tapetyper.json next to the seeded ones. */
  saveTapeDots(tapeDots: unknown): void {
    const read = readAppFile({ ...this.appFile, tapeDots });
    if (read) {
      this.appFile = read;
      this.saveApp();
    }
  }

  /** Where Open and Save list as… start: the last folder used, at first `Lists`. */
  startFolder(): string {
    const last = this.appFile.lastFolder;
    return last && this.fs.exists(last) ? last : listsDir(this.o.appDir);
  }

  /**
   * Save list as… (plan section 4): the open list goes into the chosen file, which is then the
   * open list. From the Scratchpad its labels move; it is left empty with the same settings.
   * `pick` shows the save dialog with the suggested path.
   */
  async saveAs(raw: unknown, pick: (suggested: string) => Promise<DialogPick>): Promise<ListSaveAsResult> {
    const file = readListFile(raw);
    if (!file) return { ok: false, canceled: false, error: 'Nothing to save.' };
    const fromScratch = samePath(this.listStore.path, this.scratch);
    const suggested = fromScratch ? this.startFolder() : join(this.startFolder(), `${listName(this.listStore.path)}${LIST_EXT}`);
    const res = await pick(suggested);
    if (res.canceled || !res.path) return { ok: false, canceled: true };
    const path = withListExt(res.path);
    if (samePath(path, this.scratch)) return { ok: false, canceled: false, error: 'That is the Scratchpad; choose another name.' };
    const name = listName(path);
    const target = this.store(path, true, this.listKind(name), 0);
    target.save(file);
    target.flush();
    if (target.lastError) return { ok: false, canceled: false, error: `Could not save ${name}: ${target.lastError}` };
    if (fromScratch) this.listStore.save({ settings: file.settings, labels: [], printed: {} });
    const notices: string[] = [];
    this.flushList(notices);
    this.listStore = this.store(path, true, this.listKind(name));
    this.appFile = { ...this.appFile, recent: addRecent(this.appFile.recent, path, this.scratch), lastFolder: dirname(path) };
    this.saveApp();
    this.o.onTitle?.(name);
    return { ok: true, list: { path, name, scratch: false, canSave: this.listStore.canSave }, recent: this.recentLists(), notices };
  }

  /**
   * New list… (Ctrl+N, v0.37.0): `pick` shows the save dialog; an empty list with the open
   * list's settings is written to the chosen file, which is then opened. The open list and the
   * Scratchpad stay as they are. Neither can be chosen as the new file, so nothing is emptied.
   */
  async newList(raw: unknown, pick: (suggested: string) => Promise<DialogPick>): Promise<ListOpenResult> {
    const file = readListFile(raw);
    if (!file) return { ok: false, canceled: false, error: 'Could not make a new list.', recent: this.recentLists() };
    const res = await pick(join(this.startFolder(), `New list${LIST_EXT}`));
    if (res.canceled || !res.path) return { ok: false, canceled: true };
    const path = withListExt(res.path);
    if (samePath(path, this.scratch)) return { ok: false, canceled: false, error: 'That is the Scratchpad; choose another name.', recent: this.recentLists() };
    if (samePath(path, this.listStore.path)) return { ok: false, canceled: false, error: 'That is the open list; choose another name.', recent: this.recentLists() };
    const name = listName(path);
    const target = this.store(path, true, this.listKind(name), 0);
    target.save({ settings: file.settings, labels: [], printed: {} });
    target.flush();
    if (target.lastError) return { ok: false, canceled: false, error: `Could not save ${name}: ${target.lastError}`, recent: this.recentLists() };
    return this.open(path);
  }

  /**
   * A second launch with a list file (double-click, a drop on the exe): the file to send to the
   * window, or null. Before the window has asked for its list it becomes the start file.
   */
  secondLaunch(argv: readonly string[], cwd: string): string | null {
    const file = listArg(argv, (p) => this.fs.exists(p), cwd);
    if (!file) return null;
    if (this.started) return file;
    this.startFile = file;
    return null;
  }

  /** Write everything pending now (closing the window, quitting). */
  flush(): void {
    this.listStore.flush();
    this.appStore.flush();
  }
}
