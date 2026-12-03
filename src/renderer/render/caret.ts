// SPDX-License-Identifier: GPL-3.0-or-later
// Pure caret geometry (plan section 7): grapheme boundaries, prefix widths, hit-testing,
// word ranges. No DOM access; measuring is injected so it can be unit-tested.

const graphemeSeg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const wordSeg = new Intl.Segmenter(undefined, { granularity: 'word' });

/** String offsets where the caret may stand: 0, the end of each grapheme cluster. */
export function graphemeBoundaries(text: string): number[] {
  const b = [0];
  for (const s of graphemeSeg.segment(text)) b.push(s.index + s.segment.length);
  return b;
}

/** Advance width of text.slice(0, b) for every boundary b. */
export function prefixWidths(
  text: string,
  boundaries: readonly number[],
  measure: (s: string) => number,
): number[] {
  return boundaries.map((b) => (b === 0 ? 0 : measure(text.slice(0, b))));
}

/** From this many characters a line's caret positions are measured piece by piece. */
export const PIECEWISE_FROM = 200;
/** A piece ends after a space, or after this many characters (a long word). */
const PIECE_GRAPHEMES = 32;

/**
 * Prefix widths of a long line (robustness review: measuring every prefix grew with the square
 * of the length, 1.1 s for 4000 characters). The line is measured in pieces that end after a
 * space, or after PIECE_GRAPHEMES characters in a long word; inside a piece every prefix is
 * measured, and the widths of the pieces before it are added. `measure(from, to)` is the width
 * of text.slice(from, to) laid out on its own. Kerning across a space is not kept (fonts do not
 * kern spaces), nor across the cut in a long word (under a dot).
 */
export function piecewisePrefixWidths(text: string, boundaries: readonly number[], measure: (from: number, to: number) => number): number[] {
  const out: number[] = [];
  let start = 0;
  let base = 0;
  let count = 0;
  for (const b of boundaries) {
    if (b === start) {
      out.push(base);
      continue;
    }
    const w = base + measure(start, b);
    out.push(w);
    count++;
    if (text[b - 1] === ' ' || count >= PIECE_GRAPHEMES) {
      base = w;
      start = b;
      count = 0;
    }
  }
  return out;
}

// -- two lines (v0.21.0, plan) ---------------------------------------------------

/** The line break of a two-line label; a label holds at most one. */
export const LINE_BREAK = '\n';
export const MAX_LINES = 2;

/** Number of lines of a text: 1, or 2 with a line break. */
export function lineCount(text: string): number {
  let n = 1;
  for (const ch of text) if (ch === LINE_BREAK) n++;
  return n;
}

/**
 * Shift+Enter: the text with a line break over [start, end), or null when that would give more
 * than two lines (with two, Shift+Enter does nothing).
 */
export function withLineBreak(text: string, start: number, end: number): string | null {
  const next = text.slice(0, start) + LINE_BREAK + text.slice(end);
  return lineCount(next) > MAX_LINES ? null : next;
}

/** Index of the caret position on `line` closest to x (ties go to the earlier one). */
export function hitTestLine(caretX: readonly number[], lines: readonly number[], line: number, x: number): number {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < caretX.length; i++) {
    if (lines[i] !== line) continue;
    const d = Math.abs(caretX[i] - x);
    if (d < bestDist) { best = i; bestDist = d; }
  }
  return best < 0 ? hitTest(caretX, x) : best;
}

/**
 * Up/Down (v0.21.0): first between the two lines of the label, then to the previous label's
 * last line or the next label's first line.
 */
export function verticalStep(line: number, lines: number, delta: -1 | 1): { labelDelta: -1 | 0 | 1; line: number | 'first' | 'last' } {
  if (delta < 0 && line > 0) return { labelDelta: 0, line: line - 1 };
  if (delta > 0 && line < lines - 1) return { labelDelta: 0, line: line + 1 };
  return { labelDelta: delta, line: delta < 0 ? 'last' : 'first' };
}

/** The line at a y (dots): the second from halfway between the first's bottom and its top. */
export function lineAtY(extents: readonly { top: number; bottom: number }[], y: number): number {
  if (extents.length < 2) return 0;
  return y < (extents[0].bottom + extents[1].top) / 2 ? 0 : 1;
}

/** Index of the caret position closest to x (ties go to the earlier one). */
export function hitTest(caretX: readonly number[], x: number): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < caretX.length; i++) {
    const d = Math.abs(caretX[i] - x);
    if (d < bestDist) { best = i; bestDist = d; }
  }
  return best;
}

/** Index of the last boundary at or before `offset` (snaps offsets inside a cluster). */
export function boundaryIndex(boundaries: readonly number[], offset: number): number {
  let i = 0;
  while (i + 1 < boundaries.length && boundaries[i + 1] <= offset) i++;
  return i;
}

/** [start, end) of the word segment at `offset` (the one before it at the very end). */
export function wordRange(text: string, offset: number): [number, number] {
  if (!text) return [0, 0];
  const at = Math.min(Math.max(offset, 0), text.length - 1);
  const s = wordSeg.segment(text).containing(at);
  if (!s) return [offset, offset];
  return [s.index, s.index + s.segment.length];
}
