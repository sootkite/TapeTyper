// SPDX-License-Identifier: GPL-3.0-or-later
// Display geometry of the list (plan section 6, step 7, from v0.10.0). Pure: no DOM.
//
// One tape height (v0.33.0): every tape is shown as tall as 12 mm tape, whose printed part is
// the zoom's row height R (a whole multiple of 32 device px). A tape's scale is f = that height
// / the tape's width in dots (`tapeScale`), so its printed part takes its real share and the
// white edges (the tape the printer cannot print on, v0.29.0) the rest. Drawing:
// - f a whole number: each dot is an f × f square (nearest-neighbour);
// - f above 1, not whole: enlarged by ceil(f) and shrunk with averaging, which is the same as
//   averaging each display pixel over the dots it covers;
// - f below 1: averaging.
// The Dots view draws every dot as 4 × 4 device pixels instead, without edges.

import type { Dots } from '../../shared/types.ts';
import { dotsToMm } from './geometry.ts';

/** Height of 6 mm tape in dots: rows are whole multiples of it. */
export const ROW_UNIT_DEV = 32;
/**
 * Zoom steps of the zoom control, Ctrl+wheel and Ctrl+-/+, in multiples of ROW_UNIT_DEV. 1.5
 * (v0.18.0) sits between the smallest and the standard; there 6 mm tape is enlarged by 2 and
 * shrunk with averaging, like 9 mm tape. Nothing below 1: the left column would not fit.
 */
export const ZOOM_STEPS = [1, 1.5, 2, 3, 4, 6, 8] as const;
/**
 * The standard row height aims at 12 mm tape at its printed size on screen: 12 mm at Windows'
 * 96 dpi is 45.35 CSS px (v0.17.0; until v0.16.4 64 CSS px, about 18 mm tape).
 */
export const STANDARD_ROW_CSS = (12 / 25.4) * 96;
/** ... but never below two row units, so text stays readable at 100% Windows scaling. */
export const MIN_STANDARD_UNITS = 2;
/** Dots view: device px per printer dot. */
export const DOTS_VIEW_PX = 4;

/**
 * Standard row height in device px (plan section 6, step 7): the multiple of 32 nearest to
 * 12 mm on screen, at least 64: 64 at 100%, 125%, 150% and 175% Windows scaling, 96 at 200%.
 */
export function autoRowDev(dpr: number): number {
  return Math.max(MIN_STANDARD_UNITS, Math.round((STANDARD_ROW_CSS * dpr) / ROW_UNIT_DEV)) * ROW_UNIT_DEV;
}

const STEP_DEV = ZOOM_STEPS.map((s) => s * ROW_UNIT_DEV);
export const MIN_ROW_DEV = STEP_DEV[0];
export const MAX_ROW_DEV = STEP_DEV[STEP_DEV.length - 1];

/** What the bar shows of the zoom (statusbar.ts setZoom). */
export interface ZoomState {
  /** "Zoom" at the standard height, else "Reset". */
  text: string;
  /** At the standard height (Reset disabled, no dots). */
  auto: boolean;
  /** 1-based size among the zoom steps, the number of steps, and the standard's size (0: none). */
  step: number;
  steps: number;
  standardStep: number;
  canOut: boolean;
  canIn: boolean;
  /** The Dots view is on (zoom disabled). */
  dots: boolean;
}

/** 1-based number of a row height among the zoom steps, or 0 if it is none of them. */
export function zoomStepNumber(rowDev: number): number {
  return STEP_DEV.indexOf(rowDev) + 1;
}
export const ZOOM_STEP_COUNT = STEP_DEV.length;

/** The next zoom step up (delta > 0) or down from a row height; stays at the ends. */
export function stepRowDev(rowDev: number, delta: number): number {
  if (delta > 0) return STEP_DEV.find((s) => s > rowDev) ?? MAX_ROW_DEV;
  return [...STEP_DEV].reverse().find((s) => s < rowDev) ?? MIN_ROW_DEV;
}

/**
 * The middle of the zoom control (v0.17.0): the plain word "Zoom" at the standard row height,
 * else the button "Reset". No percentages: every tape shows at one height on purpose, so a
 * percentage is not a scale of anything (plan section 6, step 7).
 */
export function zoomLabel(standard: boolean): string {
  return standard ? 'Zoom' : 'Reset';
}

/** A label's length in the left column (plan section 4): "52 mm", from 1 m on "1.18 m". */
export function lengthText(mm: number): string {
  const r = Math.round(mm);
  return r < 1000 ? `${r} mm` : `${(mm / 1000).toFixed(2)} m`;
}

/** A box in one coordinate system (CSS px). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the selection pop-up goes (plan section 11, from v0.14.0): above the label, centred
 * on the selection; below the label when there is no room above; always inside `view` (the
 * visible part of the list next to the left column). Null when the selection is out of view.
 */
export function popupPlacement(
  sel: { left: number; right: number },
  label: { top: number; bottom: number },
  pop: { width: number; height: number },
  view: Box,
  gap = 6,
): { left: number; top: number; below: boolean } | null {
  if (sel.right < view.left || sel.left > view.right || label.bottom < view.top || label.top > view.bottom) return null;
  const centre = (Math.max(sel.left, view.left) + Math.min(sel.right, view.right)) / 2;
  const left = Math.max(view.left, Math.min(centre - pop.width / 2, view.right - pop.width));
  const above = label.top - gap - pop.height;
  const below = above < view.top;
  const top = below ? label.bottom + gap : above;
  return { left, top: Math.max(view.top, Math.min(top, view.bottom - pop.height)), below };
}

/**
 * One tape height (v0.33.0, plan section 6, step 7): every tape is shown as tall as 12 mm tape, whose
 * printed part is R (the zoom's row height), so 12 mm tape looks as before. Its width from its
 * mm and its printable height on the PT-D410 (76 dots at 180 dpi) are the anchor.
 */
export const ANCHOR_TAPE_MM = 12;
export const ANCHOR_TAPE_DOTS = 76;

/** The tape's height on screen in device px (not rounded) for the zoom's R. */
export function tapeHeightDev(rowDev: number, dpi: number): number {
  return (rowDev * ((ANCHOR_TAPE_MM * dpi) / 25.4)) / ANCHOR_TAPE_DOTS;
}

/** Device px per printer dot for a tape: its whole width (from its mm) fills the tape height. */
export function tapeScale(rowDev: number, tapeMm: number, dpi: number): number {
  return tapeHeightDev(rowDev, dpi) / ((tapeMm * dpi) / 25.4);
}

/** Device px per printer dot. */
export function displayScale(rowDev: number, heightDots: Dots, dotsView: boolean): number {
  return dotsView ? DOTS_VIEW_PX : rowDev / heightDots;
}

/** For each output pixel along one axis: the source indices it covers and their weights. */
interface Axis {
  first: Int32Array;
  count: Int32Array;
  weights: Float32Array;
  /** Offset of output pixel o's weights in `weights`. */
  offset: Int32Array;
}

function axis(n: number, out: number): Axis {
  const first = new Int32Array(out);
  const count = new Int32Array(out);
  const offset = new Int32Array(out);
  const list: number[] = [];
  const step = n / out; // source units per output pixel
  for (let o = 0; o < out; o++) {
    const a = o * step;
    const b = Math.min(n, (o + 1) * step);
    const i0 = Math.floor(a);
    const i1 = Math.min(n, Math.ceil(b));
    first[o] = i0;
    count[o] = i1 - i0;
    offset[o] = list.length;
    for (let i = i0; i < i1; i++) list.push((Math.min(b, i + 1) - Math.max(a, i)) / (b - a));
  }
  return { first, count, weights: Float32Array.from(list), offset };
}

/**
 * Area-average resampling of a 1-bit bitmap (1 = ink) to outW × outH: the coverage of each
 * output pixel (0..1) is the share of ink in the dots it covers. For a whole scale this is
 * nearest-neighbour; for other scales above 1 it equals enlarging by ceil(f) and shrinking
 * with averaging (plan section 6, step 7). Separable: rows first, then columns.
 */
export function inkCoverage(px: Uint8Array, w: number, h: number, outW: number, outH: number): Float32Array {
  const ax = axis(w, outW);
  const ay = axis(h, outH);
  const tmp = new Float32Array(h * outW);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const t = y * outW;
    for (let o = 0; o < outW; o++) {
      let sum = 0;
      const f = ax.first[o];
      const off = ax.offset[o];
      for (let k = 0, n = ax.count[o]; k < n; k++) if (px[row + f + k]) sum += ax.weights[off + k];
      tmp[t + o] = sum;
    }
  }
  const out = new Float32Array(outW * outH);
  for (let oy = 0; oy < outH; oy++) {
    const f = ay.first[oy];
    const off = ay.offset[oy];
    const n = ay.count[oy];
    const o0 = oy * outW;
    for (let k = 0; k < n; k++) {
      const wgt = ay.weights[off + k];
      const t = (f + k) * outW;
      for (let x = 0; x < outW; x++) out[o0 + x] += tmp[t + x] * wgt;
    }
  }
  return out;
}

/** Rows to give canvases: those in the viewport plus `margin` rows above and below. */
export function visibleRange(
  scrollTopDev: number,
  viewDev: number,
  topDev: number,
  pitchDev: number,
  count: number,
  margin = 2,
): [number, number] {
  if (count === 0) return [0, -1];
  const first = Math.floor((scrollTopDev - topDev) / pitchDev) - margin;
  const last = Math.ceil((scrollTopDev + viewDev - topDev) / pitchDev) + margin;
  return [Math.max(0, first), Math.min(count - 1, last)];
}

/**
 * Height of a capital letter on the tape in mm ("Letters 7.9 mm high" under Size):
 * `capAscent100` is the ascent of "H" measured at 100 px.
 */
export function capHeightMm(capAscent100: number, fontDots: number, dpi: number): number {
  return dotsToMm((capAscent100 * fontDots) / 100, dpi);
}
