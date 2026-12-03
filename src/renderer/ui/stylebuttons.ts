// SPDX-License-Identifier: GPL-3.0-or-later
// Style buttons as one segmented control (plan sections 11 and 12, from v0.14.0): the
// buttons joined in one outlined row with thin dividers. On = filled with the accent, off =
// plain, mixed = half-filled. The settings panel (six buttons, the list style) and the
// selection pop-up (all eight, the selection) use this one component (design manual rule 9).
// A press never takes the focus from the label.

import type { StyleButton } from '../spans.ts';

export interface StyleDef {
  key: StyleButton;
  html: string;
  name: string;
  shortcut?: string;
}

export const STYLE_DEFS: readonly StyleDef[] = [
  { key: 'bold', html: '<b>B</b>', name: 'Bold', shortcut: 'Ctrl+B' },
  { key: 'italic', html: '<i>I</i>', name: 'Italic', shortcut: 'Ctrl+I' },
  { key: 'all', html: 'TT', name: 'All caps' },
  { key: 'small', html: 'Tᴛ', name: 'Small caps' },
  { key: 'super', html: 'T¹', name: 'Superscript' },
  { key: 'sub', html: 'T₁', name: 'Subscript' },
  { key: 'underline', html: '<u>U</u>', name: 'Underline', shortcut: 'Ctrl+U' },
  { key: 'strike', html: '<s>S</s>', name: 'Strikethrough' },
];

export type ButtonLook = 'on' | 'off' | 'mixed';

export class StyleButtons {
  readonly el = document.createElement('div');
  private readonly btns = new Map<StyleButton, { btn: HTMLButtonElement; title: string }>();

  /** `title(def)`: the tooltip of each button. */
  constructor(defs: readonly StyleDef[], title: (d: StyleDef) => string, onClick: (key: StyleButton) => void) {
    this.el.className = 'seg';
    this.el.setAttribute('role', 'group');
    for (const d of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn';
      btn.innerHTML = d.html;
      btn.title = title(d);
      btn.setAttribute('aria-label', d.name);
      btn.dataset.style = d.key;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => onClick(d.key));
      this.btns.set(d.key, { btn, title: btn.title });
      this.el.append(btn);
    }
  }

  set(key: StyleButton, look: ButtonLook): void {
    const b = this.btns.get(key)?.btn;
    if (!b) return;
    b.classList.toggle('on', look === 'on');
    b.classList.toggle('mixed', look === 'mixed');
    b.setAttribute('aria-pressed', look === 'on' ? 'true' : look === 'mixed' ? 'mixed' : 'false');
  }

  /** Disable a button; `why` replaces its tooltip while disabled. */
  setDisabled(key: StyleButton, disabled: boolean, why?: string): void {
    const e = this.btns.get(key);
    if (!e) return;
    e.btn.disabled = disabled;
    e.btn.title = disabled && why ? why : e.title;
  }

  keys(): StyleButton[] {
    return [...this.btns.keys()];
  }
}
