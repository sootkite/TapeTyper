// SPDX-License-Identifier: GPL-3.0-or-later
// Menus (plan section 4): the Clear and Print menus open upwards from the bottom bar, the
// right-click menu at the pointer. Only one menu is open at a time. A click outside
// or Escape closes it; picking an entry closes it and runs the entry.

import { ICON } from './icons.ts';

export interface MenuItem {
  label: string;
  enabled: boolean;
  run(): void;
  /** Keyboard shortcut shown right-aligned, e.g. "Ctrl+O". */
  shortcut?: string;
  /** Tooltip (a recent list's path). */
  title?: string;
  /** The current choice (a checkmark in front; the copies menu). */
  checked?: boolean;
  /** A thin line above this entry (v0.19.0: "Delete label" in the right-click menu). */
  separatorBefore?: boolean;
  /**
   * A row of icon buttons instead of one entry (v0.24.0: the label's alignment); `label` is
   * the row's caption. Picking a button closes the menu and runs it.
   */
  row?: { key: string; html: string; title: string; on: boolean; run(): void }[];
  /**
   * A "− value +" row (v0.31.0: a label's own size), `label` its caption. Unlike the other
   * entries − and + keep the menu open and the row shows the new value; so does a click on the
   * value (its `reset`).
   */
  stepper?: MenuStepper;
}

export interface MenuStepper {
  /** The value: its text, the small text after it, whether it is the label's own, its tooltip. */
  value(): { text: string; small: string; own: boolean; title: string };
  down: { title(): string; enabled(): boolean; run(): void };
  up: { title(): string; enabled(): boolean; run(): void };
  reset(): void;
}

export class Menus {
  private menu: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;
  private onClose: (() => void) | null = null;

  /** `afterMenu` runs after an entry was picked or the menu was closed with Escape. */
  constructor(private readonly afterMenu: () => void) {
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.menu && !this.menu.contains(t) && !this.anchor?.contains(t)) this.close();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (!this.menu) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        this.afterMenu();
      } else if (e.key === 'Tab') {
        // The menu is not part of the Tab order: Tab closes it, as in a native menu.
        e.preventDefault();
        e.stopPropagation();
        this.close();
        this.afterMenu();
      } else if (this.navigate(e.key)) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  /**
   * The keyboard in an open menu (v0.37.0): ↑ and ↓ move between the entries (a row of buttons
   * is one line), ← and → between the buttons of a row, Home and End to the first and last;
   * Enter or Space picks the focused one (it is a button). While the focus is outside the menu
   * (it was opened with the mouse), the first arrow key takes the focus into it.
   */
  private navigate(key: string): boolean {
    const menu = this.menu;
    if (!menu || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return false;
    const lines = menuLines(menu);
    if (lines.length === 0) return true;
    const at = document.activeElement as HTMLElement | null;
    const li = lines.findIndex((l) => l.includes(at as HTMLButtonElement));
    if (li < 0) {
      // Not in the menu yet: ← and → stay with the label's caret; the other keys enter the menu.
      if (key === 'ArrowLeft' || key === 'ArrowRight') return false;
      focusLine(key === 'ArrowUp' || key === 'End' ? lines[lines.length - 1] : lines[0]);
      return true;
    }
    const line = lines[li];
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const bi = line.indexOf(at as HTMLButtonElement);
      line[Math.max(0, Math.min(line.length - 1, bi + (key === 'ArrowLeft' ? -1 : 1)))].focus();
    } else if (key === 'Home') focusLine(lines[0]);
    else if (key === 'End') focusLine(lines[lines.length - 1]);
    else focusLine(lines[(li + (key === 'ArrowDown' ? 1 : lines.length - 1)) % lines.length]);
    return true;
  }

  /**
   * A menu opened from the keyboard (its button had the focus; a click keeps the focus on the
   * label) starts with the focus on its current choice, or else on its first entry.
   */
  private focusOnOpen(anchor: HTMLElement): void {
    if (document.activeElement !== anchor || !this.menu) return;
    const checked = this.menu.querySelector<HTMLButtonElement>('.menu-item.checked:not(:disabled)');
    if (checked) checked.focus();
    else {
      const first = menuLines(this.menu)[0];
      if (first) focusLine(first);
    }
  }

  get isOpen(): boolean {
    return this.menu !== null;
  }

  /** The open menu belongs to this button. */
  isFrom(anchor: HTMLElement): boolean {
    return this.menu !== null && this.anchor === anchor;
  }

  /**
   * Open a menu upwards from a button of the bottom bar, or close it if it is already open
   * there. `place`: the menu's left or right edge and its bottom, in client px.
   */
  toggleUpwards(anchor: HTMLElement, items: MenuItem[], place: { left?: number; right?: number; bottom: number }): void {
    const same = this.anchor === anchor && this.menu !== null;
    this.close();
    if (same) return;
    const menu = this.build(items);
    if (place.left !== undefined) menu.style.left = `${place.left}px`;
    if (place.right !== undefined) menu.style.right = `${window.innerWidth - place.right}px`;
    menu.style.bottom = `${window.innerHeight - place.bottom}px`;
    this.menu = menu;
    this.anchor = anchor;
    this.focusOnOpen(anchor);
  }

  /**
   * Open a menu downwards under a control of the settings panel (v0.28.0: the Size value), or
   * close it if it is already open there. At least as wide as the control, kept in the window.
   */
  toggleDownwards(anchor: HTMLElement, items: MenuItem[], className?: string): void {
    const same = this.anchor === anchor && this.menu !== null;
    this.close();
    if (same) return;
    const r = anchor.getBoundingClientRect();
    const menu = this.build(items);
    if (className) menu.classList.add(className);
    menu.style.minWidth = `${r.width}px`;
    menu.style.left = `${Math.max(0, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${r.bottom + 4}px`;
    this.menu = menu;
    this.anchor = anchor;
    this.focusOnOpen(anchor);
  }

  /** Right-click menu at a point (client px), kept inside the window. */
  openAt(x: number, y: number, items: MenuItem[], onClose?: () => void, className?: string): void {
    this.close();
    const menu = this.build(items);
    if (className) menu.classList.add(className);
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - w - 4))}px`;
    menu.style.top = `${Math.max(0, y + h > window.innerHeight - 4 ? y - h : y)}px`;
    this.menu = menu;
    this.anchor = null;
    this.onClose = onClose ?? null;
  }

  close(): void {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    this.anchor = null;
    const done = this.onClose;
    this.onClose = null;
    done?.();
  }

  /** A "− value +" row that stays open while stepping (v0.31.0). */
  private stepperRow(caption: string, st: MenuStepper): HTMLElement {
    const row = document.createElement('div');
    row.className = 'menu-row';
    const cap = document.createElement('span');
    cap.className = 'menu-row-label';
    cap.textContent = caption;
    const seg = document.createElement('div');
    seg.className = 'seg menu-stepper';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', caption);
    const btn = (html: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.innerHTML = html;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      return b;
    };
    const down = btn(ICON.minus);
    const value = btn('');
    value.classList.add('stepper-value');
    const up = btn(ICON.plus);
    const show = () => {
      const v = st.value();
      const text = document.createElement('span');
      text.className = v.own ? 'own' : 'follows';
      text.textContent = v.text;
      const small = document.createElement('span');
      small.className = 'sz';
      small.textContent = v.small;
      value.replaceChildren(text, small);
      value.title = v.title;
      value.setAttribute('aria-label', `${caption}: ${v.text}`);
      down.disabled = !st.down.enabled();
      up.disabled = !st.up.enabled();
      down.title = st.down.title();
      up.title = st.up.title();
      down.setAttribute('aria-label', down.title);
      up.setAttribute('aria-label', up.title);
    };
    down.addEventListener('click', () => { st.down.run(); show(); });
    up.addEventListener('click', () => { st.up.run(); show(); });
    value.addEventListener('click', () => { st.reset(); show(); });
    seg.append(down, value, up);
    row.append(cap, seg);
    show();
    return row;
  }

  private build(items: MenuItem[]): HTMLElement {
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');
    for (const item of items) {
      if (item.separatorBefore) {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        sep.setAttribute('role', 'separator');
        menu.append(sep);
      }
      if (item.stepper) {
        menu.append(this.stepperRow(item.label, item.stepper));
        continue;
      }
      if (item.row) {
        const row = document.createElement('div');
        row.className = 'menu-row';
        const cap = document.createElement('span');
        cap.className = 'menu-row-label';
        cap.textContent = item.label;
        const seg = document.createElement('div');
        seg.className = 'seg';
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', item.label);
        for (const b of item.row) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'seg-btn';
          btn.dataset.key = b.key;
          btn.innerHTML = b.html;
          // Disabled, the item's title says why (v0.37.0: Align while it changes nothing).
          btn.title = !item.enabled && item.title ? item.title : b.title;
          btn.setAttribute('aria-label', b.title);
          btn.classList.toggle('on', b.on);
          btn.setAttribute('aria-pressed', String(b.on));
          btn.disabled = !item.enabled;
          btn.addEventListener('mousedown', (e) => e.preventDefault());
          btn.addEventListener('click', () => {
            this.close();
            b.run();
            this.afterMenu();
          });
          seg.append(btn);
        }
        row.append(cap, seg);
        menu.append(row);
        continue;
      }
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'menu-item';
      el.setAttribute('role', 'menuitem');
      el.textContent = item.label;
      if (item.title) el.title = item.title;
      if (item.checked !== undefined) {
        el.classList.add('checkable');
        el.classList.toggle('checked', item.checked);
        el.setAttribute('role', 'menuitemradio');
        el.setAttribute('aria-checked', String(item.checked));
      }
      if (item.shortcut) {
        const k = document.createElement('span');
        k.className = 'menu-key';
        k.textContent = item.shortcut;
        el.append(k);
      }
      el.disabled = !item.enabled;
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', () => {
        this.close();
        item.run();
        this.afterMenu();
      });
      menu.append(el);
    }
    document.body.append(menu);
    return menu;
  }
}

/**
 * The lines of a menu for the keyboard, top to bottom: an entry is one line, a row of buttons
 * (alignment, size) is one line of its buttons. Disabled ones are left out.
 */
function menuLines(menu: HTMLElement): HTMLButtonElement[][] {
  const lines: HTMLButtonElement[][] = [];
  for (const child of menu.children) {
    if (child instanceof HTMLButtonElement) {
      if (child.classList.contains('menu-item') && !child.disabled) lines.push([child]);
    } else if (child.classList.contains('menu-row')) {
      const btns = [...child.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.disabled);
      if (btns.length > 0) lines.push(btns);
    }
  }
  return lines;
}

/** Focus a line: in a row its pressed button, else its first. */
function focusLine(line: HTMLButtonElement[]): void {
  (line.find((b) => b.classList.contains('on')) ?? line[0]).focus();
}

/**
 * A button with a menu opens it on ↑, ↓, Alt+↓ or F4 too (v0.37.0: the list's name, Clear, the
 * Print menu), as on Enter or Space; the menu then starts on its current choice.
 */
export function opensOnArrows(button: HTMLElement): void {
  button.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'F4') {
      e.preventDefault();
      button.click();
    }
  });
}
