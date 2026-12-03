// SPDX-License-Identifier: GPL-3.0-or-later
// Printer state (plan sections 3, 8, 9): `ptouch info` -> PrinterState, the version check, the
// USBPRINT selector fallback (only if plain `info` is refused as experimental), and the print
// call itself. Refreshed at startup, before Print and on a click on the status dot. No
// Electron imports (tested with test/fake-ptouch.js).

import { PRINT_DPI } from '../shared/settings.ts';
import type { PrinterState } from '../shared/types.ts';
import { EXPERIMENTAL, MIN_PTOUCH_VERSION, SENT_MARK, UNCONFIRMED, errorLine, parseDoctor, parseInfo, parseVersion, versionAtLeast } from './parse.ts';
import { ptouchName, type Ptouch, type RunResult } from './ptouch.ts';

/** Status bar texts (plan section 4). */
export const MSG = {
  missing: `✕ ${ptouchName()} not found next to the app. Typing and Export still work.`,
  // The driver hint sits behind an info icon in the bar (v0.14.0).
  absent: 'Printer not found. Check USB and power.',
  // ptouch.exe needs the Microsoft Visual C++ runtime (VCRUNTIME140.dll), which most PCs have
  // but a fresh Windows may not; neither Electron nor the zip brings it (2026-11-30).
  noRuntime: `✕ ${ptouchName()} could not start: install the Microsoft Visual C++ Redistributable. Typing and Export still work.`,
  // A printer at another resolution than the one TapeTyper draws at (v0.36.2).
  otherDpi: (model: string, dpi: number) => `✕ ${model} prints at ${dpi} dpi; TapeTyper works with ${PRINT_DPI} dpi printers only.`,
  tooOld: (v: string) => `✕ ${ptouchName()} is version ${v}; TapeTyper needs ${MIN_PTOUCH_VERSION.join('.')} or newer.`,
  noTape: (model: string) => `${model} · no tape detected`,
  printerError: (model: string, err: string) => `${model} · ${err}`,
  ready: (model: string, mm: number) => `${model} · ${mm} mm`,
};

/** Microsoft's page with the Visual C++ Redistributable downloads. */
export const VC_REDIST_URL = 'https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist';

/**
 * Windows could not start the program because a DLL it needs is missing (STATUS_DLL_NOT_FOUND,
 * 0xC0000135; Node reports it unsigned, the signed form is accepted too).
 */
export function dllMissing(code: number | null): boolean {
  return code === 0xC0000135 || code === -1073741515;
}

/**
 * Waiting for the printer's confirmation (found in the first print on the PT-D410,
 * 2026-11-15). Through Windows' own printer driver (`--usbprint`) the label prints, but ptouch
 * then waits for a "printing completed" status that never arrives, until `--job-timeout`
 * (default 600 s) and exits 1 with "Label sent, but completion is unconfirmed…". So print runs
 * with `--debug`: its log says when everything is sent ("…awaiting device status"); after
 * that ptouch gets the label's print time plus a margin to confirm, then it is stopped and
 * the job counts as sent. `--job-timeout` is a backstop scaled to the length (it also bounds
 * sending, so it must never cut a long label off).
 */
export const PRINT_MM_PER_S = 20; // PT-D410 print speed (Brother: up to 20 mm/s)

export interface PrintTimes {
  /** `--job-timeout` in seconds (sending + confirmation). */
  jobTimeoutS: number;
  /** After the "sent" log line: how long ptouch may still wait for the confirmation. */
  graceMs: number;
}

export function printTimes(lengthMm: number): PrintTimes {
  return {
    jobTimeoutS: Math.ceil(30 + lengthMm / 5),
    graceMs: Math.ceil(2000 + (lengthMm / PRINT_MM_PER_S) * 1000),
  };
}

/**
 * Why a strip cannot be printed in this printer state, or null when it can. CLI contract
 * (plan section 3): the PNG height must equal the printer's tape pixels, or ptouch rescales it.
 */
export function printRefusal(st: PrinterState, stripHeight: number): string | null {
  if (st.phase !== 'ready') return st.message ?? 'Printer not ready';
  if (stripHeight !== st.tapeDots) return `Strip height ${stripHeight} dots does not match the tape (${st.tapeDots} px)`;
  return null;
}

export interface PrintResult {
  ok: boolean;
  /** Sent completely, but the printer did not confirm (counts as printed). */
  unconfirmed: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

export class Printer {
  private st: PrinterState = { phase: 'checking', selector: [] };
  private versionOk = false;
  private refreshing: Promise<PrinterState> | null = null;

  constructor(
    private readonly ptouch: Ptouch | null,
    private readonly onState: (s: PrinterState) => void = () => {},
  ) {}

  get state(): PrinterState {
    return this.st;
  }

  private set(s: PrinterState): PrinterState {
    this.st = s;
    this.onState(s);
    return s;
  }

  /** `ptouch info` (after a one-time version check). Concurrent calls share one run. */
  refresh(): Promise<PrinterState> {
    if (this.st.phase === 'printing') return Promise.resolve(this.st);
    this.refreshing ??= this.doRefresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async doRefresh(): Promise<PrinterState> {
    const selector = this.st.selector;
    if (!this.ptouch) return this.set({ phase: 'error', selector, message: MSG.missing });
    if (!this.versionOk) {
      const r = await this.ptouch.run(['--version']);
      if (r.spawnError) return this.set({ phase: 'error', selector, message: MSG.missing, detail: r.spawnError });
      if (dllMissing(r.code)) return this.set({ phase: 'error', selector, message: MSG.noRuntime, detail: `Download it from Microsoft: ${VC_REDIST_URL}` });
      const v = parseVersion(r.stdout);
      if (!v || !versionAtLeast(v, MIN_PTOUCH_VERSION)) {
        return this.set({ phase: 'error', selector, message: MSG.tooOld(v ? v.join('.') : 'unknown'), detail: (r.stdout + r.stderr).trim() });
      }
      this.versionOk = true;
    }
    let r = await this.ptouch.run(['info', ...selector]);
    let sel = selector;
    const failed = (x: RunResult) => x.code !== 0 && !x.spawnError;
    // A stored selector stops working when the device's instance id changes (another USB
    // port): drop it and select again from scratch (code review v0.8.1, bug 6).
    if (failed(r) && sel.length > 0) {
      sel = [];
      r = await this.ptouch.run(['info']);
    }
    // Windows' built-in driver: automatic selection refuses the D410 as experimental. Then
    // select the USBPRINT device explicitly (plan section 3, driver detail).
    if (failed(r) && sel.length === 0 && EXPERIMENTAL.test(r.stderr)) {
      const d = await this.ptouch.run(['doctor', '--json']);
      const id = d.code === 0 ? parseDoctor(d.stdout) : null;
      if (id) {
        sel = ['--usbprint', id];
        r = await this.ptouch.run(['info', ...sel]);
      }
    }
    return this.set(stateFromInfo(r, sel));
  }

  /** `ptouch print <selector> -i <png> --binarize threshold`. Only when ready. */
  async print(pngPath: string, lengthMm = 0, times: PrintTimes = printTimes(lengthMm)): Promise<PrintResult> {
    const before = this.st;
    const ptouch = this.ptouch;
    if (!ptouch || before.phase !== 'ready') {
      return { ok: false, unconfirmed: false, code: null, stdout: '', stderr: before.message ?? 'Printer not ready' };
    }
    this.set({ ...before, phase: 'printing' });
    let r: RunResult;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gaveUp = false;
    const onStderr = (stderr: string) => {
      if (timer !== undefined || !SENT_MARK.test(stderr)) return;
      timer = setTimeout(() => {
        gaveUp = true;
        ptouch.kill();
      }, times.graceMs);
    };
    try {
      r = await ptouch.run([
        'print', ...before.selector, '-i', pngPath, '--binarize', 'threshold',
        '--debug', '--job-timeout', String(times.jobTimeoutS),
      ], onStderr);
    } finally {
      clearTimeout(timer);
      // Back to the last known state; the next refresh (before Print, status dot) updates it.
      this.set(before);
    }
    if (r.spawnError) {
      this.versionOk = false;
      return { ok: false, unconfirmed: false, code: null, stdout: '', stderr: r.spawnError };
    }
    const unconfirmed = r.code !== 0 && (gaveUp || UNCONFIRMED.test(r.stderr));
    return {
      ok: r.code === 0 || unconfirmed,
      unconfirmed,
      code: r.code,
      stdout: r.stdout,
      stderr: r.stderr,
    };
  }
}

export function stateFromInfo(r: RunResult, selector: string[]): PrinterState {
  if (r.spawnError) return { phase: 'error', selector, message: MSG.missing, detail: r.spawnError };
  if (dllMissing(r.code)) return { phase: 'error', selector, message: MSG.noRuntime, detail: `Download it from Microsoft: ${VC_REDIST_URL}` };
  if (r.code !== 0) {
    // `info` exits 1 with "Error: <message>" for any failure (no device, driver, access).
    return { phase: 'absent', selector, message: MSG.absent, detail: errorLine(r.stderr) || undefined };
  }
  const info = parseInfo(r.stdout);
  const model = info.model ?? 'Printer';
  const base = { selector, model, dpi: info.dpi };
  if (info.dpi !== undefined && info.dpi !== PRINT_DPI) return { ...base, phase: 'error', message: MSG.otherDpi(model, info.dpi) };
  if (info.errors) return { ...base, phase: 'error', message: MSG.printerError(model, info.errors) };
  if (info.statusUnavailable || info.tapeDots === undefined || !info.mediaMm) {
    return { ...base, phase: 'error', message: MSG.noTape(model) };
  }
  return {
    ...base,
    phase: 'ready',
    tapeMm: info.mediaMm,
    tapeDots: info.tapeDots,
    message: MSG.ready(model, info.mediaMm),
  };
}
