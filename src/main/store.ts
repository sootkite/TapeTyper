// SPDX-License-Identifier: GPL-3.0-or-later
// The saved files (plan sections 2, 5, 9; v0.32.0): tapetyper.json next to the exe with the
// app state, and one `.tapetyper` file per list. Load + validate, debounced save (500 ms)
// written to a temp file and renamed over the old one. A read-only app folder means: keep
// working without saving.

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { type Align, type AppFile, type FrameChoice, type Label, type LengthSetting, type ListFile, type Settings, type SizeSetting, type StyleOverride, type StyleSpan, type TextStyle } from '../shared/types.ts';
import { DEFAULT_SETTINGS, LIST_FORMAT_VERSION, FIXED_MAX_MM, FIXED_MIN_MM, MAX_COPIES, MAX_LABEL_CHARS, SIDE_MARGIN_MAX_MM, SIDE_MARGIN_MIN_MM, TAPE_DOTS_180, TAPE_WIDTHS_MM, TZE_WIDTHS_MM } from '../shared/settings.ts';
import { readWindowState } from './windowState.ts';

export { DEFAULT_SETTINGS };

export const FILE_NAME = 'tapetyper.json';
export const SAVE_DEBOUNCE_MS = 500;

/** Seeded with the 180-dpi rows of ptouch-rs tape.rs (shared/settings.ts); learned from `ptouch info` later. */
export const SEED_TAPE_DOTS: Record<string, number> = Object.fromEntries(TAPE_WIDTHS_MM.map((mm) => [`180:${mm}`, TAPE_DOTS_180[mm]]));

/** An empty list with the default settings. */
export function defaultList(): ListFile {
  return { settings: structuredClone(DEFAULT_SETTINGS), labels: [], printed: {} };
}

/** A fresh app file: no recent lists, the seeded tape heights. */
export function defaultApp(): AppFile {
  return { recent: [], tapeDots: { ...SEED_TAPE_DOTS } };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readSettings(v: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (!isObj(v)) return structuredClone(d);
  // A width TZe tape comes in; anything else (7 mm) is the default (robustness review).
  const tapeMm = typeof v.tapeMm === 'number' && TZE_WIDTHS_MM.includes(v.tapeMm) ? v.tapeMm : d.tapeMm;
  const f = isObj(v.font) ? v.font : {};
  const family = typeof f.family === 'string' && f.family.trim() ? f.family : d.font.family;
  const weight = typeof f.weight === 'number' && f.weight >= 1 && f.weight <= 1000 ? Math.round(f.weight) : d.font.weight;
  let size: SizeSetting = { mode: 'auto' };
  if (isObj(v.size) && v.size.mode === 'two-lines') size = { mode: 'two-lines' };
  if (isObj(v.size) && v.size.mode === 'manual' && typeof v.size.pt === 'number' && v.size.pt >= 1 && v.size.pt <= 500) {
    size = { mode: 'manual', pt: v.size.pt };
  }
  return { tapeMm, font: { family, weight }, size, style: readStyle(v.style), length: readLength(v.length), frame: readFrame(v.frame),
    frameRound: v.frameRound === true, marginMm: readMm(v.marginMm, SIDE_MARGIN_MIN_MM, SIDE_MARGIN_MAX_MM, d.marginMm), align: readAlign(v.align) ?? d.align,
    cutMarks: v.cutMarks === 'ticks' || v.cutMarks === 'line' || v.cutMarks === 'dashed' || v.cutMarks === 'none' ? v.cutMarks : d.cutMarks,
    letterSpacing: v.letterSpacing === 'narrow' || v.letterSpacing === 'wide' ? v.letterSpacing : d.letterSpacing };
}

/** The frame: one of the four choices; anything else is none. */
function readFrame(v: unknown): FrameChoice {
  return v === 'thin' || v === 'medium' || v === 'thick' ? v : 'none';
}

/** An alignment, or undefined when missing or bad. */
function readAlign(v: unknown): Align | undefined {
  return v === 'left' || v === 'center' || v === 'right' ? v : undefined;
}

/** A length in mm: kept within its limits, to 0.1 mm; missing or bad = the default. */
function readMm(v: unknown, min: number, max: number, def: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  return Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
}

/** Length setting: Fixed keeps a whole number of mm from FIXED_MIN_MM to FIXED_MAX_MM; else Auto. */
function readLength(v: unknown): LengthSetting {
  if (!isObj(v)) return { mode: 'auto' };
  if (v.mode === 'longest') return { mode: 'longest' };
  if (v.mode === 'fixed' && typeof v.mm === 'number' && Number.isFinite(v.mm)) {
    return { mode: 'fixed', mm: Math.max(FIXED_MIN_MM, Math.min(FIXED_MAX_MM, Math.round(v.mm))) };
  }
  return { mode: 'auto' };
}

/** Style ranges of one label: only well-formed ranges inside the text are kept. */
/** True between the two UTF-16 units of one character (an emoji, a rare letter). */
const insidePair = (text: string, i: number) => i > 0 && i < text.length && /[\uD800-\uDBFF]/.test(text[i - 1]) && /[\uDC00-\uDFFF]/.test(text[i]);

function readSpans(v: unknown, text: string): StyleSpan[] {
  const length = text.length;
  if (!Array.isArray(v)) return [];
  const out: StyleSpan[] = [];
  for (const r of v) {
    if (!isObj(r) || !Number.isInteger(r.start) || !Number.isInteger(r.end) || !isObj(r.style)) continue;
    // A range never splits a character in two: its ends move out to whole characters
    // (robustness review: an emoji's halves were drawn apart).
    const start = insidePair(text, r.start as number) ? (r.start as number) - 1 : (r.start as number);
    const end = insidePair(text, r.end as number) ? (r.end as number) + 1 : (r.end as number);
    if (start < 0 || end > length || start >= end) continue;
    const s = r.style;
    const style: StyleOverride = {};
    for (const k of ['bold', 'italic', 'underline', 'strike'] as const) if (typeof s[k] === 'boolean') style[k] = s[k] as boolean;
    if (s.caps === 'none' || s.caps === 'all' || s.caps === 'small') style.caps = s.caps;
    if (s.position === 'normal' || s.position === 'super' || s.position === 'sub') style.position = s.position;
    if (Object.keys(style).length) out.push({ start, end, style });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The list style; missing or bad values give the plain style. */
function readStyle(v: unknown): TextStyle {
  const s = isObj(v) ? v : {};
  const flag = (k: string) => s[k] === true;
  const caps = s.caps === 'all' || s.caps === 'small' ? s.caps : 'none';
  return { bold: flag('bold'), italic: flag('italic'), caps, underline: flag('underline'), strike: flag('strike') };
}

function readLabels(v: unknown): Label[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: Label[] = [];
  for (const item of v) {
    if (!isObj(item) || typeof item.id !== 'string' || !item.id) continue;
    const c = item.content;
    if (!isObj(c) || c.kind !== 'text' || typeof c.text !== 'string') continue;
    // A second label with the same id, or the id "__proto__" (it cannot be a key of the printed
    // marks), gets a new id instead of being dropped or never marked (robustness review).
    const id = seen.has(item.id) || item.id === '__proto__' ? randomUUID() : item.id;
    seen.add(id);
    // At most one line break, '\n': '\r' and any further break become spaces, one for one, so
    // the ranges keep their places. At most MAX_LABEL_CHARS (more cannot be printed).
    const nl = c.text.indexOf('\n');
    const text = c.text.replace(/[\r\n]/g, (ch: string, at: number) => (ch === '\n' && at === nl ? ch : ' ')).slice(0, MAX_LABEL_CHARS);
    const spans = readSpans(c.spans, text);
    const label: Label = { id, content: spans.length ? { kind: 'text', text, spans } : { kind: 'text', text } };
    // Copies: a whole number, kept within 1 to MAX_COPIES; missing or bad = 1.
    if (typeof item.copies === 'number' && Number.isFinite(item.copies)) {
      const n = Math.max(1, Math.min(MAX_COPIES, Math.round(item.copies)));
      if (n > 1) label.copies = n;
    }
    // Own alignment: kept when valid.
    const align = readAlign(item.align);
    if (align) label.align = align;
    // Own size (v0.31.0): a pt size like the list's; bad = none.
    if (typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 1 && item.size <= 500) label.size = item.size;
    out.push(label);
  }
  return out;
}

export interface LoadResult<T> {
  file: T;
  /** Human text for the status bar, if something was wrong with the file. */
  notice?: string;
  /** False when the file could not be read (or the folder written): nothing is saved. */
  writable: boolean;
}

/** A list file's format version: its `version`, or 1 when it has none (or no usable one). */
export function listVersion(raw: unknown): number {
  const v = isObj(raw) ? raw.version : undefined;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
}

/** Saved by a newer TapeTyper (a higher format version): shown or refused, never saved back. */
export function isNewerList(raw: unknown): boolean {
  return listVersion(raw) > LIST_FORMAT_VERSION;
}

/** A list as it is written: the format version first (v0.36.2). */
export function listJson(file: ListFile): unknown {
  return { version: LIST_FORMAT_VERSION, ...file };
}

/**
 * Validate a list file. Unknown fields are dropped, bad values replaced by defaults, printed
 * entries for labels that no longer exist dropped (plan section 8). Older lists keep
 * opening: a missing or bad value gets its default (plan section 5). Null: not a list at all.
 */
export function readListFile(raw: unknown): ListFile | null {
  if (!isObj(raw)) return null;
  const labels = readLabels(raw.labels);
  const ids = new Set(labels.map((l) => l.id));
  const printed: Record<string, string> = {};
  if (isObj(raw.printed)) {
    for (const [id, text] of Object.entries(raw.printed)) if (ids.has(id) && typeof text === 'string') printed[id] = text;
  }
  return { settings: readSettings(raw.settings), labels, printed };
}

/** Validate the app file: recent lists (strings, at most MAX_RECENT), last folder, tape heights, the window (v0.37.0). */
export function readAppFile(raw: unknown): AppFile | null {
  if (!isObj(raw)) return null;
  const tapeDots: Record<string, number> = { ...SEED_TAPE_DOTS };
  if (isObj(raw.tapeDots)) {
    for (const [k, n] of Object.entries(raw.tapeDots)) {
      if (/^\d+:\d+(\.\d+)?$/.test(k) && typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 10000) tapeDots[k] = n;
    }
  }
  const recent = Array.isArray(raw.recent) ? raw.recent.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, MAX_RECENT) : [];
  const app: AppFile = { recent, tapeDots };
  if (typeof raw.lastFolder === 'string' && raw.lastFolder) app.lastFolder = raw.lastFolder;
  const win = readWindowState(raw.window);
  if (win) app.window = win;
  return app;
}

/** Recent lists kept in the app file and shown in the list menu (plan, v0.32.0). */
export const MAX_RECENT = 5;

/** 2026-11-15 14:32:05 -> "20261115-143205" (local time; valid in file names). */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export interface StoreFs {
  exists(path: string): boolean;
  read(path: string): string;
  /** Write a new file at `path` (the save's temporary file): whatever is there goes first. */
  write(path: string, data: string): void;
  rename(from: string, to: string): void;
}

export const nodeFs: StoreFs = {
  exists: existsSync,
  read: (p) => readFileSync(p, 'utf8'),
  // Security review: the temporary file was written through whatever stood at its name, so a
  // link planted there (`Kitchen.tapetyper.tmp` -> another file) would overwrite that file. Now
  // what stands there is removed (a link goes, not what it points to) and the file is created
  // new ('wx' fails if anything is there again).
  write: (p, d) => {
    rmSync(p, { force: true });
    writeFileSync(p, d, { encoding: 'utf8', flag: 'wx' });
  },
  rename: renameSync,
};

/** How a store reads and names its file. */
export interface StoreKind<T> {
  /** Validated content, or null when it is not such a file. */
  read(raw: unknown): T | null;
  /** The content of a missing file. */
  empty(): T;
  /** The file's name in messages: "tapetyper.json", "The Scratchpad". */
  title: string;
  /** Saved by a newer TapeTyper: shown, but nothing is saved, so nothing it holds is lost. */
  newer?(raw: unknown): boolean;
  /** What is written (default: the content itself). */
  toJson?(file: T): unknown;
}

export const APP_KIND: StoreKind<AppFile> = { read: readAppFile, empty: defaultApp, title: 'tapetyper.json' };
export const LIST_KIND: StoreKind<ListFile> = { read: readListFile, empty: defaultList, title: 'The Scratchpad', newer: isNewerList, toJson: listJson };

export class Store<T> {
  private pending: T | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writable: boolean;
  /** Last write error, for the status bar. */
  lastError: string | null = null;

  constructor(
    readonly path: string,
    canWrite: boolean,
    private readonly kind: StoreKind<T>,
    private readonly fs: StoreFs = nodeFs,
    private readonly debounceMs = SAVE_DEBOUNCE_MS,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.writable = canWrite;
  }

  load(): LoadResult<T> {
    const name = basename(this.path);
    const title = this.kind.title;
    if (!this.fs.exists(this.path)) return { file: this.kind.empty(), writable: this.writable };
    // Code review v0.8.1, bug 9: a file that cannot be read (locked by a virus scanner or a
    // sync tool) is not broken. It is left alone and nothing is saved this session, so the
    // list in it is never overwritten. Only broken JSON is renamed away, with a dated name so
    // an earlier backup is never overwritten.
    let text: string;
    try {
      text = this.fs.read(this.path);
    } catch (err) {
      this.writable = false;
      const why = err instanceof Error ? err.message : String(err);
      return {
        file: this.kind.empty(),
        notice: `${title} could not be read (${why}); it is left unchanged and nothing is saved this session.`,
        writable: false,
      };
    }
    let file: T | null = null;
    let raw: unknown = null;
    try {
      raw = JSON.parse(text.replace(/^\uFEFF/, ''));
      file = this.kind.read(raw);
    } catch { /* broken JSON */ }
    // Saved by a newer TapeTyper (v0.36.2): shown as far as this version understands it, but
    // never saved, so nothing in it is lost. Not renamed: it is not broken.
    if (file && this.kind.newer?.(raw)) {
      this.writable = false;
      return { file, notice: `${title} was saved by a newer TapeTyper; it is left unchanged and nothing is saved this session.`, writable: false };
    }
    if (file) return { file, writable: this.writable };
    const backup = `${name}.unreadable-${stamp(this.now())}`;
    let renamed = false;
    try {
      if (this.writable) {
        this.fs.rename(this.path, join(dirname(this.path), backup));
        renamed = true;
      }
    } catch { /* left in place */ }
    if (!renamed) this.writable = false;
    return {
      file: this.kind.empty(),
      notice: renamed
        ? `${title} could not be read; it was renamed to ${backup}.`
        : `${title} could not be read; it is left unchanged and nothing is saved this session.`,
      writable: this.writable,
    };
  }

  get canSave(): boolean { return this.writable; }

  /** Schedule a save; the last file within the debounce window wins. */
  save(file: T): void {
    if (!this.writable) return;
    this.pending = file;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }

  /** Write a pending save now (on quit). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const file = this.pending;
    this.pending = null;
    if (!file || !this.writable) return;
    const tmp = `${this.path}.tmp`;
    try {
      this.fs.write(tmp, JSON.stringify(this.kind.toJson ? this.kind.toJson(file) : file, null, 1));
      this.fs.rename(tmp, this.path);
      this.lastError = null;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    }
  }
}
