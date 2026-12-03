// SPDX-License-Identifier: GPL-3.0-or-later
// `npm run dev:fake`: the dev app with test/fake-ptouch.js instead of ptouch.exe, for trying
// printing without a printer. The fake reads local-test-output/fake-ptouch.json on every call,
// so editing that file while the app runs simulates the printer (save, then click the status
// dot or press Print):
//   "mode":    "ok" | "absent" (unplugged) | "fail" | "notape" | "error" | "experimental" | "old" |
//              "unconfirmed" | "unconfirmed-quiet" | "noruntime"
//   "delayMs": how long a print takes
//   "tapeMm":  3.5 | 6 | 9 | 12 | 18 | 24 (the tape the printer reports)
//   "dpi":     the resolution the printer reports (360: a printer TapeTyper cannot use)
//   "out":     where the last printed PNG is copied
// The full list, with what each mode does, is at the top of test/fake-ptouch.js.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'local-test-output');
const config = join(outDir, 'fake-ptouch.json');
mkdirSync(outDir, { recursive: true });
if (!existsSync(config)) {
  const out = join(outDir, 'last-print.png').replace(/\\/g, '/');
  writeFileSync(config, JSON.stringify({ mode: 'ok', delayMs: 3000, tapeMm: 18, out }, null, 2) + '\n');
}
console.log(`Fake printer: edit ${config}`);
const child = spawn('npx', ['electron-vite', 'dev', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, PTOUCH_EXE: join(root, 'test', 'fake-ptouch.js'), FAKE_PTOUCH_FILE: config },
});
child.on('exit', (code) => process.exit(code ?? 0));
