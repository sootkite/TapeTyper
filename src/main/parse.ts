// SPDX-License-Identifier: GPL-3.0-or-later
// Pure parsers for ptouch's text output (plan section 3). The format is taken from the
// ptouch-rs v0.15.7 source (`crates/ptouch-cli/src/main.rs`, execute_info and the doctor
// subcommand); it is not a stable interface, so the version check plus these fixtures catch
// changes on ptouch upgrades.

export type Version = [number, number, number];

export const MIN_PTOUCH_VERSION: Version = [0, 15, 7];

/**
 * Wording in ptouch's output that the app looks for (printer.ts). Only a printer makes ptouch
 * print it, so check:pipeline looks for it in ptouch.exe itself (v0.36.0).
 *   SENT_MARK     `print --debug`: everything is sent, ptouch now waits for the printer
 *   UNCONFIRMED   the label was sent but the printer did not confirm it
 *   EXPERIMENTAL  automatic selection refuses the printer; select it with --usbprint
 */
export const SENT_MARK = /awaiting device status/;
export const UNCONFIRMED = /completion is unconfirmed/i;
export const EXPERIMENTAL = /experimental/i;

/** `ptouch --version` prints e.g. "ptouch 0.15.7". */
export function parseVersion(stdout: string): Version | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(stdout);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function versionAtLeast(v: Version, min: Version): boolean {
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
}

export interface InfoResult {
  model?: string;
  /** `Media width: N mm` (0 when no tape is installed). */
  mediaMm?: number;
  /** `Tape width: N px`; undefined for "unknown". */
  tapeDots?: number;
  /** `Resolution: N DPI`. */
  dpi?: number;
  /** `Errors: …`, only present when the printer reports an error. */
  errors?: string;
  /** The short form ("Model: X (USB connected)" + "Tape status unavailable…"). */
  statusUnavailable: boolean;
}

/**
 * `ptouch info` stdout. Full form:
 *   Printer Information / Model: / Status: / Media type: / Media width: N mm / … / Errors: …
 *   Tape Details / Tape width: N px | unknown / Max printable: N px / Resolution: N DPI / …
 * Short form when the status cannot be read:
 *   Model: PT-D410 (USB connected) / Tape status unavailable. Select the installed TZe …
 */
export function parseInfo(stdout: string): InfoResult {
  const r: InfoResult = { statusUnavailable: /Tape status unavailable/i.test(stdout) };
  const field = (name: string): string | undefined => {
    const m = new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, 'mi').exec(stdout);
    return m ? m[1] : undefined;
  };
  const model = field('Model');
  if (model) r.model = model.replace(/\s*\(USB connected\)\s*$/i, '');
  const media = field('Media width');
  const mm = media ? /^(\d+(?:\.\d+)?)\s*mm$/i.exec(media) : null;
  // 3.5 mm tape reports itself as 4 mm (ptouch-rs tape.rs, "4 // 3.5 mm tape"; v0.36.0).
  if (mm) r.mediaMm = Number(mm[1]) === 4 ? 3.5 : Number(mm[1]);
  const tape = field('Tape width');
  const px = tape ? /^(\d+)\s*px$/i.exec(tape) : null;
  if (px) r.tapeDots = Number(px[1]);
  const res = field('Resolution');
  const dpi = res ? /^(\d+)\s*DPI$/i.exec(res) : null;
  if (dpi) r.dpi = Number(dpi[1]);
  // ptouch 0.15.7 prints the line only when there are errors; a later version might print
  // "Errors: none" (code review v0.8.1, bug 14).
  const errors = field('Errors');
  if (errors && !/^(none|no errors?|-)$/i.test(errors)) r.errors = errors;
  return r;
}

/** `ptouch doctor --json`: the first USBPRINT device's instance id (for `--usbprint`). */
export function parseDoctor(stdout: string): string | null {
  try {
    const report = JSON.parse(stdout) as { usbprint_devices?: { instance_id?: unknown }[] };
    const id = report.usbprint_devices?.[0]?.instance_id;
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

/** The line to show from ptouch's stderr: its "Error: …" line without the prefix. */
export function errorLine(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const err = lines.find((l) => /^Error:/i.test(l));
  if (err) return err.replace(/^Error:\s*/i, '');
  return lines[lines.length - 1] ?? '';
}
