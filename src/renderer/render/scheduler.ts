// SPDX-License-Identifier: GPL-3.0-or-later
// Render cache and background rendering (plan section 6, step 8). A keystroke renders its own
// label synchronously through the cache; everything else (paste of many lines, settings
// changes) is rendered in ~8 ms chunks via setTimeout, visible rows first.

import type { StyleSpan, Align } from '../../shared/types.ts';
import { keySignature, type LabelKey } from '../spans.ts';

/** A plain text is the key of a label without ranges or own alignment. */
const asKey = (k: LabelKey | string): LabelKey => (typeof k === 'string' ? { text: k } : k);
import { renderLabel, withOwnSize, type RenderParams, type RenderedLabel } from './rasterize.ts';

/**
 * Size limit of the render cache. A bitmap is one byte per dot (about 35 KB for a 40 mm label
 * on 18 mm tape); a count limit let a long session grow to hundreds of MB (code review v0.8.1,
 * bug 7). The least recently used labels go first; the labels in the list are rendered again
 * when needed.
 */
export const CACHE_LIMIT_BYTES = 64 * 1024 * 1024;
const CHUNK_MS = 8;

/** Bytes a cached label holds: its bitmap plus its caret arrays. */
export function labelBytes(r: RenderedLabel): number {
  return r.bitmap.px.length + 16 * r.caretX.length + 2 * r.text.length + 64;
}

/** Rendered labels by text, for one set of render params. */
export class RenderCache {
  private map = new Map<string, RenderedLabel>();
  private bytesUsed = 0;

  constructor(
    private params: RenderParams,
    private readonly render: (text: string, p: RenderParams, spans?: readonly StyleSpan[], align?: Align) => RenderedLabel = renderLabel,
    private readonly limitBytes = CACHE_LIMIT_BYTES,
  ) {}

  get bytes(): number { return this.bytesUsed; }
  get size(): number { return this.map.size; }

  get current(): RenderParams { return this.params; }

  /** New params (font, size, tape): everything has to be rendered again. */
  setParams(params: RenderParams): void {
    this.params = params;
    this.map.clear();
    this.bytesUsed = 0;
  }

  /** Cached label, keyed by its signature (the text, plus its style ranges if any). */
  peek(k: LabelKey | string): RenderedLabel | undefined {
    return this.map.get(keySignature(asKey(k)));
  }

  /** Cached label by its signature (sigOf), which the app keeps per label. */
  peekSig(sig: string): RenderedLabel | undefined {
    return this.map.get(sig);
  }

  /** Cached or rendered now. */
  get(k: LabelKey | string): RenderedLabel {
    const { text, spans, align, size } = asKey(k);
    const key = keySignature(asKey(k));
    let r = this.map.get(key);
    if (r) {
      // Refresh recency for the simple LRU below.
      this.map.delete(key);
      this.map.set(key, r);
      return r;
    }
    // A label's own size (v0.31.0) replaces the list's for that label.
    r = this.render(text, withOwnSize(this.params, size), spans, align);
    this.map.set(key, r);
    this.bytesUsed += labelBytes(r);
    // Drop the least recently used, but never the label just rendered.
    while (this.bytesUsed > this.limitBytes && this.map.size > 1) {
      const oldest = this.map.keys().next().value!;
      this.bytesUsed -= labelBytes(this.map.get(oldest)!);
      this.map.delete(oldest);
    }
    return r;
  }
}

/** Renders queued texts in chunks, then reports them. */
export class Scheduler {
  private queue: LabelKey[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly cache: RenderCache,
    private readonly onRendered: (sigs: string[]) => void,
  ) {}

  /** Replace the queue: texts not yet cached, in priority order (visible rows first). */
  request(items: readonly LabelKey[]): void {
    this.queue = items.filter((t) => !this.cache.peek(t));
    if (this.queue.length && this.timer === null) this.timer = setTimeout(() => this.run(), 0);
  }

  get pending(): number { return this.queue.length; }

  private run(): void {
    this.timer = null;
    const start = performance.now();
    const done: string[] = [];
    while (this.queue.length && performance.now() - start < CHUNK_MS) {
      const t = this.queue.shift()!;
      if (!this.cache.peek(t)) this.cache.get(t);
      done.push(keySignature(t));
    }
    if (done.length) this.onRendered(done);
    if (this.queue.length) this.timer = setTimeout(() => this.run(), 0);
  }
}
