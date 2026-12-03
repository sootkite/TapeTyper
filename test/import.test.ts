// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES, csvFirstColumn, decode, importFile, importPath, kindOf, skippedEmpty, sniffDelimiter } from '../src/main/importFile.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'import', name)));
const imp = (name: string) => importFile(fixture(name), kindOf(name)!).texts;

describe('fixtures', () => {
  it('Excel CSV UTF-8 with BOM, semicolon', () => {
    expect(imp('excel-utf8-bom.csv')).toEqual(['Room', 'Crème', 'Façade', 'Été ñandú']);
  });

  it('UTF-8 text without BOM: empty lines dropped, ends trimmed', () => {
    expect(imp('utf8.txt')).toEqual(['Crème', 'Garage door ß', 'Øresund Åbo']);
  });

  it('Excel CSV in Windows-1252 with ä/é/ñ', () => {
    expect(imp('excel-cp1252.csv')).toEqual(['Room', 'Façade', 'Café', 'Niño', 'Garage door ß']);
  });

  it('Windows-1252 text', () => {
    expect(imp('cp1252.txt')).toEqual(['Façade', 'Café', 'Niño']);
  });

  it('semicolon with quotes: delimiter and line break inside quotes, doubled quotes, empty cell', () => {
    expect(imp('semicolon-quotes.csv')).toEqual(['Name', 'Den; upstairs', 'He said "Hello"', 'Two lines', 'Hall']);
  });

  it('comma CSV with a quoted comma and no final line break', () => {
    expect(imp('comma.csv')).toEqual(['Name', 'Kitchen', 'Smith, John', 'Garage']);
  });

  it('Excel "Unicode text" (UTF-16 LE, tabs): one label per line, tabs become spaces', () => {
    expect(imp('excel-unicode.txt')).toEqual(['Crème GF', 'Niño 1']);
  });
});

describe('parts', () => {
  it('file kinds by extension', () => {
    expect(kindOf('C:\\x\\List.CSV')).toBe('csv');
    expect(kindOf('a.txt')).toBe('txt');
    expect(kindOf('a.xlsx')).toBeNull();
    expect(kindOf('noext')).toBeNull();
  });

  it('decode: strict UTF-8 first, Windows-1252 only when UTF-8 is invalid', () => {
    expect(decode(new Uint8Array(Buffer.from('Ä€', 'utf8')))).toBe('Ä€');
    expect(decode(new Uint8Array([0x80, 0xe4]))).toBe('€ä'); // 1252: 0x80 = €
    expect(decode(new Uint8Array([0xfe, 0xff, 0x00, 0xe4]))).toBe('ä'); // UTF-16 BE
  });

  it('delimiter by count outside quotes; tie goes to comma', () => {
    expect(sniffDelimiter('a;b\nc;d\n')).toBe(';');
    expect(sniffDelimiter('"x,y,z";b\n"1,2";c\n')).toBe(';');
    expect(sniffDelimiter('a,b\n')).toBe(',');
    expect(sniffDelimiter('a\nb\n')).toBe(',');
  });

  it('a single column without delimiters', () => {
    expect(csvFirstColumn('A\r\nB\r\n', ',')).toEqual(['A', 'B']);
  });

  it('text after a closing quote in the first field is kept out of later fields', () => {
    expect(csvFirstColumn('"a";"b""c"\n', ';')).toEqual(['a']);
  });
});

describe('skipped empty lines and cells (v0.9.0)', () => {
  const enc = (t: string) => new TextEncoder().encode(t);
  it('counts empties before the last label, not the blank lines after it', () => {
    expect(skippedEmpty(['A', '', 'B', ' ', 'C', '', ''])).toBe(2);
    expect(skippedEmpty(['', 'A'])).toBe(1);
    expect(skippedEmpty(['', '', ''])).toBe(0);
  });
  it('CSV: a record with an empty first cell is skipped and counted', () => {
    const r = importFile(enc(['Room;No', 'Crème;1', ';2', 'Den;3', '', ''].join('\n')), 'csv');
    expect(r.texts).toEqual(['Room', 'Crème', 'Den']);
    expect(r.skipped).toBe(1);
  });
  it('txt: a final line break is not a skipped line', () => {
    expect(importFile(enc(['A', '', 'B', ''].join('\r\n')), 'txt')).toEqual({ texts: ['A', 'B'], skipped: 1, cut: 0 });
  });
});

describe('a file to import (dropped or picked)', () => {
  it('a .txt or .csv gives its labels and name; anything else, a gone file or one over 5 MB is refused with the reason', async () => {
    const d = mkdtempSync(join(tmpdir(), 'tapetyper-import-test-'));
    try {
      writeFileSync(join(d, 'Ports.txt'), 'Port 1\n\nPort 2\n');
      expect(await importPath(join(d, 'Ports.txt'))).toEqual({ ok: true, name: 'Ports.txt', kind: 'txt', texts: ['Port 1', 'Port 2'], skipped: 1, cut: 0 });
      writeFileSync(join(d, 'Ports.xlsx'), 'x');
      expect(await importPath(join(d, 'Ports.xlsx'))).toEqual({ ok: false, canceled: false, name: 'Ports.xlsx', error: 'only .txt and .csv files can be imported' });
      writeFileSync(join(d, 'Huge.csv'), Buffer.alloc(IMPORT_MAX_BYTES + 1, 65));
      expect(await importPath(join(d, 'Huge.csv'))).toEqual({ ok: false, canceled: false, name: 'Huge.csv', error: 'the file is larger than 5 MB' });
      writeFileSync(join(d, 'Fits.csv'), Buffer.alloc(IMPORT_MAX_BYTES, 65));
      expect((await importPath(join(d, 'Fits.csv'))).ok).toBe(true);
      const gone = await importPath(join(d, 'Gone.txt'));
      expect(gone.ok === false && !gone.canceled && gone.error).toMatch(/ENOENT/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
