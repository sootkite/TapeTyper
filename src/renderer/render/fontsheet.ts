// SPDX-License-Identifier: GPL-3.0-or-later
// Font test sheet (milestone v0.3.0, plan section 2, Default font): Segoe UI 400/600/700, Arial Bold and the
// bundled DIN Dortmund Regular and Bold,
// thresholds 0.4/0.5/0.6, each block captioned with accented capitals, exported as one strip.
//
// Compact layout (about 25 cm on 12 mm tape), per font:
//   - one block at the tape's own auto-fit size, threshold 0.5, captioned with the font
//     ("600 ÄÉg", "Arial ÄÉg"): what labels on this tape actually look like. At this size the
//     threshold only moves edges by about a dot, so it is not repeated per threshold.
//   - three blocks at the smallest size (the auto-fit size for 6 mm tape), one per threshold
//     ("0.4 ÄÉg"): thin strokes break up here first, so this is where weight and threshold
//     are decided. Whatever works here works for larger text and wider tape.
// Blocks are cropped to their ink and joined with 2 mm gaps, 6 mm between fonts, instead of
// using the label margins and minimum length.

import type { Bitmap, Dots, FontSetting } from '../../shared/types.ts';
import { SIDE_MARGIN_MM, TAPE_DOTS_180, autoFit, mmToDots } from './geometry.ts';
import { fontMetrics, renderLabel, type RenderParams } from './rasterize.ts';
import { blank, concat, trimToInk } from './strip.ts';

export const SHEET_FONTS: Array<{ caption: string; font: FontSetting }> = [
  { caption: '400', font: { family: 'Segoe UI', weight: 400 } },
  { caption: '600', font: { family: 'Segoe UI', weight: 600 } },
  { caption: '700', font: { family: 'Segoe UI', weight: 700 } },
  { caption: 'Arial', font: { family: 'Arial', weight: 700 } },
  // The bundled font: its narrow strokes are the risk at 180 dpi.
  { caption: 'DIN', font: { family: 'DIN Dortmund', weight: 400 } },
  { caption: 'DIN B', font: { family: 'DIN Dortmund', weight: 700 } },
];
export const SHEET_THRESHOLDS = [0.4, 0.5, 0.6];
/** The smallest size tested: auto-fit for 6 mm tape. */
export const SHEET_SMALL_TAPE_MM = 6;
export const SHEET_SAMPLE = 'ÄÉg';
export const BLOCK_GAP_MM = 2;
export const GROUP_GAP_MM = 6;

export interface SheetBlock {
  text: string;
  params: RenderParams;
  /** True for the first block of a font group. */
  groupStart: boolean;
}

/** The blocks of the sheet, in order, for a strip of height H (the tape being printed on). */
export function sheetBlocks(heightDots: Dots, dpi: number): SheetBlock[] {
  const blocks: SheetBlock[] = [];
  for (const { caption, font } of SHEET_FONTS) {
    const m = fontMetrics(font);
    // Manual size in pt that gives exactly the auto-fit size in dots for a given height.
    const ptFor = (h: Dots) => (autoFit(m, h, dpi).fontDots * 72) / dpi;
    blocks.push({
      text: `${caption} ${SHEET_SAMPLE}`,
      params: { font, size: { mode: 'manual', pt: ptFor(heightDots) }, heightDots, dpi, threshold: 0.5, ticks: false },
      groupStart: true,
    });
    const small = ptFor(TAPE_DOTS_180[SHEET_SMALL_TAPE_MM]);
    for (const threshold of SHEET_THRESHOLDS) {
      blocks.push({
        text: `${threshold.toFixed(1)} ${SHEET_SAMPLE}`,
        params: { font, size: { mode: 'manual', pt: small }, heightDots, dpi, threshold, ticks: false },
        groupStart: false,
      });
    }
  }
  return blocks;
}

/** Join block bitmaps: cropped to ink, gaps between blocks and fonts, margins at both ends. */
export function layoutSheet(blocks: ReadonlyArray<{ bitmap: Bitmap; groupStart: boolean }>, dpi: number): Bitmap {
  const h = blocks[0].bitmap.height;
  const margin = blank(mmToDots(SIDE_MARGIN_MM, dpi), h);
  const gap = blank(mmToDots(BLOCK_GAP_MM, dpi), h);
  const groupGap = blank(mmToDots(GROUP_GAP_MM, dpi), h);
  const parts: Bitmap[] = [margin];
  blocks.forEach((b, i) => {
    if (i > 0) parts.push(b.groupStart ? groupGap : gap);
    parts.push(trimToInk(b.bitmap));
  });
  parts.push(margin);
  return concat(parts);
}

export function renderSheet(heightDots: Dots, dpi: number): Bitmap {
  const blocks = sheetBlocks(heightDots, dpi).map((b) => ({
    bitmap: renderLabel(b.text, b.params).bitmap,
    groupStart: b.groupStart,
  }));
  return layoutSheet(blocks, dpi);
}
