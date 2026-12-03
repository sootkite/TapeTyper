// SPDX-License-Identifier: GPL-3.0-or-later
// Style test strip (milestone v0.12.0, plan section 11): one block per style at the current
// font, size and tape, joined like the font sheet, so the styles can be printed and judged on
// each tape width (italic, small caps and the bars on 6-9 mm tape are the risk).

import { PLAIN_STYLE, type Bitmap, type TextStyle } from '../../shared/types.ts';
import { layoutSheet, type SheetBlock } from './fontsheet.ts';
import { renderLabel, type RenderParams } from './rasterize.ts';

export const STYLE_SAMPLES: Array<{ text: string; style: Partial<TextStyle> }> = [
  { text: 'Plain Äg', style: {} },
  { text: 'Bold Äg', style: { bold: true } },
  { text: 'Italic Äg', style: { italic: true } },
  { text: 'All caps Äg', style: { caps: 'all' } },
  { text: 'Small caps Äg', style: { caps: 'small' } },
  { text: 'Underline Äg', style: { underline: true } },
  { text: 'Strike Äg', style: { strike: true } },
];

/** The blocks of the strip for the current render params (font, size, tape, bold weight). */
export function styleSheetBlocks(base: RenderParams): SheetBlock[] {
  return STYLE_SAMPLES.map((s, i) => ({
    text: s.text,
    params: { ...base, style: { ...PLAIN_STYLE, ...s.style }, ticks: false },
    groupStart: i === 0,
  }));
}

export function renderStyleSheet(base: RenderParams): Bitmap {
  const blocks = styleSheetBlocks(base).map((b) => ({ bitmap: renderLabel(b.text, b.params).bitmap, groupStart: b.groupStart }));
  return layoutSheet(blocks, base.dpi);
}
