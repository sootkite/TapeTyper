// SPDX-License-Identifier: GPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILE_NAME, LIST_KIND, SEED_TAPE_DOTS, Store, defaultList, listVersion, readAppFile, readListFile, type StoreFs } from '../src/main/store.ts';
import { LIST_FORMAT_VERSION } from '../src/shared/settings.ts';
import type { ListFile } from '../src/shared/types.ts';

/** The list part of a file, as the tests until v0.31.0 read it. */
const readList = (raw: unknown) => ({ file: readListFile(raw) as ListFile });
/** A list store over `tapetyper.json` in `d` (the file name does not matter to the store). */
const mk = (d: string, w: boolean, fs?: StoreFs, ms?: number, now?: () => Date) => new Store<ListFile>(join(d, FILE_NAME), w, LIST_KIND, fs, ms, now);

const made: string[] = [];
function dir(): string {
  const d = mkdtempSync(join(tmpdir(), 'tapetyper-store-test-'));
  made.push(d);
  return d;
}
afterEach(() => {
  vi.useRealTimers();
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true });
});

const sample: ListFile = {
  settings: {
    tapeMm: 12, font: { family: 'Arial', weight: 700 }, size: { mode: 'manual', pt: 14 },
    style: { bold: true, italic: false, caps: 'small', underline: false, strike: true },
    length: { mode: 'fixed', mm: 60 },
    frame: 'medium',
    frameRound: true,
    marginMm: 3,
    align: 'left',
    cutMarks: 'dashed',
    letterSpacing: 'wide',
  },
  labels: [
    { id: 'a', content: { kind: 'text', text: 'Crème' } },
    { id: 'b', content: { kind: 'text', text: 'Crème brûlée' }, copies: 3 },
  ],
  printed: { a: 'Crème' },
};

describe('readListFile', () => {
  it("keeps a label's own size (v0.31.0) when it is a pt size, drops a bad one", () => {
    const f = JSON.parse(JSON.stringify(sample));
    f.labels[0].size = 14;
    f.labels[1].size = 'big';
    const r = readList(f);
    expect(r.file.labels[0].size).toBe(14);
    expect(r.file.labels[1].size).toBeUndefined();
  });

  it('keeps a valid file unchanged', () => {
    expect(readListFile(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
    expect(readListFile('junk')).toBeNull();
  });

  it('side margin 0 to 20 mm, to 0.1 mm; bad values give the default', () => {
    const s = (marginMm: unknown) => readList({ ...sample, settings: { ...sample.settings, marginMm } }).file.settings;
    expect(s(1.26)).toMatchObject({ marginMm: 1.3 });
    expect(s(-3)).toMatchObject({ marginMm: 0 });
    expect(s(99)).toMatchObject({ marginMm: 20 });
    expect(s(null)).toMatchObject({ marginMm: 2 });
    expect(s(Infinity)).toMatchObject({ marginMm: 2 });
  });

  it('Length: Fixed keeps whole mm from 10 to 1000; unknown modes and bad values give Auto; a bad frame is none', () => {
    const len = (length: unknown, frame?: unknown) => readList({ ...sample, settings: { ...sample.settings, length, frame } }).file.settings;
    expect(len({ mode: 'longest' }).length).toEqual({ mode: 'longest' });
    expect(len({ mode: 'fixed', mm: 59.6 }).length).toEqual({ mode: 'fixed', mm: 60 });
    expect(len({ mode: 'fixed', mm: 5 }).length).toEqual({ mode: 'fixed', mm: 10 });
    expect(len({ mode: 'fixed', mm: 15 }).length).toEqual({ mode: 'fixed', mm: 15 });
    expect(len({ mode: 'fixed', mm: 5000 }).length).toEqual({ mode: 'fixed', mm: 1000 });
    expect(len({ mode: 'fixed', mm: 'x' }).length).toEqual({ mode: 'auto' });
    expect(len({ mode: 'stretch' }).length).toEqual({ mode: 'auto' });
    expect(len('auto', 'yes').frame).toBe('none');
    expect(len(undefined, true).frame).toBe('none');
    expect(len(undefined, 'thick').frame).toBe('thick');
  });

  it('copies: a whole number from 1 to 10; others are kept within that or dropped', () => {
    const labels = [1, 2.4, 0, -5, 25, 'x', null, Infinity, 10].map((copies, i) => ({ id: `L${i}`, content: { kind: 'text', text: 'A' }, copies }));
    const r = readList({ ...sample, labels, printed: {} });
    expect(r.file.labels.map((l) => l.copies ?? 1)).toEqual([1, 2, 1, 1, 10, 1, 1, 1, 10]);
    expect('copies' in r.file.labels[0]).toBe(false); // 1 is not written
  });

  it('bad style values give the plain style', () => {
    const r = readList({ ...sample, settings: { ...sample.settings, style: { bold: 'yes', caps: 'tiny', strike: 1 } } });
    expect(r.file.settings.style).toEqual({ bold: false, italic: false, caps: 'none', underline: false, strike: false });
  });

  it('fills defaults for missing or bad values', () => {
    const r = readList({ settings: { tapeMm: -3, font: { family: '', weight: 'x' }, size: { mode: 'manual', pt: 0 } } });
    expect(r.file).toEqual(defaultList());
  });

  it('drops bad labels; a second label with an id gets a new one (robustness review); keeps the first line break only', () => {
    const r = readList({
      labels: [
        { id: 'a', content: { kind: 'text', text: 'x\r\ny' } },
        { id: 'b', content: { kind: 'text', text: 'a\nb\nc' } },
        { id: 'a', content: { kind: 'text', text: 'dup' } },
        { id: '', content: { kind: 'text', text: 'no id' } },
        { id: 'c', content: { kind: 'barcode', text: '1' } },
        'junk',
      ],
    });
    expect(r.file.labels.map((l) => l.content.text)).toEqual(['x \ny', 'a\nb c', 'dup']);
    expect(r.file.labels.slice(0, 2).map((l) => l.id)).toEqual(['a', 'b']);
    expect(r.file.labels[2].id).not.toMatch(/^(a|b)$/);
  });

  it('keeps Size "Fit two lines"', () => {
    const two = readList({ ...JSON.parse(JSON.stringify(sample)), settings: { ...sample.settings, size: { mode: 'two-lines' } } });
    expect(two.file.settings.size).toEqual({ mode: 'two-lines' });
  });

  it('drops printed marks whose label no longer exists', () => {
    const r = readList({ ...sample, printed: { a: 'Crème', gone: 'x', b: 5 } });
    expect(r.file.printed).toEqual({ a: 'Crème' });
  });

  it('keeps learned tape heights and the seeded ones', () => {
    const r = readAppFile({ tapeDots: { '180:24': 128, bad: 1, '180:9': 1.5 } });
    expect(r?.tapeDots).toEqual({ ...SEED_TAPE_DOTS, '180:24': 128 });
  });

});

describe('Store', () => {
  it('starts with defaults when there is no file', () => {
    const s = mk(dir(), true);
    expect(s.load()).toEqual({ file: defaultList(), writable: true });
  });

  it('round-trips through the file', () => {
    const d = dir();
    const s = mk(d, true, undefined, 0);
    s.save(sample);
    s.flush();
    expect(mk(d, true).load().file).toEqual(sample);
  });

  it('debounces saves by 500 ms; the last one wins', () => {
    vi.useFakeTimers();
    const d = dir();
    const s = mk(d, true);
    s.save({ ...sample, labels: [] });
    vi.advanceTimersByTime(300);
    s.save(sample);
    vi.advanceTimersByTime(300);
    expect(existsSync(join(d, FILE_NAME))).toBe(false);
    vi.advanceTimersByTime(250);
    expect(JSON.parse(readFileSync(join(d, FILE_NAME), 'utf8'))).toEqual({ version: LIST_FORMAT_VERSION, ...sample });
  });

  it('writes the format version first; a file without one reads as version 1 (v0.36.2)', () => {
    const d = dir();
    const s = mk(d, true, undefined, 0);
    s.save(sample);
    s.flush();
    const text = readFileSync(join(d, FILE_NAME), 'utf8');
    expect(Object.keys(JSON.parse(text))[0]).toBe('version');
    expect(JSON.parse(text).version).toBe(1);
    expect(listVersion(sample)).toBe(1);
    expect([listVersion({ version: 1 }), listVersion({ version: 'x' }), listVersion({ version: 0 }), listVersion({ version: 2 })]).toEqual([1, 1, 1, 2]);
    expect(mk(d, true).load().file).toEqual(sample);
  });

  it('a Scratchpad saved by a newer TapeTyper is shown but never saved back or renamed (v0.36.2)', () => {
    const d = dir();
    const newer = JSON.stringify({ version: LIST_FORMAT_VERSION + 1, ...sample, future: { keep: true } });
    writeFileSync(join(d, FILE_NAME), newer);
    const s = mk(d, true, undefined, 0);
    const r = s.load();
    expect(r.file).toEqual(sample);
    expect(r.writable).toBe(false);
    expect(r.notice).toMatch(/saved by a newer TapeTyper; it is left unchanged and nothing is saved/);
    s.save(defaultList());
    s.flush();
    expect(readFileSync(join(d, FILE_NAME), 'utf8')).toBe(newer);
    expect(readdirSync(d)).toEqual([FILE_NAME]);
  });

  it('writes through a temp file and leaves only tapetyper.json', () => {
    const d = dir();
    const calls: string[] = [];
    const s = mk(d, true, {
      exists: existsSync,
      read: (p) => readFileSync(p, 'utf8'),
      write: (p, data) => { calls.push(`write ${p.slice(d.length + 1)}`); writeFileSync(p, data); },
      rename: (a, b) => { calls.push(`rename ${a.slice(d.length + 1)} -> ${b.slice(d.length + 1)}`); rmSync(b, { force: true }); writeFileSync(b, readFileSync(a)); rmSync(a); },
    }, 0);
    s.save(sample);
    s.flush();
    expect(calls).toEqual([`write ${FILE_NAME}.tmp`, `rename ${FILE_NAME}.tmp -> ${FILE_NAME}`]);
    expect(readdirSync(d)).toEqual([FILE_NAME]);
  });

  it('does not write when the folder is read-only', () => {
    const d = dir();
    const s = mk(d, false, undefined, 0);
    s.save(sample);
    s.flush();
    expect(readdirSync(d)).toEqual([]);
  });

  it('renames broken JSON away with a dated name and starts fresh; a second backup does not overwrite the first', () => {
    const d = dir();
    writeFileSync(join(d, FILE_NAME), '{ not json');
    const r = mk(d, true, undefined, 0, () => new Date(2026, 10, 15, 14, 32, 5)).load();
    expect(r.file).toEqual(defaultList());
    expect(r.notice).toContain(`${FILE_NAME}.unreadable-20261115-143205`);
    expect(r.writable).toBe(true);
    writeFileSync(join(d, FILE_NAME), 'also broken');
    mk(d, true, undefined, 0, () => new Date(2026, 10, 16, 9, 0, 0)).load();
    expect(readdirSync(d).sort()).toEqual([`${FILE_NAME}.unreadable-20261115-143205`, `${FILE_NAME}.unreadable-20261116-090000`]);
  });

  it('a file that cannot be read (locked) is left alone and nothing is saved', () => {
    const d = dir();
    writeFileSync(join(d, FILE_NAME), JSON.stringify(sample));
    const s = mk(d, true, {
      exists: existsSync,
      read: () => { throw new Error('EBUSY: resource busy or locked'); },
      write: writeFileSync,
      rename: (a, b) => { throw new Error(`unexpected rename ${a} -> ${b}`); },
    }, 0);
    const r = s.load();
    expect(r.writable).toBe(false);
    expect(s.canSave).toBe(false);
    expect(r.notice).toMatch(/could not be read \(EBUSY.*nothing is saved/);
    s.save(defaultList());
    s.flush();
    expect(JSON.parse(readFileSync(join(d, FILE_NAME), 'utf8'))).toEqual(sample);
    expect(readdirSync(d)).toEqual([FILE_NAME]);
  });

  it('reads a file with a UTF-8 BOM', () => {
    const d = dir();
    writeFileSync(join(d, FILE_NAME), '﻿' + JSON.stringify(sample));
    expect(mk(d, true).load().file).toEqual(sample);
  });

  it('reports a write error instead of throwing', () => {
    const d = dir();
    const s = mk(join(d, 'missing-folder'), true, undefined, 0);
    s.save(sample);
    expect(() => s.flush()).not.toThrow();
    expect(s.lastError).toBeTruthy();
  });
});

describe('style ranges in the file (v0.13.0)', () => {
  it('keeps well-formed ranges, drops broken ones', () => {
    const r = readList({ ...sample, labels: [{ id: 'a', content: { kind: 'text', text: 'Crème', spans: [
      { start: 0, end: 2, style: { bold: true, position: 'super', junk: 1 } },
      { start: 3, end: 99, style: { italic: true } },
      { start: 2, end: 2, style: { italic: true } },
      { start: 1, end: 3, style: { caps: 'tiny' } },
    ] } }] });
    expect(r.file.labels[0].content.spans).toEqual([{ start: 0, end: 2, style: { bold: true, position: 'super' } }]);
  });
});

describe('one set of defaults and limits (shared/settings.ts, architecture review after v0.34.1)', () => {
  it('a new list, the seeded tape heights and the file checks follow them', async () => {
    const s = await import('../src/shared/settings.ts');
    expect(defaultList().settings).toEqual(s.DEFAULT_SETTINGS);
    expect(Object.keys(SEED_TAPE_DOTS).map((k) => Number(k.split(':')[1]))).toEqual([...s.TAPE_WIDTHS_MM]);
    // v0.36.0: 3.5 to 24 mm, narrowest first; a list for 3.5 or 24 mm tape keeps it.
    expect(s.TAPE_WIDTHS_MM).toEqual([3.5, 6, 9, 12, 18, 24]);
    expect([SEED_TAPE_DOTS['180:3.5'], SEED_TAPE_DOTS['180:24']]).toEqual([24, 128]);
    expect([3.5, 24].map((mm) => readListFile({ settings: { tapeMm: mm } })!.settings.tapeMm)).toEqual([3.5, 24]);
    const label = (copies: number) => ({ id: 'a', content: { kind: 'text', text: 'x' }, copies });
    expect(readListFile({ labels: [label(s.MAX_COPIES)] })!.labels[0].copies).toBe(s.MAX_COPIES);
    expect(readListFile({ labels: [label(s.MAX_COPIES + 5)] })!.labels[0].copies).toBe(s.MAX_COPIES);
    const fixed = (mm: number) => readListFile({ settings: { length: { mode: 'fixed', mm } } })!.settings.length;
    expect([fixed(s.FIXED_MIN_MM - 1), fixed(s.FIXED_MAX_MM + 1)]).toEqual([{ mode: 'fixed', mm: s.FIXED_MIN_MM }, { mode: 'fixed', mm: s.FIXED_MAX_MM }]);
    const margin = (marginMm: number) => readListFile({ settings: { marginMm } })!.settings.marginMm;
    expect([margin(-1), margin(99)]).toEqual([s.SIDE_MARGIN_MIN_MM, s.SIDE_MARGIN_MAX_MM]);
    const { MORE_OPTION_DEFAULTS } = await import('../src/renderer/wording.ts');
    const d = s.DEFAULT_SETTINGS;
    expect(MORE_OPTION_DEFAULTS).toEqual({ frame: d.frame, marginMm: d.marginMm, letterSpacing: d.letterSpacing, cutMarks: d.cutMarks });
  });
});

describe('the save\'s temporary file (security review)', () => {
  it('a file left at its name is replaced; the list is saved', () => {
    const d = dir();
    writeFileSync(join(d, `${FILE_NAME}.tmp`), 'left over');
    const s = mk(d, true, undefined, 0);
    s.save(sample);
    s.flush();
    expect(s.lastError).toBeNull();
    expect(readListFile(JSON.parse(readFileSync(join(d, FILE_NAME), 'utf8')))!.labels).toHaveLength(2);
    expect(existsSync(join(d, `${FILE_NAME}.tmp`))).toBe(false);
  });

  it('a hard link planted at its name is not written through: the other file stays as it was', async () => {
    const { linkSync } = await import('node:fs');
    const d = dir();
    const victim = join(d, 'important.txt');
    writeFileSync(victim, 'mine');
    linkSync(victim, join(d, `${FILE_NAME}.tmp`));
    const s = mk(d, true, undefined, 0);
    s.save(sample);
    s.flush();
    expect(readFileSync(victim, 'utf8')).toBe('mine');
    expect(readListFile(JSON.parse(readFileSync(join(d, FILE_NAME), 'utf8')))!.labels).toHaveLength(2);
  });

  it('a link planted at its name is not written through: the file it points to stays as it was', async (ctx) => {
    const { symlinkSync } = await import('node:fs');
    const d = dir();
    const victim = join(d, 'important.txt');
    writeFileSync(victim, 'mine');
    try {
      symlinkSync(victim, join(d, `${FILE_NAME}.tmp`), 'file');
    } catch {
      ctx.skip(); // Windows lets only admins and Developer Mode create links
      return;
    }
    const s = mk(d, true, undefined, 0);
    s.save(sample);
    s.flush();
    expect(readFileSync(victim, 'utf8')).toBe('mine');
    expect(readListFile(JSON.parse(readFileSync(join(d, FILE_NAME), 'utf8')))!.labels).toHaveLength(2);
  });
});
