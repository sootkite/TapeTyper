// SPDX-License-Identifier: GPL-3.0-or-later
// Alignment (v0.24.0, plan): where the text stands in a longer label, and a label's
// own alignment as own formatting.
import { describe, expect, it } from 'vitest';
import { layoutLength } from '../src/renderer/render/geometry.ts';
import {
  backspaceAtStart, clearAllFormatting, clearFormatting, formattedCount, makeLabel, setLabelAlign, sigOf, split, type Snapshot,
} from '../src/renderer/state.ts';
import { readListFile } from '../src/main/store.ts';

const readList = (raw: unknown) => ({ file: readListFile(raw)! });
import type { Settings } from '../src/shared/types.ts';

const DPI = 180;
const SETTINGS: Settings = { tapeMm: 18, font: { family: 'Segoe UI', weight: 600 }, size: { mode: 'auto' }, style: { bold: false, italic: false, caps: 'none', underline: false, strike: false }, length: { mode: 'auto' }, frame: 'none', frameRound: false, marginMm: 2, align: 'center', cutMarks: 'ticks', letterSpacing: 'normal' };

describe('layout by alignment', () => {
  // Ink 0 to 200 dots in a 60 mm label (425 dots), side margin 14.
  const at = (align?: 'left' | 'center' | 'right') => layoutLength(0, 200, DPI, undefined, { minLength: 425, align });
  it('left: the text starts at the side margin', () => {
    expect(at('left')).toEqual({ length: 425, originX: 14 });
  });
  it('right: the text ends at the side margin', () => {
    expect(at('right').originX + 200).toBe(425 - 14);
  });
  it('centre is the default (its geometry: length.test)', () => {
    expect(at('center')).toEqual(at());
  });
  it('with no extra length all three are the same', () => {
    const a = ['left', 'center', 'right'].map((x) => layoutLength(0, 200, DPI, undefined, { align: x as 'left' }).originX);
    expect(new Set(a).size).toBe(1);
  });
});

describe("a label's own alignment", () => {
  const doc = (labels = [makeLabel('a', 'Cellar'), makeLabel('b', 'Den')]): Snapshot => ({ labels, settings: SETTINGS, sel: { labelId: 'a', start: 0, end: 0 } });

  it('setting one is one change; choosing the list\'s alignment removes it', () => {
    const d1 = setLabelAlign(doc(), 'a', 'right');
    expect(d1.labels[0].align).toBe('right');
    const d2 = setLabelAlign(d1, 'a', 'center');
    expect(d2.labels[0].align).toBeUndefined();
    const d0 = doc();
    expect(setLabelAlign(d0, 'a', 'center')).toBe(d0); // already the list's: no change, no undo step
  });

  it('counts as own formatting; Clear formatting and Clear all formatting remove it', () => {
    const d1 = setLabelAlign(doc(), 'b', 'left');
    expect(formattedCount(d1)).toBe(1);
    expect(clearFormatting(d1, 'b').labels[1].align).toBeUndefined();
    expect(formattedCount(clearAllFormatting(d1))).toBe(0);
  });

  it('is part of the printed-mark signature', () => {
    const a = makeLabel('a', 'Cellar');
    expect(sigOf(makeLabel('a', 'Cellar', undefined, 1, 'left'))).not.toBe(sigOf(a));
  });

  it('stays with both parts of a split and with the earlier label of a merge', () => {
    let ids = 0;
    const d = { ...doc([makeLabel('a', 'Cellar', undefined, 1, 'right'), makeLabel('b', 'Den')]), sel: { labelId: 'a', start: 3, end: 3 } };
    const s = split(d, () => `n${++ids}`);
    expect(s.labels.map((l) => l.align)).toEqual(['right', 'right', undefined]);
    const m = backspaceAtStart({ ...d, sel: { labelId: 'b', start: 0, end: 0 } });
    expect(m.labels[0].align).toBe('right');
  });
});

describe('store', () => {
  it('reads the list alignment and a label\'s own; bad values give centre and none', () => {
    const r = readList({ settings: { ...SETTINGS, align: 'right' }, labels: [{ id: 'a', content: { kind: 'text', text: 'x' }, align: 'left' }, { id: 'b', content: { kind: 'text', text: 'y' }, align: 'up' }] });
    expect(r.file.settings.align).toBe('right');
    expect(r.file.labels.map((l) => l.align)).toEqual(['left', undefined]);
    expect(readList({ settings: { ...SETTINGS, align: 'diagonal' } }).file.settings.align).toBe('center');
  });
});
