// SPDX-License-Identifier: GPL-3.0-or-later
// Text styling rules (plan section 11; v0.12.0).

import { describe, expect, it } from 'vitest';
import { bars, boldWeight, smallCapsRuns, upperEach } from '../src/renderer/render/style.ts';

describe('bold weight rule', () => {
  const segoe = [300, 350, 400, 600, 700, 900];
  it('Segoe UI 600 -> Black (900): a step to 700 would not show at 180 dpi', () => {
    expect(boldWeight(600, segoe)).toBe(900);
  });
  it('regular 400 -> the lightest weight of at least 700', () => {
    expect(boldWeight(400, segoe)).toBe(700);
    expect(boldWeight(400, [400, 800])).toBe(800);
  });
  it('no weight far enough above: the heaviest above; none above: null (B disabled)', () => {
    expect(boldWeight(700, [400, 700, 800])).toBe(800);
    expect(boldWeight(900, segoe)).toBeNull();
    expect(boldWeight(400, [400])).toBeNull();
  });
});

describe('caps', () => {
  it('all caps one character at a time; ß becomes SS', () => {
    expect(upperEach('Straße 12')).toBe('STRASSE 12');
    // The caret still steps over the original characters: each grapheme maps to its upper case.
    expect([...'aß'].map(upperEach)).toEqual(['A', 'SS']);
  });
  it('small caps: lower-case runs drawn small, the rest as is', () => {
    expect(smallCapsRuns('Crème 3b')).toEqual([
      { text: 'C', small: false },
      { text: 'RÈME', small: true },
      { text: ' 3', small: false },
      { text: 'B', small: true },
    ]);
  });
});

describe('underline and strikethrough bars', () => {
  it('at least 2 dots thick, inside the label height', () => {
    // 12 mm tape: font ~70 dots, baseline 54, descent 14, x-height 36, last printable row 71.
    const b = bars(70, 54, 14, 36, 71);
    expect(b.thickness).toBe(5);
    expect(b.underlineY).toBeGreaterThan(54);
    expect(b.underlineY + b.thickness - 1).toBeLessThanOrEqual(71);
    expect(b.strikeY).toBe(Math.round(54 - 18 - 2.5));
    expect(bars(20, 15, 4, 10, 30).thickness).toBe(2);
  });
  it('a bar that would leave the printable area is moved up', () => {
    const b = bars(70, 60, 30, 36, 66);
    expect(b.underlineY + b.thickness - 1).toBe(66);
  });
});
