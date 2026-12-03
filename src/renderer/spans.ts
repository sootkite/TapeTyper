// SPDX-License-Identifier: GPL-3.0-or-later
// Style ranges inside one label (plan section 11, v0.13.0). Pure: no DOM.
//
// A range holds explicit on/off overrides; a field it does not set follows the list style.
// Ranges use UTF-16 indices like the selection and are kept normalised: sorted, no overlaps,
// no empty ranges or empty overrides, neighbours with the same override merged. Internally
// most operations work on a per-character view (labels are short).

import type { StyleOverride, StyleSpan, TextStyle, Align } from '../shared/types.ts';

export type Chars = (StyleOverride | null)[];

/** Effective style of a character: the list style with the range's overrides on top. */
export interface FullStyle extends TextStyle {
  position: 'normal' | 'super' | 'sub';
}

const KEYS = ['bold', 'italic', 'caps', 'position', 'underline', 'strike'] as const;

function clean(o: StyleOverride | null | undefined): StyleOverride | null {
  if (!o) return null;
  const out: StyleOverride = {};
  for (const k of KEYS) if (o[k] !== undefined) (out as Record<string, unknown>)[k] = o[k];
  return Object.keys(out).length ? out : null;
}

function key(o: StyleOverride | null): string {
  return o ? KEYS.map((k) => String(o[k] ?? '')).join('|') : '';
}

export function toChars(text: string, spans: readonly StyleSpan[] | undefined): Chars {
  const chars: Chars = new Array(text.length).fill(null);
  for (const s of spans ?? []) {
    const o = clean(s.style);
    for (let i = Math.max(0, s.start); i < Math.min(text.length, s.end); i++) chars[i] = o;
  }
  return chars;
}

/** Normalised ranges from a per-character view. */
export function fromChars(chars: Chars): StyleSpan[] {
  const out: StyleSpan[] = [];
  let i = 0;
  while (i < chars.length) {
    const o = chars[i];
    let j = i + 1;
    while (j < chars.length && key(chars[j]) === key(o)) j++;
    if (o) out.push({ start: i, end: j, style: { ...o } });
    i = j;
  }
  return out;
}

/** Set the given fields on [start, end). */
export function applyStyle(text: string, spans: readonly StyleSpan[] | undefined, start: number, end: number, patch: StyleOverride): StyleSpan[] {
  const chars = toChars(text, spans);
  for (let i = start; i < end; i++) chars[i] = clean({ ...(chars[i] ?? {}), ...patch });
  return fromChars(chars);
}

/** Remove all overrides on [start, end): those characters follow the list style again. */
export function clearRange(text: string, spans: readonly StyleSpan[] | undefined, start: number, end: number): StyleSpan[] {
  const chars = toChars(text, spans);
  for (let i = start; i < end; i++) chars[i] = null;
  return fromChars(chars);
}

/**
 * Ranges after the text changed from `oldText` to `newText` (typing, paste over a selection,
 * delete). Inserted characters take the style of the character before them (at the start of
 * the label: the one after them), or `pending` if given (set in an empty label).
 */
export function editSpans(
  oldText: string,
  spans: readonly StyleSpan[] | undefined,
  newText: string,
  pending?: StyleOverride | null,
): StyleSpan[] {
  if (!spans?.length && !pending) return [];
  const chars = toChars(oldText, spans);
  let p = 0;
  while (p < oldText.length && p < newText.length && oldText[p] === newText[p]) p++;
  let s = 0;
  while (s < oldText.length - p && s < newText.length - p && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) s++;
  const removed = oldText.length - p - s;
  const inserted = newText.length - p - s;
  const style = pending !== undefined && pending !== null ? clean(pending) : p > 0 ? chars[p - 1] : chars[p + removed] ?? null;
  const next = [...chars.slice(0, p), ...new Array(inserted).fill(style), ...chars.slice(p + removed)];
  return fromChars(next);
}

/** The ranges of [start, end), moved to start at 0 (split). */
export function sliceSpans(text: string, spans: readonly StyleSpan[] | undefined, start: number, end: number): StyleSpan[] {
  return fromChars(toChars(text, spans).slice(start, end));
}

/** The ranges of text A followed by text B (merge). */
export function concatSpans(a: string, spansA: readonly StyleSpan[] | undefined, b: string, spansB: readonly StyleSpan[] | undefined): StyleSpan[] {
  return fromChars([...toChars(a, spansA), ...toChars(b, spansB)]);
}

export function effective(list: TextStyle, o: StyleOverride | null): FullStyle {
  return { ...list, position: 'normal', ...(o ?? {}) } as FullStyle;
}

/** The style buttons (the selection pop-up has all eight, the panel six). */
export type StyleButton = 'bold' | 'italic' | 'all' | 'small' | 'super' | 'sub' | 'underline' | 'strike';
export type ButtonState = 'on' | 'off' | 'mixed';

function isOn(b: StyleButton, s: FullStyle): boolean {
  switch (b) {
    case 'all': return s.caps === 'all';
    case 'small': return s.caps === 'small';
    case 'super': return s.position === 'super';
    case 'sub': return s.position === 'sub';
    default: return s[b];
  }
}

/** On, off or mixed over [start, end), or over the whole label when the range is empty. */
export function buttonState(text: string, spans: readonly StyleSpan[] | undefined, list: TextStyle, start: number, end: number, b: StyleButton): ButtonState {
  const chars = toChars(text, spans);
  const [a, z] = start === end ? [0, text.length] : [start, end];
  if (z <= a) return isOn(b, effective(list, null)) ? 'on' : 'off';
  let on = 0;
  for (let i = a; i < z; i++) if (isOn(b, effective(list, chars[i]))) on++;
  return on === 0 ? 'off' : on === z - a ? 'on' : 'mixed';
}

/** What a click on a button sets: off when it is on everywhere, else on (also when mixed). */
export function patchFor(b: StyleButton, state: ButtonState): StyleOverride {
  const on = state !== 'on';
  switch (b) {
    case 'all': return { caps: on ? 'all' : 'none' };
    case 'small': return { caps: on ? 'small' : 'none' };
    case 'super': return { position: on ? 'super' : 'normal' };
    case 'sub': return { position: on ? 'sub' : 'normal' };
    default: return { [b]: on };
  }
}

/**
 * Printed-mark signature (plan section 8): the text, plus the ranges when there are any, so
 * restyling one label un-marks it while a label without ranges keeps the plain text. A label's
 * own alignment (v0.24.0) is part of it too. Also the render cache's key.
 */
/**
 * Everything a label's picture depends on besides the list's settings (review after v0.27.0):
 * one object for the render cache, the background queue and print jobs, so a new per-label
 * attribute is added in one place (v0.24.0 had a lookup that forgot the alignment).
 */
export interface LabelKey {
  text: string;
  spans?: readonly StyleSpan[];
  align?: Align;
  /** The label's own size in pt (v0.31.0). */
  size?: number;
}

/** The cache key and printed-mark signature of a label key. */
export function keySignature(k: LabelKey): string {
  return signature(k.text, k.spans, k.align, k.size);
}

export function signature(text: string, spans: readonly StyleSpan[] | undefined, align?: Align, size?: number): string {
  const base = spans?.length ? `${text}\u0000${JSON.stringify(spans)}` : text;
  const withAlign = align ? `${base}\u0001${align}` : base;
  return size ? `${withAlign}\u0002${size}` : withAlign;
}
