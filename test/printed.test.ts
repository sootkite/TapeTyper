// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  History,
  afterJob,
  defaultAction,
  importLines,
  isBlank,
  isPrinted,
  jobFor,
  nonEmptyCount,
  makeLabel,
  printedCount,
  prunePrinted,
  removePrinted,
  setSelection,
  setText,
  split,
  backspaceAtStart,
  setRangeStyle,
  clearFormatting,
  clearAllFormatting,
  formattedCount,
  clearList,
  copiesOf,
  deleteAtEnd,
  jobPieces,
  paste,
  perCopy,
  pieceCount,
  setCopies,
  togglePrinted,
  ALL_PRINTED_TIP,
  type Snapshot,
} from '../src/renderer/state.ts';
import type { Settings } from '../src/shared/types.ts';

const settings: Settings = { tapeMm: 18, font: { family: 'Segoe UI', weight: 600 }, size: { mode: 'auto' }, style: { bold: false, italic: false, caps: 'none', underline: false, strike: false }, length: { mode: 'auto' }, frame: 'none', frameRound: false, marginMm: 2, align: 'center', cutMarks: 'ticks', letterSpacing: 'normal' };

function doc(texts: string[], cur = 0): Snapshot {
  const labels = texts.map((t, i) => makeLabel(`L${i + 1}`, t));
  return { labels, settings, sel: { labelId: labels[cur].id, start: 0, end: 0 } };
}

let n = 0;
const newId = () => `N${++n}`;

describe('printed marks', () => {
  it('a label counts as printed while its text equals the entry', () => {
    const d = doc(['Crème', 'Den']);
    const p = { L1: 'Crème', L2: 'Bath' };
    expect(isPrinted(p, d.labels[0])).toBe(true);
    expect(isPrinted(p, d.labels[1])).toBe(false);
  });

  it('editing un-marks, undoing the edit marks again (marks are not in the undo history)', () => {
    const h = new History();
    let d = doc(['Crème', 'Den']);
    const p = { L1: 'Crème' };
    h.record(d, 0, 'L1');
    d = setText(d, 'L1', 'Crèmes', 6, 6);
    expect(isPrinted(p, d.labels[0])).toBe(false);
    d = h.undo(d)!;
    expect(isPrinted(p, d.labels[0])).toBe(true);
    expect(p).toEqual({ L1: 'Crème' });
  });

  it('the checkmark toggles; empty labels cannot be marked', () => {
    const d = doc(['Crème', '']);
    const on = togglePrinted({}, d.labels[0]);
    expect(on).toEqual({ L1: 'Crème' });
    expect(togglePrinted(on, d.labels[0])).toEqual({});
    expect(togglePrinted({}, d.labels[1])).toEqual({});
    // A stale entry (text changed since) is replaced by the current text.
    expect(togglePrinted({ L1: 'old' }, d.labels[0])).toEqual({ L1: 'Crème' });
  });

  it('an empty label never counts as printed', () => {
    expect(isPrinted({ L1: '' }, doc([''], 0).labels[0])).toBe(false);
  });

  it('a failed job marks nothing; a successful one marks the snapshot texts', () => {
    const job = { ids: ['L1', 'L3'], keys: [{ text: 'A', spans: undefined, align: undefined }, { text: 'C', spans: undefined, align: undefined }], sigs: ['A', 'C'], copies: [1, 1] };
    expect(afterJob({ L2: 'B' }, job, false)).toEqual({ L2: 'B' });
    expect(afterJob({ L2: 'B' }, job, true)).toEqual({ L1: 'A', L2: 'B', L3: 'C' });
  });

  it('a label edited during printing is unmarked by the snapshot text', () => {
    let d = doc(['A', 'B']);
    const job = jobFor(d, {}, 'default');
    d = setText(d, 'L2', 'B2', 2, 2); // typed while the printer ran
    const p = afterJob({}, job, true);
    expect(isPrinted(p, d.labels[0])).toBe(true);
    expect(isPrinted(p, d.labels[1])).toBe(false);
  });

  it('drops entries of labels that no longer exist', () => {
    expect(prunePrinted({ L1: 'A', X: 'gone' }, doc(['A']).labels)).toEqual({ L1: 'A' });
  });
});

describe('jobs and the Print button', () => {
  it('nothing printed: Print N sends all non-empty labels', () => {
    const d = doc(['A', '', 'C']);
    expect(defaultAction(d, {})).toEqual({ label: 'Print 2', summary: '2 labels', tip: 'Print the 2 labels' });
    expect(jobFor(d, {}, 'default')).toEqual({ ids: ['L1', 'L3'], keys: [{ text: 'A', spans: undefined, align: undefined }, { text: 'C', spans: undefined, align: undefined }], sigs: ['A', 'C'], copies: [1, 1] });
  });

  it('some printed: Print K new sends only the unprinted ones', () => {
    const d = doc(['Crème', 'Den Light', 'Hall']);
    const p = { L1: 'Crème', L2: 'Den Light' };
    expect(defaultAction(d, p)).toEqual({ label: 'Print 1 new', summary: '1 new', tip: 'Print the 1 new label' });
    expect(jobFor(d, p, 'default').ids).toEqual(['L3']);
    expect(printedCount(d, p)).toBe(2);
  });

  it('one label by its id (v0.28.1, "Print this label only"), printed or not; a blank one gives nothing', () => {
    const d = doc(['A', '', 'C'], 0);
    expect(jobFor(d, { L3: 'C' }, { labelId: 'L3' }).ids).toEqual(['L3']);
    expect(jobFor(d, {}, { labelId: 'L2' }).ids).toEqual([]);
    expect(jobFor(d, {}, { labelId: 'gone' }).ids).toEqual([]);
  });

  it('everything printed (v0.37.0): "All printed", nothing to print by default; Print all still sends all', () => {
    const d = doc(['A', 'B']);
    const p = { L1: 'A', L2: 'B' };
    expect(defaultAction(d, p)).toEqual({ label: 'All printed', summary: '2 printed', tip: ALL_PRINTED_TIP, done: true });
    expect(jobFor(d, p, 'default').ids).toEqual([]);
    expect(jobFor(d, p, 'all').ids).toEqual(['L1', 'L2']);
  });

  it('after everything is printed, an edit, a new label or an unticked checkmark gives "Print 1 new"', () => {
    const d = doc(['A', 'B']);
    const p = { L1: 'A', L2: 'B' };
    expect(defaultAction(setText(d, 'L2', 'B2', 2, 2), p)?.label).toBe('Print 1 new');
    expect(defaultAction(doc(['A', 'B', 'C']), p)?.label).toBe('Print 1 new');
    expect(defaultAction(d, togglePrinted(p, d.labels[0]))?.label).toBe('Print 1 new');
  });

  it('no non-empty labels: no action', () => {
    expect(defaultAction(doc(['', '']), {})).toBeNull();
    expect(jobFor(doc(['']), {}, 'default').ids).toEqual([]);
  });

  it('Print all ignores marks; Print from current label onward starts at the caret', () => {
    const d = doc(['A', 'B', '', 'D'], 1);
    const p = { L1: 'A', L2: 'B' };
    expect(jobFor(d, p, 'all').ids).toEqual(['L1', 'L2', 'L4']);
    expect(jobFor(d, p, 'fromCurrent').ids).toEqual(['L2', 'L4']);
    expect(jobFor(setSelection(d, { labelId: 'L4', start: 0, end: 0 }), p, 'fromCurrent').ids).toEqual(['L4']);
  });
});

describe('blank labels (code review v0.8.1, bug 10)', () => {
  it('a label of only spaces counts as empty: not printed, not counted, cannot be marked', () => {
    expect(isBlank('   ')).toBe(true);
    expect(isBlank(' a ')).toBe(false);
    const d = doc(['A', '   ', 'B']);
    expect(nonEmptyCount(d)).toBe(2);
    expect(jobFor(d, {}, 'all').keys.map((k) => k.text)).toEqual(['A', 'B']);
    const blank = d.labels[1];
    expect(togglePrinted({}, blank)).toEqual({});
    expect(isPrinted({ [blank.id]: '   ' }, blank)).toBe(false);
  });
});

describe('importLines', () => {
  it('appends at the end, caret to the first imported label; the old document is untouched', () => {
    const d = doc(['A', 'B'], 0);
    const r = importLines(d, ['X', 'Y'], newId);
    expect(r.labels.map((l) => l.content.text)).toEqual(['A', 'B', 'X', 'Y']);
    expect(r.sel).toEqual({ labelId: r.labels[2].id, start: 0, end: 0 });
    // Undo hands back the old snapshot, so the command must not have changed it.
    expect(d.labels.map((l) => l.content.text)).toEqual(['A', 'B']);
    expect(r.labels.slice(0, 2)).toEqual(d.labels);
  });

  it('replaces an empty list and empty labels at the end, keeps empty ones in between', () => {
    expect(importLines(doc(['']), ['X'], newId).labels.map((l) => l.content.text)).toEqual(['X']);
    expect(importLines(doc(['A', '', 'B', '', '']), ['X'], newId).labels.map((l) => l.content.text)).toEqual(['A', '', 'B', 'X']);
  });

  it('nothing to import: unchanged', () => {
    const d = doc(['A']);
    expect(importLines(d, [], newId)).toBe(d);
  });

  it('after a given label (v0.28.1, a series from the right-click menu): the rest moves down', () => {
    const d = doc(['A', 'B', '', 'C', ''], 0);
    const r = importLines(d, ['X', 'Y'], newId, d.labels[1].id);
    expect(r.labels.map((l) => l.content.text)).toEqual(['A', 'B', 'X', 'Y', '', 'C', '']);
    expect(r.sel).toEqual({ labelId: r.labels[2].id, start: 0, end: 0 });
    // On an empty label the series takes its place (bug hunt after v0.34.0).
    expect(importLines(d, ['X'], newId, d.labels[4].id).labels.map((l) => l.content.text)).toEqual(['A', 'B', '', 'C', 'X']);
    expect(importLines(d, ['X', 'Y'], newId, d.labels[2].id).labels.map((l) => l.content.text)).toEqual(['A', 'B', 'X', 'Y', 'C', '']);
    const empty = doc(['']);
    expect(importLines(empty, ['X', 'Y'], newId, empty.labels[0].id).labels.map((l) => l.content.text)).toEqual(['X', 'Y']);
    // A label that is gone: at the end, as without one.
    expect(importLines(d, ['X'], newId, 'gone').labels.map((l) => l.content.text)).toEqual(['A', 'B', '', 'C', 'X']);
  });
});

describe('removePrinted', () => {
  it('deletes the marked labels and keeps the caret where it was', () => {
    const d = doc(['A', 'B', 'C'], 2);
    const r = removePrinted(d, { L1: 'A', L2: 'B' }, newId);
    expect(r.labels.map((l) => l.id)).toEqual(['L3']);
    expect(r.sel.labelId).toBe('L3');
  });

  it('caret on a removed label goes to the next remaining one, else the end of the previous', () => {
    const d = doc(['A', 'B', 'C', 'D'], 1);
    const r = removePrinted(d, { L2: 'B', L3: 'C' }, newId);
    expect(r.labels.map((l) => l.id)).toEqual(['L1', 'L4']);
    expect(r.sel).toEqual({ labelId: 'L4', start: 0, end: 0 });
    const r2 = removePrinted(doc(['Ab', 'B'], 1), { L2: 'B' }, newId);
    expect(r2.sel).toEqual({ labelId: 'L1', start: 2, end: 2 });
  });

  it('all printed: one empty label; nothing printed: unchanged; the old document is untouched', () => {
    const d = doc(['A', 'B']);
    const r = removePrinted(d, { L1: 'A', L2: 'B' }, newId);
    expect(r.labels.length).toBe(1);
    expect(r.labels[0].content.text).toBe('');
    expect(removePrinted(d, {}, newId)).toBe(d);
    // Stale marks (edited text) do not count.
    expect(removePrinted(d, { L1: 'old' }, newId)).toBe(d);
    expect(d.labels.map((l) => l.content.text)).toEqual(['A', 'B']);
  });
});

describe('style ranges in commands (v0.13.0)', () => {
  const bold = [{ start: 0, end: 3, style: { bold: true } }];
  const styled = (t: string, spans = bold): Snapshot => {
    const d = doc([t]);
    return { ...d, labels: [makeLabel('L1', t, spans)] };
  };
  it('typing at the end of a bold word continues bold', () => {
    const d = setText(styled('F12'), 'L1', 'F123', 4, 4);
    expect(d.labels[0].content.spans).toEqual([{ start: 0, end: 4, style: { bold: true } }]);
  });
  it('Enter splits the ranges, Backspace at the start joins them', () => {
    const d = split({ ...styled('F12 Cr'), sel: { labelId: 'L1', start: 2, end: 2 } }, newId);
    expect(d.labels[0].content.spans).toEqual([{ start: 0, end: 2, style: { bold: true } }]);
    expect(d.labels[1].content.spans).toEqual([{ start: 0, end: 1, style: { bold: true } }]);
    const back = backspaceAtStart(d);
    expect(back.labels[0].content.spans).toEqual(bold);
  });
  it('style on the selection or the whole label; clear formatting', () => {
    const d = { ...doc(['F12 Crème']), sel: { labelId: 'L1', start: 4, end: 9 } };
    const it1 = setRangeStyle(d, { italic: true });
    expect(it1.labels[0].content.spans).toEqual([{ start: 4, end: 9, style: { italic: true } }]);
    const whole = setRangeStyle({ ...it1, sel: { labelId: 'L1', start: 0, end: 0 } }, { bold: true });
    expect(whole.labels[0].content.spans).toEqual([
      { start: 0, end: 4, style: { bold: true } },
      { start: 4, end: 9, style: { italic: true, bold: true } },
    ]);
    expect(clearFormatting({ ...whole, sel: { labelId: 'L1', start: 0, end: 0 } }, 'L1').labels[0].content.spans).toBeUndefined();
  });
  it('"Clear all formatting (N)": N counts labels with own formatting; clearing keeps the text and the list style', () => {
    const d = doc(['F12 Crème', 'Den', 'Hall']);
    expect(formattedCount(d)).toBe(0);
    expect(clearAllFormatting(d)).toBe(d); // nothing to clear: no undo step
    const a = setRangeStyle({ ...d, sel: { labelId: 'L1', start: 0, end: 3 } }, { bold: true });
    const b = setRangeStyle({ ...a, sel: { labelId: 'L3', start: 0, end: 0 } }, { italic: true });
    expect(formattedCount(b)).toBe(2);
    const c = clearAllFormatting(b);
    expect(formattedCount(c)).toBe(0);
    expect(c.labels.map((l) => l.content)).toEqual(d.labels.map((l) => l.content));
    expect(c.labels.map((l) => l.id)).toEqual(['L1', 'L2', 'L3']);
    expect(c.labels[1]).toBe(b.labels[1]); // untouched labels are not copied
    expect(c.settings).toBe(b.settings);
    expect(c.sel).toEqual(b.sel);
  });
  it('restyling a printed label un-marks it; an unstyled label\'s mark is its plain text', () => {
    const d = doc(['Crème']);
    const printed = togglePrinted({}, d.labels[0]);
    expect(printed).toEqual({ L1: 'Crème' });
    const b = setRangeStyle({ ...d, sel: { labelId: 'L1', start: 0, end: 0 } }, { bold: true });
    expect(isPrinted(printed, b.labels[0])).toBe(false);
    expect(isPrinted(togglePrinted({}, b.labels[0]), b.labels[0])).toBe(true);
  });
});

describe('copies (v0.15.0)', () => {
  const three = () => setCopies(setCopies(doc(['Cellar', 'Hall', '', 'Den']), 'L1', 3), 'L4', 2);

  it('1 to 10; the same value changes nothing; the text stays', () => {
    const d = doc(['Cellar']);
    expect(copiesOf(d.labels[0])).toBe(1);
    expect(setCopies(d, 'L1', 1)).toBe(d);
    expect(copiesOf(setCopies(d, 'L1', 3).labels[0])).toBe(3);
    expect(copiesOf(setCopies(d, 'L1', 99).labels[0])).toBe(10);
    expect(copiesOf(setCopies(d, 'L1', 0).labels[0])).toBe(1);
    expect(setCopies(d, 'L1', 3).labels[0].content).toEqual(d.labels[0].content);
  });

  it('counts are printed pieces, not rows: Print, Print all, the summary', () => {
    const d = three();
    expect(pieceCount(d)).toBe(6); // 3 + 1 + 2, the empty label not counted
    expect(defaultAction(d, {})).toEqual({ label: 'Print 6', summary: '6 labels', tip: 'Print the 6 labels' });
    const p = togglePrinted({}, d.labels[0]); // Cellar ×3 printed
    expect(defaultAction(d, p)).toEqual({ label: 'Print 3 new', summary: '3 new', tip: 'Print the 3 new labels' });
    expect(printedCount(d, p)).toBe(1); // "Remove printed labels (N)" counts rows
    const all = togglePrinted(togglePrinted(p, d.labels[1]), d.labels[3]);
    expect(defaultAction(d, all)).toEqual({ label: 'All printed', summary: '6 printed', tip: ALL_PRINTED_TIP, done: true });
  });

  it('the job carries the copies; the strip repeats each label once per copy', () => {
    const job = jobFor(three(), {}, 'all');
    expect(job.ids).toEqual(['L1', 'L2', 'L4']);
    expect(job.copies).toEqual([3, 1, 2]);
    expect(jobPieces(job)).toBe(6);
    expect(perCopy(job.keys.map((k) => k.text), job.copies)).toEqual(['Cellar', 'Cellar', 'Cellar', 'Hall', 'Den', 'Den']);
  });

  it('marks: one per label; changing the copies keeps it; a job marks every label once', () => {
    const d = three();
    const p = afterJob({}, jobFor(d, {}, 'all'), true);
    expect(p).toEqual({ L1: 'Cellar', L2: 'Hall', L4: 'Den' });
    const more = setCopies(d, 'L1', 5);
    expect(isPrinted(p, more.labels[0])).toBe(true);
  });

  it('"Print current label": only the caret\'s label, ignoring marks; nothing for an empty one', () => {
    const d = { ...three(), sel: { labelId: 'L4', start: 0, end: 0 } };
    const p = afterJob({}, jobFor(d, {}, 'all'), true);
    const job = jobFor(d, p, 'current');
    expect(job.ids).toEqual(['L4']);
    expect(job.copies).toEqual([2]);
    expect(jobFor({ ...d, sel: { labelId: 'L3', start: 0, end: 0 } }, p, 'current').ids).toEqual([]);
  });

  it('editing: typing keeps the copies; a split leaves them with the first part; a merge keeps the first label\'s', () => {
    const d = { ...three(), sel: { labelId: 'L1', start: 3, end: 3 } };
    expect(copiesOf(setText(d, 'L1', 'Cellarroom', 10, 10).labels[0])).toBe(3);
    const s = split(d, newId);
    expect(s.labels.slice(0, 2).map(copiesOf)).toEqual([3, 1]);
    expect(s.labels.slice(0, 2).map((l) => l.content.text)).toEqual(['Cel', 'lar']);
    // Backspace at the start of "Hall" (1 copy) into "Cellar" (3): 3.
    const back = backspaceAtStart({ ...three(), sel: { labelId: 'L2', start: 0, end: 0 } });
    expect(back.labels[0].content.text).toBe('CellarHall');
    expect(copiesOf(back.labels[0])).toBe(3);
    // Delete at the end of "Hall" (1) with "" after it: 1; of "Cellar" (3) into "Hall": 3.
    const del = deleteAtEnd({ ...three(), sel: { labelId: 'L1', start: 6, end: 6 } });
    expect(copiesOf(del.labels[0])).toBe(3);
    // A merge into a label with 1 copy keeps 1, even if the joined label had more.
    const into = backspaceAtStart({ ...setCopies(doc(['A', 'B']), 'L2', 4), sel: { labelId: 'L2', start: 0, end: 0 } });
    expect(copiesOf(into.labels[0])).toBe(1);
  });

  it('pasted and imported labels get 1 copy; the label pasted into keeps its own', () => {
    const d = { ...three(), sel: { labelId: 'L1', start: 6, end: 6 } };
    const p = paste(d, ' 1\nTwo\nThree', newId);
    expect(p.labels.slice(0, 3).map(copiesOf)).toEqual([3, 1, 1]);
    const imp = importLines(three(), ['X', 'Y'], newId);
    expect(imp.labels.slice(-2).map(copiesOf)).toEqual([1, 1]);
    expect(copiesOf(clearList(three(), newId).labels[0])).toBe(1);
  });

  it('style changes keep the copies', () => {
    const d = { ...three(), sel: { labelId: 'L1', start: 0, end: 3 } };
    const b = setRangeStyle(d, { bold: true });
    expect(copiesOf(b.labels[0])).toBe(3);
    expect(copiesOf(clearFormatting(b, 'L1').labels[0])).toBe(3);
    expect(copiesOf(clearAllFormatting(b).labels[0])).toBe(3);
  });
});

