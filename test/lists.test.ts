// SPDX-License-Identifier: GPL-3.0-or-later
// Lists (v0.32.0, plan section 4, Lists): file names, recent lists, the start file, the app file.
import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { addRecent, dropRecent, listArg, listName, samePath, scratchPath, withListExt } from '../src/main/lists.ts';
import { MAX_RECENT, SEED_TAPE_DOTS, defaultApp, listJson, readAppFile, readListFile } from '../src/main/store.ts';
import { readFileSync, readdirSync } from 'node:fs';

const app = resolve('C:/TapeTyper');
const scratch = scratchPath(app);
const p = (name: string) => resolve(`D:/Labels/${name}.tapetyper`);

describe('list files', () => {
  it('the Scratchpad lives in Lists next to the app', () => {
    expect(scratch).toBe(join(app, 'Lists', 'Scratchpad.tapetyper'));
  });

  it('a list is named after its file, without the extension', () => {
    expect(listName(p('Fuse box'))).toBe('Fuse box');
    expect(listName('D:/x/Kitchen.TAPETYPER')).toBe('Kitchen');
    expect(listName('D:/x/notes.txt')).toBe('notes.txt');
  });

  it('the save dialog\'s path gets the extension when it has none', () => {
    expect(withListExt('D:/x/House')).toBe('D:/x/House.tapetyper');
    expect(withListExt('D:/x/House.tapetyper')).toBe('D:/x/House.tapetyper');
  });

  it('paths compare as Windows does: case and form do not matter', () => {
    expect(samePath('D:/Labels/House.tapetyper', 'd:\\labels\\HOUSE.tapetyper')).toBe(true);
    expect(samePath(p('House'), p('Kitchen'))).toBe(false);
  });
});

describe('recent lists', () => {
  it('newest first, no doubles, at most five, never the Scratchpad', () => {
    let r: string[] = [];
    for (const n of ['A', 'B', 'C']) r = addRecent(r, p(n), scratch);
    expect(r).toEqual([p('C'), p('B'), p('A')]);
    r = addRecent(r, p('A').toUpperCase(), scratch);
    expect(r.map(listName)).toEqual(['A', 'C', 'B']);
    expect(addRecent(r, scratch, scratch)).toEqual(r);
    for (const n of ['D', 'E', 'F', 'G']) r = addRecent(r, p(n), scratch);
    expect(r).toHaveLength(MAX_RECENT);
    expect(r[0]).toBe(p('G'));
  });

  it('a file that is gone is dropped', () => {
    expect(dropRecent([p('A'), p('B')], p('a'))).toEqual([p('B')]);
  });
});

describe('the start file', () => {
  it('is the first .tapetyper argument that exists; argv[0] is the exe', () => {
    const exists = (f: string) => f.includes('House') || f.endsWith('TapeTyper.exe');
    expect(listArg(['C:/TapeTyper/TapeTyper.exe', 'D:/Labels/House.tapetyper'], exists)).toBe(resolve('D:/Labels/House.tapetyper'));
    expect(listArg(['C:/TapeTyper/TapeTyper.exe', '--flag', 'D:/Labels/Gone.tapetyper'], exists)).toBeNull();
    expect(listArg(['C:/TapeTyper/House.tapetyper'], exists)).toBeNull();
    expect(listArg(['TapeTyper.exe', 'D:/notes.txt'], () => true)).toBeNull();
  });

  it('takes a relative path from the folder the launch was started in', () => {
    const seen: string[] = [];
    const exists = (f: string) => { seen.push(f); return true; };
    expect(listArg(['TapeTyper.exe', 'House.tapetyper'], exists, 'D:/Jobs')).toBe(resolve('D:/Jobs/House.tapetyper'));
    expect(seen).toEqual([resolve('D:/Jobs/House.tapetyper')]);
    expect(listArg(['TapeTyper.exe', 'E:/Other/Shed.tapetyper'], () => true, 'D:/Jobs')).toBe(resolve('E:/Other/Shed.tapetyper'));
  });
});

describe('the app file (tapetyper.json)', () => {
  it('keeps recent lists (strings, at most five), the last folder and the tape heights', () => {
    const r = readAppFile({ recent: ['a', 5, '', 'b', 'c', 'd', 'e', 'f'], lastFolder: 'D:/Labels', tapeDots: { '180:24': 128 } });
    expect(r).toEqual({ recent: ['a', 'b', 'c', 'd', 'e'], lastFolder: 'D:/Labels', tapeDots: { ...SEED_TAPE_DOTS, '180:24': 128 } });
  });

  it('keeps the window state (v0.37.0); a bad one is dropped, the rest kept', () => {
    expect(readAppFile({ recent: ['a'], window: { x: 10, y: 20, width: 900, height: 600, maximized: true } })?.window).toEqual({ x: 10, y: 20, width: 900, height: 600, maximized: true });
    const bad = readAppFile({ recent: ['a'], window: { x: 'left' } });
    expect(bad?.window).toBeUndefined();
    expect(bad?.recent).toEqual(['a']);
  });

  it('an old file with labels and settings keeps only what the app file has; junk is no app file', () => {
    expect(readAppFile({ settings: {}, labels: [{ id: 'a' }], printed: {} })).toEqual(defaultApp());
    expect(readAppFile([1, 2])).toBeNull();
  });
});

describe('the example lists (examples/, shipped in Lists)', () => {
  const dir = resolve(__dirname, '..', 'examples');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tapetyper'));

  it('are three, named "Example - … (N mm)" after the tape they are for', () => {
    expect(files).toHaveLength(3);
    for (const f of files) {
      const m = /^Example - .+ \((\d+) mm\)\.tapetyper$/.exec(f);
      expect(m).not.toBeNull();
      const list = readListFile(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      expect(list?.settings.tapeMm).toBe(Number(m?.[1]));
    }
  });

  it('read back unchanged, 5 or 6 labels each and one at the end to continue (empty, or only its number: "F7 · ")', () => {
    for (const f of files) {
      const raw = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const list = readListFile(raw);
      // As TapeTyper would write it again, the format version first (v0.36.2).
      expect(listJson(list!)).toEqual(raw);
      expect(Object.keys(raw)[0]).toBe('version');
      const texts = list!.labels.map((l) => l.content.text);
      expect(texts.length).toBeGreaterThanOrEqual(6);
      expect(texts.length).toBeLessThanOrEqual(7);
      expect(texts[texts.length - 1]).toMatch(/^(F\d+ · )?$/);
      expect(texts.slice(0, -1).every((t) => t.trim() !== '')).toBe(true);
    }
  });
});
