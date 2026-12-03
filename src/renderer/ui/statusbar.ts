// SPDX-License-Identifier: GPL-3.0-or-later
// Bottom bar (plan sections 4 and 8), left to right in three
// groups: status dot with printer and tape (click: check the printer again; "Printer not
// found" has an info icon with the driver hint), job summary, free space | Clear button with
// its menu (opens upwards, no default action), zoom control, Dots | Export PNG, split Print
// button (main part = default action, arrow part = menu). The buttons keep their place
// whatever the status and the message say.
//
// The free space of the bar shows "Printing… 0:12" while printing (Print stays,
// disabled). Messages appear in a small panel floating above the bar (v0.9.1), only while
// there is one; it wraps instead of cutting; an error is light red with a red border and no
// mark in front (v0.19.0; a red ✕ in front until v0.18.0). The printer status and the
// job summary are never replaced. Two kinds of message (code review v0.8.1, bugs 2 and 5):
// - a result (print, export, import) goes away at the next change to the list, a click on it
//   or its ✕;
// - a notice is keyed and stays while it is true ("nothing is saved", "could not save", "label
//   too long"; no ✕); start-up facts such as a missing font go like a result.

import { Menus, opensOnArrows, type MenuItem } from './menu.ts';
import type { ZoomState } from '../render/display.ts';
import { OS, type Os } from '../platform.ts';

export type { MenuItem } from './menu.ts';

export type PrinterPhase = 'checking' | 'ready' | 'absent' | 'error' | 'printing';

/** Behind the info icon of "Printer not found" (plan section 4). */
export const PRINTER_HINT = 'Still not found? Some setups need the WinUSB driver, which you can install with the Zadig tool.';

/**
 * The hint for this system: WinUSB is Windows only; on Linux ptouch needs a udev rule (the
 * ptouch-rs packages install one); on macOS there is nothing to add, so no info icon.
 */
export function printerHint(os: Os): string | null {
  if (os === 'windows') return PRINTER_HINT;
  if (os === 'linux') return 'Still not found? On Linux, ptouch needs a udev rule to reach the printer. The ptouch-rs packages install one.';
  return null;
}

/** Put `text` into `el`; a leading "✕ " becomes a red ✕ in front of it (printer statuses only). */
/** A link in a message (v0.32.0: the recent lists at start). */
export interface MessageLink {
  label: string;
  title?: string;
  run(): void;
}

function setMessageText(el: HTMLElement, text: string, links?: readonly MessageLink[]): void {
  const key = links?.length ? `${text}\u0000${links.map((l) => l.label).join('\u0000')}` : text;
  if (el.dataset.text === key) return;
  el.dataset.text = key;
  if (links?.length) {
    // "Recent lists: House · Fuse box": the names are quiet buttons; a click runs the link and
    // does not count as the click that dismisses the message.
    const parts: (Node | string)[] = [text, ' '];
    links.forEach((l, i) => {
      if (i) parts.push(' · ');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-link';
      b.textContent = l.label;
      if (l.title) b.title = l.title;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        l.run();
      });
      parts.push(b);
    });
    el.replaceChildren(...parts);
    return;
  }
  if (text.startsWith('✕ ')) {
    const x = document.createElement('span');
    x.className = 'cross';
    x.textContent = '✕';
    el.replaceChildren(x, ' ', text.slice(2));
  } else {
    el.textContent = text;
  }
}

export class StatusBar {
  private readonly status: HTMLElement;
  private readonly dot: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly message: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly toastText: HTMLElement;
  private readonly toastClose: HTMLButtonElement;
  private toastHeight = 0;
  /** The message panel appeared, changed height or went away (0): the list keeps clear of it. */
  onToastChange: ((heightPx: number) => void) | null = null;
  readonly printerBtn: HTMLButtonElement;
  readonly printerInfo: HTMLButtonElement;
  private readonly printerTip: HTMLElement;
  private readonly hint = printerHint(OS);
  /** The driver hint was opened by a click (stays until the next click or a click elsewhere). */
  private tipPinned = false;
  readonly clearBtn: HTMLButtonElement;
  readonly exportBtn: HTMLButtonElement;
  readonly zoomOut: HTMLButtonElement;
  readonly zoomValue: HTMLButtonElement;
  /** Inside zoomValue: the word ("Zoom" / "Reset") and the size dots (v0.18.0). */
  private readonly zoomWord: HTMLElement;
  private readonly zoomDots: HTMLElement;
  readonly zoomIn: HTMLButtonElement;
  readonly dotsBtn: HTMLButtonElement;
  readonly printBtn: HTMLButtonElement;
  readonly printMenuBtn: HTMLButtonElement;
  private readonly printSplit: HTMLElement;
  /** The one menu of the window (bar menus and the list's right-click menu). */
  readonly menus: Menus;

  private printerText = '';
  private printerDetail = '';
  private result: { text: string; error: boolean } | null = null;
  private notices = new Map<string, { text: string; error: boolean; untilChange: boolean; links?: MessageLink[] }>();
  private printingText: string | null = null;
  private summaryText = '';
  private printLabel = 'Print';
  private printEnabled = false;
  private printMenuEnabled = false;

  constructor(
    private readonly bar: HTMLElement,
    private readonly clearItems: () => MenuItem[],
    private readonly printItems: () => MenuItem[],
    afterMenu: () => void,
  ) {
    const q = <T extends HTMLElement>(sel: string) => bar.querySelector(sel) as T;
    this.status = q('#status');
    this.dot = q('#printer-dot');
    this.summary = q('#summary');
    this.message = q('#message');
    this.printerBtn = q('#printer');
    this.printerInfo = q('#printer-info');
    this.clearBtn = q('#clear');
    this.exportBtn = q('#export');
    this.zoomOut = q('#zoom-out');
    this.zoomValue = q('#zoom-value');
    this.zoomWord = q('#zoom-word');
    this.zoomDots = q('#zoom-dots');
    this.zoomIn = q('#zoom-in');
    this.dotsBtn = q('#dots');
    this.printBtn = q('#print');
    this.printMenuBtn = q('#print-menu');
    this.printSplit = q('#print-split');
    this.menus = new Menus(afterMenu);
    // Print is at least as wide as "Print all again", so the buttons to its left never move
    // when its label changes (v0.19.0). That label is gone (v0.37.0: "All printed"); its width
    // stays, so the bar keeps its layout.
    const was = this.printBtn.textContent;
    this.printBtn.textContent = 'Print all again';
    this.printBtn.style.minWidth = `${Math.ceil(this.printBtn.getBoundingClientRect().width)}px`;
    this.printBtn.textContent = was;
    // The driver hint: shown on hover and on click.
    this.printerTip = document.getElementById('printer-tip') as HTMLElement;
    this.printerTip.textContent = this.hint ?? '';
    this.printerInfo.addEventListener('mouseenter', () => this.showTip(true));
    this.printerInfo.addEventListener('mouseleave', () => { if (!this.tipPinned) this.showTip(false); });
    this.printerInfo.addEventListener('click', () => {
      this.tipPinned = !this.tipPinned;
      this.showTip(this.tipPinned);
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.tipPinned && !this.printerInfo.contains(e.target as Node)) {
        this.tipPinned = false;
        this.showTip(false);
      }
    }, true);
    // Buttons must not take the caret's focus away.
    for (const b of bar.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());
    this.clearBtn.addEventListener('click', () => {
      const r = this.clearBtn.getBoundingClientRect();
      this.menus.toggleUpwards(this.clearBtn, this.clearItems(), { left: r.left, bottom: this.barTop() - 4 });
    });
    this.printMenuBtn.addEventListener('click', () => {
      const r = this.printSplit.getBoundingClientRect();
      this.menus.toggleUpwards(this.printMenuBtn, this.printItems(), { right: r.right, bottom: this.barTop() - 4 });
    });
    opensOnArrows(this.clearBtn);
    opensOnArrows(this.printMenuBtn);
    // The message panel: a click on it or its ✕ dismisses a result; notices that are still
    // true stay. It never takes the focus from the label.
    this.toast = document.getElementById('toast') as HTMLElement;
    this.toastText = this.toast.querySelector('.toast-text') as HTMLElement;
    this.toastClose = this.toast.querySelector('.toast-close') as HTMLButtonElement;
    this.toast.addEventListener('mousedown', (e) => e.preventDefault());
    this.toast.addEventListener('click', () => this.clearResult());
  }

  private barTop(): number {
    return this.bar.getBoundingClientRect().top;
  }

  private showTip(on: boolean): void {
    const tip = this.printerTip;
    tip.hidden = !on || this.printerInfo.hidden;
    if (tip.hidden) return;
    const r = this.printerInfo.getBoundingClientRect();
    tip.style.left = `${Math.max(8, r.left + r.width / 2 - 40)}px`;
    tip.style.bottom = `${window.innerHeight - this.barTop() + 6}px`;
  }

  // -- status, summary, message ----------------------------------------------------------------

  /** Printer status (dot + "PT-D410 · 18 mm" or the reason Print is disabled). */
  setPrinter(phase: PrinterPhase, text: string, detail = ''): void {
    this.dot.className = `dot ${phase}`;
    this.printerText = text;
    this.printerDetail = detail;
    this.printerInfo.hidden = phase !== 'absent' || this.hint === null;
    if (this.printerInfo.hidden) {
      this.tipPinned = false;
      this.showTip(false);
    }
    this.render();
  }

  /** A result (print, export, import): shown until the next change or a click on it. */
  setResult(text: string, error = false): void {
    this.result = { text, error };
    this.render();
  }

  /** A change to the list (or a click on the message): the result goes, and so do notices that last until a change. */
  clearResult(): void {
    let changed = this.result !== null;
    this.result = null;
    for (const [key, n] of this.notices) {
      if (n.untilChange) {
        this.notices.delete(key);
        changed = true;
      }
    }
    if (changed) this.render();
  }

  /** Set (text) or remove (null) the notice under `key`; `links` follow the text (v0.32.0). */
  setNotice(key: string, text: string | null, error = false, untilChange = false, links?: MessageLink[]): void {
    const old = this.notices.get(key);
    if (text === null) {
      if (!old) return;
      this.notices.delete(key);
    } else {
      if (old && old.text === text && old.error === error && old.untilChange === untilChange && !links && !old.links) return;
      this.notices.set(key, { text, error, untilChange, links });
    }
    this.render();
  }

  /**
   * The message to show: the result, else the first error notice, else the first notice.
   * `dismissible`: a click or ✕ removes it (results and start-up facts, not lasting notices).
   */
  private shownMessage(): { text: string; error: boolean; dismissible: boolean; links?: MessageLink[] } | null {
    if (this.result) return { ...this.result, dismissible: true };
    const all = [...this.notices.values()];
    const err = all.find((x) => x.error);
    if (err) return { text: err.text, error: true, dismissible: err.untilChange, links: err.links };
    if (!all.length) return null;
    // Several notices at once (v0.32.0: a start-up fact and the recent lists) share the panel,
    // so none hides another; the one with links goes last.
    const ordered = [...all.filter((x) => !x.links?.length), ...all.filter((x) => x.links?.length)];
    const links = ordered.flatMap((x) => x.links ?? []);
    return { text: ordered.map((x) => x.text).join(' '), error: false, dismissible: ordered.every((x) => x.untilChange), links: links.length ? links : undefined };
  }

  /** Job summary of the default action, e.g. "1 new · 0.03 m" ('' hides it). */
  setSummary(text: string): void {
    if (text === this.summaryText) return;
    this.summaryText = text;
    this.render();
  }

  /** "Printing… 0:12"; null when the job has ended. Print is disabled meanwhile. */
  setPrinting(text: string | null): void {
    this.printingText = text;
    if (text !== null && this.menus.isFrom(this.printMenuBtn)) this.menus.close();
    this.render();
  }

  private render(): void {
    const printing = this.printingText !== null;
    setMessageText(this.status, this.printerText);
    this.printerBtn.title = [this.printerDetail, 'Click to check the printer again'].filter(Boolean).join('\n');
    this.printerBtn.disabled = printing;
    // The summary continues the status with its own " · " spacing (v0.19.0; CSS pulls it in).
    const summary = this.summaryText ? `\u00a0· ${this.summaryText}` : '';
    if (this.summary.textContent !== summary) this.summary.textContent = summary;
    const timer = this.printingText ?? '';
    if (this.message.textContent !== timer) this.message.textContent = timer;
    this.renderToast();
    this.renderPrint();
  }

  private renderToast(): void {
    const msg = this.shownMessage();
    this.toast.hidden = !msg;
    if (msg) {
      setMessageText(this.toastText, msg.text, msg.links);
      this.toast.classList.toggle('error', msg.error);
      this.toast.classList.toggle('dismissible', msg.dismissible);
      this.toastClose.hidden = !msg.dismissible;
      this.toast.title = msg.dismissible ? 'Click to dismiss' : '';
    }
    const h = msg ? this.toast.offsetHeight : 0;
    if (h !== this.toastHeight) {
      this.toastHeight = h;
      this.onToastChange?.(h);
    }
  }

  /** The window was resized: the message panel may wrap differently. */
  relayout(): void {
    this.renderToast();
  }

  // -- buttons --------------------------------------------------------------------------------

  update(canClear: boolean, canExport: boolean): void {
    this.clearBtn.disabled = !canClear;
    this.exportBtn.disabled = !canExport;
    if (!canClear && this.menus.isFrom(this.clearBtn)) this.menus.close();
  }

  /** Main part of the Print button: label and whether it (and its menu) can be used. */
  setPrint(label: string, enabled: boolean, menuEnabled: boolean, tip?: string): void {
    if (tip !== undefined) this.printBtn.title = tip;
    this.printLabel = label;
    this.printEnabled = enabled;
    this.printMenuEnabled = menuEnabled;
    this.renderPrint();
  }

  private renderPrint(): void {
    const printing = this.printingText !== null;
    if (this.printBtn.textContent !== this.printLabel) this.printBtn.textContent = this.printLabel;
    this.printBtn.disabled = printing || !this.printEnabled;
    this.printMenuBtn.disabled = printing || !this.printMenuEnabled;
    if (this.printMenuBtn.disabled && this.menus.isFrom(this.printMenuBtn)) this.menus.close();
  }

  /**
   * Zoom control (the row height): the plain word "Zoom" at the standard height, else the
   * button "Reset" (v0.17.0); and the Dots toggle. While the Dots view is on, the zoom control
   * does nothing and is disabled.
   */
  setZoom(z: ZoomState): void {
    if (this.zoomWord.textContent !== z.text) this.zoomWord.textContent = z.text;
    this.zoomValue.classList.toggle('auto', z.auto);
    this.zoomValue.disabled = z.auto || z.dots;
    // Away from the standard: seven dots under "Reset", the current size filled and the
    // standard ringed (v0.18.0); the tooltip says the same in words.
    const where = z.step ? `Size ${z.step} of ${z.steps}${z.standardStep ? ` (standard is ${z.standardStep})` : ''}. ` : '';
    this.zoomValue.title = z.auto ? '' : `${where}Back to the standard size (Ctrl+0)`;
    this.zoomValue.setAttribute('aria-label', z.auto ? 'Zoom' : `Reset zoom. ${where}`.trim());
    this.zoomDots.hidden = z.auto;
    if (this.zoomDots.children.length !== z.steps) {
      this.zoomDots.replaceChildren(...Array.from({ length: z.steps }, () => document.createElement('i')));
    }
    [...this.zoomDots.children].forEach((d, i) => {
      d.classList.toggle('on', i + 1 === z.step);
      d.classList.toggle('std', i + 1 === z.standardStep);
    });
    this.zoomOut.disabled = !z.canOut;
    this.zoomIn.disabled = !z.canIn;
    this.dotsBtn.classList.toggle('on', z.dots);
    this.dotsBtn.setAttribute('aria-pressed', String(z.dots));
  }
}
