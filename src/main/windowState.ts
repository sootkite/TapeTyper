// SPDX-License-Identifier: GPL-3.0-or-later
// The window's size and place (v0.37.0): kept in tapetyper.json when the window closes, used
// again at the next start if it still lies on a screen. Pure, so it is unit-tested.

import type { WindowState } from '../shared/types.ts';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window's default size; Electron centres it on the main screen. */
export const WINDOW_DEFAULT = { width: 960, height: 600 };
/** The smallest window the layout is made for. */
export const WINDOW_MIN = { width: 760, height: 400 };

/** The height of the title bar strip that must stay on a screen, so the window can be moved. */
const GRAB_HEIGHT = 32;
/** How much of the title bar's width must be on that screen. */
const GRAB_WIDTH = 120;

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 100_000;

/** The saved state, validated; undefined when it is missing or not usable. */
export function readWindowState(raw: unknown): WindowState | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!int(r.x) || !int(r.y) || !int(r.width) || !int(r.height) || r.width <= 0 || r.height <= 0) return undefined;
  return { x: r.x, y: r.y, width: r.width, height: r.height, maximized: r.maximized === true };
}

function overlap(a: Rect, b: Rect): { w: number; h: number } {
  return {
    w: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    h: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Where the window opens: the saved bounds when enough of its title bar lies on one screen's
 * work area (that screen may have gone, or its resolution changed), at most as large as that
 * work area (then at its edge) and moved so its title bar stays on it. Null: the default size, centred.
 */
export function placeWindow(saved: WindowState | undefined, workAreas: readonly Rect[]): Rect | null {
  if (!saved) return null;
  const grab: Rect = { x: saved.x, y: saved.y, width: saved.width, height: GRAB_HEIGHT };
  let best: Rect | null = null;
  let bestArea = 0;
  for (const wa of workAreas) {
    const o = overlap(grab, wa);
    if (o.w >= Math.min(GRAB_WIDTH, saved.width) && o.h >= GRAB_HEIGHT / 2 && o.w * o.h > bestArea) {
      best = wa;
      bestArea = o.w * o.h;
    }
  }
  if (!best) return null;
  const width = clamp(saved.width, WINDOW_MIN.width, Math.max(WINDOW_MIN.width, best.width));
  const height = clamp(saved.height, WINDOW_MIN.height, Math.max(WINDOW_MIN.height, best.height));
  // Made smaller to fit: at that screen's edge, so all of it shows.
  const x = width < saved.width ? best.x : clamp(saved.x, best.x - width + GRAB_WIDTH, best.x + best.width - GRAB_WIDTH);
  const y = height < saved.height ? best.y : clamp(saved.y, best.y, best.y + best.height - GRAB_HEIGHT);
  return { x, y, width, height };
}
