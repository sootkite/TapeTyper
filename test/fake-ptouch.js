#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Fake ptouch CLI for print tests without a printer (CONTRIBUTING.md). Simulates exit codes, delays
// and stderr with the output format of ptouch-rs v0.15.7 (crates/ptouch-cli/src/main.rs).
//
// Mode from the JSON file in FAKE_PTOUCH_FILE (re-read on every call, so it can change while
// the app runs), else from the environment:
//   mode     FAKE_PTOUCH_MODE   ok | absent | fail | notape | error | experimental | old |
//                               unconfirmed | unconfirmed-quiet | noruntime
//            noruntime: every call ends as Windows ends a program whose DLL is missing
//            (0xC0000135), as ptouch.exe without the Visual C++ runtime.
//            unconfirmed: like the PT-D410 through Windows' printer driver: the label is sent
//            (logged with --debug), then no confirmation comes until --job-timeout, then
//            exit 1 "Label sent, but completion is unconfirmed…". unconfirmed-quiet: the same
//            without the debug line.
//   delayMs  FAKE_PTOUCH_DELAY  print duration in ms (default 300)
//   tapeMm   FAKE_PTOUCH_TAPE   3.5 | 6 | 9 | 12 | 18 | 24 (default 18; 3.5 is reported as 4 mm)
//   tapePx   (file only)        tape pixels to report instead of tape.rs's for tapeMm (a
//                               printer whose tape height the app has to learn)
//   dpi      FAKE_PTOUCH_DPI    the resolution `info` reports (default 180; 360 as the old PT-9700PC)
//   out      FAKE_PTOUCH_OUT    copy each printed PNG here (for inspection)
//   instanceId FAKE_PTOUCH_ID   the USBPRINT instance id `doctor` reports; `--usbprint` with
//                               another id finds no device (as after a change of USB port)
// `print` also checks the CLI contract: the PNG height must equal the tape pixels.

'use strict';
const fs = require('node:fs');

const TAPE_PX = { 3.5: 24, 6: 32, 9: 52, 12: 76, 18: 120, 24: 128 };

function config() {
  let file = {};
  const p = process.env.FAKE_PTOUCH_FILE;
  if (p && fs.existsSync(p)) {
    try { file = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { file = {}; }
  }
  return {
    mode: file.mode ?? process.env.FAKE_PTOUCH_MODE ?? 'ok',
    delayMs: Number(file.delayMs ?? process.env.FAKE_PTOUCH_DELAY ?? 300),
    tapeMm: Number(file.tapeMm ?? process.env.FAKE_PTOUCH_TAPE ?? 18),
    tapePx: file.tapePx === undefined ? undefined : Number(file.tapePx),
    dpi: Number(file.dpi ?? process.env.FAKE_PTOUCH_DPI ?? 180),
    out: file.out ?? process.env.FAKE_PTOUCH_OUT,
    instanceId: file.instanceId ?? process.env.FAKE_PTOUCH_ID ?? 'USB\\VID_04F9&PID_20DF\\FAKE0001',
  };
}

const args = process.argv.slice(2);
const c = config();
const fail = (msg, code = 1) => { process.stderr.write(`Error: ${msg}\n`); process.exit(code); };
const usbprint = args.includes('--usbprint');

if (c.mode === 'noruntime') process.exit(-1073741515);

if (args[0] === '--version' || args[0] === '-V') {
  process.stdout.write(`ptouch ${c.mode === 'old' ? '0.15.2' : '0.15.7'}\n`);
  process.exit(0);
}

function needDevice() {
  if (c.mode === 'absent') fail('Device not found');
  if (usbprint && args[args.indexOf('--usbprint') + 1] !== c.instanceId) {
    fail('USBPRINT open: no matching P-touch USBPRINT device. Run `ptouch doctor` or refresh the printer list.');
  }
  if (c.mode === 'experimental' && !usbprint) {
    fail('PT-D410 via USBPRINT is experimental and is not selected automatically; select it with --usbprint (see ptouch doctor)');
  }
}

switch (args[0]) {
  case 'info': {
    needDevice();
    if (c.mode === 'notape') {
      process.stdout.write('Model: PT-D410 (USB connected)\nTape status unavailable. Select the installed TZe width before printing.\n');
      process.exit(0);
    }
    const px = c.tapePx ?? TAPE_PX[c.tapeMm];
    const lines = [
      'Printer Information',
      '  Model:          PT-D410',
      `  Status:         ${c.mode === 'error' ? 'Error occurred' : 'Status reply'}`,
      '  Media type:     Laminated tape',
      `  Media width:    ${c.tapeMm === 3.5 ? 4 : c.tapeMm} mm`, // ptouch calls 3.5 mm tape 4 mm
      '  Tape color:     White',
      '  Text color:     Black',
    ];
    if (c.mode === 'error') lines.push('  Errors:         Cover open');
    lines.push('', 'Tape Details', px ? `  Tape width:     ${px} px` : '  Tape width:     unknown',
      '  Max printable:  128 px', `  Resolution:     ${c.dpi} DPI`, `  Tape size:      ${c.tapeMm} mm`, '  Margin:         1.0 mm');
    process.stdout.write(lines.join('\n') + '\n');
    process.exit(0);
    break;
  }
  case 'doctor': {
    process.stdout.write(JSON.stringify({
      version: '0.15.7',
      usbprint_devices: [{ model: 'PT-D410', instance_id: c.instanceId, verified: false }],
    }, null, 2) + '\n');
    process.exit(0);
    break;
  }
  case 'print': {
    const i = args.indexOf('-i');
    const png = i >= 0 ? args[i + 1] : undefined;
    if (!png) fail('nothing to print (provide text, --image, or --layout)');
    if (args[args.indexOf('--binarize') + 1] !== 'threshold') fail('fake-ptouch: expected --binarize threshold', 2);
    needDevice();
    let buf;
    try { buf = fs.readFileSync(png); } catch (e) { fail(`Cannot open ${png}: ${e.message}`); }
    // IHDR: width at byte 16, height at byte 20 (big-endian).
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    const px = c.tapePx ?? TAPE_PX[c.tapeMm];
    if (height !== px) fail(`fake-ptouch: PNG height ${height} != tape width ${px} px (the real CLI would rescale)`);
    if (c.out) fs.copyFileSync(png, c.out);
    const debug = args.includes('--debug');
    const t = args.indexOf('--job-timeout');
    const jobTimeoutS = t >= 0 ? Number(args[t + 1]) : 600;
    const sent = () => {
      if (debug && c.mode !== 'unconfirmed-quiet') {
        process.stderr.write('[2026-11-15T12:00:00Z DEBUG ptouch_core::session] Sent all 12 commands, 10 raster lines, '
          + `${width * 16} bytes in 0.050s; awaiting device status
`);
      }
    };
    if (c.mode === 'unconfirmed' || c.mode === 'unconfirmed-quiet') {
      setTimeout(sent, c.delayMs);
      setTimeout(() => fail('Label sent, but completion is unconfirmed. Check the printer before retrying; the label may already have printed'),
        jobTimeoutS * 1000);
      break;
    }
    setTimeout(sent, c.delayMs / 2);
    setTimeout(() => {
      if (c.mode === 'fail') fail('Printer reported an error: Tape end');
      process.stdout.write(`Printed 1 copy (${(width / 180 * 25.4).toFixed(1)} mm of tape each)\n`);
      process.exit(0);
    }, c.delayMs);
    break;
  }
  default:
    process.stderr.write(`error: unrecognized subcommand '${args[0] ?? ''}'\n`);
    process.exit(2);
}
