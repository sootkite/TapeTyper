// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  boundaryIndex,
  graphemeBoundaries,
  hitTest,
  prefixWidths,
  wordRange,
} from '../src/renderer/render/caret.ts';

describe('graphemeBoundaries', () => {
  it('handles the empty string', () => {
    expect(graphemeBoundaries('')).toEqual([0]);
  });

  it('steps over precomposed accents one character at a time', () => {
    expect(graphemeBoundaries('Crème')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(graphemeBoundaries('Ñandú')).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('treats a letter plus combining accent as one step', () => {
    const decomposed = 'Crème'; // e + combining grave
    expect(decomposed.length).toBe(6);
    expect(graphemeBoundaries(decomposed)).toEqual([0, 1, 2, 4, 5, 6]);
  });

  it('keeps spaces and digits as single steps', () => {
    expect(graphemeBoundaries('a 1')).toEqual([0, 1, 2, 3]);
  });

  it('treats surrogate pairs as one step', () => {
    expect(graphemeBoundaries('a😀b')).toEqual([0, 1, 3, 4]);
  });
});

describe('prefixWidths', () => {
  // Fake measure: every code unit is 10 wide, so the results are easy to read.
  const mono = (s: string) => s.length * 10;

  it('measures each prefix at a boundary, starting at 0', () => {
    const t = 'Façade';
    expect(prefixWidths(t, graphemeBoundaries(t), mono)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });

  it('measures whole prefixes, so kerning-aware measures are used as-is', () => {
    const calls: string[] = [];
    const kerned = (s: string) => { calls.push(s); return s === 'AV' ? 15 : s.length * 10; };
    expect(prefixWidths('AV', [0, 1, 2], kerned)).toEqual([0, 10, 15]);
    expect(calls).toEqual(['A', 'AV']);
  });

  it('skips the middle of a combining sequence', () => {
    const t = 'éx';
    expect(prefixWidths(t, graphemeBoundaries(t), mono)).toEqual([0, 20, 30]);
  });
});

describe('hitTest', () => {
  const xs = [10, 20, 35, 50];

  it('picks the nearest caret position', () => {
    expect(hitTest(xs, 0)).toBe(0);
    expect(hitTest(xs, 14)).toBe(0);
    expect(hitTest(xs, 16)).toBe(1);
    expect(hitTest(xs, 30)).toBe(2);
    expect(hitTest(xs, 1000)).toBe(3);
  });

  it('breaks ties towards the earlier position', () => {
    expect(hitTest(xs, 15)).toBe(0);
  });

  it('works with a single position (empty label)', () => {
    expect(hitTest([71], 5)).toBe(0);
  });
});

describe('boundaryIndex', () => {
  it('finds the boundary at or before an offset', () => {
    const b = [0, 1, 3, 4];
    expect(boundaryIndex(b, 0)).toBe(0);
    expect(boundaryIndex(b, 2)).toBe(1);
    expect(boundaryIndex(b, 3)).toBe(2);
    expect(boundaryIndex(b, 4)).toBe(3);
    expect(boundaryIndex(b, 99)).toBe(3);
  });
});

describe('wordRange', () => {
  const t = 'Crème brûlée 123';

  it('selects the word under the offset', () => {
    expect(wordRange(t, 2)).toEqual([0, 5]);
    expect(wordRange(t, 8)).toEqual([6, 12]);
    expect(wordRange(t, 14)).toEqual([13, 16]);
  });

  it('selects the space when the offset is on it', () => {
    expect(wordRange(t, 5)).toEqual([5, 6]);
  });

  it('uses the last word at the very end, and handles empty text', () => {
    expect(wordRange(t, t.length)).toEqual([13, 16]);
    expect(wordRange('', 0)).toEqual([0, 0]);
  });
});
