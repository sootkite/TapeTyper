// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canWrite, exportFileName, removeLeftoverPrintFiles, resolveDataPaths } from '../src/main/paths.ts';

const made: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'tapetyper-paths-test-'));
  made.push(d);
  return d;
}
afterEach(() => { while (made.length) rmSync(made.pop()!, { recursive: true, force: true }); });

describe('canWrite', () => {
  it('is true for a writable folder and leaves no probe file behind', () => {
    const d = tempDir();
    expect(canWrite(d)).toBe(true);
    expect(readdirSync(d)).toEqual([]);
  });

  it('creates a missing folder', () => {
    const d = join(tempDir(), 'data');
    expect(canWrite(d)).toBe(true);
    expect(existsSync(d)).toBe(true);
  });

  it('is false when the path cannot be a folder', () => {
    const file = join(tempDir(), 'file');
    writeFileSync(file, 'x');
    expect(canWrite(join(file, 'data'))).toBe(false);
  });
});

describe('resolveDataPaths', () => {
  it('uses data next to the app folder when writable', () => {
    const app = tempDir();
    const p = resolveDataPaths(app, tmpdir());
    expect(p).toEqual({ appDir: app, userData: join(app, 'data'), readOnly: false });
    expect(existsSync(join(app, 'data'))).toBe(true);
  });

  it('falls back to a temporary folder when the app folder is read-only', () => {
    const tempRoot = tempDir();
    const p = resolveDataPaths('C:\\ReadOnly\\TapeTyper', tempRoot, () => false);
    expect(p.readOnly).toBe(true);
    expect(p.appDir).toBe('C:\\ReadOnly\\TapeTyper');
    expect(p.userData.startsWith(join(tempRoot, 'TapeTyper-'))).toBe(true);
    expect(existsSync(p.userData)).toBe(true);
  });

  it('falls back when only the data folder cannot be created', () => {
    const app = tempDir();
    writeFileSync(join(app, 'data'), 'a file in the way');
    const p = resolveDataPaths(app, tempDir());
    expect(p.readOnly).toBe(true);
  });
});

describe('Export PNG file name', () => {
  it('prefix, date and time, so exports do not overwrite each other by default', () => {
    expect(exportFileName('TapeTyper', new Date(2026, 10, 15, 19, 40, 59))).toBe('TapeTyper_2026-11-15_1940.png');
    expect(exportFileName('TapeTyper_font-sheet', new Date(2026, 0, 5, 7, 3))).toBe('TapeTyper_font-sheet_2026-01-05_0703.png');
  });
});

describe('leftover print files (code review v0.8.1, bug 16)', () => {
  it('removes only the PNGs a print left behind', async () => {
    const d = tempDir();
    for (const n of ['TapeTyper-print-123-1763800000000.png', 'TapeTyper-print-9-1.png', 'TapeTyper-export.png', 'other.png', 'TapeTyper-print-x-1.png']) writeFileSync(join(d, n), '');
    await removeLeftoverPrintFiles(d);
    expect(readdirSync(d).sort()).toEqual(['TapeTyper-export.png', 'TapeTyper-print-x-1.png', 'other.png']);
  });

  it('a folder that cannot be read is no error', async () => {
    await expect(removeLeftoverPrintFiles(join(tempDir(), 'missing'))).resolves.toBeUndefined();
  });
});
