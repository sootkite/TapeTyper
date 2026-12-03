// SPDX-License-Identifier: GPL-3.0-or-later
// App controller: the document, undo history, render cache and the views. Every command goes
// through apply(): record an undo step, swap the snapshot, re-render what changed, redraw.

import type { ImportResult } from '../../shared/api.ts';
import { type Align, type Bitmap, type Label, type PrinterState, type Settings, type SizeSetting, type StyleOverride } from '../../shared/types.ts';
import { MAX_LABELS, PRINT_DPI } from '../../shared/settings.ts';
import { FRAME_MM, LETTER_SPACING_EM, TAPE_DOTS_180, dotsToMm, frameLineDots, maxLabelDots, mmToDots, sizeNowPt, stepSize } from '../render/geometry.ts';
import { lineCount } from '../render/caret.ts';
import { capHeightMm } from '../render/display.ts';
import { boldWeight } from '../render/style.ts';
import { buttonState, patchFor, type LabelKey, type StyleButton } from '../spans.ts';
import { SelectionPopup } from './popup.ts';
import { capAscent100, fitFor, fitLines, largestPtFor, withOwnSize, lengthBaseKey, naturalLength, paramsKey, type RenderParams, type RenderedLabel } from '../render/rasterize.ts';
import { RenderCache, Scheduler } from '../render/scheduler.ts';
import { MAX_INK_SHARE, inkShare, strip } from '../render/strip.ts';
import { MAX_LABEL_MM } from '../render/geometry.ts';
import { ALL_PRINTED_MESSAGE, SETTINGS_REPRINT_MESSAGE, printAskWords, printMenuWords, printResultText, recentLabel } from '../wording.ts';
import { seriesResultText } from '../series.ts';
import { SeriesDialog } from './seriesdialog.ts';
import { ALIGN_DEFS, ALIGN_NO_EFFECT_LABEL } from './aligndefs.ts';
import { HelpDialog } from './helpdialog.ts';
import { PrintAskDialog } from './printask.ts';
import {
  History,
  afterJob,
  defaultAction,
  importLines,
  pasteLines,
  roomFor,
  duplicateLabel,
  setLabelSize,
  isPrinted,
  jobFor,
  jobPieces,
  nonEmptyCount,
  printedCount,
  prunePrinted,
  removePrinted,
  togglePrinted,
  type JobKind,
  backspaceAtStart,
  clearList,
  deleteAtEnd,
  deleteLabel,
  docFromSaved,
  isBlank,
  isEmptyList,
  moveCurrent,
  paste,
  reorder,
  setSelection,
  setSettings,
  setText,
  split,
  sigOf,
  clearFormatting,
  keyOf,
  setLabelAlign,
  clearAllFormatting,
  currentIndex,
  formattedCount,
  copiesOf,
  perCopy,
  pieceCount,
  setCopies,
  MAX_COPIES,
  setRangeStyle,
  textOf,
  ASK_LONG_MM,
  type Selection,
  type Snapshot,
} from '../state.ts';
import { Editor, type EditorHost } from './editor.ts';
import type { FontChoice } from './fonts.ts';
import { ListView } from './list.ts';
import { SettingsPanel, sizeValueText, type PanelHost, type SizeView } from './panel.ts';
import type { MenuStepper } from './menu.ts';
import type { OpenedList, RecentList } from '../../shared/api.ts';
import type { FontSetting, ListFile } from '../../shared/types.ts';
import { StatusBar, type MenuItem } from './statusbar.ts';

/** Fixed at 180 dpi (PT-D410, plan section 2); the DPI the printer reports is not used. */
export const DPI = PRINT_DPI;

/** Segoe UI Semibold: the default until v0.16.4, now the default if DIN Dortmund is missing. */
export const FALLBACK_FONT = { family: 'Segoe UI', weight: 600 } as const;

/**
 * Render params for the settings. The tape is the printer's while it reports one, else the
 * setting (plan section 2; code review v0.8.1, bug 4). Label height comes from the tape-height
 * cache (learned from `ptouch info`, seeded with tape.rs), never computed from mm.
 */
export function paramsFor(settings: Settings, tapeDots: Record<string, number> = {}, printerTapeMm?: number): RenderParams {
  const mm = printerTapeMm ?? settings.tapeMm;
  return {
    font: settings.font,
    size: settings.size,
    heightDots: tapeDots[`${DPI}:${mm}`] ?? TAPE_DOTS_180[mm] ?? TAPE_DOTS_180[18],
    dpi: DPI,
    style: settings.style,
    frame: settings.frame === 'none' ? undefined : frameLineDots(FRAME_MM[settings.frame], DPI),
    frameRound: settings.frame !== 'none' && settings.frameRound,
    marginMm: settings.marginMm,
    align: settings.align,
    cutMarks: settings.cutMarks,
    letterSpacing: LETTER_SPACING_EM[settings.letterSpacing],
  };
}

/** Rows rendered synchronously on a structural change before the rest goes to the scheduler. */
const SYNC_RENDER_LIMIT = 12;

export interface RenderTiming {
  raster: number;
  display: number;
}

export interface AppOptions {
  /** The list to show (v0.32.0): the Scratchpad, or the file TapeTyper was started with. */
  list: OpenedList;
  recent: RecentList[];
  tapeDots: Record<string, number>;
  /** tapetyper.json can be written (the learned tape heights); each list says its own. */
  canSave: boolean;
  fonts: FontChoice[];
  /** A font the list asks for that is missing: the fallback and the notice; null when it is there. */
  fontCheck?: (font: FontSetting) => { font: FontSetting; notice: string } | null;
  /** Shown in the sheet "Keys and about" (v0.22.0). */
  version: string;
}

export class App implements EditorHost, PanelHost {
  private d: Snapshot;
  /** Printed marks and learned tape heights: saved, not part of undo (plan section 8). */
  private printed: Record<string, string>;
  private tapeDots: Record<string, number>;
  /** Last printer state from the main process. */
  printer: PrinterState = { phase: 'checking', selector: [], message: 'Checking printer…' };
  /** A Print is under way (from the click until ptouch has ended). */
  private printing = false;
  private printTimer: ReturnType<typeof setInterval> | null = null;
  /** The open list's changes are saved: per list (bug hunt after v0.34.0, was once at start). */
  private canSave: boolean;
  /** tapetyper.json can be written. */
  private readonly appCanSave: boolean;
  /** A list file from a second launch while a dialog is open or a print runs: opened after. */
  private queuedList: string | null = null;
  private shownSettings: Settings;
  private shownPrinterTape: number | undefined;
  private shownSize = '';
  /** Installed fonts (for the bold weight rule). */
  private fonts: FontChoice[] = [];
  private fontCheck: AppOptions['fontCheck'];
  /** The selection pop-up (v0.14.0; the format bar of v0.13.0 is gone). */
  private readonly popup: SelectionPopup;
  /** The selection's box from the editor's last drawing (content CSS px), or null. */
  private popupBox: { left: number; right: number; top: number; bottom: number } | null = null;
  /** The selection Escape hid the pop-up for ("id|start|end"); '' for none. */
  private popupDismissed = '';
  /** "Same as longest" (v0.16.0): each label's own length by signature, for one lengthBaseKey. */
  private naturals = new Map<string, number>();
  private naturalsKey = '';
  /** Ctrl+B/I/U in an empty label: applies to the text typed next there (not saved). */
  private pending: { labelId: string; style: StyleOverride } | null = null;
  readonly panel: SettingsPanel;
  /** Undo history; fresh for every list that is opened (v0.32.0). */
  history = new History();
  /** The list in the window (v0.32.0) and the recent lists of the list menu. */
  list: Omit<OpenedList, 'file' | 'canSave'>;
  recent: RecentList[];
  readonly cache: RenderCache;
  readonly view: ListView;
  readonly editor: Editor;
  readonly bar: StatusBar;
  private readonly scheduler: Scheduler;
  onRender: ((t: RenderTiming, label: RenderedLabel) => void) | null = null;

  constructor(list: HTMLElement, barEl: HTMLElement, opts: AppOptions) {
    const saved = opts.list.file;
    this.list = { path: opts.list.path, name: opts.list.name, scratch: opts.list.scratch };
    this.recent = opts.recent;
    this.d = docFromSaved(saved.labels, saved.settings, newId);
    this.printed = { ...saved.printed };
    this.tapeDots = { ...opts.tapeDots };
    // A saved size too large for the tape is lowered (v0.28.0); saved with the next change.
    this.d = setSettings(this.d, this.fitSize(this.d.settings));
    this.canSave = opts.list.canSave;
    this.appCanSave = opts.canSave;
    this.shownSettings = saved.settings;
    const params = paramsFor(saved.settings, this.tapeDots);
    this.cache = new RenderCache(params);
    this.view = new ListView(list, DPI, params.heightDots);
    this.scheduler = new Scheduler(this.cache, (texts) => this.onBackgroundRendered(texts));
    this.editor = new Editor(this.view, this);
    this.bar = new StatusBar(
      barEl,
      () => {
        // "Clear all formatting (N)" was here from v0.19.0 to v0.21.1; from v0.22.0 it is back
        // in the settings panel under the Style row (plan section 8).
        const n = printedCount(this.d, this.printed);
        return [
          { label: `Remove printed labels (${n})`, enabled: n > 0, run: () => this.removePrinted() },
          { label: 'Clear list', enabled: !isEmptyList(this.d), run: () => this.clear() },
        ];
      },
      () => {
        const ready = this.canPrint();
        // Labels named by row number (v0.19.0): "Print label 6", "Print labels 6–7".
        const w = printMenuWords(currentIndex(this.d) + 1, this.d.labels.length, pieceCount(this.d));
        return [
          { label: w.all, enabled: ready && nonEmptyCount(this.d) > 0, run: () => void this.print('all') },
          // v0.15.0: only the caret's label, ignoring its mark; disabled when it is empty.
          {
            label: w.current,
            enabled: ready && jobFor(this.d, this.printed, 'current').ids.length > 0,
            run: () => void this.print('current'),
          },
          {
            label: w.onward,
            enabled: ready && w.onwardPossible && jobFor(this.d, this.printed, 'fromCurrent').ids.length > 0,
            run: () => void this.print('fromCurrent'),
          },
        ];
      },
      () => this.editor.focus(),
    );
    this.bar.setPrinter('checking', this.printer.message ?? '');
    this.bar.printBtn.addEventListener('click', () => void this.print('default'));
    this.bar.printerBtn.addEventListener('click', () => void this.checkPrinter());
    this.bar.exportBtn.addEventListener('click', () => void this.exportPng());
    this.bar.zoomOut.addEventListener('click', () => this.zoomBy(-1));
    this.bar.zoomIn.addEventListener('click', () => this.zoomBy(1));
    this.bar.zoomValue.addEventListener('click', () => this.zoomAuto());
    this.bar.dotsBtn.addEventListener('click', () => this.toggleDots());
    this.fonts = opts.fonts;
    this.fontCheck = opts.fontCheck;
    this.popup = new SelectionPopup(list, (b) => this.styleRange(b));
    list.addEventListener('scroll', () => this.placePopup());
    this.panel = new SettingsPanel(this, opts.fonts);
    this.panel.setList(this.list.name, this.list.scratch, this.list.path);
    // "Keys and about" (v0.22.0): the "?" in the panel heading and F1.
    this.help = new HelpDialog(opts.version, () => {
      this.dialogOpen = false;
      this.editor.locked = false;
      this.editor.focus();
      this.openQueued();
    });
    // "Add series…" (v0.20.0): the dialog, and its button under the last label.
    this.series = new SeriesDialog({
      add: (texts) => this.addSeries(texts),
      closed: () => {
        this.dialogOpen = false;
        this.editor.locked = false;
        this.editor.focus();
        this.openQueued();
      },
    });
    this.view.addSeriesBtn.addEventListener('click', () => this.openSeries());
    // The message panel covers the bottom of the list: keep the caret row clear of it.
    this.bar.onToastChange = (h) => {
      this.view.bottomReserve = h ? h + 12 : 0;
      this.refresh();
      this.editor.keepCaretClear();
    };
    this.refresh();
  }

  // -- PanelHost ----------------------------------------------------------------------------

  settings(): Settings { return this.d.settings; }
  setSettings(settings: Settings): void {
    const before = this.d;
    this.apply(setSettings(this.d, this.fitSize(settings)));
    // Printed labels keep their marks when a list setting changes (plan section 8); the first
    // such change of the session says how to print them with it (v0.37.0).
    if (this.d !== before && !this.settingsToldWhy && printedCount(this.d, this.printed) > 0) {
      this.bar.setResult(SETTINGS_REPRINT_MESSAGE);
      this.settingsToldWhy = true;
    }
  }
  openMenuBelow(anchor: HTMLElement, items: MenuItem[]): void { this.bar.menus.toggleDownwards(anchor, items, 'panel-menu'); }
  focusEditor(): void { this.editor.focus(); }

  /** Startup fallback (missing font): not an undo step, saved with the next change. */
  replaceSettings(settings: Settings): void {
    this.d = setSettings(this.d, this.fitSize(settings));
    this.refresh();
  }

  // -- saving -------------------------------------------------------------------------------

  /** The open list as it is saved: settings, labels, printed marks (v0.32.0). */
  private listFile(): ListFile {
    return { settings: this.d.settings, labels: this.d.labels.slice(), printed: prunePrinted(this.printed, this.d.labels) };
  }

  /** A big list's save, waiting (robustness review). */
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Every change is saved. A list under LARGE_LIST labels is sent at once; a bigger one at most
   * every PERSIST_MS with its newest state (robustness review: sending 10 000 labels took 18 ms
   * of every keystroke). flushPersist sends a waiting one before a list switch, Save list as…
   * and closing the window.
   */
  private persist(): void {
    if (!this.canSave) return;
    if (this.d.labels.length < LARGE_LIST) {
      this.flushPersist();
      this.sendList();
      return;
    }
    this.persistTimer ??= setTimeout(() => {
      this.persistTimer = null;
      this.sendList();
    }, PERSIST_MS);
  }

  /** Send a waiting save now. */
  flushPersist(): void {
    if (this.persistTimer === null) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.sendList();
  }

  private sendList(): void {
    // With its path: main drops a save for a list that is no longer open.
    if (this.canSave) window.tapetyper.listSave(this.list.path, this.listFile());
  }

  // -- lists (v0.32.0) ----------------------------------------------------------------------

  /**
   * Show another list: its labels, settings and marks; undo starts fresh. `notices`: what main
   * found opening it (could not be read, renamed, the last list not saved).
   */
  private showList(opened: OpenedList, notices: readonly string[] = []): void {
    this.bar.menus.close();
    this.hideRecent();
    this.list = { path: opened.path, name: opened.name, scratch: opened.scratch };
    this.canSave = opened.canSave;
    // A font the list asks for that is not installed: the default, with a message (not an
    // undo step; saved with the next change, as at start).
    const fallback = this.fontCheck?.(opened.file.settings.font) ?? null;
    const settings = fallback ? { ...opened.file.settings, font: fallback.font } : opened.file.settings;
    this.d = docFromSaved(opened.file.labels, settings, newId);
    this.printed = { ...opened.file.printed };
    this.history = new History();
    this.pending = null;
    this.naturals.clear();
    this.popupDismissed = '';
    this.d = setSettings(this.d, this.fitSize(this.d.settings));
    this.adoptPrinterTape();
    this.bar.clearResult();
    if (fallback) this.bar.setResult(fallback.notice);
    this.showListNotices(notices);
    this.refresh();
    this.panel.setList(this.list.name, this.list.scratch, this.list.path);
    this.editor.focus();
    this.editor.syncFromDoc();
  }

  /**
   * Problems main found opening a list or switching: they stay while the list cannot be saved,
   * else until the next change.
   */
  private showListNotices(notices: readonly string[]): void {
    this.bar.setNotice('list', notices.length ? notices.join(' ') : null, false, this.canSave);
  }

  /**
   * The list menu (v0.32.0): the Scratchpad, the recent lists (newest first, the open one
   * checked), then New list… (v0.37.0), Open list…, Save list as… and Import list…. While printing no other list can
   * be opened (bug hunt after v0.34.0: the print's marks belong to this list).
   */
  openListMenu(anchor: HTMLElement): void {
    const same = (p: string) => p.toLowerCase() === this.list.path.toLowerCase();
    const free = !this.printing;
    const items: MenuItem[] = [{ label: 'Scratchpad', enabled: free, checked: this.list.scratch, run: () => void this.openScratchpad() }];
    this.recent.forEach((r, i) => items.push({ label: recentLabel(r, this.recent), title: r.path, enabled: free, checked: !this.list.scratch && same(r.path), separatorBefore: i === 0, run: () => void this.openList(r.path) }));
    items.push(
      { label: 'New list…', shortcut: 'Ctrl+N', enabled: free, separatorBefore: true, run: () => void this.newList() },
      { label: 'Open list…', shortcut: 'Ctrl+O', enabled: free, run: () => void this.openList() },
      { label: 'Save list as…', shortcut: 'Ctrl+S', enabled: true, run: () => void this.saveListAs() },
      { label: 'Import list…', enabled: true, run: () => void this.importPick() },
    );
    this.bar.menus.toggleDownwards(anchor, items, 'list-menu');
  }

  /** While a print runs the list stays (its marks are set when the print ends). */
  private refuseWhilePrinting(): boolean {
    if (this.printing) this.bar.setResult('Printing… Another list can be opened when the print has finished.', true);
    return this.printing;
  }

  /**
   * The list menu's entries and Ctrl+O: a list file; without a path the open dialog. The focus
   * goes to the label first, so a panel field being typed in is applied to this list.
   */
  async openList(path?: string): Promise<void> {
    this.editor.focus();
    if (this.refuseWhilePrinting()) return;
    this.flushPersist();
    await this.withDialog(async () => {
      const r = await window.tapetyper.listOpen(path);
      if (r.ok) {
        this.recent = r.recent;
        this.showList(r.list, r.notices);
      } else if (!r.canceled) {
        this.recent = r.recent;
        // The recent lists at start lose the one that is gone.
        if (this.recentShown) {
          this.hideRecent();
          this.showRecentAtStart();
        }
        this.bar.setResult(r.error, true);
      }
    });
    this.editor.focus();
  }

  /**
   * A list file from a second launch (double-click in Explorer): opened now, or when the open
   * dialog or print is over (bug hunt after v0.34.0: it was dropped).
   */
  openListFile(path: string): void {
    this.queuedList = path;
    this.openQueued();
  }

  private openQueued(): void {
    const path = this.queuedList;
    if (path === null || this.dialogOpen || this.printing) return;
    this.queuedList = null;
    void this.openList(path);
  }

  /** Recent lists are shown at start (under the hint or in the start message), until the first change. */
  private recentShown = false;

  /**
   * At a cold start (v0.32.0): the recent lists, one click each. Under the empty-list hint
   * when the Scratchpad is empty, else in the start message; never both. Not when TapeTyper
   * was started with a file.
   */
  showRecentAtStart(): void {
    if (!this.recent.length) return;
    const pick = (path: string) => void this.openList(path);
    this.recentShown = true;
    if (isEmptyList(this.d)) {
      this.view.setRecent(this.recent, pick);
    } else {
      this.bar.setNotice('recent', 'Recent lists:', false, true, this.recent.map((r) => ({ label: r.name, title: r.path, run: () => pick(r.path) })));
    }
  }

  private hideRecent(): void {
    if (!this.recentShown) return;
    this.recentShown = false;
    this.view.setRecent(null);
    this.bar.setNotice('recent', null);
  }

  /** The list menu's "Scratchpad". */
  async openScratchpad(): Promise<void> {
    if (this.list.scratch) return;
    this.editor.focus();
    if (this.refuseWhilePrinting()) return;
    this.flushPersist();
    const r = await window.tapetyper.listScratchpad();
    if (r.ok) {
      this.recent = r.recent;
      this.showList(r.list, r.notices);
    }
  }

  /**
   * New list… (Ctrl+N, v0.37.0): the save dialog names a new list file; an empty list with this
   * list's settings is made there and opened. The list shown before stays as it is.
   */
  async newList(): Promise<void> {
    this.editor.focus();
    if (this.refuseWhilePrinting()) return;
    this.flushPersist();
    await this.withDialog(async () => {
      const r = await window.tapetyper.listNew(this.listFile());
      if (r.ok) {
        this.recent = r.recent;
        this.showList(r.list, r.notices);
      } else if (!r.canceled) {
        this.recent = r.recent;
        this.bar.setResult(r.error, true);
      }
    });
    this.editor.focus();
  }

  /** Ctrl+P (v0.37.0): what the Print button does, while it can (else nothing, like the button). */
  printShortcut(): void {
    if (!this.bar.printBtn.disabled) {
      void this.print('default');
    } else if (!this.printing && !this.printToldWhy && defaultAction(this.d, this.printed)?.done) {
      // Everything printed (v0.37.0): the first Ctrl+P of the session says why nothing happens.
      this.bar.setResult(ALL_PRINTED_MESSAGE);
      this.printToldWhy = true;
    }
  }

  /** The first Ctrl+P with everything printed said why; later ones stay quiet (v0.37.0). */
  private printToldWhy = false;
  /** The first list setting changed with printed labels said how to reprint them (v0.37.0). */
  private settingsToldWhy = false;

  /**
   * Save list as… (Ctrl+S): the save dialog; the list is then the chosen file. From the
   * Scratchpad its labels move there and the Scratchpad is left empty; undo keeps its history.
   */
  async saveListAs(): Promise<void> {
    // A panel field being typed in is applied before the list is taken.
    this.editor.focus();
    this.flushPersist();
    await this.withDialog(async () => {
      const r = await window.tapetyper.listSaveAs(this.listFile());
      if (r.ok) {
        this.recent = r.recent;
        this.list = { path: r.list.path, name: r.list.name, scratch: r.list.scratch };
        this.canSave = r.list.canSave;
        this.panel.setList(r.list.name, false, r.list.path);
        this.showListNotices(r.notices);
        this.bar.setResult(`Saved as ${r.list.name}`);
        // Saved from now on: the changes made while it could not be saved go in at once.
        this.persist();
      } else if (!r.canceled) {
        this.bar.setResult(r.error, true);
      }
    });
    this.editor.focus();
  }

  // -- EditorHost ---------------------------------------------------------------------------

  doc(): Snapshot { return this.d; }
  dpi(): number { return DPI; }

  rendered(labelId: string): RenderedLabel {
    const l = this.d.labels.find((x) => x.id === labelId);
    return l ? this.renderOf(l) : this.cache.get('');
  }

  /** The label rendered with its style ranges (cached by text + ranges). */
  private renderOf(l: Label): RenderedLabel {
    return this.cache.get(keyOf(l));
  }

  private peekOf(l: Label): RenderedLabel | undefined {
    return this.cache.peekSig(sigOf(l));
  }

  type(labelId: string, text: string, start: number, end: number, merge: boolean): void {
    const pending = this.pending?.labelId === labelId ? this.pending.style : undefined;
    const next = setText(this.d, labelId, text, start, end, pending);
    if (pending && text !== '') this.pending = null;
    if (next === this.d || next.sel.labelId !== this.d.sel.labelId) {
      this.apply(next, merge ? labelId : undefined);
      return;
    }
    // Fast path (plan 6.8: a keystroke re-renders only its own label): no structural change,
    // so only this row is rendered and redrawn. What follows from every change is the same as
    // for a command (commit, beforeDraw, afterDraw; architecture review after v0.34.1).
    const t0 = performance.now();
    this.commit(next, merge ? labelId : undefined, t0);
    this.beforeDraw();
    if (this.d !== next) {
      // The last text deleted and the empty list took the printer's tape: everything changes.
      this.refresh();
      this.persist();
      return;
    }
    // "Same as longest": typing in the longest label changes every label's length. Only this
    // label is rendered now; the others follow in the background (plan section 6, step 8).
    const params = this.params();
    const lengthChanged = paramsKey(params) !== paramsKey(this.cache.current);
    if (lengthChanged) this.cache.setParams(params);
    const label = next.labels.find((l) => l.id === labelId);
    const r = label ? this.renderOf(label) : this.cache.get(text);
    const t1 = performance.now();
    this.view.drawRow(labelId, r.bitmap, !!label && isPrinted(this.printed, label));
    const t2 = performance.now();
    this.editor.syncFromDoc();
    this.afterDraw();
    if (lengthChanged) this.requestAll();
    this.onRender?.({ raster: t1 - t0, display: t2 - t1 }, r);
    this.persist();
  }

  select(sel: Selection): void {
    const next = setSelection(this.d, sel);
    this.history.breakMerge();
    if (next === this.d) {
      this.editor.draw();
      return;
    }
    const rowChanged = next.sel.labelId !== this.d.sel.labelId;
    this.d = next;
    if (rowChanged) this.pending = null;
    if (rowChanged) this.refresh();
    else this.editor.syncFromDoc();
  }

  split(): void {
    if (this.listFull()) return;
    this.apply(split(this.d, newId));
  }
  backspaceAtStart(): void { this.apply(backspaceAtStart(this.d)); }
  deleteAtEnd(): void { this.apply(deleteAtEnd(this.d)); }
  move(delta: number): void { this.apply(moveCurrent(this.d, delta)); }
  reorder(from: number, to: number): void { this.apply(reorder(this.d, from, to)); }
  deleteLabel(labelId: string): void { this.apply(deleteLabel(this.d, labelId, newId)); }
  paste(text: string): void {
    const wanted = Math.max(0, pasteLines(text).length - 1);
    const before = this.d.labels.length;
    this.apply(paste(this.d, text, newId));
    const left = wanted - (this.d.labels.length - before);
    if (left > 0) this.bar.setResult(`${left} line${left === 1 ? '' : 's'} left out: ${LIST_FULL}`, true);
  }

  /** A list holds at most MAX_LABELS labels (robustness review): say so when one more is asked for. */
  private listFull(): boolean {
    if (this.d.labels.length < MAX_LABELS) return false;
    this.bar.setResult(`${LIST_FULL[0].toUpperCase()}${LIST_FULL.slice(1)}.`, true);
    return true;
  }
  clear(): void { this.apply(clearList(this.d, newId)); }
  /**
   * Import (Ctrl+O or files dropped on the window): the texts of all readable files are
   * appended as one undo step; the result or the first error is shown in the bottom bar.
   */
  importResults(results: readonly ImportResult[]): void {
    const read = results.filter((r): r is Extract<ImportResult, { ok: true }> => r.ok);
    const failed = results.filter((r): r is Extract<ImportResult, { canceled: false }> => !r.ok && !r.canceled);
    const all = read.flatMap((r) => r.texts);
    // Within the limit (robustness review): what is left out is said.
    const texts = all.slice(0, roomFor(this.d));
    const left = all.length - texts.length + read.reduce((n, r) => n + r.cut, 0);
    if (texts.length > 0) this.apply(importLines(this.d, texts, newId));
    if (failed.length > 0) {
      const more = failed.length > 1 ? ` (and ${failed.length - 1} more)` : '';
      this.bar.setResult(`Could not import ${failed[0].name}: ${failed[0].error}${more}`, true);
    } else if (read.length > 0) {
      const from = read.length === 1 ? read[0].name : `${read.length} files`;
      // Empty lines/cells were skipped: say how many (plan v0.9.0).
      const skipped = read.reduce((n, r) => n + r.skipped, 0);
      const kinds = new Set(read.map((r) => r.kind));
      const kind = kinds.size > 1 ? 'mixed' : kinds.has('csv') ? 'csv' : 'txt';
      const words = {
        txt: ['empty line', 'empty lines'],
        csv: ['empty cell', 'empty cells'],
        mixed: ['empty line or cell', 'empty lines and cells'],
      }[kind];
      const note = skipped > 0 ? `, ${skipped} ${words[skipped === 1 ? 0 : 1]} skipped` : '';
      const full = left > 0 ? `; ${left} left out: ${LIST_FULL}` : '';
      this.bar.setResult(texts.length > 0
        ? `Imported ${texts.length} label${texts.length === 1 ? '' : 's'} from ${from}${note}${full}`
        : left > 0 ? `Nothing imported from ${from}: ${LIST_FULL}` : `${from} contains no labels`, left > 0 && texts.length === 0);
    }
    this.editor.focus();
  }

  /**
   * A file dialog (export, import) or the series dialog is open: no second one (code review
   * v0.8.1, bug 11).
   */
  private dialogOpen = false;
  /** The label a series from the right-click menu goes after (v0.28.1); undefined: the end. */
  private seriesAfter: string | undefined;
  /** The "Add series" dialog (v0.20.0). */
  readonly series: SeriesDialog;

  /** The question before a print (v0.37.0). */
  readonly printAsk = new PrintAskDialog();
  /** The question was answered with "Don't ask again in this session" (v0.37.0); not saved. */
  private skipLongAsk = false;

  /** A dialog of the app is open: shortcuts and file drops wait. */
  get modal(): boolean {
    return this.series.isOpen || this.help.isOpen || this.printAsk.isOpen;
  }

  /**
   * Ctrl+L / E / R (v0.24.0): the current label's own alignment. While it would change
   * nothing (v0.37.0) nothing changes; the first such press of the session says why.
   */
  alignCurrent(align: Align): void {
    const label = this.d.labels.find((l) => l.id === this.d.sel.labelId);
    if (label && !this.renderOf(label).alignable) {
      if (!this.alignToldWhy) this.bar.setResult(`Align changes nothing here. It ${ALIGN_NO_EFFECT_LABEL[0].toLowerCase()}${ALIGN_NO_EFFECT_LABEL.slice(1)}`);
      this.alignToldWhy = true;
      return;
    }
    this.alignLabel(this.d.sel.labelId, align);
  }

  /** The first Ctrl+L / E / R that changed nothing said why; later ones stay quiet. */
  private alignToldWhy = false;

  /** Ctrl+D (v0.30.0): duplicate the current label. */
  duplicateCurrent(): void {
    this.duplicateLabel(this.d.sel.labelId);
  }

  /** Duplicate a label (Ctrl+D, right-click): the copy right after it, the caret in it; one undo step. */
  duplicateLabel(labelId: string): void {
    if (!this.listFull()) this.apply(duplicateLabel(this.d, labelId, newId));
    this.editor.focus();
  }

  /**
   * The size a label uses (v0.31.0): its value as the menu shows it ("Auto", "14 pt"), the
   * capital height, the size in pt used now, the largest, and whether it is the label's own.
   */
  labelSizeView(labelId: string): { text: string; letterMm: number; nowPt: number; largest: number; own: boolean } | null {
    const l = this.d.labels.find((x) => x.id === labelId);
    if (!l) return null;
    const p = this.params();
    const largest = largestPtFor(p);
    const own = l.size !== undefined;
    const ownPt = own ? Math.min(l.size as number, largest) : undefined;
    const fontDots = fitLines(withOwnSize(p, ownPt), lineCount(textOf(l))).fontDots;
    const list = this.d.settings.size;
    const listShown: SizeSetting = list.mode === 'manual' ? { mode: 'manual', pt: Math.min(list.pt, largest) } : list;
    const nowPt = sizeNowPt(fontDots, p.dpi, ownPt ?? (listShown.mode === 'manual' ? listShown.pt : undefined));
    return {
      text: ownPt !== undefined ? `${ownPt} pt` : sizeValueText(listShown),
      letterMm: Math.round(capHeightMm(capAscent100(p.font), fontDots, p.dpi) * 10) / 10,
      nowPt,
      largest,
      own,
    };
  }

  /** A label's own size; undefined gives it back to the panel's. One undo step. */
  setLabelSize(labelId: string, pt: number | undefined): void {
    this.apply(setLabelSize(this.d, labelId, pt));
  }

  /** The right-click menu's Size row for a label (v0.31.0). */
  private sizeStepper(labelId: string): MenuStepper {
    const view = () => this.labelSizeView(labelId);
    const next = (dir: -1 | 1) => {
      const v = view();
      return v ? stepSize(v.nowPt, dir, v.largest) : null;
    };
    return {
      value: () => {
        const v = view();
        if (!v) return { text: '', small: '', own: false, title: '' };
        return {
          text: v.text,
          small: ` · ${v.letterMm.toFixed(1)} mm`,
          own: v.own,
          title: v.own ? "This label's size. Click: back to the size of all labels." : 'The size of all labels; − and + give this label its own',
        };
      },
      down: { title: () => 'Smaller letters (this label)', enabled: () => next(-1) !== null, run: () => { const pt = next(-1); if (pt !== null) this.setLabelSize(labelId, pt); } },
      up: {
        title: () => (next(1) === null ? 'The capital letters already fill the tape' : 'Larger letters (this label)'),
        enabled: () => next(1) !== null,
        run: () => { const pt = next(1); if (pt !== null) this.setLabelSize(labelId, pt); },
      },
      reset: () => this.setLabelSize(labelId, undefined),
    };
  }

  /** A label's own alignment; the list's alignment removes it. One undo step. */
  alignLabel(labelId: string, align: Align): void {
    this.apply(setLabelAlign(this.d, labelId, align));
  }

  /** The sheet "Keys and about" (v0.22.0). */
  readonly help: HelpDialog;

  openHelp(): void {
    if (this.dialogOpen) return;
    this.bar.menus.close();
    this.dialogOpen = true;
    this.editor.locked = true;
    this.help.open();
  }

  /**
   * "Add series…" under the last label and in the right-click menus (v0.20.0). `afterId`: from
   * the right-click menu on a label, the series goes after it (v0.28.1); else at the end.
   */
  openSeries(afterId?: string): void {
    if (this.dialogOpen) return;
    this.bar.menus.close();
    this.seriesAfter = afterId;
    this.dialogOpen = true;
    this.editor.locked = true;
    this.series.open();
  }

  /** The series' labels are added like an import: one undo step, list style, 1 copy. */
  addSeries(texts: readonly string[]): void {
    if (texts.length === 0) return;
    const n = Math.min(texts.length, roomFor(this.d, this.seriesAfter));
    this.apply(importLines(this.d, texts, newId, this.seriesAfter));
    this.bar.setResult(n < texts.length ? `${seriesResultText(n)}; ${texts.length - n} left out: ${LIST_FULL}` : seriesResultText(n), n < texts.length);
  }

  /** Run `fn` unless a file dialog is already open. */
  async withDialog(fn: () => Promise<void>): Promise<void> {
    if (this.dialogOpen) return;
    this.dialogOpen = true;
    try {
      await fn();
    } finally {
      this.dialogOpen = false;
      this.openQueued();
    }
  }

  /** Ctrl+O and the right-click menu: file picker, then import. */
  async importPick(): Promise<void> {
    await this.withDialog(async () => {
      this.importResults([await window.tapetyper.importPick()]);
    });
  }

  /**
   * Right-click menu of the list at a point. On a label: delete it, toggle its printed mark;
   * everywhere: import a list, add a series.
   */
  contextMenu(x: number, y: number, labelId: string | null): void {
    const items: MenuItem[] = [];
    const label = labelId ? this.d.labels.find((l) => l.id === labelId) : undefined;
    if (label) {
      // v0.28.1: this label alone, whether printed or not, each copy.
      items.push({
        label: 'Print this label only',
        enabled: this.canPrint() && !isBlank(label.content.text),
        run: () => void this.print({ labelId: label.id }),
      });
      const marked = isPrinted(this.printed, label);
      items.push({
        label: marked ? 'Mark as not printed' : 'Mark as printed',
        enabled: !isBlank(label.content.text),
        run: () => this.togglePrinted(label.id),
      });
      items.push({ label: 'Duplicate label', shortcut: 'Ctrl+D', enabled: true, run: () => this.duplicateLabel(label.id) });
    }
    if (label) {
      // Enabled only when it would change something: with a selection in the label it clears
      // that range only, so a label whose only own formatting is its alignment has nothing to
      // clear there (review after v0.27.0).
      items.push({ label: 'Clear formatting', enabled: clearFormatting(this.d, label.id) !== this.d, run: () => this.apply(clearFormatting(this.d, label.id)) });
      // The label's own alignment (v0.24.0): the list's choice removes it.
      const current = label.align ?? this.d.settings.align;
      // Disabled while it would change nothing for this label (v0.37.0).
      items.push({
        label: 'Align', enabled: this.renderOf(label).alignable, title: ALIGN_NO_EFFECT_LABEL, run: () => undefined,
        row: ALIGN_DEFS.map((d) => ({ key: d.key, html: d.html, title: `${d.name} (${d.shortcut})`, on: d.key === current, run: () => this.alignLabel(label.id, d.key) })),
      });
      // The label's own size (v0.31.0): "− value +", the menu stays open while stepping.
      items.push({ label: 'Size', enabled: true, run: () => undefined, stepper: this.sizeStepper(label.id) });
    }
    items.push({ label: 'Import list…', enabled: true, run: () => void this.importPick() });
    items.push({ label: 'Add series…', enabled: true, run: () => this.openSeries(label?.id) });
    // "Delete label" last, after a separator, away from where the menu opens (v0.19.0).
    if (label) {
      const onlyEmpty = this.d.labels.length === 1 && isEmptyList(this.d);
      items.push({ label: 'Delete label', enabled: !onlyEmpty, run: () => this.deleteLabel(label.id), separatorBefore: true });
    }
    // The label the menu acts on is outlined while the menu is open.
    this.view.setTarget(label?.id ?? null);
    this.bar.menus.openAt(x, y, items, () => this.view.setTarget(null));
  }

  /** "Remove printed labels": one undo step; the marks themselves stay (pruned when saving). */
  removePrinted(): void { this.apply(removePrinted(this.d, this.printed, newId)); }

  /** Checkmark click: not an undo step (undo never changes what the printer produced). */
  togglePrinted(labelId: string): void {
    const label = this.d.labels.find((l) => l.id === labelId);
    if (!label) return;
    this.printed = togglePrinted(this.printed, label);
    this.history.breakMerge();
    this.refresh();
    this.persist();
  }

  undo(): void {
    const prev = this.history.undo(this.d);
    if (prev) {
      this.d = prev;
      this.bar.clearResult();
      this.refresh();
      this.persist();
    }
  }

  redo(): void {
    const next = this.history.redo(this.d);
    if (next) {
      this.d = next;
      this.bar.clearResult();
      this.refresh();
      this.persist();
    }
  }

  // -- core ---------------------------------------------------------------------------------

  private apply(next: Snapshot, typingLabelId?: string): void {
    if (next === this.d) {
      this.editor.syncFromDoc();
      return;
    }
    this.commit(next, typingLabelId);
    this.refresh();
    this.persist();
  }

  /**
   * A change to the document, by a command or a keystroke: an undo step, and what the first
   * change ends (the recent lists at start, the last result message).
   */
  private commit(next: Snapshot, typingLabelId?: string, now = performance.now()): void {
    this.history.record(this.d, now, typingLabelId);
    this.d = next;
    this.hideRecent();
    this.bar.clearResult();
  }

  /**
   * Before drawing, in refresh and in the typing fast path: a list that has become empty
   * (Clear, delete, the last text deleted, undo) takes the printer's tape at once, so it never
   * shows a tape conflict (plan section 4); "Clear all formatting (N)".
   */
  private beforeDraw(): void {
    this.adoptPrinterTape();
    this.panel?.setFormatted(formattedCount(this.d));
  }

  /** After drawing: the bar (the job length needs the rendered widths) and the empty-list hint. */
  private afterDraw(): void {
    this.updateBar();
    this.view.setHint(emptyHint(this.d));
  }

  /** Re-render what is missing (current and visible rows now, the rest in the background). */
  refresh(): void {
    this.beforeDraw();
    const doc = this.d;
    // Settings changed (command, undo, startup fallback): new params, re-render everything.
    const params = this.params();
    if (paramsKey(params) !== paramsKey(this.cache.current)) this.cache.setParams(params);
    // The printable height and the tape's width (its white edges in the list, v0.29.0).
    this.view.setHeight(params.heightDots, doc.settings.tapeMm);
    // With Fixed, a label that needs more keeps its length, shown red (plan).
    const len = doc.settings.length;
    this.view.setFixedLength(len.mode === 'fixed' ? mmToDots(len.mm, DPI) : null);
    const printerTape = this.printerTape();
    const size = this.sizeView(params);
    const sizeKey = JSON.stringify(size);
    if (doc.settings !== this.shownSettings || printerTape !== this.shownPrinterTape || sizeKey !== this.shownSize) {
      this.shownSettings = doc.settings;
      this.shownPrinterTape = printerTape;
      this.shownSize = sizeKey;
      this.panel?.update(doc.settings, printerTape, size);
    }
    const t0 = performance.now();
    const labelById = new Map(doc.labels.map((l) => [l.id, l]));
    const curLabel = labelById.get(doc.sel.labelId);
    const cur = curLabel ? this.renderOf(curLabel) : this.cache.get('');
    // Positions first (zoom depends on the count), then the visible rows synchronously.
    const ids = doc.labels.map((l) => l.id);
    let synced = 0;
    for (const id of this.view.visibleIds().length ? this.view.visibleIds() : ids.slice(0, SYNC_RENDER_LIMIT)) {
      const l = labelById.get(id);
      if (l && !this.peekOf(l) && synced < SYNC_RENDER_LIMIT) {
        this.renderOf(l);
        synced++;
      }
    }
    const t1 = performance.now();
    this.view.update(ids, doc.sel.labelId, (id) => { const l = labelById.get(id); return l ? this.peekOf(l)?.bitmap : undefined; }, emptyHint(doc), (id) => {
      const l = labelById.get(id);
      return !!l && isPrinted(this.printed, l);
    }, (id) => {
      // Copies: none for a blank label (it is never printed).
      const l = labelById.get(id);
      return l && !isBlank(textOf(l)) ? copiesOf(l) : 0;
    });
    this.requestAll();
    const t2 = performance.now();
    this.editor.syncFromDoc();
    this.afterDraw();
    this.bar.setZoom(this.view.zoomState());
    this.onRender?.({ raster: t1 - t0, display: t2 - t1 }, cur);
  }

  /** Render every label that is missing in the background: rows in view first. */
  private requestAll(): void {
    const labelById = new Map(this.d.labels.map((l) => [l.id, l]));
    const ids = this.d.labels.map((l) => l.id);
    const visible = new Set(this.view.visibleIds());
    const order = [...ids.filter((id) => visible.has(id)), ...ids.filter((id) => !visible.has(id))];
    this.scheduler.request(order.map((id) => keyOf(labelById.get(id)!)));
  }

  private onBackgroundRendered(sigs: string[]): void {
    const done = new Set(sigs);
    for (const l of this.d.labels) {
      if (done.has(sigOf(l))) {
        const r = this.peekOf(l);
        if (r) this.view.drawRow(l.id, r.bitmap, isPrinted(this.printed, l));
      }
    }
    this.updateBar(); // the job length needs the rendered widths
  }

  // -- bottom bar and printing (plan section 8) ---------------------------------------------

  private canPrint(): boolean {
    return this.printer.phase === 'ready' && !this.printing && this.tooLongLabel() === 0 && !this.tapeMismatch();
  }

  /**
   * A list keeps its tape (v0.32.0): the printer holds another tape while the list has labels.
   * Print stops until the tape is changed or the list is set to the printer's tape.
   */
  tapeMismatch(): { list: number; printer: number } | null {
    const printer = this.printerTape();
    const list = this.d.settings.tapeMm;
    // An empty list has nothing to print: no conflict (it takes the printer's tape).
    return printer !== undefined && printer !== list && nonEmptyCount(this.d) > 0 ? { list, printer } : null;
  }

  /** "Use 12 mm" (v0.32.0): the list takes the printer's tape on purpose; one undo step. */
  useTape(mm: number): void {
    this.setSettings({ ...this.d.settings, tapeMm: mm });
    this.editor.focus();
  }

  /** Number (1-based) of the first rendered label over MAX_LABEL_MM, or 0 (bug 1). */
  private tooLongLabel(): number {
    return this.tooLong()?.n ?? 0;
  }

  /** The first rendered label over MAX_LABEL_MM: its number and length in m. */
  private tooLong(): { n: number; m: number } | null {
    const labels = this.d.labels;
    for (let i = 0; i < labels.length; i++) {
      const r = this.peekOf(labels[i]);
      if (r?.tooLong) return { n: i + 1, m: dotsToMm(r.bitmap.width, DPI) / 1000 };
    }
    return null;
  }

  /** Clear/Export state, the Print button's label and the job summary ("1 new · 0.03 m"). */
  private updateBar(): void {
    const doc = this.d;
    this.bar.update(!isEmptyList(doc), nonEmptyCount(doc) > 0);
    // Align only while it changes a label (v0.37.0). A label whose picture is not in the cache
    // (not rendered yet, or dropped past CACHE_LIMIT_BYTES) counts as one it changes: unknown
    // keeps Align enabled rather than greying it out wrongly.
    this.panel?.setAlignActive(doc.labels.some((l) => this.peekOf(l)?.alignable !== false));
    // A label over 1 m: a notice for as long as it is so, and Print disabled (bug 1).
    const long = this.tooLong();
    this.bar.setNotice('toolong', long
      ? `Label ${long.n} is ${long.m.toFixed(2)} m long; at most ${MAX_LABEL_MM / 1000} m can be printed. Shorten it (the grey part) or split it with Enter.`
      : null, true);
    const action = defaultAction(doc, this.printed);
    const ready = this.canPrint();
    const mismatch = this.tapeMismatch();
    // What it prints, with its shortcut (v0.37.0), like the panel's tooltips.
    // Everything printed (v0.37.0): the main part is disabled and says so; the menu stays.
    const tip = mismatch ? `Put in ${mismatch.list} mm tape, or use ${mismatch.printer} mm for this list`
      : action ? (action.done ? action.tip : `${action.tip} (Ctrl+P)`) : 'Nothing to print yet';
    this.bar.setPrint(action?.label ?? 'Print', ready && !!action && !action.done, ready && !!action, tip);
    if (mismatch) {
      this.bar.setSummary(`This list is for ${mismatch.list} mm tape; the printer has ${mismatch.printer} mm`);
    } else if (this.printer.phase === 'ready' && action) {
      let dots = 0;
      // Everything printed: the length of all of them ("12 printed · 0.33 m").
      const job = jobFor(doc, this.printed, action.done ? 'all' : 'default');
      job.sigs.forEach((sig, i) => { dots += (this.cache.peekSig(sig)?.bitmap.width ?? 0) * job.copies[i]; });
      this.bar.setSummary(`${action.summary} · ${(dotsToMm(dots, DPI) / 1000).toFixed(2)} m`);
    } else {
      this.bar.setSummary('');
    }
  }

  /** The tape the printer reports, while it is ready (or printing); else undefined. */
  printerTape(): number | undefined {
    const p = this.printer;
    return (p.phase === 'ready' || p.phase === 'printing') && p.tapeMm && p.tapeDots ? p.tapeMm : undefined;
  }

  /** Render params for the current settings and tape, with the Length setting's minimum. */
  params(): RenderParams {
    // The list's own tape (v0.32.0); the printer's tape no longer replaces it.
    const p: RenderParams = { ...paramsFor(this.d.settings, this.tapeDots), boldWeight: this.boldWeight() ?? undefined };
    const min = this.minLengthFor(p);
    return min ? { ...p, minLengthDots: min } : p;
  }

  /**
   * The Length setting's minimum in dots (plan): Fixed = its mm; Same as longest =
   * the longest non-empty label's own length, measured without drawing and cached per label,
   * so typing re-measures only its own label. It never goes past 1 m: one label over 1 m
   * must not make every other label unprintable too.
   */
  private minLengthFor(p: RenderParams): number | undefined {
    const len = this.d.settings.length;
    if (len.mode === 'fixed') return mmToDots(len.mm, DPI);
    if (len.mode !== 'longest') return undefined;
    const key = lengthBaseKey(p);
    if (key !== this.naturalsKey || this.naturals.size > 4 * this.d.labels.length + 64) {
      this.naturals.clear();
      this.naturalsKey = key;
    }
    let max = 0;
    for (const l of this.d.labels) {
      if (isBlank(textOf(l))) continue;
      const sig = sigOf(l);
      let n = this.naturals.get(sig);
      if (n === undefined) {
        n = naturalLength(textOf(l), withOwnSize(p, l.size), l.content.spans);
        this.naturals.set(sig, n);
      }
      max = Math.max(max, n);
    }
    return max ? Math.min(max, maxLabelDots(DPI)) : undefined;
  }

  /** The longest non-empty label's length in whole mm (start value of "Fixed"). */
  longestLabelMm(): number {
    let max = 0;
    for (const l of this.d.labels) {
      if (isBlank(textOf(l))) continue;
      max = Math.max(max, naturalLength(textOf(l), withOwnSize({ ...this.params(), minLengthDots: undefined }, l.size), l.content.spans));
    }
    return Math.ceil(dotsToMm(max, DPI));
  }

  /** The weight bold uses for the current font (null: none heavier installed; plan section 11). */
  boldWeight(): number | null {
    const f = this.d.settings.font;
    const installed = this.fonts.filter((c) => c.family === f.family).map((c) => c.weight);
    return boldWeight(f.weight, installed);
  }

  /** Printer state from the main process (startup, refresh, printing). */
  onPrinterState(s: PrinterState): void {
    this.printer = s;
    if (s.phase === 'printing') return; // the timer owns the status while printing
    // The printer's tape height is learned; an empty list takes its tape (v0.32.0).
    if (s.phase === 'ready' && s.tapeMm && s.tapeDots) this.applyPrinterTape(s.tapeMm, s.tapeDots);
    else this.refresh();
    this.bar.setPrinter(s.phase, s.message ?? '', s.detail);
    this.updateBar();
  }

  /**
   * The printer reports a tape (v0.32.0, plan section 4, Tape). Its height is learned (app file).
   * A list keeps its own tape: only an empty list (no label with text) takes the printer's,
   * not as an undo step, so a fresh Scratchpad never asks. A list with labels is left as it
   * is; a different tape stops printing (tapeMismatch) until the user decides.
   */
  private applyPrinterTape(mm: number, dots: number): void {
    const key = `${DPI}:${mm}`;
    if (this.tapeDots[key] !== dots) {
      this.tapeDots = { ...this.tapeDots, [key]: dots };
      if (this.appCanSave) window.tapetyper.saveTapeDots(this.tapeDots);
    }
    this.adoptPrinterTape();
    this.refresh();
  }

  /** An empty list (no label with text) takes the printer's tape; not an undo step (v0.32.0). */
  private adoptPrinterTape(): void {
    const mm = this.printerTape();
    if (mm === undefined || mm === this.d.settings.tapeMm || nonEmptyCount(this.d) > 0) return;
    this.d = setSettings(this.d, this.fitSize({ ...this.d.settings, tapeMm: mm }));
    this.persist();
  }

  /** Click on the status dot: run `ptouch info` again. */
  async checkPrinter(): Promise<PrinterState> {
    if (this.printing) return this.printer;
    if (this.printer.phase !== 'ready') this.bar.setPrinter('checking', 'Checking printer…');
    const s = await window.tapetyper.printerRefresh();
    this.onPrinterState(s);
    return s;
  }

  /**
   * Print sequence (plan section 8): refresh the printer; stop if the tape changed; build the
   * strip from a snapshot of the job's texts; run ptouch; on exit 0 mark the job's labels with
   * their snapshot texts, otherwise mark nothing.
   */
  async print(kind: JobKind): Promise<void> {
    if (this.printing) return;
    this.printing = true;
    this.bar.clearResult();
    this.updateBar();
    try {
      const before = this.cache.current.heightDots;
      const s = await window.tapetyper.printerRefresh();
      this.onPrinterState(s);
      if (s.phase !== 'ready') return; // the status shows why
      if (this.tapeMismatch()) return; // the job summary says why (v0.32.0)
      if (this.cache.current.heightDots !== before || s.tapeDots !== this.cache.current.heightDots) {
        this.bar.setResult(`Tape changed to ${s.tapeMm} mm – check and press Print again`);
        return;
      }
      const job = jobFor(this.d, this.printed, kind);
      if (job.ids.length === 0) return;
      const bad = this.unprintable(job.ids.map((id, i) => ({ id, key: job.keys[i] })), 'it was not printed');
      if (bad) {
        this.bar.setResult(bad, true);
        return;
      }
      // Each label once per copy, one after the other (v0.15.0).
      const bmp = strip(perCopy(job.keys.map((k) => this.cache.get(k).bitmap), job.copies));
      // Much tape: ask first (v0.37.0).
      const mm = dotsToMm(bmp.width, DPI);
      if (mm > ASK_LONG_MM && !this.skipLongAsk) {
        const w = printAskWords(jobPieces(job), mm, ASK_LONG_MM);
        this.editor.locked = true;
        let answer;
        try {
          answer = await this.printAsk.ask(w.title, w.text);
        } finally {
          this.editor.locked = false;
        }
        if (!answer.print) return;
        if (answer.skip) this.skipLongAsk = true;
      }
      const t0 = Date.now();
      const tick = () => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        this.bar.setPrinting(`Printing… ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
      };
      tick();
      this.printTimer = setInterval(tick, 1000);
      const res = await window.tapetyper.printStart(bmp);
      this.printed = afterJob(this.printed, job, res.ok);
      // "Printed 9 labels (0.53 m of tape)": pieces as the Print button counts them (v0.19.0).
      const pieces = jobPieces(job);
      if (res.ok) this.bar.setResult(printResultText(pieces, dotsToMm(bmp.width, DPI), res.unconfirmed));
      else this.bar.setResult(`Print failed: ${res.message}`, true);
      this.refresh();
      this.persist();
    } catch (err) {
      // The call to the main process itself failed: say so instead of nothing (bug 12).
      this.bar.setResult(`Print failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      if (this.printTimer) clearInterval(this.printTimer);
      this.printTimer = null;
      this.printing = false;
      this.bar.setPrinting(null);
      this.updateBar();
      this.editor.focus();
      this.openQueued();
    }
  }

  /** Window resize or zoom change. */
  relayout(): void {
    this.bar.relayout();
    this.refresh();
  }

  /** Zoom control and Ctrl+wheel. Zoom is a view setting: not an undo step, not saved. */
  zoomBy(delta: number): void {
    this.view.stepZoom(delta);
    this.refresh();
  }

  zoomAuto(): void {
    this.view.resetZoom();
    this.refresh();
  }

  /** Dots button: every printer dot as 4 × 4 device px (plan section 6, step 7); not saved. */
  toggleDots(): void {
    this.view.setDotsView(!this.view.zoomState().dots);
    this.refresh();
    this.editor.focus();
  }

  // -- selection pop-up and style ranges (plan section 11, from v0.14.0) ------------------

  /** EditorHost: the editor drew the caret or a selection. */
  selectionDrawn(box: { left: number; right: number; top: number; bottom: number } | null): void {
    this.popupBox = box;
    this.placePopup();
  }

  /** EditorHost: Escape with a selection hides the pop-up until the selection changes. */
  escapeSelection(): void {
    const s = this.d.sel;
    this.popupDismissed = `${s.labelId}|${s.start}|${s.end}`;
    this.placePopup();
  }

  /** Show the pop-up over the selection (kept inside the list), or hide it. */
  private placePopup(): void {
    const s = this.d.sel;
    const key = `${s.labelId}|${s.start}|${s.end}`;
    if (this.popupDismissed && this.popupDismissed !== key) this.popupDismissed = '';
    const box = this.popupBox;
    if (!box || s.start === s.end || this.popupDismissed === key) {
      this.popup.hide();
      return;
    }
    const btns = this.popup.buttons;
    for (const b of btns.keys()) btns.set(b, this.formatState(b));
    btns.setDisabled('bold', this.boldWeight() === null, 'Bold: no heavier weight of this font is installed');
    this.popup.show(box, box, this.view.viewBox());
  }

  /** A style button's state for the selection (or the whole label; empty label: pending). */
  private formatState(b: StyleButton): 'on' | 'off' | 'mixed' {
    const l = this.d.labels.find((x) => x.id === this.d.sel.labelId);
    if (!l) return 'off';
    const list = this.d.settings.style;
    if (textOf(l) === '') {
      const pend = this.pending?.labelId === l.id ? this.pending.style : null;
      return buttonState('x', pend ? [{ start: 0, end: 1, style: pend }] : [], list, 0, 1, b);
    }
    return buttonState(textOf(l), l.content.spans, list, this.d.sel.start, this.d.sel.end, b);
  }

  /** Pop-up button or Ctrl+B/I/U: on the selection, the whole label, or (empty label) pending. */
  styleRange(b: StyleButton): void {
    const l = this.d.labels.find((x) => x.id === this.d.sel.labelId);
    if (!l) return;
    if (b === 'bold' && this.boldWeight() === null) return;
    const patch = patchFor(b, this.formatState(b));
    if (textOf(l) === '') {
      const prev = this.pending?.labelId === l.id ? this.pending.style : {};
      this.pending = { labelId: l.id, style: { ...prev, ...patch } };
      return;
    }
    this.apply(setRangeStyle(this.d, patch));
    this.editor.focus();
  }

  /** PanelHost: labels with own formatting ("Clear all formatting (N)"). */
  formattedCount(): number {
    return formattedCount(this.d);
  }

  /** PanelHost: "Clear all formatting": every label follows the list style again; one undo step. */
  clearAllFormatting(): void {
    this.apply(clearAllFormatting(this.d));
    this.editor.focus();
  }

  /**
   * The Size row (v0.28.0): the capital height on the tape in 0.1 mm, the size used now in pt,
   * the largest size, and the tape with the height it prints at most.
   */
  private sizeView(p: RenderParams): SizeView {
    const fontDots = fitFor(p).fontDots;
    const largest = largestPtFor(p);
    return {
      letterMm: Math.round(capHeightMm(capAscent100(p.font), fontDots, p.dpi) * 10) / 10,
      nowPt: p.size.mode === 'manual' ? Math.min(p.size.pt, largest) : (fontDots * 72) / p.dpi,
      largest,
      tapeMm: this.d.settings.tapeMm,
      printableMm: Math.round(dotsToMm(p.heightDots, p.dpi) * 10) / 10,
    };
  }

  /**
   * A pt size above the largest for the tape and font is lowered to it (v0.28.0, plan section
   * 6, step 2): with a tape or font change in the panel (the same undo step), a narrower tape
   * from the printer, and at start.
   */
  private fitSize(s: Settings): Settings {
    if (s.size.mode !== 'manual') return s;
    const largest = largestPtFor(paramsFor(s, this.tapeDots));
    return s.size.pt > largest ? { ...s, size: { mode: 'manual', pt: largest } } : s;
  }

  private nonEmptyLabels(): Label[] {
    return this.d.labels.filter((l) => !isBlank(textOf(l)));
  }

  /**
   * Why these texts cannot go to the printer or a PNG, or null: a label over MAX_LABEL_MM, or
   * one that renders as (nearly) solid ink, which only a failed render produces (bug 1).
   */
  private unprintable(items: readonly { id: string; key: LabelKey }[], what: string): string | null {
    for (const t of items) {
      const r = this.cache.get(t.key);
      // The label's row by its id: two labels can share a text (review after v0.27.0).
      const n = this.d.labels.findIndex((l) => l.id === t.id) + 1;
      if (r.tooLong) return `Label ${n} is longer than ${MAX_LABEL_MM / 1000} m; ${what}. Shorten it or split it with Enter.`;
      if (inkShare(r.bitmap) > MAX_INK_SHARE) return `Label ${n} renders as solid ink; ${what}.`;
    }
    return null;
  }

  /** Export PNG: all non-empty labels as one strip, each once per copy, regardless of marks. */
  stripBitmap(): Bitmap | null {
    const labels = this.nonEmptyLabels();
    if (labels.length === 0) return null;
    return strip(perCopy(labels.map((l) => this.cache.get(keyOf(l)).bitmap), labels.map(copiesOf)));
  }

  /** The "×N" of a label (left column): a menu with 1 to 10 under it; one undo step. */
  copiesMenu(labelId: string, x: number, y: number): void {
    const label = this.d.labels.find((l) => l.id === labelId);
    if (!label) return;
    const cur = copiesOf(label);
    const items: MenuItem[] = Array.from({ length: MAX_COPIES }, (_, i) => ({
      label: String(i + 1),
      enabled: true,
      checked: i + 1 === cur,
      run: () => this.apply(setCopies(this.d, labelId, i + 1)),
    }));
    this.bar.menus.openAt(x, y, items, () => this.editor.focus(), 'copies-menu');
  }

  private exportPng(): Promise<void> {
    return this.withDialog(() => this.exportPngNow());
  }

  private async exportPngNow(): Promise<void> {
    const bad = this.unprintable(this.nonEmptyLabels().map((l) => ({ id: l.id, key: keyOf(l) })), 'nothing was exported');
    if (bad) {
      this.bar.setResult(bad, true);
      return;
    }
    const bmp = this.stripBitmap();
    if (!bmp) return;
    const res = await window.tapetyper.exportPng(bmp);
    if (res.ok) this.bar.setResult(`Exported ${res.path}`);
    else if (!res.canceled) this.bar.setResult(`Export failed: ${res.error}`, true);
    this.editor.focus();
  }
}

function newId(): string {
  return crypto.randomUUID();
}

/** From this many labels a list's saves are sent at most every PERSIST_MS (robustness review). */
const LARGE_LIST = 1000;
const PERSIST_MS = 1000;

/** The message when a list is full (robustness review). */
const LIST_FULL = `a list holds at most ${MAX_LABELS.toLocaleString('en')} labels`;

/** The empty-list hint shows while the list is one empty label. */
function emptyHint(doc: Snapshot): boolean {
  return doc.labels.length === 1 && isEmptyList(doc);
}

