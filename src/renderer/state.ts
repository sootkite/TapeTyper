// SPDX-License-Identifier: GPL-3.0-or-later
// Document commands and undo (plan sections 5, 7). Pure: every command takes a Snapshot and
// returns a new one (or the same object when nothing changes). Labels are immutable and
// shared between snapshots. Printed marks are not part of snapshots (plan section 8).

import { applyStyle, clearRange, concatSpans, editSpans, fromChars, keySignature, sliceSpans, toChars, type LabelKey } from './spans.ts';
import { MAX_LINES, lineCount } from './render/caret.ts';
import type { Align, Label, Settings, StyleOverride, StyleSpan } from '../shared/types.ts';
import { MAX_COPIES, MAX_LABEL_CHARS, MAX_LABELS } from '../shared/settings.ts';

export interface Selection {
  labelId: string;
  start: number;
  end: number;
}

export interface Snapshot {
  labels: readonly Label[];
  settings: Settings;
  sel: Selection;
}

export type NewId = () => string;

/** Copies per label (plan, v0.15.0): 1 to MAX_COPIES (shared/settings.ts). */
export { MAX_COPIES };

/** A label's own formatting besides its ranges: alignment (v0.24.0) and size (v0.31.0). */
export interface OwnFormat {
  align?: Align;
  size?: number;
}

/** The label's own alignment and size, to carry them into a rebuilt label. */
export function ownOf(l: Label): OwnFormat {
  return { align: l.align, size: l.size };
}

/** A label; `own` is its own formatting, or (as until v0.30.0) only an alignment. */
export function makeLabel(id: string, text: string, spans?: readonly StyleSpan[], copies = 1, own?: OwnFormat | Align): Label {
  const content: Label['content'] = spans?.length ? { kind: 'text', text, spans: spans.slice() } : { kind: 'text', text };
  const l: Label = copies > 1 ? { id, content, copies } : { id, content };
  const o: OwnFormat = typeof own === 'string' ? { align: own } : own ?? {};
  if (o.align) l.align = o.align;
  if (o.size) l.size = o.size;
  return l;
}

/** The label's own alignment (v0.24.0); undefined: it follows the list's. */
export function alignOf(l: Label): Align | undefined {
  return l.align;
}

/** Printed pieces of a label (missing = 1). */
export function copiesOf(l: Label): number {
  return l.copies ?? 1;
}

export function textOf(l: Label): string {
  return l.content.text;
}

/** The label's style ranges (plan section 11; none = all in the list style). */
export function spansOf(l: Label): StyleSpan[] {
  return l.content.spans ?? [];
}

/** The label's render key: its text, ranges and own alignment. */
export function keyOf(l: Label): LabelKey {
  return { text: textOf(l), spans: l.content.spans, align: l.align, size: l.size };
}

/** Signatures by label: labels are never changed in place, so each is worked out once. */
const sigs = new WeakMap<Label, string>();

/**
 * Printed-mark signature of a label: its text, plus its ranges and own alignment if any. Kept
 * per label, as every keystroke asks for it for each label (robustness review: typing in a list
 * of 20 000 labels took 63 ms).
 */
export function sigOf(l: Label): string {
  let s = sigs.get(l);
  if (s === undefined) {
    s = keySignature(keyOf(l));
    sigs.set(l, s);
  }
  return s;
}

export function indexOf(doc: Snapshot, labelId: string): number {
  return doc.labels.findIndex((l) => l.id === labelId);
}

export function currentIndex(doc: Snapshot): number {
  return indexOf(doc, doc.sel.labelId);
}

/** A fresh document: one empty label with the caret (plan section 4, empty list). */
export function emptyDoc(settings: Settings, newId: NewId): Snapshot {
  const id = newId();
  return { labels: [makeLabel(id, '')], settings, sel: { labelId: id, start: 0, end: 0 } };
}

/** True when there is nothing but empty labels (Clear is disabled then). */
export function isEmptyList(doc: Snapshot): boolean {
  return doc.labels.every((l) => textOf(l) === '');
}

/** New text for one label; its ranges follow the edit (typed text takes the style before it). */
function withText(doc: Snapshot, index: number, text: string, pending?: StyleOverride | null): Label[] {
  const labels = doc.labels.slice();
  const old = labels[index];
  labels[index] = makeLabel(old.id, text, editSpans(textOf(old), old.content.spans, text, pending), copiesOf(old), ownOf(old));
  return labels;
}

function clampSel(sel: Selection, text: string): Selection {
  const start = Math.max(0, Math.min(sel.start, text.length));
  const end = Math.max(start, Math.min(sel.end, text.length));
  return { labelId: sel.labelId, start, end };
}

/** Typing: the input's value and selection for one label. */
export function setText(doc: Snapshot, labelId: string, text: string, start: number, end: number, pending?: StyleOverride | null): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0) return doc;
  const sel = clampSel({ labelId, start: Math.min(start, end), end: Math.max(start, end) }, text);
  if (textOf(doc.labels[i]) === text) {
    return sameSel(doc.sel, sel) ? doc : { ...doc, sel };
  }
  return { ...doc, labels: withText(doc, i, text, pending), sel };
}

function sameSel(a: Selection, b: Selection): boolean {
  return a.labelId === b.labelId && a.start === b.start && a.end === b.end;
}

/** Caret moves and label changes (not an undo step). */
export function setSelection(doc: Snapshot, sel: Selection): Snapshot {
  const i = indexOf(doc, sel.labelId);
  if (i < 0) return doc;
  const next = clampSel(sel, textOf(doc.labels[i]));
  return sameSel(doc.sel, next) ? doc : { ...doc, sel: next };
}

/** Enter: split at the caret (deleting a selection first); caret to the start of the new label. */
export function split(doc: Snapshot, newId: NewId): Snapshot {
  const i = currentIndex(doc);
  if (i < 0 || doc.labels.length >= MAX_LABELS) return doc;
  const text = textOf(doc.labels[i]);
  const { start, end } = doc.sel;
  const id = newId();
  const labels = doc.labels.slice();
  const spans = labels[i].content.spans;
  // Both parts keep the label's own alignment (v0.24.0), like its styles; copies stay with the first.
  const align = ownOf(labels[i]);
  labels[i] = makeLabel(labels[i].id, text.slice(0, start), sliceSpans(text, spans, 0, start), copiesOf(labels[i]), align);
  labels.splice(i + 1, 0, makeLabel(id, text.slice(end), sliceSpans(text, spans, end, text.length), 1, align));
  return { ...doc, labels, sel: { labelId: id, start: 0, end: 0 } };
}

/**
 * Backspace at the start with no selection: an empty label is deleted (caret to the end of the
 * previous one); otherwise the label is merged into the previous one (caret at the join).
 * Nothing happens in the first label.
 */
export function backspaceAtStart(doc: Snapshot): Snapshot {
  const i = currentIndex(doc);
  if (i <= 0) return doc;
  const prev = doc.labels[i - 1];
  const prevText = textOf(prev);
  // A label holds at most MAX_LABEL_CHARS characters: a join that would give more is not made.
  if (prevText.length + textOf(doc.labels[i]).length > MAX_LABEL_CHARS) return doc;
  // Two two-line labels: only the touching lines join (v0.21.1).
  if (lineCount(prevText + textOf(doc.labels[i])) > MAX_LINES) return joinTouchingLines(doc, i - 1);
  const labels = doc.labels.slice();
  labels.splice(i, 1);
  const cur = doc.labels[i];
  labels[i - 1] = makeLabel(prev.id, prevText + textOf(cur), concatSpans(prevText, prev.content.spans, textOf(cur), cur.content.spans), copiesOf(prev), ownOf(prev));
  const caret = prevText.length;
  return { ...doc, labels, sel: { labelId: prev.id, start: caret, end: caret } };
}

/** Delete at the end with no selection: merge the next label into this one. */
export function deleteAtEnd(doc: Snapshot): Snapshot {
  const i = currentIndex(doc);
  if (i < 0 || i >= doc.labels.length - 1) return doc;
  const cur = doc.labels[i];
  if (textOf(cur).length + textOf(doc.labels[i + 1]).length > MAX_LABEL_CHARS) return doc;
  if (lineCount(textOf(cur) + textOf(doc.labels[i + 1])) > MAX_LINES) return joinTouchingLines(doc, i);
  const labels = doc.labels.slice();
  labels.splice(i + 1, 1);
  const next = doc.labels[i + 1];
  labels[i] = makeLabel(cur.id, textOf(cur) + textOf(next), concatSpans(textOf(cur), cur.content.spans, textOf(next), next.content.spans), copiesOf(cur), ownOf(cur));
  return { ...doc, labels };
}

/**
 * Backspace or Delete between two two-line labels (v0.21.1, plan): a label has at
 * most two lines, so only the touching lines join, as a text editor joins a line with the one
 * before: "a / b" and "c / d" become "a / bc" and "d". Each label keeps its copies; the caret
 * stands at the join.
 */
function joinTouchingLines(doc: Snapshot, i: number): Snapshot {
  const a = doc.labels[i];
  const b = doc.labels[i + 1];
  const at = textOf(a);
  const bt = textOf(b);
  const nl = bt.indexOf('\n');
  const first = bt.slice(0, nl);
  if (at.length + first.length > MAX_LABEL_CHARS) return doc;
  const labels = doc.labels.slice();
  labels[i] = makeLabel(a.id, at + first, concatSpans(at, a.content.spans, first, sliceSpans(bt, b.content.spans, 0, nl)), copiesOf(a), ownOf(a));
  labels[i + 1] = makeLabel(b.id, bt.slice(nl + 1), sliceSpans(bt, b.content.spans, nl + 1, bt.length), copiesOf(b), ownOf(b));
  return { ...doc, labels, sel: { labelId: a.id, start: at.length, end: at.length } };
}

/** Move a label from one index to another (index after removal). */
export function reorder(doc: Snapshot, from: number, to: number): Snapshot {
  const n = doc.labels.length;
  if (from < 0 || from >= n) return doc;
  const target = Math.max(0, Math.min(to, n - 1));
  if (target === from) return doc;
  const labels = doc.labels.slice();
  const [moved] = labels.splice(from, 1);
  labels.splice(target, 0, moved);
  return { ...doc, labels };
}

/** Alt+Up / Alt+Down: move the current label by delta. */
export function moveCurrent(doc: Snapshot, delta: number): Snapshot {
  const i = currentIndex(doc);
  return reorder(doc, i, i + delta);
}

/** Paste normalisation: line endings, tabs to spaces, empty lines dropped. */
export function pasteLines(raw: string): string[] {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .split('\n')
    .filter((line) => line.trim() !== '');
}

/**
 * Paste: one line is inserted over the selection. Several: the first line at the caret, the
 * middle lines become new labels, and the text that followed the caret ends up after the last
 * pasted line. Caret at the end of the pasted text.
 */
export function paste(doc: Snapshot, raw: string, newId: NewId): Snapshot {
  // Within the limits (robustness review): the lines that still fit in the list, each label at
  // most MAX_LABEL_CHARS characters.
  const room = Math.max(0, MAX_LABELS - doc.labels.length);
  const lines = pasteLines(raw).slice(0, room + 1);
  const i = currentIndex(doc);
  if (lines.length === 0 || i < 0) return doc;
  const text = textOf(doc.labels[i]);
  const before = text.slice(0, doc.sel.start);
  const after = text.slice(doc.sel.end);
  const fit = (line: string, beside: number) => line.slice(0, Math.max(0, MAX_LABEL_CHARS - beside));
  if (lines.length === 1) lines[0] = fit(lines[0], before.length + after.length);
  else {
    lines[0] = fit(lines[0], before.length);
    for (let k = 1; k < lines.length - 1; k++) lines[k] = fit(lines[k], 0);
    lines[lines.length - 1] = fit(lines[lines.length - 1], after.length);
  }
  if (lines.length === 1) {
    const caret = before.length + lines[0].length;
    return {
      ...doc,
      labels: withText(doc, i, before + lines[0] + after),
      sel: { labelId: doc.sel.labelId, start: caret, end: caret },
    };
  }
  // Pasted text takes the style at the caret (plan section 11); the text after the caret keeps its own.
  const chars = toChars(text, doc.labels[i].content.spans);
  const at = doc.sel.start > 0 ? chars[doc.sel.start - 1] : chars[doc.sel.end] ?? null;
  const fill = (n: number) => new Array(n).fill(at) as typeof chars;
  const labels = doc.labels.slice();
  const align = ownOf(labels[i]);
  labels[i] = makeLabel(labels[i].id, before + lines[0], fromChars([...chars.slice(0, doc.sel.start), ...fill(lines[0].length)]), copiesOf(labels[i]), align);
  const added: Label[] = [];
  for (let k = 1; k < lines.length; k++) {
    const last = k === lines.length - 1;
    const tail = last ? chars.slice(doc.sel.end) : [];
    added.push(makeLabel(newId(), last ? lines[k] + after : lines[k], fromChars([...fill(lines[k].length), ...tail]), 1, align));
  }
  // Not splice(…, ...added): with a hundred thousand lines the arguments overflowed the stack.
  const all = [...labels.slice(0, i + 1), ...added, ...labels.slice(i + 1)];
  const lastLabel = added[added.length - 1];
  const caret = lines[lines.length - 1].length;
  return { ...doc, labels: all, sel: { labelId: lastLabel.id, start: caret, end: caret } };
}

/** How many labels an import or a series can still add to the list (MAX_LABELS). */
export function roomFor(doc: Snapshot, afterId?: string): number {
  const at = afterId === undefined ? -1 : indexOf(doc, afterId);
  let keep = doc.labels.length;
  if (at >= 0) {
    if (textOf(doc.labels[at]) === '') keep--;
  } else {
    while (keep > 0 && textOf(doc.labels[keep - 1]) === '') keep--;
  }
  return Math.max(0, MAX_LABELS - keep);
}

/**
 * Delete button (v0.5.1): remove one label. If it held the caret, the caret moves to the start
 * of the next label, or to the end of the previous one when it was the last. Deleting the only
 * label leaves one empty label (the empty list).
 */
/**
 * Duplicate a label (v0.30.0): the copy goes right after it with everything but the id (text,
 * style ranges, own alignment, copies), so it is not marked printed. The caret goes into the
 * copy: at the same place, a selection kept, when it was in the label; else at its end.
 */
export function duplicateLabel(doc: Snapshot, labelId: string, newId: NewId): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0 || doc.labels.length >= MAX_LABELS) return doc;
  const src = doc.labels[i];
  const copy: Label = { ...src, id: newId() };
  const labels = [...doc.labels.slice(0, i + 1), copy, ...doc.labels.slice(i + 1)];
  const n = textOf(src).length;
  const sel = doc.sel.labelId === labelId ? { ...doc.sel, labelId: copy.id } : { labelId: copy.id, start: n, end: n };
  return { ...doc, labels, sel };
}

export function deleteLabel(doc: Snapshot, labelId: string, newId: NewId): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0) return doc;
  if (doc.labels.length === 1) {
    return textOf(doc.labels[0]) === '' ? doc : clearList(doc, newId);
  }
  const labels = doc.labels.slice();
  labels.splice(i, 1);
  if (doc.sel.labelId !== labelId) return { ...doc, labels };
  if (i < labels.length) {
    return { ...doc, labels, sel: { labelId: labels[i].id, start: 0, end: 0 } };
  }
  const prev = labels[i - 1];
  const end = textOf(prev).length;
  return { ...doc, labels, sel: { labelId: prev.id, start: end, end } };
}

/** Clear list: delete all labels, leaving one empty label with the caret. */
export function clearList(doc: Snapshot, newId: NewId): Snapshot {
  const id = newId();
  return { ...doc, labels: [makeLabel(id, '')], sel: { labelId: id, start: 0, end: 0 } };
}

/**
 * Import (plan section 4, the list menu; v0.7.0): appends the texts as new labels at the end; one undo step.
 * Empty labels at the end of the list are replaced (an empty list is replaced as a whole), so
 * no empty label ends up between the old and the imported ones. Caret to the start of the
 * first imported label.
 */
export function importLines(doc: Snapshot, all: readonly string[], newId: NewId, afterId?: string): Snapshot {
  const texts = all.slice(0, roomFor(doc, afterId));
  if (texts.length === 0) return doc;
  // After a given label (v0.28.1: "Add series…" from the right-click menu on a label): the
  // rest of the list moves down. An empty label is a place to fill: the series takes its place
  // (bug hunt after v0.34.0), so the empty list becomes the series, as with an import.
  const at = afterId === undefined ? -1 : indexOf(doc, afterId);
  if (at >= 0) {
    const added = texts.map((t) => makeLabel(newId(), t));
    const replace = textOf(doc.labels[at]) === '';
    const labels = [...doc.labels.slice(0, replace ? at : at + 1), ...added, ...doc.labels.slice(at + 1)];
    return { ...doc, labels, sel: { labelId: added[0].id, start: 0, end: 0 } };
  }
  let keep = doc.labels.length;
  while (keep > 0 && textOf(doc.labels[keep - 1]) === '') keep--;
  const added = texts.map((t) => makeLabel(newId(), t));
  const labels = [...doc.labels.slice(0, keep), ...added];
  return { ...doc, labels, sel: { labelId: added[0].id, start: 0, end: 0 } };
}

/** Settings change (tape, font, size): one undo step; applies to the whole list. */
export function setSettings(doc: Snapshot, settings: Settings): Snapshot {
  const same = JSON.stringify(doc.settings) === JSON.stringify(settings);
  return same ? doc : { ...doc, settings };
}

/** A document from saved labels; an empty list gets one empty label. Caret in the first. */
export function docFromSaved(labels: readonly Label[], settings: Settings, newId: NewId): Snapshot {
  if (labels.length === 0) return emptyDoc(settings, newId);
  return { labels: labels.slice(), settings, sel: { labelId: labels[0].id, start: 0, end: 0 } };
}

// ---------------------------------------------------------------------------------------
// Printed marks (plan section 8). `printed` maps a label id to the text as it was printed; a
// label counts as printed while its current text equals that entry. Marks live outside the
// snapshots: undo never changes them, but undoing an edit makes the old text (and so the
// mark) come back.

export type Printed = Readonly<Record<string, string>>;

/**
 * A label with no visible text: empty or only spaces. Blank labels are skipped when printing
 * and exporting and are not counted (plan section 2; spaces: code review v0.8.1, bug 10).
 */
export function isBlank(text: string): boolean {
  return text.trim() === '';
}

export function isPrinted(printed: Printed, l: Label): boolean {
  return !isBlank(textOf(l)) && printed[l.id] === sigOf(l);
}

/** Click on a row's checkmark: set the entry to the current signature, or delete it. */
export function togglePrinted(printed: Printed, l: Label): Record<string, string> {
  const next = { ...printed };
  if (isPrinted(printed, l)) delete next[l.id];
  else if (!isBlank(textOf(l))) next[l.id] = sigOf(l);
  return next;
}

export type JobKind = 'default' | 'all' | 'current' | 'fromCurrent' | { labelId: string };

/** The labels a print sends, in list order, as they are now (text, ranges, signature, copies). */
export interface Job {
  ids: string[];
  /** What each label's picture depends on (text, ranges, own alignment). */
  keys: LabelKey[];
  sigs: string[];
  copies: number[];
}

function jobOf(labels: readonly Label[]): Job {
  const ls = labels.filter((l) => !isBlank(textOf(l)));
  return { ids: ls.map((l) => l.id), keys: ls.map(keyOf), sigs: ls.map(sigOf), copies: ls.map(copiesOf) };
}

/** Printed pieces of a job: every label once per copy. */
export function jobPieces(job: Job): number {
  return job.copies.reduce((n, c) => n + c, 0);
}

/** The job's items once per copy, in order (the strip repeats a label per copy). */
export function perCopy<T>(items: readonly T[], copies: readonly number[]): T[] {
  return items.flatMap((x, i) => new Array<T>(copies[i] ?? 1).fill(x));
}

/**
 * Labels for a print: 'all' = every non-empty label; 'current' = only the caret's label;
 * 'fromCurrent' = from the caret's label to the end; these ignore marks. 'default' = the
 * unprinted ones (none when everything is printed, v0.37.0). Empty labels are always skipped.
 */
export function jobFor(doc: Snapshot, printed: Printed, kind: JobKind): Job {
  // One label by its id (v0.28.1: "Print this label only" in the right-click menu); its mark is ignored.
  if (typeof kind === 'object') return jobOf(doc.labels.filter((l) => l.id === kind.labelId));
  if (kind === 'all') return jobOf(doc.labels);
  if (kind === 'current') return jobOf(doc.labels.filter((l) => l.id === doc.sel.labelId));
  if (kind === 'fromCurrent') return jobOf(doc.labels.slice(Math.max(0, currentIndex(doc))));
  // Everything printed: nothing (v0.37.0; was all again). A reprint is a choice in the menu.
  return jobOf(doc.labels.filter((l) => !isPrinted(printed, l)));
}

export function printedCount(doc: Snapshot, printed: Printed): number {
  return doc.labels.filter((l) => isPrinted(printed, l)).length;
}

export function nonEmptyCount(doc: Snapshot): number {
  return doc.labels.filter((l) => !isBlank(textOf(l))).length;
}

/** Printed pieces of all non-empty labels ("Print all (N)", v0.15.0). */
export function pieceCount(doc: Snapshot): number {
  return doc.labels.reduce((n, l) => n + (isBlank(textOf(l)) ? 0 : copiesOf(l)), 0);
}

/** Copies of one label (the "×N" menu): one undo step; 1 to MAX_COPIES; marks unchanged. */
export function setCopies(doc: Snapshot, labelId: string, copies: number): Snapshot {
  const i = indexOf(doc, labelId);
  const n = Math.max(1, Math.min(MAX_COPIES, Math.round(copies)));
  if (i < 0 || copiesOf(doc.labels[i]) === n) return doc;
  const l = doc.labels[i];
  const labels = doc.labels.slice();
  labels[i] = makeLabel(l.id, textOf(l), l.content.spans, n, ownOf(l));
  return { ...doc, labels };
}

/** The Print button's main part (plan section 8): null when there is nothing to print. */
export interface DefaultAction {
  label: string;
  /** For the job summary: "3 labels", "1 new", "3 again". */
  summary: string;
  /** The Print button's tooltip (v0.27.0): "Print the 7 new labels". */
  tip: string;
  /** Everything is printed (v0.37.0): the main part is disabled, the menu is not. */
  done?: true;
}

/** The disabled Print button's tooltip once everything is printed (v0.37.0). */
export const ALL_PRINTED_TIP = "Everything is printed. To print again: the arrow next to it, or click a label's checkmark.";

/** Counts are printed pieces (copies included, v0.15.0), not rows. */
export function defaultAction(doc: Snapshot, printed: Printed): DefaultAction | null {
  const n = pieceCount(doc);
  if (n === 0) return null;
  const p = doc.labels.reduce((k, l) => k + (isPrinted(printed, l) ? copiesOf(l) : 0), 0);
  // The tooltip says what the button will print (v0.27.0).
  const word = (k: number) => `${k} label${k === 1 ? '' : 's'}`;
  if (p === 0) return { label: `Print ${n}`, summary: word(n), tip: n === 1 ? 'Print the label' : `Print the ${word(n)}` };
  // Everything printed (v0.37.0): "All printed", disabled; was "Print all again", a misclick trap.
  if (p === n) return { label: 'All printed', summary: `${n} printed`, tip: ALL_PRINTED_TIP, done: true };
  return { label: `Print ${n - p} new`, summary: `${n - p} new`, tip: `Print the ${n - p} new label${n - p === 1 ? '' : 's'}` };
}

/**
 * Before a print of more tape than this, TapeTyper asks (v0.37.0). Rare by design, so the
 * question needs no setting to turn it off. (A question before a reprint was dropped with
 * "Print all again": a reprint is a choice in the Print menu now.)
 */
export const ASK_LONG_MM = 2000;

/** After a job: exit 0 marks every label of the job with its snapshot signature; failure marks nothing. */
export function afterJob(printed: Printed, job: Job, ok: boolean): Record<string, string> {
  const next = { ...printed };
  if (ok) job.ids.forEach((id, i) => { next[id] = job.sigs[i]; });
  return next;
}

/**
 * Selection pop-up and Ctrl+B/I/U (plan section 11): set style fields on the selection, or on the
 * whole label when nothing is selected; one undo step.
 */
export function setRangeStyle(doc: Snapshot, patch: StyleOverride): Snapshot {
  const i = currentIndex(doc);
  if (i < 0) return doc;
  const l = doc.labels[i];
  const text = textOf(l);
  if (text === '') return doc;
  const [a, b] = doc.sel.start === doc.sel.end ? [0, text.length] : [doc.sel.start, doc.sel.end];
  const spans = applyStyle(text, l.content.spans, a, b, patch);
  return replaceSpans(doc, i, spans);
}

/**
 * "Clear formatting": the label (or, in the label with the caret, the selection) follows the
 * list style again; one undo step.
 */
export function clearFormatting(doc: Snapshot, labelId: string): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0) return doc;
  const l = doc.labels[i];
  const text = textOf(l);
  const sel = doc.sel.labelId === labelId && doc.sel.start !== doc.sel.end;
  const spans = sel ? clearRange(text, l.content.spans, doc.sel.start, doc.sel.end) : [];
  // Without a selection the label's own alignment goes too (v0.24.0: it is own formatting).
  // With a selection only its range; the whole label also loses its own alignment and size.
  const align = sel ? ownOf(l) : {};
  if (JSON.stringify(spans) === JSON.stringify(spansOf(l)) && JSON.stringify(align) === JSON.stringify(ownOf(l))) return doc;
  const labels = doc.labels.slice();
  labels[i] = makeLabel(l.id, text, spans, copiesOf(l), align);
  return { ...doc, labels };
}

/** Ctrl+L/E/R and the right-click row (v0.24.0): the label's own alignment; the list's removes it. */
export function setLabelAlign(doc: Snapshot, labelId: string, align: Align): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0) return doc;
  const l = doc.labels[i];
  const own = align === doc.settings.align ? undefined : align;
  if (own === l.align) return doc;
  const labels = doc.labels.slice();
  labels[i] = makeLabel(l.id, textOf(l), l.content.spans, copiesOf(l), { ...ownOf(l), align: own });
  return { ...doc, labels };
}

/**
 * A label's own size in pt (v0.31.0); undefined gives it back to the list's size. One undo
 * step; unchanged when it already is that.
 */
export function setLabelSize(doc: Snapshot, labelId: string, pt: number | undefined): Snapshot {
  const i = indexOf(doc, labelId);
  if (i < 0) return doc;
  const l = doc.labels[i];
  if (l.size === pt) return doc;
  const labels = doc.labels.slice();
  labels[i] = makeLabel(l.id, textOf(l), l.content.spans, copiesOf(l), { ...ownOf(l), size: pt });
  return { ...doc, labels };
}

/** Labels with own formatting ("Clear all formatting (N)" in the panel, plan section 4). */
export function formattedCount(doc: Snapshot): number {
  return doc.labels.filter(hasOwnFormatting).length;
}

/** Style ranges or an own alignment (v0.24.0). */
function hasOwnFormatting(l: Label): boolean {
  return spansOf(l).length > 0 || l.align !== undefined || l.size !== undefined;
}

/** "Clear all formatting": every label follows the list style again; one undo step. */
export function clearAllFormatting(doc: Snapshot): Snapshot {
  if (formattedCount(doc) === 0) return doc;
  return { ...doc, labels: doc.labels.map((l) => (hasOwnFormatting(l) ? makeLabel(l.id, textOf(l), [], copiesOf(l)) : l)) };
}

function replaceSpans(doc: Snapshot, i: number, spans: StyleSpan[]): Snapshot {
  const l = doc.labels[i];
  if (JSON.stringify(spans) === JSON.stringify(spansOf(l))) return doc;
  const labels = doc.labels.slice();
  labels[i] = makeLabel(l.id, textOf(l), spans, copiesOf(l), ownOf(l));
  return { ...doc, labels };
}

/** Entries whose label no longer exists are dropped (when saving and loading). */
export function prunePrinted(printed: Printed, labels: readonly Label[]): Record<string, string> {
  const ids = new Set(labels.map((l) => l.id));
  const next: Record<string, string> = {};
  for (const [id, t] of Object.entries(printed)) if (ids.has(id)) next[id] = t;
  return next;
}

/**
 * "Remove printed labels": deletes the labels that count as printed; one undo step. The caret
 * moves to the next remaining label (or the end of the previous one); nothing left → one empty
 * label.
 */
export function removePrinted(doc: Snapshot, printed: Printed, newId: NewId): Snapshot {
  const keep = doc.labels.filter((l) => !isPrinted(printed, l));
  if (keep.length === doc.labels.length) return doc;
  if (keep.length === 0) return clearList(doc, newId);
  if (keep.some((l) => l.id === doc.sel.labelId)) return { ...doc, labels: keep };
  const cur = currentIndex(doc);
  const after = doc.labels.slice(cur + 1).find((l) => !isPrinted(printed, l));
  if (after) return { ...doc, labels: keep, sel: { labelId: after.id, start: 0, end: 0 } };
  const before = keep[keep.length - 1];
  const end = textOf(before).length;
  return { ...doc, labels: keep, sel: { labelId: before.id, start: end, end } };
}

// ---------------------------------------------------------------------------------------
// Undo

export const UNDO_LIMIT = 200;
export const TYPING_MERGE_MS = 1000;

/**
 * Undo/redo stacks of snapshots. Typing in one label merges into one step until a 1-second
 * pause, a caret jump (breakMerge) or any other change. Every other command is one step.
 */
export class History {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private typingLabel: string | null = null;
  private lastTyping = -Infinity;

  constructor(private readonly limit = UNDO_LIMIT) {}

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get size(): number { return this.past.length; }

  /**
   * Record that the document is about to change from `before`. For typing, pass the label
   * id: consecutive typing in that label within TYPING_MERGE_MS of the last keystroke merges.
   */
  record(before: Snapshot, now: number, typingLabelId?: string): void {
    this.future = [];
    if (
      typingLabelId !== undefined &&
      this.typingLabel === typingLabelId &&
      now - this.lastTyping < TYPING_MERGE_MS
    ) {
      this.lastTyping = now;
      return;
    }
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.typingLabel = typingLabelId ?? null;
    this.lastTyping = now;
  }

  /** A caret jump or other non-typing event ends the current typing step. */
  breakMerge(): void {
    this.typingLabel = null;
  }

  undo(current: Snapshot): Snapshot | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    this.typingLabel = null;
    return prev;
  }

  redo(current: Snapshot): Snapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.typingLabel = null;
    return next;
  }
}
