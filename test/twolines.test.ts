// SPDX-License-Identifier: GPL-3.0-or-later
// Two lines (v0.21.0, plan): sizes and baselines, the line of a caret position,
// hit-testing by line.
import { describe, expect, it } from 'vitest';
import { LINE_GAP_MM, MEASURE_PX, autoFit, mmToDots, placeFont, twoLineFit } from '../src/renderer/render/geometry.ts';
import { graphemeBoundaries, hitTestLine, lineAtY, lineCount, verticalStep } from '../src/renderer/render/caret.ts';

const m = { ascent: 90, descent: 22 }; // 112 at 100 px

describe('two-line size and baselines', () => {
  it('Auto: two blocks and a 0.5 mm gap fill the height between the margins', () => {
    const margin = mmToDots(0.5, 180);
    const gap = mmToDots(LINE_GAP_MM, 180);
    for (const H of [32, 52, 76, 120]) {
      const f = twoLineFit(m, H, 180, margin);
      const block = (n: number) => (n * (m.ascent + m.descent)) / MEASURE_PX;
      expect(Number.isInteger(f.fontDots)).toBe(true);
      expect(2 * block(f.fontDots) + gap).toBeLessThanOrEqual(H - 2 * margin);
      // One dot larger would not fit.
      expect(2 * block(f.fontDots + 1) + gap).toBeGreaterThan(H - 2 * margin);
      // Smaller than the one-line size.
      expect(f.fontDots).toBeLessThan(autoFit(m, H, 180, margin).fontDots);
    }
  });

  it('18 mm tape: 120 dots, margin 4, gap 4 -> 48 dots per line', () => {
    const f = twoLineFit(m, 120, 180);
    expect(f.fontDots).toBe(48);
    // Blocks of 53.76: top = 4 + (112 - 111.52) / 2 = 4.24; baselines 4.24 + 43.2 and 4.24 + 86.4 + 10.56 + 4.
    expect(f.baselines).toEqual([47, 105]);
    // The second line's descent stays above the bottom margin.
    expect(f.baselines[1] + (22 * 48) / 100).toBeLessThanOrEqual(120 - 4);
  });

  it('a manual size is kept when it fits, else the largest that fits; centred together', () => {
    const big = twoLineFit(m, 120, 180);
    expect(twoLineFit(m, 120, 180, 4, 30).fontDots).toBe(30);
    expect(twoLineFit(m, 120, 180, 4, 200).fontDots).toBe(big.fontDots);
    const f = twoLineFit(m, 120, 180, 4, 30);
    const above = f.baselines[0] - 0.9 * 30;
    const below = 120 - (f.baselines[1] + 0.22 * 30);
    expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
  });

  it('baselines are whole dots, the second below the first', () => {
    const f = twoLineFit({ ascent: 93.3, descent: 24.1 }, 76, 180);
    expect(f.baselines.every(Number.isInteger)).toBe(true);
    expect(f.baselines[1]).toBeGreaterThan(f.baselines[0]);
  });
});

describe('Fit two lines (v0.23.0)', () => {
  it('a one-line label uses the two-line size, centred between the margins', () => {
    for (const H of [32, 52, 76, 120]) {
      const two = twoLineFit(m, H, 180);
      const one = placeFont(m, two.fontDots, H, 180);
      expect(one.fontDots).toBe(two.fontDots);
      const above = one.baseline - (m.ascent * one.fontDots) / MEASURE_PX;
      const below = H - (one.baseline + (m.descent * one.fontDots) / MEASURE_PX);
      expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
    }
  });
});

describe('lines and the caret', () => {
  it('counts lines', () => {
    expect(lineCount('Cellar')).toBe(1);
    expect(lineCount('Switchbox F12\nHall')).toBe(2);
    expect(lineCount('a\n')).toBe(2);
  });

  it('the break is one caret step', () => {
    expect(graphemeBoundaries('ab\ncd')).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('hit-testing on a line only finds positions of that line', () => {
    // "ab\ncd": the second line starts at x 0 again.
    const x = [0, 10, 20, 0, 10, 20];
    const lines = [0, 0, 0, 1, 1, 1];
    expect(hitTestLine(x, lines, 0, 11)).toBe(1);
    expect(hitTestLine(x, lines, 1, 11)).toBe(4);
    expect(hitTestLine(x, lines, 1, -5)).toBe(3);
    expect(hitTestLine(x, lines, 0, 99)).toBe(2);
  });

  it('Up and Down move between the two lines first, then to the next or previous label', () => {
    expect(verticalStep(1, 2, -1)).toEqual({ labelDelta: 0, line: 0 });
    expect(verticalStep(0, 2, 1)).toEqual({ labelDelta: 0, line: 1 });
    expect(verticalStep(0, 2, -1)).toEqual({ labelDelta: -1, line: 'last' });
    expect(verticalStep(1, 2, 1)).toEqual({ labelDelta: 1, line: 'first' });
    expect(verticalStep(0, 1, 1)).toEqual({ labelDelta: 1, line: 'first' });
    expect(verticalStep(0, 1, -1)).toEqual({ labelDelta: -1, line: 'last' });
  });

  it('the line at a y: halfway between the lines', () => {
    const ext = [{ top: 4, bottom: 56 }, { top: 60, bottom: 116 }];
    expect(lineAtY(ext, 0)).toBe(0);
    expect(lineAtY(ext, 57)).toBe(0);
    expect(lineAtY(ext, 58)).toBe(1);
    expect(lineAtY(ext, 200)).toBe(1);
    expect(lineAtY([{ top: 4, bottom: 116 }], 100)).toBe(0);
  });
});
