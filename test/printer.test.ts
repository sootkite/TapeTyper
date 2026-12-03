// SPDX-License-Identifier: GPL-3.0-or-later
// ptouch.ts and printer.ts against test/fake-ptouch.js: success, failure, absent,
// missing exe, version, no tape, driver fallback.

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { encodePng } from '../src/main/png.ts';
import { MSG, Printer, VC_REDIST_URL, dllMissing, printRefusal, printTimes } from '../src/main/printer.ts';
import { Ptouch, commandFor, locatePtouch, ptouchName, taskkillPath } from '../src/main/ptouch.ts';
import type { PrinterState } from '../src/shared/types.ts';

const FAKE = join(__dirname, 'fake-ptouch.js');
const dir = mkdtempSync(join(tmpdir(), 'tapetyper-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
// Exits 0 only if it was started with ELECTRON_RUN_AS_NODE=1 (the .js fake path).
writeFileSync(join(dir, 'env.js'), "process.exit(process.env.ELECTRON_RUN_AS_NODE === '1' ? 0 : 3);");

function fake(env: Record<string, string> = {}): Ptouch {
  return new Ptouch(commandFor(FAKE), { ...process.env, FAKE_PTOUCH_MODE: 'ok', FAKE_PTOUCH_DELAY: '50', ...env });
}

/** The same runner, with every call's arguments recorded. */
function recording(inner: Ptouch): { spy: Ptouch; calls: string[][] } {
  const calls: string[][] = [];
  const spy = {
    run: (args: readonly string[], onStderr?: (stderr: string) => void) => { calls.push([...args]); return inner.run(args, onStderr); },
    kill: () => inner.kill(),
  } as unknown as Ptouch;
  return { spy, calls };
}

function png(height: number, width = 200): string {
  const p = join(dir, `strip-${height}-${width}.png`);
  writeFileSync(p, encodePng({ width, height, px: new Uint8Array(width * height) }));
  return p;
}

describe('ptouch runner', () => {
  it('locates ptouch.exe next to the exe (packaged) or via PTOUCH_EXE (dev); null if missing', () => {
    expect(locatePtouch({ packaged: false, exeDir: '', appDir: dir, env: { PTOUCH_EXE: FAKE } })).toBe(FAKE);
    expect(locatePtouch({ packaged: true, exeDir: dir, appDir: dir, env: { PTOUCH_EXE: FAKE } })).toBeNull();
    expect(locatePtouch({ packaged: false, exeDir: '', appDir: dir, env: {} })).toBeNull();
  });

  it('stops ptouch with taskkill from System32, never one found through PATH', () => {
    expect(taskkillPath({ SystemRoot: 'D:\\Win' })).toBe(join('D:\\Win', 'System32', 'taskkill.exe'));
    expect(taskkillPath({})).toBe(join('C:\\Windows', 'System32', 'taskkill.exe'));
    if (process.platform === 'win32') expect(existsSync(taskkillPath())).toBe(true);
  });

  it('looks for ptouch.exe on Windows and ptouch on macOS and Linux', () => {
    const exeDir = mkdtempSync(join(dir, 'exe-'));
    writeFileSync(join(exeDir, 'ptouch'), '');
    expect(ptouchName('win32')).toBe('ptouch.exe');
    expect(ptouchName('darwin')).toBe('ptouch');
    expect(ptouchName('linux')).toBe('ptouch');
    expect(locatePtouch({ packaged: true, exeDir, appDir: dir, env: {}, platform: 'linux' })).toBe(join(exeDir, 'ptouch'));
    expect(locatePtouch({ packaged: true, exeDir, appDir: dir, env: {}, platform: 'darwin' })).toBe(join(exeDir, 'ptouch'));
    expect(locatePtouch({ packaged: true, exeDir, appDir: dir, env: {}, platform: 'win32' })).toBeNull();
    expect(MSG.missing).toContain(`${ptouchName()} not found`);
  });

  it('runs calls one after another, never overlapping', async () => {
    const p = fake();
    const order: string[] = [];
    const a = p.run(['print', '-i', png(120), '--binarize', 'threshold']).then((r) => { order.push('print'); return r; });
    const b = p.run(['--version']).then((r) => { order.push('version'); return r; });
    const [ra, rb] = await Promise.all([a, b]);
    expect(order).toEqual(['print', 'version']);
    expect(ra.code).toBe(0);
    expect(rb.stdout.trim()).toBe('ptouch 0.15.7');
  });

  it('reports a start failure instead of throwing', async () => {
    const r = await new Ptouch([join(dir, 'missing.exe')]).run(['info']);
    expect(r.code).toBeNull();
    expect(r.spawnError).toBeTruthy();
  });
});

describe('printer state', () => {
  it('ready: model and tape from info', async () => {
    const states: PrinterState[] = [];
    const pr = new Printer(fake({ FAKE_PTOUCH_TAPE: '12' }), (s) => states.push(s));
    const s = await pr.refresh();
    expect(s).toMatchObject({ phase: 'ready', model: 'PT-D410', tapeMm: 12, tapeDots: 76, dpi: 180, selector: [] });
    expect(s.message).toBe('PT-D410 · 12 mm');
    expect(states.at(-1)).toBe(s);
  });

  it('a printer at 360 dpi: not ready, the status says why, Print stays off (v0.36.2)', async () => {
    const s = await new Printer(fake({ FAKE_PTOUCH_DPI: '360' })).refresh();
    expect(s).toMatchObject({ phase: 'error', dpi: 360, message: '✕ PT-D410 prints at 360 dpi; TapeTyper works with 180 dpi printers only.' });
    expect(printRefusal(s, 120)).toBe(s.message);
  });

  it('ready with 3.5 mm tape (reported as 4 mm) and with 24 mm tape (v0.36.0)', async () => {
    const a = await new Printer(fake({ FAKE_PTOUCH_TAPE: '3.5' })).refresh();
    expect(a).toMatchObject({ phase: 'ready', tapeMm: 3.5, tapeDots: 24, message: 'PT-D410 · 3.5 mm' });
    const b = await new Printer(fake({ FAKE_PTOUCH_TAPE: '24' })).refresh();
    expect(b).toMatchObject({ phase: 'ready', tapeMm: 24, tapeDots: 128, message: 'PT-D410 · 24 mm' });
  });

  it('absent: the message of the plan, ptouch text as detail', async () => {
    const s = await new Printer(fake({ FAKE_PTOUCH_MODE: 'absent' })).refresh();
    expect(s.phase).toBe('absent');
    expect(s.message).toBe(MSG.absent);
    expect(s.detail).toBe('Device not found');
  });

  it('ptouch.exe missing', async () => {
    expect((await new Printer(null).refresh()).message).toBe(MSG.missing);
    const s = await new Printer(new Ptouch([join(dir, 'missing.exe')])).refresh();
    expect([s.phase, s.message]).toEqual(['error', MSG.missing]);
  });

  it('too old a ptouch', async () => {
    const s = await new Printer(fake({ FAKE_PTOUCH_MODE: 'old' })).refresh();
    expect(s.phase).toBe('error');
    expect(s.message).toContain('0.15.2');
  });

  it('ptouch cannot start for a missing DLL (no Visual C++ runtime): says what to install', async () => {
    const s = await new Printer(fake({ FAKE_PTOUCH_MODE: 'noruntime' })).refresh();
    expect([s.phase, s.message]).toEqual(['error', MSG.noRuntime]);
    expect(s.message).toContain('Microsoft Visual C++ Redistributable');
    expect(s.detail).toContain(VC_REDIST_URL);
    expect([dllMissing(0xC0000135), dllMissing(-1073741515), dllMissing(1), dllMissing(null)]).toEqual([true, true, false, false]);
  });

  it('no tape reported, and printer errors: not ready', async () => {
    const a = await new Printer(fake({ FAKE_PTOUCH_MODE: 'notape' })).refresh();
    expect([a.phase, a.message]).toEqual(['error', 'PT-D410 · no tape detected']);
    const b = await new Printer(fake({ FAKE_PTOUCH_MODE: 'error' })).refresh();
    expect([b.phase, b.message]).toEqual(['error', 'PT-D410 · Cover open']);
  });

  it('experimental refusal: selects the USBPRINT device from doctor and keeps the selector', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_MODE: 'experimental' }));
    const s = await pr.refresh();
    expect(s.phase).toBe('ready');
    expect(s.selector).toEqual(['--usbprint', 'USB\\VID_04F9&PID_20DF\\FAKE0001']);
    expect((await pr.print(png(120))).ok).toBe(true);
  });

  it('a stored selector that stopped working (another USB port) is found again (bug 6)', async () => {
    const cfg = join(dir, 'fake-port.json');
    writeFileSync(cfg, JSON.stringify({ mode: 'experimental', instanceId: 'USB\\PORT1' }));
    const pr = new Printer(fake({ FAKE_PTOUCH_FILE: cfg }));
    expect((await pr.refresh()).selector).toEqual(['--usbprint', 'USB\\PORT1']);
    writeFileSync(cfg, JSON.stringify({ mode: 'experimental', instanceId: 'USB\\PORT2' }));
    const s = await pr.refresh();
    expect(s.phase).toBe('ready');
    expect(s.selector).toEqual(['--usbprint', 'USB\\PORT2']);
  });

  it('unplugged with a stored selector: absent, and the stale selector is dropped', async () => {
    const cfg = join(dir, 'fake-unplug.json');
    writeFileSync(cfg, JSON.stringify({ mode: 'experimental' }));
    const pr = new Printer(fake({ FAKE_PTOUCH_FILE: cfg }));
    expect((await pr.refresh()).phase).toBe('ready');
    writeFileSync(cfg, JSON.stringify({ mode: 'absent' }));
    const s = await pr.refresh();
    expect(s.phase).toBe('absent');
    expect(s.selector).toEqual([]);
  });

  it.skipIf(process.platform !== 'win32')('ELECTRON_RUN_AS_NODE reaches only the .js fake, never an exe', async () => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    const exe = await new Ptouch(['cmd.exe', '/d', '/c', 'set'], env).run([]);
    expect(exe.stdout).not.toMatch(/^ELECTRON_RUN_AS_NODE=/m);
    const js = await new Ptouch(commandFor(join(dir, 'env.js')), env).run([]);
    expect(js.code).toBe(0);
  });
});

const REAL = join(__dirname, '..', 'ptouch-rs', 'ptouch.exe');

describe('real ptouch.exe (only if ptouch-rs/ptouch.exe exists)', () => {
  it.skipIf(!existsSync(REAL))('passes the version check and reads a state (absent without a printer)', async () => {
    const s = await new Printer(new Ptouch([REAL])).refresh();
    if (s.phase === 'absent') expect(s.detail).toBe('Device not found');
    else expect(['ready', 'error']).toContain(s.phase); // printer connected
    expect(s.message).not.toBe(MSG.missing);
    expect(s.message).not.toContain('needs');
  }, 30000);
});

describe('printing', () => {
  it('success: exit 0 and ptouch\'s own line; state back to ready', async () => {
    const out = join(dir, 'printed.png');
    const pr = new Printer(fake({ FAKE_PTOUCH_OUT: out }));
    await pr.refresh();
    const file = png(120, 1800);
    const job = pr.print(file);
    expect(pr.state.phase).toBe('printing');
    const r = await job;
    expect(r).toMatchObject({ ok: true, code: 0 });
    expect(r.stdout.trim()).toBe('Printed 1 copy (254.0 mm of tape each)');
    expect(pr.state.phase).toBe('ready');
    expect(readFileSync(out)).toEqual(readFileSync(file));
  });

  it('failure: exit 1 with stderr', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_MODE: 'fail' }));
    await pr.refresh();
    const r = await pr.print(png(120));
    expect(r).toMatchObject({ ok: false, code: 1 });
    expect(r.stderr).toContain('Error: Printer reported an error: Tape end');
  });

  it('CLI contract: a strip is refused unless its height equals the printer\'s tape pixels', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_TAPE: '12' }));
    const st = await pr.refresh();
    expect(printRefusal(st, 76)).toBeNull();
    expect(printRefusal(st, 120)).toBe('Strip height 120 dots does not match the tape (76 px)');
    expect(printRefusal(st, 75)).toMatch(/does not match/);
    // Not ready: the printer's own message, whatever the height.
    const absent = await new Printer(fake({ FAKE_PTOUCH_MODE: 'absent' })).refresh();
    expect(printRefusal(absent, 76)).toBe(MSG.absent);
    expect(printRefusal({ phase: 'printing', selector: [], tapeDots: 76 }, 76)).toBe('Printer not ready');
    expect(printRefusal({ phase: 'ready', selector: [] }, 76)).toMatch(/does not match/); // no tape known
  });

  it('the fake enforces the same contract, so a wrong height cannot pass a print test unnoticed', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_TAPE: '12' }));
    await pr.refresh();
    const r = await pr.print(png(120));
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain('PNG height 120 != tape width 76 px');
  });

  it('refuses to print when not ready, without starting ptouch', async () => {
    const out = join(dir, 'not-printed.png');
    const { spy, calls } = recording(fake({ FAKE_PTOUCH_MODE: 'absent', FAKE_PTOUCH_OUT: out }));
    const pr = new Printer(spy);
    await pr.refresh();
    const before = calls.length;
    const r = await pr.print(png(120));
    expect(r).toMatchObject({ ok: false, code: null, stderr: MSG.absent });
    expect(calls.length).toBe(before);
    expect(existsSync(out)).toBe(false);
  });

  it('the print call follows the CLI contract: selector, -i, --binarize threshold, --debug, --job-timeout', async () => {
    const { spy, calls } = recording(fake({ FAKE_PTOUCH_MODE: 'experimental' }));
    const pr = new Printer(spy);
    await pr.refresh();
    const file = png(120);
    expect((await pr.print(file, 1000)).ok).toBe(true);
    expect(calls.at(-1)).toEqual([
      'print', '--usbprint', 'USB\\VID_04F9&PID_20DF\\FAKE0001', '-i', file,
      '--binarize', 'threshold', '--debug', '--job-timeout', '230',
    ]);
  });

  it('timeouts scale with the label length', () => {
    expect(printTimes(0)).toEqual({ jobTimeoutS: 30, graceMs: 2000 });
    // 1 m: sending may take the whole print time (50 s at 20 mm/s); 230 s leaves room.
    expect(printTimes(1000)).toEqual({ jobTimeoutS: 230, graceMs: 52000 });
  });

  it('no confirmation after the label was sent: stopped after the grace time, counts as sent', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_MODE: 'unconfirmed', FAKE_PTOUCH_DELAY: '100' }));
    await pr.refresh();
    const t0 = Date.now();
    const r = await pr.print(png(120), 30, { jobTimeoutS: 600, graceMs: 300 });
    expect(r).toMatchObject({ ok: true, unconfirmed: true });
    expect(r.stderr).toContain('awaiting device status');
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(pr.state.phase).toBe('ready');
  });

  it('ptouch exits with "completion is unconfirmed" (job timeout): also counts as sent', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_MODE: 'unconfirmed-quiet', FAKE_PTOUCH_DELAY: '50' }));
    await pr.refresh();
    const r = await pr.print(png(120), 30, { jobTimeoutS: 1, graceMs: 60000 });
    expect(r).toMatchObject({ ok: true, unconfirmed: true, code: 1 });
  });

  it('a normal confirmation before the grace time ends is a plain success', async () => {
    const pr = new Printer(fake({ FAKE_PTOUCH_DELAY: '400' }));
    await pr.refresh();
    const r = await pr.print(png(120), 30, { jobTimeoutS: 30, graceMs: 2000 });
    expect(r).toMatchObject({ ok: true, unconfirmed: false, code: 0 });
  });

});
