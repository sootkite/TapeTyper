// SPDX-License-Identifier: GPL-3.0-or-later
// The three alignments (v0.24.0, plan): icons, names and shortcuts, shared by the
// panel's Align row and the right-click menu.

import type { Align } from '../../shared/types.ts';

const icon = (d: string) =>
  `<svg class="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

export const ALIGN_DEFS: readonly { key: Align; name: string; shortcut: string; html: string }[] = [
  { key: 'left', name: 'Align left', shortcut: 'Ctrl+L', html: icon('M3 4.5h10M3 8h6M3 11.5h8') },
  { key: 'center', name: 'Centre', shortcut: 'Ctrl+E', html: icon('M3 4.5h10M5 8h6M4 11.5h8') },
  { key: 'right', name: 'Align right', shortcut: 'Ctrl+R', html: icon('M3 4.5h10M7 8h6M5 11.5h8') },
];

/** Why Align is disabled (v0.37.0): it would change nothing. */
export const ALIGN_NO_EFFECT = 'Takes effect when labels are longer than their text (Length) or have two lines.';
/** The same for one label (right-click menu, Ctrl+L / E / R). */
export const ALIGN_NO_EFFECT_LABEL = 'Takes effect when the label is longer than its text (Length) or has two lines.';

/** A segmented control of the three alignments; `set` marks the current one. */
export class AlignButtons {
  readonly el = document.createElement('div');
  private readonly btns = new Map<Align, HTMLButtonElement>();
  private readonly titles = new Map<Align, string>();

  constructor(title: (d: (typeof ALIGN_DEFS)[number]) => string, onClick: (a: Align) => void) {
    this.el.className = 'seg align-seg';
    this.el.setAttribute('role', 'group');
    for (const d of ALIGN_DEFS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.dataset.align = d.key;
      b.innerHTML = d.html;
      b.title = title(d);
      this.titles.set(d.key, b.title);
      b.setAttribute('aria-label', d.name);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => onClick(d.key));
      this.btns.set(d.key, b);
      this.el.append(b);
    }
  }

  set(current: Align): void {
    for (const [k, b] of this.btns) {
      b.classList.toggle('on', k === current);
      b.setAttribute('aria-pressed', String(k === current));
    }
  }

  /**
   * Disabled while the alignment would change nothing (v0.37.0): the choice stays faintly
   * visible and each button's tooltip says when it takes effect.
   */
  setDisabled(disabled: boolean): void {
    for (const [k, b] of this.btns) {
      if (b.disabled === disabled) continue;
      b.disabled = disabled;
      b.title = disabled ? ALIGN_NO_EFFECT : this.titles.get(k)!;
    }
  }
}
