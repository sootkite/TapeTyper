// SPDX-License-Identifier: GPL-3.0-or-later
// `npm run check:app`: a scripted run of the real app (dev build) with the fake printer, for
// the glue the unit tests cannot reach (code review v0.8.1, "Tests and tooling").
//
// Starts `electron-vite dev` with its own app folder and fake-printer config in a temporary
// folder (the project's tapetyper.json is never touched), drives the window over the Chrome
// DevTools Protocol (Node's built-in WebSocket and fetch; no dependency), checks what the
// bottom bar and the list show, and closes the app again. Exit code 1 if a check fails.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import pngjs from 'pngjs';
const { PNG } = pngjs;
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 9339;
const work = mkdtempSync(join(tmpdir(), 'tapetyper-check-'));
const appDir = join(work, 'app');
const fakeConfig = join(work, 'fake-ptouch.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A saved list whose font is not installed: its notice must survive the printer check. It is
// a list for 18 mm tape, the tape the (fake) printer reports (v0.32.0: a list keeps its tape).
// v0.32.0: the list is the Scratchpad, `Lists\Scratchpad.tapetyper`; tapetyper.json holds app state.
mkdirSync(join(appDir, 'Lists'), { recursive: true });
writeFileSync(join(appDir, 'Lists', 'Scratchpad.tapetyper'), JSON.stringify({
  settings: { tapeMm: 18, font: { family: 'NoSuchFont', weight: 600 }, size: { mode: 'auto' } },
  labels: [{ id: 'a', content: { kind: 'text', text: 'First' } }],
  printed: {},
}));
const jobs = join(work, 'Jobs');
mkdirSync(jobs, { recursive: true });
const housePath = join(jobs, 'House.tapetyper');
const emptyPath = join(jobs, 'Empty.tapetyper');
const gonePath = join(jobs, 'Gone.tapetyper');
const list9 = (labels) => JSON.stringify({ settings: { tapeMm: 9, font: { family: 'DIN Dortmund', weight: 400 }, size: { mode: 'manual', pt: 24 } }, labels, printed: {} });
writeFileSync(housePath, list9([{ id: 'h1', content: { kind: 'text', text: 'Cellar' } }, { id: 'h2', content: { kind: 'text', text: 'Roof' } }]));
writeFileSync(emptyPath, list9([]));
writeFileSync(join(appDir, 'tapetyper.json'), JSON.stringify({ recent: [housePath, gonePath], tapeDots: {} }));
// The open and save dialogs cannot be driven: in dev the path they return is read from here.
const dialogFile = join(work, 'dialog.txt');
writeFileSync(dialogFile, '');
writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 1500, tapeMm: 18 }));
// A CSV with an empty first cell between two labels, for the import message.
const csv = join(work, 'New Microsoft Excel Worksheet with a rather long name.csv');
writeFileSync(csv, ['Room;No', 'Cellar;1', ';2', 'Roof;3', ''].join('\r\n'));

const child = spawn(`npx electron-vite dev --remoteDebuggingPort ${PORT}`, {
  cwd: root,
  shell: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    TAPETYPER_APP_DIR: appDir,
    PTOUCH_EXE: join(root, 'test', 'fake-ptouch.js'),
    FAKE_PTOUCH_FILE: fakeConfig,
    TAPETYPER_TEST_DIALOG: dialogFile,
  },
});

function stopApp() {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

// -- CDP -----------------------------------------------------------------------------------------
async function connect() {
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      page = list.find((t) => t.type === 'page' && !t.url.startsWith('devtools'));
    } catch { /* not up yet */ }
    if (!page) await wait(500);
  }
  if (!page) throw new Error('the app did not start (no DevTools page on port ' + PORT + ')');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return r.result?.result?.value;
  };
  const type = async (text) => {
    for (const ch of text) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch, key: ch });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    }
  };
  const press = async (key, code, keyCode, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
  };
  const drop = async (files) => {
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, x: 300, y: 200, data });
  };
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  return { evaluate, send, type, press, mouse, drop, close: () => ws.close() };
}

// -- checks --------------------------------------------------------------------------------------
const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`);
}

/**
 * v0.37.0: Tape and Length open the app's own menu under them. Click the dropdown (by its
 * aria-label), then the entry with this text, over the connection made below.
 */
let panelConn;
async function pickFromPanel(label, text) {
  await panelConn.evaluate(`document.querySelector('#settings button.setting[aria-label="${label}"]').click(), true`);
  await wait(100);
  const ok = await panelConn.evaluate(`(() => { const e = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent === ${JSON.stringify(text)}); if (!e) return false; e.click(); return true; })()`);
  if (!ok) throw new Error(`no entry "${text}" in the ${label} menu`);
}

const STATE = `JSON.stringify({
  // The message panel's text, or (no message) the bar's printing timer.
  status: (document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent) || document.getElementById('message').textContent,
  printer: document.getElementById('status').textContent,
  // An error (v0.19.0): the light red panel with a red border, no cross in front of the text.
  red: !document.getElementById('toast').hidden && document.getElementById('toast').classList.contains('error') && !document.querySelector('#toast .toast-text .cross')
    && getComputedStyle(document.getElementById('toast')).backgroundColor === 'rgb(252, 235, 235)',
  print: document.getElementById('print').textContent,
  summary: document.getElementById('summary').textContent,
  panel: document.getElementById('settings').innerText.replace(/\\s+/g, ' '),
  height: __app.cache.current.heightDots,
  printOff: document.getElementById('print').disabled,
  texts: __app.doc().labels.map((l) => l.content.text),
  checks: __app.doc().labels.map((l) => !!document.querySelector('.row-chk[data-id="' + l.id + '"]')?.classList.contains('on')),
})`;

let failed = false;
try {
  const c = await connect();
  panelConn = c;
  // The page exists before the app has started (fonts, saved file): wait for it.
  for (let t = 0; t < 30000 && !(await c.evaluate(`typeof window.__app !== 'undefined'`)); t += 200) await wait(200);
  const state = async () => JSON.parse(await c.evaluate(STATE));
  const until = async (pred, ms = 8000) => {
    for (let t = 0; t < ms; t += 100) { const s = await state(); if (pred(s)) return s; await wait(100); }
    return state();
  };
  {
    const warm = () => c.evaluate(`document.documentElement.dataset.fontsWarm ?? ''`);
    for (let t = 0; t < 10000 && !['running', 'done'].includes(await warm()); t += 20) await wait(20);
    const lag = [];
    let w = await warm();
    for (let k = 0; k < 400 && w === 'running'; k++) {
      const t0 = performance.now();
      w = await warm();
      lag.push(performance.now() - t0);
      await wait(10);
    }
    for (let t = 0; t < 20000 && w !== 'done'; t += 100) { await wait(100); w = await warm(); }
    lag.sort((a, b) => a - b);
    const max = lag.length ? lag[lag.length - 1] : 0;
    // Timing on a shared machine: the result reports the numbers; it fails only far past 60 ms.
    check('v0.21.1 font warm-up: runs after start in idle time and finishes; the page stays responsive meanwhile (aim under 60 ms, fails over 200)',
      w === 'done' && max < 200, JSON.stringify({ state: w, samples: lag.length, median: lag[Math.floor(lag.length / 2)]?.toFixed(1), max: max.toFixed(1) }));
  }
  await until((s) => s.status.includes('not installed'), 15000);

  // Bug 2: the start-up notice survives the printer check at start and a click on the status.
  let s = await until((s) => !s.printOff, 8000);
  check('start-up notice shown after the printer check', s.status.includes('"NoSuchFont Semibold" is not installed'), s.status);
  const startLinks = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('#toast .toast-link')].map((b) => b.textContent))`));
  check('v0.32 cold start with labels on the Scratchpad: the start message also shows "Recent lists: House · Gone" as links, after the font notice',
    /is not installed.*Recent lists: House · Gone$/.test(s.status) && JSON.stringify(startLinks) === '["House","Gone"]', JSON.stringify({ status: s.status, startLinks }));
  check('v0.32 the panel starts with the list\'s name "Scratchpad" instead of "All labels"',
    (await c.evaluate(`document.querySelector('#settings .list-btn').textContent + '|' + document.querySelector('#settings .panel-head').textContent.includes('All labels')`)) === 'Scratchpad|false');
  // v0.17.0: the default font is the bundled DIN Dortmund Regular.
  const fontNow = await c.evaluate(`document.querySelector('#settings select[aria-label="Font"]').value + ' / ' + JSON.stringify(__app.doc().settings.font)`);
  check('default font: DIN Dortmund Regular (missing font falls back to it, notice names it)',
    s.status.includes('using DIN Dortmund.') && fontNow.startsWith('400|DIN Dortmund'), `${s.status} | ${fontNow}`);
  await c.evaluate(`document.getElementById('printer').click(), true`);
  await wait(800);
  s = await state();
  check('start-up notice still shown after clicking the status', s.status.includes('is not installed'), s.status);

  // The same tape in the list and the printer (a different one: the House checks, v0.32).
  check('panel shows "18 mm tape · from printer"', s.panel.includes('18 mm tape · from printer'), s.panel.slice(0, 60));

  // Print one label with the fake printer: while printing the status, the summary and the
  // timer show together and Print is disabled; then the result line, checkmark,
  // default action.
  await c.evaluate(`document.getElementById('print').click(), true`);
  await wait(700);
  s = await state();
  check('while printing: timer in the message place', s.status.startsWith('Printing…'), s.status);
  check('while printing: printer status and summary stay', s.printer === 'PT-D410 · 18 mm' && s.summary.includes('1 label'), `${s.printer} | ${s.summary}`);
  check('while printing: Print disabled, no Cancel', s.printOff && !(await c.evaluate(`!!document.getElementById('cancel')`)), String(s.printOff));
  s = await until((s) => s.status.startsWith('Printed'));
  check('print result in TapeTyper\'s words: "Printed 1 label (0.03 m of tape)"', /^Printed 1 label \(\d\.\d\d m of tape\)$/.test(s.status), s.status);
  check('printed label gets its checkmark', s.checks[0] === true, JSON.stringify(s.checks));
  check('Print then reads "All printed", disabled (v0.37.0; was "Print all again")', s.print === 'All printed', s.print);

  // A new label: the result goes at the change; the label is printed alone.
  await c.press('End', 'End', 35);
  await c.press('Enter', 'Enter', 13);
  await c.type('Second');
  s = await state();
  check('a change clears the print result', !s.status.startsWith('Printed'), s.status);
  check('Print offers only the new label', s.print === 'Print 1 new', s.print);

  // Bug 13: the delete button acts on release over the same button.
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, buttons: 0 }); // no row hovered
  const del = JSON.parse(await c.evaluate(`(() => { const b = document.querySelector('.row-del.show[data-id="' + __app.doc().sel.labelId + '"]'); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
  await c.mouse('mousePressed', del.x, del.y);
  await c.mouse('mouseMoved', del.x + 200, del.y + 5);
  await c.mouse('mouseReleased', del.x + 200, del.y + 5);
  await wait(300);
  s = await state();
  check('× pressed and released elsewhere deletes nothing', s.texts.length === 2, JSON.stringify(s.texts));
  await c.mouse('mousePressed', del.x, del.y);
  await c.mouse('mouseReleased', del.x, del.y);
  await wait(300);
  s = await state();
  check('× clicked deletes its label', JSON.stringify(s.texts) === '["First"]', JSON.stringify(s.texts));
  await c.press('z', 'KeyZ', 90, 2);
  await wait(300);
  s = await state();
  check('Ctrl+Z brings it back', JSON.stringify(s.texts) === '["First","Second"]', JSON.stringify(s.texts));

  // Import: a dropped CSV; the message counts the skipped empty cell (v0.9.0).
  await c.drop([csv]);
  s = await until((s) => s.status.startsWith('Imported'));
  check('import message counts the skipped empty cell', s.status === 'Imported 3 labels from New Microsoft Excel Worksheet with a rather long name.csv, 1 empty cell skipped', s.status);
  const panel = JSON.parse(await c.evaluate(`(() => { const t = document.getElementById('toast'); const e = t.querySelector('.toast-text');
    return JSON.stringify({ cut: e.scrollWidth > e.clientWidth + 1, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)),
      barRed: document.getElementById('bar').classList.contains('error'), close: !t.querySelector('.toast-close').hidden }); })()`));
  check('message panel shows the whole text (wraps, nothing cut)', !panel.cut && panel.lines >= 1, JSON.stringify(panel));
  check('message panel has a ✕ for a result; the bar never turns red', panel.close && !panel.barRed, JSON.stringify(panel));
  check('imported labels appended', JSON.stringify(s.texts.slice(-3)) === '["Room","Cellar","Roof"]', JSON.stringify(s.texts));
  // Hand test v0.14.0: deleting a label in the middle with the trash can moved the numbers up
  // but left the label pictures below where they were. Every canvas must sit at its row.
  const misplaced = `JSON.stringify([...document.querySelectorAll('.row-handle')].filter((h) => { const cv = [...document.querySelectorAll('#list canvas.label')]
    .find((x) => x.style.visibility === 'visible' && Math.abs(x.getBoundingClientRect().top - h.getBoundingClientRect().top) < 1); return !cv; }).map((h) => h.querySelector('.row-num').textContent))`;
  const midId = await c.evaluate(`__app.doc().labels[__app.doc().labels.length - 3].id`);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, buttons: 0 });
  await c.evaluate(`__app.select({ labelId: '${midId}', start: 0, end: 0 }), true`);
  await wait(200);
  const mid = JSON.parse(await c.evaluate(`(() => { const r = document.querySelector('.row-del[data-id="${midId}"]').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
  await c.mouse('mousePressed', mid.x, mid.y);
  await c.mouse('mouseReleased', mid.x, mid.y);
  await wait(400);
  s = await state();
  const afterDel = await c.evaluate(misplaced);
  // v0.19.0: the right-click menu has "Delete label" last after a separator; while it is open
  // only its label shows the trash can.
  {
    const rows = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().labels.map((l) => l.id))`));
    await c.evaluate(`(() => { __app.select({ labelId: '${rows[0]}', start: 0, end: 0 }); return true; })()`);
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, buttons: 0 });
    await wait(150);
    const target = rows[rows.length - 2];
    await c.evaluate(`__app.contextMenu(200, 120, '${target}'), true`);
    await wait(200);
    const rc = JSON.parse(await c.evaluate(`JSON.stringify({ items: [...document.querySelectorAll('.menu > *')].map((e) => e.classList.contains('menu-sep') ? '---' : e.classList.contains('menu-row') ? e.querySelector('.menu-row-label').textContent : e.textContent.replace(/Ctrl\\+[OD]$/, '')),
      trash: [...document.querySelectorAll('.row-del.show')].map((b) => b.dataset.id),
      outline: (() => { const t = document.querySelector('canvas.label.target'); if (!t) return null; const st = getComputedStyle(t); return [st.outlineStyle, st.outlineWidth, st.outlineColor].join(' '); })(),
      bars: [...document.querySelectorAll('.row-handle')].flatMap((h) => { const st = getComputedStyle(h, '::before'); if (st.content === 'none') return [];
        const hr = h.getBoundingClientRect(); return [{ id: h.dataset.id, width: st.width, color: st.backgroundColor, left: st.left, top: st.top, bottom: st.bottom, tall: Math.round(hr.height - parseFloat(st.height)) }]; }) })`));
    await c.press('Escape', 'Escape', 27);
    await wait(150);
    const trashAfter = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.row-del.show')].map((b) => b.dataset.id))`));
    check('right-click menu: "Print this label only" first (v0.28.1), "Duplicate label" after "Mark as printed" (v0.30.0), "Add series…" after "Import list…", "Delete label" last after a separator',
      JSON.stringify(rc.items) === '["Print this label only","Mark as printed","Duplicate label","Clear formatting","Align","Size","Import list…","Add series…","---","Delete label"]', JSON.stringify(rc.items));
    check('while it is open only its label shows the trash can; the caret\'s row again after Escape',
      JSON.stringify(rc.trash) === JSON.stringify([target]) && JSON.stringify(trashAfter) === JSON.stringify([rows[0]]), JSON.stringify({ open: rc.trash, after: trashAfter, target }));
    // 3 px, which Chromium rounds to whole screen pixels (2.67 px at 150 %).
    const ow = parseFloat(rc.outline?.split(' ')[1] ?? '0');
    check('the label the menu acts on is outlined in the accent yellow, 3 px (v0.37.0)',
      rc.outline?.startsWith('solid ') && rc.outline.endsWith(' rgb(245, 197, 24)') && ow > 2.5 && ow <= 3, JSON.stringify(rc.outline));
    const bar = rc.bars[0];
    check('only the row with the caret has the yellow bar at its left edge, 3 px, 2 px clear at top and bottom; not the right-clicked one (v0.37.0)',
      rc.bars.length === 1 && bar.id === rows[0] && bar.width === '3px' && bar.color === 'rgb(245, 197, 24)' && bar.left === '0px' && bar.top === '2px' && bar.bottom === '2px' && bar.tall === 4,
      JSON.stringify(rc.bars));
    const keep = JSON.parse(await c.evaluate(`(() => { const x = () => ['clear', 'zoom', 'export'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().left));
      const before = x(); const label = document.getElementById('print').textContent; __app.bar.setPrint('Print 120 new', true, true); const again = x();
      __app.bar.setPrint(label, true, true); return JSON.stringify({ before, again, label }); })()`));
    check('Clear, zoom and Export PNG keep their place when Print reads "Print 120 new"', JSON.stringify(keep.before) === JSON.stringify(keep.again), JSON.stringify(keep));
  }
  check('trash can on a middle label: deleted, and the labels below move up with their numbers', JSON.stringify(s.texts.slice(-2)) === '["Cellar","Roof"]' && afterDel === '[]', `${JSON.stringify(s.texts)} misplaced rows ${afterDel}`);
  await c.press('z', 'KeyZ', 90, 2);
  await wait(400);
  s = await state();
  const back = await c.evaluate(misplaced);
  check('undo brings it back in place', JSON.stringify(s.texts.slice(-3)) === '["Room","Cellar","Roof"]' && back === '[]', `${JSON.stringify(s.texts)} misplaced rows ${back}`);
  await c.press('z', 'KeyZ', 90, 2);
  await wait(300);
  s = await state();
  check('import undone in one step', JSON.stringify(s.texts) === '["First","Second"]', JSON.stringify(s.texts));

  // Bug 1: a pasted 300-character line is cut at 1 m, Print is disabled with a notice, and
  // the labels after it still render normally.
  await c.press('End', 'End', 35);
  await c.press('Enter', 'Enter', 13);
  const long = 'A very long paragraph without a line break, '.repeat(8).slice(0, 300);
  await c.evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(long)});
    document.getElementById('hidden-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
  await c.press('Enter', 'Enter', 13);
  await c.type('Short');
  await wait(500);
  s = await state();
  const ink = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().labels.map((l) => { const r = __app.cache.get(l.content.text);
    let n = 0; for (const v of r.bitmap.px) n += v; return { w: r.bitmap.width, ink: n / r.bitmap.px.length, tooLong: r.tooLong }; }))`));
  check('long label kept whole (longer than 1 m = 7087 dots) and flagged', ink[2].w > 7087 && ink[2].tooLong, JSON.stringify(ink[2]));
  const caret = JSON.parse(await c.evaluate(`(() => { const l = __app.doc().labels[2]; const r = __app.cache.get(l.content.text);
    return JSON.stringify({ w: r.bitmap.width, last: r.caretX[r.caretX.length - 1] }); })()`));
  check('nothing hidden: the caret at the end of the long label is on its bitmap', caret.last <= caret.w, JSON.stringify(caret));
  check('long label is not solid ink', ink[2].ink < 0.5, String(ink[2].ink));
  check('the label typed after it renders normally', ink[3].ink > 0.02 && ink[3].ink < 0.5, String(ink[3].ink));
  check('notice names the long label and its length, in the light red error panel without a cross in front', /Label 3 is 1\.\d\d m long; at most 1 m can be printed/.test(s.status) && s.red, s.status);
  check('Print disabled while a label is too long', s.printOff, String(s.printOff));

  // v0.10.0 list display: one row height, a length after every label, Dots, fixed left column.
  const disp = JSON.parse(await c.evaluate(`JSON.stringify({ dpr: devicePixelRatio,
    rowCss: (() => { const cv = document.querySelector('canvas.label'); const cs = getComputedStyle(cv); return cv.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom); })(),
    tapeDev: Math.round(document.querySelector('canvas.label').getBoundingClientRect().height * devicePixelRatio),
    lens: [...document.querySelectorAll('.gutter .row-len')].filter((e) => e.textContent !== '').length,
    labels: __app.doc().labels.length })`));
  // v0.17.0: the standard height is 12 mm on screen (45.35 CSS px), to the nearest 32 device px, at least 64.
  const autoCss = (Math.max(2, Math.round((((12 / 25.4) * 96) * disp.dpr) / 32)) * 32) / disp.dpr;
  // v0.33.0: every tape as tall as 12 mm tape, whose printed part is the standard R.
  const tapeWant = Math.round((autoCss * disp.dpr * (12 * 180 / 25.4)) / 76);
  check('v0.33 one tape height: at the standard size the whole tape (here 18 mm) is as tall as 12 mm tape (R × 85.04 / 76)', Math.abs(disp.tapeDev - tapeWant) <= 1, JSON.stringify({ ...disp, autoCss, tapeWant }));
  check('a length under every row number', disp.lens === disp.labels, JSON.stringify(disp));
  // The canvas's averaged drawing (18 mm tape: scale below 1) against the plan's rule in plain
  // code (display.ts inkCoverage), loaded from the dev server.
  const avg = JSON.parse(await c.evaluate(`(async () => {
    const { inkCoverage } = await import('/render/display.ts');
    const l = __app.doc().labels.find((x) => x.content.text === 'Second'); // not printed: black ink
    const b = __app.cache.get(l.content.text).bitmap;
    const cv = document.querySelector('canvas.label[data-id="' + l.id + '"]');
    const got = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const ref = inkCoverage(b.px, b.width, b.height, cv.width, cv.height);
    let sum = 0;
    for (let i = 0; i < ref.length; i++) sum += Math.abs((255 - got[i * 4]) / 255 - ref[i]);
    return JSON.stringify({ scale: __app.view.scale, mean: sum / ref.length });
  })()`));
  check('averaged display matches the averaging rule', avg.scale < 1 && avg.mean < 0.02, JSON.stringify(avg));
  await c.evaluate(`document.getElementById('dots').click(), true`);
  await wait(400);
  const dotsCss = await c.evaluate(`document.querySelector('canvas.label').getBoundingClientRect().height`);
  check('Dots view: every dot 4 × 4 device px (18 mm: 480 px)', Math.abs(dotsCss - 480 / disp.dpr) < 0.6, String(dotsCss));
  await c.evaluate(`document.getElementById('dots').click(), true`);
  await wait(300);
  const col = JSON.parse(await c.evaluate(`(() => { const v = __app.view.el; v.scrollLeft = 3000;
    const vr = v.getBoundingClientRect();
    const len = document.querySelector('.row-handle[data-id="' + __app.doc().labels[2].id + '"] .row-len');
    const lr = len.getBoundingClientRect();
    return JSON.stringify({ scrolled: Math.round(v.scrollLeft), gutter: Math.round(document.querySelector('.gutter').getBoundingClientRect().left - vr.left),
      len: len.textContent, over: len.classList.contains('over'), inView: lr.left >= vr.left && lr.right <= vr.right && lr.width > 0 }); })()`));
  await wait(200);
  check('left column stays while labels scroll sideways', col.scrolled > 0 && col.gutter === 0, JSON.stringify(col));
  check('the long label\'s length stays readable when scrolled sideways, red, in metres', col.inView && col.over && /^1\.\d\d m$/.test(col.len), JSON.stringify(col));
  await c.evaluate(`__app.view.el.scrollLeft = 0, true`);

  // Bug 10: spaces at the ends count towards the length; only spaces = empty.
  await c.press('Enter', 'Enter', 13);
  await c.type('   x   ');
  await wait(300);
  const sp = JSON.parse(await c.evaluate(`(() => { const r = __app.rendered(__app.doc().sel.labelId);
    return JSON.stringify({ w: r.bitmap.width, min: Math.min(...r.caretX), max: Math.max(...r.caretX) }); })()`));
  check('caret stays on a label with spaces at both ends', sp.min >= 0 && sp.max <= sp.w, JSON.stringify(sp));

  // List style (v0.12.0): B makes every label heavier, one undo step brings it back, and a
  // list style change keeps the printed marks.
  const inkOf = `(() => { const r = __app.cache.get('First'); let n = 0; for (const v of r.bitmap.px) n += v; return n; })()`;
  const inkPlain = await c.evaluate(inkOf);
  const panelBold = `document.querySelector('#settings .seg-btn[data-style="bold"]')`;
  await c.evaluate(`${panelBold}.click(), true`);
  await wait(500);
  const boldState = JSON.parse(await c.evaluate(`JSON.stringify({ bold: __app.doc().settings.style.bold, on: ${panelBold}.classList.contains('on') })`));
  const inkBold = await c.evaluate(inkOf);
  s = await state();
  check('B: list style bold, button on, more ink', boldState.bold && boldState.on && inkBold > inkPlain * 1.15, JSON.stringify({ ...boldState, inkPlain, inkBold }));
  check('a list style change keeps the printed marks', s.checks[0] === true, JSON.stringify(s.checks));
  await c.evaluate(`__app.undo(), true`);
  await wait(400);
  const afterUndo = JSON.parse(await c.evaluate(`JSON.stringify({ bold: __app.doc().settings.style.bold, ink: ${inkOf} })`));
  check('undo removes bold in one step', !afterUndo.bold && afterUndo.ink === inkPlain, JSON.stringify({ ...afterUndo, inkPlain }));

  // Style ranges (v0.13.0): Ctrl+B on a selection styles only it, the selection pop-up shows
  // it (v0.14.0), the list draws exactly that bitmap, and Clear formatting removes it.
  const zw = await c.evaluate(`__app.doc().labels.find((l) => l.content.text === 'Second').id`);
  const popup = `(() => { const p = document.querySelector('.sel-popup'); const r = p.getBoundingClientRect();
    const v = __app.view.el.getBoundingClientRect();
    return JSON.stringify({ shown: !p.hidden, bold: p.querySelector('[data-style="bold"]').classList.contains('on'),
      inside: r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom }); })()`;
  const pop = async () => JSON.parse(await c.evaluate(popup));
  await c.evaluate(`__app.select({ labelId: '${zw}', start: 0, end: 0 }), __app.editor.focus(), true`);
  await wait(200);
  check('no selection: no pop-up', !(await pop()).shown, JSON.stringify(await pop()));
  await c.press('ArrowRight', 'ArrowRight', 39, 8);
  await c.press('ArrowRight', 'ArrowRight', 39, 8);
  await c.press('ArrowRight', 'ArrowRight', 39, 8);
  await wait(200);
  let pp = await pop();
  const kSel = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().sel)`));
  check('keyboard selection: the pop-up shows at once, inside the list', pp.shown && pp.inside && kSel.start === 0 && kSel.end === 3, JSON.stringify({ pp, kSel }));
  await c.press('b', 'KeyB', 66, 2);
  await wait(500);
  const rng = JSON.parse(await c.evaluate(`(async () => {
    const { renderLabel } = await import('/render/rasterize.ts');
    const l = __app.doc().labels.find((x) => x.id === '${zw}');
    const ink = (b) => { let n = 0; for (const v of b.px) n += v; return n; };
    return JSON.stringify({ spans: l.content.spans, bar: document.querySelector('.sel-popup [data-style="bold"]').classList.contains('on') && !document.querySelector('.sel-popup').hidden,
      shown: ink(__app.view.rows.get(l.id).bitmap), fresh: ink(renderLabel(l.content.text, __app.params(), l.content.spans).bitmap),
      plain: ink(renderLabel(l.content.text, __app.params()).bitmap) });
  })()`));
  check('Ctrl+B on a selection: a bold range there, B on in the pop-up', JSON.stringify(rng.spans) === '[{"start":0,"end":3,"style":{"bold":true}}]' && rng.bar, JSON.stringify(rng));
  check('the list shows the styled bitmap (bold range drawn heavier)', rng.shown === rng.fresh && rng.shown > rng.plain, JSON.stringify(rng));
  await c.press('Escape', 'Escape', 27);
  await wait(150);
  pp = await pop();
  const selAfterEsc = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().sel)`));
  check('Escape hides the pop-up and keeps the selection', !pp.shown && selAfterEsc.end - selAfterEsc.start === 3, JSON.stringify({ pp, selAfterEsc }));
  // v0.22.0: "Clear all formatting (N)" is back in the panel, right under the Style row.
  const clearItem = `document.querySelector('#settings .clear-all')`;
  const clearAll = async () => {
    await c.evaluate(`document.getElementById('clear').click(), true`);
    await wait(150);
    const r = await c.evaluate(`JSON.stringify({ text: ${clearItem}.textContent, off: ${clearItem}.disabled, underStyle: !!document.querySelector('#settings .field:has([data-style="bold"]) + .clear-all'),
      menu: [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent.replace(/ \\(\\d+\\)$/, '')) })`);
    await c.evaluate(`document.getElementById('clear').click(), true`);
    await wait(100);
    return r;
  };
  const ca1 = JSON.parse(await clearAll());
  check('v0.22 "Clear all formatting (1)" in the panel right under the Style row counts the styled label; the Clear menu has two entries',
    ca1.text === 'Clear all formatting (1)' && !ca1.off && ca1.underStyle && JSON.stringify(ca1.menu) === '["Remove printed labels","Clear list"]', JSON.stringify(ca1));
  await c.press('End', 'End', 35);
  await wait(150);
  check('the selection collapses: the pop-up goes', !(await pop()).shown, JSON.stringify(await pop()));
  // A mouse selection: no pop-up while the button is held, the pop-up on release.
  const lr = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('canvas.label[data-id="${zw}"]').getBoundingClientRect())`));
  const my = lr.top + lr.height / 2;
  await c.mouse('mousePressed', lr.left + 4, my);
  await c.mouse('mouseMoved', lr.left + lr.width * 0.6, my);
  await wait(150);
  const during = await pop();
  await c.mouse('mouseReleased', lr.left + lr.width * 0.6, my);
  await wait(200);
  const after = await pop();
  check('mouse selection: no pop-up while selecting, shown on release', !during.shown && after.shown && after.inside, JSON.stringify({ during, after }));
  // A click on a pop-up button styles the selection and keeps it (and the caret's label).
  const selBefore = await c.evaluate(`JSON.stringify(__app.doc().sel)`);
  const ib = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('.sel-popup [data-style="italic"]').getBoundingClientRect())`));
  await c.mouse('mousePressed', ib.left + ib.width / 2, ib.top + ib.height / 2);
  await c.mouse('mouseReleased', ib.left + ib.width / 2, ib.top + ib.height / 2);
  await wait(300);
  const it = JSON.parse(await c.evaluate(`JSON.stringify({ sel: JSON.stringify(__app.doc().sel), italic: (__app.doc().labels.find((l) => l.id === '${zw}').content.spans ?? []).some((x) => x.style.italic), focus: document.activeElement.id })`));
  check('a pop-up button styles the selection and keeps it and the focus', it.italic && it.sel === selBefore && it.focus === 'hidden-input', JSON.stringify({ ...it, selBefore }));
  await c.evaluate(`__app.undo(), true`);
  await wait(300);
  await c.evaluate(`(() => { __app.contextMenu(10, 10, '${zw}'); [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Clear formatting').click(); return true; })()`);
  await wait(400);
  check('Clear formatting removes the range', (await c.evaluate(`JSON.stringify(__app.doc().labels.find((l) => l.id === '${zw}').content.spans ?? [])`)) === '[]', '');
  const ca0 = JSON.parse(await clearAll());
  check('"Clear all formatting (0)" is disabled', ca0.text === 'Clear all formatting (0)' && ca0.off, JSON.stringify(ca0));
  // "Clear all formatting" in the panel: every label at once, one undo step.
  await c.evaluate(`(() => { const ids = __app.doc().labels.slice(0, 2).map((l) => l.id);
    for (const id of ids) { __app.select({ labelId: id, start: 0, end: 2 }); __app.styleRange('underline'); } return true; })()`);
  await wait(300);
  const n2 = JSON.parse(await clearAll()).text;
  await c.evaluate(`${clearItem}.click(), true`);
  await wait(300);
  const styled = () => c.evaluate(`__app.doc().labels.filter((l) => (l.content.spans ?? []).length > 0).length`);
  const afterClear = await styled();
  await c.evaluate(`__app.undo(), true`);
  await wait(300);
  check('"Clear all formatting (2)" clears both labels; one undo brings both back', n2.includes('(2)') && afterClear === 0 && (await styled()) === 2, `${n2} ${afterClear}`);
  await c.evaluate(`__app.redo(), true`);
  await wait(300);
  check('redo clears them again', (await styled()) === 0, String(await styled()) + ' ' + (await c.evaluate(`JSON.stringify(__app.doc().labels.find((l) => l.id === '${zw}').content)`)));

  // No jumping (v0.10.1): a list longer than the window, the caret on the last label, the list
  // scrolled back to the top. A setting, the printer check or the Dots view must not pull the
  // list back down to the caret; typing must.
  const many = Array.from({ length: 15 }, (_, i) => `Label ${i + 1}`).join(String.fromCharCode(10));
  await c.evaluate(`__app.paste(${JSON.stringify(many)}), true`);
  await wait(500);
  await c.evaluate(`__app.view.el.scrollTop = 0, true`);
  await wait(200);
  const top = () => c.evaluate(`Math.round(__app.view.el.scrollTop)`);
  await c.evaluate(`(() => { const s = document.querySelector('#settings select[aria-label="Font"]'); s.value = '700|Segoe UI'; s.dispatchEvent(new Event('change')); return true; })()`);
  await wait(800);
  check('a setting change does not scroll back to the caret', (await top()) === 0, String(await top()));
  await c.evaluate(`document.getElementById('printer').click(), true`);
  await wait(800);
  check('the printer check does not scroll back to the caret', (await top()) === 0, String(await top()));
  await c.evaluate(`document.getElementById('dots').click(), true`);
  await wait(400);
  const dotsTop = await top();
  await c.evaluate(`document.getElementById('dots').click(), true`);
  await wait(400);
  check('Dots on and off keep the top rows in view', dotsTop === 0 && (await top()) === 0, `${dotsTop} / ${await top()}`);
  await c.type('!');
  await wait(400);
  check('typing brings the caret back into view', (await top()) > 0, String(await top()));

  // Copies (v0.15.0): the "×1" of the caret's label opens a menu 1-10; ×3 makes the Print
  // counts pieces, "Print current label" prints only that label, three times in one strip, and
  // Export PNG repeats it too. The label over 1 m goes first, so Print is possible.
  await c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.content.text.startsWith('A very long')); __app.deleteLabel(l.id); return true; })()`);
  await c.evaluate(`__app.select({ labelId: '${zw}', start: 0, end: 0 }), __app.editor.focus(), __app.view.el.scrollTop = 0, true`);
  await wait(400);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, buttons: 0 }); // no row hovered
  const cpEl = `document.querySelector('.row-cp[data-id="${zw}"]')`;
  const cpBox = JSON.parse(await c.evaluate(`JSON.stringify({ text: ${cpEl}.textContent, shown: ${cpEl}.getBoundingClientRect().width > 0, r: ${cpEl}.getBoundingClientRect() })`));
  check('the caret\'s label shows "×1" in the left column', cpBox.text === '×1' && cpBox.shown, JSON.stringify(cpBox));
  const otherCp = await c.evaluate(`(() => { const id = __app.doc().labels.find((l) => l.content.text === 'First').id;
    return document.querySelector('.row-cp[data-id="' + id + '"]').getBoundingClientRect().width; })()`);
  check('"×1" is hidden on other labels (no hover)', otherCp === 0, String(otherCp));
  await c.mouse('mousePressed', cpBox.r.left + cpBox.r.width / 2, cpBox.r.top + cpBox.r.height / 2);
  await c.mouse('mouseReleased', cpBox.r.left + cpBox.r.width / 2, cpBox.r.top + cpBox.r.height / 2);
  await wait(200);
  const cpMenu = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.copies-menu .menu-item')].map((b) => b.textContent + (b.classList.contains('checked') ? '*' : '')))`));
  check('a click on "×1" opens the copies menu 1 to 10, 1 checked', JSON.stringify(cpMenu) === '["1*","2","3","4","5","6","7","8","9","10"]', JSON.stringify(cpMenu));
  const widthOf = `__app.rendered('${zw}').bitmap.width`;
  const stripBefore = await c.evaluate(`__app.stripBitmap().width`);
  await c.evaluate(`[...document.querySelectorAll('.copies-menu .menu-item')][2].click(), true`);
  await wait(400);
  const cp3 = JSON.parse(await c.evaluate(`JSON.stringify({ copies: __app.doc().labels.find((l) => l.id === '${zw}').copies, text: ${cpEl}.textContent,
    many: ${cpEl}.classList.contains('many'), drag: document.getElementById('list').classList.contains('dragging') })`));
  check('choosing 3: the label has 3 copies and shows "×3"; no drag started', cp3.copies === 3 && cp3.text === '×3' && cp3.many && !cp3.drag, JSON.stringify(cp3));
  const zwW = await c.evaluate(widthOf);
  const stripAfter = await c.evaluate(`__app.stripBitmap().width`);
  check('Export PNG repeats the label once per copy', stripAfter - stripBefore === 2 * zwW, `${stripBefore} -> ${stripAfter}, label ${zwW}`);
  const pieces = await c.evaluate(`__app.doc().labels.reduce((n, l) => n + (l.content.text.trim() ? (l.copies ?? 1) : 0), 0)`);
  await c.evaluate(`document.getElementById('print-menu').click(), true`);
  await wait(200);
  const pm = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent))`));
  const rowsNow = JSON.parse(await c.evaluate(`JSON.stringify([__app.doc().labels.findIndex((l) => l.id === '${zw}') + 1, __app.doc().labels.length])`));
  const onward = rowsNow[0] < rowsNow[1] ? `Print from selected · labels ${rowsNow[0]}–${rowsNow[1]}` : `Print from selected · label ${rowsNow[0]}`;
  check('v0.28.1 Print menu: "Print all · N labels" counts pieces; "Print selected · label N" and "Print from selected · labels N–M" by row number',
    JSON.stringify(pm) === JSON.stringify([`Print all · ${pieces} labels`, `Print selected · label ${rowsNow[0]}`, onward]), JSON.stringify({ pm, rowsNow }));
  await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')][1].click(), true`);
  s = await until((s) => s.status.startsWith('Printed'));
  const mm = Number(/\(([\d.]+) m of tape/.exec(s.status)?.[1]) * 1000;
  check('"Print selected" prints that label three times in one strip: "Printed 3 labels (… m of tape)"',
    s.status.startsWith('Printed 3 labels (') && Math.abs(mm - (3 * zwW / 180) * 25.4) <= 5.1, `${s.status} (label ${zwW} dots)`);
  const zwPrinted = await c.evaluate(`!!document.querySelector('.row-chk[data-id="${zw}"]').classList.contains('on')`);
  check('the current label is marked as printed', zwPrinted, String(zwPrinted));

  // v0.16.1: every font name in the dropdown is drawn in its own font and weight; no grip.
  const fo = JSON.parse(await c.evaluate(`(() => { const s = document.querySelector('#settings select[aria-label="Font"]');
    const os = [...s.options]; return JSON.stringify({ n: os.length, bad: os.filter((o) => { const [w, ...f] = o.value.split('|');
      return o.style.fontWeight !== w || o.style.fontFamily.replace(/^"|"$/g, '') !== f.join('|'); }).map((o) => o.value).slice(0, 5),
      closed: getComputedStyle(s).fontFamily }); })()`));
  check('font dropdown: each name in its own font and weight, the closed control in the UI font', fo.n > 1 && fo.bad.length === 0 && /Segoe UI/.test(fo.closed), JSON.stringify(fo));
  // Hand test v0.14.0: a click on the empty space of the Style row (or its caption) pressed Bold.
  // v0.16.3: the same for the empty space of the Frame row.
  const boldNow = () => c.evaluate(`JSON.stringify([__app.doc().settings.style.bold, __app.doc().settings.frame])`);
  const boldBefore = await boldNow();
  await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
  await wait(200);
  const spots = JSON.parse(await c.evaluate(`JSON.stringify((() => {
    const st = document.querySelector('#settings .field:has([data-style="bold"])'); const sb = st.querySelector('.seg-btn:last-child').getBoundingClientRect();
    const g = document.querySelector('#settings [role="group"][aria-label="Frame"]');
    const f = g.querySelector('.seg-btn:last-child').getBoundingClientRect(); const gr = g.getBoundingClientRect(); const cap = g.querySelector('.caption').getBoundingClientRect();
    return [[st.getBoundingClientRect().right - 3, sb.top + sb.height / 2], [gr.right - 3, f.top + f.height / 2], [cap.left + cap.width / 2, cap.top + cap.height / 2]]; })())`));
  for (const [x, y] of spots) {
    await c.mouse('mousePressed', x, y);
    await c.mouse('mouseReleased', x, y);
  }
  await wait(300);
  check('a click on the empty space of the Style or Frame row or the Frame caption presses neither Bold nor Frame', (await boldNow()) === boldBefore, JSON.stringify(spots));
  await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
  await wait(200);

  // Length and frame (v0.16.0). "Same as longest": every non-empty label as long as the
  // longest; typing in the longest one renders only it at once and the others follow.
  const widths = `JSON.stringify(__app.doc().labels.filter((l) => l.content.text.trim()).map((l) => __app.rendered(l.id).bitmap.width))`;
  // v0.37.0: Length opens the app's own menu; a pick is a click on its entry.
  const setLength = (v) => pickFromPanel('Length', { auto: 'Auto', longest: 'Same as longest', fixed: 'Fixed' }[v]);
  // A real mouse click (mousedown included), with the caret in a label: the label keeps the focus.
  await c.evaluate(`(() => { const l = __app.doc().labels[0]; __app.select({ labelId: l.id, start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
  const lb = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('#settings button[aria-label="Length"]').getBoundingClientRect())`));
  await c.mouse('mousePressed', lb.x + lb.width / 2, lb.y + lb.height / 2);
  await c.mouse('mouseReleased', lb.x + lb.width / 2, lb.y + lb.height / 2);
  await wait(150);
  const lm = JSON.parse(await c.evaluate(`JSON.stringify({ items: [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent + (e.classList.contains('checked') ? '*' : '')),
    shown: document.querySelector('#settings button[aria-label="Length"]').textContent, focus: document.activeElement.id === 'hidden-input' })`));
  await c.press('Escape', 'Escape', 27);
  await wait(150);
  check('v0.37 Length opens its own menu: Auto (checked), Same as longest, Fixed; the label keeps the focus',
    JSON.stringify(lm.items) === '["Auto*","Same as longest","Fixed"]' && lm.shown === 'Auto' && lm.focus && !(await c.evaluate(`!!document.querySelector('.menu')`)), JSON.stringify(lm));
  await setLength('longest');
  await wait(1500);
  let ws = JSON.parse(await c.evaluate(widths));
  check('Same as longest: every label as long as the longest', new Set(ws).size === 1 && ws[0] > 425, JSON.stringify(ws));
  const longId = await c.evaluate(`(() => { const ls = __app.doc().labels.filter((l) => l.content.text.trim()); return ls.reduce((a, b) => (b.content.text.length > a.content.text.length ? b : a)).id; })()`);
  await c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.id === '${longId}'); __app.select({ labelId: l.id, start: l.content.text.length, end: l.content.text.length }); __app.editor.focus(); return true; })()`);
  // Keystroke time in the longest label, against the same typing with Length on Auto: only the
  // typed label is drawn at once, so "Same as longest" may not cost more (plan section 6, step 8).
  const keyTimes = async (text) => {
    await c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.id === '${longId}'); __app.select({ labelId: l.id, start: l.content.text.length, end: l.content.text.length }); __app.editor.focus();
      window.__times = []; __app.onRender = (t) => window.__times.push(t.raster + t.display); return true; })()`);
    await c.type(text);
    const t = JSON.parse(await c.evaluate(`JSON.stringify(window.__times)`));
    return { median: t.slice().sort((a, b) => a - b)[Math.floor(t.length / 2)], all: t.map((x) => +x.toFixed(1)) };
  };
  const longest = await keyTimes('wxyzwxyz');
  await wait(1500);
  ws = JSON.parse(await c.evaluate(widths));
  check('typing in the longest label: the others follow (all the same length again)', new Set(ws).size === 1, JSON.stringify(ws));
  await setLength('auto');
  await wait(1500);
  const auto = await keyTimes('abcdabcd');
  await c.evaluate(`__app.onRender = null, true`);
  await setLength('longest');
  await wait(1500);
  // Only Same as longest against Auto; the speed itself is checked by the typing speed checks.
  const longMm = await c.evaluate(`Math.round(__app.rendered('${longId}').bitmap.width * 25.4 / 180)`);
  check(`keystroke in the longest label (${longMm} mm): ${longest.median.toFixed(1)} ms median with Same as longest, ${auto.median.toFixed(1)} ms with Auto; Same as longest may not cost more`,
    longest.median <= auto.median * 1.5 + 1, JSON.stringify({ longest: longest.all, auto: auto.all }));
  // Fixed 60 mm (425 dots): shorter labels 425 long, longer ones keep their length, shown red.
  await setLength('fixed');
  await wait(300);
  const field = JSON.parse(await c.evaluate(`JSON.stringify({ shown: !document.querySelector('#settings .fixed-box').hidden, focus: document.activeElement.className, value: document.querySelector('#settings .fixed-mm').value })`));
  check('Fixed: the mm field shows, has the focus and starts at the longest label', field.shown && field.focus === 'fixed-mm' && Number(field.value) >= 20, JSON.stringify(field));
  await c.evaluate(`(() => { const f = document.querySelector('#settings .fixed-mm'); f.value = '6x0'; f.dispatchEvent(new Event('input')); return true; })()`);
  await c.press('Enter', 'Enter', 13);
  // The other labels follow in the background; wait (up to 6 s) until every row shows its new length.
  const fixedState = `JSON.stringify({ len: __app.doc().settings.length, focus: document.activeElement.id,
    rows: __app.doc().labels.filter((l) => l.content.text.trim()).map((l) => ({
      // peek, not rendered(): rendering here would put the label in the cache without drawing
      // its row, so the background renderer would skip it and its length stayed stale (flake).
      w: (__app.cache.peek({ text: l.content.text, spans: l.content.spans, align: l.align, size: l.size }) ?? { bitmap: { width: -1 } }).bitmap.width,
      red: document.querySelector('.row-handle[data-id="' + l.id + '"] .row-len').classList.contains('over') })) })`;
  let fx;
  for (let i = 0; i < 30; i++) {
    await wait(200);
    fx = JSON.parse(await c.evaluate(fixedState));
    if (fx.rows.every((r) => (r.w === 425) !== r.red)) break;
  }
  check('Fixed 60 mm typed as "6x0" + Enter: digits only, applied, focus back in the label', JSON.stringify(fx.len) === '{"mode":"fixed","mm":60}' && fx.focus === 'hidden-input', JSON.stringify({ len: fx.len, focus: fx.focus }));
  check('Fixed: shorter labels are 60 mm (425 dots), longer ones keep their length and show it red',
    fx.rows.every((r) => (r.w === 425 && !r.red) || (r.w > 425 && r.red)) && fx.rows.some((r) => r.w === 425) && fx.rows.some((r) => r.red), JSON.stringify(fx.rows));
  // Frame (own row below Style from v0.16.3): lines at the top and bottom edge, 1 mm in from the
  // ends, 0.3 mm (2 dots) by default; smaller letters; the width field while on; undo steps.
  const letters = () => c.evaluate(`document.querySelector('#settings .size-value .sz').textContent`);
  const lettersBefore = await letters();
  await c.evaluate(`document.querySelector('#settings .frame-seg [data-key="thin"]').click(), true`);
  await wait(800);
  const frameBits = (n) => c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.content.text === 'First'); const b = __app.rendered(l.id).bitmap;
    const at = (x, y) => b.px[y * b.width + x]; const mid = b.width >> 1; const k = [...Array(${n})].map((_, i) => i);
    const on = document.querySelector('#settings .frame-seg .seg-btn.on');
    return JSON.stringify({ on: __app.doc().settings.frame, pressed: on ? on.dataset.key : null,
      field: !!document.querySelector('#settings .frame-row .mm-box'), rowBelowStyle: !!document.querySelector('#settings .more-box > [aria-label="Frame"]:first-child'),
      top: k.map((y) => at(mid, y)).join(''), bottom: k.map((y) => at(mid, b.height - 1 - y)).join(''), side: k.map((x) => at(6 + x, b.height >> 1)).join(''), tick: at(0, 0) }); })()`);
  let fr = JSON.parse(await frameBits(4));
  check('v0.26 Frame Thin: 2-dot lines (0.3 mm) at the top and bottom edge, sides from 1 mm in, ticks kept; first under More options (v0.28.1), no mm field',
    fr.on === 'thin' && fr.pressed === 'thin' && !fr.field && fr.rowBelowStyle && fr.top === '1100' && fr.bottom === '1100' && fr.side === '0110' && fr.tick === 1, JSON.stringify(fr));
  const lettersFramed = await letters();
  check('Frame: Auto makes the letters a little smaller', parseFloat(lettersFramed.replace(/[^\d.]/g, '')) < parseFloat(lettersBefore.replace(/[^\d.]/g, '')), `${lettersBefore} -> ${lettersFramed}`);
  const typeMm = async (sel, text) => {
    await c.evaluate(`(() => { const f = document.querySelector('${sel}'); f.focus(); f.value = '${text}'; f.dispatchEvent(new Event('input')); return true; })()`);
    await c.press('Enter', 'Enter', 13);
    await wait(800);
  };
  await c.evaluate(`document.querySelector('#settings .frame-seg [data-key="medium"]').click(), true`);
  await wait(800);
  fr = JSON.parse(await frameBits(6));
  check('v0.26 Frame Medium: 4-dot lines (0.6 mm), focus back in the label',
    fr.on === 'medium' && fr.top === '111100' && fr.side === '011110' && (await c.evaluate(`document.activeElement.id`)) === 'hidden-input', JSON.stringify(fr));
  // Rounded corners: the corner of the frame is white (the curve), the middle of its top line ink.
  const roundOff = await c.evaluate(`document.querySelector('#settings .round-btn').disabled`);
  await c.evaluate(`document.querySelector('#settings .round-btn').click(), true`);
  await wait(800);
  const rnd = JSON.parse(await c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.content.text === 'First'); const b = __app.rendered(l.id).bitmap;
    const at = (x, y) => b.px[y * b.width + x]; return JSON.stringify({ round: __app.doc().settings.frameRound, corner: at(8, 1), mid: at(b.width >> 1, 1), sideMid: at(8, b.height >> 1) }); })()`));
  check('v0.26 Rounded corners: the corner white, the lines kept; the toggle works only with a frame',
    !roundOff && rnd.round === true && rnd.corner === 0 && rnd.mid === 1 && rnd.sideMid === 1, JSON.stringify({ roundOff, ...rnd }));
  await c.evaluate(`__app.undo(), true`);
  await wait(300);
  await c.evaluate(`__app.undo(), true`);
  await wait(300);
  await c.evaluate(`__app.undo(), true`);
  await wait(500);
  check('undo: rounded, Medium, then the frame, one step each; Fixed 60 mm kept; the toggle disabled again',
    (await c.evaluate(`JSON.stringify([__app.doc().settings.frame, __app.doc().settings.frameRound, __app.doc().settings.length])`)) === '["none",false,{"mode":"fixed","mm":60}]'
    && (await c.evaluate(`document.querySelector('#settings .round-btn').disabled`)) === true, await c.evaluate(`JSON.stringify(__app.doc().settings)`));
  await setLength('auto');
  await wait(800);
  // Side margin (v0.16.3): 5 mm instead of 2 makes an Auto label 2 × 21 dots longer, with the
  // same white on both sides.
  const marginOf = () => c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.content.text === 'First'); const b = __app.rendered(l.id).bitmap;
    let first = b.width, last = -1;
    for (let y = 12; y < b.height - 12; y++) for (let x = 1; x < b.width - 1; x++) if (b.px[y * b.width + x]) { first = Math.min(first, x); last = Math.max(last, x); }
    return JSON.stringify({ w: b.width, left: first, right: b.width - 1 - last, mm: __app.doc().settings.marginMm }); })()`);
  // v0.19.0 panel: three groups; Size shows the letter height; "More options" folded in at start.
  const panel19 = JSON.parse(await c.evaluate(`JSON.stringify({
    groups: [...document.querySelectorAll('#settings > .group')].map((g) => [...g.querySelectorAll(':scope > .field > .caption')].map((x) => x.textContent)),
    size: document.querySelector('#settings .size-value').textContent, sizeTip: document.querySelector('#settings .size-value').title,
    moreHidden: document.querySelector('#settings .more-box').hidden, more: document.querySelector('#settings .more-btn').textContent,
    moreChanged: document.querySelector('#settings .more-btn').classList.contains('changed'), moreTip: document.querySelector('#settings .more-btn').title })`));
  check('v0.28 panel: three groups, captions only on Size and Length (Frame under More options, v0.28.1); Size reads "Auto · N mm" with its tooltip, "More options" folded in and plain',
    JSON.stringify(panel19.groups) === '[[],["Size"],["Length"]]' && /^Auto · \d+\.\d mm$/.test(panel19.size)
    && panel19.sizeTip.includes('Capital letters are') && panel19.sizeTip.includes('18 mm tape prints at most') && panel19.moreHidden && panel19.more === 'More options' && !panel19.moreChanged && panel19.moreTip === 'Frame, margin, letter spacing and cut marks',
    JSON.stringify(panel19));
  {
    const lines = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('#settings > .group')].map((g) => getComputedStyle(g).borderTopWidth + ' ' + getComputedStyle(g).borderTopStyle))`));
    check('v0.22 a faint line between the panel groups (none above the first)', lines[0] === '0px none' && lines.slice(1).every((l) => /^[\d.]+px solid$/.test(l) && parseFloat(l) > 0) && lines.length === 3, JSON.stringify(lines));
    const textBefore = await c.evaluate(`JSON.stringify(__app.doc())`);
    const sheet = () => c.evaluate(`JSON.stringify({ open: !document.querySelector('.help-dialog').hidden, focus: document.activeElement.textContent === 'Close' ? 'Close' : document.activeElement.classList.contains('help-body') ? 'body' : document.activeElement.id,
      title: document.querySelector('.help-dialog h2').textContent, text: document.querySelector('.help-dialog').innerText })`).then(JSON.parse);
    const hb = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('#settings .help-btn').getBoundingClientRect())`));
    await c.mouse('mousePressed', hb.left + hb.width / 2, hb.top + hb.height / 2);
    await c.mouse('mouseReleased', hb.left + hb.width / 2, hb.top + hb.height / 2);
    await wait(250);
    const h1 = await sheet();
    const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
    check('v0.22 the "?" in the panel heading opens "Keys and about": the version, Shift+Enter, the licence notice; the focus in its text',
      h1.open && h1.title === `TapeTyper ${version}` && h1.text.includes('Shift+Enter') && h1.text.includes('GNU General Public License') && h1.focus === 'body', JSON.stringify({ ...h1, text: h1.text.slice(0, 80) }));
    await c.press('Tab', 'Tab', 9);
    const hTab = await sheet();
    await c.press('Tab', 'Tab', 9);
    const hTab2 = await sheet();
    check('review fix: the sheet\'s text has the focus (arrow keys scroll it); Tab goes to Close and back', hTab.focus === 'Close' && hTab2.focus === 'body', JSON.stringify([hTab.focus, hTab2.focus]));
    await c.type('x');
    await c.press('Backspace', 'Backspace', 8);
    await wait(150);
    check('v0.22 while the sheet is open no key reaches the label', (await c.evaluate(`JSON.stringify(__app.doc())`)) === textBefore);
    await c.press('Escape', 'Escape', 27);
    await wait(200);
    const h2 = await sheet();
    await c.press('F1', 'F1', 112);
    await wait(250);
    const h3 = await sheet();
    await c.evaluate(`[...document.querySelectorAll('.help-dialog button')].find((b) => b.textContent === 'Close').click(), true`);
    await wait(200);
    const h4 = await sheet();
    check('v0.22 Escape closes it, F1 opens it, Close closes it; the focus goes back to the label',
      !h2.open && h2.focus === 'hidden-input' && h3.open && !h4.open && h4.focus === 'hidden-input', JSON.stringify({ h2: h2.open, f2: h2.focus, h3: h3.open, h4: h4.open, f4: h4.focus }));
    // v0.37.0: the logo at the top, the version under it; a click outside the sheet closes it
    // and does nothing else (the caret stays, no label changes).
    await c.press('F1', 'F1', 112);
    await wait(250);
    const top = JSON.parse(await c.evaluate(`JSON.stringify((() => { const d = document.querySelector('.help-dialog'); const l = d.querySelector('.help-logo svg'); const r = l ? l.getBoundingClientRect() : null;
      const v = d.querySelector('.help-version').getBoundingClientRect(); const b = d.querySelector('.help-body');
      return { first: d.firstElementChild.className, w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0, paths: l ? l.querySelectorAll('path, rect, polygon').length : 0,
        beside: r ? v.left >= r.right && v.top >= r.top - 2 && v.bottom <= r.bottom + 2 : false,
        version: d.querySelector('.help-version').textContent, sub: d.querySelector('.help-sub').textContent, heading: d.querySelector('h2').textContent,
        ring: document.activeElement === b ? getComputedStyle(b).outlineStyle : 'no focus' }; })())`));
    check('v0.37 "Keys and about" starts with the logo (180 px wide), "Version …" and the subtitle beside it; the heading stays for screen readers; no ring on the text',
      top.first === 'help-head' && top.w === 180 && top.h > 40 && top.h < 70 && top.paths > 5 && top.beside && top.version === `Version ${version}`
        && top.sub === 'Label editor for Brother P-touch printers' && top.heading === `TapeTyper ${version}` && top.ring === 'none', JSON.stringify(top));
    const docBefore = await c.evaluate(`JSON.stringify(__app.doc())`);
    await c.mouse('mousePressed', 30, 200);
    await c.mouse('mouseReleased', 30, 200);
    await wait(250);
    const h5 = await sheet();
    check('v0.37 a click outside "Keys and about" closes it; nothing else happens, the focus back on the label',
      !h5.open && h5.focus === 'hidden-input' && (await c.evaluate(`JSON.stringify(__app.doc())`)) === docBefore, JSON.stringify({ open: h5.open, focus: h5.focus }));
  }
  await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
  await wait(200);
  check('"More options" opens in place, showing Margin; the focus stays in the label',
    (await c.evaluate(`!document.querySelector('#settings .more-box').hidden && document.activeElement.id === 'hidden-input'`)) === true);
  const m0 = JSON.parse(await marginOf());
  const mb = JSON.parse(await c.evaluate(`JSON.stringify({ btns: [...document.querySelectorAll('#settings .margin-seg .seg-btn')].map((b) => b.textContent + (b.classList.contains('on') ? '*' : '')),
    field: !document.querySelector('#settings .custom-mm').hidden, fit: [...document.querySelectorAll('#settings .margin-seg .seg-btn')].every((b) => b.scrollWidth <= b.clientWidth + 0.5) })`));
  check('v0.26 Margin: Narrow, Normal (marked), Wide, Custom, every word fits; no mm field', JSON.stringify(mb.btns) === '["Narrow","Normal*","Wide","Custom"]' && !mb.field && mb.fit, JSON.stringify(mb));
  await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="custom"]').click(), true`);
  await wait(200);
  check('v0.26 Custom shows the mm field with the value, the focus in it',
    (await c.evaluate(`!document.querySelector('#settings .custom-mm').hidden && document.activeElement === document.querySelector('#settings .custom-mm input') && document.activeElement.value === '2'`)) === true);
  await typeMm('#settings [aria-label="Margin"] .mm-input', '5');
  const m1 = JSON.parse(await marginOf());
  const moreState = () => c.evaluate(`JSON.stringify({ changed: document.querySelector('#settings .more-btn').classList.contains('changed'),
    tip: document.querySelector('#settings .more-btn').title, cap: document.querySelector('#settings .more-box [aria-label="Margin"] .caption').classList.contains('changed'),
    colour: getComputedStyle(document.querySelector('#settings .more-btn')).color, weight: getComputedStyle(document.querySelector('#settings .more-btn')).fontWeight,
    dot: getComputedStyle(document.querySelector('#settings .more-btn > span'), '::after').backgroundColor,
    capDot: getComputedStyle(document.querySelector('#settings .more-box [aria-label="Margin"] .caption'), '::after').backgroundColor })`).then(JSON.parse);
  const mc = await moreState();
  check('Margin 5 mm: "More options" and the Margin caption black bold with a yellow dot, tooltip "Changed: Margin 5 mm"',
    mc.changed && mc.cap && mc.tip === 'Changed: Margin 5 mm' && mc.colour === 'rgb(20, 20, 19)' && mc.weight === '600'
      && mc.dot === 'rgb(245, 197, 24)' && mc.capDot === 'rgb(245, 197, 24)', JSON.stringify(mc));
  const accent = await c.evaluate(`(() => { const b = document.createElement('button'); b.className = 'primary'; document.body.append(b);
    const s = getComputedStyle(b); const r = { bg: s.backgroundColor, fg: s.color, w: s.fontWeight }; b.remove(); return JSON.stringify(r); })()`).then(JSON.parse);
  check('v0.35 Print is yellow with bold dark text', accent.bg === 'rgb(245, 197, 24)' && accent.fg === 'rgb(22, 22, 22)' && accent.w === '600', JSON.stringify(accent));
  const segRing = await c.evaluate(`JSON.stringify((() => { const seg = document.querySelector('#settings .seg'); const first = seg.firstElementChild;
    return { overflow: getComputedStyle(seg).overflow, radius: parseFloat(getComputedStyle(first).borderTopLeftRadius) }; })())`).then(JSON.parse);
  check('v0.37 segmented controls do not clip the ring of a focused button; their end buttons are rounded themselves',
    segRing.overflow === 'visible' && segRing.radius > 0, JSON.stringify(segRing));
  await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
  await wait(200);
  const mcFolded = await moreState();
  check('folded in again, "More options" stays bold with its dot while Margin is changed',
    (await c.evaluate(`document.querySelector('#settings .more-box').hidden`)) === true && mcFolded.changed && mcFolded.weight === '600' && mcFolded.dot === 'rgb(245, 197, 24)' && mcFolded.tip === 'Changed: Margin 5 mm', JSON.stringify(mcFolded));
  check('Margin 5 mm: the label is 42 dots longer, the same white left and right',
    m0.mm === 2 && m1.mm === 5 && m1.w - m0.w === 42 && Math.abs(m1.left - m1.right) <= 1 && m1.left >= 35, JSON.stringify({ m0, m1 }));
  await c.evaluate(`__app.undo(), true`);
  await wait(500);
  check('undo restores the 2 mm margin', JSON.parse(await marginOf()).w === m0.w);
  const mPlain = await moreState();
  check('back at 2 mm: "More options" plain again (no dot), its tooltip "Frame, margin, letter spacing and cut marks"', !mPlain.changed && !mPlain.cap && mPlain.dot !== 'rgb(245, 197, 24)' && mPlain.weight !== '600' && mPlain.tip === 'Frame, margin, letter spacing and cut marks', JSON.stringify(mPlain));
  {
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await wait(200);
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="wide"]').click(), true`);
    await wait(500);
    const wide = JSON.parse(await marginOf());
    const wideUi = JSON.parse(await c.evaluate(`JSON.stringify({ on: document.querySelector('#settings .margin-seg .on').dataset.key, field: !document.querySelector('#settings .custom-mm').hidden })`));
    check('v0.26 Wide: 4 mm, 28 dots longer than Normal, the field hidden', wide.mm === 4 && wide.w - m0.w === 28 && wideUi.on === 'wide' && !wideUi.field, JSON.stringify({ wide, wideUi }));
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="custom"]').click(), true`);
    await wait(500);
    check('v0.26 Custom again brings back the last custom value (5 mm)', (await c.evaluate(`__app.doc().settings.marginMm`)) === 5);
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="normal"]').click(), true`);
    await wait(500);
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    check('v0.26 Normal: 2 mm again', (await c.evaluate(`__app.doc().settings.marginMm`)) === 2);
  }

  // Bottom bar (v0.14.0): "Zoom" at the automatic height, Dots as an icon with a tooltip, and
  // with the printer off the driver hint behind an info icon.
  const barNow = JSON.parse(await c.evaluate(`JSON.stringify({ zoom: document.getElementById('zoom-value').textContent,
    dots: document.getElementById('dots').textContent.trim(), dotsTip: document.getElementById('dots').title,
    info: !document.getElementById('printer-info').hidden })`));
  check('bar: zoom value "Zoom", Dots an icon with its tooltip, no info icon while ready',
    barNow.zoom === 'Zoom' && barNow.dots === '' && barNow.dotsTip === "Show the printer's dots: each dot as a square, as it prints" && !barNow.info, JSON.stringify(barNow));
  // Zoom (v0.17.0): "Zoom" at the standard height, "Reset" (a button) away from it; Ctrl+-/+/0;
  // landing on the standard step again reads "Zoom"; no page zoom.
  const zs = () => c.evaluate(`JSON.stringify({ text: document.getElementById('zoom-value').textContent, enabled: !document.getElementById('zoom-value').disabled,
    tip: document.getElementById('zoom-value').title,
    dotsShown: !document.getElementById('zoom-dots').hidden, nDots: document.querySelectorAll('#zoom-dots i').length,
    on: [...document.querySelectorAll('#zoom-dots i')].findIndex((d) => d.classList.contains('on')) + 1,
    std: [...document.querySelectorAll('#zoom-dots i')].findIndex((d) => d.classList.contains('std')) + 1, row: Math.round(document.querySelector('#list canvas.label').getBoundingClientRect().height * devicePixelRatio), dpr: devicePixelRatio })`).then(JSON.parse);
  await c.evaluate(`(() => { __app.select({ labelId: __app.doc().labels[0].id, start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
  const z0 = await zs();
  await c.press('=', 'Equal', 187, 2);
  await wait(300);
  const z1 = await zs();
  const resetLook = JSON.parse(await c.evaluate(`JSON.stringify({ border: getComputedStyle(document.getElementById('zoom-value')).borderTopColor,
    std: (() => { const d = document.querySelector('#zoom-dots i.std'); const cs = getComputedStyle(d); return [d.getBoundingClientRect().width, cs.backgroundColor]; })() })`));
  check('Reset has no visible border; the standard dot is a hollow ring (no fill)', resetLook.border === 'rgba(0, 0, 0, 0)' && resetLook.std[0] > 0 && resetLook.std[1] === 'rgba(0, 0, 0, 0)', JSON.stringify(resetLook));
  check('Ctrl++: rows one step larger, the middle reads "Reset" (enabled, tooltip with Ctrl+0), no page zoom',
    z0.text === 'Zoom' && !z0.enabled && z1.text === 'Reset' && z1.enabled && z1.tip.includes('Ctrl+0') && z1.row > z0.row && z1.dpr === z0.dpr, JSON.stringify({ z0, z1 }));
  await c.press('-', 'Minus', 189, 2);
  await wait(300);
  const z2 = await zs();
  check('Ctrl+- back to the standard step: "Zoom" again', z2.text === 'Zoom' && !z2.enabled && z2.row === z0.row, JSON.stringify(z2));
  // v0.18.0: seven size dots under Reset, only away from the standard; the in-between size.
  check('size dots: none at the standard; after Ctrl++ seven, the next one filled, the standard ringed, tooltip "Size N of 7 (standard is M)"',
    !z0.dotsShown && z1.dotsShown && z1.nDots === 7 && z1.on === z1.std + 1 && z1.tip.startsWith(`Size ${z1.on} of 7 (standard is ${z1.std}).`), JSON.stringify({ z0, z1 }));
  await c.press('-', 'Minus', 189, 2);
  await wait(300);
  const zHalf = await zs();
  check('Ctrl+- below the standard: the in-between size (1.5 x 32 device px), the dot before the standard',
    zHalf.text === 'Reset' && zHalf.row < z0.row && (zHalf.dpr >= 2 || Math.abs(zHalf.row - Math.round(48 * (12 * 180 / 25.4) / 76)) <= 1) && zHalf.on === zHalf.std - 1, JSON.stringify(zHalf));
  await c.press('=', 'Equal', 187, 2);
  await wait(300);
  await c.press('-', 'Minus', 189, 2);
  await wait(200);
  await c.press('0', 'Digit0', 48, 2);
  await wait(300);
  const z3 = await zs();
  check('Ctrl+0 returns to the standard size', z3.text === 'Zoom' && z3.row === z0.row && z3.dpr === z0.dpr, JSON.stringify(z3));
  await c.press('=', 'Equal', 187, 2);
  await wait(200);
  await c.evaluate(`document.getElementById('zoom-value').click(), true`);
  await wait(300);
  const z4 = await zs();
  check('clicking "Reset" returns to the standard size', z4.text === 'Zoom' && z4.row === z0.row, JSON.stringify(z4));

  // v0.21.0: two lines. A new label "Switchbox F12" at the end, a break before "F12".
  {
    const ids = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().labels.map((l) => l.id))`));
    const lastId = ids[ids.length - 1];
    const lastText = await c.evaluate(`__app.doc().labels.find((l) => l.id === '${lastId}').content.text`);
    await c.evaluate(`(() => { __app.select({ labelId: '${lastId}', start: ${lastText.length}, end: ${lastText.length} }); __app.editor.focus(); return true; })()`);
    await c.press('Enter', 'Enter', 13);
    await wait(200);
    const emptyW = await c.evaluate(`__app.rendered(__app.doc().sel.labelId).bitmap.width`);
    check('v0.21.1 an empty label is 10 mm long (71 dots at 180 dpi)', emptyW === 71, String(emptyW));
    await c.type('Switchbox F12');
    await wait(200);
    const id = await c.evaluate(`__app.doc().sel.labelId`);
    const oneLine = JSON.parse(await c.evaluate(`JSON.stringify((() => { const b = __app.rendered('${lastId}').bitmap; return [b.width, b.height, [...b.px].join('').length, b.px.reduce((a, v) => a + v, 0)]; })())`));
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 9, end: 10 }); return true; })()`);
    await wait(100);
    await c.press('Enter', 'Enter', 13, 8);
    await wait(300);
    // Ink rows and columns of each half of the bitmap: both lines inked, each centred on the length.
    const ink = `(() => { const b = __app.rendered('${id}').bitmap; const W = b.width, H = b.height; const half = (y0, y1) => { let l = W, r = -1, n = 0;
      for (let y = y0; y < y1; y++) for (let x = Math.round(W * 0.06); x < W - Math.round(W * 0.06); x++) if (b.px[y * W + x]) { n++; l = Math.min(l, x); r = Math.max(r, x); }
      return { n, mid: (l + r) / 2 }; }; return JSON.stringify({ W, H, top: half(Math.round(H * 0.15), Math.floor(H / 2)), bottom: half(Math.ceil(H / 2), Math.round(H * 0.85)) }); })()`;
    const t1 = JSON.parse(await c.evaluate(`JSON.stringify({ text: __app.doc().labels.find((l) => l.id === '${id}').content.text, sel: __app.doc().sel, inp: document.getElementById('hidden-input').value,
      tag: document.getElementById('hidden-input').tagName })`));
    const k1 = JSON.parse(await c.evaluate(ink));
    check('Shift+Enter puts a line break over the selection: "Switchbox" / "F12", caret at the start of the second line (textarea)',
      t1.text === 'Switchbox\nF12' && t1.sel.start === 10 && t1.sel.end === 10 && t1.inp === t1.text && t1.tag === 'TEXTAREA', JSON.stringify(t1));
    check('two lines: the same label height, ink in both halves, both lines centred on the length',
      k1.H === oneLine[1] && k1.top.n > 0 && k1.bottom.n > 0 && Math.abs(k1.top.mid - k1.W / 2) <= 2 && Math.abs(k1.bottom.mid - k1.W / 2) <= 2, JSON.stringify(k1));
    const caretBox = () => c.evaluate(`JSON.stringify((() => { const cr = document.querySelector('.caret').getBoundingClientRect(); const lr = document.querySelector('canvas.label[data-id="${id}"]').getBoundingClientRect();
      return { line: (cr.top + cr.height / 2) > (lr.top + lr.height / 2) ? 2 : 1, h: cr.height / lr.height, sel: __app.doc().sel.start }; })())`).then(JSON.parse);
    const cb = await caretBox();
    check('the caret is drawn on the second line, less than half the label high', cb.line === 2 && cb.h < 0.5, JSON.stringify(cb));
    const otherAfter = JSON.parse(await c.evaluate(`JSON.stringify((() => { const b = __app.rendered('${lastId}').bitmap; return [b.width, b.height, [...b.px].join('').length, b.px.reduce((a, v) => a + v, 0)]; })())`));
    check('the one-line labels keep their size', JSON.stringify(otherAfter) === JSON.stringify(oneLine), JSON.stringify({ oneLine, otherAfter }));
    await c.press('Enter', 'Enter', 13, 8);
    await wait(200);
    const se = JSON.parse(await c.evaluate(`JSON.stringify({ texts: __app.doc().labels.slice(-2).map((l) => l.content.text), sel: __app.doc().sel, newLabel: __app.doc().sel.labelId !== '${id}' })`));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(200);
    check('v0.21.1 with two lines Shift+Enter does what Enter does: split at the caret, caret in the new label; undo joins it again',
      JSON.stringify(se.texts) === JSON.stringify(['Switchbox\n', 'F12']) && se.newLabel && se.sel.start === 0
      && (await c.evaluate(`__app.doc().labels.find((l) => l.id === '${id}').content.text`)) === 'Switchbox\nF12', JSON.stringify(se));
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 10, end: 10 }); return true; })()`);
    await wait(100);
    await c.press('End', 'End', 35);
    await wait(100);
    check('End goes to the end of the line', (await c.evaluate(`__app.doc().sel.start`)) === 13);
    await c.press('ArrowUp', 'ArrowUp', 38);
    await wait(150);
    const up1 = await caretBox();
    check('Up moves to the first line of the same label', (await c.evaluate(`__app.doc().sel.labelId`)) === id && up1.line === 1 && up1.sel <= 9, JSON.stringify(up1));
    await c.press('Home', 'Home', 36);
    await wait(100);
    check('Home goes to the start of the line', (await c.evaluate(`__app.doc().sel.start`)) === 0);
    await c.press('ArrowUp', 'ArrowUp', 38);
    await wait(150);
    check('Up again moves to the previous label', (await c.evaluate(`__app.doc().sel.labelId`)) === lastId);
    await c.press('ArrowDown', 'ArrowDown', 40);
    await c.press('ArrowDown', 'ArrowDown', 40);
    await wait(150);
    const down = await caretBox();
    check('Down twice: the first line, then the second line of the two-line label', (await c.evaluate(`__app.doc().sel.labelId`)) === id && down.line === 2, JSON.stringify(down));
    // A click on the lower half puts the caret on the second line, on the upper half on the first.
    const lr = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('canvas.label[data-id="${id}"]').getBoundingClientRect())`));
    await c.mouse('mousePressed', lr.left + lr.width / 2, lr.top + lr.height * 0.25);
    await c.mouse('mouseReleased', lr.left + lr.width / 2, lr.top + lr.height * 0.25);
    await wait(150);
    const clickTop = await c.evaluate(`__app.doc().sel.start`);
    await c.mouse('mousePressed', lr.left + lr.width - 4, lr.top + lr.height * 0.75);
    await c.mouse('mouseReleased', lr.left + lr.width - 4, lr.top + lr.height * 0.75);
    await wait(150);
    const clickBottom = await c.evaluate(`__app.doc().sel.start`);
    check('a click on the upper half lands in "Switchbox", on the lower half at the end of "F12"', clickTop > 0 && clickTop < 9 && clickBottom === 13, JSON.stringify({ clickTop, clickBottom }));
    // Backspace at the start of the second line joins the lines; Ctrl+Z brings the break back.
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 10, end: 10 }); return true; })()`);
    await wait(100);
    await c.press('Backspace', 'Backspace', 8);
    await wait(200);
    const joined = await c.evaluate(`__app.doc().labels.find((l) => l.id === '${id}').content.text`);
    await c.press('z', 'KeyZ', 90, 2);
    await wait(200);
    const back = await c.evaluate(`__app.doc().labels.find((l) => l.id === '${id}').content.text`);
    check('Backspace at the start of the second line joins the lines; Ctrl+Z brings the break back', joined === 'SwitchboxF12' && back === 'Switchbox\nF12', JSON.stringify({ joined, back }));
    // v0.21.1: two two-line labels: Backspace joins only the touching lines.
    await c.evaluate(`(() => { __app.select({ labelId: '${lastId}', start: ${lastText.length}, end: ${lastText.length} }); return true; })()`);
    await c.press('Enter', 'Enter', 13, 8);
    await wait(150);
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 0 }); return true; })()`);
    await c.press('Backspace', 'Backspace', 8);
    await wait(200);
    const jn = JSON.parse(await c.evaluate(`JSON.stringify({ a: __app.doc().labels.find((l) => l.id === '${lastId}').content.text, b: __app.doc().labels.find((l) => l.id === '${id}').content.text, sel: __app.doc().sel })`));
    await c.press('z', 'KeyZ', 90, 2);
    await c.press('z', 'KeyZ', 90, 2);
    await wait(250);
    const jnBack = JSON.parse(await c.evaluate(`JSON.stringify([__app.doc().labels.find((l) => l.id === '${lastId}').content.text, __app.doc().labels.find((l) => l.id === '${id}').content.text])`));
    check('v0.21.1 Backspace between two two-line labels joins the touching lines, caret at the join; undo restores both',
      jn.a === `${lastText}\nSwitchbox` && jn.b === 'F12' && jn.sel.labelId === lastId && jn.sel.start === lastText.length + 1
      && JSON.stringify(jnBack) === JSON.stringify([lastText, 'Switchbox\nF12']), JSON.stringify({ jn, jnBack }));
    // Saved with the break.
    await wait(900);
    const saved = JSON.parse(readFileSync(join(appDir, 'Lists', 'Scratchpad.tapetyper'), 'utf8')).labels.find((l) => l.id === id)?.content.text;
    check('tapetyper.json keeps the line break', saved === 'Switchbox\nF12', JSON.stringify(saved));
    // Enter in the first line splits there: everything after the caret, with the break, goes to the new label.
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 4, end: 4 }); return true; })()`);
    await c.press('Enter', 'Enter', 13);
    await wait(200);
    const parts = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().labels.slice(-2).map((l) => l.content.text))`));
    check('Enter splits at the caret, the break goes with the rest', JSON.stringify(parts) === JSON.stringify(['Swit', 'chbox\nF12']), JSON.stringify(parts));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(200);
  }

  // v0.27.0: every control of the panel (More options open) and of the bar has a tooltip.
  {
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="custom"]').click(), true`);
    await wait(300);
    const missing = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('#settings button, #settings select, #settings input, #bar button')]
      .filter((e) => e.offsetParent !== null && !(e.id === 'zoom-value' && e.disabled))
      .filter((e) => !(e.closest('[title]')?.title) && !e.getAttribute('aria-describedby'))
      .map((e) => e.id || e.getAttribute('aria-label') || e.className))`));
    check('v0.27 every control of the panel and the bar has a tooltip', missing.length === 0, JSON.stringify(missing));
    const tips = JSON.parse(await c.evaluate(`JSON.stringify({ print: document.getElementById('print').title, label: document.getElementById('print').textContent,
      length: document.querySelector('#settings button[aria-label="Length"]').title, row: document.querySelector('.row-handle').title, len: document.querySelector('.row-len').title })`));
    check('v0.27 Print says what it prints (v0.37: with Ctrl+P); Length explains its three choices; the row number and the length explain themselves',
      /^Print (the|all) .* \(Ctrl\+P\)$/.test(tips.print) && tips.length.startsWith('Auto: each label as long as its text.') && tips.length.includes('Same as longest') && tips.length.includes('Fixed')
      && tips.row === 'Drag to move this label' && tips.len === 'Length of this label on the tape', JSON.stringify(tips));
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="normal"]').click(), true`);
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await wait(200);
  }

  // v0.25.0: cut marks under "More options": four icon buttons; the preview and the print.
  {
    const id = await c.evaluate(`__app.doc().labels[0].id`);
    const edgeCol = () => c.evaluate(`(() => { const b = __app.rendered('${id}').bitmap; let s = ''; for (let y = 0; y < b.height; y++) s += b.px[y * b.width]; return s; })()`);
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await wait(200);
    const btns = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('#settings .cut-seg .seg-btn')].map((b) => b.dataset.key + (b.classList.contains('on') ? '*' : '')))`));
    check('v0.25 "Cut marks" under More options: four buttons, Ticks marked', JSON.stringify(btns) === '["ticks*","line","dashed","none"]', JSON.stringify(btns));
    const pick = async (k) => { await c.evaluate(`document.querySelector('#settings .cut-seg [data-key="${k}"]').click(), true`); await wait(300); return edgeCol(); };
    const ticks = await edgeCol();
    const line = await pick('line');
    const more = JSON.parse(await c.evaluate(`JSON.stringify({ changed: document.querySelector('#settings .more-btn').classList.contains('changed'), tip: document.querySelector('#settings .more-btn').title, focus: document.activeElement.id })`));
    const dashed = await pick('dashed');
    const none = await pick('none');
    check('v0.25 the label\'s edge: ticks top and bottom, a full line, a dashed line, nothing',
      /^1+0+1+$/.test(ticks) && /^1+$/.test(line) && /^(1111|0000)+1{0,3}0{0,3}$/.test(dashed) && dashed.startsWith('11110000') && /^0+$/.test(none),
      JSON.stringify({ ticks, line, dashed, none }));
    check('v0.25 More options in the accent colour with "Changed: Cut marks Line"; the focus back in the label',
      more.changed && more.tip === 'Changed: Cut marks Line' && more.focus === 'hidden-input', JSON.stringify(more));
    // Print with a line: the PNG the printer gets starts with a full column.
    await pick('line');
    const out = join(work, 'printed-cut.png');
    writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 18, out }));
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 0 }); return true; })()`);
    await c.evaluate(`__app.print('current'), true`);
    for (let t = 0; t < 8000 && !existsSync(out); t += 100) await wait(100);
    await wait(500);
    let printedEdge = '';
    if (existsSync(out)) {
      const png = PNG.sync.read(readFileSync(out));
      for (let y = 0; y < png.height; y++) printedEdge += png.data[(y * png.width) * 4] < 128 ? '1' : '0';
    }
    check('v0.25 the printed PNG has the line at its edge too', /^1+$/.test(printedEdge), printedEdge);
    await c.evaluate(`(() => { __app.undo(); return true; })()`);
    await wait(200);
    for (let k = 0; k < 6 && (await c.evaluate(`__app.doc().settings.cutMarks`)) !== 'ticks'; k++) { await c.evaluate(`__app.undo(), true`); await wait(150); }
    check('v0.25 undo goes back to Ticks, More options plain again', (await c.evaluate(`__app.doc().settings.cutMarks`)) === 'ticks'
      && !(await c.evaluate(`document.querySelector('#settings .more-btn').classList.contains('changed')`)));
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 18 }));
  }

  // v0.24.0: alignment, for all labels in the panel and for one label on its own.
  {
    const s0 = await c.evaluate(`JSON.stringify(__app.doc().settings)`);
    await c.evaluate(`(() => { const s = __app.doc().settings; __app.setSettings({ ...s, length: { mode: 'fixed', mm: 80 } }); return true; })()`);
    await wait(400);
    const id = await c.evaluate(`__app.doc().labels[0].id`);
    // First and last ink column of a label, the cut ticks left out.
    const inkX = () => c.evaluate(`JSON.stringify((() => { const b = __app.rendered('${id}').bitmap; let l = -1, r = -1;
      for (let x = 2; x < b.width - 2; x++) for (let y = Math.round(b.height * 0.2); y < b.height * 0.8; y++) if (b.px[y * b.width + x]) { if (l < 0) l = x; r = x; break; }
      return { l, r, w: b.width }; })())`).then(JSON.parse);
    const panelAlign = async (a) => {
      await c.evaluate(`document.querySelector('#settings .align-seg [data-align="${a}"]').click(), true`);
      await wait(300);
      return inkX();
    };
    const L = await panelAlign('left');
    const R = await panelAlign('right');
    const C = await panelAlign('center');
    check('v0.24 panel Align: left puts the text at the left margin, right at the right one, centre in the middle (Fixed 80 mm)',
      L.l < 30 && R.r > R.w - 30 && Math.abs((C.l + C.r) / 2 - C.w / 2) <= 2 && L.l < C.l && C.l < R.l, JSON.stringify({ L, C, R }));
    check('v0.24 the panel marks the list\'s alignment', (await c.evaluate(`document.querySelector('#settings .align-seg [data-align="center"]').getAttribute('aria-pressed')`)) === 'true');
    // Ctrl+L / Ctrl+R on the current label: its own alignment; the page is not reloaded.
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
    await c.press('r', 'KeyR', 82, 2);
    await wait(300);
    const own = JSON.parse(await c.evaluate(`JSON.stringify({ align: __app.doc().labels[0].align ?? null, alive: typeof __app !== 'undefined' })`));
    const RO = await inkX();
    await wait(300);
    // The list shows that bitmap too (a list lookup without the alignment showed the old one).
    const shown = await c.evaluate(`__app.view.rows.get('${id}').bitmap === __app.rendered('${id}').bitmap`);
    await c.press('l', 'KeyL', 76, 2);
    await wait(300);
    const own2 = await c.evaluate(`__app.doc().labels[0].align ?? null`);
    check('v0.24 Ctrl+R and Ctrl+L give the current label its own alignment, the list shows it (no page reload)', own.alive && own.align === 'right' && RO.r > RO.w - 30 && own2 === 'left' && shown === true, JSON.stringify({ own, own2, RO, shown }));
    // The right-click row: the current one marked; centre (the list's) removes the label's own.
    await c.evaluate(`__app.contextMenu(200, 120, '${id}'), true`);
    await wait(200);
    const row = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-row .seg-btn[data-key]')].map((b) => b.dataset.key + (b.classList.contains('on') ? '*' : '')))`));
    await c.evaluate(`document.querySelector('.menu .menu-row [data-key="center"]').click(), true`);
    await wait(300);
    const back = await c.evaluate(`__app.doc().labels[0].align ?? null`);
    check('v0.24 right-click row: the label\'s alignment marked; choosing the list\'s alignment removes its own', JSON.stringify(row) === '["left*","center","right"]' && back === null, JSON.stringify({ row, back }));
    await c.press('r', 'KeyR', 82, 2);
    await wait(200);
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 2 }); __app.contextMenu(10, 10, '${id}'); return true; })()`);
    await wait(150);
    const cfOff = await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Clear formatting').disabled`);
    await c.press('Escape', 'Escape', 27);
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 0 }); return true; })()`);
    await wait(100);
    check('review fix: with only an own alignment and a selection in the label, "Clear formatting" is disabled (it would change nothing)', cfOff === true, String(cfOff));
    const counted = await c.evaluate(`document.querySelector('#settings .clear-all').textContent`);
    await c.evaluate(`(() => { __app.contextMenu(10, 10, '${id}'); [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Clear formatting').click(); return true; })()`);
    await wait(300);
    check('v0.24 an own alignment counts in "Clear all formatting (N)"; Clear formatting removes it',
      /\((\d+)\)$/.test(counted) && Number(/\((\d+)\)$/.exec(counted)[1]) >= 1 && (await c.evaluate(`__app.doc().labels[0].align ?? null`)) === null, counted);
    await c.evaluate(`(() => { __app.setSettings(${s0}); return true; })()`);
    await wait(300);
  }

  // v0.23.0: "Fit two lines" in the Size list: one-line and two-line labels, one letter height.
  {
    const lastId = await c.evaluate(`__app.doc().labels[__app.doc().labels.length - 1].id`);
    const lastLen = await c.evaluate(`__app.doc().labels[__app.doc().labels.length - 1].content.text.length`);
    await c.evaluate(`(() => { __app.select({ labelId: '${lastId}', start: ${lastLen}, end: ${lastLen} }); __app.editor.focus(); return true; })()`);
    await c.press('Enter', 'Enter', 13);
    await c.type('HHH');
    const oneId = await c.evaluate(`__app.doc().sel.labelId`);
    await c.press('Enter', 'Enter', 13);
    await c.type('HHH');
    await c.press('Enter', 'Enter', 13, 8);
    await c.type('HHH');
    const twoId = await c.evaluate(`__app.doc().sel.labelId`);
    await wait(300);
    // Ink rows of a label (edge columns left out: the cut ticks), as [first, last] per run of rows.
    const runs = (id) => c.evaluate(`JSON.stringify((() => { const b = __app.rendered('${id}').bitmap; const out = []; let start = -1;
      for (let y = 0; y < b.height; y++) { let ink = false; for (let x = 3; x < b.width - 3; x++) if (b.px[y * b.width + x]) { ink = true; break; }
        if (ink && start < 0) start = y; if (!ink && start >= 0) { out.push([start, y - 1]); start = -1; } }
      if (start >= 0) out.push([start, b.height - 1]); return out; })())`).then(JSON.parse);
    const h = (r) => r[1] - r[0] + 1;
    const autoOne = await runs(oneId);
    await c.evaluate(`(() => { document.querySelector('#settings .size-value').click(); [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Fit two lines').click(); return true; })()`);
    await wait(500);
    const fitOne = await runs(oneId);
    const fitTwo = await runs(twoId);
    const face = await c.evaluate(`document.querySelector('#settings .size-value').textContent`);
    check('v0.23 Size "Fit two lines": the value reads "Fit two lines · N mm"', /^Fit two lines · \d+\.\d mm$/.test(face), face);
    check('v0.23 with "Fit two lines" a one-line label has the letter height of a two-line label (smaller than with Auto)',
      fitOne.length === 1 && fitTwo.length === 2 && Math.abs(h(fitOne[0]) - h(fitTwo[0])) <= 1 && h(fitOne[0]) < h(autoOne[0]), JSON.stringify({ autoOne, fitOne, fitTwo }));
    await c.evaluate(`(() => { __app.select({ labelId: '${oneId}', start: 1, end: 1 }); __app.editor.focus(); return true; })()`);
    await wait(200);
    const caretShare = JSON.parse(await c.evaluate(`JSON.stringify((() => { const cr = document.querySelector('.caret').getBoundingClientRect(); const lr = document.querySelector('canvas.label[data-id="${oneId}"]').getBoundingClientRect(); return cr.height / lr.height; })())`));
    check('review fix: with "Fit two lines" the caret of a one-line label fits its letters (under 60 % of the label height)', caretShare > 0.2 && caretShare < 0.6, String(caretShare));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(300);
    check('v0.23 undo brings Auto back', (await c.evaluate(`JSON.stringify(__app.doc().settings.size)`)) === '{"mode":"auto"}');
    for (let k = 0; k < 6 && (await c.evaluate(`__app.doc().labels.length`)) > 0 && (await c.evaluate(`__app.doc().labels.some((l) => l.id === '${oneId}')`)); k++) {
      await c.press('z', 'KeyZ', 90, 2);
      await wait(150);
    }
  }

  // v0.20.0: number series. "Add series…" under the last label opens the dialog over the list.
  {
    const ser = () => c.evaluate(`JSON.stringify({ open: __app.series.isOpen, active: document.activeElement?.dataset?.field ?? document.activeElement?.id,
      preview: document.querySelector('.series-preview').textContent, reason: document.querySelector('.series-preview').classList.contains('reason'),
      add: document.querySelector('.series-dialog .dialog-acts .primary').textContent, addOff: document.querySelector('.series-dialog .dialog-acts .primary').disabled,
      n: __app.doc().labels.length, toast: document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent })`).then(JSON.parse);
    await c.evaluate(`document.querySelector('.add-series').scrollIntoView(), true`);
    await wait(300);
    const place = JSON.parse(await c.evaluate(`(() => { const ids = __app.doc().labels.map((l) => l.id); const last = document.querySelector('canvas.label[data-id="' + ids[ids.length - 1] + '"]');
      const lr = last.getBoundingClientRect(); const b = document.querySelector('.add-series').getBoundingClientRect();
      return JSON.stringify({ below: b.top - lr.bottom, dx: b.left - lr.left, text: document.querySelector('.add-series').textContent }); })()`));
    check('"Add series…" stands just under the last label, at its left edge', place.text === 'Add series…' && place.below >= 0 && place.below < 16 && Math.abs(place.dx) < 1.5, JSON.stringify(place));
    const n0 = (await ser()).n;
    await c.evaluate(`document.querySelector('.add-series').scrollIntoView(), true`);
    const b = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('.add-series').getBoundingClientRect())`));
    await c.mouse('mousePressed', b.left + 10, b.top + b.height / 2);
    await c.mouse('mouseReleased', b.left + 10, b.top + b.height / 2);
    await wait(300);
    const s0 = await ser();
    check('a click on it opens the dialog with the focus in "Text before"; "Add labels" disabled', s0.open && s0.active === 'before' && s0.add === 'Add labels' && s0.addOff, JSON.stringify(s0));
    await c.type('Port ');
    await c.press('Tab', 'Tab', 9);
    await c.type('01');
    await c.press('Tab', 'Tab', 9);
    await c.type('24');
    await wait(150);
    const s1 = await ser();
    check('"Port " 01 to 24: preview "Port 01, Port 02, … Port 24", button "Add 24 labels"',
      s1.preview === 'Port 01, Port 02, … Port 24' && s1.add === 'Add 24 labels' && !s1.addOff && !s1.reason, JSON.stringify(s1));
    const rowBefore = await c.evaluate(`__app.view.zoomState().step`);
    await c.press('=', 'Equal', 187, 2);
    await c.mouse('mousePressed', 300, 500);
    await c.mouse('mouseReleased', 300, 500);
    await wait(200);
    const s2 = await ser();
    check('while it is open Ctrl++ does not zoom and a click outside changes nothing',
      (await c.evaluate(`__app.view.zoomState().step`)) === rowBefore && s2.open && s2.active === 'to' && s2.n === n0, JSON.stringify(s2));
    await c.press('Tab', 'Tab', 9, 8);
    await c.type('A');
    await wait(150);
    const s3 = await ser();
    check('Shift+Tab selects From; a letter against a number: the reason in red, Add disabled',
      s3.preview === 'From and To must both be numbers or both be letters' && s3.reason && s3.addOff, JSON.stringify(s3));
    await c.press('Tab', 'Tab', 9, 8);
    await c.press('Tab', 'Tab', 9);
    await c.type('1');
    await c.press('Tab', 'Tab', 9);
    await c.type('501');
    await wait(150);
    const s4 = await ser();
    check('1 to 501: "At most 500 labels"', s4.preview === 'At most 500 labels' && s4.addOff, JSON.stringify(s4));
    await c.press('Escape', 'Escape', 27);
    await wait(200);
    const s5 = await ser();
    check('Escape cancels: closed, nothing added, the focus back in the label', !s5.open && s5.n === n0 && s5.active === 'hidden-input', JSON.stringify(s5));
    // Again from the right-click menu; the fields are kept while the app runs.
    await c.evaluate(`__app.contextMenu(300, 200, null), true`);
    await wait(150);
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Add series…').click(), true`);
    await wait(200);
    const s6 = await ser();
    check('"Add series…" in the right-click menu opens it again with the fields kept', s6.open && s6.preview === 'At most 500 labels', JSON.stringify(s6));
    await c.press('Tab', 'Tab', 9);
    await c.type('01');
    await c.press('Tab', 'Tab', 9);
    await c.type('24');
    await c.press('Enter', 'Enter', 13);
    await wait(500);
    const s7 = await ser();
    const added = JSON.parse(await c.evaluate(`JSON.stringify({ last: __app.doc().labels.slice(-24).map((l) => l.content.text), caret: __app.doc().labels.find((l) => l.id === __app.doc().sel.labelId)?.content.text,
      copies: __app.doc().labels.slice(-24).every((l) => (l.copies ?? 1) === 1), spans: __app.doc().labels.slice(-24).every((l) => !l.content.spans?.length) })`));
    check('Enter adds 24 labels at the end, "Port 01" to "Port 24", caret in the first, 1 copy, no own styles',
      !s7.open && s7.n === n0 + 24 && added.last[0] === 'Port 01' && added.last[23] === 'Port 24' && added.caret === 'Port 01' && added.copies && added.spans && s7.active === 'hidden-input',
      JSON.stringify({ s7, first: added.last[0], lastOne: added.last[23], caret: added.caret }));
    check('the message panel says "Added 24 labels"', s7.toast === 'Added 24 labels', s7.toast);
    await c.press('z', 'KeyZ', 90, 2);
    await wait(300);
    check('one Ctrl+Z removes the whole series', (await ser()).n === n0);
    // v0.28.1: from the right-click menu on a label the series goes after it, the rest moves down.
    const firstTwo = JSON.parse(await c.evaluate(`JSON.stringify(__app.doc().labels.slice(0, 2).map((l) => l.id))`));
    await c.evaluate(`__app.contextMenu(300, 200, '${firstTwo[0]}'), true`);
    await wait(150);
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Add series…').click(), true`);
    await wait(200);
    await c.press('Enter', 'Enter', 13);
    await wait(500);
    const after = JSON.parse(await c.evaluate(`JSON.stringify({ n: __app.doc().labels.length, ids: __app.doc().labels.map((l) => l.id), texts: __app.doc().labels.slice(1, 25).map((l) => l.content.text),
      caret: __app.doc().labels.find((l) => l.id === __app.doc().sel.labelId)?.content.text })`));
    check('v0.28.1 "Add series…" from the right-click menu on label 1: the 24 labels come after it, label 2 moves down to row 26, caret in "Port 01"',
      after.n === n0 + 24 && after.ids[0] === firstTwo[0] && after.ids[25] === firstTwo[1] && after.texts[0] === 'Port 01' && after.texts[23] === 'Port 24' && after.caret === 'Port 01',
      JSON.stringify({ n: after.n, n0, first: after.texts[0], last: after.texts[23], row26: after.ids[25] === firstTwo[1], caret: after.caret }));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(300);
    check('one Ctrl+Z removes it again', (await ser()).n === n0);
  }

  // v0.28.1: "Print this label only" in the right-click menu: that label, each copy, printed or not.
  {
    const one = JSON.parse(await c.evaluate(`JSON.stringify((() => { const l = __app.doc().labels.find((x) => x.content.text.trim()); return { id: l.id, copies: l.copies ?? 1, caret: __app.doc().sel.labelId }; })())`));
    await c.evaluate(`__app.contextMenu(200, 120, '${one.id}'), true`);
    await wait(150);
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Print this label only').click(), true`);
    const st = await until((s) => s.status.startsWith('Printed'));
    const marked = await c.evaluate(`!!document.querySelector('.row-chk[data-id="${one.id}"]').classList.contains('on')`);
    const want = `Printed ${one.copies} label${one.copies === 1 ? '' : 's'} (`;
    check('v0.28.1 "Print this label only" prints that label (each copy) and marks it; the caret stays',
      st.status.startsWith(want) && marked && (await c.evaluate(`__app.doc().sel.labelId`)) === one.caret, JSON.stringify({ status: st.status, want, marked }));
  }

  // v0.29.0: every row shows the tape's white edges; caret and clicks on the printed part.
  {
    const strip = () => c.evaluate(`JSON.stringify((() => { const cv = document.querySelector('#list canvas.label'); const cs = getComputedStyle(cv); const r = cv.getBoundingClientRect();
      return { dev: Math.round(r.height * devicePixelRatio), edge: Math.round(parseFloat(cs.paddingTop) * devicePixelRatio), edgeB: Math.round(parseFloat(cs.paddingBottom) * devicePixelRatio),
        bg: cs.backgroundColor, dpr: devicePixelRatio, H: __app.cache.current.heightDots }; })())`).then(JSON.parse);
    const st = await strip();
    // 18 mm tape: 127.56 dots wide, H 120: 3.78 dots a side; at R = 64 device px about 2 px.
    const R = st.dev - st.edge - st.edgeB;
    // v0.33.0: the tape as tall as 12 mm tape (R0 × 85.04 / 76, R0 the standard 64 device px);
    // 18 mm tape's printed part is 120 dots at f = tape / 127.56, the edges share the rest.
    const R0 = Math.max(2, Math.round((((12 / 25.4) * 96) * st.dpr) / 32)) * 32;
    const tape = (R0 * (12 * 180 / 25.4)) / 76;
    const want = Math.round(120 * (tape / (18 * 180 / 25.4)));
    check('v0.33 18 mm tape: as tall as 12 mm tape, its printed part at its real share, white edges above and below (within 1 px of each other)',
      st.H === 120 && Math.abs(st.dev - Math.round(tape)) <= 1 && Math.abs(R - want) <= 1 && Math.abs(st.edge - st.edgeB) <= 1 && st.edge > 0 && st.bg === 'rgb(255, 255, 255)', JSON.stringify({ ...st, R, want, tape }));
    check('v0.29 the strip for the printer and the PNG stay H dots high', (await c.evaluate(`__app.stripBitmap().height`)) === 120);
    // A click in the upper and in the lower edge puts the caret where a click on the text at that x does.
    const id = await c.evaluate(`__app.doc().labels.find((l) => l.content.text === 'First').id`);
    await c.evaluate(`(() => { const l = document.getElementById('list'); l.scrollTop = Math.max(0, __app.view.cssY(__app.view.indexOfId('${id}'), 0) - 120); l.scrollLeft = 0; __app.refresh(); return true; })()`);
    await wait(400);
    const box = JSON.parse(await c.evaluate(`(() => { const cv = document.querySelector('canvas.label[data-id="${id}"]'); const r = cv.getBoundingClientRect(); const cs = getComputedStyle(cv);
      return JSON.stringify({ l: r.left, t: r.top, b: r.bottom, w: r.width, e: parseFloat(cs.paddingTop) }); })()`));
    const clickAt = async (x, y) => { await c.mouse('mousePressed', x, y); await c.mouse('mouseReleased', x, y); await wait(150); return c.evaluate(`JSON.stringify(__app.doc().sel)`); };
    const x = box.l + box.w * 0.55;
    const mid = await clickAt(x, (box.t + box.b) / 2);
    const top = await clickAt(x, box.t + box.e / 2);
    const bottom = await clickAt(x, box.b - box.e / 2);
    check('v0.29 a click in the upper or the lower white edge puts the caret like a click on the text at that x', top === mid && bottom === mid && JSON.parse(mid).labelId === id, JSON.stringify({ mid, top, bottom, box }));
    // The caret stands on the printed part, not on the edges.
    const caret = JSON.parse(await c.evaluate(`JSON.stringify((() => { const cr = document.querySelector('.caret').getBoundingClientRect(); const cv = document.querySelector('canvas.label[data-id="${id}"]').getBoundingClientRect(); const e = parseFloat(getComputedStyle(document.querySelector('canvas.label[data-id="${id}"]')).paddingTop);
      return { above: cr.top - (cv.top + e), below: (cv.bottom - e) - cr.bottom }; })())`));
    check('v0.29 the caret stays inside the printed part', caret.above >= -0.6 && caret.below >= -0.6, JSON.stringify(caret));
    // The Dots view shows the printed dots only, without edges.
    await c.evaluate(`document.getElementById('dots').click(), true`);
    await wait(500);
    const dots = await strip();
    await c.evaluate(`document.getElementById('dots').click(), true`);
    await wait(500);
    check('v0.29 the Dots view has no edges: 4 × 120 device px, no padding', dots.edge === 0 && dots.dev === 480, JSON.stringify(dots));
  }

  // v0.30.0: Duplicate label (Ctrl+D, right-click) and letter spacing.
  {
    const st0 = await c.evaluate(`JSON.stringify(__app.doc().settings)`);
    // A printed label with formatting, duplicated with Ctrl+D: the copy right after it, not printed.
    const src = JSON.parse(await c.evaluate(`JSON.stringify((() => { const i = __app.doc().labels.findIndex((l) => l.content.text.trim() && document.querySelector('.row-chk[data-id="' + l.id + '"]')?.classList.contains('on')); const l = __app.doc().labels[i]; return { id: l.id, i, n: __app.doc().labels.length, text: l.content.text }; })())`));
    await c.evaluate(`(() => { __app.select({ labelId: '${src.id}', start: 1, end: 3 }); __app.editor.focus(); return true; })()`);
    await c.press('d', 'KeyD', 68, 2);
    await wait(300);
    const dup = JSON.parse(await c.evaluate(`JSON.stringify((() => { const d = __app.doc(); const a = d.labels[${src.i}], b = d.labels[${src.i} + 1];
      const strip = (l) => JSON.stringify({ ...l, id: '' });
      return { n: d.labels.length, same: strip(a) === strip(b), newId: a.id !== b.id, sel: d.sel, copyId: b.id,
        printedCopy: document.querySelector('.row-chk[data-id="' + b.id + '"]').classList.contains('on'), printedSrc: document.querySelector('.row-chk[data-id="' + a.id + '"]').classList.contains('on') }; })())`));
    check('v0.30 Ctrl+D: the copy right after the label, the same in everything but its id, not marked printed; the caret and selection in the copy',
      dup.n === src.n + 1 && dup.same && dup.newId && !dup.printedCopy && dup.printedSrc && dup.sel.labelId === dup.copyId && dup.sel.start === 1 && dup.sel.end === 3, JSON.stringify(dup));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(300);
    check('v0.30 one Ctrl+Z removes the copy', (await c.evaluate(`__app.doc().labels.length`)) === src.n);
    const other = await c.evaluate(`__app.doc().labels.find((l) => l.id !== '${src.id}' && l.content.text.trim()).id`);
    const otherI = await c.evaluate(`__app.doc().labels.findIndex((l) => l.id === '${other}')`);
    await c.evaluate(`__app.contextMenu(200, 120, '${other}'), true`);
    await wait(150);
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.startsWith('Duplicate label')).click(), true`);
    await wait(300);
    const viaMenu = JSON.parse(await c.evaluate(`JSON.stringify({ n: __app.doc().labels.length, t0: __app.doc().labels[${otherI}].content.text, t1: __app.doc().labels[${otherI} + 1].content.text, caret: __app.doc().sel, id1: __app.doc().labels[${otherI} + 1].id, focus: document.activeElement.id })`));
    check('v0.30 right-click "Duplicate label": the copy after that label, the caret at its end, the focus in the label',
      viaMenu.n === src.n + 1 && viaMenu.t0 === viaMenu.t1 && viaMenu.caret.labelId === viaMenu.id1 && viaMenu.caret.start === viaMenu.t1.length && viaMenu.focus === 'hidden-input', JSON.stringify(viaMenu));
    await c.press('z', 'KeyZ', 90, 2);
    await wait(300);

    // Letter spacing: Wide makes a label longer and Narrow shorter; the caret follows the ink.
    const lid = await c.evaluate(`__app.doc().labels.find((l) => l.content.text === 'First').id`);
    const w = () => c.evaluate(`__app.rendered('${lid}').bitmap.width`);
    const inkEnd = () => c.evaluate(`JSON.stringify((() => { const r = __app.rendered('${lid}'); const b = r.bitmap; let last = -1;
      for (let x = 2; x < b.width - 2; x++) for (let y = 12; y < b.height - 12; y++) if (b.px[y * b.width + x]) { last = x; break; }
      return { last, caretEnd: r.caretX[r.caretX.length - 1], caret1: r.caretX[1] }; })())`).then(JSON.parse);
    const pickLs = async (k) => { await c.evaluate(`document.querySelector('#settings .spacing-seg [data-key="${k}"]').click(), true`); await wait(400); };
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await wait(150);
    const btns = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('#settings .more-box .caption')].map((x) => x.textContent).concat([...document.querySelectorAll('#settings .spacing-seg .seg-btn')].map((b) => b.textContent + (b.classList.contains('on') ? '*' : ''))))`));
    check('v0.30 "Letter spacing" under More options after Margin: Narrow, Normal (chosen), Wide',
      JSON.stringify(btns) === '["Frame","Margin","Letter spacing","Cut marks","Narrow","Normal*","Wide"]', JSON.stringify(btns));
    const normal = await w();
    const inkN = await inkEnd();
    await pickLs('wide');
    const wide = await w();
    const inkW = await inkEnd();
    const more = JSON.parse(await c.evaluate(`JSON.stringify({ changed: document.querySelector('#settings .more-btn').classList.contains('changed'), tip: document.querySelector('#settings .more-btn').title, focus: document.activeElement.id,
      cap: [...document.querySelectorAll('#settings .more-box .caption')].find((x) => x.textContent === 'Letter spacing').classList.contains('changed') })`));
    await pickLs('narrow');
    const narrow = await w();
    // "First": 5 letters, 4 gaps. Wide adds 0.08 em after each, Narrow takes 0.03 em away.
    check('v0.30 Wide makes the label longer, Narrow shorter; the caret after the last letter follows the ink',
      wide > normal + 4 && narrow < normal && inkW.caret1 > inkN.caret1
      // At the end the caret stands after the last letter's gap, as editors place it with letter spacing.
      && Math.abs((inkW.caretEnd - inkW.last) - (inkN.caretEnd - inkN.last) - (wide - normal) / 4) <= 2, JSON.stringify({ normal, wide, narrow, inkN, inkW }));
    check('v0.30 Letter spacing Wide: More options and its caption in the accent colour, "Changed: Letter spacing Wide", the focus back in the label',
      more.changed && more.cap && more.tip === 'Changed: Letter spacing Wide' && more.focus === 'hidden-input', JSON.stringify(more));
    await c.evaluate(`__app.undo(), true`);
    await wait(200);
    await c.evaluate(`__app.undo(), true`);
    await wait(400);
    check('v0.30 undo: Narrow, then Wide, back to Normal, one step each', (await c.evaluate(`__app.doc().settings.letterSpacing`)) === 'normal' && (await w()) === normal);
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await c.evaluate(`(() => { __app.setSettings(${st0}); return true; })()`);
    await wait(300);
  }

  // v0.32.0: lists. Open, the tape rule, Save list as…, recent lists, back to the Scratchpad.
  {
    const scratchFile = join(appDir, 'Lists', 'Scratchpad.tapetyper');
    const docNow = () => c.evaluate(`JSON.stringify({ name: __app.list.name, scratch: __app.list.scratch, texts: __app.doc().labels.map((l) => l.content.text), tape: __app.doc().settings.tapeMm,
      undo: __app.history.canUndo, btn: document.querySelector('#settings .list-btn').textContent, recent: __app.recent.map((r) => r.name),
      tapeRow: document.querySelector('#settings .setting-fixed').hidden ? '' : document.querySelector('#settings .setting-fixed').textContent,
      summary: document.getElementById('summary').textContent, printOff: document.getElementById('print').disabled })`).then(JSON.parse);
    const scratchTexts = (await docNow()).texts;
    // Open House (a 9 mm list with labels) while the printer holds 18 mm: it keeps its tape.
    writeFileSync(dialogFile, housePath);
    await c.evaluate(`__app.openList(), true`);
    await wait(600);
    const house = await docNow();
    check('v0.32 Open list… opens House: its labels, its name on the panel, undo fresh, House first in the recent lists',
      JSON.stringify(house.texts) === '["Cellar","Roof"]' && house.name === 'House' && !house.scratch && house.btn === 'House' && !house.undo && house.recent[0] === 'House', JSON.stringify(house));
    check('v0.32 a list keeps its 9 mm tape with 18 mm in the printer: "9 mm tape · printer has 18 mm", "Use 18 mm", Print disabled with the reason',
      house.tape === 9 && house.tapeRow.startsWith('9 mm tape · printer has 18 mm') && house.tapeRow.includes('Use 18 mm') && house.printOff
      && house.summary.includes('This list is for 9 mm tape; the printer has 18 mm'), JSON.stringify(house));
    const h9 = await c.evaluate(`__app.cache.current.heightDots`);
    await c.evaluate(`document.querySelector('#settings .use-tape').click(), true`);
    await wait(500);
    const used = await docNow();
    check('v0.32 "Use 18 mm": the list becomes an 18 mm list (rows 120 dots), Print enabled again; one undo step brings 9 mm back',
      h9 === 52 && used.tape === 18 && !used.printOff && (await c.evaluate(`__app.cache.current.heightDots`)) === 120, JSON.stringify({ h9, used }));
    await c.evaluate(`__app.undo(), true`);
    await wait(300);
    check('v0.32 undo: 9 mm again, Print disabled', (await docNow()).tape === 9 && (await docNow()).printOff);
    // Every change is written into House's file.
    await c.evaluate(`(() => { __app.select({ labelId: 'h2', start: 4, end: 4 }); __app.editor.focus(); return true; })()`);
    await c.type('space');
    await wait(900);
    const houseFile = JSON.parse(readFileSync(housePath, 'utf8'));
    check('v0.32 typing in House saves into House.tapetyper (the Scratchpad file unchanged)',
      houseFile.labels[1].content.text === 'Roofspace' && JSON.parse(readFileSync(scratchFile, 'utf8')).labels.map((l) => l.content.text).join('|') === scratchTexts.join('|'),
      JSON.stringify(houseFile.labels.map((l) => l.content.text)));
    // An empty list for 9 mm takes the printer's 18 mm without asking.
    writeFileSync(dialogFile, emptyPath);
    await c.evaluate(`__app.openList(), true`);
    await wait(600);
    const empty = await docNow();
    check('v0.32 an empty list takes the printer\'s tape (18 mm), Print not blocked by the tape', empty.name === 'Empty' && empty.tape === 18 && !empty.summary.includes('This list is for'), JSON.stringify(empty));
    // A recent list that is gone: a message, dropped from the recent lists.
    await c.evaluate(`__app.openList(${JSON.stringify(gonePath)}), true`);
    await wait(500);
    const gone = JSON.parse(await c.evaluate(`JSON.stringify({ toast: document.querySelector('#toast .toast-text').textContent, err: document.getElementById('toast').classList.contains('error'), recent: __app.recent.map((r) => r.name), name: __app.list.name })`));
    check('v0.32 a recent list that is gone: "Gone was not found; removed from the recent lists", the open list stays',
      gone.toast === 'Gone was not found; removed from the recent lists.' && gone.err && !gone.recent.includes('Gone') && gone.name === 'Empty', JSON.stringify(gone));
    // Back to the Scratchpad from the list menu; its labels as they were.
    await c.evaluate(`document.querySelector('#settings .list-btn').click(), true`);
    await wait(150);
    const menu = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu > *')].map((e) => e.classList.contains('menu-sep') ? '---' : e.textContent + (e.classList.contains('checked') ? '*' : '')))`));
    check('v0.32 the list menu: Scratchpad, the recent lists (newest first, the open one checked), New list… (v0.37), Open list…, Save list as…, Import list…',
      JSON.stringify(menu) === '["Scratchpad","---","Empty*","House","---","New list…Ctrl+N","Open list…Ctrl+O","Save list as…Ctrl+S","Import list…"]', JSON.stringify(menu));
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Scratchpad').click(), true`);
    await wait(600);
    const back = await docNow();
    check('v0.32 back to the Scratchpad: its labels as they were', back.scratch && back.name === 'Scratchpad' && back.texts.join('|') === scratchTexts.join('|'), JSON.stringify(back));
    // Save list as… from the Scratchpad: its labels move into the new file; the Scratchpad is left empty.
    const savedPath = join(jobs, 'Saved');
    writeFileSync(dialogFile, savedPath);
    await c.evaluate(`__app.saveListAs(), true`);
    await wait(900);
    const after = await docNow();
    const savedFile = JSON.parse(readFileSync(`${savedPath}.tapetyper`, 'utf8'));
    const scratchNow = JSON.parse(readFileSync(scratchFile, 'utf8'));
    check('v0.32 Save list as… from the Scratchpad: Saved.tapetyper holds the labels and settings and is the open list; the Scratchpad file is empty, same settings',
      after.name === 'Saved' && !after.scratch && after.texts.join('|') === scratchTexts.join('|') && savedFile.labels.length === scratchTexts.length
      && scratchNow.labels.length === 0 && JSON.stringify(scratchNow.settings) === JSON.stringify(savedFile.settings) && after.recent[0] === 'Saved', JSON.stringify({ after, scratch: scratchNow.labels.length }));
    // Saving as the Scratchpad's own file is refused.
    writeFileSync(dialogFile, scratchFile);
    await c.evaluate(`__app.saveListAs(), true`);
    await wait(500);
    check('v0.32 Save list as… onto the Scratchpad\'s file is refused', (await c.evaluate(`document.querySelector('#toast .toast-text').textContent`)) === 'That is the Scratchpad; choose another name.');
    // A cold start on an empty Scratchpad shows the recent lists under the hint (the same call
    // as at start); a click opens one.
    await c.evaluate(`__app.openScratchpad(), true`);
    await wait(500);
    await c.evaluate(`__app.showRecentAtStart(), true`);
    await wait(200);
    const hint = JSON.parse(await c.evaluate(`JSON.stringify({ shown: !document.querySelector('.recent-lists').hidden && getComputedStyle(document.querySelector('.empty-hint')).display !== 'none',
      names: [...document.querySelectorAll('.recent-lists button')].map((b) => b.textContent), toast: document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent })`));
    check('v0.32 an empty Scratchpad at start: "Recent lists" under the hint, one click each, not in the message panel',
      hint.shown && JSON.stringify(hint.names) === '["Saved","Empty","House"]' && !hint.toast.includes('Recent lists'), JSON.stringify(hint));
    const r = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.recent-lists button')][0].getBoundingClientRect())`));
    await c.mouse('mousePressed', r.left + r.width / 2, r.top + r.height / 2);
    await c.mouse('mouseReleased', r.left + r.width / 2, r.top + r.height / 2);
    await wait(700);
    const opened = await docNow();
    check('v0.32 a click on "Saved" under the hint opens it; the recent lists go', opened.name === 'Saved' && (await c.evaluate(`document.querySelector('.recent-lists').hidden`)) === true, JSON.stringify(opened));
    // The rest of check:app works on these labels: go on in "Saved" (it holds the Scratchpad's labels).
    writeFileSync(dialogFile, '');
  }

  // v0.34.0: symbols print cleanly. An emoji with the emoji marker (as Win + . inserts it)
  // prints exactly like its text form; a character no font has prints as a box, not nothing.
  {
    const bits = (t) => c.evaluate(`(() => { const b = __app.cache.get(${JSON.stringify(t)}).bitmap; return JSON.stringify({ w: b.width, ink: Array.from(b.px).reduce((a, v) => a + v, 0), px: Array.from(b.px).join('') }); })()`).then(JSON.parse);
    const flakeEmoji = await bits('H❄️H');
    const flakeText = await bits('H❄H');
    check('v0.34 an emoji with the marker (❄ + U+FE0F, as Win + . inserts it) prints exactly like its text form', flakeEmoji.px === flakeText.px, JSON.stringify({ emoji: flakeEmoji.ink, text: flakeText.ink }));
    const power = await bits('H⏻H');
    const space = await bits('H H');
    check('v0.34 a character no installed font has (⏻) prints as a box, not as nothing', power.ink > space.ink * 1.15, JSON.stringify({ power: power.ink, space: space.ink }));
    const help = await c.evaluate(`(() => { __app.openHelp(); const t = document.querySelector('.help-dialog').innerText; document.querySelector('.help-dialog button').click(); return t; })()`);
    check('v0.34 "Keys and about" names Win+. for symbols and emoji', help.includes('Win+.') && help.includes('Symbols and emoji (from Windows)'));
    const sheet = JSON.parse(await c.evaluate(`(() => { __app.openHelp(); const secs = [...document.querySelectorAll('.help-dialog section')];
      const r = { keys: [...secs[0].querySelectorAll('dt')].map((d) => d.textContent), mouse: [...secs[1].querySelectorAll('dt')].map((d) => d.textContent),
        right: [...secs[1].querySelectorAll('dd')][3].textContent, about: [...secs[2].querySelectorAll('p')].map((x) => x.textContent) };
      document.querySelector('.help-dialog button').click(); return JSON.stringify(r); })()`));
    check('v0.37 "Keys and about": the shorter key list (no Escape, no F1), the mouse list with Ctrl+wheel, opening from Explorer last in About',
      JSON.stringify(sheet.keys) === JSON.stringify(['Enter', 'Shift+Enter', 'Backspace at the start, Delete at the end', '↑ ↓', 'Alt+↑ ↓', 'Ctrl+D', 'Ctrl+B, Ctrl+I, Ctrl+U', 'Ctrl+L, Ctrl+E, Ctrl+R', 'Ctrl+Z, Ctrl+Y', 'Ctrl+N, Ctrl+O, Ctrl+S', 'Ctrl+P', 'Ctrl and − + 0', 'Win+.'])
        && JSON.stringify(sheet.mouse) === JSON.stringify(['Drag a row number', '"×1"', 'The checkmark', 'Right-click a label', 'Double-click, triple-click', 'Ctrl+wheel', 'Drop a .txt or .csv file', 'Drop a .tapetyper file'])
        && sheet.right === 'Everything you can do with that label' && sheet.about.length === 5
        && sheet.about[4] === 'To open lists from Explorer with a double-click, choose TapeTyper in "Open with".', JSON.stringify(sheet));
    await wait(200);
  }

  // v0.34.1: fixes of the bug hunt after v0.34.0.
  {
    const savedFile = join(jobs, 'Saved.tapetyper');
    const now = () => c.evaluate(`JSON.stringify({ name: __app.list.name, texts: __app.doc().labels.map((l) => l.content.text), tape: __app.doc().settings.tapeMm,
      tapeRow: document.querySelector('#settings .setting-fixed').hidden ? '' : document.querySelector('#settings .setting-fixed').textContent,
      toast: document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent })`).then(JSON.parse);
    // A series from the right-click menu on an empty label takes its place.
    const before = (await now()).texts;
    await c.evaluate(`(() => { const d = __app.doc(); const l = d.labels[d.labels.length - 1]; __app.select({ labelId: l.id, start: l.content.text.length, end: l.content.text.length }); __app.split();
      __app.openSeries(__app.doc().sel.labelId); __app.series.close(); __app.addSeries(['S1', 'S2']); return true; })()`);
    await wait(400);
    const series = (await now()).texts;
    check('v0.34.1 "Add series…" on an empty label: the series takes its place, no empty label left before it',
      JSON.stringify(series) === JSON.stringify([...before, 'S1', 'S2']), JSON.stringify(series));
    await c.evaluate(`(__app.undo(), __app.undo(), true)`);
    await wait(300);
    // A list size of 11 pt is drawn at 28 dots (11.2 pt): the label's − still goes below 11.
    await c.evaluate(`(() => { __app.setSettings({ ...__app.doc().settings, size: { mode: 'manual', pt: 11 } }); return true; })()`);
    await wait(300);
    const sz = JSON.parse(await c.evaluate(`JSON.stringify(__app.labelSizeView(__app.doc().labels[0].id))`));
    check('v0.34.1 list at 11 pt: a label\'s size row starts from 11 pt, so − gives it 10 pt (not 11 again)', sz.nowPt === 11 && !sz.own, JSON.stringify(sz));
    await c.evaluate(`(__app.undo(), true)`);
    await wait(300);
    // While printing no other list opens; one from a second launch waits for the print.
    writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 2500, tapeMm: 18 }));
    await c.evaluate(`(void __app.print('all'), true)`);
    await wait(600);
    await c.evaluate(`(void __app.openList(${JSON.stringify(housePath)}), true)`);
    await wait(300);
    const refused = await now();
    await c.evaluate(`document.querySelector('#settings .list-btn').click(), true`);
    await wait(150);
    const menuOff = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-item')].filter((b) => b.disabled).map((b) => b.textContent))`));
    await c.evaluate(`document.querySelector('#settings .list-btn').click(), true`);
    check('v0.34.1 while printing another list does not open ("Another list can be opened when the print has finished"); the list menu\'s lists are disabled',
      refused.name === 'Saved' && refused.toast.includes('Another list can be opened when the print has finished') && menuOff.includes('Scratchpad') && menuOff.includes('Open list…Ctrl+O') && menuOff.includes('New list…Ctrl+N'), JSON.stringify({ refused, menuOff }));
    await c.evaluate(`(__app.openListFile(${JSON.stringify(housePath)}), true)`);
    await wait(300);
    const waiting = (await now()).name;
    for (let i = 0; i < 40 && (await c.evaluate(`document.getElementById('print').disabled && document.getElementById('message').textContent.startsWith('Printing')`)); i++) await wait(200);
    await wait(800);
    const savedMarks = JSON.parse(readFileSync(savedFile, 'utf8')).printed;
    const house = await now();
    check('v0.34.1 a list from a second launch during a print opens when the print has finished; the printed list got its marks',
      waiting === 'Saved' && house.name === 'House' && Object.keys(savedMarks).length > 0, JSON.stringify({ waiting, house: house.name, marks: Object.keys(savedMarks).length }));
    writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 18 }));
    // House is a 9 mm list with 18 mm in the printer; emptied, it takes 18 mm and the conflict goes.
    await c.evaluate(`(__app.clear(), true)`);
    await wait(400);
    const cleared = await now();
    check('v0.34.1 a list emptied by Clear takes the printer\'s 18 mm at once: "18 mm tape · from printer", no "Use 18 mm"',
      cleared.tape === 18 && cleared.tapeRow.startsWith('18 mm tape · from printer') && !cleared.tapeRow.includes('Use'), JSON.stringify(cleared));
    await c.evaluate(`(__app.undo(), true)`);
    await wait(900);
    const houseBack = await now();
    // A save sent for a list that is no longer open is dropped (here: one for Saved while House is open).
    const savedText = readFileSync(savedFile, 'utf8');
    const houseText = readFileSync(housePath, 'utf8');
    await c.evaluate(`(window.tapetyper.listSave(${JSON.stringify(savedFile)}, { settings: __app.doc().settings, labels: [], printed: {} }), true)`);
    await wait(900);
    check('v0.34.1 undo brings House back with its 9 mm; a save sent for another list than the open one changes neither file',
      houseBack.tape === 9 && houseBack.texts.length > 0 && readFileSync(savedFile, 'utf8') === savedText && readFileSync(housePath, 'utf8') === houseText, JSON.stringify(houseBack));
    // Back to Saved for the rest of check:app.
    await c.evaluate(`__app.openList(${JSON.stringify(savedFile)}), true`);
    await wait(700);
  }

  // Test review after v0.34.1: what check:app did not drive yet (the lists' main-process side is
  // unit-tested in session.test.ts).
  {
    const savedFile = join(jobs, 'Saved.tapetyper');
    const toast = () => c.evaluate(`JSON.stringify({ text: document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent,
      err: document.getElementById('toast').classList.contains('error') })`).then(JSON.parse);
    const fake = (o = {}) => writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 18, ...o }));
    const name = () => c.evaluate(`__app.list.name`);
    const fileTexts = (p) => JSON.parse(readFileSync(p, 'utf8')).labels.map((l) => l.content.text);
    const marks = () => c.evaluate(`JSON.stringify(__app.printed)`);
    const printOne = (id) => c.evaluate(`__app.print({ labelId: '${id}' }).then(() => true)`);
    // A short label: an unconfirmed print waits about 2 s plus its print time.
    const id = await c.evaluate(`__app.doc().labels.find((l) => l.content.text.trim() && l.content.text.length < 12).id`);

    // A print that fails marks nothing and says why; an unconfirmed one counts as printed.
    fake({ mode: 'fail' });
    const before = await marks();
    await printOne(id);
    const failed = await toast();
    check('test review: a print that fails marks nothing; the message says why, in the error panel',
      failed.err && failed.text.startsWith('Print failed:') && failed.text.includes('Tape end') && (await marks()) === before, JSON.stringify(failed));
    fake({ mode: 'unconfirmed', delayMs: 100 });
    await c.evaluate(`(() => { if (__app.printed['${id}'] !== undefined) __app.togglePrinted('${id}'); return true; })()`);
    await printOne(id);
    const unconf = await toast();
    check('test review: an unconfirmed print counts as printed: "Sent … not confirmed by the printer", not an error, the label marked',
      !unconf.err && unconf.text.startsWith('Sent ') && unconf.text.endsWith('not confirmed by the printer') && (await c.evaluate(`__app.printed['${id}'] !== undefined`)), JSON.stringify(unconf));

    // A printer whose 18 mm tape is 118 dots: Print stops once, the height is learned and saved.
    fake({ tapePx: 118 });
    await printOne(id);
    const changed = await toast();
    await wait(900);
    const learned = JSON.parse(readFileSync(join(appDir, 'tapetyper.json'), 'utf8')).tapeDots['180:18'];
    const h118 = await c.evaluate(`__app.cache.current.heightDots`);
    check('test review: another tape height in the printer stops Print once ("Tape changed to 18 mm – check and press Print again"); the height is learned, saved in tapetyper.json and used',
      changed.text === 'Tape changed to 18 mm – check and press Print again' && learned === 118 && h118 === 118, JSON.stringify({ changed, learned, h118 }));
    await printOne(id);
    const again = await toast();
    check('test review: the next Print sends a strip of the learned height (the fake refuses any other)', !again.err && again.text.startsWith('Printed '), JSON.stringify(again));
    fake();
    await c.evaluate(`__app.checkPrinter().then(() => true)`);
    await wait(900);
    check('test review: back to 120 dots when the printer reports it again', (await c.evaluate(`__app.cache.current.heightDots`)) === 120
      && JSON.parse(readFileSync(join(appDir, 'tapetyper.json'), 'utf8')).tapeDots['180:18'] === 120);

    // Ctrl+O and Ctrl+S; undo after Save list as… from the Scratchpad.
    writeFileSync(dialogFile, housePath);
    await c.evaluate(`(__app.editor.focus(), true)`);
    await c.press('o', 'KeyO', 79, 2);
    await wait(700);
    const viaKey = await name();
    await c.evaluate(`__app.openScratchpad().then(() => true)`);
    await wait(300);
    await c.evaluate(`(__app.paste('Undo me'), true)`);
    await wait(300);
    const keyed = join(jobs, 'Keyed.tapetyper');
    writeFileSync(dialogFile, keyed.replace(/\.tapetyper$/, ''));
    await c.press('s', 'KeyS', 83, 2);
    await wait(900);
    const keyedName = await name();
    check('test review: Ctrl+O opens a list through the open dialog, Ctrl+S saves the list under a name',
      viaKey === 'House' && keyedName === 'Keyed' && existsSync(keyed) && fileTexts(keyed).includes('Undo me'), JSON.stringify({ viaKey, keyedName }));
    await c.evaluate(`(__app.undo(), true)`);
    await wait(900);
    const scratchFile = join(appDir, 'Lists', 'Scratchpad.tapetyper');
    check('test review: after Save list as… from the Scratchpad undo still works, saved into the new list; the Scratchpad stays empty',
      !fileTexts(keyed).includes('Undo me') && JSON.parse(readFileSync(scratchFile, 'utf8')).labels.length === 0, JSON.stringify(fileTexts(keyed)));
    await c.evaluate(`(__app.redo(), true)`);
    await wait(300);
    writeFileSync(dialogFile, '');

    // A margin being typed in the panel belongs to the list it was typed in; a dropped list opens.
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await c.evaluate(`document.querySelector('#settings .margin-seg [data-key="custom"]').click(), true`);
    await wait(200);
    const typing = await c.evaluate(`(() => { const f = document.querySelector('#settings .mm-input'); f.value = '7'; f.dispatchEvent(new Event('input')); return document.activeElement === f; })()`);
    await c.drop([housePath]);
    await wait(900);
    const dropped = JSON.parse(await c.evaluate(`JSON.stringify({ name: __app.list.name, margin: __app.doc().settings.marginMm })`));
    const keyedMargin = JSON.parse(readFileSync(keyed, 'utf8')).settings.marginMm;
    check('test review: a dropped .tapetyper opens; a margin being typed is applied to the list it was typed in, not to the one opened',
      typing && dropped.name === 'House' && dropped.margin === 2 && keyedMargin === 7, JSON.stringify({ typing, dropped, keyedMargin }));
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await c.drop([housePath, csv]);
    await wait(900);
    const two = await toast();
    check('test review: a list dropped with other files opens; the others are left, with a message',
      (await name()) === 'House' && two.text === 'Opened House; the other dropped files were left', JSON.stringify(two));

    // A list file from a second launch while "Keys and about" is open opens when it closes; a
    // list whose font is not installed opens with the default font and says so.
    const fonty = join(jobs, 'Fonty.tapetyper');
    writeFileSync(fonty, JSON.stringify({ settings: { tapeMm: 18, font: { family: 'NoSuchFont', weight: 400 } }, labels: [{ id: 'f1', content: { kind: 'text', text: 'Fonty' } }], printed: {} }));
    await c.evaluate(`(__app.openHelp(), __app.openListFile(${JSON.stringify(fonty)}), true)`);
    await wait(400);
    const during = await name();
    await c.evaluate(`document.querySelector('.help-dialog button').click(), true`);
    await wait(700);
    const fo = JSON.parse(await c.evaluate(`JSON.stringify({ name: __app.list.name, font: __app.doc().settings.font.family })`));
    const ft = await toast();
    check('test review: a list file from a second launch while "Keys and about" is open opens when it closes', during === 'House' && fo.name === 'Fonty', JSON.stringify({ during, fo }));
    check('test review: a list whose font is not installed opens with DIN Dortmund and says so', fo.font === 'DIN Dortmund' && ft.text.includes('"NoSuchFont" is not installed'), JSON.stringify(ft));

    // Deleting the last text by typing (the keystroke fast path) empties the list: it takes the
    // printer's tape like Clear does (architecture review: one path for both).
    const one = join(jobs, 'One.tapetyper');
    writeFileSync(one, JSON.stringify({ settings: { tapeMm: 9 }, labels: [{ id: 'o1', content: { kind: 'text', text: 'x' } }], printed: {} }));
    await c.evaluate(`__app.openList(${JSON.stringify(one)}).then(() => true)`);
    await wait(400);
    const tapeBefore = await c.evaluate(`__app.doc().settings.tapeMm`);
    await c.evaluate(`(__app.type('o1', '', 0, 0, true), true)`);
    await wait(400);
    const typed = JSON.parse(await c.evaluate(`JSON.stringify({ tape: __app.doc().settings.tapeMm, height: __app.cache.current.heightDots,
      row: document.querySelector('#settings .setting-fixed').textContent })`));
    check('test review: deleting the last text by typing empties the list, which takes the printer\'s 18 mm at once (as Clear does)',
      tapeBefore === 9 && typed.tape === 18 && typed.height === 120 && typed.row.startsWith('18 mm tape · from printer'), JSON.stringify({ tapeBefore, typed }));

    // "Remove printed labels" and "Clear list" from the Clear menu; undo brings the labels back.
    const menuList = join(jobs, 'Menu.tapetyper');
    writeFileSync(menuList, JSON.stringify({ settings: { tapeMm: 18 }, labels: ['A', 'B', 'C'].map((t, i) => ({ id: `m${i}`, content: { kind: 'text', text: t } })), printed: { m0: 'A' } }));
    await c.evaluate(`__app.openList(${JSON.stringify(menuList)}).then(() => true)`);
    await wait(400);
    const texts = () => c.evaluate(`JSON.stringify(__app.doc().labels.map((l) => l.content.text))`).then(JSON.parse);
    const fromClear = async (label) => {
      await c.evaluate(`document.getElementById('clear').click(), true`);
      await wait(150);
      await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.startsWith(${JSON.stringify(label)})).click(), true`);
      await wait(300);
    };
    await fromClear('Remove printed labels');
    const removed = await texts();
    await fromClear('Clear list');
    const cleared = await texts();
    await c.evaluate(`(__app.undo(), __app.undo(), true)`);
    await wait(300);
    const restored = await texts();
    check('test review: the Clear menu\'s "Remove printed labels (1)" removes the printed one, "Clear list" all; undo brings them back step by step',
      JSON.stringify(removed) === '["B","C"]' && JSON.stringify(cleared) === '[""]' && JSON.stringify(restored) === '["A","B","C"]', JSON.stringify({ removed, cleared, restored }));

    // Export PNG through its save dialog: the strip as a black-and-white PNG, the tape's height.
    const pngOut = join(work, 'export-test.png');
    writeFileSync(dialogFile, pngOut);
    const stripW = await c.evaluate(`__app.stripBitmap().width`);
    await c.evaluate(`document.getElementById('export').click(), true`);
    await wait(900);
    const exp = await toast();
    writeFileSync(dialogFile, '');
    const png = existsSync(pngOut) ? PNG.sync.read(readFileSync(pngOut)) : null;
    const bw = !!png && png.data.every((v, i) => i % 4 === 3 || v === 0 || v === 255);
    check('test review: Export PNG writes the strip through its save dialog: "Exported …", as wide as the strip, 120 dots high, black and white',
      exp.text === `Exported ${pngOut}` && !!png && png.width === stripW && png.height === 120 && bw, JSON.stringify({ exp, w: png?.width, h: png?.height, stripW, bw }));

    // Typing speed (plan section 6, step 8: a keystroke under 8 ms; section 10, item 5: long labels a bit
    // over). Every keystroke makes a text the label never had (select the last letter, type
    // another), so nothing comes from the render cache, as in real typing. Measured 2026-11-22 on
    // this machine, render and drawing: about 4 ms median at 50 mm, 8.5 ms at 150 mm, 17 ms at
    // 350 mm (the packaged app the same). Limits: 50 mm within the budget (median 8 ms, 90th
    // percentile 12 ms); 150 mm "a bit over" (median 12 ms) and never past one 60 Hz frame at the
    // 90th percentile (16 ms).
    const speed = join(jobs, 'Speed.tapetyper');
    writeFileSync(speed, JSON.stringify({ settings: { tapeMm: 18 }, labels: [{ id: 's1', content: { kind: 'text', text: '' } }], printed: {} }));
    await c.evaluate(`__app.openList(${JSON.stringify(speed)}).then(() => true)`);
    await wait(500);
    const typingAt = async (mm) => {
      // A label of about `mm` on 18 mm tape, the caret at its end.
      const w = await c.evaluate(`(() => { const dots = Math.round(${mm} * 180 / 25.4); let t = 'K'; while (__app.cache.get(t).bitmap.width < dots) t += 'abel 12 K';
        __app.type('s1', t, t.length, t.length, false); __app.editor.focus(); return __app.rendered('s1').bitmap.width; })()`);
      await wait(800);
      await c.evaluate(`(window.__times = [], __app.onRender = (t) => window.__times.push(t.raster + t.display), true)`);
      for (const letter of 'abcdefghijklmnopqrstuvwy') {
        await c.press('ArrowLeft', 'ArrowLeft', 37, 8);
        await wait(30);
        await c.type(letter);
        await wait(100);
      }
      const t = JSON.parse(await c.evaluate(`(__app.onRender = null, JSON.stringify(window.__times))`)).sort((a, b) => a - b);
      const q = (p) => t[Math.min(t.length - 1, Math.floor(p * t.length))];
      return { mm: Math.round((w * 25.4) / 180), n: t.length, median: +q(0.5).toFixed(1), p90: +q(0.9).toFixed(1), max: +t[t.length - 1].toFixed(1) };
    };
    const short = await typingAt(50);
    const long = await typingAt(150);
    check(`typing speed, ${short.mm} mm label: ${short.median} ms median, ${short.p90} ms at the 90th percentile (limits 8 and 12 ms)`,
      short.n >= 24 && short.median <= 8 && short.p90 <= 12, JSON.stringify(short));
    check(`typing speed, ${long.mm} mm label: ${long.median} ms median, ${long.p90} ms at the 90th percentile (limits 12 and 16 ms)`,
      long.n >= 24 && long.median <= 12 && long.p90 <= 16, JSON.stringify(long));

    // A big list (robustness review): its saves are sent at most once a second; a change just
    // before switching to another list still reaches its file.
    const big = join(jobs, 'Big.tapetyper');
    writeFileSync(big, JSON.stringify({ settings: { tapeMm: 18 }, labels: Array.from({ length: 1500 }, (_, i) => ({ id: `b${i}`, content: { kind: 'text', text: `Port ${i}` } })), printed: {} }));
    await c.evaluate(`__app.openList(${JSON.stringify(big)}).then(() => true)`);
    await wait(500);
    await c.evaluate(`(__app.type('b0', 'Port 0 changed', 14, 14, false), true)`);
    await c.evaluate(`__app.openList(${JSON.stringify(savedFile)}).then(() => true)`);
    await wait(900);
    check('robustness: in a list of 1500 labels a change made just before opening another list is saved into its file',
      fileTexts(big)[0] === 'Port 0 changed' && (await name()) === 'Saved', JSON.stringify(fileTexts(big).slice(0, 2)));

    // Back to Saved for the rest of check:app.
    await c.evaluate(`__app.openList(${JSON.stringify(savedFile)}).then(() => true)`);
    await wait(700);
  }

  // v0.31.0: a label's own size in the right-click menu.
  {
    const st0 = await c.evaluate(`JSON.stringify(__app.doc().settings)`);
    const id = await c.evaluate(`__app.doc().labels.find((l) => l.content.text === 'First').id`);
    const other = await c.evaluate(`__app.doc().labels.find((l) => l.content.text.trim() && l.content.text !== 'First' && !l.content.text.includes('\\n')).id`);
    const inkH = (lid) => c.evaluate(`(() => { const b = __app.rendered('${lid}').bitmap; let top = -1, bot = -1;
      for (let y = 0; y < b.height; y++) { let ink = false; for (let x = 3; x < b.width - 3; x++) if (b.px[y * b.width + x]) { ink = true; break; } if (ink) { if (top < 0) top = y; bot = y; } }
      return bot - top; })()`);
    const row = () => c.evaluate(`JSON.stringify((() => { const r = [...document.querySelectorAll('.menu .menu-row')].find((x) => x.querySelector('.menu-row-label').textContent === 'Size'); if (!r) return null;
      const b = r.querySelectorAll('.seg-btn'); const v = b[1];
      return { open: !!document.querySelector('.menu'), value: v.textContent, own: !!v.querySelector('.own'), colour: getComputedStyle(v.firstChild).color, weight: getComputedStyle(v.firstChild).fontWeight, dot: v.querySelector('.own') ? getComputedStyle(v.querySelector('.own'), '::after').backgroundColor : null, down: b[0].disabled, up: b[2].disabled, upTip: b[2].title, tip: v.title, size: __app.doc().labels.find((l) => l.id === '${id}').size ?? null }; })())`).then(JSON.parse);
    const h0 = await inkH(id);
    const hOther0 = await inkH(other);
    await c.evaluate(`__app.contextMenu(200, 120, '${id}'), true`);
    await wait(150);
    const r0 = await row();
    const btn = async (i) => { await c.evaluate(`[...document.querySelectorAll('.menu .menu-row')].find((x) => x.querySelector('.menu-row-label').textContent === 'Size').querySelectorAll('.seg-btn')[${i}].click(), true`); await wait(300); };
    await btn(0);
    const r1 = await row();
    await btn(0);
    const r2 = await row();
    const h2 = await inkH(id);
    const hOther2 = await inkH(other);
    check('v0.31 right-click "Size" row under Align: the panel\'s size grey; − gives this label its own size, the menu stays open, the value black bold with a yellow dot',
      r0 && !r0.own && /^Auto · \d+\.\d mm$/.test(r0.value) && r0.size === null && r1.open && r1.own && /^\d+ pt · \d+\.\d mm$/.test(r1.value) && r1.colour === 'rgb(20, 20, 19)' && r1.weight === '600' && r1.dot === 'rgb(245, 197, 24)' && r2.size < r1.size,
      JSON.stringify({ r0, r1, r2 }));
    check('v0.31 the own size changes only that label (smaller letters), the others keep theirs', h2 < h0 && hOther2 === hOther0, JSON.stringify({ h0, h2, hOther0, hOther2 }));
    // A click on the value gives the label back to the panel's size.
    await btn(1);
    const r3 = await row();
    check('v0.31 a click on the value: back to the size of all labels, grey again, the menu still open', r3.open && !r3.own && r3.size === null && (await inkH(id)) === h0, JSON.stringify(r3));
    await c.press('Escape', 'Escape', 27);
    await wait(150);
    // Undo: one step per click (−, −, back).
    await c.evaluate(`__app.undo(), true`);
    await wait(200);
    const u1 = await c.evaluate(`__app.doc().labels.find((l) => l.id === '${id}').size ?? null`);
    await c.evaluate(`__app.undo(), true`);
    await wait(200);
    const u2 = await c.evaluate(`__app.doc().labels.find((l) => l.id === '${id}').size ?? null`);
    check('v0.31 one undo step per click', u1 === r2.size && u2 === r1.size, JSON.stringify({ u1, u2, r1: r1.size, r2: r2.size }));
    // Own formatting: counted by "Clear all formatting (N)", removed by "Clear formatting".
    const n0 = await c.evaluate(`Number(/\\((\\d+)\\)/.exec(document.querySelector('#settings .clear-all').textContent)[1])`);
    await c.evaluate(`(() => { __app.select({ labelId: '${id}', start: 0, end: 0 }); __app.contextMenu(200, 120, '${id}'); [...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Clear formatting').click(); return true; })()`);
    await wait(300);
    const cleared = JSON.parse(await c.evaluate(`JSON.stringify({ size: __app.doc().labels.find((l) => l.id === '${id}').size ?? null, n: Number(/\\((\\d+)\\)/.exec(document.querySelector('#settings .clear-all').textContent)[1]) })`));
    check('v0.31 the own size counts in "Clear all formatting (N)"; "Clear formatting" removes it', cleared.size === null && cleared.n === n0 - 1, JSON.stringify({ n0, ...cleared }));
    // At the largest size + is disabled with its tooltip.
    await c.evaluate(`(() => { __app.setLabelSize('${id}', 400); __app.contextMenu(200, 120, '${id}'); return true; })()`);
    await wait(300);
    const big = await row();
    await c.press('Escape', 'Escape', 27);
    check('v0.31 at the largest size + is disabled: "The capital letters already fill the tape"', big.up && big.upTip === 'The capital letters already fill the tape' && /^\d+ pt/.test(big.value) && parseInt(big.value) < 100, JSON.stringify(big));
    await c.evaluate(`(() => { __app.setLabelSize('${id}', undefined); __app.setSettings(${st0}); return true; })()`);
    await wait(300);
  }

  // v0.28.0: spacing, grey default choices, Size as "− value +".
  {
    const sp = JSON.parse(await c.evaluate(`JSON.stringify({ field: getComputedStyle(document.querySelector('#settings .field:has(select[aria-label="Font"])')).marginBottom,
      line: getComputedStyle(document.querySelectorAll('#settings > .group')[1]).paddingTop, below: getComputedStyle(document.querySelector('#settings > .group')).marginBottom })`));
    check('v0.28 panel spacing: one spacing between rows and above and below the lines', sp.field === sp.line && sp.line === sp.below && parseFloat(sp.field) > 0, JSON.stringify(sp));
    const look = (sel) => c.evaluate(`JSON.stringify((() => { const b = document.querySelector('${sel}'); const cs = getComputedStyle(b);
      return { on: b.classList.contains('on'), dflt: b.classList.contains('dflt'), bg: cs.backgroundColor }; })())`).then(JSON.parse);
    // The accent as the stylesheet defines it, resolved to a colour.
    const accent = await c.evaluate(`(() => { const d = document.createElement('div'); d.style.color = 'var(--accent)'; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; })()`);
    const none = await look('#settings .frame-seg [data-key="none"]');
    await c.evaluate(`document.querySelector('#settings .frame-seg [data-key="thin"]').click(), true`);
    await wait(300);
    const thin = await look('#settings .frame-seg [data-key="thin"]');
    await c.evaluate(`__app.undo(), true`);
    await wait(300);
    check('v0.37 a chosen segment is in the accent, the default (no frame) too, like another choice (Thin); no grey default look',
      none.on && !none.dflt && none.bg === accent && thin.on && !thin.dflt && thin.bg === accent, JSON.stringify({ none, thin }));
    const id = await c.evaluate(`__app.doc().labels[0].id`);
    const menuRow = () => c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-row .seg-btn[data-key]')].map((b) => b.dataset.key + (b.classList.contains('on') ? (b.classList.contains('dflt') ? '=' : '*') : '') + (b.disabled ? '-' : '')))`).then(JSON.parse);
    await c.evaluate(`__app.contextMenu(200, 120, '${id}'), true`);
    await wait(150);
    const follows = await menuRow();
    await c.press('Escape', 'Escape', 27);
    await c.evaluate(`(() => { __app.alignLabel('${id}', 'left'); return true; })()`);
    await c.evaluate(`__app.contextMenu(200, 120, '${id}'), true`);
    await wait(150);
    const ownRow = await menuRow();
    await c.press('Escape', 'Escape', 27);
    await c.evaluate(`__app.undo(), true`);
    await wait(200);
    const plain = (row) => JSON.stringify(row.map((k) => k.replace(/-$/, '')));
    check('v0.37 right-click Align row: the list alignment and an own one are marked alike (no grey default look)',
      plain(follows) === '["left","center*","right"]' && plain(ownRow) === '["left*","center","right"]', JSON.stringify({ follows, ownRow }));

    // Size: from Auto, − goes one step below Auto's size and + one above; one undo step each.
    const sizeNow = () => c.evaluate(`JSON.stringify({ size: __app.doc().settings.size, text: document.querySelector('#settings .size-value').textContent,
      down: document.querySelector('#settings .size-seg .seg-btn:first-child').disabled, up: document.querySelector('#settings .size-seg .seg-btn:last-child').disabled,
      upTip: document.querySelector('#settings .size-seg .seg-btn:last-child').title, focus: document.activeElement.id })`).then(JSON.parse);
    const click = async (which) => { await c.evaluate(`document.querySelector('#settings .size-seg .seg-btn:${which}-child').click(), true`); await wait(300); };
    const a0 = await sizeNow();
    await click('first');
    const m1 = await sizeNow();
    await c.evaluate(`__app.undo(), true`);
    await wait(300);
    await click('last');
    const p1 = await sizeNow();
    await click('last');
    const p2 = await sizeNow();
    check('v0.28 Size from Auto: − one step below, + one step above, then the next; the value "N pt · N mm"; the focus back in the label',
      a0.size.mode === 'auto' && m1.size.mode === 'manual' && p1.size.mode === 'manual' && m1.size.pt < p1.size.pt && p2.size.pt > p1.size.pt
      && /^\d+ pt · \d+\.\d mm$/.test(p1.text) && p1.focus === 'hidden-input', JSON.stringify({ a0, m1, p1, p2 }));
    await c.evaluate(`__app.undo(), true`);
    await wait(200);
    check('v0.28 one undo step per click', JSON.stringify((await sizeNow()).size) === JSON.stringify(p1.size));
    // The largest: a size above it is lowered; + disabled with its tooltip; the capitals centred.
    await c.evaluate(`(() => { const s = __app.doc().settings; __app.setSettings({ ...s, size: { mode: 'manual', pt: 400 } }); return true; })()`);
    await wait(500);
    const big = await sizeNow();
    await click('first');
    const below = await sizeNow();
    await click('last');
    const H = await c.evaluate(`(() => { const l = __app.doc().labels.find((x) => x.content.text === 'First'); const b = __app.rendered(l.id).bitmap; let top = -1, bot = -1;
      for (let y = 0; y < b.height; y++) { let ink = false; for (let x = 3; x < b.width - 3; x++) if (b.px[y * b.width + x]) { ink = true; break; } if (ink) { if (top < 0) top = y; bot = y; } }
      return JSON.stringify({ top, bot, h: b.height }); })()`).then(JSON.parse);
    check('v0.28 a size above the largest is lowered to it; + disabled "The capital letters already fill the tape"; − goes one step down',
      big.size.mode === 'manual' && big.size.pt < 100 && big.up && big.upTip === 'The capital letters already fill the tape' && !big.down && below.size.pt < big.size.pt && !below.up,
      JSON.stringify({ big, below }));
    check('v0.28 at the largest size the capital letters stand centred in the printable height (within 2 dots)',
      H.top >= 0 && Math.abs(H.top - (H.h - 1 - H.bot)) <= 2, JSON.stringify(H));
    // The value's menu: opens downward under it, Auto and Fit two lines, none checked for a pt size.
    await c.evaluate(`document.querySelector('#settings .size-value').click(), true`);
    await wait(150);
    const menu = JSON.parse(await c.evaluate(`JSON.stringify((() => { const m = document.querySelector('.menu'); const v = document.querySelector('#settings .size-value').getBoundingClientRect(); const r = m.getBoundingClientRect();
      return { items: [...m.querySelectorAll('.menu-item')].map((b) => b.textContent + (b.classList.contains('checked') ? '*' : '')), below: r.top >= v.bottom, inside: r.right <= innerWidth }; })())`));
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent === 'Auto').click(), true`);
    await wait(300);
    const back = await sizeNow();
    check('v0.28 the value opens a menu downward with Auto and Fit two lines; Auto returns from a pt size, the focus in the label',
      JSON.stringify(menu.items) === '["Auto","Fit two lines"]' && menu.below && menu.inside && back.size.mode === 'auto' && back.focus === 'hidden-input', JSON.stringify({ menu, back }));
  }

  writeFileSync(fakeConfig, JSON.stringify({ mode: 'absent', delayMs: 200, tapeMm: 18 }));
  await c.evaluate(`document.getElementById('printer').click(), true`);
  await until((s) => s.printer.startsWith('Printer not found'));
  const ir = JSON.parse(await c.evaluate(`JSON.stringify(document.getElementById('printer-info').getBoundingClientRect())`));
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ir.left + ir.width / 2, y: ir.top + ir.height / 2, buttons: 0 });
  await wait(200);
  const absent = JSON.parse(await c.evaluate(`JSON.stringify({ status: document.getElementById('status').textContent,
    tip: document.getElementById('printer-tip').hidden ? '' : document.getElementById('printer-tip').textContent })`));
  check('printer not found: short status, driver hint on hovering the info icon',
    absent.status === 'Printer not found. Check USB and power.' && absent.tip.includes('install with the Zadig tool'), JSON.stringify(absent));
  // v0.35.3: ptouch.exe cannot start without the Visual C++ runtime: the status says what to
  // install, in one line of the bar, with Microsoft's link in the tooltip.
  writeFileSync(fakeConfig, JSON.stringify({ mode: 'noruntime', delayMs: 200, tapeMm: 18 }));
  await c.evaluate(`document.getElementById('printer').click(), true`);
  await until((s) => s.printer.includes('could not start'));
  const noRt = JSON.parse(await c.evaluate(`JSON.stringify((() => { const st = document.getElementById('status'); const b = document.getElementById('printer');
    const bar = st.closest('footer, #bar') ?? st.parentElement; const r = st.getBoundingClientRect();
    return { status: st.textContent, tip: b.title, oneLine: r.height < 24, inside: r.right <= innerWidth, h: r.height, print: document.querySelector('button.primary').getBoundingClientRect().left >= r.right }; })())`));
  check('v0.35.3 no Visual C++ runtime: "could not start: install the Microsoft Visual C++ Redistributable", link in the tooltip, one line',
    noRt.status.includes('could not start: install the Microsoft Visual C++ Redistributable') && noRt.tip.includes('learn.microsoft.com') && noRt.oneLine && noRt.inside, JSON.stringify(noRt));
  // v0.36.2: a printer at 360 dpi (three old models) is not used: the status says why.
  writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 18, dpi: 360 }));
  await c.evaluate(`document.getElementById('printer').click(), true`);
  await until((s) => s.printer.includes('dpi'));
  const dpi = JSON.parse(await c.evaluate(`JSON.stringify({ status: document.getElementById('status').textContent, print: document.getElementById('print').disabled })`));
  check('v0.36.2 a 360 dpi printer: "prints at 360 dpi; TapeTyper works with 180 dpi printers only", Print disabled',
    dpi.status.includes('PT-D410 prints at 360 dpi; TapeTyper works with 180 dpi printers only.') && dpi.print, JSON.stringify(dpi));
  // v0.37.0: the keyboard on Tape and in the menus (Tape, the list menu, the right-click menu).
  {
    await c.evaluate(`(() => { const s = __app.doc().settings; __app.setSettings({ ...s, tapeMm: 18 }); return true; })()`);
    await wait(300);
    const key = async (k, code, vk, mods = 0, text) => {
      await c.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
      await wait(150);
    };
    const kb = () => c.evaluate(`JSON.stringify({ tape: __app.doc().settings.tapeMm, shown: document.querySelector('#settings button[aria-label="Tape width"]').textContent,
      focus: document.activeElement.id || document.activeElement.getAttribute('aria-label') || document.activeElement.textContent, menu: !!document.querySelector('.menu') })`).then(JSON.parse);
    await c.evaluate(`document.querySelector('#settings button[aria-label="Tape width"]').focus(), true`);
    await key('ArrowDown', 'ArrowDown', 40);
    const down = await kb();
    await key('ArrowUp', 'ArrowUp', 38);
    const up = await kb();
    check('v0.37 ↓ and ↑ on the closed Tape change it at once (18 → 24 → 18 mm), no menu, the focus stays on it',
      down.tape === 24 && down.shown === '24 mm tape' && !down.menu && down.focus === 'Tape width' && up.tape === 18 && !up.menu && up.focus === 'Tape width', JSON.stringify({ down, up }));
    await key('ArrowDown', 'ArrowDown', 40, 1); // Alt+↓
    const open = await kb();
    await key('ArrowDown', 'ArrowDown', 40);
    const next = await kb();
    await key('Enter', 'Enter', 13, 0, '\r');
    const picked = await kb();
    check('v0.37 Alt+↓ opens the Tape menu on the current tape, ↓ moves to the next, Enter picks it and the focus goes back to the label',
      open.menu && open.focus === '18 mm tape' && next.focus === '24 mm tape' && !picked.menu && picked.tape === 24 && picked.focus === 'hidden-input', JSON.stringify({ open, next, picked }));
    // The list menu from the keyboard: Enter on the list's name opens it on the open list.
    await c.evaluate(`document.querySelector('#settings .list-btn').focus(), true`);
    await key('Enter', 'Enter', 13, 0, '\r');
    const lmOpen = await kb();
    const lmChecked = await c.evaluate(`document.querySelector('.menu .menu-item.checked')?.textContent ?? null`);
    await key('End', 'End', 35);
    const lmEnd = await kb();
    await key('Escape', 'Escape', 27);
    const lmClosed = await kb();
    check('v0.37 the list menu from the keyboard: Enter opens it on the open list (checked), End goes to "Import list…", Escape closes it, the focus back on the label',
      lmOpen.menu && lmChecked !== null && lmOpen.focus === lmChecked && lmEnd.focus === 'Import list…' && !lmClosed.menu && lmClosed.focus === 'hidden-input', JSON.stringify({ lmOpen, lmChecked, lmEnd, lmClosed }));
    // Font (native): ↓ on the closed list changes the font and keeps the focus there.
    const fontState = () => c.evaluate(`JSON.stringify({ font: __app.doc().settings.font.family + '|' + __app.doc().settings.font.weight, focus: document.activeElement.getAttribute('aria-label') || document.activeElement.id })`).then(JSON.parse);
    await c.evaluate(`document.querySelector('#settings select[aria-label="Font"]').focus(), true`);
    const f0 = await fontState();
    await key('ArrowDown', 'ArrowDown', 40);
    await wait(300);
    const f1 = await fontState();
    await key('ArrowUp', 'ArrowUp', 38);
    await wait(300);
    const f2 = await fontState();
    check('v0.37 ↓ and ↑ on the closed Font list change the font and keep the focus on it (before: back to the label after each key)',
      f1.font !== f0.font && f1.focus === 'Font' && f2.font === f0.font && f2.focus === 'Font', JSON.stringify({ f0, f1, f2 }));
    // Size: ↑ larger, ↓ smaller, the focus stays on the value; Alt+↓ opens its menu.
    const sizeState = () => c.evaluate(`JSON.stringify({ size: __app.doc().settings.size, focus: document.activeElement.classList.contains('size-value'), menu: !!document.querySelector('.menu'),
      on: document.activeElement.closest('.menu') ? document.activeElement.textContent : null })`).then(JSON.parse);
    await c.evaluate(`(() => { const s = __app.doc().settings; __app.setSettings({ ...s, size: { mode: 'manual', pt: 20 } }); document.querySelector('#settings .size-value').focus(); return true; })()`);
    await wait(300);
    await key('ArrowUp', 'ArrowUp', 38);
    const s1 = await sizeState();
    await key('ArrowDown', 'ArrowDown', 40);
    await key('ArrowDown', 'ArrowDown', 40);
    const s2 = await sizeState();
    await key('ArrowDown', 'ArrowDown', 40, 1);
    const s3 = await sizeState();
    await key('Escape', 'Escape', 27);
    check('v0.37 Size from the keyboard: ↑ larger, ↓ smaller, the focus stays on the value; Alt+↓ opens its menu on its first entry',
      s1.size.pt > 20 && s1.focus && !s1.menu && s2.size.pt < 20 && s2.focus && s3.menu && s3.on === 'Auto', JSON.stringify({ s1, s2, s3 }));
    // The list's name: ↓ opens the list menu, as Enter does.
    await c.evaluate(`document.querySelector('#settings .list-btn').focus(), true`);
    await key('ArrowDown', 'ArrowDown', 40);
    const ln = await kb();
    await key('Escape', 'Escape', 27);
    check('v0.37 ↓ on the list’s name opens the list menu on the open list', ln.menu && ln.focus === lmChecked, JSON.stringify({ ln, lmChecked }));
    // A menu opened with the mouse: the first ↓ takes the focus into it, Tab closes it.
    await c.evaluate(`(() => { __app.editor.focus(); __app.contextMenu(200, 120, __app.doc().labels[0].id); return true; })()`);
    await wait(200);
    await key('ArrowDown', 'ArrowDown', 40);
    const rc = await c.evaluate(`JSON.stringify({ inMenu: !!document.activeElement.closest('.menu'), text: document.activeElement.textContent })`).then(JSON.parse);
    await key('Tab', 'Tab', 9);
    const rcClosed = await kb();
    check('v0.37 right-click menu: ↓ takes the focus to its first entry; Tab closes it, the focus back on the label',
      rc.inMenu && rc.text.length > 0 && !rcClosed.menu && rcClosed.focus === 'hidden-input', JSON.stringify({ rc, rcClosed }));
  }
  // v0.28.0: a narrower tape chosen in the panel lowers a size too large for it, one undo step.
  {
    await c.evaluate(`(() => { const s = __app.doc().settings; __app.setSettings({ ...s, tapeMm: 18, size: { mode: 'manual', pt: 40 } }); return true; })()`);
    await wait(300);
    const tapeText = await c.evaluate(`document.querySelector('#settings button[aria-label="Tape width"]').textContent`);
    // v0.37.0: Tape opens the app's own menu under it, every tape width, the current one checked;
    // the closed control looks like the Font dropdown (which stays native).
    await c.evaluate(`document.querySelector('#settings button[aria-label="Tape width"]').click(), true`);
    await wait(150);
    const tm = JSON.parse(await c.evaluate(`JSON.stringify((() => { const b = document.querySelector('#settings button[aria-label="Tape width"]'); const f = document.querySelector('#settings select[aria-label="Font"]');
      const m = document.querySelector('.menu'); const br = b.getBoundingClientRect(); const mr = m ? m.getBoundingClientRect() : null; const bs = getComputedStyle(b); const fs = getComputedStyle(f);
      return { items: m ? [...m.querySelectorAll('.menu-item')].map((e) => e.textContent + (e.classList.contains('checked') ? '*' : '')) : null,
        below: mr ? mr.top >= br.bottom && Math.abs(mr.left - br.left) <= 1 && mr.width >= br.width - 0.5 : false,
        look: ['height', 'borderTopColor', 'backgroundColor', 'backgroundImage', 'borderRadius', 'fontSize'].every((k) => bs[k] === fs[k]),
        fontNative: f.tagName === 'SELECT' }; })())`));
    await c.press('Escape', 'Escape', 27);
    await wait(150);
    const tmClosed = await c.evaluate(`!document.querySelector('.menu')`);
    check('v0.37 Tape opens its own menu under it (3.5 to 24 mm tape, 18 checked); the closed control looks like Font; Font stays native; Escape closes it',
      JSON.stringify(tm.items) === '["3.5 mm tape","6 mm tape","9 mm tape","12 mm tape","18 mm tape*","24 mm tape"]' && tm.below && tm.look && tm.fontNative && tmClosed, JSON.stringify({ tm, tmClosed }));
    await pickFromPanel('Tape width', '6 mm tape');
    await wait(400);
    const narrow = await c.evaluate(`JSON.stringify(__app.doc().settings.size)`).then(JSON.parse);
    // v0.29.0 on 6 mm tape: the edges are about a third of the printed part (0.74 mm a side).
    const six = JSON.parse(await c.evaluate(`JSON.stringify((() => { const cv = document.querySelector('#list canvas.label'); const cs = getComputedStyle(cv); const r = cv.getBoundingClientRect();
      return { dev: Math.round(r.height * devicePixelRatio), edge: Math.round(parseFloat(cs.paddingTop) * devicePixelRatio) }; })())`));
    const R6 = six.dev - 2 * six.edge;
    // v0.29.1: the selection pop-up stands above the whole tape, its white edge included.
    {
      const pid = await c.evaluate(`__app.doc().labels.find((l, i) => i >= 2 && l.content.text.trim().length > 2).id`);
      await c.evaluate(`(() => { const l = document.getElementById('list'); l.scrollTop = Math.max(0, __app.view.cssY(__app.view.indexOfId('${pid}'), 0) - 150); l.scrollLeft = 0; __app.select({ labelId: '${pid}', start: 0, end: 2 }); __app.editor.focus(); return true; })()`);
      await wait(400);
      const pp = JSON.parse(await c.evaluate(`JSON.stringify((() => { const p = document.querySelector('.sel-popup').getBoundingClientRect(); const cv = document.querySelector('canvas.label[data-id="${pid}"]').getBoundingClientRect();
        return { shown: !document.querySelector('.sel-popup').hidden, popBottom: p.bottom, tapeTop: cv.top }; })())`));
      check('v0.29.1 on 6 mm tape the selection pop-up stands above the whole tape (its upper white edge free)', pp.shown && pp.popBottom <= pp.tapeTop - 2, JSON.stringify(pp));
      await c.evaluate(`(() => { __app.select({ labelId: '${pid}', start: 0, end: 0 }); return true; })()`);
    }
    check('v0.29 6 mm tape: edges of (42.52 - 32) / 2 dots a side, rows about a third taller than the printed part',
      six.edge === Math.round(((6 * 180 / 25.4 - 32) / 2) * (R6 / 32)) && six.dev / R6 > 1.28 && six.dev / R6 < 1.38, JSON.stringify({ ...six, R6 }));
    await c.evaluate(`__app.undo(), true`);
    await wait(300);
    const undone = await c.evaluate(`JSON.stringify([__app.doc().settings.tapeMm, __app.doc().settings.size])`);
    check('v0.28 the tape dropdown reads "18 mm tape"; 6 mm tape lowers 40 pt to the largest for it; one undo brings both back',
      tapeText === '18 mm tape' && narrow.mode === 'manual' && narrow.pt >= 14 && narrow.pt <= 20 && undone === '[18,{"mode":"manual","pt":40}]', JSON.stringify({ tapeText, narrow, undone }));
  }

  // v0.37.0: every chosen segment is yellow; Align is disabled while it would change nothing.
  {
    const accent = 'rgb(245, 197, 24)';
    // A ready printer with the lists' tape, so Print can be enabled (the check before left a 360 dpi one).
    writeFileSync(fakeConfig, JSON.stringify({ mode: 'ok', delayMs: 200, tapeMm: 12 }));
    await c.evaluate(`document.getElementById('printer').click(), true`);
    await until((s) => s.printer.includes('12 mm'));
    // Each list its own file: opening the list that is already open does not reload it.
    let lists = 0;
    const open = async (labels, settings = {}) => {
      const f = join(jobs, `Align${++lists}.tapetyper`);
      writeFileSync(f, JSON.stringify({ settings: { tapeMm: 12, ...settings }, labels: labels.map((text, i) => ({ id: `a${i + 1}`, content: { kind: 'text', text } })), printed: {} }));
      await c.evaluate(`__app.openList(${JSON.stringify(f)}).then(() => true)`);
      await wait(300);
      // Render the new list's rows now: a label not rendered yet counts as one Align changes,
      // and a window behind others gets its background-rendering timers throttled (two runs
      // waited over 5 s). refresh() renders the visible rows at once.
      await c.evaluate(`__app.refresh(), true`);
      await wait(200);
    };
    const look = () => c.evaluate(`JSON.stringify((() => { const seg = document.querySelector('#settings .align-seg'); const ctr = seg.querySelector('[data-align="center"]');
      return { off: [...seg.querySelectorAll('.seg-btn')].map((b) => b.disabled), on: ctr.classList.contains('on'), bg: getComputedStyle(ctr).backgroundColor,
        tip: ctr.title, top: Math.round(seg.getBoundingClientRect().top), h: Math.round(seg.getBoundingClientRect().height) }; })())`).then(JSON.parse);
    // Everything visible with the accent as its background (pseudo-elements left out).
    const yellow = () => c.evaluate(`JSON.stringify([...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && getComputedStyle(e).backgroundColor === '${accent}')
      .map((e) => e.id || e.className || e.tagName))`).then(JSON.parse);
    const toast = () => c.evaluate(`document.getElementById('toast').hidden ? '' : document.querySelector('#toast .toast-text').textContent`);
    const typeIn = (id, text) => c.evaluate(`(() => { __app.type('${id}', ${JSON.stringify(text)}, ${text.length}, ${text.length}, false); return true; })()`).then(() => wait(400));

    await open(['']);
    const fresh = await look();
    const freshYellow = await yellow();
    await typeIn('a1', 'Kitchen');
    const typedYellow = await yellow();
    check('v0.37 an empty list: Align disabled with Centre faintly marked, nothing filled yellow (Print is disabled); with one label only Print is',
      fresh.off.every(Boolean) && fresh.on && fresh.bg !== accent && freshYellow.length === 0 && typedYellow.includes('print') && typedYellow.every((e) => e === 'print' || e === 'print-menu'),
      JSON.stringify({ fresh, freshYellow, typedYellow }));

    await open(['Garage shelf left', 'Cables and chargers']);
    const long = await look();
    check('v0.37 Length Auto, only one-line labels longer than 10 mm: Align disabled; its tooltip says when it takes effect',
      long.off.every(Boolean) && long.tip === 'Takes effect when labels are longer than their text (Length) or have two lines.', JSON.stringify(long));
    // A picture dropped from the cache (past 64 MB, code review): unknown counts as alignable.
    const dropped = await c.evaluate(`(() => { const m = __app.cache.map; const k = [...m.keys()].find((x) => m.get(x).text === 'Cables and chargers'); m.delete(k); __app.updateBar(); return !!k; })()`);
    const evicted = await look();
    await c.evaluate(`__app.refresh(), true`);
    await wait(300);
    const rerendered = await look();
    check('v0.37 a label whose picture was dropped from the render cache counts as one Align changes (enabled); rendered again, Align is disabled again',
      dropped && !evicted.off.some(Boolean) && rerendered.off.every(Boolean), JSON.stringify({ dropped, evicted: evicted.off, rerendered: rerendered.off }));
    await typeIn('a2', 'A');
    const short = await look();
    await typeIn('a2', 'Cables\nand chargers');
    const two = await look();
    await typeIn('a2', 'Cables and chargers');
    const back = await look();
    await c.evaluate(`(() => { __app.setSettings({ ...__app.doc().settings, length: { mode: 'fixed', mm: 20 } }); return true; })()`);
    await wait(400);
    const fixedShort = await look();
    await c.evaluate(`(() => { __app.setSettings({ ...__app.doc().settings, length: { mode: 'fixed', mm: 200 } }); return true; })()`);
    await wait(400);
    const fixedLong = await look();
    const states = { short, two, back, fixedShort, fixedLong };
    check('v0.37 Align takes effect for a label at the 10 mm minimum, two lines of different width, or Fixed longer than the labels (Centre then yellow); not for Fixed shorter than them',
      !short.off.some(Boolean) && !two.off.some(Boolean) && back.off.every(Boolean) && fixedShort.off.every(Boolean) && !fixedLong.off.some(Boolean) && fixedLong.bg === accent
        && fixedLong.tip === 'Centre (all labels)\nTakes effect when labels are longer than their text (Length) or have two lines.', JSON.stringify(states));
    check('v0.37 disabling and enabling Align moves nothing in the panel',
      Object.values(states).every((v) => v.top === long.top && v.h === long.h), JSON.stringify(Object.fromEntries(Object.entries(states).map(([k, v]) => [k, [v.top, v.h]]))));

    // The right-click row and Ctrl+L / E / R follow the same rule for their label.
    await c.evaluate(`(() => { __app.setSettings({ ...__app.doc().settings, length: { mode: 'auto' } }); return true; })()`);
    await typeIn('a1', 'A');
    const row = async (id) => {
      await c.evaluate(`__app.contextMenu(200, 120, '${id}'), true`);
      await wait(150);
      const r = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-row .seg-btn[data-key]')].map((b) => ({ off: b.disabled, tip: b.title })))`));
      await c.press('Escape', 'Escape', 27);
      await wait(100);
      return r;
    };
    const rowLong = await row('a2');
    const rowShort = await row('a1');
    check('v0.37 right-click Align row: disabled for a label it would not change, with the reason as tooltip; enabled for a short one',
      rowLong.every((b) => b.off && b.tip === 'Takes effect when the label is longer than its text (Length) or has two lines.') && rowShort.every((b) => !b.off) && rowShort[0].tip === 'Align left (Ctrl+L)',
      JSON.stringify({ rowLong, rowShort }));
    await c.evaluate(`(() => { __app.select({ labelId: 'a2', start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
    await wait(150);
    await c.press('l', 'KeyL', 76, 2);
    await wait(200);
    const first = JSON.parse(await c.evaluate(`JSON.stringify({ align: __app.doc().labels[1].align ?? null })`));
    const firstMsg = await toast();
    await c.evaluate(`__app.bar.clearResult(), true`);
    await c.press('r', 'KeyR', 82, 2);
    await wait(200);
    const secondMsg = await toast();
    const second = await c.evaluate(`__app.doc().labels[1].align ?? null`);
    await c.evaluate(`(() => { __app.select({ labelId: 'a1', start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
    await wait(150);
    await c.press('r', 'KeyR', 82, 2);
    await wait(200);
    const shortAlign = await c.evaluate(`__app.doc().labels[0].align ?? null`);
    check('v0.37 Ctrl+L / Ctrl+R on a label Align would not change: no change; the first press says why, the next one stays quiet; on a short label it works',
      first.align === null && second === null && firstMsg === 'Align changes nothing here. It takes effect when the label is longer than its text (Length) or has two lines.'
        && secondMsg === '' && shortAlign === 'right', JSON.stringify({ first, firstMsg, secondMsg, second, shortAlign }));
  }

  // v0.37.0: Ctrl+N makes a new list (the save dialog names it), Ctrl+P prints as the Print button does.
  {
    const st = () => c.evaluate(STATE).then(JSON.parse);
    const doc = () => c.evaluate(`JSON.stringify({ name: __app.list.name, texts: __app.doc().labels.map((l) => l.content.text), spacing: __app.doc().settings.letterSpacing,
      recent: __app.recent.map((r) => r.name), printed: Object.keys(__app.printed).length })`).then(JSON.parse);
    const from = join(jobs, 'Before new.tapetyper');
    writeFileSync(from, JSON.stringify({ settings: { tapeMm: 12, letterSpacing: 'wide' }, labels: [{ id: 'b1', content: { kind: 'text', text: 'Kitchen' } }, { id: 'b2', content: { kind: 'text', text: 'Garage' } }], printed: {} }));
    await c.evaluate(`__app.openList(${JSON.stringify(from)}).then(() => true)`);
    await wait(500);
    await c.evaluate(`(() => { __app.select({ labelId: 'b1', start: 0, end: 0 }); __app.editor.focus(); return true; })()`);
    await wait(100);
    // Ctrl+P: prints what the Print button offers (both labels, new).
    const printLabel = (await st()).print;
    await c.press('p', 'KeyP', 80, 2);
    const printed = await until((s) => s.status.startsWith('Printed'));
    const afterPrint = await doc();
    check('v0.37 Ctrl+P prints what the Print button offers ("Print 2"): "Printed 2 labels", both marked',
      printLabel === 'Print 2' && printed.status.startsWith('Printed 2 labels') && afterPrint.printed === 2, JSON.stringify({ printLabel, status: printed.status, afterPrint }));
    // Ctrl+N, the dialog cancelled: nothing changes.
    writeFileSync(dialogFile, '');
    await c.press('n', 'KeyN', 78, 2);
    await wait(500);
    const kept = await doc();
    // Ctrl+N with a name: an empty list with this list's settings, opened; the list before unchanged.
    writeFileSync(dialogFile, join(jobs, 'Fresh'));
    await c.evaluate(`__app.editor.focus(), true`);
    await c.press('n', 'KeyN', 78, 2);
    await wait(800);
    const fresh = await doc();
    const freshFile = JSON.parse(readFileSync(join(jobs, 'Fresh.tapetyper'), 'utf8'));
    const beforeFile = JSON.parse(readFileSync(from, 'utf8'));
    writeFileSync(dialogFile, '');
    check('v0.37 Ctrl+N: cancelled nothing changes; named "Fresh" an empty list with the same settings opens, first in the recent lists; the list before keeps its labels',
      kept.name === 'Before new' && fresh.name === 'Fresh' && JSON.stringify(fresh.texts) === '[""]' && fresh.spacing === 'wide' && fresh.recent[0] === 'Fresh'
        && freshFile.labels.length === 0 && freshFile.settings.letterSpacing === 'wide' && JSON.stringify(beforeFile.labels.map((l) => l.content.text)) === '["Kitchen","Garage"]',
      JSON.stringify({ kept: kept.name, fresh, freshLabels: freshFile.labels.length }));
    // Ctrl+P on the empty new list: Print is disabled, so nothing happens.
    await c.evaluate(`__app.bar.clearResult(), true`);
    const offBefore = await c.evaluate(`document.getElementById('print').disabled`);
    await c.press('p', 'KeyP', 80, 2);
    await wait(600);
    const quiet = await st();
    check('v0.37 Ctrl+P while Print is disabled (an empty list): nothing happens', offBefore === true && quiet.status === '', JSON.stringify({ offBefore, status: quiet.status }));
  }

  // v0.37.0: everything printed. Print is disabled ("All printed"), its menu is not; the first
  // Ctrl+P says why; the first list setting changed with printed labels says how to reprint.
  {
    const texts = Array.from({ length: 12 }, (_, i) => `Shelf ${i + 1}`);
    const done = join(jobs, 'All printed.tapetyper');
    writeFileSync(done, JSON.stringify({ settings: { tapeMm: 12 }, labels: texts.map((t, i) => ({ id: `a${i}`, content: { kind: 'text', text: t } })),
      printed: Object.fromEntries(texts.map((t, i) => [`a${i}`, t])) }));
    await c.evaluate(`__app.openList(${JSON.stringify(done)}).then(() => true)`);
    await c.evaluate(`(__app.refresh(), __app.bar.clearResult(), __app.editor.focus(), true)`);
    await wait(500);
    const bar = () => c.evaluate(`JSON.stringify({ label: document.getElementById('print').textContent, off: document.getElementById('print').disabled,
      menuOff: document.getElementById('print-menu').disabled, menuBg: getComputedStyle(document.getElementById('print-menu')).backgroundColor,
      tip: document.getElementById('print').title, summary: document.getElementById('summary').textContent })`).then(JSON.parse);
    const b1 = await bar();
    check('v0.37 everything printed: Print reads "All printed", disabled, its tooltip says how to print again; the arrow stays enabled and yellow; "12 printed · 0.xx m"',
      b1.label === 'All printed' && b1.off && !b1.menuOff && b1.menuBg === 'rgb(245, 197, 24)' && b1.tip.startsWith('Everything is printed. To print again:')
        && /\b12 printed · 0\.\d\d m$/.test(b1.summary), JSON.stringify(b1));
    await c.press('p', 'KeyP', 80, 2);
    await wait(600);
    const m1 = (await state()).status;
    await c.evaluate(`(__app.bar.clearResult(), __app.editor.focus(), true)`);
    await c.press('p', 'KeyP', 80, 2);
    await wait(600);
    const m2 = (await state()).status;
    check('v0.37 Ctrl+P with everything printed prints nothing; the first press says why, the next one stays quiet',
      m1.startsWith('Everything is printed. To print again, use the arrow next to Print') && m2 === '', JSON.stringify({ m1, m2 }));
    await c.evaluate(`document.getElementById('print-menu').click(), true`);
    await wait(200);
    const items = JSON.parse(await c.evaluate(`JSON.stringify([...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent + (b.disabled ? '-' : '')))`));
    await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')][0].click(), true`);
    const s3 = await until((s) => s.status.startsWith('Printed'));
    check('v0.37 the arrow opens the Print menu; "Print all · 12 labels" prints them again without a question (under 2 m)',
      items[0] === 'Print all · 12 labels' && s3.status.startsWith('Printed 12 labels'), JSON.stringify({ items, status: s3.status }));
    // A list setting changed while labels are printed: the first time, how to print them with it.
    // Once per session: earlier checks changed settings with printed labels, so start afresh.
    await c.evaluate(`(__app.settingsToldWhy = false, __app.bar.clearResult(), __app.setSettings({ ...__app.doc().settings, letterSpacing: 'wide' }), true)`);
    await wait(300);
    const m4 = (await state()).status;
    const b4 = await bar();
    await c.evaluate(`(__app.setSettings({ ...__app.doc().settings, letterSpacing: 'normal' }), true)`);
    await wait(300);
    const m5 = (await state()).status;
    check('v0.37 a list setting changed with printed labels: marks kept (still "All printed"); the first change says to use Print all, the next stays quiet',
      m4 === 'Printed labels keep their checkmarks. To print them with this change, use Print all (the arrow next to Print).' && b4.label === 'All printed' && m5 === '',
      JSON.stringify({ m4, m5, label: b4.label }));
    // A new label: "Print 1 new" again.
    await c.evaluate(`(__app.select({ labelId: 'a11', start: 8, end: 8 }), __app.editor.focus(), true)`);
    await c.press('Enter', 'Enter', 13);
    await c.type('Shelf 13');
    await wait(300);
    const b6 = await bar();
    check('v0.37 a new label after everything was printed: "Print 1 new", enabled', b6.label === 'Print 1 new' && !b6.off, JSON.stringify(b6));
  }

  // v0.37.0: the question before printing more than 2 m. Escape cancels, Enter prints (also with
  // the focus on the checkbox, which it leaves unticked); ticked, the next long print goes without it.
  {
    const asking = async () => JSON.parse(await c.evaluate(`JSON.stringify((() => { const d = document.querySelector('.ask-dialog');
      return d && !d.hidden ? { title: d.querySelector('h2').textContent, text: d.querySelector('.ask-text').textContent, focus: document.activeElement.textContent, modal: __app.modal } : null; })())`));
    const untilAsk = async () => { for (let t = 0; t < 8000; t += 100) { const a = await asking(); if (a) return a; await wait(100); } return null; };
    const printAll = async () => {
      await c.evaluate(`document.getElementById('print-menu').click(), true`);
      await wait(200);
      await c.evaluate(`[...document.querySelectorAll('.menu .menu-item')][0].click(), true`);
    };
    const texts = Array.from({ length: 12 }, (_, i) => `Shelf ${i + 1}`);
    const long = join(jobs, 'Ask long.tapetyper');
    writeFileSync(long, JSON.stringify({ settings: { tapeMm: 12 }, labels: texts.map((t, i) => ({ id: `l${i}`, copies: 10, content: { kind: 'text', text: t } })), printed: {} }));
    await c.evaluate(`__app.openList(${JSON.stringify(long)}).then(() => true)`);
    await c.evaluate(`(__app.refresh(), __app.bar.clearResult(), __app.editor.focus(), true)`);
    await wait(500);
    await c.press('p', 'KeyP', 80, 2);
    const q1 = await untilAsk();
    await c.press('Escape', 'Escape', 27);
    await wait(700);
    const s1 = await state();
    check('v0.37 more than 2 m asks "Print N m of tape?" with "120 labels. TapeTyper asks before printing more than 2 m."; Print has the focus; Escape prints nothing',
      /^Print \d+\.\d\d m of tape\?$/.test(q1?.title ?? '') && q1.text === '120 labels. TapeTyper asks before printing more than 2 m.' && q1.focus === 'Print' && q1.modal === true
        && (await asking()) === null && !s1.status.startsWith('Printed'), JSON.stringify({ q1, status: s1.status }));
    await c.evaluate(`__app.editor.focus(), true`);
    await c.press('p', 'KeyP', 80, 2);
    await untilAsk();
    await c.press('Tab', 'Tab', 9);
    const onBox = await c.evaluate(`document.activeElement === document.querySelector('.ask-dialog .ask-skip input')`);
    await c.press('Enter', 'Enter', 13);
    const s2 = await until((s) => s.status.startsWith('Printed'));
    const ticked = await c.evaluate(`document.querySelector('.ask-dialog .ask-skip input').checked`);
    check('v0.37 Enter with the focus on the checkbox prints and leaves it unticked',
      onBox === true && s2.status.startsWith('Printed 120 labels') && ticked === false, JSON.stringify({ onBox, status: s2.status, ticked }));
    // Print all from the menu (everything is printed now): asks again, as the box was not ticked.
    await c.evaluate(`__app.bar.clearResult(), true`);
    await printAll();
    const q3 = await untilAsk();
    await c.evaluate(`(document.querySelector('.ask-dialog .ask-skip input').click(), document.querySelector('.ask-dialog .primary').click(), true)`);
    const s3 = await until((s) => s.status.startsWith('Printed'));
    await c.evaluate(`(__app.bar.clearResult(), window.__askSeen = false, new MutationObserver(() => { if (!document.querySelector('.ask-dialog').hidden) window.__askSeen = true; })
      .observe(document.querySelector('.ask-dialog'), { attributes: true }), true)`);
    await printAll();
    const s4 = await until((s) => s.status.startsWith('Printed'));
    const seen = await c.evaluate(`window.__askSeen`);
    check('v0.37 Print all asks too; with the session checkbox ticked, the next long print goes without asking',
      q3 !== null && s3.status.startsWith('Printed 120 labels') && s4.status.startsWith('Printed 120 labels') && seen === false, JSON.stringify({ q3, s3: s3.status, s4: s4.status, seen }));
  }

  // v0.37.0: with Windows animations off (prefers-reduced-motion) the caret does not blink.
  {
    await c.evaluate(`(__app.editor.focus(), true)`);
    await new Promise((r) => setTimeout(r, 100));
    const anim = () => c.evaluate(`(() => { const k = document.querySelector('.caret'); return k ? getComputedStyle(k).animationName + ' ' + k.classList.contains('blink') : 'no caret'; })()`);
    const normal = await anim();
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const reduced = await anim();
    await c.send('Emulation.setEmulatedMedia', { features: [] });
    check('the caret blinks normally', normal === 'caret-blink true', normal);
    check('with animations off in Windows the caret stays steady', reduced === 'none true', reduced);
  }

  // Last, as it resizes the window. v0.36.1: in a low window "More options" brings the panel's scrollbar; the "?" and the
  // controls must not move (the scrollbar's room is always kept free).
  {
    const where = () => c.evaluate(`JSON.stringify((() => { const s = document.getElementById('settings');
      return { q: document.querySelector('#settings .panel-head').lastElementChild.getBoundingClientRect().left,
        font: document.querySelector('#settings select[aria-label="Font"]')?.getBoundingClientRect().right ?? null,
        scroll: s.scrollHeight > s.clientHeight }; })())`).then(JSON.parse);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 520, deviceScaleFactor: 0, mobile: false });
    await wait(300);
    const folded = await where();
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await wait(300);
    const open = await where();
    await c.evaluate(`document.querySelector('#settings .more-btn').click(), true`);
    await c.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    check('v0.36.1 a low window: opening "More options" brings the panel\'s scrollbar, the "?" and the controls stay put',
      !folded.scroll && open.scroll && open.q === folded.q && open.font === folded.font, JSON.stringify({ folded, open }));
  }

  c.close();
} catch (err) {
  console.log(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
  failed = true;
} finally {
  stopApp();
  await wait(500);
  rmSync(work, { recursive: true, force: true });
}

const bad = results.filter((ok) => !ok).length;
console.log(`\n${results.length - bad} of ${results.length} checks passed${failed ? ', run aborted' : ''}.`);
process.exit(bad || failed ? 1 : 0);
