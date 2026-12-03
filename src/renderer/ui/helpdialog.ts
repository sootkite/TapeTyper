// SPDX-License-Identifier: GPL-3.0-or-later
// The sheet "Keys and about" (v0.22.0, plan): a dialog like "Add series" over the
// list, opened by the "?" in the panel heading and by F1. Escape, Enter, "Close" or a click
// outside it (v0.37.0) closes it; the focus goes back to the label. Modal: a transparent
// backdrop takes the clicks outside, so such a click does nothing else.
// At the top the logo (v0.37.0) and beside it the version and the subtitle, one header block.

// The logo as it is in assets/logo (its lettering is outlined: no font needed).
import LOGO_SVG from '../../../assets/logo/tapetyper-logo.svg?raw';
import { HELP_ABOUT, HELP_KEYS, HELP_MOUSE, HELP_SUBTITLE } from './helptext.ts';

export class HelpDialog {
  private readonly back = document.createElement('div');
  readonly el = document.createElement('div');
  private readonly closeBtn = document.createElement('button');
  private body!: HTMLElement;

  constructor(version: string, private readonly closed: () => void) {
    this.back.className = 'modal-back';
    this.back.hidden = true;
    this.back.addEventListener('mousedown', (e) => e.preventDefault());
    this.back.addEventListener('click', () => this.close());
    this.el.className = 'dialog help-dialog';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-labelledby', 'help-title');
    // The logo says the name; the heading keeps it as text for screen readers.
    const logo = document.createElement('div');
    logo.className = 'help-logo';
    logo.setAttribute('aria-hidden', 'true');
    // Its own size and name off the outer <svg> only: the CSS sizes it, the heading names it.
    logo.innerHTML = LOGO_SVG.replace(/<svg[^>]*>/, (tag) => tag.replace(/\s(width|height|role|aria-label)="[^"]*"/g, ''));
    const title = document.createElement('h2');
    title.id = 'help-title';
    title.className = 'sr-only';
    title.textContent = `TapeTyper ${version}`;
    const ver = document.createElement('p');
    ver.className = 'help-version';
    ver.textContent = `Version ${version}`;
    const sub = document.createElement('p');
    sub.className = 'help-sub';
    sub.textContent = HELP_SUBTITLE;
    const words = document.createElement('div');
    words.append(ver, sub);
    const head = document.createElement('div');
    head.className = 'help-head';
    head.append(logo, words);
    const body = document.createElement('div');
    body.className = 'help-body';
    // Focusable, so the keyboard scrolls it at small window sizes (review after v0.27.0).
    body.tabIndex = 0;
    body.setAttribute('aria-label', 'Keys and about');
    this.body = body;
    body.append(table('Keys', HELP_KEYS), table('Mouse', HELP_MOUSE));
    const about = document.createElement('section');
    const cap = document.createElement('div');
    cap.className = 'caption';
    cap.textContent = 'About';
    about.append(cap, ...HELP_ABOUT.map((t) => {
      const p = document.createElement('p');
      p.textContent = t;
      return p;
    }));
    body.append(about);
    this.closeBtn.type = 'button';
    this.closeBtn.textContent = 'Close';
    this.closeBtn.addEventListener('click', () => this.close());
    const acts = document.createElement('div');
    acts.className = 'dialog-acts';
    acts.append(this.closeBtn);
    this.el.append(head, title, body, acts);
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'F1') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === 'Tab') {
        // Tab moves between the text and Close, and stays in the sheet.
        e.preventDefault();
        (document.activeElement === this.closeBtn ? this.body : this.closeBtn).focus();
      }
    });
    document.body.append(this.back, this.el);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    this.back.hidden = false;
    this.el.hidden = false;
    this.body.scrollTo(0, 0);
    this.body.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.back.hidden = true;
    this.el.hidden = true;
    this.closed();
  }
}

/** A captioned two-column list: what on the left, its effect on the right. */
function table(caption: string, rows: readonly [string, string][]): HTMLElement {
  const sec = document.createElement('section');
  const cap = document.createElement('div');
  cap.className = 'caption';
  cap.textContent = caption;
  const dl = document.createElement('dl');
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
  sec.append(cap, dl);
  return sec;
}
