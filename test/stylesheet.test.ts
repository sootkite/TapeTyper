// SPDX-License-Identifier: GPL-3.0-or-later
// Style test strip (v0.12.0): one block per style, at the given font, size and tape.

import { describe, expect, it } from 'vitest';
import { STYLE_SAMPLES, styleSheetBlocks } from '../src/renderer/render/stylesheet.ts';
import type { RenderParams } from '../src/renderer/render/rasterize.ts';

const base: RenderParams = { font: { family: 'Segoe UI', weight: 600 }, size: { mode: 'auto' }, heightDots: 76, dpi: 180, boldWeight: 900 };

describe('style test strip', () => {
  it('one block per style, each with only its own style on, no ticks, the base font and tape', () => {
    const blocks = styleSheetBlocks(base);
    expect(blocks.map((b) => b.text)).toEqual(STYLE_SAMPLES.map((s) => s.text));
    const plain = { bold: false, italic: false, caps: 'none', underline: false, strike: false };
    const expected: Record<string, object> = {
      'Plain Äg': {}, 'Bold Äg': { bold: true }, 'Italic Äg': { italic: true }, 'All caps Äg': { caps: 'all' },
      'Small caps Äg': { caps: 'small' }, 'Underline Äg': { underline: true }, 'Strike Äg': { strike: true },
    };
    expect(blocks).toHaveLength(Object.keys(expected).length);
    for (const b of blocks) expect(b.params.style, b.text).toEqual({ ...plain, ...expected[b.text] });
    for (const b of blocks) {
      expect(b.params.ticks).toBe(false);
      expect(b.params.heightDots).toBe(76);
      expect(b.params.boldWeight).toBe(900);
    }
    expect(blocks.filter((b) => b.groupStart)).toHaveLength(1);
  });
});
