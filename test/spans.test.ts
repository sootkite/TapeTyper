// SPDX-License-Identifier: GPL-3.0-or-later
// Style ranges inside one label (plan section 11; v0.13.0).

import { describe, expect, it } from 'vitest';
import {
  applyStyle,
  buttonState,
  clearRange,
  concatSpans,
  editSpans,
  patchFor,
  signature,
  sliceSpans,
} from '../src/renderer/spans.ts';
import { PLAIN_STYLE } from '../src/shared/types.ts';

const T = 'F12 Crème';

describe('apply and clear', () => {
  it('bold on one word, then italic over part of it', () => {
    let s = applyStyle(T, [], 0, 3, { bold: true });
    expect(s).toEqual([{ start: 0, end: 3, style: { bold: true } }]);
    s = applyStyle(T, s, 1, 6, { italic: true });
    expect(s).toEqual([
      { start: 0, end: 1, style: { bold: true } },
      { start: 1, end: 3, style: { bold: true, italic: true } },
      { start: 3, end: 6, style: { italic: true } },
    ]);
    expect(clearRange(T, s, 0, 9)).toEqual([]);
  });
});

describe('typing', () => {
  const bold = [{ start: 0, end: 3, style: { bold: true } }];
  it('typed text takes the style of the character before the caret', () => {
    expect(editSpans(T, bold, 'F123 Crème')).toEqual([{ start: 0, end: 4, style: { bold: true } }]);
    expect(editSpans(T, bold, 'F12 xCrème')).toEqual([{ start: 0, end: 3, style: { bold: true } }]);
  });
  it('at the start of the label: the style of the character after it', () => {
    expect(editSpans(T, bold, 'xF12 Crème')).toEqual([{ start: 0, end: 4, style: { bold: true } }]);
  });
  it('deleting shrinks the range; replacing a selection takes the style before it', () => {
    expect(editSpans(T, bold, 'F Crème')).toEqual([{ start: 0, end: 1, style: { bold: true } }]);
    expect(editSpans(T, bold, '9 Crème')).toEqual([]);
  });
  it('a pending style (set in an empty label) applies to the typed text', () => {
    expect(editSpans('', [], 'A', { italic: true })).toEqual([{ start: 0, end: 1, style: { italic: true } }]);
  });
});

describe('split and merge', () => {
  const s = [{ start: 0, end: 6, style: { bold: true } }];
  it('each part keeps its ranges', () => {
    expect(sliceSpans(T, s, 0, 4)).toEqual([{ start: 0, end: 4, style: { bold: true } }]);
    expect(sliceSpans(T, s, 4, 9)).toEqual([{ start: 0, end: 2, style: { bold: true } }]);
  });
  it('merge joins them', () => {
    expect(concatSpans('F12 ', [{ start: 0, end: 4, style: { bold: true } }], 'Crème', [{ start: 0, end: 2, style: { bold: true } }]))
      .toEqual([{ start: 0, end: 6, style: { bold: true } }]);
  });
});

describe('style button states', () => {
  const s = [{ start: 0, end: 3, style: { bold: true } }];
  it('on, off or mixed over the selection; the whole label with no selection', () => {
    expect(buttonState(T, s, PLAIN_STYLE, 0, 3, 'bold')).toBe('on');
    expect(buttonState(T, s, PLAIN_STYLE, 4, 9, 'bold')).toBe('off');
    expect(buttonState(T, s, PLAIN_STYLE, 0, 6, 'bold')).toBe('mixed');
    expect(buttonState(T, s, PLAIN_STYLE, 2, 2, 'bold')).toBe('mixed');
    expect(buttonState(T, [], { ...PLAIN_STYLE, italic: true }, 2, 2, 'italic')).toBe('on');
  });
  it('a click turns off what is on everywhere, else on; caps and position exclude each other', () => {
    expect(patchFor('bold', 'on')).toEqual({ bold: false });
    expect(patchFor('bold', 'mixed')).toEqual({ bold: true });
    expect(patchFor('small', 'off')).toEqual({ caps: 'small' });
    expect(patchFor('super', 'on')).toEqual({ position: 'normal' });
  });
});

describe('printed-mark signature', () => {
  it('plain text without ranges (old marks stay valid); text plus ranges with them', () => {
    expect(signature(T, [])).toBe(T);
    expect(signature(T, undefined)).toBe(T);
    const bold = signature(T, [{ start: 0, end: 3, style: { bold: true } }]);
    expect(bold).not.toBe(T);
    // Every difference a reprint would show gives another signature.
    expect(signature(T, [{ start: 0, end: 3, style: { italic: true } }])).not.toBe(bold);
    expect(signature(T, [{ start: 0, end: 4, style: { bold: true } }])).not.toBe(bold);
    expect(signature('F13 Crème', [{ start: 0, end: 3, style: { bold: true } }])).not.toBe(bold);
    // The same styling gives the same one, however it was arrived at.
    expect(signature(T, applyStyle(T, applyStyle(T, [], 0, 2, { bold: true }), 2, 3, { bold: true }))).toBe(bold);
  });
});
