// SPDX-License-Identifier: GPL-3.0-or-later
// Lists (v0.32.0, plan section 4, Lists): where list files live and the rules around them, kept pure
// so they are tested. Every list is a `.tapetyper` file; the Scratchpad is the one in the
// `Lists` folder next to the exe that the app opens at every start.

import { basename, join, resolve } from 'node:path';
import { MAX_RECENT } from './store.ts';

export const LIST_EXT = '.tapetyper';
export const LISTS_DIR = 'Lists';
export const SCRATCHPAD_NAME = 'Scratchpad';

/** The Scratchpad's file: `Lists\Scratchpad.tapetyper` next to the exe. */
export function scratchPath(appDir: string): string {
  return join(appDir, LISTS_DIR, `${SCRATCHPAD_NAME}${LIST_EXT}`);
}

/** The folder where Open and Save list as… start the first time. */
export function listsDir(appDir: string): string {
  return join(appDir, LISTS_DIR);
}

/** A list's name: its file name without `.tapetyper`. */
export function listName(path: string): string {
  const b = basename(path);
  return b.toLowerCase().endsWith(LIST_EXT) ? b.slice(0, -LIST_EXT.length) : b;
}

/** Windows paths: the same file whatever the case and the form of the path. */
export function samePath(a: string, b: string): boolean {
  return resolve(a).toLowerCase() === resolve(b).toLowerCase();
}

/** A path with the list extension (a save dialog may leave it off). */
export function withListExt(path: string): string {
  return path.toLowerCase().endsWith(LIST_EXT) ? path : `${path}${LIST_EXT}`;
}

/** Recent lists after opening or saving `path`: newest first, no doubles, never the Scratchpad. */
export function addRecent(recent: readonly string[], path: string, scratch: string): string[] {
  if (samePath(path, scratch)) return recent.slice(0, MAX_RECENT);
  return [resolve(path), ...recent.filter((p) => !samePath(p, path))].slice(0, MAX_RECENT);
}

/** Recent lists without `path` (a file that is gone). */
export function dropRecent(recent: readonly string[], path: string): string[] {
  return recent.filter((p) => !samePath(p, path));
}

/**
 * The list file TapeTyper was started with (a drop on the exe, double-click after "Open
 * with"): the first argument that ends in `.tapetyper` and exists; argv[0] is the exe. A
 * relative path is taken from `cwd`, the folder that launch was started in (a second launch
 * passes its own, bug hunt after v0.34.0).
 */
export function listArg(argv: readonly string[], exists: (p: string) => boolean, cwd = process.cwd()): string | null {
  for (const a of argv.slice(1)) {
    if (!a.toLowerCase().endsWith(LIST_EXT)) continue;
    const path = resolve(cwd, a);
    if (exists(path)) return path;
  }
  return null;
}
