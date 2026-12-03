// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { errorLine, parseDoctor, parseInfo, parseVersion, versionAtLeast } from '../src/main/parse.ts';

// Fixtures in the exact format of ptouch-rs v0.15.7 execute_info (main.rs 764-821).
const FULL_18 = `Printer Information
  Model:          PT-D410
  Status:         Status reply
  Media type:     Laminated tape
  Media width:    18 mm
  Tape color:     White
  Text color:     Black

Tape Details
  Tape width:     120 px
  Max printable:  128 px
  Resolution:     180 DPI
  Tape size:      18 mm
  Margin:         1.0 mm
`;

describe('parseInfo', () => {
  it('reads model, media width, tape pixels and resolution', () => {
    expect(parseInfo(FULL_18)).toEqual({ model: 'PT-D410', mediaMm: 18, tapeDots: 120, dpi: 180, statusUnavailable: false });
  });

  it('reads Errors and an unknown tape width (CRLF line endings too)', () => {
    const out = FULL_18.replace('  Tape color:', '  Errors:         Cover open\n  Tape color:')
      .replace('120 px', 'unknown').replace(/\n/g, '\r\n');
    const r = parseInfo(out);
    expect(r.errors).toBe('Cover open');
    expect(r.tapeDots).toBeUndefined();
    expect(r.mediaMm).toBe(18);
  });

  it('"Errors: none" is not an error (bug 14)', () => {
    for (const v of ['none', 'None', 'no errors', '-']) {
      expect(parseInfo(FULL_18.replace('  Tape color:', `  Errors:         ${v}\n  Tape color:`)).errors).toBeUndefined();
    }
  });

  it('reads the short form when the tape status is unavailable', () => {
    const r = parseInfo('Model: PT-D410 (USB connected)\nTape status unavailable. Select the installed TZe width before printing.\n');
    expect(r).toEqual({ model: 'PT-D410', statusUnavailable: true });
  });

  it('12 mm tape', () => {
    const r = parseInfo(FULL_18.replace('18 mm', '12 mm').replace('120 px', '76 px'));
    expect([r.mediaMm, r.tapeDots]).toEqual([12, 76]);
  });

  it('3.5 mm tape, which ptouch reports as 4 mm, and 24 mm tape (v0.36.0)', () => {
    const r = parseInfo(FULL_18.replace('Media width:    18 mm', 'Media width:    4 mm').replace('120 px', '24 px'));
    expect([r.mediaMm, r.tapeDots]).toEqual([3.5, 24]);
    const w = parseInfo(FULL_18.replace('Media width:    18 mm', 'Media width:    24 mm').replace('120 px', '128 px'));
    expect([w.mediaMm, w.tapeDots]).toEqual([24, 128]);
  });

  it('does not take "Tape size" or "Max printable" for the tape width', () => {
    const r = parseInfo(FULL_18.replace('  Tape width:     120 px\n', ''));
    expect(r.tapeDots).toBeUndefined();
  });
});

describe('version', () => {
  it('parses `ptouch --version` and compares', () => {
    expect(parseVersion('ptouch 0.15.7\n')).toEqual([0, 15, 7]);
    expect(parseVersion('garbage')).toBeNull();
    expect(versionAtLeast([0, 15, 7], [0, 15, 7])).toBe(true);
    expect(versionAtLeast([0, 16, 0], [0, 15, 7])).toBe(true);
    expect(versionAtLeast([1, 0, 0], [0, 15, 7])).toBe(true);
    expect(versionAtLeast([0, 15, 6], [0, 15, 7])).toBe(false);
    expect(versionAtLeast([0, 9, 99], [0, 15, 7])).toBe(false);
  });
});

describe('parseDoctor', () => {
  it('returns the first USBPRINT instance id', () => {
    const json = JSON.stringify({ usbprint_devices: [{ model: 'PT-D410', instance_id: 'USB\\VID_04F9&PID_20DF\\X', verified: false }] });
    expect(parseDoctor(json)).toBe('USB\\VID_04F9&PID_20DF\\X');
    expect(parseDoctor('{"usbprint_devices":[]}')).toBeNull();
    expect(parseDoctor('not json')).toBeNull();
  });
});

describe('errorLine', () => {
  it('takes the Error: line without its prefix, skipping warnings', () => {
    expect(errorLine('WARN: something\nError: Device not found\n')).toBe('Device not found');
    expect(errorLine('just text\n')).toBe('just text');
    expect(errorLine('')).toBe('');
  });
});
