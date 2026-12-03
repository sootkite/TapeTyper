// SPDX-License-Identifier: GPL-3.0-or-later
// File steps of `npm run package`, kept apart so a test can check that packaging never touches
// anything in release/ except the zip it writes (code review v0.8.1, bug 3).

import { execFileSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Windows' own bsdtar writes zip files (Git's GNU tar does not). */
export function windowsTar() {
  return join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
}

/**
 * Zip `stageDir/folderName` as `zipPath`. The zip is written next to its final name first and
 * then renamed over it, so an existing zip is only replaced by a complete one. Nothing else in
 * the zip's folder is read, moved or deleted.
 */
export function publishZip({ tar = windowsTar(), stageDir, folderName, zipPath }) {
  const partial = `${zipPath}.partial`;
  rmSync(partial, { force: true });
  try {
    // The format is given explicitly: `-a` picks it from the file name, and ".partial" made
    // it a tar file with a .zip name (v0.8.2 - v0.13.0; Windows' "Extract all" refuses those).
    execFileSync(tar, ['--format', 'zip', '-c', '-f', partial, '-C', stageDir, folderName], { stdio: 'inherit' });
    if (existsSync(zipPath)) rmSync(zipPath);
    renameSync(partial, zipPath);
  } finally {
    rmSync(partial, { force: true });
  }
}
