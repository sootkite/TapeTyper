// SPDX-License-Identifier: GPL-3.0-or-later
// Render cache limited by bytes, least recently used first (code review v0.8.1, bug 7).

import { describe, expect, it } from 'vitest';
import { paramsKey, type RenderParams, type RenderedLabel } from '../src/renderer/render/rasterize.ts';
import type { StyleSpan } from '../src/shared/types.ts';
import { RenderCache, labelBytes } from '../src/renderer/render/scheduler.ts';

const params: RenderParams = { font: { family: 'Segoe UI', weight: 600 }, size: { mode: 'auto' }, heightDots: 120, dpi: 180 };

/** A fake render: a bitmap of 1000 bytes per character. */
function fakeRender(text: string): RenderedLabel {
  return {
    text,
    bitmap: { width: text.length * 10, height: 100, px: new Uint8Array(text.length * 1000) },
    boundaries: [0],
    caretX: [0],
    caretLine: [0],
    lineBox: [{ top: 4, bottom: 96 }],
    tooLong: false,
    alignable: false,
  };
}

describe('render cache', () => {
  it('keeps its size under the byte limit, dropping the least recently used', () => {
    const one = labelBytes(fakeRender('abc'));
    const cache = new RenderCache(params, fakeRender, 3 * one);
    cache.get('abc');
    cache.get('def');
    cache.get('ghi');
    expect(cache.size).toBe(3);
    cache.get('abc'); // used again: now the most recent
    cache.get('xyz'); // over the limit: 'def' (least recent) goes
    expect(cache.size).toBe(3);
    expect(cache.bytes).toBeLessThanOrEqual(3 * one);
    expect(cache.peek('def')).toBeUndefined();
    expect(cache.peek('abc')).toBeDefined();
    expect(cache.peek('xyz')).toBeDefined();
  });

  it('a label bigger than the whole limit is still cached on its own', () => {
    const cache = new RenderCache(params, fakeRender, 100);
    cache.get('a');
    const big = cache.get('a much longer label');
    expect(cache.peek('a much longer label')).toBe(big);
    expect(cache.size).toBe(1);
  });

  it('the same text with other style ranges is another entry', () => {
    const rendered: Array<readonly StyleSpan[] | undefined> = [];
    const cache = new RenderCache(params, (text, _p, spans) => { rendered.push(spans); return fakeRender(text); });
    const bold = [{ start: 0, end: 3, style: { bold: true } }];
    const italic = [{ start: 0, end: 3, style: { italic: true } }];
    const plain = cache.get('abc');
    const b = cache.get({ text: 'abc', spans: bold });
    expect(b).not.toBe(plain);
    expect(cache.get({ text: 'abc', spans: italic })).not.toBe(b);
    expect(cache.get({ text: 'abc', spans: bold })).toBe(b); // cached: not rendered again
    expect(rendered).toEqual([undefined, bold, italic]);
    expect(cache.peek({ text: 'abc', spans: [] })).toBe(plain); // no ranges = the plain label
    expect(cache.peek({ text: 'abc', align: 'left' })).toBeUndefined(); // an own alignment is another picture
  });

  it('new params empty the cache and its byte count', () => {
    const cache = new RenderCache(params, fakeRender);
    cache.get('abc');
    cache.setParams({ ...params, heightDots: 76 });
    expect(cache.size).toBe(0);
    expect(cache.bytes).toBe(0);
  });
});

describe('params key (what makes the app render everything again)', () => {
  const plain = { bold: false, italic: false, caps: 'none', underline: false, strike: false } as const;
  const full: RenderParams = { ...params, style: plain, boldWeight: 900 };

  it('changes with every setting that changes the bitmap', () => {
    const variants: Record<string, RenderParams> = {
      family: { ...full, font: { family: 'Arial', weight: 600 } },
      weight: { ...full, font: { family: 'Segoe UI', weight: 400 } },
      'manual size': { ...full, size: { mode: 'manual', pt: 12 } },
      tape: { ...full, heightDots: 76 },
      dpi: { ...full, dpi: 360 },
      threshold: { ...full, threshold: 0.6 },
      ticks: { ...full, ticks: false },
      bold: { ...full, style: { ...plain, bold: true } },
      italic: { ...full, style: { ...plain, italic: true } },
      'all caps': { ...full, style: { ...plain, caps: 'all' } },
      'small caps': { ...full, style: { ...plain, caps: 'small' } },
      underline: { ...full, style: { ...plain, underline: true } },
      strike: { ...full, style: { ...plain, strike: true } },
    };
    const keys = new Map<string, string>([[paramsKey(full), 'base']]);
    for (const [name, p] of Object.entries(variants)) {
      const k = paramsKey(p);
      expect(keys.get(k), `${name} has the key of ${keys.get(k)}`).toBeUndefined();
      keys.set(k, name);
    }
    expect(paramsKey({ ...full, size: { mode: 'manual', pt: 12 } })).not.toBe(paramsKey({ ...full, size: { mode: 'manual', pt: 14 } }));
  });

  it('the bold weight counts while the list is not bold: ranges can be (v0.13.0 bug)', () => {
    expect(paramsKey({ ...full, boldWeight: 700 })).not.toBe(paramsKey(full));
    expect(paramsKey({ ...full, boldWeight: undefined })).not.toBe(paramsKey(full));
  });

  it('is the same for equal params, and a missing style is the plain one', () => {
    expect(paramsKey(structuredClone(full))).toBe(paramsKey(full));
    expect(paramsKey({ ...full, style: undefined })).toBe(paramsKey(full));
    expect(paramsKey({ ...full, ticks: true })).toBe(paramsKey(full));
  });
});
