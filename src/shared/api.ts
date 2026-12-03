// SPDX-License-Identifier: GPL-3.0-or-later
// The API the preload script exposes to the renderer as `window.tapetyper`.

import type { Bitmap, Dots, ListFile, PrinterState } from './types.ts';

export type ExportResult =
  | { ok: true; path: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export interface AppInfo {
  /** The app folder cannot be written: nothing is saved this session. */
  readOnlyFolder: boolean;
  /** The app's version, as in the window title (v0.22.0: the sheet "Keys and about"). */
  version: string;
}

/** The list in the window (v0.32.0): the Scratchpad or a named list file. */
export interface OpenedList {
  path: string;
  /** "Scratchpad", or the file name without `.tapetyper`. */
  name: string;
  scratch: boolean;
  file: ListFile;
  /** Its changes are saved (bug hunt after v0.34.0: per list, not once at start). */
  canSave: boolean;
}

/** A recent list in the list menu: newest first. */
export interface RecentList {
  path: string;
  name: string;
}

/** `lists:start`: the list to show at start, the app state, start-up notices. */
export interface ListsStart {
  list: OpenedList;
  recent: RecentList[];
  tapeDots: Record<string, Dots>;
  /** False when tapetyper.json cannot be written: the app state is not saved. */
  canSave: boolean;
  notices: string[];
  /** Started with a list file (a drop on the exe, double-click): no recent lists at start. */
  withFile: boolean;
}

export type ListOpenResult =
  | { ok: true; list: OpenedList; recent: RecentList[]; notices: string[] }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string; recent: RecentList[] };

export type ListSaveAsResult =
  | { ok: true; list: Omit<OpenedList, 'file'>; recent: RecentList[]; notices: string[] }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; error: string };

export interface TapeTyperApi {
  /** `lists:start`: the Scratchpad, or the list file TapeTyper was started with. */
  listsStart(): Promise<ListsStart>;
  /**
   * `lists:save`: the open list, the whole file, with its path; written 500 ms after the last
   * change. A save for another path than the open list's is ignored (a save racing a switch).
   */
  listSave(path: string, file: ListFile): void;
  /** `lists:open`: a list file; without a path the Windows open dialog. */
  listOpen(path?: string): Promise<ListOpenResult>;
  /** `lists:scratchpad`: back to the Scratchpad. */
  listScratchpad(): Promise<ListOpenResult>;
  /** `lists:saveAs`: the save dialog; the open list goes into the chosen file. */
  listSaveAs(file: ListFile): Promise<ListSaveAsResult>;
  /** `lists:new` (v0.37.0): the save dialog; an empty list with this list's settings, opened. */
  listNew(file: ListFile): Promise<ListOpenResult>;
  /** `lists:file`: a list file handed to the running app (second launch with a file). */
  onListFile(cb: (path: string) => void): void;
  /** `app:tapeDots`: learned tape heights, kept in tapetyper.json. */
  saveTapeDots(tapeDots: Record<string, Dots>): void;
  /** Save errors from the main process ("Could not save Kitchen: …"); null when saving works again. */
  onStoreError(cb: (message: string | null) => void): void;
  /** `app:info`: startup facts the renderer reports in the status bar. */
  appInfo(): Promise<AppInfo>;
  /** `export:png`: save dialog, writes the bitmap as a 1-bit PNG. */
  exportPng(bitmap: Bitmap, namePrefix?: string): Promise<ExportResult>;
  /** `printer:refresh`: runs `ptouch info`; the new state also arrives as `printer:state`. */
  printerRefresh(): Promise<PrinterState>;
  /** `printer:state` events (startup check, refresh, printing). */
  onPrinterState(cb: (s: PrinterState) => void): void;
  /** `print:start`: writes the strip to a temporary PNG and runs `ptouch print`. */
  printStart(bitmap: Bitmap): Promise<PrintReply>;
  /** `import:pick`: file dialog (.txt, .csv), returns the label texts. */
  importPick(): Promise<ImportResult>;
  /** `import:read`: label texts from a dropped file. */
  importRead(path: string): Promise<ImportResult>;
  /** Path of a dropped file (`webUtils.getPathForFile`). */
  pathForFile(file: File): string;
}

export type ImportResult =
  | { ok: true; name: string; kind: 'txt' | 'csv'; texts: string[]; skipped: number; /** Lines past MAX_LABELS, left out. */ cut: number }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; name: string; error: string };

export interface PrintReply {
  ok: boolean;
  /** Sent completely, but the printer did not confirm; counts as printed. */
  unconfirmed: boolean;
  code: number | null;
  /** ptouch's success line, or its error text without the "Error: " prefix. */
  message: string;
  stdout: string;
  stderr: string;
}
