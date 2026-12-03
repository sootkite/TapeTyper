// SPDX-License-Identifier: GPL-3.0-or-later
// Rasteriser (plan section 6, step 4): draw on a 4× software canvas, average each 4×4 block,
// threshold to ink. The result is the printed bitmap and also what the preview shows.
//
// The 4×4 mean is computed by the canvas itself: two bilinear drawImage halvings at exactly
// 0.5 scale sample the midpoint of each 2×2 block, i.e. its exact mean (rounded to 8 bits per
// step). All 16 samples count, as the plan requires, and only 1/16 of the pixels are read
// back. Measured on this machine (v0.2.0): ~3× faster than reading the 4× canvas and averaging
// in JS, with 5–6 dots per 170–220 mm label differing (threshold ties from the rounding).

import { PLAIN_STYLE, type Align, type Bitmap, type CutMarks, type Dots, type FontSetting, type SizeSetting, type StyleSpan, type TextStyle } from '../../shared/types.ts';
import { effective, fromChars, sliceSpans, toChars } from '../spans.ts';
import { SMALL_CAPS_SCALE, bars, smallCapsRuns, upperEach } from './style.ts';
import { LINE_BREAK, PIECEWISE_FROM, graphemeBoundaries, piecewisePrefixWidths, prefixWidths } from './caret.ts';
import { addCutMarks, addRects } from './strip.ts';
import {
  INK_THRESHOLD,
  MEASURE_PX,
  MEASURE_STRING,
  SUPERSAMPLE,
  autoFit,
  capsCentredBaseline,
  largestPt,
  CANVAS_MAX_PX,
  frameRects,
  frameRadiusDots,
  FRAME_INSET_MM,
  sideMarginDots,
  verticalMarginDots,
  grownCanvasWidth,
  tickDots,
  maxLabelDots,
  layoutLength,
  manualFontDots,
  placeFont,
  twoLineFit,
  VERTICAL_MARGIN_MM,
  mmToDots,
  type Fit,
  type FitMetrics,
} from './geometry.ts';

export type FontSpec = FontSetting;

export interface RenderParams {
  font: FontSpec;
  size: SizeSetting;
  heightDots: Dots;
  dpi: number;
  /** Ink threshold; INK_THRESHOLD unless a test sheet varies it. */
  threshold?: number;
  /** Cut ticks at both edges (default true); the font test sheet turns them off. */
  ticks?: boolean;
  /** List style (plan section 11); plain when missing. */
  style?: TextStyle;
  /** Weight used for bold (boldWeight rule); without it bold has no effect. */
  boldWeight?: number;
  /**
   * The label is at least this long (Length setting "Fixed" or "Same as longest", v0.16.0);
   * longer text keeps its own length. Text is centred in the extra length.
   */
  minLengthDots?: Dots;
  /**
   * A frame around the label (v0.16.0): its line width in dots, 0 or missing for none. Wider
   * margins, so Auto makes the text smaller.
   */
  frame?: Dots;
  /** Side margin in mm, the same on both sides (v0.16.3); default SIDE_MARGIN_MM. */
  marginMm?: number;
  /** The list's alignment (v0.24.0); a label's own alignment is passed to renderLabel. */
  align?: Align;
  /** Cut mark style (v0.25.0); ticks when missing. `ticks: false` turns all marks off. */
  cutMarks?: CutMarks;
  /** Rounded frame corners (v0.26.0), drawn on the 4× canvas so the curve is averaged. */
  frameRound?: boolean;
  /** Letter spacing in em of the font size (v0.30.0); 0 when missing. */
  letterSpacing?: number;
}

/** Cache key for everything except the text. */
export function paramsKey(p: RenderParams): string {
  return `${lengthBaseKey(p)}|${p.minLengthDots ?? ''}|${p.align ?? ''}|${p.cutMarks ?? ''}`;
}

/** paramsKey without the minimum length: what a label's own (natural) length depends on. */
export function lengthBaseKey(p: RenderParams): string {
  const size = p.size.mode === 'manual' ? `${p.size.pt}pt` : p.size.mode;
  const st = p.style ?? PLAIN_STYLE;
  // The bold weight counts even when the list is not bold: ranges can be (v0.13.0).
  const style = `${p.boldWeight ?? ''}|${st.bold}|${st.italic}|${st.caps}|${st.underline}|${st.strike}`;
  return `${p.font.family}|${p.font.weight}|${size}|${p.heightDots}|${p.dpi}|${p.threshold ?? INK_THRESHOLD}|${p.ticks ?? true}|${style}|${p.frame ?? 0}${p.frameRound ? 'r' : ''}|${p.marginMm ?? ''}|${p.letterSpacing ?? 0}`;
}

/**
 * Pure: RGBA supersampled pixels -> 1-bit bitmap (with factor 1: thresholds per-dot means). Coverage per dot = 1 − mean of R, G, B
 * over its factor×factor block / 255; ink if coverage ≥ threshold. Alpha is ignored.
 */
export function downsample(
  rgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  width: Dots,
  height: Dots,
  factor: number,
  threshold: number,
): Bitmap {
  const px = new Uint8Array(width * height);
  const samples = factor * factor * 3;
  // Ink if sum ≤ (1 − threshold) × 255 × samples.
  const limit = (1 - threshold) * 255 * samples;
  if (factor === 1 && srcWidth === width) {
    // Fast path for pre-averaged pixels (the per-keystroke case).
    for (let i = 0, o = 0, n = width * height; i < n; i++, o += 4) {
      if (rgba[o] + rgba[o + 1] + rgba[o + 2] <= limit) px[i] = 1;
    }
    return { width, height, px };
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let sy = 0; sy < factor; sy++) {
        let o = ((y * factor + sy) * srcWidth + x * factor) * 4;
        for (let sx = 0; sx < factor; sx++, o += 4) sum += rgba[o] + rgba[o + 1] + rgba[o + 2];
      }
      if (sum <= limit) px[y * width + x] = 1;
    }
  }
  return { width, height, px };
}

export function cssFont(font: FontSpec, sizePx: number): string {
  return `${font.weight} ${sizePx}px "${font.family}"`;
}

interface Canvases {
  /** 4× supersampled drawing surface. */
  ctx: CanvasRenderingContext2D;
  /** 2× and 1× stages of the halving. */
  half: CanvasRenderingContext2D;
  quarter: CanvasRenderingContext2D;
}
let canvases: Canvases | null = null;

function make2d(): CanvasRenderingContext2D {
  // Software canvas (cheap readback) with default alpha (no ClearType subpixel AA).
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('2D canvas unavailable');
  return c;
}

function surfaces(): Canvases {
  canvases ??= { ctx: make2d(), half: make2d(), quarter: make2d() };
  return canvases;
}

function context(): CanvasRenderingContext2D {
  return surfaces().ctx;
}

/**
 * Make the canvas w×h or a little larger. The width is always the standard one for w (4096,
 * doubled as needed, never beyond Chromium's limit), also when a smaller one would do: a
 * canvas that had grown for a long label drew later labels a few dots differently, so the
 * same text must always be drawn on a canvas of the same size. Resizing costs ~10 ms; it
 * happens only when the width class changes. All drawing and reading uses the top-left w×h.
 */
function ensureSize(c: CanvasRenderingContext2D, w: number, h: number): void {
  const cv = c.canvas;
  const width = grownCanvasWidth(0, w);
  if (width === null) throw new Error(`Label canvas of ${w} px is beyond the canvas limit`);
  if (cv.width !== width || cv.height < h) {
    cv.width = width; // resets context state
    cv.height = Math.max(cv.height, h);
  }
}

/**
 * Draw the w×h region of `src` at exactly half size with bilinear filtering: each pixel is
 * the mean of a 2×2 block (the sample points fall exactly between the four pixels, so nothing
 * outside the region contributes). `src` is opaque, so source-over equals a copy.
 */
function halve(dst: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number): void {
  ensureSize(dst, w / 2, h / 2);
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalCompositeOperation = 'source-over';
  dst.imageSmoothingEnabled = true;
  dst.imageSmoothingQuality = 'low'; // plain bilinear, no mipmaps
  dst.drawImage(src, 0, 0, w, h, 0, 0, w / 2, h / 2);
}

const metricsCache = new Map<string, FitMetrics>();

/** Ascent and descent of MEASURE_STRING at MEASURE_PX, measured once per font and weight. */
export function fontMetrics(font: FontSpec): FitMetrics {
  const key = `${font.family}|${font.weight}`;
  let m = metricsCache.get(key);
  if (!m) {
    const c = context();
    c.font = cssFont(font, MEASURE_PX);
    const tm = c.measureText(MEASURE_STRING);
    m = { ascent: tm.actualBoundingBoxAscent, descent: tm.actualBoundingBoxDescent };
    metricsCache.set(key, m);
  }
  return m;
}

const capCache = new Map<string, number>();

/** Ascent of "H" at MEASURE_PX, measured once per font and weight. */
export function capAscent100(font: FontSpec): number {
  const key = `${font.family}|${font.weight}`;
  let a = capCache.get(key);
  if (a === undefined) {
    const c = context();
    c.font = cssFont(font, MEASURE_PX);
    a = c.measureText('H').actualBoundingBoxAscent;
    capCache.set(key, a);
  }
  return a;
}

/**
 * Font size and baseline of a one-line label (auto-fit, "Fit two lines" or a manual size).
 * "Fit two lines" (v0.23.0): the size Auto gives two lines, the one line centred in it.
 */
export function fitFor(p: RenderParams): Fit {
  const m = fontMetrics(p.font);
  const margin = verticalMarginDots(p.dpi, p.frame ?? 0);
  if (p.size.mode === 'auto') return autoFit(m, p.heightDots, p.dpi, margin);
  if (p.size.mode === 'two-lines') return placeFont(m, twoLineFit(m, p.heightDots, p.dpi, margin).fontDots, p.heightDots, p.dpi, margin);
  // A manual size (v0.28.0): at most the largest size, its capital letters centred in H when
  // its accents and descenders do not fit.
  const dots = manualFontDots(manualPt(p), p.dpi);
  const fit = placeFont(m, dots, p.heightDots, p.dpi, margin);
  if (((m.ascent + m.descent) * dots) / MEASURE_PX <= p.heightDots - 2 * margin) return fit;
  return { fontDots: dots, baseline: capsCentredBaseline(capAscent100(p.font), dots, p.heightDots) };
}

/** The params for a label with its own size (v0.31.0): that pt size instead of the list's. */
export function withOwnSize(p: RenderParams, size?: number): RenderParams {
  return size ? { ...p, size: { mode: 'manual', pt: size } } : p;
}

/** The largest size for these params (v0.28.0): the capitals fill the printable height. */
export function largestPtFor(p: Pick<RenderParams, 'font' | 'heightDots' | 'dpi'>): number {
  return largestPt(capAscent100(p.font), p.heightDots, p.dpi);
}

/** The manual size used, at most the largest (a saved size above it is lowered, plan). */
function manualPt(p: RenderParams): number {
  return p.size.mode === 'manual' ? Math.min(p.size.pt, largestPtFor(p)) : 0;
}

/** Horizontal layout of a laid-out text at `s` px per dot, with the params' length options. */
function hLayout(text: string, laid: Styled, p: RenderParams, s: number, minLength: Dots | undefined, align?: Align) {
  return layoutLength(-laid.left / s, laid.right / s, p.dpi,
    { advance: laid.advance / s, lead: /^\s/.test(text), trail: /\s$/.test(text) },
    { sideMargin: sideMarginDots(p.dpi, p.marginMm, p.frame ?? 0), minLength, align });
}

/** One line of a label: its text, where it starts in the label's text, and its ranges. */
interface LinePart {
  text: string;
  start: number;
  spans: StyleSpan[] | undefined;
}

/** The label's text as one line, or two at the line break (v0.21.0), each with its ranges. */
function splitLines(text: string, spans?: readonly StyleSpan[]): LinePart[] {
  const nl = text.indexOf(LINE_BREAK);
  if (nl < 0) return [{ text, start: 0, spans: spans ? [...spans] : undefined }];
  return [
    { text: text.slice(0, nl), start: 0, spans: sliceSpans(text, spans, 0, nl) },
    { text: text.slice(nl + 1), start: nl + 1, spans: sliceSpans(text, spans, nl + 1, text.length) },
  ];
}

/**
 * Size and baselines for a label of `n` lines. One line: fitFor (the list's size). Two lines
 * (v0.21.0): one size for both, the largest that fits two lines with Auto; a manual size, or
 * the largest that fits when it is too big.
 */
export function fitLines(p: RenderParams, n: number): { fontDots: number; baselines: Dots[] } {
  if (n < 2) {
    const f = fitFor(p);
    return { fontDots: f.fontDots, baselines: [f.baseline] };
  }
  const margin = verticalMarginDots(p.dpi, p.frame ?? 0);
  const manual = p.size.mode === 'manual' ? manualFontDots(manualPt(p), p.dpi) : undefined;
  return twoLineFit(fontMetrics(p.font), p.heightDots, p.dpi, margin, manual);
}

interface LaidLine extends LinePart {
  laid: Styled;
  baseline: Dots;
  originX: Dots;
}

interface LabelLayout {
  lines: LaidLine[];
  length: Dots;
  fontDots: number;
  /** The alignment moves a line with ink (v0.37.0): the label is longer than that line. */
  alignable: boolean;
}

/**
 * Lay out a label of one or two lines at `s` px per dot. Two lines: the length comes
 * from the longer line and both are centred on it. `natural`: without the Length setting's
 * minimum (for "Same as longest").
 */
function layoutLabel(c: CanvasRenderingContext2D, text: string, p: RenderParams, s: number, spans?: readonly StyleSpan[], natural = false, align?: Align): LabelLayout {
  const al = align ?? p.align;
  const parts = splitLines(text, spans);
  const fl = fitLines(p, parts.length);
  const laid = parts.map((ln, i) => layoutStyled(c, ln.text, p, { fontDots: fl.fontDots, baseline: fl.baselines[i] }, s, ln.spans));
  const min = natural ? undefined : p.minLengthDots;
  const own = parts.map((ln, i) => hLayout(ln.text, laid[i], p, s, min, al));
  const length = Math.max(...own.map((h) => h.length));
  const lines = parts.map((ln, i) => ({
    ...ln,
    laid: laid[i],
    baseline: fl.baselines[i],
    // A line shorter than the label is placed by the alignment (centred until v0.24.0).
    originX: own[i].length === length ? own[i].originX : hLayout(ln.text, laid[i], p, s, length, al).originX,
  }));
  // Left and right place a line differently only when the label has room beside it.
  const alignable = parts.some((ln, i) => /\S/.test(ln.text)
    && hLayout(ln.text, laid[i], p, s, length, 'left').originX !== hLayout(ln.text, laid[i], p, s, length, 'right').originX);
  return { lines, length, fontDots: fl.fontDots, alignable };
}

/**
 * The label's own length in dots, without the Length setting's minimum (for "Same as
 * longest", v0.16.0): measured with the same fonts as renderLabel, but nothing is drawn.
 */
export function naturalLength(text: string, p: RenderParams, spans?: readonly StyleSpan[]): Dots {
  return layoutLabel(context(), text, p, SUPERSAMPLE, spans, true).length;
}

export interface RenderedLabel {
  text: string;
  bitmap: Bitmap;
  /** String offsets where the caret may stand (grapheme boundaries). */
  boundaries: number[];
  /** Caret x for each boundary, in whole dots from the label's left edge. */
  caretX: Dots[];
  /** The line (0 or 1) of each boundary (v0.21.0); all 0 for a one-line label. */
  caretLine: number[];
  /** Top and bottom of the caret on each line, in dots from the label's top. */
  lineBox: { top: Dots; bottom: Dots }[];
  /**
   * Longer than MAX_LABEL_MM: never printed or exported. The bitmap then shows the whole label
   * (drawn at 1×, display only) so nothing is hidden; the list draws the part past
   * MAX_LABEL_MM grey.
   */
  tooLong: boolean;
  /**
   * Align changes this label (v0.37.0): it is longer than a line with ink (Length, the 10 mm
   * minimum, the shorter of two lines). Else the Align buttons are disabled for it.
   */
  alignable: boolean;
}

/**
 * Render a label. If the canvas reads back transparent (it is filled opaque white, so that
 * means the canvas failed), the canvases are rebuilt and the label drawn once more, instead
 * of every later label coming out black (code review v0.8.1, bug 1).
 */
export function renderLabel(text: string, p: RenderParams, spans?: readonly StyleSpan[], align?: Align): RenderedLabel {
  const r = renderOnce(text, p, spans, align);
  if (r) return r;
  canvases = null;
  const again = renderOnce(text, p, spans, align);
  if (again) return again;
  throw new Error('The label canvas does not work');
}

/** Superscript and subscript: this share of the size (plan section 11). */
const POSITION_SCALE = 0.6;

/** The text as runs of one font each, laid out at `s` px per dot (plan section 11). */
interface Styled {
  runs: { text: string; font: string; x: number; dy: number; spacing: number }[];
  /** Underline and strikethrough per stretch of text: px from the text origin. */
  bars: { x: number; w: number; underline: boolean; strike: boolean }[];
  /** Ink bounds and advance in px from the text origin (left is negative when ink starts left of it). */
  left: number;
  right: number;
  advance: number;
}

/**
 * Symbols print cleanly (v0.34.0, plan section 2, Symbols): characters the label's font lacks come from
 * Windows' black-and-white symbol font before Windows' own choice, which for ⚡ and every emoji
 * is the colour emoji font (its colours become outlines or blobs in printer dots).
 * After it, the black-and-white symbol fonts of macOS and Linux (2026-11-29); Windows has
 * Segoe UI Symbol, so the others never come into play there.
 */
export const SYMBOL_FALLBACK = 'Segoe UI Symbol';
const SYMBOL_FALLBACKS = `"${SYMBOL_FALLBACK}", "Apple Symbols", "Noto Sans Symbols 2", "Noto Sans Symbols", "DejaVu Sans"`;

/**
 * The emoji marker U+FE0F ("show as emoji", which Win + . adds) drawn as U+FE0E ("show as
 * text"): one character for one, so the text, caret positions and the saved list stay as typed.
 */
export function asText(text: string): string {
  return text.replace(/️/g, '︎');
}

/**
 * Lay out the text in stretches of one effective style (the list style with the label's
 * ranges on top), each split further into small-caps runs, at `s` px per dot.
 */
function layoutStyled(c: CanvasRenderingContext2D, text: string, p: RenderParams, fit: Fit, s: number, spans?: readonly StyleSpan[]): Styled {
  const list = p.style ?? PLAIN_STYLE;
  const chars = toChars(text, spans);
  const out: Styled = { runs: [], bars: [], left: Infinity, right: -Infinity, advance: 0 };
  if (!text) return { ...out, left: 0, right: 0 };
  // Letter spacing (v0.30.0): the canvas adds it after every character, in measuring and in
  // drawing, so caret positions and the length follow. The same gap for every style.
  const spacing = (p.letterSpacing ?? 0) * fit.fontDots * s;
  c.letterSpacing = `${spacing}px`;
  let x = 0;
  let i = 0;
  while (i < text.length) {
    let j = i + 1;
    const k = JSON.stringify(chars[i]);
    while (j < text.length && JSON.stringify(chars[j]) === k) j++;
    const st = effective(list, chars[i]);
    // Symbols from Win + . are drawn as text, not as colour emoji (v0.34.0).
    const seg = asText(text.slice(i, j));
    const weight = st.bold && p.boldWeight ? p.boldWeight : p.font.weight;
    const pos = st.position === 'normal' ? 1 : POSITION_SCALE;
    const fontAt = (scale: number) => `${st.italic ? 'italic ' : ''}${weight} ${fit.fontDots * s * scale * pos}px "${p.font.family}", ${SYMBOL_FALLBACKS}`;
    const cap = capAscent100(p.font) * fit.fontDots / MEASURE_PX;
    const descent = fontMetrics(p.font).descent * fit.fontDots / MEASURE_PX;
    // Superscript: its top aligns with the capital height; subscript: baseline lowered.
    const dy = st.position === 'super' ? -(1 - POSITION_SCALE) * cap * s : st.position === 'sub' ? 0.45 * descent * s : 0;
    const parts = st.caps === 'small' ? smallCapsRuns(seg) : [{ text: st.caps === 'all' ? upperEach(seg) : seg, small: false }];
    const x0 = x;
    for (const r of parts) {
      const font = fontAt(r.small ? SMALL_CAPS_SCALE : 1);
      c.font = font;
      const m = c.measureText(r.text);
      out.left = Math.min(out.left, x - m.actualBoundingBoxLeft);
      out.right = Math.max(out.right, x + m.actualBoundingBoxRight);
      out.runs.push({ text: r.text, font, x, dy, spacing });
      x += m.width;
    }
    if (st.underline || st.strike) out.bars.push({ x: x0, w: x - x0, underline: st.underline, strike: st.strike });
    i = j;
  }
  out.advance = x;
  // A bar ends at the last letter, not after the space that follows it.
  const last = out.bars[out.bars.length - 1];
  if (last && spacing > 0 && Math.abs(last.x + last.w - x) < 1e-6) last.w = Math.max(0, last.w - spacing);
  c.letterSpacing = '0px';
  return out;
}

const xCache = new Map<string, number>();

/** x-height ("x" ascent) at MEASURE_PX, for the strikethrough bar. */
function xHeight100(font: FontSpec): number {
  const key = `${font.family}|${font.weight}`;
  let a = xCache.get(key);
  if (a === undefined) {
    const c = context();
    c.font = cssFont(font, MEASURE_PX);
    a = c.measureText('x').actualBoundingBoxAscent;
    xCache.set(key, a);
  }
  return a;
}

/** Fill white, draw each line's runs and its underline/strikethrough bars at `s` px per dot. */
function paint(c: CanvasRenderingContext2D, lay: LabelLayout, p: RenderParams, s: number, length: Dots): void {
  paintText(c, lay, p, s, length);
  if (p.frame && p.frameRound) paintRoundFrame(c, p, s, length);
}

/**
 * A frame with rounded corners (v0.26.0): the band between two rounded rectangles, drawn on the
 * canvas so the curve is averaged like the text. Square frames are set as exact dots after
 * averaging (frameRects).
 */
function paintRoundFrame(c: CanvasRenderingContext2D, p: RenderParams, s: number, length: Dots): void {
  const t = p.frame ?? 0;
  const inset = mmToDots(FRAME_INSET_MM, p.dpi);
  const w = length - 2 * inset;
  const H = p.heightDots;
  if (w <= 2 * t) return;
  const r = frameRadiusDots(H, p.dpi);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#000';
  c.beginPath();
  c.roundRect(inset * s, 0, w * s, H * s, r * s);
  c.roundRect((inset + t) * s, t * s, (w - 2 * t) * s, (H - 2 * t) * s, Math.max(0, r - t) * s);
  c.fill('evenodd');
}

function paintText(c: CanvasRenderingContext2D, lay: LabelLayout, p: RenderParams, s: number, length: Dots): void {
  const h = p.heightDots * s;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, length * s, h);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = '#000';
  const margin = verticalMarginDots(p.dpi, p.frame ?? 0);
  const ascent = (fontMetrics(p.font).ascent * lay.fontDots) / MEASURE_PX;
  const descent = (fontMetrics(p.font).descent * lay.fontDots) / MEASURE_PX;
  const xh = (xHeight100(p.font) * lay.fontDots) / MEASURE_PX;
  lay.lines.forEach((ln, i) => {
    for (const r of ln.laid.runs) {
      c.font = r.font;
      c.letterSpacing = `${r.spacing}px`;
      c.fillText(r.text, ln.originX * s + r.x, ln.baseline * s + r.dy);
    }
    c.letterSpacing = '0px';
    if (!ln.laid.bars.length) return;
    // Underline and strikethrough per line; the first line's underline stays above the second line.
    const next = lay.lines[i + 1];
    const limit = next ? Math.floor(next.baseline - ascent) - 1 : p.heightDots - 1 - margin;
    const b = bars(lay.fontDots, ln.baseline, descent, xh, limit);
    for (const bar of ln.laid.bars) {
      const x0 = ln.originX * s + bar.x;
      if (bar.underline) c.fillRect(x0, b.underlineY * s, bar.w, b.thickness * s);
      if (bar.strike) c.fillRect(x0, b.strikeY * s, bar.w, b.thickness * s);
    }
  });
}

/**
 * Caret positions from the same fonts on the same canvas, so they match the bitmap: per line,
 * the advance of each prefix of that line from the line's origin.
 */
function carets(c: CanvasRenderingContext2D, lay: LabelLayout, p: RenderParams, s: number) {
  const boundaries: number[] = [];
  const caretX: Dots[] = [];
  const caretLine: number[] = [];
  lay.lines.forEach((ln, i) => {
    const fit = { fontDots: lay.fontDots, baseline: ln.baseline };
    const local = graphemeBoundaries(ln.text);
    // A long line piece by piece, so the work grows with its length (robustness review); the
    // line's ranges are spread over its characters once, and each piece takes its part.
    const lineChars = ln.text.length >= PIECEWISE_FROM ? toChars(ln.text, ln.spans) : [];
    const widths = ln.text.length >= PIECEWISE_FROM
      ? piecewisePrefixWidths(ln.text, local, (a, b) => layoutStyled(c, ln.text.slice(a, b), p, fit, s, fromChars(lineChars.slice(a, b))).advance / s)
      : prefixWidths(ln.text, local, (prefix) => layoutStyled(c, prefix, p, fit, s, ln.spans).advance / s);
    local.forEach((b, k) => {
      boundaries.push(ln.start + b);
      caretX.push(Math.round(ln.originX + widths[k]));
      caretLine.push(i);
    });
  });
  // Where the caret is drawn: one line between the vertical margins (as before v0.21.0); two
  // lines each over its measured block, meeting halfway between the lines.
  const H = p.heightDots;
  let lineBox: { top: Dots; bottom: Dots }[];
  if (lay.lines.length < 2 && p.size.mode !== 'two-lines') {
    const margin = mmToDots(VERTICAL_MARGIN_MM, p.dpi);
    lineBox = [{ top: margin, bottom: H - margin }];
  } else if (lay.lines.length < 2) {
    // "Fit two lines" (v0.23.0): the letters are a two-line size, so the caret covers their
    // measured block, as on each line of a two-line label (review after v0.27.0).
    const m = fontMetrics(p.font);
    const b0 = lay.lines[0].baseline;
    lineBox = [{ top: Math.round(b0 - (m.ascent * lay.fontDots) / MEASURE_PX), bottom: Math.round(b0 + (m.descent * lay.fontDots) / MEASURE_PX) }];
  } else {
    const m = fontMetrics(p.font);
    const a = (m.ascent * lay.fontDots) / MEASURE_PX;
    const d = (m.descent * lay.fontDots) / MEASURE_PX;
    const [b0, b1] = lay.lines.map((ln) => ln.baseline);
    const mid = Math.round((b0 + d + b1 - a) / 2);
    lineBox = [{ top: Math.round(b0 - a), bottom: mid }, { top: mid, bottom: Math.round(b1 + d) }];
  }
  return { boundaries, caretX, caretLine, lineBox };
}

/**
 * Draw at 4× and average; a label over MAX_LABEL_MM (display only; it cannot be printed) at
 * 1× instead, so the canvas limit allows about 4.6 m at 180 dpi instead of 1.15 m and the
 * whole text stays visible. Beyond that (thousands of characters) the canvas ends the drawing.
 */
function renderOnce(text: string, p: RenderParams, spans?: readonly StyleSpan[], align?: Align): RenderedLabel | null {
  const c = context();
  let s = SUPERSAMPLE;
  let lay = layoutLabel(c, text, p, s, spans, false, align);
  const tooLong = lay.length > maxLabelDots(p.dpi);
  if (tooLong) {
    s = 1;
    lay = layoutLabel(c, text, p, s, spans, false, align);
  }
  const length = tooLong ? Math.min(lay.length, CANVAS_MAX_PX) : lay.length;
  const H = p.heightDots;
  const w = length * s;
  const h = H * s;
  ensureSize(c, w, h);
  paint(c, lay, p, s, length);
  let img: ImageData;
  if (tooLong) {
    img = c.getImageData(0, 0, length, H);
  } else {
    // SUPERSAMPLE is 4: two halvings give the 4×4 block means at 1×.
    const { half, quarter } = surfaces();
    halve(half, c.canvas, w, h);
    halve(quarter, half.canvas, w / 2, h / 2);
    img = quarter.getImageData(0, 0, length, H);
  }
  if (img.data[3] !== 255 || img.data[img.data.length - 1] !== 255) return null; // canvas failed
  const bitmap = downsample(img.data, length, length, H, 1, p.threshold ?? INK_THRESHOLD);
  if (p.ticks ?? true) addCutMarks(bitmap, p.cutMarks ?? 'ticks', tickDots(H, p.dpi));
  if (p.frame && !p.frameRound) addRects(bitmap, frameRects(length, H, p.dpi, p.frame));
  return { text, bitmap, ...carets(c, lay, p, s), tooLong, alignable: lay.alignable };
}
