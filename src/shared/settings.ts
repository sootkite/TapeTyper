// SPDX-License-Identifier: GPL-3.0-or-later
// Defaults and limits of a list's settings and labels, in one place for both processes: the
// store checks saved files against them, the app, the panel and the wording use them
// (architecture review after v0.34.1: they were written down in four files).

import { PLAIN_STYLE, type Settings } from './types.ts';

/**
 * Defaults of a new list. The font is the bundled DIN Dortmund Regular (v0.17.0; until v0.16.4
 * Segoe UI Semibold); the renderer falls back to Segoe UI Semibold if it cannot be loaded.
 */
export const DEFAULT_SETTINGS: Settings = {
  tapeMm: 18,
  font: { family: 'DIN Dortmund', weight: 400 },
  size: { mode: 'auto' },
  style: { ...PLAIN_STYLE },
  length: { mode: 'auto' },
  frame: 'none',
  frameRound: false,
  marginMm: 2,
  align: 'center',
  cutMarks: 'ticks',
  letterSpacing: 'normal',
};

/** Side margin, the same left and right (the mm field, v0.16.3). */
export const SIDE_MARGIN_MIN_MM = 0;
export const SIDE_MARGIN_MAX_MM = 20;

/** Length "Fixed": whole mm from the minimum length to the label limit (plan). */
export const FIXED_MIN_MM = 10;
export const FIXED_MAX_MM = 1000;

/** Copies per label (v0.15.0): 1 to MAX_COPIES. */
export const MAX_COPIES = 10;

/**
 * The tapes of ptouch-rs's 180 dpi printers (plan section 2) and their pixels across the tape
 * (ptouch-rs tape.rs): 3.5 mm (ptouch calls it 4 mm) to 24 mm (v0.36.0; until then the
 * PT-D410's 6 to 18 mm). They seed the learned tape heights; the printer's own report replaces
 * them (some models use fewer pixels, e.g. the PT-E550W). 36 mm is left out: no 180 dpi model
 * prints that wide.
 */
/**
 * The resolution TapeTyper draws at (plan section 2). Every printer ptouch-rs supports prints at
 * it except three old 360 dpi models; for those the status says so and Print stays off (v0.36.2),
 * instead of printing everything at half size.
 */
export const PRINT_DPI = 180;

export const TAPE_DOTS_180: Readonly<Record<number, number>> = { 3.5: 24, 6: 32, 9: 52, 12: 76, 18: 120, 24: 128 };

/**
 * The widths TZe tape comes in. A list file's tape must be one of them (robustness review: a
 * width no tape has, such as 7 mm, was kept).
 */
export const TZE_WIDTHS_MM: readonly number[] = [3.5, 6, 9, 12, 18, 24, 36];

/**
 * Limits (robustness review after v0.34.1). A label of more characters cannot be printed (it is
 * far over 1 m) and made the app slow; a list of more labels made typing slow. Files, imports,
 * pastes and series are cut to them, with a message.
 */
export const MAX_LABEL_CHARS = 2000;
export const MAX_LABELS = 10_000;

/**
 * A list file larger than this is not read (security review: a huge file was read whole into
 * memory before any limit). 10 000 labels of normal length take a few MB.
 */
export const MAX_LIST_FILE_BYTES = 50 * 1024 * 1024;

/**
 * The format version written into every list file as `"version"` (v0.36.2, before the first
 * public release; plan section 5). A file without one counts as 1. Raise it only when the format
 * changes in a way an older TapeTyper would get wrong; a file with a higher version is not opened
 * by this one, so it is never saved back without what it does not know.
 */
export const LIST_FORMAT_VERSION = 1;

/** The tape widths the Tape dropdown offers, narrowest first. */
export const TAPE_WIDTHS_MM: readonly number[] = Object.keys(TAPE_DOTS_180).map(Number).sort((a, b) => a - b);
