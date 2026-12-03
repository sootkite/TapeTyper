// SPDX-License-Identifier: GPL-3.0-or-later
// When the window cannot start (v0.36.2; left open from the code review of v0.8.1): instead of
// an empty window, a panel over the list says so and shows what went wrong, so it can be
// reported. Nothing is saved from a window that did not start, so the lists stay as they were.

/** What went wrong, for the panel: the message, then the first lines of the stack. */
export function startErrorDetail(err: unknown): string {
  if (err instanceof Error) {
    const stack = (err.stack ?? '').split('\n').slice(1, 6).map((l) => l.trim()).filter(Boolean);
    return [err.message || err.name, ...stack].join('\n');
  }
  const text = String(err);
  return text && text !== '[object Object]' ? text : 'Unknown error';
}

export const START_ERROR_TITLE = 'TapeTyper could not start.';
export const START_ERROR_TEXT = 'Your lists are unchanged. Close TapeTyper and start it again. If this keeps happening, the text below says what went wrong.';

/** Show the panel (once). Uses only the DOM, so it works whatever failed. */
export function showStartError(err: unknown): void {
  console.error(err);
  if (document.getElementById('start-error')) return;
  const box = document.createElement('div');
  box.id = 'start-error';
  box.setAttribute('role', 'alert');
  const title = document.createElement('p');
  title.className = 'start-error-title';
  title.textContent = START_ERROR_TITLE;
  const text = document.createElement('p');
  text.textContent = START_ERROR_TEXT;
  const detail = document.createElement('pre');
  detail.textContent = startErrorDetail(err);
  box.append(title, text, detail);
  document.body.append(box);
  // The bar's buttons would do nothing; they go, so nothing looks usable.
  document.body.classList.add('start-failed');
}
