// SPDX-License-Identifier: GPL-3.0-or-later
// The lists of a session (session.ts): start, open, switch, Save list as…, the start file, a
// second launch, saving and quitting, on an in-memory file system (test review after v0.34.1).

import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ListSession, type DialogPick, type SessionFs } from '../src/main/session.ts';
import { defaultList, SEED_TAPE_DOTS } from '../src/main/store.ts';
import type { Label, ListFile } from '../src/shared/types.ts';

const APP = 'C:/TT';
const SCRATCH = 'C:/TT/Lists/Scratchpad.tapetyper';
const JOBS = 'D:/Jobs';

/** Files by resolved, lower-case path; `locked` cannot be read, `broken` cannot be written. */
class MemFs implements SessionFs {
  files = new Map<string, string>();
  locked = new Set<string>();
  broken = new Set<string>();
  folders = new Set<string>();
  private k = (p: string) => resolve(p).toLowerCase();
  exists = (p: string) => this.files.has(this.k(p)) || this.folders.has(this.k(p));
  read = (p: string) => {
    if (this.locked.has(this.k(p))) throw new Error('EBUSY: locked');
    const t = this.files.get(this.k(p));
    if (t === undefined) throw new Error('ENOENT');
    return t;
  };
  write = (p: string, d: string) => {
    if (this.broken.has(this.k(p.replace(/\.tmp$/, '')))) throw new Error('EPERM: not allowed');
    this.files.set(this.k(p), d);
  };
  rename = (a: string, b: string) => {
    const t = this.files.get(this.k(a));
    if (t === undefined) throw new Error('ENOENT');
    this.files.delete(this.k(a));
    this.files.set(this.k(b), t);
  };
  mkdir = (p: string) => { this.folders.add(this.k(p)); };
  readBytes = (p: string) => new TextEncoder().encode(this.read(p));
  sizes = new Map<string, number>();
  size = (p: string) => this.sizes.get(this.k(p)) ?? (this.files.get(this.k(p))?.length ?? 0);
  json = (p: string) => JSON.parse(this.read(p)) as ListFile;
  put = (p: string, f: unknown) => this.files.set(this.k(p), typeof f === 'string' ? f : JSON.stringify(f));
  names = () => [...this.files.keys()];
}

const label = (id: string, text: string): Label => ({ id, content: { kind: 'text', text } });
const list = (texts: string[], tapeMm = 12): ListFile => ({ ...defaultList(), settings: { ...defaultList().settings, tapeMm }, labels: texts.map((t, i) => label(`l${i}`, t)) });
const texts = (f: ListFile) => f.labels.map((l) => l.content.text);

function session(fs: MemFs, o: { readOnly?: boolean; argv?: string[]; cwd?: string } = {}) {
  const titles: string[] = [];
  const s = new ListSession({ appDir: APP, readOnly: o.readOnly ?? false, argv: o.argv ?? ['TapeTyper.exe'], cwd: o.cwd, fs, debounceMs: 10_000, now: () => new Date(2026, 10, 22, 9, 30, 0), onTitle: (n) => titles.push(n) });
  return { s, titles };
}

const pick = (path: string, seen: string[] = []) => async (suggested: string): Promise<DialogPick> => { seen.push(suggested); return { canceled: !path, path }; };

describe('start', () => {
  it('a cold start: the empty Scratchpad, the Lists folder made, nothing recent, saved', () => {
    const fs = new MemFs();
    const { s, titles } = session(fs);
    const r = s.start();
    expect(r.list).toMatchObject({ name: 'Scratchpad', scratch: true, canSave: true });
    expect(resolve(r.list.path)).toBe(resolve(SCRATCH));
    expect(r.list.file.labels).toEqual([]);
    expect(r.recent).toEqual([]);
    expect(r.withFile).toBe(false);
    expect(r.canSave).toBe(true);
    expect(r.tapeDots).toEqual(SEED_TAPE_DOTS);
    expect(fs.exists('C:/TT/Lists')).toBe(true);
    expect(titles).toEqual(['Scratchpad']);
  });

  it('started with a list file: that list, first in the recent lists, no recent lists at start', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s, titles } = session(fs, { argv: ['TapeTyper.exe', `${JOBS}/House.tapetyper`] });
    const r = s.start();
    expect(r.list).toMatchObject({ name: 'House', scratch: false, canSave: true });
    expect(texts(r.list.file)).toEqual(['Cellar']);
    expect(r.withFile).toBe(true);
    expect(r.recent.map((x) => x.name)).toEqual(['House']);
    expect(titles).toEqual(['House']);
  });

  it('a start file that is not a list: the Scratchpad with the reason, the recent lists offered, the file untouched', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/Bad.tapetyper`, 'not json {');
    const { s } = session(fs, { argv: ['TapeTyper.exe', `${JOBS}/Bad.tapetyper`] });
    const r = s.start();
    expect(r.list.scratch).toBe(true);
    expect(r.notices).toEqual(['Could not open Bad: not a TapeTyper list.']);
    expect(r.withFile).toBe(false);
    expect(fs.read(`${JOBS}/Bad.tapetyper`)).toBe('not json {');
    expect(fs.names().some((n) => n.includes('unreadable'))).toBe(false);
  });

  it('a reload (start again) keeps the named list that is open', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    expect(s.start().list.name).toBe('House');
  });

  it('a broken Scratchpad is renamed away with a dated name and said; a locked one is left and not saved', () => {
    const fs = new MemFs();
    fs.put(SCRATCH, '{ broken');
    const r = session(fs).s.start();
    expect(r.notices[0]).toMatch(/^The Scratchpad could not be read; it was renamed to Scratchpad\.tapetyper\.unreadable-20261122-093000\.$/);
    expect(r.list.canSave).toBe(true);
    const fs2 = new MemFs();
    fs2.put(SCRATCH, list(['Mine']));
    fs2.locked.add(resolve(SCRATCH).toLowerCase());
    const { s } = session(fs2);
    const r2 = s.start();
    expect(r2.list.canSave).toBe(false);
    expect(r2.notices[0]).toMatch(/could not be read \(EBUSY: locked\); it is left unchanged and nothing is saved this session/);
    s.save(SCRATCH, list(['Lost']));
    s.flush();
    fs2.locked.clear();
    expect(texts(fs2.json(SCRATCH))).toEqual(['Mine']);
  });
});

describe('opening a list', () => {
  it('reads it, makes it the open list (its saves go there), recent first, its folder remembered', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar', 'Roof'], 9));
    fs.mkdir(JOBS);
    const { s } = session(fs);
    s.start();
    const r = s.open(`${JOBS}/House.tapetyper`);
    expect(r.ok && texts(r.list.file)).toEqual(['Cellar', 'Roof']);
    expect(r.ok && r.list.file.settings.tapeMm).toBe(9);
    s.save(`${JOBS}/House.tapetyper`, list(['Cellar', 'Roofspace'], 9));
    s.flush();
    expect(texts(fs.json(`${JOBS}/House.tapetyper`))).toEqual(['Cellar', 'Roofspace']);
    expect(s.recentLists()[0].name).toBe('House');
    expect(s.startFolder()).toBe(JOBS);
  });

  it('a file that is not a list: an error, the open list stays, the file is never renamed', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/Notes.tapetyper`, '[1, 2]');
    const { s } = session(fs);
    s.start();
    const before = s.listStore;
    const r = s.open(`${JOBS}/Notes.tapetyper`);
    expect(r).toMatchObject({ ok: false, canceled: false, error: 'Could not open Notes: not a TapeTyper list.' });
    expect(s.listStore).toBe(before);
    expect(fs.read(`${JOBS}/Notes.tapetyper`)).toBe('[1, 2]');
    expect(fs.names().some((n) => n.includes('unreadable'))).toBe(false);
  });

  it('a list saved by a newer TapeTyper is not opened and stays as it is; one without a version opens (v0.36.2)', () => {
    const fs = new MemFs();
    const newer = JSON.stringify({ version: 2, ...list(['Cellar']) });
    fs.put(`${JOBS}/Future.tapetyper`, newer);
    fs.put(`${JOBS}/Old.tapetyper`, JSON.stringify(list(['Hall'])));
    const { s } = session(fs);
    s.start();
    const before = s.listStore;
    const r = s.open(`${JOBS}/Future.tapetyper`);
    expect(r).toMatchObject({ ok: false, canceled: false, error: 'Could not open Future: it was saved by a newer TapeTyper.' });
    expect(s.listStore).toBe(before);
    expect(fs.read(`${JOBS}/Future.tapetyper`)).toBe(newer);
    const old = s.open(`${JOBS}/Old.tapetyper`);
    expect(old.ok && texts(old.list.file)).toEqual(['Hall']);
  });

  it('a list that is gone: the message, and it leaves the recent lists', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/Gone.tapetyper`, list(['x']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/Gone.tapetyper`);
    s.scratchpad();
    fs.files.delete(resolve(`${JOBS}/Gone.tapetyper`).toLowerCase());
    const r = s.open(`${JOBS}/Gone.tapetyper`);
    expect(r).toMatchObject({ ok: false, error: 'Gone was not found; removed from the recent lists.' });
    expect(!r.ok && !r.canceled && r.recent).toEqual([]);
  });

  it('reopening the open list reads back its last change, still waiting to be written', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    s.save(`${JOBS}/House.tapetyper`, list(['Cellar 7']));
    const r = s.open(`${JOBS}/House.tapetyper`);
    expect(r.ok && texts(r.list.file)).toEqual(['Cellar 7']);
  });

  it('a save sent for the list open before a switch is dropped', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    s.save(SCRATCH, list(['old list']));
    s.save(42, list(['no path']));
    s.flush();
    expect(texts(fs.json(`${JOBS}/House.tapetyper`))).toEqual(['Cellar']);
  });

  it('the last list\'s final save failing on a switch is said, naming it', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/A.tapetyper`, list(['a']));
    fs.put(`${JOBS}/B.tapetyper`, list(['b']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/A.tapetyper`);
    fs.broken.add(resolve(`${JOBS}/A.tapetyper`).toLowerCase());
    s.save(`${JOBS}/A.tapetyper`, list(['a2']));
    const r = s.open(`${JOBS}/B.tapetyper`);
    expect(r.ok && r.notices).toEqual(['Could not save A: EPERM: not allowed; its last changes are not saved.']);
  });

  it('save errors name their file: the list, the Scratchpad, tapetyper.json', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/Kitchen.tapetyper`, list(['k']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/Kitchen.tapetyper`);
    fs.broken.add(resolve(`${JOBS}/Kitchen.tapetyper`).toLowerCase());
    s.save(`${JOBS}/Kitchen.tapetyper`, list(['k2']));
    s.flush();
    expect(s.saveError()).toBe('Could not save Kitchen: EPERM: not allowed');
    fs.broken.clear();
    s.scratchpad();
    fs.broken.add(resolve(SCRATCH).toLowerCase());
    s.save(SCRATCH, list(['s']));
    s.flush();
    expect(s.saveError()).toBe('Could not save the Scratchpad: EPERM: not allowed');
    fs.broken.clear();
    s.save(SCRATCH, list(['s']));
    s.flush();
    fs.broken.add(resolve(`${APP}/tapetyper.json`).toLowerCase());
    s.saveTapeDots({ '180:24': 128 });
    s.flush();
    expect(s.saveError()).toBe('Could not save tapetyper.json: EPERM: not allowed');
  });
});

describe('a list file too large to be a list (security review)', () => {
  it('is refused with the reason before it is read', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/Huge.tapetyper`, list(['x']));
    fs.sizes.set(resolve(`${JOBS}/Huge.tapetyper`).toLowerCase(), 60 * 1024 * 1024);
    let reads = 0;
    const readBytes = fs.readBytes;
    fs.readBytes = (p: string) => { reads++; return readBytes(p); };
    const { s } = session(fs);
    s.start();
    const r = s.open(`${JOBS}/Huge.tapetyper`);
    expect(r).toMatchObject({ ok: false, error: 'Could not open Huge: the file is larger than 50 MB.' });
    expect(reads).toBe(0);
  });
});

describe('Save list as…', () => {
  it('from the Scratchpad: the labels move into the new file, which is open; the Scratchpad empty with the same settings', async () => {
    const fs = new MemFs();
    fs.put(SCRATCH, list(['A', 'B'], 18));
    const { s, titles } = session(fs);
    s.start();
    const seen: string[] = [];
    const r = await s.saveAs(list(['A', 'B'], 18), pick(`${JOBS}/Saved`, seen));
    expect(r).toMatchObject({ ok: true, list: { name: 'Saved', scratch: false, canSave: true }, notices: [] });
    expect(seen).toEqual([resolve(`${APP}/Lists`)]);
    expect(texts(fs.json(`${JOBS}/Saved.tapetyper`))).toEqual(['A', 'B']);
    expect(fs.json(SCRATCH).labels).toEqual([]);
    expect(fs.json(SCRATCH).settings.tapeMm).toBe(18);
    expect(titles.at(-1)).toBe('Saved');
    expect(r.ok && r.recent[0].name).toBe('Saved');
    s.save(`${JOBS}/Saved.tapetyper`, list(['A', 'B', 'C'], 18));
    s.flush();
    expect(texts(fs.json(`${JOBS}/Saved.tapetyper`))).toEqual(['A', 'B', 'C']);
  });

  it('from a named list: its own file keeps its last change, the new file gets the list, suggested next to it by name', async () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    fs.mkdir(JOBS);
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    s.save(`${JOBS}/House.tapetyper`, list(['Cellar', 'Roof']));
    const seen: string[] = [];
    const r = await s.saveAs(list(['Cellar', 'Roof']), pick(`${JOBS}/House 2.tapetyper`, seen));
    expect(r.ok).toBe(true);
    expect(seen).toEqual([join(JOBS, 'House.tapetyper')]);
    expect(texts(fs.json(`${JOBS}/House.tapetyper`))).toEqual(['Cellar', 'Roof']);
    expect(texts(fs.json(`${JOBS}/House 2.tapetyper`))).toEqual(['Cellar', 'Roof']);
    expect(s.listTitle()).toBe('House 2');
  });

  it('cancelled, onto the Scratchpad\'s file, or not writable: nothing switches', async () => {
    const fs = new MemFs();
    fs.put(SCRATCH, list(['A']));
    const { s } = session(fs);
    s.start();
    const open = s.listStore;
    expect(await s.saveAs(list(['A']), pick(''))).toEqual({ ok: false, canceled: true });
    expect(await s.saveAs(list(['A']), pick(SCRATCH))).toEqual({ ok: false, canceled: false, error: 'That is the Scratchpad; choose another name.' });
    fs.broken.add(resolve('E:/Stick/X.tapetyper').toLowerCase());
    expect(await s.saveAs(list(['A']), pick('E:/Stick/X'))).toEqual({ ok: false, canceled: false, error: 'Could not save X: EPERM: not allowed' });
    expect(await s.saveAs('junk', pick(`${JOBS}/Y`))).toEqual({ ok: false, canceled: false, error: 'Nothing to save.' });
    expect(s.listStore).toBe(open);
    expect(texts(fs.json(SCRATCH))).toEqual(['A']);
  });
});

describe('New list… (v0.37.0)', () => {
  it('an empty list with the settings of the open list in the chosen file, opened; the list before stays as it was', async () => {
    const fs = new MemFs();
    fs.put(SCRATCH, list(['A', 'B'], 18));
    const { s, titles } = session(fs);
    s.start();
    const seen: string[] = [];
    const r = await s.newList(list(['A', 'B'], 18), pick(`${JOBS}/Garage`, seen));
    expect(r).toMatchObject({ ok: true, list: { name: 'Garage', scratch: false, canSave: true } });
    expect(seen).toEqual([join(resolve(`${APP}/Lists`), 'New list.tapetyper')]);
    expect(fs.json(`${JOBS}/Garage.tapetyper`).labels).toEqual([]);
    expect(fs.json(`${JOBS}/Garage.tapetyper`).settings.tapeMm).toBe(18);
    expect(texts(fs.json(SCRATCH))).toEqual(['A', 'B']);
    expect(s.listTitle()).toBe('Garage');
    expect(titles.at(-1)).toBe('Garage');
    expect(r.ok && r.recent[0].name).toBe('Garage');
  });

  it('cancelled, onto the Scratchpad or the open list, or not writable: nothing switches, nothing is emptied', async () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    const open = s.listStore;
    expect(await s.newList(list(['Cellar']), pick(''))).toEqual({ ok: false, canceled: true });
    expect(await s.newList(list(['Cellar']), pick(SCRATCH))).toMatchObject({ ok: false, canceled: false, error: 'That is the Scratchpad; choose another name.' });
    expect(await s.newList(list(['Cellar']), pick(`${JOBS}/house`))).toMatchObject({ ok: false, canceled: false, error: 'That is the open list; choose another name.' });
    fs.broken.add(resolve('E:/Stick/X.tapetyper').toLowerCase());
    expect(await s.newList(list(['Cellar']), pick('E:/Stick/X'))).toMatchObject({ ok: false, canceled: false, error: 'Could not save X: EPERM: not allowed' });
    expect(await s.newList('junk', pick(`${JOBS}/Y`))).toMatchObject({ ok: false, canceled: false, error: 'Could not make a new list.' });
    expect(s.listStore).toBe(open);
    expect(texts(fs.json(`${JOBS}/House.tapetyper`))).toEqual(['Cellar']);
  });
});

describe('the window state (v0.37.0)', () => {
  const W = { x: 100, y: 80, width: 1000, height: 700, maximized: false };

  it('kept in tapetyper.json when the window closes, with the recent lists; read back before start', async () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs);
    s.start();
    s.open(`${JOBS}/House.tapetyper`);
    s.saveWindow(W);
    s.flush();
    const app = JSON.parse(fs.read(`${APP}/tapetyper.json`)) as { window: unknown; recent: string[] };
    expect(app.window).toEqual(W);
    expect(app.recent).toEqual([resolve(`${JOBS}/House.tapetyper`)]);
    expect(session(fs).s.savedWindow()).toEqual(W);
  });

  it('not before start (the app file is not loaded yet: the recent lists would go)', () => {
    const fs = new MemFs();
    fs.put(`${APP}/tapetyper.json`, { recent: [`${JOBS}/House.tapetyper`] });
    const { s } = session(fs);
    s.saveWindow(W);
    s.flush();
    expect(JSON.parse(fs.read(`${APP}/tapetyper.json`))).toEqual({ recent: [`${JOBS}/House.tapetyper`] });
  });

  it('no file, a broken one, or a read-only folder: nothing saved, nothing read, no error', () => {
    const fs = new MemFs();
    expect(session(fs).s.savedWindow()).toBeUndefined();
    fs.put(`${APP}/tapetyper.json`, '{ broken');
    expect(session(fs).s.savedWindow()).toBeUndefined();
    const ro = new MemFs();
    const { s } = session(ro, { readOnly: true });
    s.start();
    s.saveWindow(W);
    s.flush();
    expect(ro.exists(`${APP}/tapetyper.json`)).toBe(false);
  });
});

describe('a read-only app folder', () => {
  it('the Scratchpad and tapetyper.json are not saved; named lists are', async () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    const { s } = session(fs, { readOnly: true });
    const r = s.start();
    expect(r.canSave).toBe(false);
    expect(r.list.canSave).toBe(false);
    s.save(SCRATCH, list(['lost']));
    s.flush();
    expect(fs.exists(SCRATCH)).toBe(false);
    const o = s.open(`${JOBS}/House.tapetyper`);
    expect(o.ok && o.list.canSave).toBe(true);
    s.save(`${JOBS}/House.tapetyper`, list(['Cellar', 'Roof']));
    s.flush();
    expect(texts(fs.json(`${JOBS}/House.tapetyper`))).toEqual(['Cellar', 'Roof']);
    const back = s.scratchpad();
    const sa = await s.saveAs(list(['kept']), pick(`${JOBS}/Kept`));
    expect(back.ok && back.list.canSave).toBe(false);
    expect(sa.ok && sa.list.canSave).toBe(true);
    expect(fs.exists(`${APP}/tapetyper.json`)).toBe(false);
  });
});

describe('the app file', () => {
  it('learned tape heights are kept next to the seeded ones; bad ones are dropped', () => {
    const fs = new MemFs();
    const { s } = session(fs);
    s.start();
    s.saveTapeDots({ '180:12': 78, '180:24': 128, bad: 5, '180:9': -1 });
    s.flush();
    const app = JSON.parse(fs.read(`${APP}/tapetyper.json`));
    expect(app.tapeDots).toEqual({ ...SEED_TAPE_DOTS, '180:12': 78, '180:24': 128 });
    expect(session(fs).s.start().tapeDots['180:12']).toBe(78);
  });
});

describe('a second launch', () => {
  it('before the window asked for its list: the file becomes the start file; after: it goes to the window', () => {
    const fs = new MemFs();
    fs.put(`${JOBS}/House.tapetyper`, list(['Cellar']));
    fs.put(`${JOBS}/Shed.tapetyper`, list(['Spade']));
    const { s } = session(fs);
    expect(s.secondLaunch(['TapeTyper.exe', 'House.tapetyper'], JOBS)).toBeNull();
    expect(s.start().list.name).toBe('House');
    expect(s.secondLaunch(['TapeTyper.exe', 'Shed.tapetyper'], JOBS)).toBe(resolve(`${JOBS}/Shed.tapetyper`));
    expect(s.secondLaunch(['TapeTyper.exe', 'notes.txt'], JOBS)).toBeNull();
    expect(s.secondLaunch(['TapeTyper.exe', 'Gone.tapetyper'], JOBS)).toBeNull();
  });
});

describe('quitting', () => {
  it('a change still waiting to be written is written', () => {
    const fs = new MemFs();
    const { s } = session(fs);
    s.start();
    s.save(SCRATCH, list(['typed just now']));
    expect(fs.exists(SCRATCH)).toBe(false);
    s.flush();
    expect(texts(fs.json(SCRATCH))).toEqual(['typed just now']);
  });
});
