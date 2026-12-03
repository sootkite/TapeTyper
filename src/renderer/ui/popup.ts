// SPDX-License-Identifier: GPL-3.0-or-later
// Selection pop-up (plan section 11, from v0.14.0): all eight style buttons
// in a small panel above the selected text, only while a label has a selection. It replaces
// the format bar of v0.13.0. Where it goes is `popupPlacement` (display.ts); when it shows is
// decided by the app. It never takes the focus, and a press in it never moves the caret.

import { popupPlacement, type Box } from '../render/display.ts';
import type { StyleButton } from '../spans.ts';
import { STYLE_DEFS, StyleButtons } from './stylebuttons.ts';

export class SelectionPopup {
  readonly el = document.createElement('div');
  readonly buttons: StyleButtons;

  constructor(parent: HTMLElement, onClick: (key: StyleButton) => void) {
    this.el.className = 'sel-popup';
    this.el.hidden = true;
    this.buttons = new StyleButtons(STYLE_DEFS, (d) => (d.shortcut ? `${d.name} (${d.shortcut})` : d.name), onClick);
    this.el.append(this.buttons.el);
    // The list below must not see presses in the pop-up (they would move the caret).
    for (const t of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) {
      this.el.addEventListener(t, (e) => {
        e.stopPropagation();
        if (t !== 'click') e.preventDefault();
      });
    }
    parent.append(this.el);
  }

  get shown(): boolean {
    return !this.el.hidden;
  }

  /** Show it for a selection (content CSS px of the list), kept inside `view`. */
  show(sel: { left: number; right: number }, label: { top: number; bottom: number }, view: Box): void {
    this.el.hidden = false;
    const p = popupPlacement(sel, label, { width: this.el.offsetWidth, height: this.el.offsetHeight }, view);
    if (!p) {
      this.el.hidden = true;
      return;
    }
    this.el.style.left = `${p.left}px`;
    this.el.style.top = `${p.top}px`;
    this.el.classList.toggle('below', p.below);
  }

  hide(): void {
    this.el.hidden = true;
  }
}
