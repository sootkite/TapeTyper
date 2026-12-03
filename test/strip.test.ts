// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { addTicks, blank, concat, inkCount, inkGuard, strip, trimToInk, addCutMarks } from '../src/renderer/render/strip.ts';
import { TICK_MM, mmToDots } from '../src/renderer/render/geometry.ts';
import type { Bitmap } from '../src/shared/types.ts';

describe('addTicks', () => {
  it('draws a 1-dot tick at both edges, from the top and from the bottom', () => {
    const t = mmToDots(TICK_MM, 180);
    expect(t).toBe(11);
    const b = addTicks(blank(40, 120), t);
    const at = (x: number, y: number) => b.px[y * 40 + x];
    for (const x of [0, 39]) {
      for (let y = 0; y < 120; y++) expect(at(x, y)).toBe(y < t || y >= 120 - t ? 1 : 0);
    }
    // Nothing else is touched.
    expect(inkCount(b)).toBe(4 * t);
  });

  it('two neighbours form a 2-dot tick at the cut line', () => {
    const s = concat([addTicks(blank(10, 32), 11), addTicks(blank(10, 32), 11)]);
    expect([s.px[8], s.px[9], s.px[10], s.px[11]]).toEqual([0, 1, 1, 0]);
    expect(s.px[20 * 15 + 9]).toBe(0); // middle of the tape: no tick
  });
});

describe('strip', () => {
  const label = (w: number, seed: number) => addTicks(bmp(w, 32, (x, y) => ((x * 7 + y * 3 + seed) % 5 === 0 ? 1 : 0)), 11);

  it('length is the sum of the labels and each slice equals its label bitmap', () => {
    const ls = [label(150, 1), label(200, 2), label(142, 3)];
    const s = strip(ls);
    expect(s.width).toBe(492);
    expect(s.height).toBe(32);
    let x0 = 0;
    for (const l of ls) {
      for (let y = 0; y < 32; y++) {
        expect(Array.from(s.px.subarray(y * s.width + x0, y * s.width + x0 + l.width))).toEqual(Array.from(l.px.subarray(y * l.width, (y + 1) * l.width)));
      }
      x0 += l.width;
    }
  });

  it('a subset in a different order joins just those labels', () => {
    const a = label(150, 1);
    const b = label(200, 2);
    const c = label(142, 3);
    const s = strip([c, a]);
    expect(s.width).toBe(292);
    expect(s.px[0 * 292 + 141]).toBe(1); // c's right tick
    expect(s.px[0 * 292 + 142]).toBe(1); // a's left tick
    expect(strip([b]).px).toEqual(b.px);
  });

  it('ink guard pads with white at the end when ink covers half or more', () => {
    const black = bmp(100, 32, () => 1);
    const g = inkGuard(black);
    expect(g.width).toBe(201);
    expect(inkCount(g) * 2).toBeLessThan(g.width * g.height);
    expect(Array.from(g.px.subarray(0, 100)).every((v) => v === 1)).toBe(true);
    // Exactly half is also padded (the CLI inverts above half; keep a margin).
    const half = bmp(100, 32, (x) => (x < 50 ? 1 : 0));
    expect(inkGuard(half).width).toBe(101);
    // Below half: unchanged.
    const light = bmp(100, 32, (x) => (x < 49 ? 1 : 0));
    expect(inkGuard(light)).toBe(light);
  });
});

const bmp = (width: number, height: number, fill: (x: number, y: number) => number): Bitmap => {
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px[y * width + x] = fill(x, y);
  return { width, height, px };
};

describe('concat', () => {
  it('joins bitmaps end to end and keeps every slice unchanged', () => {
    const a = bmp(3, 4, (x, y) => (x + y) % 2);
    const b = bmp(5, 4, (x) => (x === 4 ? 1 : 0));
    const s = concat([a, b]);
    expect(s.width).toBe(8);
    expect(s.height).toBe(4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 3; x++) expect(s.px[y * 8 + x]).toBe(a.px[y * 3 + x]);
      for (let x = 0; x < 5; x++) expect(s.px[y * 8 + 3 + x]).toBe(b.px[y * 5 + x]);
    }
  });

  it('rejects an empty list and mixed heights', () => {
    expect(() => concat([])).toThrow();
    expect(() => concat([bmp(1, 2, () => 0), bmp(1, 3, () => 0)])).toThrow();
  });
});

describe('blank / trimToInk', () => {
  it('makes white bitmaps', () => {
    const b = blank(3, 2);
    expect(b.width).toBe(3);
    expect(Array.from(b.px)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('crops to the columns with ink, keeping the full height', () => {
    const b = bmp(8, 3, (x, y) => ((x === 2 && y === 0) || (x === 5 && y === 2) ? 1 : 0));
    const t = trimToInk(b);
    expect(t.width).toBe(4);
    expect(t.height).toBe(3);
    expect(Array.from(t.px)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it('leaves a bitmap without ink unchanged', () => {
    const b = blank(5, 2);
    expect(trimToInk(b)).toBe(b);
  });
});

describe('cut mark styles (v0.25.0)', () => {
  const col = (b: { width: number; height: number; px: Uint8Array }, x: number) => Array.from({ length: b.height }, (_, y) => b.px[y * b.width + x]).join('');
  const fresh = () => ({ width: 10, height: 16, px: new Uint8Array(160) });
  it('ticks: as until v0.25.0, len dots from the top and the bottom at both edges', () => {
    const b = addCutMarks(fresh(), 'ticks', 3);
    expect(col(b, 0)).toBe('1110000000000111');
    expect(col(b, 9)).toBe(col(b, 0));
  });
  it('line: the whole height; dashed: 4 dots on, 4 off from the top; none: nothing', () => {
    expect(col(addCutMarks(fresh(), 'line', 3), 0)).toBe('1'.repeat(16));
    expect(col(addCutMarks(fresh(), 'dashed', 3), 9)).toBe('1111000011110000');
    expect(addCutMarks(fresh(), 'none', 3).px.every((v) => v === 0)).toBe(true);
  });
  it('nothing inside the label is touched', () => {
    const b = addCutMarks(fresh(), 'line', 3);
    expect(col(b, 1) + col(b, 8)).toBe('0'.repeat(32));
  });
});
