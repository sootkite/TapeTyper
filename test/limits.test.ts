// SPDX-License-Identifier: GPL-3.0-or-later
// Over-long labels (code review v0.8.1, bug 1): the canvas never grows beyond Chromium's
// limit, and the 1 m cap fits in it at 4× supersampling.

import { describe, expect, it } from 'vitest';
import { CANVAS_MAX_PX, SUPERSAMPLE, grownCanvasWidth, maxLabelDots, tickDots } from '../src/renderer/render/geometry.ts';
import { MAX_INK_SHARE, blank, inkShare } from '../src/renderer/render/strip.ts';

describe('cut ticks (plan section 6, step 5)', () => {
  it('are 1.5 mm but at most 15% of the label height', () => {
    expect(tickDots(32, 180)).toBe(5); // 6 mm
    expect(tickDots(52, 180)).toBe(8); // 9 mm
    expect(tickDots(76, 180)).toBe(11); // 12 mm
    expect(tickDots(120, 180)).toBe(11); // 18 mm
  });
});

describe('label length limit', () => {
  it('1 m at 180 dpi, supersampled, fits into the largest canvas', () => {
    expect(maxLabelDots(180)).toBe(7087);
    expect(maxLabelDots(180) * SUPERSAMPLE).toBeLessThanOrEqual(CANVAS_MAX_PX);
  });

  it('canvas growth doubles but stops at the limit (it used to reach 32768)', () => {
    expect(grownCanvasWidth(0, 100)).toBe(4096);
    expect(grownCanvasWidth(4096, 5000)).toBe(8192);
    expect(grownCanvasWidth(16384, 20000)).toBe(CANVAS_MAX_PX);
    expect(grownCanvasWidth(16384, maxLabelDots(180) * SUPERSAMPLE)).toBe(CANVAS_MAX_PX);
    expect(grownCanvasWidth(8192, 6000)).toBe(8192);
    expect(grownCanvasWidth(0, CANVAS_MAX_PX + 1)).toBeNull();
  });

  it('ink share is the inked part of all dots; the limit sits between dense text and solid ink', () => {
    /** 100 × 10 bitmap with the first `cols` columns inked. */
    const inked = (cols: number) => {
      const b = blank(100, 10);
      for (let y = 0; y < 10; y++) b.px.fill(1, y * 100, y * 100 + cols);
      return b;
    };
    expect(inkShare(inked(0))).toBe(0);
    expect(inkShare(inked(25))).toBe(0.25);
    expect(inkShare(inked(100))).toBe(1);
    expect(inkShare(blank(0, 10))).toBe(0); // no dots: no division by zero
    // Inverse or very heavy text reaches about 70%; a canvas read back wrong is all ink.
    expect(inkShare(inked(75))).toBeLessThan(MAX_INK_SHARE);
    expect(inkShare(inked(95))).toBeGreaterThan(MAX_INK_SHARE);
  });
});
