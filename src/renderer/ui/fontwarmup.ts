// SPDX-License-Identifier: GPL-3.0-or-later
// Font list warm-up (v0.21.1, plan): the Font list draws every name in its own font
// (v0.16.1), and the first time it opens Windows has to load all those fonts (about 600 ms for
// 133 entries on the development PC). After start, while the app is idle, every name is drawn once
// off screen, a few per idle moment, so the fonts are loaded before the list is opened.
// Typing and rendering are never delayed: work happens only in idle time.

import type { FontChoice } from './fonts.ts';

/** State for tests (check:app reads it from the root element's data-fonts-warm). */
export type WarmState = 'waiting' | 'running' | 'done';

/** Wait after start before the first piece, so the first renders and the printer check go first. */
export const WARMUP_DELAY_MS = 1000;
/** Leave this much of an idle period unused: one font can take a few ms to load. */
const SPARE_MS = 3;
/**
 * At most this long per piece, however long the idle period: an idle period can last 50 ms,
 * and a keystroke arriving meanwhile would wait for the whole piece.
 */
const PIECE_MS = 6;

const idle: (cb: (d: IdleDeadline) => void) => void = typeof requestIdleCallback === 'function'
  ? (cb) => requestIdleCallback(cb, { timeout: 2000 })
  : (cb) => setTimeout(() => cb({ didTimeout: true, timeRemaining: () => 8 } as IdleDeadline), 50);

/** Draw every font name in its own font once, off screen; resolves when all are drawn. */
export function warmUpFonts(fonts: readonly FontChoice[], delayMs = WARMUP_DELAY_MS): Promise<number> {
  const root = document.documentElement;
  const set = (s: WarmState) => { root.dataset.fontsWarm = s; };
  set('waiting');
  return new Promise((resolve) => {
    setTimeout(() => {
      set('running');
      const t0 = performance.now();
      const box = document.createElement('div');
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = 'position:fixed;left:-100000px;top:0;white-space:nowrap;pointer-events:none;contain:layout style';
      document.body.append(box);
      let i = 0;
      const step = (d: IdleDeadline) => {
        // At least one name per idle moment, then as many as fit.
        const start = performance.now();
        do {
          const f = fonts[i++];
          const el = document.createElement('div');
          el.textContent = f.name;
          el.style.fontFamily = `"${f.family.replace(/["\\]/g, '\\$&')}"`;
          el.style.fontWeight = String(f.weight);
          box.append(el);
          void el.offsetWidth; // lay it out now: this loads the font
        } while (i < fonts.length && d.timeRemaining() > SPARE_MS && performance.now() - start < PIECE_MS);
        if (i < fonts.length) {
          idle(step);
          return;
        }
        box.remove();
        set('done');
        resolve(performance.now() - t0);
      };
      if (fonts.length === 0) {
        box.remove();
        set('done');
        resolve(0);
        return;
      }
      idle(step);
    }, delayMs);
  });
}
