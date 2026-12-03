// SPDX-License-Identifier: GPL-3.0-or-later
// Display geometry of the list (plan section 6, step 7; v0.10.0).

import { describe, expect, it } from 'vitest';
import {
  autoRowDev,
  capHeightMm,
  displayScale,
  tapeHeightDev,
  tapeScale,
  ROW_UNIT_DEV,
  ZOOM_STEPS,
  inkCoverage,
  lengthText,
  popupPlacement,
  stepRowDev,
  visibleRange,
  zoomLabel,
} from '../src/renderer/render/display.ts';

describe('row height', () => {
  it('standard (v0.17.0): the multiple of 32 device px nearest to 12 mm on screen (45 CSS px), at least 64', () => {
    expect(autoRowDev(1)).toBe(64); // 45 px would be 32: kept at 64
    expect(autoRowDev(1.25)).toBe(64); // 57 px
    expect(autoRowDev(1.5)).toBe(64); // 68 px, 43 CSS px on screen
    expect(autoRowDev(1.75)).toBe(64); // 79 px is nearer 64 than 96
    expect(autoRowDev(2)).toBe(96); // 91 px
    expect(autoRowDev(2.5)).toBe(128); // 113 px
  });

  it('v0.18.0: a size at 1.5 × 32 between the smallest and 2 × 32; seven sizes, numbered from 1', async () => {
    const { zoomStepNumber, ZOOM_STEP_COUNT } = await import('../src/renderer/render/display.ts');
    expect(stepRowDev(32, 1)).toBe(48);
    expect(stepRowDev(48, 1)).toBe(64);
    expect(stepRowDev(64, -1)).toBe(48);
    expect(stepRowDev(48, -1)).toBe(32);
    expect(ZOOM_STEP_COUNT).toBe(7);
    expect([32, 48, 64, 96, 128, 192, 256].map(zoomStepNumber)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(zoomStepNumber(160)).toBe(0); // a standard height between two steps
    // The standard is size 3 at 100–175% Windows scaling and size 4 at 200%.
    expect([1, 1.25, 1.5, 1.75, 2].map((d) => zoomStepNumber(autoRowDev(d)))).toEqual([3, 3, 3, 3, 4]);
  });

  it('zoom steps 1, 1.5, 2, 3, 4, 6, 8 × 32 device px; stays at the ends', () => {
    expect(stepRowDev(64, 1)).toBe(96);
    expect(stepRowDev(96, 1)).toBe(128);
    expect(stepRowDev(128, 1)).toBe(192);
    expect(stepRowDev(192, 1)).toBe(256);
    expect(stepRowDev(256, 1)).toBe(256);
    expect(stepRowDev(96, -1)).toBe(64);
    expect(stepRowDev(32, -1)).toBe(32);
    expect(stepRowDev(160, 1)).toBe(192); // from an automatic height between two steps
    expect(stepRowDev(160, -1)).toBe(128);
  });

  it('the middle of the zoom control: "Zoom" at the standard height, else "Reset"; no percentages', () => {
    expect(zoomLabel(true)).toBe('Zoom');
    expect(zoomLabel(false)).toBe('Reset');
  });
});

describe('Dots view', () => {
  it('every dot is 4 device px whatever the tape and row height', () => {
    expect(displayScale(96, 120, true)).toBe(4);
    expect(displayScale(64, 32, true)).toBe(4);
  });
});

describe('ink coverage (the three scaling cases)', () => {
  // 2 × 2 bitmap: ink at top left and bottom right.
  const px = Uint8Array.from([1, 0, 0, 1]);

  it('whole scale: nearest-neighbour, each dot an f × f square', () => {
    const c = Array.from(inkCoverage(px, 2, 2, 4, 4));
    expect(c).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1]);
  });

  it('enlarged by a fraction: edges at most one pixel soft, totals kept', () => {
    const c = inkCoverage(px, 2, 2, 3, 3);
    expect(c[0]).toBeCloseTo(1, 5); // inside the top-left dot
    expect(c[8]).toBeCloseTo(1, 5); // inside the bottom-right dot
    expect(c[4]).toBeCloseTo(0.5, 5); // the centre pixel straddles all four dots
    const total = Array.from(c).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(2 * (9 / 4), 5); // 2 of 4 dots inked, 9 pixels
  });

  it('shrunk: a display pixel is as dark as the share of ink dots it covers', () => {
    const c = inkCoverage(px, 2, 2, 1, 1);
    expect(c[0]).toBeCloseTo(0.5, 5);
    const stripes = Uint8Array.from([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]); // 10 × 1, every other dot
    const s = inkCoverage(stripes, 10, 1, 8, 1); // f = 0.8: each pixel covers 1.25 dots
    for (const v of s) expect(v).toBeGreaterThanOrEqual(0);
    for (const v of s) expect(v).toBeLessThanOrEqual(1);
    // The amount of ink is kept: 5 inked dots = 5 / 1.25 = 4 pixels' worth of coverage.
    expect(Array.from(s).reduce((a, b) => a + b, 0)).toBeCloseTo(4, 5);
  });
});

describe('visible rows', () => {
  it('the rows in the viewport plus a margin, clamped to the list', () => {
    // top 20, pitch 110: viewport 0..600 shows rows 0..5.
    expect(visibleRange(0, 600, 20, 110, 100, 2)).toEqual([0, 8]);
    expect(visibleRange(2200, 600, 20, 110, 100, 2)).toEqual([17, 28]);
    expect(visibleRange(0, 600, 20, 110, 3, 2)).toEqual([0, 2]);
    expect(visibleRange(0, 600, 20, 110, 0, 2)).toEqual([0, -1]);
  });
});

describe('letter height', () => {
  it('capital height on the tape in mm', () => {
    // "H" ascent 70 px at 100 px; font 80 dots at 180 dpi -> 56 dots = 7.9 mm.
    expect(capHeightMm(70, 80, 180)).toBeCloseTo(7.9, 1);
  });
});

describe('length in the left column', () => {
  it('whole mm below 1 m, metres with two decimals from 1 m on', () => {
    expect(lengthText(20)).toBe('20 mm');
    expect(lengthText(52.4)).toBe('52 mm');
    expect(lengthText(311.6)).toBe('312 mm');
    expect(lengthText(999.4)).toBe('999 mm');
    expect(lengthText(999.6)).toBe('1.00 m'); // never "1000 mm"
    expect(lengthText(1180)).toBe('1.18 m');
    expect(lengthText(1904)).toBe('1.90 m');
  });
});

describe('selection pop-up placement', () => {
  const view = { left: 110, top: 0, right: 800, bottom: 500 };
  const pop = { width: 200, height: 30 };
  it('above the label, centred on the selection', () => {
    const p = popupPlacement({ left: 300, right: 400 }, { top: 100, bottom: 164 }, pop, view);
    expect(p).toEqual({ left: 250, top: 64, below: false });
  });
  it('below the label when there is no room above (first row at the top)', () => {
    const p = popupPlacement({ left: 300, right: 400 }, { top: 14, bottom: 78 }, pop, view);
    expect(p).toEqual({ left: 250, top: 84, below: true });
  });
  it('kept inside the list: not under the left column, not past the right edge', () => {
    expect(popupPlacement({ left: 112, right: 130 }, { top: 100, bottom: 164 }, pop, view)?.left).toBe(110);
    expect(popupPlacement({ left: 760, right: 790 }, { top: 100, bottom: 164 }, pop, view)?.left).toBe(600);
  });
  it('a selection reaching past the view is centred on its visible part', () => {
    expect(popupPlacement({ left: 600, right: 1400 }, { top: 100, bottom: 164 }, pop, view)?.left).toBe(600);
    expect(popupPlacement({ left: 0, right: 510 }, { top: 100, bottom: 164 }, pop, view)?.left).toBe(210);
  });
  it('kept above the bottom edge when the label is at the bottom and has no room above', () => {
    const p = popupPlacement({ left: 300, right: 400 }, { top: 10, bottom: 495 }, pop, view);
    expect(p?.top).toBe(470);
  });
  it('none while the selection is scrolled out of view', () => {
    expect(popupPlacement({ left: 300, right: 400 }, { top: 600, bottom: 664 }, pop, view)).toBeNull();
    expect(popupPlacement({ left: 300, right: 400 }, { top: -80, bottom: -16 }, pop, view)).toBeNull();
    expect(popupPlacement({ left: 900, right: 990 }, { top: 100, bottom: 164 }, pop, view)).toBeNull();
    expect(popupPlacement({ left: 20, right: 100 }, { top: 100, bottom: 164 }, pop, view)).toBeNull();
  });
});

describe('one tape height (v0.33.0)', () => {
  const H = { 6: 32, 9: 52, 12: 76, 18: 120 } as const;
  it('12 mm tape keeps its scale R / 76 at every zoom size', () => {
    for (const z of ZOOM_STEPS) {
      const r = z * ROW_UNIT_DEV;
      expect(tapeScale(r, 12, 180)).toBeCloseTo(r / 76, 9);
    }
  });

  it('every tape is equally tall on screen: printed part and edges fill the same height', () => {
    for (const z of ZOOM_STEPS) {
      const r = z * ROW_UNIT_DEV;
      const t = tapeHeightDev(r, 180);
      for (const mm of [6, 9, 12, 18] as const) {
        const f = tapeScale(r, mm, 180);
        expect(((mm * 180) / 25.4) * f).toBeCloseTo(t, 9);
        expect(H[mm] * f).toBeLessThan(t);
      }
    }
  });

  it('at the standard 64: about 72 device px; scales 1.68, 1.12, 0.84, 0.56 for 6, 9, 12, 18 mm', () => {
    expect(Math.round(tapeHeightDev(64, 180))).toBe(72);
    expect([6, 9, 12, 18].map((mm) => Math.round(tapeScale(64, mm, 180) * 100) / 100)).toEqual([1.68, 1.12, 0.84, 0.56]);
  });
});
