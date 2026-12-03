// SPDX-License-Identifier: GPL-3.0-or-later
// `npm run package` writes only its zip into release/ (code review v0.8.1, bug 3): an unzipped
// copy there, with its own tapetyper.json, must survive packaging.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without type declarations
import { publishZip, windowsTar } from '../scripts/package-lib.mjs';

const hasTar = process.platform === 'win32' && existsSync(windowsTar());

describe.skipIf(!hasTar)('packaging', () => {
  it('replaces only the zip; an unzipped copy with its list stays untouched', () => {
    const base = mkdtempSync(join(tmpdir(), 'tapetyper-pkg-test-'));
    const release = join(base, 'release');
    const stage = join(base, 'stage');
    mkdirSync(join(release, 'TapeTyper', 'data'), { recursive: true });
    writeFileSync(join(release, 'TapeTyper', 'tapetyper.json'), '{"my":"list"}');
    writeFileSync(join(release, 'notes.txt'), 'keep me');
    const zip = join(release, 'TapeTyper-9.9.9-win-x64.zip');
    writeFileSync(zip, 'old zip');
    mkdirSync(join(stage, 'TapeTyper'), { recursive: true });
    writeFileSync(join(stage, 'TapeTyper', 'TapeTyper.exe'), 'new build');

    try {
      publishZip({ stageDir: stage, folderName: 'TapeTyper', zipPath: zip });

      expect(readFileSync(join(release, 'TapeTyper', 'tapetyper.json'), 'utf8')).toBe('{"my":"list"}');
      expect(existsSync(join(release, 'TapeTyper', 'data'))).toBe(true);
      expect(readFileSync(join(release, 'notes.txt'), 'utf8')).toBe('keep me');
      expect(existsSync(`${zip}.partial`)).toBe(false);
      // A real zip file (local file header "PK"), not a tar with a .zip name.
      expect(readFileSync(zip).subarray(0, 4).toString('hex')).toBe('504b0304');
      const listing = execFileSync(windowsTar(), ['-t', '-f', zip], { encoding: 'utf8' });
      expect(listing).toContain('TapeTyper/TapeTyper.exe');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
