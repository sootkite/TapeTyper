// SPDX-License-Identifier: GPL-3.0-or-later
// The question before a print of more than 2 m (v0.37.0, plan section 8): "Print 3.40 m of
// tape?", with "Don't ask again in this session", Cancel and Print. A dialog
// like "Add series" over the list. Enter prints (Print has the focus), Escape cancels; a
// click outside does nothing. Modal: a transparent backdrop takes the clicks, Tab stays inside.

export interface PrintAnswer {
  print: boolean;
  /** "Don't ask again in this session" was ticked (only counts with Print). */
  skip: boolean;
}

export class PrintAskDialog {
  private readonly back = document.createElement('div');
  readonly el = document.createElement('div');
  private readonly title = document.createElement('h2');
  private readonly text = document.createElement('p');
  private readonly skipBox = document.createElement('input');
  private readonly printBtn = document.createElement('button');
  private readonly cancelBtn = document.createElement('button');
  private answer: ((a: PrintAnswer) => void) | null = null;

  constructor() {
    this.back.className = 'modal-back';
    this.back.hidden = true;
    this.back.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.className = 'dialog ask-dialog';
    this.el.hidden = true;
    this.el.setAttribute('role', 'alertdialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-labelledby', 'ask-title');
    this.el.setAttribute('aria-describedby', 'ask-text');
    this.title.id = 'ask-title';
    this.text.id = 'ask-text';
    this.text.className = 'ask-text';
    const skip = document.createElement('label');
    skip.className = 'ask-skip';
    this.skipBox.type = 'checkbox';
    skip.append(this.skipBox, document.createTextNode("Don't ask again in this session"));
    this.cancelBtn.type = 'button';
    this.cancelBtn.textContent = 'Cancel';
    this.cancelBtn.addEventListener('click', () => this.done(false));
    this.printBtn.type = 'button';
    this.printBtn.className = 'primary';
    this.printBtn.textContent = 'Print';
    this.printBtn.addEventListener('click', () => this.done(true));
    const acts = document.createElement('div');
    acts.className = 'dialog-acts';
    acts.append(this.cancelBtn, this.printBtn);
    this.el.append(this.title, this.text, skip, acts);
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    document.body.append(this.back, this.el);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Show the question; resolves when it is answered. */
  ask(title: string, text: string): Promise<PrintAnswer> {
    this.answer?.({ print: false, skip: false });
    this.title.textContent = title;
    this.text.textContent = text;
    this.skipBox.checked = false;
    this.back.hidden = false;
    this.el.hidden = false;
    this.printBtn.focus();
    return new Promise((resolve) => { this.answer = resolve; });
  }

  private done(print: boolean): void {
    if (!this.isOpen) return;
    this.back.hidden = true;
    this.el.hidden = true;
    const answer = this.answer;
    this.answer = null;
    answer?.({ print, skip: print && this.skipBox.checked });
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.done(false);
    } else if (e.key === 'Enter') {
      // Enter on Cancel cancels; anywhere else it prints, as the default button.
      e.preventDefault();
      e.stopPropagation();
      this.done(document.activeElement !== this.cancelBtn);
    } else if (e.key === 'Tab') {
      const stops = [this.skipBox, this.cancelBtn, this.printBtn];
      const i = stops.indexOf(document.activeElement as HTMLInputElement & HTMLButtonElement);
      const next = e.shiftKey ? (i <= 0 ? stops.length - 1 : i - 1) : (i + 1) % stops.length;
      e.preventDefault();
      stops[next].focus();
    }
  }
}
