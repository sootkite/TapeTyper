// SPDX-License-Identifier: GPL-3.0-or-later
// Pure unit conversions and layout (plan section 6). No DOM access here.

import type { Dots, Mm } from '../../shared/types.ts';
import { DEFAULT_SETTINGS, SIDE_MARGIN_MAX_MM, SIDE_MARGIN_MIN_MM, TAPE_DOTS_180 } from '../../shared/settings.ts';

export { SIDE_MARGIN_MAX_MM, SIDE_MARGIN_MIN_MM, TAPE_DOTS_180 };

// Layout constants (plan section 5), tuned in v0.3.0. The side margin's default is a list's.
export const SIDE_MARGIN_MM: Mm = DEFAULT_SETTINGS.marginMm;
export const VERTICAL_MARGIN_MM: Mm = 0.5;
/** 10 mm from v0.21.1 (until then 20 mm, a starting value from plan v4). */
export const MIN_LENGTH_MM: Mm = 10;
/** Cut tick at each label edge, from the top and from the bottom (plan section 6, step 5). */
export const TICK_MM: Mm = 1.5;
/** ... but at most this share of the label height, so narrow tape keeps its text clear. */
export const TICK_MAX_SHARE = 0.15;

// Frame (plan, v0.16.0; line width and side margin adjustable from v0.16.3).
/** The frame's left and right lines stand this far inside the label's ends (clear of the ticks). */
export const FRAME_INSET_MM: Mm = 1;
/** Line width: default, and the limits of the mm field (v0.16.3). */
export const FRAME_LINE_MM: Mm = 0.3;
export const FRAME_LINE_MIN_MM: Mm = 0.1;
export const FRAME_LINE_MAX_MM: Mm = 2;

/** The frame's line widths (v0.26.0): Thin is the default of v0.16.3 to v0.25.0. */
export const FRAME_MM = { thin: 0.3, medium: 0.6, thick: 1 } as const;
/** Rounded corners (v0.26.0): this radius, at most a third of the label height. */
export const FRAME_ROUND_MM: Mm = 1.5;

export function frameRadiusDots(heightDots: Dots, dpi: number): Dots {
  return Math.min(mmToDots(FRAME_ROUND_MM, dpi), Math.floor(heightDots / 3));
}

/** Frame line width in dots: at least 1 (0.3 mm = 2 dots at 180 dpi). */
export function frameLineDots(mm: Mm, dpi: number): Dots {
  return Math.max(1, mmToDots(mm, dpi));
}

/** Margin above and below the text: 0.5 mm; with a frame the line width + 0.5 mm. */
export function verticalMarginDots(dpi: number, frameDots: Dots = 0): Dots {
  return mmToDots(VERTICAL_MARGIN_MM, dpi) + frameDots;
}

/**
 * Margin left and right of the text, the same on both sides: the side margin (default 2 mm)
 * from the label's ends; with a frame from the inside of its line (1 mm in + line + margin).
 */
export function sideMarginDots(dpi: number, marginMm: Mm = SIDE_MARGIN_MM, frameDots: Dots = 0): Dots {
  return mmToDots(marginMm, dpi) + (frameDots > 0 ? mmToDots(FRAME_INSET_MM, dpi) + frameDots : 0);
}

/** The frame as four filled rectangles (dots): top and bottom at the edges, sides 1 mm in. */
export function frameRects(length: Dots, heightDots: Dots, dpi: number, t: Dots): { x: number; y: number; w: number; h: number }[] {
  const inset = mmToDots(FRAME_INSET_MM, dpi);
  const w = length - 2 * inset;
  if (w <= 2 * t) return [];
  return [
    { x: inset, y: 0, w, h: t },
    { x: inset, y: heightDots - t, w, h: t },
    { x: inset, y: 0, w: t, h: heightDots },
    { x: length - inset - t, y: 0, w: t, h: heightDots },
  ];
}

/** Tick length in dots: 5 on 6 mm tape, 8 on 9 mm, 11 on 12 and 18 mm (at 180 dpi). */
export function tickDots(heightDots: Dots, dpi: number): Dots {
  return Math.min(mmToDots(TICK_MM, dpi), Math.round(TICK_MAX_SHARE * heightDots));
}
export const SUPERSAMPLE = 4;
/** Ink threshold: chosen on the PT-D410 font sheet (12 mm, Segoe UI 600), 2026-11-15. */
export const INK_THRESHOLD = 0.4;

/** Covers Western European accents and descenders (plan section 6, step 2). */
export const MEASURE_STRING = 'ÄÖÜÅÉÊÇgjpqyß|';
export const MEASURE_PX = 100;


/** Longest label (code review v0.8.1, bug 1). */
export const MAX_LABEL_MM: Mm = 1000;
/** Largest canvas side Chromium allows; a bigger canvas silently stops drawing. */
export const CANVAS_MAX_PX = 32767;
export const MIN_CANVAS_WIDTH = 4096;

export function maxLabelDots(dpi: number): Dots {
  return mmToDots(MAX_LABEL_MM, dpi);
}

/**
 * Width for a canvas that must hold `need` px: grows x2 from MIN_CANVAS_WIDTH, never beyond
 * CANVAS_MAX_PX; null if `need` itself is beyond it.
 */
export function grownCanvasWidth(current: number, need: number): number | null {
  if (need > CANVAS_MAX_PX) return null;
  if (current >= need) return current;
  let width = Math.max(current, MIN_CANVAS_WIDTH);
  while (width < need) width *= 2;
  return Math.min(width, CANVAS_MAX_PX);
}

export function mmToDots(mm: Mm, dpi: number): Dots {
  return Math.round((mm * dpi) / 25.4);
}

export function ptToDots(pt: number, dpi: number): Dots {
  return (pt * dpi) / 72;
}

export function dotsToMm(dots: Dots, dpi: number): Mm {
  return (dots * 25.4) / dpi;
}

export interface FitMetrics {
  /** actualBoundingBoxAscent / Descent of MEASURE_STRING at MEASURE_PX. */
  ascent: number;
  descent: number;
}

export interface Fit {
  /** Font size in dots (= px on a 1× canvas). */
  fontDots: number;
  /** Baseline from the top of the label, whole dots. */
  baseline: Dots;
}

/**
 * Auto-fit: scale so ascent + descent = H − 2 × vertical margin, floor to whole dots.
 * Every label shares this size and baseline.
 */
export function autoFit(m: FitMetrics, heightDots: Dots, dpi: number, margin = mmToDots(VERTICAL_MARGIN_MM, dpi)): Fit {
  const avail = heightDots - 2 * margin;
  const fontDots = Math.max(1, Math.floor((MEASURE_PX * avail) / (m.ascent + m.descent)));
  return placeFont(m, fontDots, heightDots, dpi, margin);
}

/**
 * Baseline for a given font size: the measured block (ascent + descent) is centred in the
 * height between the vertical margins, baseline snapped to a whole dot. Used by auto-fit and
 * by manual sizes (a manual size larger than the tape is clipped).
 */
export function placeFont(m: FitMetrics, fontDots: number, heightDots: Dots, dpi: number, margin = mmToDots(VERTICAL_MARGIN_MM, dpi)): Fit {
  const avail = heightDots - 2 * margin;
  const ascent = (m.ascent * fontDots) / MEASURE_PX;
  const descent = (m.descent * fontDots) / MEASURE_PX;
  const baseline = Math.round(margin + (avail - (ascent + descent)) / 2 + ascent);
  return { fontDots, baseline };
}

/** Gap between the measured blocks of two lines (v0.21.0, plan). */
export const LINE_GAP_MM: Mm = 0.5;

export interface TwoLineFit {
  /** One font size for both lines, in dots. */
  fontDots: number;
  /** Baselines of the first and the second line, whole dots from the top. */
  baselines: [Dots, Dots];
}

/**
 * Two lines (v0.21.0): both lines share one size. Auto (manual undefined): the largest size at
 * which two measured blocks and a gap of LINE_GAP_MM fit between the vertical margins. Manual:
 * that size, or the largest that fits if it is too big. The two lines are centred together.
 */
export function twoLineFit(m: FitMetrics, heightDots: Dots, dpi: number, margin = mmToDots(VERTICAL_MARGIN_MM, dpi), manual?: number): TwoLineFit {
  const avail = heightDots - 2 * margin;
  const gap = mmToDots(LINE_GAP_MM, dpi);
  const largest = Math.max(1, Math.floor((MEASURE_PX * (avail - gap)) / 2 / (m.ascent + m.descent)));
  const fontDots = manual === undefined ? largest : Math.min(manual, largest);
  const ascent = (m.ascent * fontDots) / MEASURE_PX;
  const descent = (m.descent * fontDots) / MEASURE_PX;
  const top = margin + (avail - (2 * (ascent + descent) + gap)) / 2;
  return { fontDots, baselines: [Math.round(top + ascent), Math.round(top + 2 * ascent + descent + gap)] };
}

/**
 * Letter spacing (v0.30.0, plan section 4, Letter spacing): added after every character, as a share of the
 * font size (em). Narrow makes labels shorter, Wide makes letters easier to tell apart on
 * narrow tape. Tuned on tape at the hand test.
 */
export const LETTER_SPACING_EM = { narrow: -0.03, normal: 0, wide: 0.08 } as const;

/** Manual size in pt -> font size in whole dots. */
export function manualFontDots(pt: number, dpi: number): number {
  return Math.max(1, Math.round(ptToDots(pt, dpi)));
}

/** The steps of Size's − and + (v0.28.0, plan section 4, Size): the list of v0.27.0 and 56 - 72. */
export const SIZE_STEPS_PT: readonly number[] = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72];
/** The smallest size. */
export const MIN_PT = 6;
/** No font is that small in its capitals; it keeps a broken measurement from looping. */
const MAX_PT = 400;

/**
 * The largest size (v0.28.0, plan section 6, step 2): the largest whole pt at which the font's
 * capital letters (`capAscent100`, the ascent of "H" at MEASURE_PX) fit the printable height.
 * Never below MIN_PT.
 */
export function largestPt(capAscent100: number, heightDots: Dots, dpi: number): number {
  if (!(capAscent100 > 0)) return SIZE_STEPS_PT[SIZE_STEPS_PT.length - 1];
  let pt = MIN_PT;
  while (pt < MAX_PT && (capAscent100 * manualFontDots(pt + 1, dpi)) / MEASURE_PX <= heightDots) pt++;
  return pt;
}

/** The steps up to the largest size, and the largest as the last step when it is none of them. */
export function sizeSteps(largest: number): number[] {
  return SIZE_STEPS_PT.filter((pt) => pt < largest).concat(largest);
}

/**
 * The size − (dir -1) or + (dir 1) goes to from `nowPt`, the size in pt used now (with Auto or
 * Fit two lines the size that mode gives, not a whole pt); null at the end of the steps.
 */
export function stepSize(nowPt: number, dir: -1 | 1, largest: number): number | null {
  const steps = sizeSteps(largest);
  // A hair of tolerance: Auto's size in pt comes from whole dots.
  const eps = 1e-6;
  if (dir < 0) {
    const below = steps.filter((pt) => pt < nowPt - eps);
    return below.length ? below[below.length - 1] : null;
  }
  return steps.find((pt) => pt > nowPt + eps) ?? null;
}

/**
 * The size in pt a label uses now, for − and +: the pt size set (the label's own or the list's)
 * while the label is drawn at it, else the size its font dots give (Auto, Fit two lines, a
 * two-line label too large for its size). A pt size is drawn at whole dots, so 11 pt is 28
 * dots = 11.2 pt; − from 11.2 would give 11 again (bug hunt after v0.34.0).
 */
export function sizeNowPt(fontDots: number, dpi: number, setPt?: number): number {
  const fromDots = (fontDots * 72) / dpi;
  return setPt !== undefined && Math.abs(fromDots - setPt) < 0.5 ? setPt : fromDots;
}

/**
 * Baseline of a size whose measured block does not fit between the vertical margins (v0.28.0):
 * its capital letters stand centred in the printable height.
 */
export function capsCentredBaseline(capAscent100: number, fontDots: number, heightDots: Dots): Dots {
  return Math.round((heightDots + (capAscent100 * fontDots) / MEASURE_PX) / 2);
}

export interface HLayout {
  /** Label length in dots. */
  length: Dots;
  /** x of the text origin (fillText x), whole dots. */
  originX: Dots;
}

/** Spaces at the ends of a label (code review v0.8.1, bug 10). */
export interface EdgeSpaces {
  /** Advance width of the whole text in dots. */
  advance: number;
  /** The text starts / ends with white space. */
  lead: boolean;
  trail: boolean;
}

/** Length options: a longer minimum (Length setting) and another side margin (frame). */
export interface LengthOptions {
  /** The label is at least this long (Fixed, Same as longest); never below MIN_LENGTH_MM. */
  minLength?: Dots;
  sideMargin?: Dots;
  /** Where the text stands in a label longer than it (v0.24.0); default centre. */
  align?: 'left' | 'center' | 'right';
}

/**
 * Length: L = max(minimum length, content width + 2 × side margin); text centred when the
 * minimum applies (plan section 2: centred whenever the label is longer than its text). The content is the ink (`inkLeft`/`inkRight` = actualBoundingBoxLeft/Right
 * in dots), widened to the text origin when it starts with spaces and to its advance width
 * when it ends with spaces, so spaces at either end count and the caret stays on the label.
 * Without such spaces this is the ink width, as before.
 */
export function layoutLength(inkLeft: number, inkRight: number, dpi: number, spaces?: EdgeSpaces, opts: LengthOptions = {}): HLayout {
  const side = opts.sideMargin ?? mmToDots(SIDE_MARGIN_MM, dpi);
  const minLen = Math.max(mmToDots(MIN_LENGTH_MM, dpi), opts.minLength ?? 0);
  let left = -inkLeft; // content box in text-origin coordinates
  let right = inkRight;
  if (spaces?.lead) left = Math.min(left, 0);
  if (spaces?.trail) right = Math.max(right, spaces.advance);
  const content = Math.ceil(right - left);
  const length = Math.max(minLen, content + 2 * side);
  // Left: the text starts at the side margin; right: it ends there; centre: the same white on
  // both sides (as until v0.24.0). With no extra length all three are the same.
  const free = length - content;
  const start = opts.align === 'left' ? Math.min(side, free) : opts.align === 'right' ? Math.max(0, free - side) : Math.floor(free / 2);
  return { length, originX: Math.round(start - left) };
}

