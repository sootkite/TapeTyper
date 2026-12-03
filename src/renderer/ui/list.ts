// SPDX-License-Identifier: GPL-3.0-or-later
// The list area (plan sections 4 and 6.7). One row per
// label, stacked vertically. Every label is shown at one row height whatever the tape
// (display.ts): enlarged dots stay squares, shrunk ones are averaged; the Dots view shows each
// dot as 4 × 4 device pixels. The left column is sticky (labels scroll sideways under it, it
// never moves) and has two lines per row: the row number (the drag handle: up/down cursor and
// a shade on hover; the six-dot grip was removed in v0.16.1), the checkmark and the delete
// button (a trash can); under the number the label's length, so it never scrolls out of view (v0.14.0), and after it the copies, "×3" (v0.15.0; "×1" only
// on hover and on the label with the caret; a click opens a menu with 1 to 10). The row with
// the caret has its number in the primary text colour; there is no band behind it (v0.14.0).
//
// Each row shows the whole tape (v0.29.0): the printed bitmap centred on a white strip as tall
// as the tape, the strip being the canvas's own padding, so the bitmap is drawn unchanged and the
// outline goes around the whole tape. Caret, selection, clicks and the pop-up use the printed
// part; a click in a white edge acts like one on the label at that x. The Dots view has no edges.
//
// All positions are computed in device pixels so the output stays sharp at 125/150% scaling.
// Only rows near the viewport own a canvas (code review v0.8.1, bug 8); the others keep their
// bitmap and get a canvas again when they scroll into view.

import type { Bitmap, Dots } from '../../shared/types.ts';
import {
  MAX_ROW_DEV,
  MIN_ROW_DEV,
  autoRowDev,
  displayScale,
  lengthText,
  tapeHeightDev,
  tapeScale,
  stepRowDev,
  visibleRange,
  zoomLabel,
  zoomStepNumber,
  ZOOM_STEP_COUNT,
  type ZoomState,
  type Box,
} from '../render/display.ts';
import { CANVAS_MAX_PX, dotsToMm, maxLabelDots } from '../render/geometry.ts';
import { ICON } from './icons.ts';

// Geometry in CSS px (number and length, checkmark, trash can, label). The left
// column is compact (plan section 12), with a wider gap before the trash can.
const PAD_LEFT = 6;
/** Row number and, under it, the length and the copies ("1.18 m · ×10"). */
const NUM_W = 78;
const CHK_W = 18;
const DEL_SIZE = 22;
const GAP = 2;
/** The gap between the checkmark and the trash can. */
const DEL_GAP = 8;
/** The sticky left column. */
export const GUTTER_W = PAD_LEFT + NUM_W + GAP + CHK_W + DEL_GAP + DEL_SIZE + 6;
/** Labels start here (content x). */
const LABEL_X = GUTTER_W + 6;
const PAD_TOP = 14;
/** "Add series…" (v0.20.0): its height, and the height of the two-line empty-list hint. */
const ADD_SERIES_H = 22;
const HINT_H = 36;
/** Space between two rows (26 in v0.13.x for the format bar under the current label). */
const ROW_GAP = 14;
/** Room after the longest label. */
const END_PAD = 24;
const SCROLL_MARGIN = 48;
/** Rows above and below the viewport that keep their canvas. */
const CANVAS_MARGIN_ROWS = 3;

export const EMPTY_HINT_1 = 'Type a label. Enter adds the next.';
export const EMPTY_HINT_2 = 'Drop a .txt or .csv file to import a list.';

interface Row {
  id: string;
  handle: HTMLDivElement;
  num: HTMLSpanElement;
  /** The length, under the number. */
  len: HTMLSpanElement;
  /** The copies after the length ("×3"); a click opens their menu. */
  cp: HTMLSpanElement;
  copies: number;
  chk: HTMLSpanElement;
  del: HTMLButtonElement;
  /** Only while the row is near the viewport. */
  canvas: HTMLCanvasElement | null;
  /** The label's bitmap, kept even without a canvas. */
  bitmap: Bitmap | null;
  drawn: { bitmap: Bitmap; scale: number; dpr: number; printed: boolean; edgeDev: number; edgeBottomDev: number } | null;
  printed: boolean;
  target: boolean;
  dragged: boolean;
  index: number;
  placed: { stripDev: number; dpr: number } | null;
}

export class ListView {
  readonly el: HTMLElement;
  /** Row height in device px (zoom control), unless the Dots view is on. */
  private rowDev = 64;
  private autoRow = true;
  private dotsView = false;
  private dpr = 1;
  private heightDots: Dots;
  /** The tape's width in mm, for its white edges (v0.29.0). */
  private tapeMm = 12;
  private rows = new Map<string, Row>();
  private order: string[] = [];
  private currentId = '';
  private readonly content = document.createElement('div');
  private readonly gutter = document.createElement('div');
  private readonly hint = document.createElement('div');
  /** Recent lists under the empty-list hint at a cold start (v0.32.0); empty when not shown. */
  private readonly recentBox = document.createElement('div');
  /** "Add series…" under the last label, on the empty list under the hint (v0.20.0). */
  readonly addSeriesBtn = document.createElement('button');
  private readonly insertLine = document.createElement('div');
  private readonly small = document.createElement('canvas');
  private readonly smallCtx: CanvasRenderingContext2D;
  /** Enlarged copy for scales above 1 that are not whole. */
  private readonly mid = document.createElement('canvas');
  private readonly midCtx: CanvasRenderingContext2D;
  private readonly pool: HTMLCanvasElement[] = [];
  private maxWidthDots = 0;
  private hintShown = false;
  private hoverId: string | null = null;
  private syncQueued = false;
  /** Height (CSS px) at the bottom of the list covered by the message panel. */
  bottomReserve = 0;
  /** Geometry of the last update, to keep the same rows in view when it changes. */
  private laidOut: { pitchDev: number; scale: number; dpr: number; topDev: number; xDev: number } | null = null;

  constructor(list: HTMLElement, private readonly dpi: number, heightDots: Dots) {
    this.el = list;
    this.heightDots = heightDots;
    const ctx = this.small.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.smallCtx = ctx;
    const mctx = this.mid.getContext('2d');
    if (!mctx) throw new Error('2D canvas unavailable');
    this.midCtx = mctx;
    this.content.className = 'list-content';
    this.gutter.className = 'gutter';
    this.gutter.style.width = `${GUTTER_W}px`;
    this.hint.className = 'empty-hint';
    this.hint.append(EMPTY_HINT_1, document.createElement('br'), EMPTY_HINT_2, this.recentBox);
    this.recentBox.className = 'recent-lists';
    this.recentBox.hidden = true;
    this.insertLine.className = 'insert-line';
    this.addSeriesBtn.type = 'button';
    this.addSeriesBtn.className = 'text-btn add-series';
    this.addSeriesBtn.textContent = 'Add series…';
    this.addSeriesBtn.title = 'Add numbered labels, such as Port 01 to Port 24';
    this.addSeriesBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.content.append(this.gutter, this.hint, this.addSeriesBtn, this.insertLine);
    list.append(this.content);
    this.dpr = window.devicePixelRatio || 1;
    this.rowDev = autoRowDev(this.dpr);
    // Hover shades the handle and shows the delete button of the row under the pointer.
    list.addEventListener('pointermove', (e) => this.setHover(this.rowIdAt(e.clientY)));
    list.addEventListener('pointerleave', () => this.setHover(null));
    // Rows that scroll into view get their canvas.
    list.addEventListener('scroll', () => {
      if (this.syncQueued) return;
      this.syncQueued = true;
      requestAnimationFrame(() => {
        this.syncQueued = false;
        this.syncVisible();
      });
    });
  }

  // -- geometry (device px) -------------------------------------------------------------

  /**
   * Device px per printer dot. One tape height (v0.33.0): every tape is as tall as 12 mm tape,
   * whose printed part is R; the Dots view shows each dot as 4 × 4 device px.
   */
  get scale(): number {
    return this.dotsView ? displayScale(this.rowDev, this.heightDots, true) : tapeScale(this.rowDev, this.tapeMm, this.dpi);
  }
  private get xDev(): number {
    return Math.round(LABEL_X * this.dpr);
  }
  private get topDev(): number {
    return Math.round(PAD_TOP * this.dpr);
  }
  /** Height of the printed part on screen: round(H × f), or 4 × H in the Dots view. */
  private get labelDev(): number {
    return Math.round(this.heightDots * this.scale);
  }
  /** The whole tape on screen: the same for every tape (v0.33.0); the printed part alone in the Dots view. */
  private get stripDev(): number {
    return this.dotsView ? this.labelDev : Math.round(tapeHeightDev(this.rowDev, this.dpi));
  }
  /** The tape's white edge above the printed part (v0.29.0); the edges share the rest of the tape. */
  private get edgeDev(): number {
    return Math.floor((this.stripDev - this.labelDev) / 2);
  }
  /** The white edge below: one device px more than above when the rest is odd. */
  private get edgeBottomDev(): number {
    return this.stripDev - this.labelDev - this.edgeDev;
  }
  private get gapDev(): number {
    return Math.round(ROW_GAP * this.dpr);
  }
  private get pitchDev(): number {
    return this.stripDev + this.gapDev;
  }
  /** Top of a row's tape (its upper white edge). */
  private rowTopDev(index: number): number {
    return this.topDev + index * this.pitchDev;
  }
  /** Top of a row's printed part. */
  private printTopDev(index: number): number {
    return this.rowTopDev(index) + this.edgeDev;
  }

  /** CSS px in the list's content of the left edge of dot column x. */
  cssX(dotX: number): number {
    return (this.xDev + dotX * this.scale) / this.dpr;
  }
  /** CSS px in the list's content of the top edge of dot row y in row `index` (printed part). */
  cssY(index: number, dotY: number): number {
    return (this.printTopDev(index) + dotY * this.scale) / this.dpr;
  }
  /** CSS px in the list's content of the whole tape of row `index`, its white edges included. */
  tapeCss(index: number): { top: number; bottom: number } {
    const top = this.rowTopDev(index);
    return { top: top / this.dpr, bottom: (top + this.stripDev) / this.dpr };
  }
  cssLen(devPx: number): number {
    return devPx / this.dpr;
  }

  private contentDev(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    return {
      x: (clientX - r.left + this.el.scrollLeft) * this.dpr,
      y: (clientY - r.top + this.el.scrollTop) * this.dpr,
    };
  }

  /** Pointer -> dots from a label's left edge (same for every row). */
  dotsAtClientX(clientX: number): number {
    return (this.contentDev(clientX, 0).x - this.xDev) / this.scale;
  }

  /** Pointer -> dot row inside row `index`'s printed part (may be outside it, in an edge). */
  dotsAtClientY(index: number, clientY: number): number {
    return (this.contentDev(0, clientY).y - this.printTopDev(index)) / this.scale;
  }

  /** Pointer -> row index (clamped to the list). */
  rowAtClientY(clientY: number): number {
    const y = this.contentDev(0, clientY).y - this.topDev;
    const i = Math.floor((y + this.gapDev / 2) / this.pitchDev);
    return Math.max(0, Math.min(this.order.length - 1, i));
  }

  /** Row id whose band (label plus half the gaps around it) is under the pointer, if any. */
  rowIdAt(clientY: number): string | null {
    const y = this.contentDev(0, clientY).y - this.topDev + this.gapDev / 2;
    if (y < 0) return null;
    const i = Math.floor(y / this.pitchDev);
    return i < this.order.length ? this.order[i] : null;
  }

  /** Pointer -> insertion gap 0..n for drag reorder. */
  gapAtClientY(clientY: number): number {
    const y = this.contentDev(0, clientY).y - this.topDev;
    const i = Math.floor(y / this.pitchDev);
    const within = y - i * this.pitchDev;
    const gap = within < this.stripDev / 2 ? i : i + 1;
    return Math.max(0, Math.min(this.order.length, gap));
  }

  private range(): [number, number] {
    return visibleRange(this.el.scrollTop * this.dpr, this.el.clientHeight * this.dpr, this.topDev, this.pitchDev, this.order.length, 0);
  }

  /** Row ids in the viewport, in order. */
  visibleIds(): string[] {
    const [first, last] = this.range();
    return this.order.slice(first, last + 1);
  }

  // -- zoom (row height) and Dots view -------------------------------------------------------

  /** Device pixel ratio and the automatic row height; true if anything changed. */
  updateZoom(): boolean {
    const dpr = window.devicePixelRatio || 1;
    const before = { row: this.rowDev, dpr: this.dpr };
    this.dpr = dpr;
    if (this.autoRow) this.rowDev = autoRowDev(dpr);
    return before.row !== this.rowDev || before.dpr !== dpr;
  }

  /**
   * Zoom control, Ctrl+wheel, Ctrl+- and Ctrl++: the next row height up or down. Landing on
   * the standard height again counts as standard ("Zoom", not "Reset").
   */
  stepZoom(delta: number): void {
    if (this.dotsView) return;
    this.rowDev = stepRowDev(this.rowDev, delta);
    this.autoRow = this.rowDev === autoRowDev(this.dpr);
  }

  /** Back to the standard row height (Reset, Ctrl+0). */
  resetZoom(): void {
    this.autoRow = true;
  }

  setDotsView(on: boolean): void {
    this.dotsView = on;
  }

  /** For the bar: the zoom value and what can be pressed. */
  zoomState(): ZoomState {
    return {
      text: zoomLabel(this.autoRow),
      step: zoomStepNumber(this.rowDev),
      steps: ZOOM_STEP_COUNT,
      standardStep: zoomStepNumber(autoRowDev(this.dpr)),
      auto: this.autoRow,
      canOut: !this.dotsView && this.rowDev > MIN_ROW_DEV,
      canIn: !this.dotsView && this.rowDev < MAX_ROW_DEV,
      dots: this.dotsView,
    };
  }

  /** The printable height H and the tape's width in mm (its white edges, v0.29.0). */
  setHeight(heightDots: Dots, tapeMm: number = this.tapeMm): void {
    this.heightDots = heightDots;
    this.tapeMm = tapeMm;
  }

  // -- rows -------------------------------------------------------------------------------

  private makeRow(id: string): Row {
    const handle = document.createElement('div');
    handle.className = 'row-handle';
    handle.dataset.id = id;
    handle.title = 'Drag to move this label';
    const num = document.createElement('span');
    num.className = 'row-num';
    const len = document.createElement('span');
    len.className = 'row-len';
    len.title = 'Length of this label on the tape';
    const cp = document.createElement('span');
    cp.className = 'row-cp';
    cp.dataset.id = id;
    cp.title = 'Copies of this label';
    cp.setAttribute('role', 'button');
    const sub = document.createElement('span');
    sub.className = 'row-sub';
    sub.append(len, cp);
    const lines = document.createElement('span');
    lines.className = 'row-lines';
    lines.append(num, sub);
    handle.append(lines);
    const chk = document.createElement('span');
    chk.className = 'row-chk';
    chk.dataset.id = id;
    chk.title = 'Click to mark it as printed';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'row-del';
    del.dataset.id = id;
    del.title = 'Delete label';
    del.setAttribute('aria-label', 'Delete label');
    del.innerHTML = ICON.trash;
    this.gutter.append(handle, chk, del);
    return {
      id, handle, num, len, cp, copies: -1, chk, del, canvas: null, bitmap: null, drawn: null,
      printed: false, target: false, dragged: false, index: -1, placed: null,
    };
  }

  private removeRow(row: Row): void {
    row.handle.remove();
    row.chk.remove();
    row.del.remove();
    this.releaseCanvas(row);
  }

  private releaseCanvas(row: Row): void {
    if (!row.canvas) return;
    row.canvas.remove();
    row.canvas.className = 'label';
    this.pool.push(row.canvas);
    row.canvas = null;
    row.drawn = null;
  }

  private canvasFor(row: Row): HTMLCanvasElement {
    if (!row.canvas) {
      const cv = this.pool.pop() ?? document.createElement('canvas');
      cv.className = 'label';
      cv.style.visibility = 'hidden';
      this.content.append(cv);
      row.canvas = cv;
      row.drawn = null;
    }
    const cv = row.canvas;
    cv.dataset.id = row.id;
    cv.classList.toggle('target', row.target);
    cv.classList.toggle('dragged', row.dragged);
    return cv;
  }

  /** Checkmark and dimmed drawing for a printed label (plan section 8). */
  private setPrinted(row: Row, printed: boolean): void {
    if (row.printed === printed && row.chk.classList.contains('on') === printed) return;
    row.printed = printed;
    row.chk.innerHTML = printed ? ICON.check : '';
    row.chk.classList.toggle('on', printed);
    row.chk.title = printed ? 'Printed. Click to mark it as not printed.' : 'Click to mark it as printed';
  }

  /** Delete button visibility (hover, or the label with the caret), the hover shade, the dark number. */
  private placeDel(row: Row): void {
    // While the right-click menu is open only its label shows the trash can and "×1"; the
    // caret's row shows them again when the menu closes (v0.19.0, one current label).
    const t = this.targetId;
    const near = t !== null ? row.id === t : row.id === this.currentId || row.id === this.hoverId;
    const show = !this.hintShown && !!row.bitmap && near;
    row.del.classList.toggle('show', show);
    row.handle.classList.toggle('hot', t !== null ? row.id === t : row.id === this.hoverId);
    row.handle.classList.toggle('current', row.id === this.currentId);
    row.handle.classList.toggle('quiet', t !== null && row.id !== t);
  }

  private setHover(id: string | null): void {
    if (id === this.hoverId) return;
    const before = this.hoverId ? this.rows.get(this.hoverId) : undefined;
    this.hoverId = id;
    if (before) this.placeDel(before);
    const now = id ? this.rows.get(id) : undefined;
    if (now) this.placeDel(now);
  }

  /** Positions of the left column and the canvas of one row. */
  private placeRow(row: Row, index: number): void {
    const dpr = this.dpr;
    // The left column spans the whole tape, so it keeps its place relative to the row.
    const labelCss = this.stripDev / dpr;
    const top = this.rowTopDev(index) / dpr;
    row.num.textContent = String(index + 1);
    const h = row.handle.style;
    h.top = `${top}px`;
    h.left = `${PAD_LEFT}px`;
    h.width = `${NUM_W}px`;
    h.height = `${labelCss}px`;
    row.chk.style.top = `${top + labelCss / 2 - 9}px`;
    row.chk.style.left = `${PAD_LEFT + NUM_W + GAP}px`;
    row.del.style.top = `${top + labelCss / 2 - DEL_SIZE / 2}px`;
    row.del.style.left = `${PAD_LEFT + NUM_W + GAP + CHK_W + DEL_GAP}px`;
    // The canvas moves with its row: draw() skips an unchanged bitmap, so after a delete or a
    // reorder the rows below would keep their old place (hand test v0.14.0).
    if (row.canvas) row.canvas.style.top = `${top}px`;
    row.index = index;
    row.placed = { stripDev: this.stripDev, dpr };
  }

  /** "×N" after the length (v0.15.0); 0 = none (a blank label). */
  private setCopies(row: Row, n: number): void {
    if (row.copies === n) return;
    row.copies = n;
    row.cp.textContent = n > 0 ? `×${n}` : '';
    row.cp.classList.toggle('many', n > 1);
  }

  /** The Length setting's fixed length in dots, or null (v0.16.0). */
  private fixedDots: number | null = null;

  /** Length "Fixed": a label longer than it shows its length red (it still prints). */
  setFixedLength(dots: number | null): void {
    if (dots === this.fixedDots) return;
    this.fixedDots = dots;
    for (const row of this.rows.values()) this.placeLen(row);
  }

  /**
   * The length under the row number (plan section 4): "52 mm", "1.18 m"; red over 1 m, and
   * with Length "Fixed" red when the label needs more than that (v0.16.0).
   */
  private placeLen(row: Row): void {
    const b = row.bitmap;
    const text = b ? lengthText(dotsToMm(b.width, this.dpi)) : '';
    if (row.len.textContent !== text) row.len.textContent = text;
    const over = !!b && (b.width > maxLabelDots(this.dpi) || (this.fixedDots !== null && b.width > this.fixedDots));
    row.len.classList.toggle('over', over);
  }

  /**
   * Sync the rows with the list: create/remove/position rows, keep each row's bitmap, and draw
   * the rows near the viewport. Rows whose bitmap is not rendered yet stay empty until drawRow.
   */
  update(
    ids: readonly string[],
    currentId: string,
    bitmapOf: (id: string) => Bitmap | undefined,
    showHint: boolean,
    printedOf: (id: string) => boolean = () => false,
    copiesOf: (id: string) => number = () => 1,
  ): void {
    this.order = ids.slice();
    const prevCurrent = this.currentId;
    this.currentId = currentId;
    this.hintShown = showHint;
    if (this.hoverId && !ids.includes(this.hoverId)) this.hoverId = null;
    const keep = new Set(ids);
    for (const [id, row] of this.rows) {
      if (!keep.has(id)) {
        this.removeRow(row);
        this.rows.delete(id);
      }
    }
    // The point of the content at the top left of the viewport, in rows and dots of the last
    // layout: when the row height or the scale changes (zoom, Dots, tape in the Dots view,
    // Windows scaling), the same rows stay in view instead of the list jumping.
    const was = this.laidOut;
    const anchorRow = was ? (this.el.scrollTop * was.dpr - was.topDev) / was.pitchDev : 0;
    const anchorDot = was ? (this.el.scrollLeft * was.dpr - was.xDev) / was.scale : 0;
    this.updateZoom();
    let maxW = 0;
    ids.forEach((id, index) => {
      let row = this.rows.get(id);
      if (!row) {
        row = this.makeRow(id);
        this.rows.set(id, row);
      }
      const p = row.placed;
      const moved = row.index !== index || p?.stripDev !== this.stripDev || p?.dpr !== this.dpr;
      if (moved) this.placeRow(row, index);
      this.setPrinted(row, printedOf(id));
      this.setCopies(row, copiesOf(id));
      const bmp = bitmapOf(id);
      if (bmp) row.bitmap = bmp;
      if (moved || bmp) this.placeLen(row);
      if (moved || bmp || id === currentId || id === prevCurrent) this.placeDel(row);
      maxW = Math.max(maxW, row.bitmap?.width ?? 0);
    });
    this.maxWidthDots = maxW;
    this.sizeContent();
    if (was && (was.pitchDev !== this.pitchDev || was.scale !== this.scale || was.dpr !== this.dpr)) {
      if (this.el.scrollTop > 0) this.el.scrollTop = Math.max(0, (this.topDev + anchorRow * this.pitchDev) / this.dpr);
      if (this.el.scrollLeft > 0) this.el.scrollLeft = Math.max(0, (this.xDev + anchorDot * this.scale) / this.dpr);
    }
    this.laidOut = { pitchDev: this.pitchDev, scale: this.scale, dpr: this.dpr, topDev: this.topDev, xDev: this.xDev };
    this.syncVisible();
    this.placeHint();
  }

  /** Give canvases to the rows near the viewport (and draw them); take them from the others. */
  private syncVisible(): void {
    const [first, last] = visibleRange(
      this.el.scrollTop * this.dpr, this.el.clientHeight * this.dpr, this.topDev, this.pitchDev,
      this.order.length, CANVAS_MARGIN_ROWS,
    );
    for (const row of this.rows.values()) {
      if (row.index < first || row.index > last) this.releaseCanvas(row);
      else if (row.bitmap) this.draw(row, row.bitmap);
    }
  }

  /** Show or hide the empty-list hint without a full update. */
  setHint(show: boolean): void {
    if (show === this.hintShown) return;
    this.hintShown = show;
    this.placeHint();
    this.sizeContent();
    const cur = this.rows.get(this.currentId);
    if (cur) this.placeDel(cur);
  }

  /** Draw one row (after typing, or after background rendering finished). */
  drawRow(id: string, bmp: Bitmap, printed?: boolean): void {
    const row = this.rows.get(id);
    if (!row) return;
    if (printed !== undefined) this.setPrinted(row, printed);
    row.bitmap = bmp;
    const [first, last] = visibleRange(
      this.el.scrollTop * this.dpr, this.el.clientHeight * this.dpr, this.topDev, this.pitchDev,
      this.order.length, CANVAS_MARGIN_ROWS,
    );
    if (row.index >= first && row.index <= last) this.draw(row, bmp);
    this.placeDel(row);
    this.placeLen(row);
    if (bmp.width > this.maxWidthDots) {
      this.maxWidthDots = bmp.width;
      this.sizeContent();
    }
  }

  private draw(row: Row, bmp: Bitmap): void {
    const f = this.scale;
    const dpr = this.dpr;
    const d = row.drawn;
    const printed = row.printed;
    const edge = this.edgeDev;
    const edgeBottom = this.edgeBottomDev;
    if (row.canvas && d && d.bitmap === bmp && d.scale === f && d.dpr === dpr && d.printed === printed && d.edgeDev === edge && d.edgeBottomDev === edgeBottom) return;
    const cv = this.canvasFor(row);
    // A label over 1 m (it cannot be printed): the part past 1 m is drawn grey and the 1 m
    // point is marked red, so the whole text stays visible (code review v0.8.1, bug 1).
    const cut = maxLabelDots(this.dpi);
    const tooLong = bmp.width > cut;
    cv.classList.toggle('too-long', tooLong);
    // Printed labels are drawn dimmed (grey ink); the bitmap itself is unchanged.
    const inkV = printed ? 0x8a : 0x00;
    const overV = 0xb4; // past 1 m
    const { width: L, height: H } = bmp;
    const ctx = Number.isInteger(f) ? this.drawWhole(cv, bmp, f, inkV, overV, cut) : this.drawAveraged(cv, bmp, f, inkV, overV, cut);
    if (!ctx) return;
    if (tooLong) {
      const k = cv.width / L;
      ctx.fillStyle = '#a32d2d';
      ctx.fillRect(Math.round(cut * k) - Math.max(1, Math.round(k)), 0, Math.max(2, Math.round(k * 2)), cv.height);
    }
    cv.style.left = `${this.xDev / dpr}px`;
    cv.style.top = `${this.rowTopDev(row.index) / dpr}px`;
    // The tape's white edges are the canvas's padding (box-sizing: border-box, so the height
    // holds them too). Whole device px, as the canvas is drawn: since one tape height (v0.33.0)
    // H × f is not whole on 6, 9 and 18 mm tape (bug hunt after v0.34.0).
    cv.style.width = `${Math.round(L * f) / dpr}px`;
    cv.style.height = `${(Math.round(H * f) + edge + edgeBottom) / dpr}px`;
    cv.style.padding = edge || edgeBottom ? `${edge / dpr}px 0 ${edgeBottom / dpr}px` : '';
    cv.style.visibility = 'visible';
    row.drawn = { bitmap: bmp, scale: f, dpr, printed, edgeDev: edge, edgeBottomDev: edgeBottom };
  }

  /** The bitmap as pixels (white, ink, grey past 1 m) on the 1× canvas `small`. */
  private fillSmall(bmp: Bitmap, inkV: number, overV: number, cut: number): void {
    const { width: L, height: H, px } = bmp;
    if (this.small.width !== L || this.small.height !== H) {
      this.small.width = L;
      this.small.height = H;
    }
    const img = this.smallCtx.createImageData(L, H);
    const u32 = new Uint32Array(img.data.buffer);
    const ink = 0xff000000 | (inkV << 16) | (inkV << 8) | inkV;
    const over = 0xff000000 | (overV << 16) | (overV << 8) | overV;
    const tooLong = L > cut;
    for (let i = 0; i < px.length; i++) u32[i] = px[i] ? (tooLong && i % L >= cut ? over : ink) : 0xffffffff;
    this.smallCtx.putImageData(img, 0, 0);
  }

  /** Whole scale: each dot an f × f square, drawn by the canvas (nearest-neighbour). */
  private drawWhole(cv: HTMLCanvasElement, bmp: Bitmap, f: number, inkV: number, overV: number, cut: number): CanvasRenderingContext2D | null {
    const { width: L, height: H } = bmp;
    this.fillSmall(bmp, inkV, overV, cut);
    // A canvas side may not exceed Chromium's limit: a very long label is drawn at a smaller
    // whole scale and stretched by CSS to its place.
    const cs = Math.max(1, Math.min(f, Math.floor(CANVAS_MAX_PX / L)));
    if (cv.width !== L * cs || cv.height !== H * cs) {
      cv.width = L * cs;
      cv.height = H * cs;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.small, 0, 0, L * cs, H * cs);
    return ctx;
  }

  /**
   * Other scales (plan section 6, step 7): above 1, enlarge by ceil(f) without smoothing,
   * then shrink to the row height with averaging; below 1, shrink with averaging. Done by the
   * canvas (fast); `inkCoverage` in display.ts is the same rule in plain code, which
   * `npm run check:app` compares this drawing against.
   */
  private drawAveraged(cv: HTMLCanvasElement, bmp: Bitmap, f: number, inkV: number, overV: number, cut: number): CanvasRenderingContext2D | null {
    const { width: L, height: H } = bmp;
    this.fillSmall(bmp, inkV, overV, cut);
    const outW = Math.max(1, Math.min(CANVAS_MAX_PX, Math.round(L * f)));
    const outH = Math.max(1, Math.round(H * f));
    let src: HTMLCanvasElement = this.small;
    if (f > 1) {
      const k = Math.max(1, Math.min(Math.ceil(f), Math.floor(CANVAS_MAX_PX / L)));
      if (this.mid.width !== L * k || this.mid.height !== H * k) {
        this.mid.width = L * k;
        this.mid.height = H * k;
      }
      this.midCtx.imageSmoothingEnabled = false;
      this.midCtx.drawImage(this.small, 0, 0, L * k, H * k);
      src = this.mid;
    }
    if (cv.width !== outW || cv.height !== outH) {
      cv.width = outW;
      cv.height = outH;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, outW, outH);
    return ctx;
  }

  /** The content's size (scroll extent) and the left column's height. */
  private sizeContent(): void {
    const dpr = this.dpr;
    const width = Math.max(this.el.clientWidth, (this.xDev + this.maxWidthDots * this.scale) / dpr + END_PAD);
    // The rows, then "Add series…" (v0.20.0) under the last label or under the hint.
    const rows = this.addSeriesTop() + ADD_SERIES_H + PAD_TOP;
    const height = rows + (rows > this.el.clientHeight ? this.bottomReserve : 0);
    this.content.style.width = `${width}px`;
    this.content.style.height = `${height}px`;
    this.gutter.style.height = `${height}px`;
  }

  private placeHint(): void {
    this.hint.style.display = this.hintShown ? 'block' : 'none';
    if (this.hintShown) {
      this.hint.style.left = `${this.xDev / this.dpr}px`;
      this.hint.style.top = `${this.hintTop()}px`;
    }
    this.addSeriesBtn.style.left = `${this.xDev / this.dpr}px`;
    this.addSeriesBtn.style.top = `${this.addSeriesTop()}px`;
  }

  private hintTop(): number {
    return (this.rowTopDev(0) + this.stripDev) / this.dpr + 8;
  }

  /** Top of "Add series…" (CSS px in the content): under the last label, or under the hint. */
  private addSeriesTop(): number {
    if (this.hintShown) return this.hintTop() + (this.hint.offsetHeight || HINT_H) + 8;
    return (this.rowTopDev(Math.max(this.order.length, 1)) - this.gapDev) / this.dpr + 6;
  }

  /** The target is "Add series…" or a recent list under the hint: buttons of their own. */
  isListButton(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest('.add-series, .recent-lists button');
  }

  /**
   * The recent lists under the empty-list hint at a cold start (v0.32.0): the caption and the
   * names as quiet text buttons; null removes them.
   */
  setRecent(items: readonly { name: string; path: string }[] | null, pick: (path: string) => void = () => undefined): void {
    this.recentBox.hidden = !items?.length;
    if (!items?.length) {
      this.recentBox.replaceChildren();
    } else {
      const cap = document.createElement('div');
      cap.className = 'recent-caption';
      cap.textContent = 'Recent lists';
      const names = document.createElement('div');
      names.className = 'recent-names';
      items.forEach((r, i) => {
        if (i) names.append(' · ');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'text-btn';
        b.textContent = r.name;
        b.title = r.path;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => pick(r.path));
        names.append(b);
      });
      this.recentBox.replaceChildren(cap, names);
    }
    this.placeHint();
    this.sizeContent();
  }

  /** Drag reorder: show the insertion line at a gap, or hide it. */
  showInsertLine(gap: number | null): void {
    if (gap === null) {
      this.insertLine.style.display = 'none';
      return;
    }
    const y = (this.rowTopDev(gap) - this.gapDev / 2) / this.dpr;
    this.insertLine.style.display = 'block';
    this.insertLine.style.top = `${y - 1}px`;
    this.insertLine.style.left = `${this.el.scrollLeft + PAD_LEFT}px`;
    this.insertLine.style.width = `${this.el.clientWidth - 2 * PAD_LEFT}px`;
  }

  /** Row id of the drag handle the target is in, if any. */
  handleId(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    return (target.closest('.row-handle') as HTMLElement | null)?.dataset.id ?? null;
  }

  /** Row id of the copies ("×N") the target is in, if any. */
  copiesId(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    const el = target.closest('.row-cp') as HTMLElement | null;
    return el && el.textContent ? el.dataset.id ?? null : null;
  }

  /** Where the copies menu opens: under the "×N" of a row (client px). */
  copiesAnchor(id: string): { x: number; y: number } | null {
    const cp = this.rows.get(id)?.cp;
    if (!cp) return null;
    const r = cp.getBoundingClientRect();
    return { x: r.left - 8, y: r.bottom + 4 };
  }

  /** Row id of the delete button the target is in, if any. */
  deleteId(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    return (target.closest('.row-del') as HTMLElement | null)?.dataset.id ?? null;
  }

  /** Row id of the checkmark slot the target is in, if any (click toggles the mark). */
  chkId(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    return (target.closest('.row-chk') as HTMLElement | null)?.dataset.id ?? null;
  }

  /** Outline the label a right-click menu acts on (null: none). */
  setTarget(id: string | null): void {
    this.targetId = id;
    for (const row of this.rows.values()) {
      row.target = row.id === id;
      row.canvas?.classList.toggle('target', row.target);
      this.placeDel(row);
    }
  }
  /** The label the right-click menu acts on, while it is open. */
  private targetId: string | null = null;

  /** Mark the row being dragged: its handle stays shaded and its label is dimmed. */
  setDragging(id: string | null): void {
    for (const row of this.rows.values()) {
      row.dragged = row.id === id;
      row.handle.classList.toggle('dragged', row.dragged);
      row.canvas?.classList.toggle('dragged', row.dragged);
    }
  }

  /**
   * The visible part of the list next to the left column, in content CSS px, less a small
   * margin and the message panel at the bottom: the selection pop-up stays inside it.
   */
  viewBox(margin = 4): Box {
    const el = this.el;
    return {
      left: el.scrollLeft + GUTTER_W + margin,
      right: el.scrollLeft + el.clientWidth - margin,
      top: el.scrollTop + margin,
      bottom: el.scrollTop + el.clientHeight - this.bottomReserve - margin,
    };
  }

  indexOfId(id: string): number {
    return this.order.indexOf(id);
  }

  /**
   * The message panel covers the bottom of the list: if the row (content CSS px) is at least
   * partly on screen and now under the panel, scroll just enough to show it above the panel.
   */
  keepRowClear(cssTop: number, cssBottom: number): void {
    const el = this.el;
    const viewBottom = el.scrollTop + el.clientHeight;
    if (cssBottom < el.scrollTop || cssTop > viewBottom) return;
    if (cssBottom + ROW_GAP + this.bottomReserve > viewBottom) {
      el.scrollTop = cssBottom + ROW_GAP + this.bottomReserve - el.clientHeight;
    }
  }

  /**
   * Scroll so a box (content CSS px) is visible next to the left column; horizontal jumps land
   * a quarter in. When the whole label (up to `labelRight`) fits into the list, the sideways
   * scroll returns to the start instead (plan section 4).
   */
  keepInView(cssX: number, cssTop: number, cssBottom: number, labelRight?: number): void {
    const el = this.el;
    const jump = (el.clientWidth - LABEL_X) / 4;
    if (labelRight !== undefined && labelRight + SCROLL_MARGIN <= el.clientWidth) {
      el.scrollLeft = 0;
    } else if (cssX < el.scrollLeft + LABEL_X + SCROLL_MARGIN) {
      el.scrollLeft = Math.max(0, cssX - LABEL_X - jump);
    } else if (cssX > el.scrollLeft + el.clientWidth - SCROLL_MARGIN) {
      el.scrollLeft = cssX - el.clientWidth + jump;
    }
    if (cssTop < el.scrollTop) {
      el.scrollTop = Math.max(0, cssTop - PAD_TOP);
    } else if (cssBottom + ROW_GAP + this.bottomReserve > el.scrollTop + el.clientHeight) {
      el.scrollTop = cssBottom + ROW_GAP + this.bottomReserve - el.clientHeight;
    }
  }
}
