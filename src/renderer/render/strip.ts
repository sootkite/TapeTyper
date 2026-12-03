// SPDX-License-Identifier: GPL-3.0-or-later
// Cut ticks and joining label bitmaps end to end (plan section 6, steps 5 and 6). `concat` is
// the plain join (also used by the font test sheet); `strip` adds the ink guard and is what
// Print and Export PNG send.

import type { Bitmap } from '../../shared/types.ts';

/**
 * Cut ticks, in place: a 1-dot line at the left and right edge, `len` dots from the top and
 * from the bottom. Neighbours in a strip therefore form a 2-dot tick at the cut line.
 */
export function addTicks(b: Bitmap, len: number): Bitmap {
  const n = Math.min(len, b.height);
  for (let y = 0; y < n; y++) {
    for (const row of [y, b.height - 1 - y]) {
      b.px[row * b.width] = 1;
      b.px[row * b.width + b.width - 1] = 1;
    }
  }
  return b;
}

/** A dashed line: this many dots of ink, then as many white (v0.25.0). */
export const DASH_DOTS = 4;

/**
 * Cut marks at both edges of a label, in place (v0.25.0, plan): "ticks" (as until
 * then, `len` dots from the top and the bottom), "line" (the whole height), "dashed" (the
 * whole height, DASH_DOTS on and off from the top) or "none". 1 dot wide at each edge, so two
 * neighbours in a strip mark their cut 2 dots wide.
 */
export function addCutMarks(b: Bitmap, style: 'ticks' | 'line' | 'dashed' | 'none', len: number): Bitmap {
  if (style === 'ticks') return addTicks(b, len);
  if (style === 'none') return b;
  for (let y = 0; y < b.height; y++) {
    if (style === 'dashed' && Math.floor(y / DASH_DOTS) % 2 === 1) continue;
    b.px[y * b.width] = 1;
    b.px[y * b.width + b.width - 1] = 1;
  }
  return b;
}

/** Fill rectangles with ink (the frame, plan). */
export function addRects(b: Bitmap, rects: readonly { x: number; y: number; w: number; h: number }[]): Bitmap {
  for (const r of rects) {
    for (let y = Math.max(0, r.y); y < Math.min(b.height, r.y + r.h); y++) {
      b.px.fill(1, y * b.width + Math.max(0, r.x), y * b.width + Math.min(b.width, r.x + r.w));
    }
  }
  return b;
}

export function inkCount(b: Bitmap): number {
  let n = 0;
  for (let i = 0; i < b.px.length; i++) n += b.px[i];
  return n;
}

/**
 * Ink guard: the CLI inverts an image whose pixels are more than half black. If ink covers
 * 50% or more, add white columns at the end until it covers less than half.
 */
/** A label above this share of ink is a broken render, never printed or exported (bug 1). */
export const MAX_INK_SHARE = 0.9;

export function inkShare(b: Bitmap): number {
  return b.width * b.height === 0 ? 0 : inkCount(b) / (b.width * b.height);
}

export function inkGuard(b: Bitmap): Bitmap {
  const ink = inkCount(b);
  if (ink * 2 < b.width * b.height) return b;
  const width = Math.floor((2 * ink) / b.height) + 1; // smallest width with ink / (w·h) < 0.5
  return concat([b, blank(width - b.width, b.height)]);
}

/** The labels of a job (any ordered subset of the list), joined, with the ink guard. */
export function strip(bitmaps: readonly Bitmap[]): Bitmap {
  return inkGuard(concat(bitmaps));
}

/** A white bitmap. */
export function blank(width: number, height: number): Bitmap {
  return { width, height, px: new Uint8Array(width * height) };
}

/** Crop to the columns that contain ink (unchanged if there is no ink). */
export function trimToInk(b: Bitmap): Bitmap {
  let first = -1;
  let last = -1;
  for (let x = 0; x < b.width; x++) {
    for (let y = 0; y < b.height; y++) {
      if (b.px[y * b.width + x]) {
        if (first < 0) first = x;
        last = x;
        break;
      }
    }
  }
  if (first < 0) return b;
  const width = last - first + 1;
  const px = new Uint8Array(width * b.height);
  for (let y = 0; y < b.height; y++) px.set(b.px.subarray(y * b.width + first, y * b.width + last + 1), y * width);
  return { width, height: b.height, px };
}

/** Concatenate bitmaps of equal height along the tape. */
export function concat(bitmaps: readonly Bitmap[]): Bitmap {
  if (bitmaps.length === 0) throw new Error('Nothing to join');
  const height = bitmaps[0].height;
  let width = 0;
  for (const b of bitmaps) {
    if (b.height !== height) throw new Error(`Height ${b.height} differs from ${height}`);
    width += b.width;
  }
  const px = new Uint8Array(width * height);
  let x0 = 0;
  for (const b of bitmaps) {
    for (let y = 0; y < height; y++) px.set(b.px.subarray(y * b.width, (y + 1) * b.width), y * width + x0);
    x0 += b.width;
  }
  return { width, height, px };
}
