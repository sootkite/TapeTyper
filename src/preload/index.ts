// SPDX-License-Identifier: GPL-3.0-or-later
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { TapeTyperApi } from '../shared/api.ts';
import type { Bitmap, Dots, ListFile, PrinterState } from '../shared/types.ts';

const api: TapeTyperApi = {
  listsStart: () => ipcRenderer.invoke('lists:start'),
  listSave: (path: string, file: ListFile) => ipcRenderer.send('lists:save', path, file),
  listOpen: (path?: string) => ipcRenderer.invoke('lists:open', path),
  listScratchpad: () => ipcRenderer.invoke('lists:scratchpad'),
  listSaveAs: (file: ListFile) => ipcRenderer.invoke('lists:saveAs', file),
  listNew: (file: ListFile) => ipcRenderer.invoke('lists:new', file),
  onListFile: (cb: (path: string) => void) => {
    ipcRenderer.on('lists:file', (_e, path: string) => cb(path));
  },
  saveTapeDots: (tapeDots: Record<string, Dots>) => ipcRenderer.send('app:tapeDots', tapeDots),
  onStoreError: (cb: (message: string | null) => void) => {
    ipcRenderer.on('store:error', (_e, message: string | null) => cb(message));
  },
  appInfo: () => ipcRenderer.invoke('app:info'),
  exportPng: (bitmap: Bitmap, namePrefix?: string) => ipcRenderer.invoke('export:png', bitmap, namePrefix),
  printerRefresh: () => ipcRenderer.invoke('printer:refresh'),
  onPrinterState: (cb: (s: PrinterState) => void) => {
    ipcRenderer.on('printer:state', (_e, s: PrinterState) => cb(s));
  },
  printStart: (bitmap: Bitmap) => ipcRenderer.invoke('print:start', bitmap),
  importPick: () => ipcRenderer.invoke('import:pick'),
  importRead: (path: string) => ipcRenderer.invoke('import:read', path),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('tapetyper', api);
