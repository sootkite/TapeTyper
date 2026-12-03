// SPDX-License-Identifier: GPL-3.0-or-later
// In-place editing (plan section 7). A hidden <textarea> holds the current label's text and
// receives all text input (dead keys, accents, Shift/Ctrl+arrows, clipboard); the caret and
// selection are drawn by the app over the label bitmap at positions measured with the same
// font on the same canvas. List keys (Enter, Shift+Enter, Backspace/Delete at the edges,
// Up/Down, Alt+arrows, undo/redo) and paste are handled here and sent to the host as commands.
// A textarea, not an <input>, from v0.21.0: an input cannot hold the line break of a two-line
// label. It does not wrap, so Home and End act on the label's line.

import type { Align, Dots } from '../../shared/types.ts';
import { MAX_LABEL_CHARS } from '../../shared/settings.ts';
import { boundaryIndex, hitTestLine, lineAtY, verticalStep, withLineBreak, wordRange } from '../render/caret.ts';
import type { RenderedLabel } from '../render/rasterize.ts';
import type { Selection, Snapshot } from '../state.ts';
import { textOf } from '../state.ts';
import type { ListView } from './list.ts';

const CARET_DEV_PX = 2;

/** Typing input types that merge into one undo step (plan section 7, Undo). */
const MERGING_INPUT = new Set([
  'insertText',
  'insertCompositionText',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
]);

export interface EditorHost {
  doc(): Snapshot;
  /** Rendered label (cached, or rendered now). */
  rendered(labelId: string): RenderedLabel;
  dpi(): number;
  type(labelId: string, text: string, start: number, end: number, merge: boolean): void;
  select(sel: Selection): void;
  split(): void;
  backspaceAtStart(): void;
  deleteAtEnd(): void;
  move(delta: number): void;
  reorder(from: number, to: number): void;
  deleteLabel(labelId: string): void;
  /** Click on a row's checkmark: toggle its printed mark (not an undo step). */
  togglePrinted(labelId: string): void;
  paste(text: string): void;
  undo(): void;
  redo(): void;
  /** Ctrl+B / I / U: the selection, or the whole label (plan section 11). */
  styleRange(button: 'bold' | 'italic' | 'underline'): void;
  /** Ctrl+L / E / R (v0.24.0): the current label's own alignment. */
  alignCurrent(align: Align): void;
  /** Ctrl+D (v0.30.0): duplicate the current label. */
  duplicateCurrent(): void;
  /**
   * After every drawing of the caret or selection: the selection's box in content CSS px of
   * the list while there is one to show the pop-up for (focused, not while the mouse is still
   * selecting), else null.
   */
  selectionDrawn(box: { left: number; right: number; top: number; bottom: number } | null): void;
  /** Escape with a selection: the pop-up hides until the selection changes. */
  escapeSelection(): void;
  /** Click on a row's "×N": the copies menu at a point (client px). */
  copiesMenu(labelId: string, x: number, y: number): void;
}

export class Editor {
  readonly input = document.createElement('textarea');
  private readonly caret = document.createElement('div');
  private readonly selection = document.createElement('div');
  /** The second line's part of a selection across the line break (v0.21.0). */
  private readonly selection2 = document.createElement('div');
  /** Text selection drag: anchor offset in the current label. */
  private dragAnchor: number | null = null;
  /** Row reorder drag: index being dragged. */
  private reorderFrom: number | null = null;
  /** Delete button pressed; the label is deleted on release over the same button. */
  private pendingDelete: string | null = null;
  /** Up/Down keep the caret's horizontal position in dots while moving between labels. */
  private goal: { x: Dots; sel: Selection } | null = null;
  /**
   * The caret as last scrolled into view (label, row, text, selection). The list scrolls to the
   * caret only when this changes: a setting, the printer status or a message must not pull the
   * list back to the caret after the user scrolled away.
   */
  private revealed = '';

  constructor(private readonly view: ListView, private readonly host: EditorHost) {
    const inp = this.input;
    inp.id = 'hidden-input';
    inp.rows = 1;
    // A label holds at most MAX_LABEL_CHARS characters (robustness review).
    inp.maxLength = MAX_LABEL_CHARS;
    inp.wrap = 'off';
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    inp.setAttribute('autocorrect', 'off');
    inp.setAttribute('autocapitalize', 'off');
    inp.setAttribute('aria-label', 'Label text');
    document.body.append(inp);

    this.caret.className = 'caret';
    this.selection.className = 'selection';
    this.selection2.className = 'selection';
    view.el.append(this.selection, this.selection2, this.caret);

    inp.addEventListener('input', (e) => this.onInput(e as InputEvent));
    // Composition events are treated like input in case they occur.
    inp.addEventListener('compositionend', () => this.onInput(null));
    inp.addEventListener('beforeinput', (e) => {
      // Native undo is always blocked; the app has its own.
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') e.preventDefault();
      // A line break comes only from Shift+Enter (v0.21.0), never from the textarea itself.
      if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') e.preventDefault();
    });
    document.addEventListener('selectionchange', () => this.onSelectionChange());
    inp.addEventListener('selectionchange', () => this.onSelectionChange());
    inp.addEventListener('keydown', (e) => this.onKeyDown(e));
    inp.addEventListener('paste', (e) => this.onPaste(e));
    inp.addEventListener('focus', () => this.draw());
    inp.addEventListener('blur', () => this.draw());
    window.addEventListener('blur', () => this.draw());
    window.addEventListener('focus', () => this.draw());

    view.el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    view.el.addEventListener('pointermove', (e) => this.onPointerMove(e));
    view.el.addEventListener('pointerup', (e) => this.onPointerUp(e));
    view.el.addEventListener('pointercancel', () => this.endDrags());
    view.el.addEventListener('click', (e) => this.onClick(e));
  }

  /** While a dialog is open (v0.20.0) the label does not take the focus back. */
  locked = false;

  focus(): void {
    if (this.locked) return;
    this.input.focus({ preventScroll: true });
  }

  /** After any document change: put the current label's text and selection into the input. */
  syncFromDoc(): void {
    const doc = this.host.doc();
    const label = doc.labels.find((l) => l.id === doc.sel.labelId);
    if (!label) return;
    const inp = this.input;
    const text = textOf(label);
    if (inp.value !== text) inp.value = text;
    if (inp.selectionStart !== doc.sel.start || inp.selectionEnd !== doc.sel.end) {
      inp.setSelectionRange(doc.sel.start, doc.sel.end);
    }
    this.draw();
  }

  // -- input --------------------------------------------------------------------------------

  private onInput(e: InputEvent | null): void {
    const doc = this.host.doc();
    const inp = this.input;
    const merge = e === null || MERGING_INPUT.has(e.inputType);
    this.goal = null;
    this.host.type(doc.sel.labelId, inp.value, inp.selectionStart ?? 0, inp.selectionEnd ?? 0, merge);
  }

  /**
   * Bring the document's selection up to date with the input before a command:
   * selectionchange arrives asynchronously, so after fast arrow keys it may lag behind.
   */
  private pullSelection(): void {
    const inp = this.input;
    const doc = this.host.doc();
    const label = doc.labels.find((l) => l.id === doc.sel.labelId);
    if (!label || textOf(label) !== inp.value) return;
    const start = inp.selectionStart ?? 0;
    const end = inp.selectionEnd ?? start;
    if (start !== doc.sel.start || end !== doc.sel.end) this.host.select({ labelId: label.id, start, end });
  }

  private onSelectionChange(): void {
    const inp = this.input;
    if (document.activeElement !== inp) return;
    const doc = this.host.doc();
    const label = doc.labels.find((l) => l.id === doc.sel.labelId);
    // A pending text change arrives as an input event; ignore the selection until then.
    if (!label || textOf(label) !== inp.value) return;
    const start = inp.selectionStart ?? 0;
    const end = inp.selectionEnd ?? start;
    if (start !== doc.sel.start || end !== doc.sel.end) {
      this.host.select({ labelId: doc.sel.labelId, start, end });
    } else {
      this.draw();
    }
  }

  private onPaste(e: ClipboardEvent): void {
    e.preventDefault();
    this.pullSelection();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    this.goal = null;
    this.host.paste(text);
  }

  private onKeyDown(e: KeyboardEvent): void {
    const inp = this.input;
    const start = inp.selectionStart ?? 0;
    const end = inp.selectionEnd ?? 0;
    const collapsed = start === end;
    const ctrl = e.ctrlKey || e.metaKey;
    const handled = (fn: () => void) => {
      e.preventDefault();
      this.pullSelection();
      fn();
    };

    if (ctrl && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) return handled(() => this.host.undo());
      if (k === 'y' || (k === 'z' && e.shiftKey)) return handled(() => this.host.redo());
      if (!e.shiftKey && (k === 'b' || k === 'i' || k === 'u')) {
        return handled(() => this.host.styleRange(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline'));
      }
      if (!e.shiftKey && (k === 'l' || k === 'e' || k === 'r')) {
        return handled(() => this.host.alignCurrent(k === 'l' ? 'left' : k === 'e' ? 'center' : 'right'));
      }
      if (!e.shiftKey && k === 'd') return handled(() => this.host.duplicateCurrent());
    }
    if (e.altKey && !ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      return handled(() => this.host.move(e.key === 'ArrowUp' ? -1 : 1));
    }
    if (ctrl || e.altKey) {
      if (e.key === 'Enter') e.preventDefault();
      return;
    }

    switch (e.key) {
      case 'Enter':
        // Shift+Enter: a line break at the caret, at most one per label (v0.21.0).
        if (e.shiftKey) return handled(() => this.lineBreak());
        return handled(() => this.host.split());
      case 'Backspace':
        if (collapsed && start === 0) handled(() => this.host.backspaceAtStart());
        return;
      case 'Delete':
        if (collapsed && start === inp.value.length) handled(() => this.host.deleteAtEnd());
        return;
      case 'ArrowUp':
      case 'ArrowDown':
        return handled(() => this.vertical(e.key === 'ArrowUp' ? -1 : 1));
      case 'Escape':
        if (!collapsed) handled(() => this.host.escapeSelection());
        return;
    }
  }

  /**
   * Shift+Enter: a line break over the selection. In a label that already has two lines it does
   * what Enter does (v0.21.1): Shift was most likely still held, and a third line does not exist.
   */
  private lineBreak(): void {
    const doc = this.host.doc();
    const inp = this.input;
    const start = inp.selectionStart ?? 0;
    const end = inp.selectionEnd ?? start;
    const next = withLineBreak(inp.value, start, end);
    if (next === null) {
      this.host.split();
      return;
    }
    this.goal = null;
    this.host.type(doc.sel.labelId, next, start + 1, start + 1, false);
  }

  /**
   * Up/Down: between the two lines of a label first, then to the previous label's last line or
   * the next label's first line (v0.21.0), keeping the caret's horizontal position in dots.
   */
  private vertical(delta: -1 | 1): void {
    const doc = this.host.doc();
    const i = doc.labels.findIndex((l) => l.id === doc.sel.labelId);
    if (i < 0) return;
    const cur = this.host.rendered(doc.sel.labelId);
    const focus = this.input.selectionDirection === 'backward' ? doc.sel.start : doc.sel.end;
    const x = this.goal && sameSel(this.goal.sel, doc.sel) ? this.goal.x : caretXFor(cur, focus);
    const step = verticalStep(lineFor(cur, focus), cur.lineBox.length, delta);
    const j = i + step.labelDelta;
    if (j < 0 || j >= doc.labels.length) return;
    const target = doc.labels[j];
    const r = step.labelDelta === 0 ? cur : this.host.rendered(target.id);
    const line = step.line === 'first' ? 0 : step.line === 'last' ? r.lineBox.length - 1 : step.line;
    const off = r.boundaries[hitTestLine(r.caretX, r.caretLine, line, x)];
    const sel = { labelId: target.id, start: off, end: off };
    this.goal = { x, sel };
    this.host.select(sel);
  }

  // -- drawing ------------------------------------------------------------------------------

  /** Caret or selection over the current row, the hidden input next to it, caret in view. */
  draw(): void {
    const inp = this.input;
    const doc = this.host.doc();
    const label = doc.labels.find((l) => l.id === doc.sel.labelId);
    if (!label || textOf(label) !== inp.value) return;
    const v = this.view;
    const index = v.indexOfId(label.id);
    if (index < 0) return;
    const r = this.host.rendered(label.id);
    const focused = document.activeElement === inp && document.hasFocus();
    const start = inp.selectionStart ?? 0;
    const end = inp.selectionEnd ?? start;
    const focusOffset = inp.selectionDirection === 'backward' ? start : end;
    const focusX = v.cssX(caretXFor(r, focusOffset));
    // The caret's line (v0.21.0): its box, from the rendered label.
    const box = (offset: number) => r.lineBox[lineFor(r, offset)] ?? r.lineBox[0];
    const top = v.cssY(index, box(focusOffset).top);
    const bottom = v.cssY(index, box(focusOffset).bottom);
    let selLeft = focusX;
    let selRight = focusX;

    if (start === end) {
      this.selection.style.display = 'none';
      this.selection2.style.display = 'none';
      const c = this.caret.style;
      c.display = focused ? 'block' : 'none';
      c.left = `${focusX - v.cssLen(CARET_DEV_PX / 2)}px`;
      c.top = `${top}px`;
      c.width = `${v.cssLen(CARET_DEV_PX)}px`;
      c.height = `${bottom - top}px`;
      // Restart the blink so the caret is visible right after it moves.
      this.caret.classList.remove('blink');
      void this.caret.offsetWidth;
      this.caret.classList.add('blink');
    } else {
      this.caret.style.display = 'none';
      // One rectangle per line: across the break, the first line's part runs to its end and
      // the second line's part starts at its beginning.
      const place = (el: HTMLElement, a: number, b: number, line: number) => {
        const lb = r.lineBox[line] ?? r.lineBox[0];
        const x0 = v.cssX(caretXFor(r, a));
        const x1 = v.cssX(caretXFor(r, b));
        const s = el.style;
        s.display = 'block';
        s.left = `${x0}px`;
        s.top = `${v.cssY(index, lb.top)}px`;
        s.width = `${Math.max(0, x1 - x0)}px`;
        s.height = `${v.cssY(index, lb.bottom) - v.cssY(index, lb.top)}px`;
        el.classList.toggle('inactive', !focused);
        selLeft = Math.min(selLeft, x0);
        selRight = Math.max(selRight, x1);
      };
      selLeft = Infinity;
      selRight = -Infinity;
      const l0 = lineFor(r, start);
      const l1 = lineFor(r, end);
      if (l0 === l1) {
        place(this.selection, start, end, l0);
        this.selection2.style.display = 'none';
      } else {
        const nl = inp.value.indexOf('\n');
        place(this.selection, start, nl, l0);
        place(this.selection2, nl + 1, end, l1);
      }
    }
    // The selection pop-up: at once for a keyboard selection, on release for a mouse one.
    // Above the whole tape, its upper white edge included (v0.29.1; section 11).
    const tape = v.tapeCss(index);
    this.host.selectionDrawn(start !== end && focused && this.dragAnchor === null
      ? { left: selLeft, right: selRight, top: tape.top, bottom: tape.bottom }
      : null);

    const key = `${label.id}|${index}|${start}|${end}|${inp.value}`;
    if (focused && key !== this.revealed) {
      this.revealed = key;
      v.keepInView(focusX, tape.top, tape.bottom, v.cssX(r.bitmap.width));
    }
    const listRect = v.el.getBoundingClientRect();
    const fx = listRect.left + focusX - v.el.scrollLeft;
    const fy = listRect.top + top - v.el.scrollTop;
    inp.style.left = `${Math.min(Math.max(fx, listRect.left), listRect.right - 2)}px`;
    inp.style.top = `${Math.min(Math.max(fy, listRect.top), listRect.bottom - 20)}px`;
  }

  /**
   * The message panel appeared or grew: if the row with the caret is on screen and now (partly)
   * under the panel, scroll just enough to keep it clear. A row scrolled out of view stays so.
   */
  keepCaretClear(): void {
    const doc = this.host.doc();
    const index = this.view.indexOfId(doc.sel.labelId);
    if (index < 0) return;
    const tape = this.view.tapeCss(index);
    this.view.keepRowClear(tape.top, tape.bottom);
  }

  // -- mouse --------------------------------------------------------------------------------

  /** Label id and caret offset under the pointer. */
  private hit(e: MouseEvent): { labelId: string; offset: number } | null {
    const doc = this.host.doc();
    if (doc.labels.length === 0) return null;
    const index = this.view.rowAtClientY(e.clientY);
    const label = doc.labels[index];
    return { labelId: label.id, offset: this.offsetAt(label.id, index, e) };
  }

  /** Caret offset in a label under the pointer: the line by y (v0.21.0), then the position by x. */
  private offsetAt(labelId: string, index: number, e: MouseEvent): number {
    const r = this.host.rendered(labelId);
    const line = lineAtY(r.lineBox, this.view.dotsAtClientY(index, e.clientY));
    return r.boundaries[hitTestLine(r.caretX, r.caretLine, line, this.view.dotsAtClientX(e.clientX))];
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    // "Add series…" under the last label is a button of its own (v0.20.0).
    if (this.view.isListButton(e.target)) return;
    e.preventDefault(); // keep focus in the input
    this.focus();
    this.goal = null;

    // The delete button acts on release over the same button, so a press can still be
    // cancelled by moving away (code review v0.8.1, bug 13).
    const del = this.view.deleteId(e.target);
    if (del) {
      this.pendingDelete = del;
      return;
    }

    // The copies sit inside the drag handle: their click opens the menu, not a drag.
    const cp = this.view.copiesId(e.target);
    if (cp) {
      const at = this.view.copiesAnchor(cp);
      if (at) this.host.copiesMenu(cp, at.x, at.y);
      return;
    }

    const chk = this.view.chkId(e.target);
    if (chk) {
      this.host.togglePrinted(chk);
      return;
    }

    const handle = this.view.handleId(e.target);
    if (handle) {
      this.reorderFrom = this.view.indexOfId(handle);
      this.view.el.setPointerCapture(e.pointerId);
      this.view.el.classList.add('dragging');
      this.view.setDragging(handle);
      this.view.showInsertLine(this.view.gapAtClientY(e.clientY));
      return;
    }

    const h = this.hit(e);
    if (!h) return;
    const doc = this.host.doc();
    let anchor = h.offset;
    if (e.shiftKey && h.labelId === doc.sel.labelId) {
      const inp = this.input;
      anchor = inp.selectionDirection === 'backward' ? (inp.selectionEnd ?? 0) : (inp.selectionStart ?? 0);
    }
    this.host.select(selection(h.labelId, anchor, h.offset));
    this.syncDirection(anchor, h.offset);
    this.dragAnchor = anchor;
    this.view.el.setPointerCapture(e.pointerId);
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.reorderFrom !== null) {
      this.view.showInsertLine(this.view.gapAtClientY(e.clientY));
      return;
    }
    if (this.dragAnchor === null || !(e.buttons & 1)) return;
    const doc = this.host.doc();
    const off = this.offsetAt(doc.sel.labelId, this.view.indexOfId(doc.sel.labelId), e);
    this.host.select(selection(doc.sel.labelId, this.dragAnchor, off));
    this.syncDirection(this.dragAnchor, off);
  }

  private onPointerUp(e: PointerEvent): void {
    const pending = this.pendingDelete;
    this.pendingDelete = null;
    if (pending && e.button === 0 && this.view.deleteId(e.target) === pending) {
      this.host.deleteLabel(pending);
      return;
    }
    if (this.reorderFrom !== null) {
      const from = this.reorderFrom;
      const gap = this.view.gapAtClientY(e.clientY);
      this.endDrags();
      const to = gap > from ? gap - 1 : gap;
      if (to !== from) this.host.reorder(from, to);
      return;
    }
    this.endDrags();
  }

  private endDrags(): void {
    const selecting = this.dragAnchor !== null;
    this.pendingDelete = null;
    this.dragAnchor = null;
    if (selecting) this.draw(); // a mouse selection ends: the pop-up may show now
    this.reorderFrom = null;
    this.view.showInsertLine(null);
    this.view.el.classList.remove('dragging');
    this.view.setDragging(null);
  }

  /** Double-click selects a word, triple-click the whole label. */
  private onClick(e: MouseEvent): void {
    if (e.button !== 0 || e.detail < 2 || this.view.handleId(e.target) || this.view.deleteId(e.target) || this.view.chkId(e.target)) return;
    // (the copies are inside the handle, so handleId covers them)
    const doc = this.host.doc();
    const text = this.input.value;
    if (e.detail === 2) {
      const h = this.hit(e);
      if (!h || h.labelId !== doc.sel.labelId) return;
      const [a, b] = wordRange(text, h.offset);
      this.host.select({ labelId: doc.sel.labelId, start: a, end: b });
    } else {
      this.host.select({ labelId: doc.sel.labelId, start: 0, end: text.length });
    }
  }

  /** Keep the input's selection direction so Shift+arrows extend from the anchor. */
  private syncDirection(anchor: number, focus: number): void {
    const inp = this.input;
    if (focus < anchor) inp.setSelectionRange(focus, anchor, 'backward');
    else inp.setSelectionRange(anchor, focus, 'forward');
    this.draw();
  }
}

function selection(labelId: string, a: number, b: number): Selection {
  return { labelId, start: Math.min(a, b), end: Math.max(a, b) };
}

function sameSel(a: Selection, b: Selection): boolean {
  return a.labelId === b.labelId && a.start === b.start && a.end === b.end;
}

function caretXFor(r: RenderedLabel, offset: number): Dots {
  return r.caretX[boundaryIndex(r.boundaries, offset)];
}

/** The line of a caret offset in a rendered label (0 or 1). */
function lineFor(r: RenderedLabel, offset: number): number {
  return r.caretLine[boundaryIndex(r.boundaries, offset)] ?? 0;
}
