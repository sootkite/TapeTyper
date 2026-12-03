// SPDX-License-Identifier: GPL-3.0-or-later
// Words of the design pass 2 (v0.19.0, plan sections 4 and 8).

import { describe, expect, it } from 'vitest';
import { changedMoreOptions, moreOptionsTooltip, printAskWords, printMenuWords, printResultText, recentLabel } from '../src/renderer/wording.ts';

describe('Print menu entries (v0.28.1 wording)', () => {
  it('count the pieces of "all" and name the selected label and the range from it by row number', () => {
    expect(printMenuWords(6, 7, 9)).toEqual({ all: 'Print all · 9 labels', current: 'Print selected · label 6', onward: 'Print from selected · labels 6–7', onwardPossible: true });
    expect(printMenuWords(1, 12, 1)).toEqual({ all: 'Print all · 1 label', current: 'Print selected · label 1', onward: 'Print from selected · labels 1–12', onwardPossible: true });
  });

  it('with the caret in the last label the third entry names that label alone and is not possible', () => {
    expect(printMenuWords(7, 7, 7)).toMatchObject({ current: 'Print selected · label 7', onward: 'Print from selected · label 7', onwardPossible: false });
    expect(printMenuWords(1, 1, 3)).toMatchObject({ current: 'Print selected · label 1', onward: 'Print from selected · label 1', onwardPossible: false });
  });
});

describe('print result', () => {
  it('counts printed pieces and gives the tape in metres like the job summary', () => {
    expect(printResultText(9, 534.1, false)).toBe('Printed 9 labels (0.53 m of tape)');
    expect(printResultText(1, 40, false)).toBe('Printed 1 label (0.04 m of tape)');
  });

  it('unconfirmed: sent, not an error', () => {
    expect(printResultText(9, 534.1, true)).toBe('Sent 9 labels to the printer (0.53 m of tape), not confirmed by the printer');
    expect(printResultText(1, 59, true)).toBe('Sent 1 label to the printer (0.06 m of tape), not confirmed by the printer');
  });
});

describe('More options', () => {
  it('nothing changed at the defaults: no tooltip', () => {
    expect(changedMoreOptions({ marginMm: 2 })).toEqual([]);
    expect(moreOptionsTooltip([])).toBe('Frame, margin, letter spacing and cut marks');
    expect(changedMoreOptions({ marginMm: 2, letterSpacing: 'normal' })).toEqual([]);
    expect(changedMoreOptions({ marginMm: 2, frame: 'none', frameRound: true })).toEqual([]);
  });

  it('names letter spacing (v0.30.0) after the margin', () => {
    expect(changedMoreOptions({ marginMm: 2, letterSpacing: 'wide' })).toEqual(['Letter spacing Wide']);
    expect(moreOptionsTooltip(changedMoreOptions({ marginMm: 3, letterSpacing: 'narrow', cutMarks: 'line' }))).toBe('Changed: Margin 3 mm, Letter spacing Narrow, Cut marks Line');
  });

  it('names a frame (under More options from v0.28.1), first', () => {
    expect(changedMoreOptions({ marginMm: 2, frame: 'thin' })).toEqual(['Frame Thin']);
    expect(moreOptionsTooltip(changedMoreOptions({ marginMm: 5, frame: 'thick', frameRound: true }))).toBe('Changed: Frame Thick (rounded), Margin 5 mm');
  });

  it('names changed cut marks (v0.25.0), also next to a changed margin', () => {
    expect(changedMoreOptions({ marginMm: 2, cutMarks: 'ticks' })).toEqual([]);
    expect(changedMoreOptions({ marginMm: 2, cutMarks: 'none' })).toEqual(['Cut marks None']);
    expect(moreOptionsTooltip(changedMoreOptions({ marginMm: 3, cutMarks: 'dashed' }))).toBe('Changed: Margin 3 mm, Cut marks Dashed line');
  });

  it('names a changed margin', () => {
    expect(changedMoreOptions({ marginMm: 5 })).toEqual(['Margin 5 mm']);
    expect(changedMoreOptions({ marginMm: 1.5 })).toEqual(['Margin 1.5 mm']);
    expect(moreOptionsTooltip(changedMoreOptions({ marginMm: 3 }))).toBe('Changed: Margin 3 mm');
    expect(moreOptionsTooltip(['Margin 3 mm', 'Other 1 mm'])).toBe('Changed: Margin 3 mm, Other 1 mm');
  });
});

describe('recent lists in the list menu (bug hunt after v0.34.0)', () => {
  it('a name of its own stays; two of the same name get their folder', () => {
    const a = { name: 'Labels', path: 'D:\\House\\Labels.tapetyper' };
    const b = { name: 'labels', path: 'D:\\Office\\labels.tapetyper' };
    const c = { name: 'Fuse box', path: 'D:\\House\\Fuse box.tapetyper' };
    const all = [a, b, c];
    expect(recentLabel(a, all)).toBe('Labels · House');
    expect(recentLabel(b, all)).toBe('labels · Office');
    expect(recentLabel(c, all)).toBe('Fuse box');
    expect(recentLabel({ name: 'X', path: 'E:/X.tapetyper' }, [{ name: 'X', path: 'E:/X.tapetyper' }, { name: 'x', path: 'F:/Jobs/x.tapetyper' }])).toBe('X · E:');
  });
});

describe('the question before a print (v0.37.0)', () => {
  it('names the tape, the labels and why it asks', () => {
    expect(printAskWords(38, 3400, 2000)).toEqual({ title: 'Print 3.40 m of tape?', text: '38 labels. TapeTyper asks before printing more than 2 m.' });
  });
});
