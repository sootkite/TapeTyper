// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { BLOCK_GAP_MM, GROUP_GAP_MM, layoutSheet } from '../src/renderer/render/fontsheet.ts';
import { mmToDots, SIDE_MARGIN_MM } from '../src/renderer/render/geometry.ts';
import type { Bitmap } from '../src/shared/types.ts';

/** A block with `pad` white columns on each side of an ink run of `ink` columns. */
function block(ink: number, pad: number, h = 76): Bitmap {
  const width = ink + 2 * pad;
  const px = new Uint8Array(width * h);
  for (let y = 0; y < h; y++) for (let x = pad; x < pad + ink; x++) px[y * width + x] = 1;
  return { width, height: h, px };
}

describe('layoutSheet', () => {
  it('crops blocks to ink and joins them with block and group gaps and end margins', () => {
    const s = layoutSheet(
      [
        { bitmap: block(10, 14), groupStart: true },
        { bitmap: block(5, 30), groupStart: false },
        { bitmap: block(7, 3), groupStart: true },
      ],
      180,
    );
    const m = mmToDots(SIDE_MARGIN_MM, 180);
    const g = mmToDots(BLOCK_GAP_MM, 180);
    const gg = mmToDots(GROUP_GAP_MM, 180);
    expect(s.width).toBe(m + 10 + g + 5 + gg + 7 + m);
    expect(s.height).toBe(76);
    // Ink columns in the first row: exactly the three runs at their offsets.
    const row = Array.from(s.px.subarray(0, s.width));
    const runs: Array<[number, number]> = [];
    row.forEach((v, x) => {
      if (v && (x === 0 || !row[x - 1])) runs.push([x, 0]);
      if (v) runs[runs.length - 1][1]++;
    });
    expect(runs).toEqual([[m, 10], [m + 10 + g, 5], [m + 10 + g + 5 + gg, 7]]);
  });
});
