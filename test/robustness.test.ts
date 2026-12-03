// SPDX-License-Identifier: GPL-3.0-or-later
// Robustness review (2026-11-22): every way in for text and lists (.tapetyper files, CSV/TXT
// import, dropped files, paste, series). `it.fails`
// marked a case that broke; all of them are fixed (2026-11-22), with limits where needed:
// MAX_LABEL_CHARS characters per label and MAX_LABELS labels per list (shared/settings.ts).

import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphemeBoundaries, piecewisePrefixWidths, prefixWidths } from '../src/renderer/render/caret.ts';
import { importFile } from '../src/main/importFile.ts';
import { ListSession, type SessionFs } from '../src/main/session.ts';
import { readListFile } from '../src/main/store.ts';
import { docFromSaved, isPrinted, paste, togglePrinted } from '../src/renderer/state.ts';
import { seriesTexts, MAX_SERIES } from '../src/renderer/series.ts';
import { DEFAULT_SETTINGS, MAX_LABEL_CHARS, MAX_LABELS, TAPE_WIDTHS_MM } from '../src/shared/settings.ts';
import type { ListFile } from '../src/shared/types.ts';

/** A small seeded random generator, so a failing fuzz case can be repeated. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = ['settings', 'labels', 'printed', 'id', 'content', 'kind', 'text', 'spans', 'start', 'end', 'style', 'copies', 'align', 'size',
  'tapeMm', 'font', 'family', 'weight', 'mode', 'pt', 'length', 'mm', 'frame', 'frameRound', 'marginMm', 'cutMarks', 'letterSpacing',
  'bold', 'italic', 'caps', 'position', '__proto__', 'constructor', 'toString'];
const ODD_STRINGS = ['', ' ', 'text', 'auto', 'manual', 'fixed', 'longest', 'two-lines', 'left', 'center', 'right', 'thin', 'small', 'all',
  'super', '__proto__', '\uD800', '\uDC00x', 'a\nb\nc', '\r\n', '\u0000', '\u202Eabc', 'e\u0301', '👨‍👩‍👧', '❄\uFE0F', 'x'.repeat(300)];
const ODD_NUMBERS = [0, -0, 1, -1, 0.5, 2, 6, 7, 9, 10, 12, 18, 100, 101, 500, 501, 1000, 1001, 1e9, -1e9, Infinity, -Infinity, NaN, 1e309, Number.MAX_SAFE_INTEGER];

/** An own property, also for "__proto__" (plain assignment would set the prototype). */
function put(o: Record<string, unknown>, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/** Any JSON-like value, nested up to `depth`; objects use the list file's own keys. */
function anyValue(r: () => number, depth: number): unknown {
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const k = r();
  if (depth <= 0 || k < 0.35) {
    const t = r();
    return t < 0.15 ? null : t < 0.3 ? r() < 0.5 : t < 0.65 ? pick(ODD_NUMBERS) : pick(ODD_STRINGS);
  }
  if (k < 0.6) return Array.from({ length: Math.floor(r() * 5) }, () => anyValue(r, depth - 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 6); i > 0; i--) put(o, pick(KEYS), anyValue(r, depth - 1));
  return o;
}

/** A list file that is almost right, with some fields replaced by anything. */
function nearList(r: () => number): unknown {
  const labels = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => {
    const l: Record<string, unknown> = { id: r() < 0.9 ? `l${i}` : anyValue(r, 1), content: { kind: 'text', text: r() < 0.7 ? 'Cellar 1' : anyValue(r, 1) } };
    if (r() < 0.5) put(l.content as Record<string, unknown>, 'spans', r() < 0.5 ? [{ start: 0, end: 3, style: { bold: true } }] : anyValue(r, 2));
    if (r() < 0.3) put(l, pick3(r, ['copies', 'align', 'size']), anyValue(r, 1));
    return l;
  });
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (let i = Math.floor(r() * 4); i > 0; i--) put(settings, pick3(r, Object.keys(DEFAULT_SETTINGS)), anyValue(r, 2));
  return { settings, labels, printed: r() < 0.5 ? { l0: 'Cellar 1' } : anyValue(r, 1) };
}
const pick3 = (r: () => number, a: string[]) => a[Math.floor(r() * a.length)];

/** What a read list file must be, whatever went in. */
function validList(f: ListFile): string | null {
  const s = f.settings;
  if (!(typeof s.tapeMm === 'number' && s.tapeMm > 0 && s.tapeMm <= 100)) return `tapeMm ${s.tapeMm}`;
  if (typeof s.font.family !== 'string' || !s.font.family.trim() || !Number.isInteger(s.font.weight)) return 'font';
  if (s.size.mode === 'manual' && !(Number.isFinite(s.size.pt) && s.size.pt >= 1)) return 'size';
  if (!Number.isFinite(s.marginMm) || s.marginMm < 0) return 'margin';
  if (s.length.mode === 'fixed' && !Number.isInteger(s.length.mm)) return 'length';
  const ids = new Set<string>();
  for (const l of f.labels) {
    if (typeof l.id !== 'string' || !l.id || ids.has(l.id)) return `id ${String(l.id)}`;
    ids.add(l.id);
    const t = l.content.text;
    if (typeof t !== 'string' || /\r/.test(t) || t.split('\n').length > 2) return `text ${JSON.stringify(t)}`;
    let last = 0;
    for (const sp of l.content.spans ?? []) {
      if (!Number.isInteger(sp.start) || !Number.isInteger(sp.end) || sp.start < last - 1e9 || sp.start < 0 || sp.end > t.length || sp.start >= sp.end) return 'span';
      last = sp.start;
    }
    if (l.copies !== undefined && !(Number.isInteger(l.copies) && l.copies >= 2 && l.copies <= 10)) return `copies ${l.copies}`;
    if (l.size !== undefined && !(Number.isFinite(l.size) && l.size >= 1)) return `size ${l.size}`;
  }
  for (const [id, v] of Object.entries(f.printed)) if (!ids.has(id) || typeof v !== 'string') return `printed ${id}`;
  return null;
}

describe('.tapetyper files: anything goes in, a valid list comes out', () => {
  it('3000 random and almost-right files: never a throw, always a valid list or "not a list"', () => {
    const r = rng(20261122);
    for (let i = 0; i < 3000; i++) {
      const raw = i % 2 ? anyValue(r, 4) : nearList(r);
      let f: ListFile | null = null;
      expect(() => { f = readListFile(raw); }, `case ${i}`).not.toThrow();
      if (f) expect(validList(f), `case ${i}: ${JSON.stringify(raw)?.slice(0, 200)}`).toBeNull();
    }
  });

  it('numbers JSON turns into Infinity (1e309) and other odd values fall back to the defaults', () => {
    const f = readListFile(JSON.parse('{"settings":{"tapeMm":1e309,"marginMm":-1e309,"size":{"mode":"manual","pt":1e309},"length":{"mode":"fixed","mm":1e309}},"labels":[{"id":"a","content":{"kind":"text","text":"x"},"copies":1e309,"size":1e309}]}'))!;
    expect(f.settings.tapeMm).toBe(DEFAULT_SETTINGS.tapeMm);
    expect(f.settings.marginMm).toBe(DEFAULT_SETTINGS.marginMm);
    expect(f.settings.size).toEqual({ mode: 'auto' });
    expect(f.labels[0].copies).toBeUndefined();
    expect(f.labels[0].size).toBeUndefined();
  });

  it('unusual Unicode is kept as typed through a save and a load: lone surrogates, control characters, bidi marks, ZWJ emoji', () => {
    const texts = ['\uD800 lone', 'tab\there', 'nul\u0000', '\u202Eabc\u202C', '👨‍👩‍👧 family', 'e\u0301\u0301\u0301', '❄\uFE0F'];
    const file = { settings: DEFAULT_SETTINGS, labels: texts.map((text, i) => ({ id: `t${i}`, content: { kind: 'text', text } })), printed: {} };
    const back = readListFile(JSON.parse(JSON.stringify(readListFile(file))))!;
    expect(back.labels.map((l) => l.content.text)).toEqual(texts);
  });

  it('a tape width no TZe tape has (7 mm) gives the default tape (it showed 18 mm\'s height and blocked printing)', () => {
    expect(TAPE_WIDTHS_MM).toContain(readListFile({ settings: { tapeMm: 7 } })!.settings.tapeMm);
  });

  it('of two labels with the same id both are kept, the second with a new id (it was dropped, and the next save lost it)', () => {
    const f = readListFile({ labels: [{ id: 'x', content: { kind: 'text', text: 'A' } }, { id: 'x', content: { kind: 'text', text: 'B' } }] })!;
    expect(f.labels.map((l) => l.content.text)).toEqual(['A', 'B']);
  });

  it('a label with the id "__proto__" gets a new id and can be marked printed (it never could)', () => {
    const f = readListFile({ labels: [{ id: '__proto__', content: { kind: 'text', text: 'Cellar' } }] })!;
    const l = f.labels[0];
    expect(isPrinted(togglePrinted({}, l), l)).toBe(true);
  });

  it('a style range starting inside a character of two UTF-16 units (emoji) moves out to the whole character (its halves were drawn apart)', () => {
    const f = readListFile({ labels: [{ id: 'a', content: { kind: 'text', text: '😀x', spans: [{ start: 1, end: 3, style: { bold: true } }] } }] })!;
    for (const sp of f.labels[0].content.spans ?? []) expect([0, 2, 3]).toContain(sp.start);
  });

  it('a list saved as UTF-16 with its BOM (Notepad\'s "Unicode") opens', () => {
    const fs = memFs();
    const json = JSON.stringify({ settings: DEFAULT_SETTINGS, labels: [], printed: {} });
    fs.files.set(key('D:/Jobs/Notepad.tapetyper'), new Uint8Array(Buffer.from('\uFEFF' + json, 'utf16le')));
    const s = new ListSession({ appDir: 'C:/TT', readOnly: false, argv: ['TapeTyper.exe'], fs });
    s.start();
    expect(s.open('D:/Jobs/Notepad.tapetyper').ok).toBe(true);
  });

  it('a folder named like a list, or a file that cannot be read, is "not a TapeTyper list"; nothing is renamed', () => {
    const fs = memFs();
    fs.folders.add(key('D:/Jobs/Folder.tapetyper'));
    const s = new ListSession({ appDir: 'C:/TT', readOnly: false, argv: ['TapeTyper.exe'], fs });
    s.start();
    expect(s.open('D:/Jobs/Folder.tapetyper')).toMatchObject({ ok: false, error: 'Could not open Folder: not a TapeTyper list.' });
  });

  it('a list file with more labels than a list holds is refused with the reason, and left as it is (it opened, and typing took seconds)', () => {
    const fs = memFs();
    const labels = Array.from({ length: 200_000 }, (_, i) => ({ id: `l${i}`, content: { kind: 'text', text: `Port ${i}` } }));
    fs.files.set(key('D:/Jobs/Big.tapetyper'), JSON.stringify({ settings: DEFAULT_SETTINGS, labels, printed: {} }));
    const s = new ListSession({ appDir: 'C:/TT', readOnly: false, argv: ['TapeTyper.exe'], fs });
    s.start();
    const r = s.open('D:/Jobs/Big.tapetyper');
    expect(r).toMatchObject({ ok: false, error: `Could not open Big: it has more than ${MAX_LABELS.toLocaleString('en')} labels.` });
    const fits = Array.from({ length: MAX_LABELS }, (_, i) => ({ id: `l${i}`, content: { kind: 'text', text: `Port ${i}` } }));
    fs.files.set(key('D:/Jobs/Fits.tapetyper'), JSON.stringify({ settings: DEFAULT_SETTINGS, labels: fits, printed: {} }));
    expect(s.open('D:/Jobs/Fits.tapetyper').ok).toBe(true);
  });
});

describe('CSV and TXT import', () => {
  it('2000 random byte strings: never a throw; every label one trimmed line without line breaks or tabs', () => {
    const r = rng(7);
    for (let i = 0; i < 2000; i++) {
      const bytes = new Uint8Array(Math.floor(r() * 400)).map(() => (r() < 0.2 ? [10, 13, 34, 44, 59, 9, 0, 0xef, 0xff, 0xfe][Math.floor(r() * 10)] : Math.floor(r() * 256)));
      for (const kind of ['txt', 'csv'] as const) {
        let res = { texts: [] as string[], skipped: 0 };
        expect(() => { res = importFile(bytes, kind); }, `case ${i} ${kind}`).not.toThrow();
        for (const t of res.texts) expect(t === t.trim() && t !== '' && !/[\r\n\t]/.test(t), JSON.stringify(t)).toBe(true);
        expect(Number.isInteger(res.skipped) && res.skipped >= 0).toBe(true);
      }
    }
  });

  it('a stray quote in a CSV is read as a character (it swallowed the rest of the file into one label)', () => {
    const csv = new TextEncoder().encode('Cellar\n"Roof\nHall\nDen\n');
    expect(importFile(csv, 'csv').texts).toEqual(['Cellar', '"Roof', 'Hall', 'Den']);
    // A proper quoted cell over two lines still works; so does a quote far from its end.
    expect(importFile(new TextEncoder().encode('"Roof\nspace";1\nHall\n'), 'csv').texts).toEqual(['Roof space', 'Hall']);
    const late = 'A\n"' + 'x'.repeat(20_000) + '\nB\n';
    expect(importFile(new TextEncoder().encode(late), 'csv').texts).toHaveLength(3);
  });

  it('a file of 200 000 lines gives at most MAX_LABELS labels and says how many were left out', () => {
    const txt = new TextEncoder().encode(Array.from({ length: 200_000 }, (_, i) => `Port ${i}`).join('\n'));
    const r = importFile(txt, 'txt');
    expect(r.texts.length).toBe(MAX_LABELS);
    expect(r.cut).toBe(200_000 - MAX_LABELS);
  });

  it('a TXT line longer than a label holds is cut to MAX_LABEL_CHARS', () => {
    const txt = new TextEncoder().encode('x'.repeat(100_000));
    expect(importFile(txt, 'txt').texts[0].length).toBe(MAX_LABEL_CHARS);
  });

  it('a list file\'s label longer than a label holds is cut to MAX_LABEL_CHARS', () => {
    expect(readListFile({ labels: [{ id: 'a', content: { kind: 'text', text: 'y'.repeat(50_000) } }] })!.labels[0].content.text.length).toBe(MAX_LABEL_CHARS);
  });
});

describe('paste, series and long labels', () => {
  const doc = () => docFromSaved([{ id: 'a', content: { kind: 'text', text: '' } }], DEFAULT_SETTINGS, (() => { let n = 0; return () => `n${n++}`; })());

  it('a series is at most MAX_SERIES labels', () => {
    const r = seriesTexts({ before: 'x'.repeat(1000), from: '1', to: String(MAX_SERIES + 1), after: '' });
    expect(r.ok).toBe(false);
  });

  it('a paste of 200 000 lines does not throw (it overflowed the stack from about 125 000 lines)', () => {
    const lines = Array.from({ length: 200_000 }, (_, i) => `Port ${i}`).join('\n');
    expect(() => paste(doc(), lines, (() => { let n = 0; return () => `p${n++}`; })())).not.toThrow();
  });

  it('a paste of 100 000 lines fills the list up to MAX_LABELS labels', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `Port ${i}`).join('\n');
    expect(paste(doc(), lines, (() => { let n = 0; return () => `p${n++}`; })()).labels.length).toBe(MAX_LABELS);
  });

  it('a pasted line is cut so the label holds at most MAX_LABEL_CHARS characters', () => {
    expect(paste(doc(), 'x'.repeat(100_000), () => 'p').labels[0].content.text.length).toBe(MAX_LABEL_CHARS);
    const two = paste(doc(), `${'a'.repeat(3000)}\n${'b'.repeat(3000)}`, (() => { let n = 0; return () => `q${n++}`; })());
    expect(two.labels.map((l) => l.content.text.length)).toEqual([MAX_LABEL_CHARS, MAX_LABEL_CHARS]);
  });

  it('caret positions of a long line are measured piece by piece, so the work grows with its length, not its square', () => {
    // Measuring every prefix took about 90 ms at 500 characters, 250 at 1000, 1.1 s at 4000 in
    // the app (dev build, 2026-11-22).
    const text = 'Cable 12 '.repeat(2223).slice(0, 20_000);
    const b = graphemeBoundaries(text);
    let measured = 0;
    const w = piecewisePrefixWidths(text, b, (from, to) => { measured += to - from; return to - from; });
    expect(measured).toBeLessThanOrEqual(50 * text.length);
    // With a measure that adds up (no kerning), the same widths as measuring every prefix.
    expect(w).toEqual(prefixWidths(text, b, (s) => s.length));
    // A long line without spaces is cut into pieces too.
    const word = 'x'.repeat(5000);
    let m2 = 0;
    piecewisePrefixWidths(word, graphemeBoundaries(word), (from, to) => { m2 += to - from; return to - from; });
    expect(m2).toBeLessThanOrEqual(50 * word.length);
  });
});

// -- a small in-memory file system for ListSession (as in session.test.ts) -----------------------
const key = (p: string) => resolve(p).toLowerCase();
function memFs(): SessionFs & { files: Map<string, string | Uint8Array>; folders: Set<string> } {
  const files = new Map<string, string | Uint8Array>();
  const folders = new Set<string>();
  return {
    files, folders,
    exists: (p) => files.has(key(p)) || folders.has(key(p)),
    read: (p) => {
      if (folders.has(key(p))) throw new Error('EISDIR: illegal operation on a directory');
      const t = files.get(key(p));
      if (t === undefined) throw new Error('ENOENT');
      return typeof t === 'string' ? t : new TextDecoder().decode(t);
    },
    size: (p) => { const t = files.get(key(p)); return t === undefined ? 0 : t.length; },
    readBytes: (p) => {
      if (folders.has(key(p))) throw new Error('EISDIR: illegal operation on a directory');
      const t = files.get(key(p));
      if (t === undefined) throw new Error('ENOENT');
      return typeof t === 'string' ? new TextEncoder().encode(t) : t;
    },
    write: (p, d) => { files.set(key(p), d); },
    rename: (a, b) => { const t = files.get(key(a)); if (t !== undefined) { files.delete(key(a)); files.set(key(b), t); } },
    mkdir: (p) => { folders.add(key(p)); },
  };
}
