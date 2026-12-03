// SPDX-License-Identifier: GPL-3.0-or-later
// Text styling rules (plan section 11, v0.12.0: the list style). Pure: no DOM.

import type { Dots } from '../../shared/types.ts';

/**
 * Bold: the lightest installed weight of the family that is at least max(700, list weight +
 * 200); if there is none, the heaviest installed weight above the list weight; null if the
 * list weight is already the heaviest (the B button is then disabled). Segoe UI 600 -> 900.
 */
export function boldWeight(listWeight: number, installed: readonly number[]): number | null {
  const above = [...new Set(installed)].filter((w) => w > listWeight).sort((a, b) => a - b);
  if (above.length === 0) return null;
  return above.find((w) => w >= Math.max(700, listWeight + 200)) ?? above[above.length - 1];
}

/** All caps, one character at a time: "ß" becomes "SS" but stays one caret step. */
export function upperEach(text: string): string {
  let out = '';
  for (const ch of text) out += ch.toUpperCase();
  return out;
}

/** Small caps: lower-case letters drawn as capitals at this share of the size. */
export const SMALL_CAPS_SCALE = 0.75;

export interface CapsRun {
  text: string;
  /** Drawn at SMALL_CAPS_SCALE (was lower case). */
  small: boolean;
}

/** Small caps: runs of lower-case letters (upper-cased, drawn small) and everything else. */
export function smallCapsRuns(text: string): CapsRun[] {
  const runs: CapsRun[] = [];
  for (const ch of text) {
    const up = ch.toUpperCase();
    const small = up !== ch;
    const last = runs[runs.length - 1];
    if (last && last.small === small) last.text += up;
    else runs.push({ text: up, small });
  }
  return runs;
}

export interface Bars {
  /** Bar thickness in dots: at least 2, about 7% of the font size. */
  thickness: Dots;
  /** Top of the underline: inside the descent area, never below the label's printable area. */
  underlineY: Dots;
  /** Top of the strikethrough bar: centred on half the x-height above the baseline. */
  strikeY: Dots;
}

/**
 * Underline and strikethrough geometry (whole dots). `baseline`, `descent` and `xHeight` are
 * in dots for the current font size; `bottomLimit` is the last dot row the bar may use.
 */
export function bars(fontDots: number, baseline: Dots, descent: number, xHeight: number, bottomLimit: Dots): Bars {
  const thickness = Math.max(2, Math.round(fontDots * 0.07));
  const underlineY = Math.min(baseline + Math.max(1, Math.round(descent * 0.35)), bottomLimit - thickness + 1);
  const strikeY = Math.round(baseline - xHeight / 2 - thickness / 2);
  return { thickness, underlineY, strikeY };
}
