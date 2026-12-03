// SPDX-License-Identifier: GPL-3.0-or-later
// No-printer pipeline check (plan section 3):
//   ptouch print -i a.png -w <H> -o b.png --binarize threshold
// must give back b.png equal to a.png pixel for pixel.
//
// Usage: npm run check:pipeline [-- extra.png ...]
// Needs PTOUCH_EXE. Always checks a generated test bitmap; any extra PNG paths (e.g. a file
// written by Export PNG) are checked as well.
//
// Before that (v0.36.0), what TapeTyper relies on and a new ptouch-rs version could change,
// as far as it can be seen without a printer (plan section 3, Updating ptouch-rs): the options
// TapeTyper passes, `doctor --json`, `info` without a printer, the wording TapeTyper looks for
// in ptouch's output (searched in the exe itself), and the DLLs the exe needs.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { PNG } from 'pngjs';
import { encodePng } from '../src/main/png.ts';
import { EXPERIMENTAL, MIN_PTOUCH_VERSION, SENT_MARK, UNCONFIRMED, parseDoctor, parseVersion, versionAtLeast } from '../src/main/parse.ts';
import type { Bitmap } from '../src/shared/types.ts';

const H = 120; // PT-D410, 18 mm tape at 180 dpi

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

function decode(buf: Buffer): Bitmap {
  const png = PNG.sync.read(buf);
  const px = new Uint8Array(png.width * png.height);
  for (let i = 0; i < px.length; i++) {
    const o = i * 4;
    const luma = (png.data[o] + png.data[o + 1] + png.data[o + 2]) / 3;
    px[i] = luma < 128 ? 1 : 0;
  }
  return { width: png.width, height: png.height, px };
}

/** Text-like detail: single-dot lines, a checkerboard, 1–4-dot stems and gaps. Ink < 50%. */
function testBitmap(): Bitmap {
  const width = 400;
  const px = new Uint8Array(width * H);
  const set = (x: number, y: number) => { px[y * width + x] = 1; };
  for (let x = 0; x < width; x++) { set(x, 4); set(x, H - 5); }          // single-dot rows
  for (let y = 0; y < H; y++) { set(0, y); set(width - 1, y); }           // single-dot columns
  for (let y = 10; y < 40; y++) for (let x = 10; x < 60; x++) if ((x + y) % 2 === 0) set(x, y);
  let x = 70;
  for (let w = 1; w <= 4; w++) for (let g = 1; g <= 4; g++) {             // stems w, gaps g
    for (let y = 10; y < 110; y++) for (let k = 0; k < w; k++) set(x + k, y);
    x += w + g;
  }
  for (let i = 0; i < 100; i++) set(200 + i, 10 + i);                     // diagonal
  for (let i = 0; i < 100; i++) set(399 - 90 + Math.floor(i * 0.8), 10 + i);
  return { width, height: H, px };
}

/** The DLL names an exe imports (its PE import table). */
function peImports(d: Buffer): string[] {
  const pe = d.readUInt32LE(0x3c);
  const sections = d.readUInt16LE(pe + 6);
  const opt = pe + 24;
  const dataDirs = opt + (d.readUInt16LE(opt) === 0x20b ? 112 : 96);
  const importRva = d.readUInt32LE(dataDirs + 8);
  const firstSection = opt + d.readUInt16LE(pe + 20);
  const offset = (rva: number): number => {
    for (let i = 0; i < sections; i++) {
      const s = firstSection + 40 * i;
      const va = d.readUInt32LE(s + 12), size = Math.max(d.readUInt32LE(s + 8), d.readUInt32LE(s + 16));
      if (rva >= va && rva < va + size) return rva - va + d.readUInt32LE(s + 20);
    }
    throw new Error(`RVA ${rva} is in no section`);
  };
  const names: string[] = [];
  for (let o = offset(importRva); d.readUInt32LE(o + 12) !== 0; o += 20) {
    const n = offset(d.readUInt32LE(o + 12));
    names.push(d.toString('latin1', n, d.indexOf(0, n)));
  }
  return [...new Set(names.map((x) => x.toLowerCase()))];
}

function compare(name: string, a: Bitmap, b: Bitmap): boolean {
  if (a.width !== b.width || a.height !== b.height) {
    console.error(`  ${name}: size differs: in ${a.width}x${a.height}, out ${b.width}x${b.height}`);
    return false;
  }
  let diff = 0, first = -1;
  for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) { diff++; if (first < 0) first = i; }
  if (diff) {
    console.error(`  ${name}: ${diff} pixels differ, first at x=${first % a.width}, y=${Math.floor(first / a.width)}`);
    return false;
  }
  console.log(`  ${name}: ${a.width}x${a.height}, identical`);
  return true;
}

const exe = process.env.PTOUCH_EXE;
if (!exe) fail('PTOUCH_EXE is not set. Point it at ptouch.exe, e.g. PTOUCH_EXE=ptouch-rs\\ptouch.exe');
if (!existsSync(exe)) fail(`PTOUCH_EXE points to a missing file: ${exe}`);

const run = (args: string[]) => spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
const ver = run(['--version']);
const version = parseVersion(ver.stdout ?? '');
if (ver.status !== 0 || !version) fail(`could not read ptouch version: ${ver.stderr || ver.stdout}`);
if (!versionAtLeast(version, MIN_PTOUCH_VERSION)) fail(`ptouch ${version.join('.')} is older than ${MIN_PTOUCH_VERSION.join('.')}`);
console.log(`ptouch ${version.join('.')} at ${exe}`);

// -- What TapeTyper relies on, checked without a printer (v0.36.0) ------------------------------
const problems: string[] = [];
const need = (ok: boolean, what: string) => { if (ok) console.log(`  ok: ${what}`); else problems.push(what); };

// The options TapeTyper passes (printer.ts: info, doctor, print).
const help = (cmd: string) => { const r = run([cmd, '--help']); return `${r.stdout}${r.stderr}`; };
const printHelp = help('print');
for (const opt of ['--image', '--binarize', '--debug', '--job-timeout', '--usbprint']) need(printHelp.includes(opt), `print takes ${opt}`);
need(help('info').includes('--usbprint'), 'info takes --usbprint');
need(help('doctor').includes('--json'), 'doctor takes --json');

// `doctor --json`: JSON with a usbprint_devices list (parse.ts parseDoctor reads the first id).
const doc = run(['doctor', '--json']);
let docOk = false;
try { docOk = doc.status === 0 && Array.isArray(JSON.parse(doc.stdout).usbprint_devices); } catch { /* not JSON */ }
need(docOk, 'doctor --json gives JSON with usbprint_devices');
if (docOk && parseDoctor(doc.stdout)) console.log(`  (a USBPRINT printer is connected: ${parseDoctor(doc.stdout)})`);

// `info`: without a printer exit 1 and "Error: …" (printer.ts: Printer not found); with one, exit 0.
const info = run(['info']);
need((info.status !== 0 && /^Error:/m.test(info.stderr)) || (info.status === 0 && /Media width:/.test(info.stdout)),
  'info: exit 1 with "Error: …" without a printer (or exit 0 with the printer)');

// Wording TapeTyper looks for in ptouch's output, which only a printer would show: searched in
// the exe, where the program keeps its texts. A miss means ptouch-rs reworded it.
const bin = readFileSync(exe);
const words: Array<[string, string]> = [
  [SENT_MARK.source, 'parse.ts SENT_MARK: everything is sent (--debug)'],
  [UNCONFIRMED.source, 'parse.ts UNCONFIRMED: sent but not confirmed'],
  [EXPERIMENTAL.source, 'parse.ts EXPERIMENTAL: automatic selection refuses the printer'],
  ['Model', 'parse.ts parseInfo: Model'],
  ['Media width', 'parse.ts parseInfo: Media width'],
  ['Tape width', 'parse.ts parseInfo: Tape width'],
  ['Resolution', 'parse.ts parseInfo: Resolution'],
  ['Errors', 'parse.ts parseInfo: Errors'],
  ['Tape status unavailable', 'parse.ts parseInfo: no tape status'],
  ['usbprint_devices', 'parse.ts parseDoctor: usbprint_devices'],
  ['instance_id', 'parse.ts parseDoctor: instance_id'],
];
for (const [text, what] of words) need(bin.includes(text), `"${text}" in ptouch.exe (${what})`);

// The DLLs it needs: Windows' own, plus the Visual C++ runtime (README, plan section 3).
const KNOWN = /^(kernel32|ntdll|setupapi|cfgmgr32|bcryptprimitives|advapi32|user32|ws2_32|ole32|oleaut32|shell32|bcrypt|crypt32|userenv|winusb|hid|api-ms-win-.*|vcruntime140(_1)?)\.dll$/i;
const dlls = peImports(bin);
console.log(`  DLLs: ${dlls.join(', ')}`);
for (const d of dlls.filter((d) => !KNOWN.test(d))) problems.push(`needs ${d}: not one TapeTyper knows; check that Windows has it, or add it to the README`);

if (problems.length) fail(`ptouch ${version.join('.')} differs from what TapeTyper expects:\n  - ${problems.join('\n  - ')}`);

const inputs: Array<{ name: string; buf: Buffer }> = [{ name: 'generated test bitmap', buf: encodePng(testBitmap()) }];
for (const p of process.argv.slice(2)) inputs.push({ name: basename(p), buf: readFileSync(p) });

const dir = mkdtempSync(join(tmpdir(), 'tapetyper-pipeline-'));
let ok = true;
try {
  inputs.forEach(({ name, buf }, i) => {
    const a = decode(buf);
    if (a.height !== H) console.warn(`  ${name}: height ${a.height} is not ${H}; ptouch will rescale it`);
    const aPath = join(dir, `a${i}.png`);
    const bPath = join(dir, `b${i}.png`);
    writeFileSync(aPath, buf);
    const r = spawnSync(exe, ['print', '-i', aPath, '-w', String(H), '-o', bPath, '--binarize', 'threshold'],
      { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) {
      console.error(`  ${name}: ptouch exited ${r.status}: ${(r.stderr || r.stdout).trim()}`);
      ok = false;
      return;
    }
    if (!existsSync(bPath)) { console.error(`  ${name}: ptouch wrote no output`); ok = false; return; }
    ok = compare(name, a, decode(readFileSync(bPath))) && ok;
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (!ok) fail('pipeline check failed');
console.log('PASS: ptouch keeps the PNG unchanged');
