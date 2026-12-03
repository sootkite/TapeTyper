// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  History,
  TYPING_MERGE_MS,
  UNDO_LIMIT,
  backspaceAtStart,
  clearList,
  deleteAtEnd,
  deleteLabel,
  duplicateLabel,
  setLabelSize,
  clearFormatting,
  clearAllFormatting,
  formattedCount,
  sigOf,
  emptyDoc,
  isEmptyList,
  makeLabel,
  moveCurrent,
  paste,
  pasteLines,
  reorder,
  docFromSaved,
  setSelection,
  setSettings,
  setText,
  split,
  textOf,
  type Snapshot,
} from '../src/renderer/state.ts';
import type { Settings } from '../src/shared/types.ts';
import { withLineBreak } from '../src/renderer/render/caret.ts';

const SETTINGS: Settings = { tapeMm: 18, font: { family: 'Segoe UI', weight: 600 }, size: { mode: 'auto' }, style: { bold: false, italic: false, caps: 'none', underline: false, strike: false }, length: { mode: 'auto' }, frame: 'none', frameRound: false, marginMm: 2, align: 'center', cutMarks: 'ticks', letterSpacing: 'normal' };

function ids() {
  let n = 0;
  return () => `n${++n}`;
}

/** Document from texts; caret in label `at` at [start, end]. Label ids are l0, l1, ... */
function doc(texts: string[], at = 0, start = 0, end = start): Snapshot {
  return {
    labels: texts.map((t, i) => makeLabel(`l${i}`, t)),
    settings: SETTINGS,
    sel: { labelId: `l${at}`, start, end },
  };
}

const texts = (d: Snapshot) => d.labels.map(textOf);

describe('emptyDoc / isEmptyList', () => {
  it('starts with one empty label holding the caret', () => {
    const d = emptyDoc(SETTINGS, ids());
    expect(texts(d)).toEqual(['']);
    expect(d.sel).toEqual({ labelId: 'n1', start: 0, end: 0 });
    expect(isEmptyList(d)).toBe(true);
    expect(isEmptyList(doc(['', 'a']))).toBe(false);
  });
});

describe('setText / setSelection', () => {
  it('replaces the text and selection of one label, keeping its id', () => {
    const d = setText(doc(['a', 'b']), 'l1', 'bc', 2, 2);
    expect(texts(d)).toEqual(['a', 'bc']);
    expect(d.labels[1].id).toBe('l1');
    expect(d.sel).toEqual({ labelId: 'l1', start: 2, end: 2 });
  });

  it('returns the same object when nothing changes', () => {
    const d = doc(['a'], 0, 1);
    expect(setText(d, 'l0', 'a', 1, 1)).toBe(d);
    expect(setSelection(d, { labelId: 'l0', start: 1, end: 1 })).toBe(d);
  });

  it('shares unchanged labels between snapshots', () => {
    const d = doc(['a', 'b']);
    expect(setText(d, 'l0', 'x', 1, 1).labels[1]).toBe(d.labels[1]);
  });

  it('clamps selections to the text and orders start/end', () => {
    expect(setSelection(doc(['abc']), { labelId: 'l0', start: 9, end: 1 }).sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
    expect(setText(doc(['abc']), 'l0', 'abcd', 4, 1).sel).toEqual({ labelId: 'l0', start: 1, end: 4 });
  });

  it('ignores unknown labels', () => {
    const d = doc(['a']);
    expect(setText(d, 'zz', 'x', 0, 0)).toBe(d);
    expect(setSelection(d, { labelId: 'zz', start: 0, end: 0 })).toBe(d);
  });
});

describe('split (Enter)', () => {
  it('splits at the caret; caret to the start of the new label', () => {
    const d = split(doc(['Crème Light'], 0, 5), ids());
    expect(texts(d)).toEqual(['Crème', ' Light']);
    expect(d.labels[0].id).toBe('l0');
    expect(d.sel).toEqual({ labelId: 'n1', start: 0, end: 0 });
  });

  it('at the end creates an empty label after the current one', () => {
    const d = split(doc(['a', 'b'], 0, 1), ids());
    expect(texts(d)).toEqual(['a', '', 'b']);
    expect(d.sel.labelId).toBe('n1');
  });

  it('deletes a selection first', () => {
    expect(texts(split(doc(['abcdef'], 0, 2, 4), ids()))).toEqual(['ab', 'ef']);
  });
});

describe('backspaceAtStart', () => {
  it('deletes an empty label, caret to the end of the previous one', () => {
    const d = backspaceAtStart(doc(['abc', '', 'x'], 1));
    expect(texts(d)).toEqual(['abc', 'x']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
  });

  it('merges a non-empty label into the previous one, caret at the join', () => {
    const d = backspaceAtStart(doc(['Den', 'Light'], 1));
    expect(texts(d)).toEqual(['DenLight']);
    expect(d.labels[0].id).toBe('l0');
    expect(d.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
  });

  it('does nothing in the first label', () => {
    const d = doc(['', 'a']);
    expect(backspaceAtStart(d)).toBe(d);
  });
});

describe('deleteAtEnd', () => {
  it('merges the next label into this one; caret stays', () => {
    const d = deleteAtEnd(doc(['Den', 'Light', 'x'], 0, 3));
    expect(texts(d)).toEqual(['DenLight', 'x']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
  });

  it('does nothing in the last label', () => {
    const d = doc(['a', 'b'], 1, 1);
    expect(deleteAtEnd(d)).toBe(d);
  });
});

describe('reorder / moveCurrent', () => {
  it('moves a label to an index, keeping ids and selection', () => {
    const d = reorder(doc(['a', 'b', 'c', 'd'], 0), 0, 2);
    expect(texts(d)).toEqual(['b', 'c', 'a', 'd']);
    expect(d.sel.labelId).toBe('l0');
    expect(texts(reorder(doc(['a', 'b', 'c']), 2, 0))).toEqual(['c', 'a', 'b']);
  });

  it('clamps and ignores no-ops', () => {
    const d = doc(['a', 'b']);
    expect(reorder(d, 0, 0)).toBe(d);
    expect(reorder(d, 5, 0)).toBe(d);
    expect(texts(reorder(d, 0, 99))).toEqual(['b', 'a']);
  });

  it('Alt+Up / Alt+Down move the current label', () => {
    expect(texts(moveCurrent(doc(['a', 'b', 'c'], 1), -1))).toEqual(['b', 'a', 'c']);
    expect(texts(moveCurrent(doc(['a', 'b', 'c'], 1), 1))).toEqual(['a', 'c', 'b']);
    const top = doc(['a', 'b'], 0);
    expect(moveCurrent(top, -1)).toBe(top);
  });
});

describe('paste', () => {
  it('normalises line endings and tabs and drops empty lines', () => {
    expect(pasteLines('a\r\nb\rc\n\n  \nd\te')).toEqual(['a', 'b', 'c', 'd e']);
    expect(pasteLines('\n\n')).toEqual([]);
  });

  it('inserts one line over the selection', () => {
    const d = paste(doc(['Crème Light'], 0, 6, 11), 'Oven\r\n', ids());
    expect(texts(d)).toEqual(['Crème Oven']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 10, end: 10 });
  });

  it('splits several lines into labels; the rest of the text follows the last line', () => {
    const d = paste(doc(['AB', 'z'], 0, 1), 'x\ny\nw', ids());
    expect(texts(d)).toEqual(['Ax', 'y', 'wB', 'z']);
    expect(d.labels.map((l) => l.id)).toEqual(['l0', 'n1', 'n2', 'l1']);
    expect(d.sel).toEqual({ labelId: 'n2', start: 1, end: 1 });
  });

  it('replaces a selection when pasting several lines', () => {
    expect(texts(paste(doc(['abcd'], 0, 1, 3), 'X\nY', ids()))).toEqual(['aX', 'Yd']);
  });

  it('ignores pastes with nothing but empty lines', () => {
    const d = doc(['a']);
    expect(paste(d, '\r\n\r\n', ids())).toBe(d);
  });
});

describe('deleteLabel', () => {
  it('removes a label that does not hold the caret; caret stays', () => {
    const d = deleteLabel(doc(['a', 'b', 'c'], 2, 1), 'l0', ids());
    expect(texts(d)).toEqual(['b', 'c']);
    expect(d.sel).toEqual({ labelId: 'l2', start: 1, end: 1 });
  });

  it('moves the caret to the start of the next label when deleting the current one', () => {
    const d = deleteLabel(doc(['a', 'bb', 'c'], 1, 2), 'l1', ids());
    expect(texts(d)).toEqual(['a', 'c']);
    expect(d.sel).toEqual({ labelId: 'l2', start: 0, end: 0 });
  });

  it('moves the caret to the end of the previous label when deleting the last one', () => {
    const d = deleteLabel(doc(['abc', 'x'], 1), 'l1', ids());
    expect(texts(d)).toEqual(['abc']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
  });

  it('deleting the only label leaves one empty label; an empty list stays as it is', () => {
    const d = deleteLabel(doc(['a'], 0, 1), 'l0', ids());
    expect(texts(d)).toEqual(['']);
    expect(d.sel).toEqual({ labelId: 'n1', start: 0, end: 0 });
    const empty = doc(['']);
    expect(deleteLabel(empty, 'l0', ids())).toBe(empty);
  });

  it('ignores unknown ids and leaves the old document untouched', () => {
    const d = doc(['a', 'b'], 1);
    expect(deleteLabel(d, 'zz', ids())).toBe(d);
    const next = deleteLabel(d, 'l0', ids());
    expect(texts(next)).toEqual(['b']);
    expect(texts(d)).toEqual(['a', 'b']);
  });
});

describe('clearList', () => {
  it('leaves one empty label with the caret', () => {
    const d = clearList(doc(['a', 'b'], 1, 1), ids());
    expect(texts(d)).toEqual(['']);
    expect(d.sel).toEqual({ labelId: 'n1', start: 0, end: 0 });
  });
});

describe('setSettings / docFromSaved', () => {
  it('changes settings in a new snapshot, keeps the labels and ignores no-ops', () => {
    const d = doc(['a']);
    const next = setSettings(d, { ...SETTINGS, tapeMm: 12 });
    expect(next.settings.tapeMm).toBe(12);
    expect(next.labels).toBe(d.labels);
    expect(d.settings.tapeMm).toBe(18);
    expect(setSettings(d, { ...SETTINGS })).toBe(d);
  });

  it('builds a document from saved labels with the caret in the first label', () => {
    const d = docFromSaved([makeLabel('x', 'Crème'), makeLabel('y', 'Den')], SETTINGS, ids());
    expect(d.sel).toEqual({ labelId: 'x', start: 0, end: 0 });
    expect(texts(docFromSaved([], SETTINGS, ids()))).toEqual(['']);
  });
});

describe('History', () => {
  /** Apply a command, recording it like the editor does. */
  function apply(h: History, cur: Snapshot, next: Snapshot, now: number, typing?: string): Snapshot {
    if (next !== cur) h.record(cur, now, typing);
    return next;
  }

  it('undoes and redoes structural commands one step each, restoring the selection', () => {
    const h = new History();
    const ns = ids();
    let d = doc(['ab'], 0, 1);
    d = apply(h, d, split(d, ns), 0);
    d = apply(h, d, moveCurrent(d, -1), 10);
    expect(texts(d)).toEqual(['b', 'a']);
    d = h.undo(d)!;
    expect(texts(d)).toEqual(['a', 'b']);
    d = h.undo(d)!;
    expect(texts(d)).toEqual(['ab']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 1, end: 1 });
    expect(h.undo(d)).toBeNull();
    d = h.redo(d)!;
    d = h.redo(d)!;
    expect(texts(d)).toEqual(['b', 'a']);
    expect(h.redo(d)).toBeNull();
  });

  it('merges typing in one label until a 1-second pause', () => {
    const h = new History();
    let d = doc(['']);
    d = apply(h, d, setText(d, 'l0', 'G', 1, 1), 0, 'l0');
    d = apply(h, d, setText(d, 'l0', 'Gr', 2, 2), 300, 'l0');
    d = apply(h, d, setText(d, 'l0', 'Caf', 3, 3), 1200, 'l0'); // 900 ms after the last key
    d = apply(h, d, setText(d, 'l0', 'Café', 4, 4), 1200 + TYPING_MERGE_MS, 'l0'); // pause
    expect(h.size).toBe(2);
    d = h.undo(d)!;
    expect(texts(d)).toEqual(['Caf']);
    d = h.undo(d)!;
    expect(texts(d)).toEqual(['']);
  });

  it('a caret jump, another label or a structural change ends the typing step', () => {
    const h = new History();
    const ns = ids();
    let d = doc(['', 'x']);
    d = apply(h, d, setText(d, 'l0', 'a', 1, 1), 0, 'l0');
    h.breakMerge();
    d = apply(h, d, setText(d, 'l0', 'ab', 2, 2), 10, 'l0');
    d = apply(h, d, setText(d, 'l1', 'xy', 2, 2), 20, 'l1');
    d = apply(h, d, split(d, ns), 30);
    d = apply(h, d, setText(d, d.sel.labelId, 'q', 1, 1), 40, d.sel.labelId);
    expect(h.size).toBe(5);
  });

  it('a new change clears redo', () => {
    const h = new History();
    let d = doc(['a'], 0, 1);
    d = apply(h, d, setText(d, 'l0', 'ab', 2, 2), 0, 'l0');
    d = h.undo(d)!;
    expect(h.canRedo).toBe(true);
    d = apply(h, d, setText(d, 'l0', 'ac', 2, 2), 5000, 'l0');
    expect(h.canRedo).toBe(false);
  });

  it('keeps at most 200 steps', () => {
    const h = new History();
    let d = doc(['']);
    for (let i = 0; i < UNDO_LIMIT + 50; i++) d = apply(h, d, split(d, () => `s${i}`), i);
    expect(h.size).toBe(UNDO_LIMIT);
  });

  it('a ten-step editing session undoes back to the start and redoes to the end', () => {
    const h = new History();
    const ns = ids();
    const start = emptyDoc(SETTINGS, ns);
    let d = start;
    let t = 0;
    const id0 = d.sel.labelId;
    d = apply(h, d, setText(d, id0, 'Crème', 5, 5), (t += 2000), id0); // 1 type
    d = apply(h, d, split(d, ns), (t += 2000)); // 2 Enter
    d = apply(h, d, setText(d, d.sel.labelId, 'Den', 3, 3), (t += 2000), d.sel.labelId); // 3 type
    d = apply(h, d, split(d, ns), (t += 2000)); // 4 Enter
    d = apply(h, d, paste(d, 'Hall\nCellar', ns), (t += 2000)); // 5 paste
    d = apply(h, d, moveCurrent(d, -3), (t += 2000)); // 6 Alt+Up
    d = setSelection(d, { labelId: d.labels[1].id, start: 0, end: 0 });
    h.breakMerge();
    d = apply(h, d, backspaceAtStart(d), (t += 2000)); // 7 merge into previous
    d = apply(h, d, deleteAtEnd(d), (t += 2000)); // 8 merge next
    d = apply(h, d, reorder(d, 0, 1), (t += 2000)); // 9 drag
    d = apply(h, d, clearList(d, ns), (t += 2000)); // 10 clear
    const end = d;
    expect(texts(end)).toEqual(['']);
    for (let i = 0; i < 10; i++) d = h.undo(d)!;
    expect(d).toBe(start);
    for (let i = 0; i < 10; i++) d = h.redo(d)!;
    expect(d).toBe(end);
  });
});

describe('two lines (v0.21.0)', () => {
  const NL = String.fromCharCode(10);
  const two = (a: string, b: string) => a + NL + b;

  it('Shift+Enter puts one break at the caret, over the selection; with two lines nothing', () => {
    expect(withLineBreak('Switchbox F12', 9, 10)).toBe(two('Switchbox', 'F12'));
    expect(withLineBreak('ab', 2, 2)).toBe(two('ab', ''));
    expect(withLineBreak(two('a', 'b'), 1, 1)).toBeNull();
    // Over a selection that holds the break: still one break.
    expect(withLineBreak(two('ab', 'cd'), 1, 4)).toBe(two('a', 'd'));
  });

  it('typing the break is one undo step that brings the one-line label back', () => {
    const h = new History();
    let d = doc(['Switchbox F12'], 0, 9, 10);
    const next = setText(d, 'l0', withLineBreak('Switchbox F12', 9, 10)!, 10, 10);
    h.record(d, 0);
    d = next;
    expect(texts(d)).toEqual([two('Switchbox', 'F12')]);
    d = h.undo(d)!;
    expect(texts(d)).toEqual(['Switchbox F12']);
    expect(d.sel).toEqual({ labelId: 'l0', start: 9, end: 10 });
  });

  it('Enter splits a two-line label at the caret: everything after it goes to the new label', () => {
    const ns = ids();
    const d = split(doc([two('Hall', 'Den')], 0, 2), ns);
    expect(texts(d)).toEqual(['Ha', two('ll', 'Den')]);
    const e = split(doc([two('Hall', 'Den')], 0, 6), ns);
    expect(texts(e)).toEqual([two('Hall', 'D'), 'en']);
  });

  it('merging a two-line label with a one-line one keeps its break', () => {
    expect(texts(backspaceAtStart(doc([two('a', 'b'), 'c'], 1, 0)))).toEqual([two('a', 'bc')]);
    expect(texts(deleteAtEnd(doc(['a', two('b', 'c')], 0, 1)))).toEqual([two('ab', 'c')]);
  });

  it('two two-line labels: only the touching lines join, caret at the join, copies kept (v0.21.1)', () => {
    const start: Snapshot = {
      labels: [makeLabel('l0', two('a', 'b'), undefined, 2), makeLabel('l1', two('c', 'd'), [{ start: 0, end: 1, style: { bold: true } }], 3)],
      settings: SETTINGS,
      sel: { labelId: 'l1', start: 0, end: 0 },
    };
    const back = backspaceAtStart(start);
    expect(texts(back)).toEqual([two('a', 'bc'), 'd']);
    expect(back.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
    expect(back.labels.map((l) => l.copies ?? 1)).toEqual([2, 3]);
    // The bold "c" keeps its style at its new place.
    expect(back.labels[0].content.spans).toEqual([{ start: 3, end: 4, style: { bold: true } }]);
    expect(back.labels[1].content.spans ?? []).toEqual([]);
    const del = deleteAtEnd({ ...start, sel: { labelId: 'l0', start: 3, end: 3 } });
    expect(texts(del)).toEqual([two('a', 'bc'), 'd']);
    expect(del.sel).toEqual({ labelId: 'l0', start: 3, end: 3 });
    // One undo step brings both back.
    const h = new History();
    h.record(start, 0);
    expect(texts(h.undo(back)!)).toEqual([two('a', 'b'), two('c', 'd')]);
  });

  it('ranges count the break as one character, and follow it through split and merge', () => {
    const t = two('ab', 'cd');
    // Bold "b" and "c" across the break: UTF-16 indices 1 to 4.
    const start: Snapshot = {
      labels: [makeLabel('l0', t, [{ start: 1, end: 4, style: { bold: true } }]), makeLabel('l1', 'e')],
      settings: SETTINGS,
      sel: { labelId: 'l0', start: 4, end: 4 },
    };
    const s = split(start, ids());
    expect(texts(s)).toEqual([two('ab', 'c'), 'd', 'e']);
    expect(s.labels[0].content.spans).toEqual([{ start: 1, end: 4, style: { bold: true } }]);
    const m = backspaceAtStart({ ...s, sel: { labelId: s.labels[1].id, start: 0, end: 0 } });
    expect(texts(m)).toEqual([t, 'e']);
    expect(m.labels[0].content.spans).toEqual([{ start: 1, end: 4, style: { bold: true } }]);
  });
});

describe('duplicateLabel (v0.30.0)', () => {
  it('puts a copy with everything but the id right after the label, the caret in it at the same place', () => {
    const d0 = doc(['A', 'Bold', 'C'], 1, 1, 3);
    const styled = { ...d0, labels: d0.labels.map((l, i) => (i === 1 ? makeLabel(l.id, 'Bold', [{ start: 0, end: 2, style: { bold: true } }], 3, 'left') : l)) };
    const r = duplicateLabel(styled, 'l1', ids());
    expect(texts(r)).toEqual(['A', 'Bold', 'Bold', 'C']);
    expect(r.labels[2]).toEqual({ ...styled.labels[1], id: 'n1' });
    expect(r.sel).toEqual({ labelId: 'n1', start: 1, end: 3 });
    // The old document is untouched (undo hands it back).
    expect(texts(styled)).toEqual(['A', 'Bold', 'C']);
  });

  it('from another label (right-click): the caret at the end of the copy; an empty label too; an unknown id changes nothing', () => {
    const d = doc(['A', 'Long'], 0);
    const r = duplicateLabel(d, 'l1', ids());
    expect(texts(r)).toEqual(['A', 'Long', 'Long']);
    expect(r.sel).toEqual({ labelId: 'n1', start: 4, end: 4 });
    expect(texts(duplicateLabel(doc(['']), 'l0', ids()))).toEqual(['', '']);
    expect(duplicateLabel(d, 'gone', ids())).toBe(d);
  });
});

describe("a label's own size (v0.31.0)", () => {
  const sized = (d: Snapshot, i: number, pt: number) => setLabelSize(d, `l${i}`, pt);

  it('is set and given back as one step; the same size changes nothing', () => {
    const d = doc(['A', 'B']);
    const r = sized(d, 1, 14);
    expect(r.labels[1].size).toBe(14);
    expect(setLabelSize(r, 'l1', 14)).toBe(r);
    expect(setLabelSize(r, 'l1', undefined).labels[1].size).toBeUndefined();
    expect(setLabelSize(d, 'gone', 14)).toBe(d);
  });

  it('is kept by both parts of a split, by a merge (the earlier label), by paste and duplicate, with the alignment', () => {
    const d = { ...sized(doc(['Hello'], 0, 2), 0, 14) };
    const withAlign = { ...d, labels: [makeLabel('l0', 'Hello', undefined, 1, { align: 'left', size: 14 })] };
    const sp = split(withAlign, ids());
    expect(sp.labels.map((l) => [l.size, l.align])).toEqual([[14, 'left'], [14, 'left']]);
    const merged = backspaceAtStart(sp);
    expect(merged.labels.map((l) => l.size)).toEqual([14]);
    const pasted = paste(withAlign, 'x\ny', ids());
    expect(pasted.labels.map((l) => l.size)).toEqual([14, 14]);
    expect(duplicateLabel(withAlign, 'l0', ids()).labels.map((l) => l.size)).toEqual([14, 14]);
  });

  it('is own formatting: counted, removed by Clear formatting of the whole label, not by one of a range; part of the printed signature', () => {
    const d = sized(doc(['Hello', 'B']), 0, 14);
    expect(formattedCount(d)).toBe(1);
    expect(clearFormatting(d, 'l0').labels[0].size).toBeUndefined();
    const withSel = { ...d, sel: { labelId: 'l0', start: 0, end: 2 } };
    expect(clearFormatting(withSel, 'l0')).toBe(withSel);
    expect(clearAllFormatting(d).labels[0].size).toBeUndefined();
    expect(sigOf(d.labels[0])).not.toBe(sigOf(doc(['Hello']).labels[0]));
  });
});
