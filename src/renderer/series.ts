// SPDX-License-Identifier: GPL-3.0-or-later
// Number series (v0.20.0, plan section 4), kept pure so it is tested:
// "Text before", From, To, "Text after" make the labels "Port 01" … "Port 24". From and To are
// whole numbers (0 to 9999) or single letters; leading zeros set the width; To below From
// counts down. No step size and no patterns.

import { labelsWord } from './wording.ts';

/** At most this many labels in one series. */
export const MAX_SERIES = 500;
/** The largest number of a series. */
export const MAX_NUMBER = 9999;

export interface SeriesFields {
  before: string;
  from: string;
  to: string;
  after: string;
}

/**
 * The labels of a series, or why there are none. `reason` is '' while From or To is still
 * empty (nothing to say yet), otherwise the sentence for the preview line.
 */
export type SeriesResult = { ok: true; texts: string[] } | { ok: false; reason: string };

export const REASON_KIND = 'From and To must both be numbers or both be letters';
export const REASON_CASE = 'Both letters must be capitals, or both small letters';
export const REASON_RANGE = `Numbers go from 0 to ${MAX_NUMBER}`;
export const REASON_COUNT = `At most ${MAX_SERIES} labels`;

type End = { kind: 'number'; value: number; digits: string } | { kind: 'letter'; code: number; upper: boolean } | null;

function parseEnd(raw: string): End {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return { kind: 'number', value: Number(s), digits: s };
  if (/^[A-Za-z]$/.test(s)) return { kind: 'letter', code: s.charCodeAt(0), upper: s >= 'A' && s <= 'Z' };
  return null;
}

/** Every value from `a` to `b`, counting down when `b` is smaller. */
function range(a: number, b: number): number[] {
  const step = b >= a ? 1 : -1;
  const out: number[] = [];
  for (let v = a; ; v += step) {
    out.push(v);
    if (v === b) return out;
  }
}

export function seriesTexts(f: SeriesFields): SeriesResult {
  if (f.from.trim() === '' || f.to.trim() === '') return { ok: false, reason: '' };
  const a = parseEnd(f.from);
  const b = parseEnd(f.to);
  if (!a || !b || a.kind !== b.kind) return { ok: false, reason: REASON_KIND };
  let parts: string[];
  if (a.kind === 'number' && b.kind === 'number') {
    if (a.value > MAX_NUMBER || b.value > MAX_NUMBER) return { ok: false, reason: REASON_RANGE };
    if (Math.abs(b.value - a.value) + 1 > MAX_SERIES) return { ok: false, reason: REASON_COUNT };
    // A leading zero sets the width: "01" to "24" gives "01" … "24". A leading zero in To does
    // the same, so "24" to "01" counts down "24" … "01".
    const width = Math.max(...[a.digits, b.digits].map((d) => (d.length > 1 && d.startsWith('0') ? d.length : 0)));
    parts = range(a.value, b.value).map((v) => String(v).padStart(width, '0'));
  } else if (a.kind === 'letter' && b.kind === 'letter') {
    if (a.upper !== b.upper) return { ok: false, reason: REASON_CASE };
    parts = range(a.code, b.code).map((c) => String.fromCharCode(c));
  } else {
    return { ok: false, reason: REASON_KIND };
  }
  return { ok: true, texts: parts.map((p) => `${f.before}${p}${f.after}`) };
}

/** The preview line: the first two and the last label, "Port 01, Port 02, … Port 24". */
export function seriesPreview(texts: readonly string[]): string {
  if (texts.length <= 3) return texts.join(', ');
  return `${texts[0]}, ${texts[1]}, … ${texts[texts.length - 1]}`;
}

/** The Add button: "Add 24 labels", "Add 1 label"; "Add labels" while there is no series. */
export function addSeriesButton(r: SeriesResult): string {
  return r.ok ? `Add ${labelsWord(r.texts.length)}` : 'Add labels';
}

/** The result in the message panel: "Added 24 labels". */
export function seriesResultText(n: number): string {
  return `Added ${labelsWord(n)}`;
}
