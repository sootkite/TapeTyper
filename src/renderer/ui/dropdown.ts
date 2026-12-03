// SPDX-License-Identifier: GPL-3.0-or-later
// A dropdown of the settings panel that opens the app's own menu under it, like the Size value
// (v0.37.0: Tape and Length; plan section 12, Dropdowns). The closed control looks like the
// native dropdowns (the CSS class `setting`); the menu checks the current choice. The Font list
// stays a native <select> on purpose.
//
// Keyboard, as a closed Windows dropdown: ↑ and ↓ (also Home and End) change the value without
// opening it, and the focus stays here; Alt+↓, F4, Enter or Space open the menu.

import type { MenuItem } from './menu.ts';

export interface DropdownOption<K extends string> {
  key: K;
  label: string;
}

export class Dropdown<K extends string> {
  readonly el = document.createElement('button');
  private readonly text = document.createElement('span');
  private options: DropdownOption<K>[] = [];
  private current: K | null = null;

  /**
   * `open` shows the menu under the button (or closes it when it is open there); `pick` runs
   * only for a choice other than the current one, `byKeys` when it came from ↑ ↓ Home End on
   * the closed control (the focus then stays on it).
   */
  constructor(
    label: string,
    private readonly open: (anchor: HTMLElement, items: MenuItem[]) => void,
    private readonly pick: (key: K, byKeys: boolean) => void,
  ) {
    this.el.type = 'button';
    this.el.className = 'setting dropdown';
    this.el.setAttribute('aria-label', label);
    this.el.setAttribute('aria-haspopup', 'menu');
    this.text.className = 'dropdown-text';
    this.el.append(this.text);
    // The label keeps the focus, as with the Size value.
    this.el.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.addEventListener('click', () => this.open(this.el, this.options.map((o) => ({
      label: o.label,
      enabled: true,
      checked: o.key === this.current,
      // Not while hidden (a printer's tape replaced the Tape dropdown while its menu was open).
      run: () => { if (o.key !== this.current && !this.el.hidden) this.pick(o.key, false); },
    }))));
    this.el.addEventListener('keydown', (e) => this.onKey(e));
  }

  get value(): K | null {
    return this.current;
  }

  /** The choices and the current one; the button shows the current one's label. */
  set(options: DropdownOption<K>[], current: K): void {
    this.options = options;
    this.current = current;
    this.text.textContent = options.find((o) => o.key === current)?.label ?? '';
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey) return;
    if ((e.key === 'ArrowDown' && e.altKey) || e.key === 'F4') {
      e.preventDefault();
      this.el.click();
      return;
    }
    if (e.altKey) return;
    const i = this.options.findIndex((o) => o.key === this.current);
    let to = -1;
    if (e.key === 'ArrowDown') to = Math.min(this.options.length - 1, i + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, i - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = this.options.length - 1;
    else return;
    e.preventDefault();
    const next = this.options[to];
    if (next && next.key !== this.current) this.pick(next.key, true);
  }
}
