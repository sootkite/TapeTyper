// SPDX-License-Identifier: GPL-3.0-or-later
// "Add series" dialog (v0.20.0, plan section 4): the app's first dialog,
// inside the window over the list. Fields "Text before", "From", "To", "Text after"; under
// them the preview line (or the reason the fields are wrong); "Cancel" and "Add 24 labels".
// Enter adds, Escape cancels. Modal: a transparent backdrop takes every click outside, and
// Tab stays inside. The fields keep their values while the app runs (not saved).

import { addSeriesButton, seriesPreview, seriesTexts, type SeriesFields } from '../series.ts';

export interface SeriesHost {
  /** Add the labels (one undo step) and show the result. */
  add(texts: string[]): void;
  /** The dialog closed (added or cancelled): the focus goes back to the label. */
  closed(): void;
}

const FIELDS: { key: keyof SeriesFields; caption: string; narrow: boolean }[] = [
  { key: 'before', caption: 'Text before', narrow: false },
  { key: 'from', caption: 'From', narrow: true },
  { key: 'to', caption: 'To', narrow: true },
  { key: 'after', caption: 'Text after', narrow: false },
];

export class SeriesDialog {
  private readonly back = document.createElement('div');
  readonly el = document.createElement('div');
  private readonly inputs = new Map<keyof SeriesFields, HTMLInputElement>();
  private readonly preview = document.createElement('div');
  private readonly addBtn = document.createElement('button');
  private readonly cancelBtn = document.createElement('button');

  constructor(private readonly host: SeriesHost) {
    this.back.className = 'modal-back';
    this.back.hidden = true;
    // A click outside does nothing, and keeps the focus in the dialog.
    this.back.addEventListener('mousedown', (e) => e.preventDefault());

    this.el.className = 'dialog series-dialog';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-labelledby', 'series-title');
    const title = document.createElement('h2');
    title.id = 'series-title';
    title.textContent = 'Add series';
    const fields = document.createElement('div');
    fields.className = 'series-fields';
    for (const f of FIELDS) {
      const box = document.createElement('label');
      box.className = 'field';
      const cap = document.createElement('span');
      cap.className = 'caption';
      cap.textContent = f.caption;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'text-input';
      inp.spellcheck = false;
      inp.autocomplete = 'off';
      inp.dataset.field = f.key;
      // Text before and after: well within a label's MAX_LABEL_CHARS (robustness review).
      inp.maxLength = f.narrow ? 5 : 200;
      inp.addEventListener('input', () => this.update());
      this.inputs.set(f.key, inp);
      box.append(cap, inp);
      fields.append(box);
    }
    this.preview.className = 'series-preview';
    this.preview.setAttribute('aria-live', 'polite');
    this.cancelBtn.type = 'button';
    this.cancelBtn.textContent = 'Cancel';
    this.cancelBtn.addEventListener('click', () => this.close());
    this.addBtn.type = 'button';
    this.addBtn.className = 'primary';
    this.addBtn.addEventListener('click', () => this.add());
    const acts = document.createElement('div');
    acts.className = 'dialog-acts';
    acts.append(this.cancelBtn, this.addBtn);
    this.el.append(title, fields, this.preview, acts);
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    document.body.append(this.back, this.el);
    this.update();
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    this.back.hidden = false;
    this.el.hidden = false;
    this.update();
    const first = this.inputs.get('before')!;
    first.focus();
    first.select();
  }

  close(): void {
    if (!this.isOpen) return;
    this.back.hidden = true;
    this.el.hidden = true;
    this.host.closed();
  }

  private fields(): SeriesFields {
    const v = (k: keyof SeriesFields) => this.inputs.get(k)!.value;
    return { before: v('before'), from: v('from'), to: v('to'), after: v('after') };
  }

  private update(): void {
    const r = seriesTexts(this.fields());
    this.addBtn.textContent = addSeriesButton(r);
    this.addBtn.disabled = !r.ok;
    this.preview.textContent = r.ok ? seriesPreview(r.texts) : r.reason;
    this.preview.classList.toggle('reason', !r.ok);
    this.preview.title = r.ok ? this.preview.textContent : '';
  }

  private add(): void {
    const r = seriesTexts(this.fields());
    if (!r.ok) return;
    this.back.hidden = true;
    this.el.hidden = true;
    this.host.add(r.texts);
    this.host.closed();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      // Enter on a button presses that button; in a field it adds.
      e.preventDefault();
      this.add();
    } else if (e.key === 'Tab') {
      // Tab stays inside the dialog.
      const stops = [...this.el.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? stops.length - 1 : i - 1) : (i + 1) % stops.length;
      e.preventDefault();
      const to = stops[next];
      to?.focus();
      // Like the system's Tab: a field's text is selected, so typing replaces it.
      if (to instanceof HTMLInputElement) to.select();
    }
  }
}
