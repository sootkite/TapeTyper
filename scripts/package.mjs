// SPDX-License-Identifier: GPL-3.0-or-later
// `npm run package`: the portable zip (plan section 2).
//
//   release/TapeTyper-<version>-win-x64.zip, holding one folder TapeTyper\ with
//     TapeTyper.exe, Electron's DLLs, resources/app.asar (out/ + package.json)
//     ptouch.exe                            next to the exe (plan section 2)
//     licenses/ptouch-rs/                   ptouch licence files and source link
//     licenses/TapeTyper/                   TapeTyper's licence (GPL-3.0-or-later) and NOTICE
//     licenses/DIN Dortmund/                the bundled font's OFL.txt and FONTLOG.txt, and
//                                           its two .ttf files, to install it for other programs
//     Lists/Example - … (N mm).tapetyper    three example lists (examples/)
//     source/TapeTyper-<version>-source.zip the source of the committed version (git archive)
//     source/ptouch-rs-<ver>-source.zip     the source of the ptouch.exe it ships (see below)
//
// TapeTyper is GPL-3.0-or-later: whoever passes the zip on also passes on its source, so the
// zip carries it. Packaging therefore refuses uncommitted changes (the source zip is made from
// the commit); TAPETYPER_ALLOW_DIRTY=1 overrides that for a local test build, which is named
// …-win-x64-uncommitted.zip so it never replaces the zip of a version (v0.36.0).
//
// The app is assembled in a temporary folder outside the project and removed afterwards. In
// release/ only the zip is written: an unzipped copy there (perhaps with its own
// tapetyper.json and list) is never touched (code review v0.8.1, bug 3).
//
// ptouch.exe and its source (GPL, so the zip carries the source too, not only a link): the
// version, the files and their SHA-256 are in third_party/ptouch-rs.json, the one place to change
// on an update (v0.36.0; plan section 3, Updating ptouch-rs). Both files sit untracked in
// ptouch-rs/; PTOUCH_EXE may point at the exe elsewhere. Packaging refuses a file whose SHA-256
// differs, an exe of another version, and SOURCE.txt or NOTICE that name another version.
// Run `npm run build` first (the npm script does).

import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses';
import { packager } from '@electron/packager';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_PTOUCH_VERSION, parseVersion, versionAtLeast } from '../src/main/parse.ts';
import { publishZip } from './package-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const releaseDir = join(root, 'release');
const appName = pkg.productName; // TapeTyper

function fail(msg) {
  console.error(`package: ${msg}`);
  process.exit(1);
}

// -- ptouch.exe and its source, checked against third_party/ptouch-rs.json ---------------------
const pin = JSON.parse(readFileSync(join(root, 'third_party', 'ptouch-rs.json'), 'utf8'));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const ptouch = process.env.PTOUCH_EXE || join(root, pin.exe.file);
const ptouchSource = join(root, pin.source.file);
const ptouchSourceName = basename(ptouchSource);
for (const [file, want] of [[ptouch, pin.exe], [ptouchSource, pin.source]]) {
  if (!existsSync(file)) fail(`${file} not found; download it from ${want.from}`);
  const got = sha256(file);
  if (got !== want.sha256) fail(`${file} has SHA-256 ${got}, third_party/ptouch-rs.json expects ${want.sha256} (${want.from})`);
}
const version = execFileSync(ptouch, ['--version'], { encoding: 'utf8' }).trim();
const v = parseVersion(version);
if (!v || v.join('.') !== pin.version) fail(`${ptouch} reports "${version}", third_party/ptouch-rs.json says ${pin.version}`);
if (!versionAtLeast(v, MIN_PTOUCH_VERSION)) fail(`ptouch ${pin.version} is older than the app accepts (${MIN_PTOUCH_VERSION.join('.')})`);
for (const f of ['third_party/ptouch-rs/SOURCE.txt', 'NOTICE']) {
  // The numbers in the text ("0.15.7," and "v0.15.7." count, "0.15.70" does not).
  const numbers = readFileSync(join(root, f), 'utf8').split(/[^0-9.]+/).map((t) => t.replace(/^\.+|\.+$/g, ''));
  if (!numbers.includes(pin.version)) fail(`${f} does not name ptouch-rs ${pin.version}`);
}
if (!existsSync(join(root, 'out', 'main', 'index.js'))) fail('out/ is missing; run npm run build');
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const dirty = git(['status', '--porcelain']).trim();
if (dirty && process.env.TAPETYPER_ALLOW_DIRTY !== '1') {
  fail('there are uncommitted changes; commit them first (the zip carries the source of the commit):\n' + dirty);
}
const commit = git(['rev-parse', '--short', 'HEAD']).trim();
const zipPath = join(releaseDir, `${appName}-${pkg.version}-win-x64${dirty ? '-uncommitted' : ''}.zip`);

// -- Electron app folder, assembled outside the project -----------------------------------------
const stage = mkdtempSync(join(tmpdir(), 'tapetyper-package-'));
try {
  const keep = (p) => p === '' || p === '/package.json' || p === '/out' || p.startsWith('/out/');
  const [built] = await packager({
    dir: root,
    out: stage,
    name: appName,
    executableName: appName,
    platform: 'win32',
    arch: 'x64',
    electronVersion: pkg.devDependencies.electron,
    appVersion: pkg.version,
    asar: true,
    prune: true,
    ignore: (p) => !keep(p.replace(/\\/g, '/')),
    overwrite: true,
    // The app icon (placeholder, plan section 12): made by `npm run make:icon`.
    icon: join(root, 'assets', 'icon', 'tapetyper.ico'),
    win32metadata: {
      CompanyName: appName,
      FileDescription: appName,
      ProductName: appName,
      InternalName: appName,
      OriginalFilename: `${appName}.exe`,
    },
  });
  const appFolder = join(stage, appName);
  renameSync(built, appFolder);

  // -- Electron fuses (security review 2026-11-22, finding 2; fixed 2026-11-30) ------------------
  // The released exe must not run as plain Node (ELECTRON_RUN_AS_NODE), take NODE_OPTIONS or
  // --inspect, or load the app from anywhere but its app.asar. The dev app and check:app are
  // unaffected (they run the Electron of node_modules).
  await flipFuses(join(appFolder, `${appName}.exe`), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  // -- ptouch and its licence -------------------------------------------------------------------
  copyFileSync(ptouch, join(appFolder, 'ptouch.exe'));
  cpSync(join(root, 'third_party', 'ptouch-rs'), join(appFolder, 'licenses', 'ptouch-rs'), { recursive: true });

  // -- the bundled font (in app.asar) and its licence (SIL OFL 1.1) -----------------------------
  cpSync(join(root, 'third_party', 'din-dortmund'), join(appFolder, 'licenses', 'DIN Dortmund'), { recursive: true });
  // The font files themselves too, next to their licence as the OFL wants:
  // someone can install DIN Dortmund to make matching labels in other programs. The app itself
  // uses its own copy in app.asar and needs no installed font.
  for (const f of ['DINDortmund-Regular.ttf', 'DINDortmund-Bold.ttf']) {
    copyFileSync(join(root, 'src', 'renderer', 'fonts', f), join(appFolder, 'licenses', 'DIN Dortmund', f));
  }

  // -- example lists: in Lists, where Open list… starts -------------------------------------------
  mkdirSync(join(appFolder, 'Lists'), { recursive: true });
  for (const f of readdirSync(join(root, 'examples')).filter((n) => n.endsWith('.tapetyper'))) {
    copyFileSync(join(root, 'examples', f), join(appFolder, 'Lists', f));
  }

  // -- TapeTyper's own licence and its source (GPL-3.0-or-later) ---------------------------------
  mkdirSync(join(appFolder, 'licenses', 'TapeTyper'), { recursive: true });
  copyFileSync(join(root, 'LICENSE'), join(appFolder, 'licenses', 'TapeTyper', 'LICENSE'));
  copyFileSync(join(root, 'NOTICE'), join(appFolder, 'licenses', 'TapeTyper', 'NOTICE'));
  mkdirSync(join(appFolder, 'source'), { recursive: true });
  const srcName = `${appName}-${pkg.version}-source`;
  git(['archive', '--format=zip', `--prefix=${srcName}/`, '-o', join(appFolder, 'source', `${srcName}.zip`), 'HEAD']);
  copyFileSync(ptouchSource, join(appFolder, 'source', ptouchSourceName));

  // -- zip: the only thing written into release/ ------------------------------------------------
  mkdirSync(releaseDir, { recursive: true });
  publishZip({ stageDir: stage, folderName: appName, zipPath });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(`ptouch: ${version}`);
console.log(`Source: ${commit}${dirty ? ' (uncommitted changes NOT included)' : ''}`);
console.log(`Zip:    ${zipPath}`);
