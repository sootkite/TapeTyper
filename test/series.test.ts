// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  MAX_SERIES, REASON_CASE, REASON_COUNT, REASON_KIND, REASON_RANGE,
  addSeriesButton, seriesPreview, seriesResultText, seriesTexts, type SeriesFields,
} from '../src/renderer/series.ts';

const f = (from: string, to: string, before = '', after = ''): SeriesFields => ({ before, from, to, after });
const texts = (fields: SeriesFields): string[] => {
  const r = seriesTexts(fields);
  if (!r.ok) throw new Error(r.reason);
  return r.texts;
};

describe('number series (v0.20.0)', () => {
  it('"Port 01" to "Port 24": text before, leading zeros set the width', () => {
    const t = texts(f('01', '24', 'Port '));
    expect(t).toHaveLength(24);
    expect(t.slice(0, 3)).toEqual(['Port 01', 'Port 02', 'Port 03']);
    expect(t[23]).toBe('Port 24');
  });

  it('without a leading zero the numbers keep their own width', () => {
    expect(texts(f('8', '11'))).toEqual(['8', '9', '10', '11']);
  });

  it('the width covers numbers that are longer than From', () => {
    expect(texts(f('098', '101'))).toEqual(['098', '099', '100', '101']);
    expect(texts(f('09', '11'))).toEqual(['09', '10', '11']);
  });

  it('text after, and both texts kept as typed (spaces too)', () => {
    expect(texts(f('1', '2', ' F', ' · Crème '))).toEqual([' F1 · Crème ', ' F2 · Crème ']);
  });

  it('To below From counts down; a leading zero in To sets the width too', () => {
    expect(texts(f('3', '1'))).toEqual(['3', '2', '1']);
    expect(texts(f('10', '08'))).toEqual(['10', '09', '08']);
  });

  it('From equal to To gives one label', () => {
    expect(texts(f('5', '5', 'Box '))).toEqual(['Box 5']);
    expect(texts(f('0', '0'))).toEqual(['0']);
  });

  it('spaces around From and To are ignored', () => {
    expect(texts(f(' 1 ', '3 '))).toEqual(['1', '2', '3']);
  });

  it('letters, capitals and small, up and down', () => {
    expect(texts(f('A', 'D', 'Shelf '))).toEqual(['Shelf A', 'Shelf B', 'Shelf C', 'Shelf D']);
    expect(texts(f('c', 'a'))).toEqual(['c', 'b', 'a']);
    expect(texts(f('A', 'Z'))).toHaveLength(26);
  });

  it('nothing to say while From or To is empty', () => {
    expect(seriesTexts(f('', '5'))).toEqual({ ok: false, reason: '' });
    expect(seriesTexts(f('1', ' '))).toEqual({ ok: false, reason: '' });
  });

  it('a number and a letter, or neither, give the kind reason', () => {
    for (const [a, b] of [['1', 'A'], ['A', '1'], ['AB', 'C'], ['1.5', '3'], ['-1', '3'], ['1a', '9'], ['Ä', 'Z']]) {
      expect(seriesTexts(f(a, b))).toEqual({ ok: false, reason: REASON_KIND });
    }
    expect(REASON_KIND).toBe('From and To must both be numbers or both be letters');
  });

  it('a capital and a small letter give the case reason', () => {
    expect(seriesTexts(f('A', 'z'))).toEqual({ ok: false, reason: REASON_CASE });
  });

  it('numbers from 0 to 9999 only', () => {
    expect(texts(f('9990', '9999'))).toHaveLength(10);
    expect(seriesTexts(f('9999', '10000'))).toEqual({ ok: false, reason: REASON_RANGE });
  });

  it('at most 500 labels', () => {
    expect(texts(f('1', String(MAX_SERIES)))).toHaveLength(500);
    expect(texts(f('500', '1'))).toHaveLength(500);
    expect(seriesTexts(f('1', '501'))).toEqual({ ok: false, reason: REASON_COUNT });
    expect(seriesTexts(f('0', '9999'))).toEqual({ ok: false, reason: REASON_COUNT });
    expect(REASON_COUNT).toBe('At most 500 labels');
  });

  it('preview line: the first two and the last', () => {
    expect(seriesPreview(texts(f('01', '24', 'Port ')))).toBe('Port 01, Port 02, … Port 24');
    expect(seriesPreview(['A', 'B', 'C'])).toBe('A, B, C');
    expect(seriesPreview(['A', 'B'])).toBe('A, B');
    expect(seriesPreview(['A'])).toBe('A');
  });

  it('button and result words', () => {
    expect(addSeriesButton(seriesTexts(f('01', '24')))).toBe('Add 24 labels');
    expect(addSeriesButton(seriesTexts(f('7', '7')))).toBe('Add 1 label');
    expect(addSeriesButton(seriesTexts(f('1', 'A')))).toBe('Add labels');
    expect(seriesResultText(24)).toBe('Added 24 labels');
    expect(seriesResultText(1)).toBe('Added 1 label');
  });
});
