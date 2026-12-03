// SPDX-License-Identifier: GPL-3.0-or-later
// Size as "− value +" (v0.28.0, plan section 4, Size): the largest size, the steps, − and +.
import { describe, expect, it } from 'vitest';
import { SIZE_STEPS_PT, capsCentredBaseline, largestPt, manualFontDots, sizeNowPt, sizeSteps, stepSize } from '../src/renderer/render/geometry.ts';

const DPI = 180;
/** A font whose "H" is 70 px high at 100 px (DIN Dortmund is about 71). */
const CAP = 70;

describe('largest size', () => {
  it('is the largest whole pt whose capitals fit the printable height', () => {
    // 6 mm tape, 32 dots: 18 pt = 45 dots, capitals 31.5; 19 pt = 48 dots, 33.6.
    expect(largestPt(CAP, 32, DPI)).toBe(18);
    for (const h of [32, 52, 76, 120]) {
      const pt = largestPt(CAP, h, DPI);
      expect((CAP * manualFontDots(pt, DPI)) / 100).toBeLessThanOrEqual(h);
      expect((CAP * manualFontDots(pt + 1, DPI)) / 100).toBeGreaterThan(h);
    }
  });

  it('is never below 6 pt and survives a broken measurement', () => {
    expect(largestPt(CAP, 5, DPI)).toBe(6);
    expect(largestPt(0, 32, DPI)).toBe(72);
    expect(largestPt(Number.NaN, 32, DPI)).toBe(72);
  });
});

describe('size steps', () => {
  it('are the list up to the largest, with the largest as the last step', () => {
    expect(sizeSteps(18)).toEqual([6, 7, 8, 9, 10, 11, 12, 14, 16, 18]);
    expect(sizeSteps(19)).toEqual([6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 19]);
    expect(sizeSteps(80)).toEqual([...SIZE_STEPS_PT, 80]);
    expect(SIZE_STEPS_PT.slice(-4)).toEqual([48, 56, 64, 72]);
  });

  it('− and + go to the next step from a pt size', () => {
    expect(stepSize(10, -1, 18)).toBe(9);
    expect(stepSize(10, 1, 18)).toBe(11);
    expect(stepSize(12, 1, 18)).toBe(14);
    // A size that is no step (saved by hand) goes to its neighbours.
    expect(stepSize(13, -1, 40)).toBe(12);
    expect(stepSize(13, 1, 40)).toBe(14);
  });

  it('stop at 6 pt and at the largest', () => {
    expect(stepSize(6, -1, 18)).toBeNull();
    expect(stepSize(18, 1, 18)).toBeNull();
    expect(stepSize(16, 1, 17)).toBe(17);
    expect(stepSize(17, 1, 17)).toBeNull();
  });

  it('from Auto go one step below or above the size Auto uses now', () => {
    // Auto at 44 dots = 17.6 pt: − to 16, + to 18.
    expect(stepSize((44 * 72) / DPI, -1, 18)).toBe(16);
    expect(stepSize((44 * 72) / DPI, 1, 18)).toBe(18);
    // Exactly on a step (45 dots = 18 pt): the neighbours, not the step itself.
    expect(stepSize((45 * 72) / DPI, -1, 30)).toBe(16);
    expect(stepSize((45 * 72) / DPI, 1, 30)).toBe(20);
    // Auto at the largest: + has nowhere to go.
    expect(stepSize(18.2, 1, 18)).toBeNull();
  });
});

describe('a size larger than its block', () => {
  it('stands with its capitals centred in the printable height', () => {
    // 45 dots, capitals 31.5 dots, on 32 dots: the baseline 31.75 -> 32.
    const b = capsCentredBaseline(CAP, 45, 32);
    expect(b).toBe(32);
    const capTop = b - (CAP * 45) / 100;
    expect(Math.abs(capTop - (32 - b))).toBeLessThanOrEqual(1);
  });
});

describe('the size a label uses now (bug hunt after v0.34.0)', () => {
  it('a pt size drawn at whole dots counts as itself, so − goes below it', () => {
    for (const pt of [7, 9, 11, 14]) {
      const now = sizeNowPt(manualFontDots(pt, 180), 180, pt);
      expect(now).toBe(pt);
      expect(stepSize(now, -1, 40)).toBeLessThan(pt);
    }
  });

  it('Auto and a two-line label drawn smaller than its size use the dots', () => {
    expect(sizeNowPt(28, 180)).toBeCloseTo(11.2);
    expect(sizeNowPt(20, 180, 14)).toBe(8);
  });
});

describe('the Size value and its tooltip (v0.28.0; moved here from check:app)', () => {
  it('reads Auto, Fit two lines or N pt; the tooltip explains the three and gives the letter and tape heights', async () => {
    const { sizeTooltip, sizeValueText } = await import('../src/renderer/ui/panel.ts');
    expect([sizeValueText({ mode: 'auto' }), sizeValueText({ mode: 'two-lines' }), sizeValueText({ mode: 'manual', pt: 14 })]).toEqual(['Auto', 'Fit two lines', '14 pt']);
    const tip = sizeTooltip({ letterMm: 7.94, nowPt: 40, largest: 48, tapeMm: 18, printableMm: 16.9 });
    expect(tip.split('\n')).toEqual([
      'Auto: the largest letters that fit the tape.',
      'Fit two lines: the size for two lines, on every label.',
      '− and +: a fixed size in pt.',
      '',
      'Capital letters are 7.9 mm high on the tape.',
      '18 mm tape prints at most 16.9 mm high.',
    ]);
  });
});
