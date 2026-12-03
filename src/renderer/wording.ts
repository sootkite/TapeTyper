// SPDX-License-Identifier: GPL-3.0-or-later
// Words of the design pass 2 (v0.19.0, plan sections 4 and 8), kept pure so they are tested:
// the Print menu names labels by row number, the result of a print counts printed pieces,
// and "More options" names what inside it differs from the default.

import type { Settings } from '../shared/types.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';

/** The default of each option under "More options" (plan section 4; Frame from v0.28.1). */
export const MORE_OPTION_DEFAULTS = {
  frame: DEFAULT_SETTINGS.frame, marginMm: DEFAULT_SETTINGS.marginMm, letterSpacing: DEFAULT_SETTINGS.letterSpacing, cutMarks: DEFAULT_SETTINGS.cutMarks,
};

/** The names of the letter spacing choices (v0.30.0), as their buttons say them. */
export const LETTER_SPACING_NAMES = { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' } as const;

/** The names of the frame choices, as their buttons' tooltips say them. */
export const FRAME_NAMES = { none: 'None', thin: 'Thin', medium: 'Medium', thick: 'Thick' } as const;

/** The names of the cut mark styles (v0.25.0), as their buttons' tooltips start. */
export const CUT_MARK_NAMES = { ticks: 'Ticks', line: 'Line', dashed: 'Dashed line', none: 'None' } as const;

/** "1 label", "9 labels". */
export function labelsWord(n: number): string {
  return `${n} ${n === 1 ? 'label' : 'labels'}`;
}

/** Length of tape in the job summary's format: "0.53 m". */
export function metres(mm: number): string {
  return `${(mm / 1000).toFixed(2)} m`;
}

/**
 * The Print menu (plan section 8; v0.28.1 wording): "Print all · 9 labels" (a
 * count of pieces), "Print selected · label 6" and "Print from selected · labels 6–7" (row
 * numbers: the caret's row, and from it to the last). The words say which number is a count
 * and which a row. With the caret in the last row the third reads "… · label 7" and is
 * disabled, so the menu keeps its shape.
 */
export function printMenuWords(caretRow: number, lastRow: number, pieces: number): { all: string; current: string; onward: string; onwardPossible: boolean } {
  const all = `Print all · ${labelsWord(pieces)}`;
  const current = `Print selected · label ${caretRow}`;
  if (caretRow >= lastRow) return { all, current, onward: `Print from selected · label ${caretRow}`, onwardPossible: false };
  return { all, current, onward: `Print from selected · labels ${caretRow}–${lastRow}`, onwardPossible: true };
}

/** The first Ctrl+P of a session with everything printed (v0.37.0): why nothing happens. */
export const ALL_PRINTED_MESSAGE = "Everything is printed. To print again, use the arrow next to Print, or click a label's checkmark.";

/** The first list setting changed with printed labels (v0.37.0): how to print them with it. */
export const SETTINGS_REPRINT_MESSAGE = 'Printed labels keep their checkmarks. To print them with this change, use Print all (the arrow next to Print).';

/** The question before a print of much tape (v0.37.0, plan section 8). */
export function printAskWords(pieces: number, mm: number, longMm: number): { title: string; text: string } {
  return { title: `Print ${metres(mm)} of tape?`, text: `${labelsWord(pieces)}. TapeTyper asks before printing more than ${longMm / 1000} m.` };
}

/**
 * The result of a print (plan section 8, step 5): the printed pieces, counted as the Print
 * button counts them, and the strip's length. Unconfirmed is not an error.
 */
export function printResultText(pieces: number, mm: number, unconfirmed: boolean): string {
  return unconfirmed
    ? `Sent ${labelsWord(pieces)} to the printer (${metres(mm)} of tape), not confirmed by the printer`
    : `Printed ${labelsWord(pieces)} (${metres(mm)} of tape)`;
}

/** "5", "1.5": an mm value as the fields show it. */
function mmText(mm: number): string {
  return String(Math.round(mm * 10) / 10);
}

/** The options under "More options" that differ from their default ("Frame Thin (rounded)", "Margin 5 mm"). */
export function changedMoreOptions(s: Pick<Settings, 'marginMm'> & Partial<Pick<Settings, 'cutMarks' | 'frame' | 'frameRound' | 'letterSpacing'>>): string[] {
  const out: string[] = [];
  const frame = s.frame ?? MORE_OPTION_DEFAULTS.frame;
  if (frame !== MORE_OPTION_DEFAULTS.frame) out.push(`Frame ${FRAME_NAMES[frame]}${s.frameRound ? ' (rounded)' : ''}`);
  if (s.marginMm !== MORE_OPTION_DEFAULTS.marginMm) out.push(`Margin ${mmText(s.marginMm)} mm`);
  const ls = s.letterSpacing ?? MORE_OPTION_DEFAULTS.letterSpacing;
  if (ls !== MORE_OPTION_DEFAULTS.letterSpacing) out.push(`Letter spacing ${LETTER_SPACING_NAMES[ls]}`);
  const cut = s.cutMarks ?? MORE_OPTION_DEFAULTS.cutMarks;
  if (cut !== MORE_OPTION_DEFAULTS.cutMarks) out.push(`Cut marks ${CUT_MARK_NAMES[cut]}`);
  return out;
}

/** Tooltip of "More options" while something inside is changed: "Changed: Margin 5 mm". */
export function moreOptionsTooltip(changed: readonly string[]): string {
  // v0.27.0: says what is inside while nothing is changed (until then no tooltip).
  return changed.length ? `Changed: ${changed.join(', ')}` : 'Frame, margin, letter spacing and cut marks';
}

/**
 * A recent list's entry in the list menu: its name, and its folder when another recent list has
 * the same name ("Labels · House"), so the two can be told apart (bug hunt after v0.34.0).
 */
export function recentLabel(r: { name: string; path: string }, all: readonly { name: string; path: string }[]): string {
  const twin = all.some((o) => o !== r && o.name.toLowerCase() === r.name.toLowerCase());
  if (!twin) return r.name;
  const folder = r.path.replace(/[\\/][^\\/]*$/, '').replace(/^.*[\\/]/, '');
  return folder ? `${r.name} · ${folder}` : r.name;
}
