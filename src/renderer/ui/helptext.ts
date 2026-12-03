// SPDX-License-Identifier: GPL-3.0-or-later
// The texts of the sheet "Keys and about" (v0.22.0, plan), in one place so the sheet
// and the plan stay in step.

export const HELP_SUBTITLE = 'Label editor for Brother P-touch printers';

/**
 * Keys: what to press, what it does (v0.37.0: shorter; the panel's keys, such as the arrows on
 * a dropdown, are standard Windows behaviour and stay out).
 */
export const HELP_KEYS: readonly [string, string][] = [
  ['Enter', 'Next label (splits at the caret)'],
  ['Shift+Enter', 'A second line'],
  ['Backspace at the start, Delete at the end', 'Join with the label before or after'],
  ['↑ ↓', 'The line or label above or below'],
  ['Alt+↑ ↓', 'Move the label'],
  ['Ctrl+D', 'Duplicate the label'],
  ['Ctrl+B, Ctrl+I, Ctrl+U', 'Bold, italic, underline'],
  ['Ctrl+L, Ctrl+E, Ctrl+R', 'This label left, centred, right (when it is longer than its text)'],
  ['Ctrl+Z, Ctrl+Y', 'Undo, redo'],
  ['Ctrl+N, Ctrl+O, Ctrl+S', 'New list, open a list, save the list under a name'],
  ['Ctrl+P', 'Print (what the Print button does)'],
  ['Ctrl and − + 0', 'Smaller, larger, standard size'],
  ['Win+.', 'Symbols and emoji (from Windows)'],
];

/** Mouse: where, what it does. */
export const HELP_MOUSE: readonly [string, string][] = [
  ['Drag a row number', 'Move the label'],
  ['"×1"', 'Copies'],
  ['The checkmark', 'Printed or not'],
  ['Right-click a label', 'Everything you can do with that label'],
  ['Double-click, triple-click', 'A word, the whole label'],
  ['Ctrl+wheel', 'Smaller, larger'],
  ['Drop a .txt or .csv file', 'Import it'],
  ['Drop a .tapetyper file', 'Open the list'],
];

/** About: the licence notice the GNU GPL asks an interactive program to show, and credits. */
export const HELP_ABOUT: readonly string[] = [
  'Free software under the GNU General Public License, version 3 or later, with no warranty. Copyright © 2026 sootkite.',
  'Prints with ptouch-rs by Huang Rui (GPL-3.0-or-later). The font DIN Dortmund is based on Alte DIN 1451 Mittelschrift by Peter Wiegel (SIL Open Font License 1.1).',
  'Licences and source: the folder licenses next to TapeTyper.exe.',
  'To use DIN Dortmund in other programs, install the font files in licenses\\DIN Dortmund.',
  'To open lists from Explorer with a double-click, choose TapeTyper in "Open with".',
];
