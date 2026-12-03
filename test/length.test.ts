// SPDX-License-Identifier: GPL-3.0-or-later
// Length setting, frame and side margin (plan, v0.16.0; v0.16.3): the pure geometry.

import { describe, expect, it } from 'vitest';
import {
  autoFit,
  frameLineDots,
  frameRects,
  layoutLength,
  mmToDots,
  sideMarginDots,
  tickDots,
  verticalMarginDots,
} from '../src/renderer/render/geometry.ts';
import { addRects, addTicks, blank } from '../src/renderer/render/strip.ts';

const DPI = 180;

describe('length', () => {
  // Ink from 0 to 200 dots: 200 + 2 × 14 (2 mm) = 228.
  it('Auto: as long as the text needs, at least 10 mm (71 dots; 20 mm until v0.21.0)', () => {
    expect(layoutLength(0, 200, DPI).length).toBe(228);
    expect(layoutLength(0, 30, DPI).length).toBe(mmToDots(10, DPI));
    expect(mmToDots(10, DPI)).toBe(71);
    // 50 dots of ink need 78 with the margins: longer than the minimum now.
    expect(layoutLength(0, 50, DPI).length).toBe(78);
    // Ink starting left of the origin: the origin moves right by as much.
    expect(layoutLength(1, 20, DPI)).toEqual({ length: 71, originX: Math.floor((71 - 21) / 2) + 1 });
    expect(layoutLength(2, 300, DPI)).toEqual({ length: 302 + 28, originX: 14 + 2 });
  });

  it('a longer minimum (Fixed or Same as longest) makes the label that long and centres the text', () => {
    const l = layoutLength(0, 200, DPI, undefined, { minLength: 425 }); // 60 mm
    expect(l.length).toBe(425);
    expect(l.originX).toBe(Math.floor((425 - 200) / 2));
  });

  it('text that needs more keeps its own length', () => {
    expect(layoutLength(0, 600, DPI, undefined, { minLength: 425 }).length).toBe(628);
  });

  it('the minimum never goes below 10 mm', () => {
    expect(layoutLength(0, 20, DPI, undefined, { minLength: 10 }).length).toBe(mmToDots(10, DPI));
  });

  it('side margin: 2 mm by default, any value the same on both sides', () => {
    expect(sideMarginDots(DPI)).toBe(14);
    expect(sideMarginDots(DPI, 0)).toBe(0);
    expect(sideMarginDots(DPI, 5)).toBe(35);
    expect(layoutLength(0, 200, DPI, undefined, { sideMargin: sideMarginDots(DPI, 5) }).length).toBe(270);
    // Centred: the same white left and right.
    const l = layoutLength(0, 200, DPI, undefined, { sideMargin: sideMarginDots(DPI, 5) });
    expect(l.originX).toBe(35);
    expect(l.length - 200 - l.originX).toBe(35);
  });

  it('with a frame the margin counts from the inside of its line (1 mm in + line + margin)', () => {
    expect(sideMarginDots(DPI, 2, 2)).toBe(14 + 7 + 2);
    expect(sideMarginDots(DPI, 0, 4)).toBe(7 + 4);
    expect(layoutLength(0, 200, DPI, undefined, { sideMargin: sideMarginDots(DPI, 2, 2) }).length).toBe(246);
  });
});

describe('frame', () => {
  it('line width from mm: 0.3 mm = 2 dots, at least 1 dot', () => {
    expect([0.1, 0.3, 0.5, 1, 2].map((mm) => frameLineDots(mm, DPI))).toEqual([1, 2, 4, 7, 14]);
  });

  it('vertical margin with a frame: the line width + 0.5 mm', () => {
    expect(verticalMarginDots(DPI)).toBe(4);
    expect(verticalMarginDots(DPI, 4)).toBe(8);
    expect(verticalMarginDots(DPI, 2)).toBe(6);
  });

  it('auto-fit with a frame makes the text a little smaller', () => {
    const m = { ascent: 90, descent: 25 };
    const plain = autoFit(m, 120, DPI);
    const t = frameLineDots(0.5, DPI);
    const framed = autoFit(m, 120, DPI, verticalMarginDots(DPI, t));
    expect(framed.fontDots).toBeLessThan(plain.fontDots);
    // The text block stays between the frame's lines.
    expect(framed.baseline - (m.ascent * framed.fontDots) / 100).toBeGreaterThanOrEqual(t);
    expect(framed.baseline + (m.descent * framed.fontDots) / 100).toBeLessThanOrEqual(120 - t);
  });

  for (const [H, t] of [[32, 2], [52, 2], [76, 4], [120, 7]]) {
    it(`${H} dots, line ${t}: top and bottom at the edges of the printable area, sides 1 mm in, clear of the cut ticks`, () => {
      const L = 425;
      const b = addRects(addTicks(blank(L, H), tickDots(H, DPI)), frameRects(L, H, DPI, t));
      const at = (x: number, y: number) => b.px[y * L + x];
      const inset = mmToDots(1, DPI);
      // Inside the bitmap (the bitmap is the printable area).
      for (const r of frameRects(L, H, DPI, t)) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(L);
        expect(r.y + r.h).toBeLessThanOrEqual(H);
      }
      // Top and bottom lines: rows 0..t-1 and H-t..H-1, from 1 mm in to 1 mm before the end.
      for (let y = 0; y < t; y++) {
        expect(at(inset, y)).toBe(1);
        expect(at(L - inset - 1, H - 1 - y)).toBe(1);
      }
      expect(at(inset + t, t)).toBe(0); // just inside the corner
      expect(at(L / 2 | 0, H / 2 | 0)).toBe(0);
      // Side lines: t dots wide, from inset on; between the tick and the frame everything is white.
      for (let x = inset; x < inset + t; x++) expect(at(x, H / 2 | 0)).toBe(1);
      expect(at(inset + t, H / 2 | 0)).toBe(0);
      for (let x = 1; x < inset; x++) for (let y = 0; y < H; y++) expect(at(x, y)).toBe(0);
      for (let x = L - inset; x < L - 1; x++) for (let y = 0; y < H; y++) expect(at(x, y)).toBe(0);
      // The cut ticks are still there and unchanged.
      expect(at(0, 0)).toBe(1);
      expect(at(L - 1, H - 1)).toBe(1);
      expect(at(0, H / 2 | 0)).toBe(0);
    });
  }
});

describe('the Fixed mm field', () => {
  it('digits only, kept within 10 to 1000 mm (20 until v0.21.0); no digits = no change', async () => {
    const { parseFixedMm } = await import('../src/renderer/ui/panel.ts');
    expect(parseFixedMm('60')).toBe(60);
    expect(parseFixedMm(' 6a0 mm')).toBe(60);
    expect(parseFixedMm('5')).toBe(10);
    expect(parseFixedMm('15')).toBe(15);
    expect(parseFixedMm('2500')).toBe(1000);
    expect(parseFixedMm('')).toBeNull();
    expect(parseFixedMm('mm')).toBeNull();
  });
});

describe('frame and margin as buttons (v0.26.0)', () => {
  it('Thin, Medium, Thick are 2, 4 and 7 dots at 180 dpi', async () => {
    const { FRAME_MM, frameLineDots: dots } = await import('../src/renderer/render/geometry.ts');
    expect([FRAME_MM.thin, FRAME_MM.medium, FRAME_MM.thick].map((mm) => dots(mm, DPI))).toEqual([2, 4, 7]);
  });
  it('rounded corners: 1.5 mm, at most a third of the height', async () => {
    const { frameRadiusDots } = await import('../src/renderer/render/geometry.ts');
    expect(frameRadiusDots(120, DPI)).toBe(11);
    expect(frameRadiusDots(76, DPI)).toBe(11);
    expect(frameRadiusDots(32, DPI)).toBe(10);
  });
  it('margin presets: 1, 2, 4 mm; anything else is Custom', async () => {
    const { presetOf } = await import('../src/renderer/ui/iconchoice.ts');
    expect([1, 2, 4, 3, 0, 1.5].map(presetOf)).toEqual(['narrow', 'normal', 'wide', null, null, null]);
  });
});
