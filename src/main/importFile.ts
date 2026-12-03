// SPDX-License-Identifier: GPL-3.0-or-later
// Import (plan section 9, v0.7.0). Pure: bytes of a .txt or .csv file -> label texts.
//
// Decoding: a BOM decides (UTF-8, UTF-16 LE/BE); otherwise strict UTF-8; if that fails,
// Windows-1252 (what Excel and Notepad write for "ANSI" files in Western Europe).
// .txt: one label per line. .csv: the first column, quote-aware (RFC 4180: "…", "" for a
// quote, line breaks inside quotes); the delimiter is ';' or ',' by count in the first lines
// (Excel writes ';' in locales with a decimal comma, ',' elsewhere).
// Every text is cleaned like a paste: line breaks and tabs become spaces, ends are trimmed,
// empty ones are dropped.

import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ImportResult } from '../shared/api.ts';
import { MAX_LABEL_CHARS, MAX_LABELS } from '../shared/settings.ts';

export type ImportKind = 'txt' | 'csv';

export function kindOf(fileName: string): ImportKind | null {
  const m = /\.([^.\\/]+)$/.exec(fileName);
  const ext = m ? m[1].toLowerCase() : '';
  return ext === 'txt' ? 'txt' : ext === 'csv' ? 'csv' : null;
}

export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Lines considered for the delimiter count. */
const SNIFF_LINES = 10;

/** ';' or ',': whichever occurs more often outside quotes in the first lines (tie: ','). */
export function sniffDelimiter(text: string): ';' | ',' {
  let semi = 0;
  let comma = 0;
  let lines = 0;
  let quoted = false;
  for (let i = 0; i < text.length && lines < SNIFF_LINES; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted; // "" toggles twice: no net change
    else if (!quoted && ch === ';') semi++;
    else if (!quoted && ch === ',') comma++;
    else if (!quoted && ch === '\n') lines++;
  }
  return semi > comma ? ';' : ',';
}

/**
 * A quoted cell that is not closed within this many characters, or not before the end, was a
 * stray quote (robustness review: it swallowed the rest of the file into one label). It is
 * read as a plain character instead, as spreadsheet apps show it.
 */
const MAX_QUOTED_CHARS = 10_000;

/** The first field of every record (quote-aware). Records with no content give ''. */
export function csvFirstColumn(text: string, delimiter: ';' | ','): string[] {
  const out: string[] = [];
  let field = '';
  let first = true; // still in the record's first field
  let quoted = false;
  let atFieldStart = true;
  /** Where the open quote stood, and the state before it, to go back to if it was stray. */
  let open: { at: number; field: string; first: boolean; outLength: number } | null = null;
  /** Stray quotes: read as plain characters. */
  const literal = new Set<number>();
  for (let i = 0; i <= text.length; i++) {
    if (quoted && open && (i === text.length || i - open.at > MAX_QUOTED_CHARS)) {
      ({ field, first } = open);
      out.length = open.outLength;
      literal.add(open.at);
      i = open.at - 1;
      quoted = false;
      atFieldStart = true;
      open = null;
      continue;
    }
    if (i === text.length) break;
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          if (first) field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else if (first) {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && atFieldStart && !literal.has(i)) {
      quoted = true;
      atFieldStart = false;
      open = { at: i, field, first, outLength: out.length };
    } else if (ch === delimiter) {
      first = false;
      atFieldStart = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      out.push(field);
      field = '';
      first = true;
      atFieldStart = true;
    } else {
      if (first) field += ch;
      atFieldStart = false;
    }
  }
  if (field !== '' || !first) out.push(field);
  return out;
}

/** Line breaks and tabs become spaces, ends trimmed, empty ones dropped; at most MAX_LABEL_CHARS each. */
export function cleanTexts(texts: readonly string[]): string[] {
  return texts
    .map((t) => t.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_LABEL_CHARS).trimEnd())
    .filter((t) => t !== '');
}

/**
 * Empty entries (lines, or first cells of CSV records) that come before the last label: these
 * are reported as skipped. Empty lines after the last label (a final line break, blank rows at
 * the end of a spreadsheet) are not worth a word.
 */
export function skippedEmpty(raw: readonly string[]): number {
  const cleaned = raw.map((t) => t.replace(/[\r\n\t]+/g, ' ').trim());
  let last = cleaned.length - 1;
  while (last >= 0 && cleaned[last] === '') last--;
  let n = 0;
  for (let i = 0; i < last; i++) if (cleaned[i] === '') n++;
  return n;
}

/**
 * Bytes of a file -> label texts, the number of empty lines/cells skipped among them, and the
 * number left out past MAX_LABELS (a list holds no more).
 */
export function importFile(bytes: Uint8Array, kind: ImportKind): { texts: string[]; skipped: number; cut: number } {
  const text = decode(bytes);
  const raw = kind === 'txt' ? text.split(/\r\n|\r|\n/) : csvFirstColumn(text, sniffDelimiter(text));
  const texts = cleanTexts(raw);
  return { texts: texts.slice(0, MAX_LABELS), skipped: skippedEmpty(raw), cut: Math.max(0, texts.length - MAX_LABELS) };
}

/** Larger files are refused (a label list is a few hundred lines). */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** A file to import (dropped or picked): its label texts, or why it cannot be imported. */
export async function importPath(path: string): Promise<ImportResult> {
  const name = basename(path);
  const kind = kindOf(name);
  if (!kind) return { ok: false, canceled: false, name, error: 'only .txt and .csv files can be imported' };
  try {
    const info = await stat(path);
    if (info.size > IMPORT_MAX_BYTES) return { ok: false, canceled: false, name, error: 'the file is larger than 5 MB' };
    const { texts, skipped, cut } = importFile(new Uint8Array(await readFile(path)), kind);
    return { ok: true, name, kind, texts, skipped, cut };
  } catch (err) {
    return { ok: false, canceled: false, name, error: err instanceof Error ? err.message : String(err) };
  }
}
