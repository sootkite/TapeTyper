// SPDX-License-Identifier: GPL-3.0-or-later
// A segmented control of icon buttons that picks one value (v0.25.0: cut marks; v0.26.0: frame
// and margin), the look of the Style and Align rows. The icons' tooltips name the choices. The
// default choice is drawn grey, any other in the accent colour (v0.28.0).

import type { CutMarks, FrameChoice, LetterSpacing } from '../../shared/types.ts';
import { CUT_MARK_NAMES } from '../wording.ts';

export interface IconDef<K extends string> {
  key: K;
  /** The tooltip (and the accessible name). */
  title: string;
  /** Inner HTML: an icon, or a short word. */
  html: string;
}

export class IconChoice<K extends string> {
  readonly el = document.createElement('div');
  private readonly btns = new Map<K, HTMLButtonElement>();

  /** The chosen segment is in the accent colour, the default too (v0.37.0). */
  constructor(className: string, defs: readonly IconDef<K>[], onPick: (k: K) => void) {
    this.el.className = `seg ${className}`;
    this.el.setAttribute('role', 'group');
    for (const d of defs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.dataset.key = d.key;
      b.innerHTML = d.html;
      b.title = d.title;
      b.setAttribute('aria-label', d.title.split(':')[0]);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => onPick(d.key));
      this.btns.set(d.key, b);
      this.el.append(b);
    }
  }

  /** Mark the current choice (null: none, e.g. a value no button stands for). */
  set(current: K | null): void {
    for (const [k, b] of this.btns) {
      b.classList.toggle('on', k === current);
      b.setAttribute('aria-pressed', String(k === current));
    }
  }

  setDisabled(disabled: boolean): void {
    for (const b of this.btns.values()) b.disabled = disabled;
  }
}

/** A small label edge (the tape's top and bottom, faint) with the mark at the cut. */
const edge = (mark: string) =>
  `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path class="edge" d="M2 2.5h12M2 13.5h12" fill="none" stroke="currentColor" stroke-width="1.2"/>${mark ? `<path d="${mark}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>` : ''}</svg>`;

/** Cut marks (v0.25.0, plan). */
export const CUT_MARK_DEFS: readonly IconDef<CutMarks>[] = [
  { key: 'ticks', title: `${CUT_MARK_NAMES.ticks}: short marks at the top and bottom`, html: edge('M8 2.5v3M8 10.5v3') },
  { key: 'line', title: `${CUT_MARK_NAMES.line} across the tape`, html: edge('M8 2.5v11') },
  { key: 'dashed', title: `${CUT_MARK_NAMES.dashed} across the tape`, html: edge('M8 2.5v2M8 7v2M8 11.5v2') },
  { key: 'none', title: `${CUT_MARK_NAMES.none}: no marks`, html: edge('') },
];

/** A frame as a rectangle with a line of `w` (v0.26.0); `dash` for None. */
const box = (w: number, dash = false) =>
  `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="2.5" y="4" width="11" height="8" fill="none" stroke="currentColor" stroke-width="${w}"${dash ? ' stroke-dasharray="1.6 1.6" opacity="0.6"' : ''}/></svg>`;

/** Frame (v0.26.0, plan). */
export const FRAME_DEFS: readonly IconDef<FrameChoice>[] = [
  { key: 'none', title: 'No frame', html: box(1, true) },
  { key: 'thin', title: 'Thin frame (0.3 mm)', html: box(1) },
  { key: 'medium', title: 'Medium frame (0.6 mm)', html: box(2) },
  { key: 'thick', title: 'Thick frame (1 mm)', html: box(3) },
];

export const ROUND_ICON = '<svg class="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="2.5" y="4" width="11" height="8" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

/** Margin (v0.26.0): three widths and Custom. */
export type MarginKey = 'narrow' | 'normal' | 'wide' | 'custom';
export const MARGIN_PRESETS = { narrow: 1, normal: 2, wide: 4 } as const;
const WHITE = 'of white left and right of the text';
export const MARGIN_DEFS: readonly IconDef<MarginKey>[] = [
  { key: 'narrow', title: `Narrow: ${MARGIN_PRESETS.narrow} mm ${WHITE}`, html: 'Narrow' },
  { key: 'normal', title: `Normal: ${MARGIN_PRESETS.normal} mm ${WHITE}`, html: 'Normal' },
  { key: 'wide', title: `Wide: ${MARGIN_PRESETS.wide} mm ${WHITE}`, html: 'Wide' },
  { key: 'custom', title: 'Custom: your own width in mm', html: 'Custom' },
];

/** Letter spacing (v0.30.0): three words, like Margin. */
export const LETTER_SPACING_DEFS: readonly IconDef<LetterSpacing>[] = [
  { key: 'narrow', title: 'Narrow: letters closer together, shorter labels', html: 'Narrow' },
  { key: 'normal', title: 'Normal', html: 'Normal' },
  { key: 'wide', title: 'Wide: letters further apart, easier to read on narrow tape', html: 'Wide' },
];

/** The preset of a margin, or null when no button stands for it. */
export function presetOf(mm: number): Exclude<MarginKey, 'custom'> | null {
  for (const k of ['narrow', 'normal', 'wide'] as const) if (MARGIN_PRESETS[k] === mm) return k;
  return null;
}
