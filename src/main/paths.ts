// SPDX-License-Identifier: GPL-3.0-or-later
// Where Electron keeps its own data (plan section 2): a `data` folder next to the exe, never
// %APPDATA%. If the app folder is read-only, a temporary folder for this session instead.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export interface DataPaths {
  /** Folder that holds the exe (packaged) or the project (dev); tapetyper.json goes here. */
  appDir: string;
  /** Electron userData. */
  userData: string;
  /** True if appDir cannot be written: work without saving, userData is temporary. */
  readOnly: boolean;
}

/** True if a file can be created (and removed) in `dir`, creating `dir` if needed. */
export function canWrite(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    const probe = join(dir, `.write-test-${process.pid}`);
    writeFileSync(probe, '');
    rmSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function resolveDataPaths(
  appDir: string,
  tempRoot: string,
  probe: (dir: string) => boolean = canWrite,
  makeTemp: (root: string) => string = (root) => mkdtempSync(join(root, 'TapeTyper-')),
): DataPaths {
  const dataDir = join(appDir, 'data');
  if (probe(appDir) && probe(dataDir)) return { appDir, userData: dataDir, readOnly: false };
  return { appDir, userData: makeTemp(tempRoot), readOnly: true };
}

/**
 * Suggested name for Export PNG: the prefix and the local date and time, so exports do not
 * overwrite each other by default. 2026-11-15 19:40 -> "TapeTyper_2026-11-15_1940.png".
 */
export function exportFileName(prefix: string, d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.png`;
}

/** A print's temporary PNG: `TapeTyper-print-<pid>-<time>.png` in the temp folder. */
export const PRINT_FILE = /^TapeTyper-print-\d+-\d+\.png$/;

/**
 * A print's temporary PNG is deleted when the print ends; if the app was killed while
 * printing, it is left in `dir` (%TEMP%). Remove such leftovers at start-up. Safe: the
 * single-instance lock means no other TapeTyper is printing (code review v0.8.1, bug 16).
 */
export async function removeLeftoverPrintFiles(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(names
    .filter((n) => PRINT_FILE.test(n))
    .map((n) => rm(join(dir, n), { force: true }).catch(() => undefined)));
}
