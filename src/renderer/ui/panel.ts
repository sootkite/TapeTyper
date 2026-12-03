// SPDX-License-Identifier: GPL-3.0-or-later
// Settings panel (plan section 4): fixed on the right, as tall as the list, never covers a label.
// Heading "All labels" with "?", then three groups with a faint line between them: Tape | Font,
// Size ("− value +", v0.28.0), Style, "Clear all formatting (N)" | Length, Align. At the bottom
// "More options" folds out Frame (there from v0.28.1), Margin and Cut marks; it takes the accent
// colour while an option inside is changed. Captions only where the value alone does not say what it is
// (v0.28.0): Size, Length, Frame, Margin, Cut marks. Tape is a dropdown while no printer reports
// a tape; otherwise the printer's tape as read-only text, "18 mm tape · from printer". Settings
// apply to the whole list; each change is one undo step, and the focus goes back to the label.

import type { LengthSetting, Settings, SizeSetting } from '../../shared/types.ts';
import { stepSize } from '../render/geometry.ts';
import { FIXED_MAX_MM, FIXED_MIN_MM, SIDE_MARGIN_MAX_MM, SIDE_MARGIN_MIN_MM, TAPE_WIDTHS_MM } from '../../shared/settings.ts';

export { FIXED_MAX_MM, FIXED_MIN_MM, TAPE_WIDTHS_MM };
import type { StyleButton } from '../spans.ts';
import { changedMoreOptions, moreOptionsTooltip } from '../wording.ts';
import { ALIGN_NO_EFFECT, AlignButtons } from './aligndefs.ts';
import { CUT_MARK_DEFS, FRAME_DEFS, IconChoice, LETTER_SPACING_DEFS, MARGIN_DEFS, MARGIN_PRESETS, ROUND_ICON, presetOf, type MarginKey } from './iconchoice.ts';
import type { CutMarks, FrameChoice, LetterSpacing } from '../../shared/types.ts';
import { fontName, type FontChoice } from './fonts.ts';
import { ICON } from './icons.ts';
import { Dropdown } from './dropdown.ts';
import { opensOnArrows, type MenuItem } from './menu.ts';
import { STYLE_DEFS, StyleButtons } from './stylebuttons.ts';

/** What the Size row shows (v0.28.0), from the app: the sizes for the tape and font in use. */
export interface SizeView {
  /** Height of a capital letter on the tape, 0.1 mm. */
  letterMm: number;
  /** The size used now in pt; with Auto or Fit two lines the size that mode gives. */
  nowPt: number;
  /** The largest size: the capital letters fill the printable height. */
  largest: number;
  /** The tape in use, and the height it prints at most (0.1 mm). */
  tapeMm: number;
  printableMm: number;
}

/** The Size value: "Auto", "Fit two lines", "8 pt". */
export function sizeValueText(size: SizeSetting): string {
  return size.mode === 'auto' ? 'Auto' : size.mode === 'two-lines' ? 'Fit two lines' : `${size.pt} pt`;
}

/** The tooltip on the Size value (v0.28.0, plan section 4, Size). */
export function sizeTooltip(v: SizeView): string {
  return 'Auto: the largest letters that fit the tape.\nFit two lines: the size for two lines, on every label.\n− and +: a fixed size in pt.'
    + `\n\nCapital letters are ${v.letterMm.toFixed(1)} mm high on the tape.\n${v.tapeMm} mm tape prints at most ${v.printableMm.toFixed(1)} mm high.`;
}

export interface PanelHost {
  settings(): Settings;
  setSettings(settings: Settings): void;
  focusEditor(): void;
  /** The weight bold would use; null: B is disabled (plan section 11). */
  boldWeight(): number | null;
  /** The longest label's length in whole mm (the start value of "Fixed"). */
  longestLabelMm(): number;
  /** Labels with own formatting (v0.22.0: "Clear all formatting (N)" under the Style row). */
  formattedCount(): number;
  /** "Clear all formatting": one undo step. */
  clearAllFormatting(): void;
  /** Open a menu under a panel control, or close it if it is open there (v0.28.0: Size). */
  openMenuBelow(anchor: HTMLElement, items: MenuItem[]): void;
  /** The list menu under the list's name (v0.32.0). */
  openListMenu(anchor: HTMLElement): void;
  /** "Use 12 mm" (v0.32.0): the list takes the printer's tape. */
  useTape(mm: number): void;
  /** The "?" in the heading: the sheet "Keys and about" (v0.22.0). */
  openHelp(): void;
}

/** The number field's text -> a fixed length in mm, or null when it holds no digits. */
export function parseFixedMm(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  if (!digits) return null;
  return Math.max(FIXED_MIN_MM, Math.min(FIXED_MAX_MM, Number(digits)));
}

/**
 * A length typed into an mm field with decimals (side margin, frame line; v0.16.3): digits and
 * one decimal point or comma, kept within min to max, rounded to 0.1 mm; no digits = null.
 */
export function parseMm(text: string, min: number, max: number): number | null {
  const t = /^\d*([.,]\d*)?/.exec(text.trim().replace(/[^\d.,]/g, ''))?.[0].replace(',', '.') ?? '';
  if (!/\d/.test(t)) return null;
  return Math.round(Math.max(min, Math.min(max, Number(t))) * 10) / 10;
}

/** "0.3", "2", "12.5": as typed, without trailing zeros. */
const mmText = (mm: number): string => String(Math.round(mm * 10) / 10);

/**
 * An mm field with decimals (v0.16.3): Enter or leaving it applies the value, Escape restores
 * it; both return to the label. Only digits and one decimal point or comma can be typed.
 */
class MmField {
  readonly box = document.createElement('label');
  readonly input = document.createElement('input');

  constructor(
    aria: string,
    private readonly min: number,
    private readonly max: number,
    private readonly current: () => number,
    private readonly apply: (mm: number) => void,
    private readonly done: () => void,
  ) {
    this.input.type = 'text';
    this.input.inputMode = 'decimal';
    this.input.maxLength = 4;
    this.input.className = 'mm-input';
    this.input.setAttribute('aria-label', aria);
    this.input.title = `${min} to ${max} mm`;
    this.input.addEventListener('input', () => {
      let v = this.input.value.replace(/[^\d.,]/g, '');
      const i = v.search(/[.,]/);
      if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/[.,]/g, '');
      if (v !== this.input.value) this.input.value = v;
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commit();
        this.done();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.input.value = mmText(this.current());
        this.done();
      }
    });
    this.input.addEventListener('blur', () => this.commit());
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.textContent = 'mm';
    this.box.className = 'mm-box';
    this.box.append(this.input, unit);
  }

  /** Show the value, unless the field is being edited. */
  show(mm: number): void {
    if (document.activeElement !== this.input) this.input.value = mmText(mm);
  }

  /** Show the value even while the field has the focus (a preset was chosen, v0.26.0). */
  reset(mm: number): void {
    this.input.value = mmText(mm);
  }

  private commit(): void {
    // A hidden field (Custom given up for a preset, v0.26.0) never writes its text back.
    if (this.box.hidden) return;
    const mm = parseMm(this.input.value, this.min, this.max);
    if (mm !== null && mm !== this.current()) this.apply(mm);
    this.input.value = mmText(mm ?? this.current());
  }
}

/** The list style has no superscript or subscript (plan section 11). */
const PANEL_STYLES = STYLE_DEFS.filter((d) => d.key !== 'super' && d.key !== 'sub');

function option(value: string, text: string): HTMLOptionElement {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

/** A font choice, its name drawn in that font and weight (v0.16.1; symbol fonts show their
 *  symbols). Only the open list does this; the closed control keeps the UI font. */
/** The Length menu's choices. */
const LENGTH_OPTIONS: { key: LengthSetting['mode']; label: string }[] = [
  { key: 'auto', label: 'Auto' },
  { key: 'longest', label: 'Same as longest' },
  { key: 'fixed', label: 'Fixed' },
];

function fontOption(f: FontChoice): HTMLOptionElement {
  const o = option(`${f.weight}|${f.family}`, f.name);
  o.style.fontFamily = `"${f.family.replace(/["\\]/g, '\\$&')}"`;
  o.style.fontWeight = String(f.weight);
  return o;
}

/**
 * A caption over its control. Only a single select is wrapped in a <label>: a <label> passes a
 * click on its empty space to its first control, which made the space next to Frame press Bold
 * (hand test v0.14.0). A group of controls is a plain group named by its caption.
 */
function captioned(caption: string, control: HTMLElement): HTMLElement {
  const single = control instanceof HTMLSelectElement;
  const label = document.createElement(single ? 'label' : 'div');
  if (!single) {
    label.setAttribute('role', 'group');
    label.setAttribute('aria-label', caption);
  }
  label.className = 'field';
  const cap = document.createElement('span');
  cap.className = 'caption';
  cap.textContent = caption;
  label.append(cap, control);
  return label;
}

/** A control without a caption (v0.28.0): its value or icons say what it is. */
function plain(control: HTMLElement): HTMLElement {
  const f = document.createElement('div');
  f.className = 'field';
  f.append(control);
  return f;
}

/** A small button of the Size row. */
function sizeButton(html: string, aria: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'seg-btn';
  b.innerHTML = html;
  b.setAttribute('aria-label', aria);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
}

/** The chevron of the list's name button (v0.32.0), as on "More options". */
const CHEVRON = '<svg class="icon chevron" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 6l3.5 3.5L11.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export class SettingsPanel {
  readonly el = document.createElement('aside');
  /** The list's name at the top of the panel (v0.32.0): opens the list menu. */
  private readonly listBtn = document.createElement('button');
  private readonly listName = document.createElement('span');
  /** Tape (v0.37.0: opens the app's own menu, like Size; was a native dropdown). */
  private readonly tape: Dropdown<string>;
  /** The printer's tape, shown instead of the dropdown while a printer reports one. */
  private readonly tapeFixed = document.createElement('div');
  /**
   * Size (v0.28.0): "− value +". − and + step through the pt sizes up to the largest; the value,
   * "Auto · 5.8 mm", opens a small menu with Auto and Fit two lines.
   */
  private readonly sizeDown = sizeButton(ICON.minus, 'Smaller letters');
  private readonly sizeValue = sizeButton('', 'Size');
  private readonly sizeUp = sizeButton(ICON.plus, 'Larger letters');
  private sizeView: SizeView | null = null;
  private readonly styleBtns: StyleButtons;
  private readonly alignBtns: AlignButtons;
  /** What the Font list was built for: '' for the installed fonts, else the extra current font. */
  private fontsKey: string | null = null;
  /** "More options" (v0.19.0): folds out the rarely changed options (Margin). */
  private readonly moreBtn = document.createElement('button');
  private readonly moreBox = document.createElement('div');
  /** "Clear all formatting (N)" (v0.22.0, back from the Clear menu). */
  private readonly clearAll = document.createElement('button');
  private formatted = -1;
  private marginCaption!: HTMLElement;
  private frameCaption!: HTMLElement;
  private cutCaption!: HTMLElement;
  private spacingCaption!: HTMLElement;
  /** Letter spacing (v0.30.0): Narrow, Normal, Wide under "More options", after Margin. */
  private readonly spacingBtns = new IconChoice<LetterSpacing>('spacing-seg', LETTER_SPACING_DEFS, (k) => {
    if (k !== this.host.settings().letterSpacing) this.host.setSettings({ ...this.host.settings(), letterSpacing: k });
    this.host.focusEditor();
  });
  /** Cut marks (v0.25.0). */
  private readonly cutBtns = new IconChoice<CutMarks>('cut-seg', CUT_MARK_DEFS, (k) => {
    if (k !== this.host.settings().cutMarks) this.host.setSettings({ ...this.host.settings(), cutMarks: k });
    this.host.focusEditor();
  });
  private readonly font = document.createElement('select');
  /** The Font list was last used with the keyboard. */
  private fontByKeys = false;
  /** Length (v0.16.0): the mode, and the mm field shown only with "Fixed". Its own menu (v0.37.0). */
  private readonly length: Dropdown<LengthSetting['mode']>;
  private readonly fixedBox = document.createElement('label');
  private readonly fixedMm = document.createElement('input');
  /** Side margin (v0.16.3): one mm field, the same left and right. */
  private readonly margin: MmField;
  /** Frame (v0.16.0; own row below Style from v0.16.3): the toggle, and its line width in mm while on. */
  /** Frame (v0.26.0): four buttons and the rounded-corner toggle. */
  private readonly frameBtns: IconChoice<FrameChoice>;
  private readonly roundBtn = document.createElement('button');
  /** Margin (v0.26.0): Narrow, Normal, Wide, Custom; Custom shows the mm field. */
  private readonly marginBtns: IconChoice<MarginKey>;
  /** Custom was chosen this session (the field stays shown even at 1, 2 or 4 mm). */
  private marginCustom = false;
  /** The last custom margin, so Custom brings it back after a preset. */
  private lastCustomMm: number | null = null;

  constructor(private readonly host: PanelHost, private fonts: FontChoice[]) {
    this.el.id = 'settings';
    // Tape and Length open the app's own menu under them (v0.37.0); the Font list stays native
    // (about 130 fonts: its keyboard and type-to-find; plan section 12, Dropdowns).
    this.tape = new Dropdown<string>('Tape width', (a, items) => this.host.openMenuBelow(a, items), (mm, byKeys) => this.onTape(Number(mm), byKeys));
    this.length = new Dropdown<LengthSetting['mode']>('Length', (a, items) => this.host.openMenuBelow(a, items), (mode, byKeys) => this.onLength(mode, byKeys));
    this.font.setAttribute('aria-label', 'Font');
    this.font.className = 'setting';
    // A change from the keyboard (↑ ↓ on the closed list, or a pick in the list opened with
    // Alt+↓) keeps the focus here, as in any Windows dropdown; a pick with the mouse goes back
    // to the label (v0.37.0; before, every ↑ ↓ sent the focus to the label).
    this.font.addEventListener('keydown', () => { this.fontByKeys = true; });
    this.font.addEventListener('pointerdown', () => { this.fontByKeys = false; });
    this.font.addEventListener('change', () => this.onFont());
    this.tapeFixed.className = 'setting-fixed';
    this.tapeFixed.title = 'Set by the tape in the printer';
    this.tape.el.title = "The tape this list is for. An empty list takes the printer's tape.";
    this.font.title = 'Font of all labels. Each name in the list is shown in its own font.';
    this.tapeFixed.hidden = true;
    const tapeBox = document.createElement('div');
    tapeBox.append(this.tape.el, this.tapeFixed);
    // Size: one row like the zoom control; each click is one undo step.
    const sizeBox = document.createElement('div');
    sizeBox.className = 'seg size-seg';
    this.sizeValue.classList.add('size-value');
    sizeBox.append(this.sizeDown, this.sizeValue, this.sizeUp);
    this.sizeDown.addEventListener('click', () => this.stepSize(-1));
    this.sizeUp.addEventListener('click', () => this.stepSize(1));
    this.sizeValue.addEventListener('click', () => this.openSizeMenu());
    // The keyboard (v0.37.0): ↑ larger, ↓ smaller anywhere in the row, the focus stays; Alt+↓
    // or F4 on the value opens its menu.
    sizeBox.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.key === 'ArrowDown' && e.altKey) || e.key === 'F4') {
        if (e.target !== this.sizeValue) return;
        e.preventDefault();
        this.openSizeMenu();
      } else if (!e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        this.stepSize(e.key === 'ArrowUp' ? 1 : -1, true);
      }
    });
    // Style row: the list style, one segmented control; each click is one undo step.
    this.styleBtns = new StyleButtons(PANEL_STYLES, (d) => (d.key === 'small' ? 'Small caps: small letters as small capitals (all labels)' : `${d.name} (all labels)`), (k) => this.toggleStyle(k));
    const styleBox = document.createElement('div');
    styleBox.append(this.styleBtns.el);
    // Align (v0.24.0): left, centre, right for all labels; a label's own alignment beats it.
    // The second line is the one shown alone while Align is disabled (one wording, v0.37.0).
    this.alignBtns = new AlignButtons((d) => `${d.name} (all labels)\n${ALIGN_NO_EFFECT}`, (a) => {
      if (a !== this.host.settings().align) this.host.setSettings({ ...this.host.settings(), align: a });
      this.host.focusEditor();
    });
    const alignBox = document.createElement('div');
    alignBox.append(this.alignBtns.el);
    const head = document.createElement('div');
    head.className = 'panel-head';
    // The list's name (v0.32.0) instead of "All labels": a button that opens the list menu.
    this.listBtn.type = 'button';
    this.listBtn.className = 'list-btn';
    this.listBtn.setAttribute('aria-haspopup', 'menu');
    this.listBtn.append(this.listName, document.createRange().createContextualFragment(CHEVRON));
    this.listName.className = 'list-name';
    this.listBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.listBtn.addEventListener('click', () => this.host.openListMenu(this.listBtn));
    opensOnArrows(this.listBtn);
    // "?" (v0.22.0): the sheet "Keys and about", as F1 does.
    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = 'help-btn';
    helpBtn.title = 'Keys and about (F1)';
    helpBtn.setAttribute('aria-label', 'Keys and about');
    helpBtn.innerHTML = '<svg class="icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.3 6.4a1.75 1.75 0 1 1 2.5 1.6c-.5.25-.8.6-.8 1.1v.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.4" r=".9" fill="currentColor"/></svg>';
    helpBtn.addEventListener('mousedown', (e) => e.preventDefault());
    helpBtn.addEventListener('click', () => this.host.openHelp());
    head.append(this.listBtn, helpBtn);
    // "Clear all formatting (N)" under the Style row (v0.14.0 - v0.18.0, again from v0.22.0).
    this.clearAll.type = 'button';
    this.clearAll.className = 'text-btn clear-all';
    this.clearAll.title = 'Remove the own formatting, alignment and size of every label, so all follow the panel';
    this.clearAll.addEventListener('mousedown', (e) => e.preventDefault());
    this.clearAll.addEventListener('click', () => this.host.clearAllFormatting());
    // Length: dropdown, and next to it the mm field while "Fixed" is chosen.
    this.length.el.title = 'Auto: each label as long as its text.\nSame as longest: every label as long as the longest.\nFixed: every label at least the length you enter.';
    this.fixedMm.type = 'text';
    this.fixedMm.inputMode = 'numeric';
    this.fixedMm.maxLength = 4;
    this.fixedMm.className = 'fixed-mm';
    this.fixedMm.setAttribute('aria-label', 'Fixed length in mm');
    this.fixedMm.title = `Length of every label, ${FIXED_MIN_MM} to ${FIXED_MAX_MM} mm. A longer text keeps its own length, shown in red.`;
    // Digits only; Enter or leaving the field applies it and returns to the label.
    this.fixedMm.addEventListener('input', () => {
      const d = this.fixedMm.value.replace(/\D/g, '');
      if (d !== this.fixedMm.value) this.fixedMm.value = d;
    });
    this.fixedMm.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.applyFixed();
        this.host.focusEditor();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.showFixed(this.host.settings().length);
        this.host.focusEditor();
      }
    });
    this.fixedMm.addEventListener('blur', () => this.applyFixed());
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.textContent = 'mm';
    this.fixedBox.className = 'fixed-box';
    this.fixedBox.append(this.fixedMm, unit);
    const lengthBox = document.createElement('div');
    lengthBox.className = 'length-row';
    lengthBox.append(this.length.el, this.fixedBox);
    // Margin: the mm field alone (v0.16.3).
    const set = (patch: Partial<Settings>) => this.host.setSettings({ ...this.host.settings(), ...patch });
    this.margin = new MmField('Side margin in mm', SIDE_MARGIN_MIN_MM, SIDE_MARGIN_MAX_MM,
      () => this.host.settings().marginMm, (marginMm) => set({ marginMm }), () => this.host.focusEditor());
    this.margin.box.title = 'Your own width of white left and right of the text, in mm';
    this.margin.box.classList.add('custom-mm');
    // Margin as buttons (v0.26.0): Narrow, Normal, Wide, and Custom with the mm field.
    this.marginBtns = new IconChoice<MarginKey>('margin-seg', MARGIN_DEFS, (k) => {
      if (k === 'custom') {
        this.marginCustom = true;
        const mm = this.lastCustomMm ?? this.host.settings().marginMm;
        if (mm !== this.host.settings().marginMm) set({ marginMm: mm });
        this.showMargin(this.host.settings().marginMm);
        this.margin.input.focus();
        this.margin.input.select();
        return;
      }
      this.marginCustom = false;
      const mm = MARGIN_PRESETS[k];
      if (mm !== this.host.settings().marginMm) set({ marginMm: mm });
      this.margin.reset(mm);
      this.showMargin(this.host.settings().marginMm);
      this.host.focusEditor();
    });
    // Frame as buttons (v0.26.0): None, Thin, Medium, Thick, and the rounded-corner toggle.
    this.frameBtns = new IconChoice<FrameChoice>('frame-seg', FRAME_DEFS, (k) => {
      if (k !== this.host.settings().frame) set({ frame: k });
      this.host.focusEditor();
    });
    this.roundBtn.type = 'button';
    this.roundBtn.className = 'seg-btn round-btn';
    this.roundBtn.innerHTML = ROUND_ICON;
    this.roundBtn.title = 'Rounded corners';
    this.roundBtn.setAttribute('aria-label', 'Rounded corners');
    this.roundBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.roundBtn.addEventListener('click', () => {
      set({ frameRound: !this.host.settings().frameRound });
      this.host.focusEditor();
    });
    const roundSeg = document.createElement('div');
    roundSeg.className = 'seg';
    roundSeg.append(this.roundBtn);
    const frameBox = document.createElement('div');
    frameBox.className = 'frame-row';
    frameBox.append(this.frameBtns.el, roundSeg);
    // "More options" (v0.19.0): a text button with a chevron; folded in at every launch, not
    // saved; a click does not take the focus from the label.
    this.moreBtn.type = 'button';
    this.moreBtn.className = 'text-btn more-btn';
    this.moreBtn.setAttribute('aria-expanded', 'false');
    this.moreBtn.innerHTML = '<span>More options</span><svg class="icon chevron" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 6l3.5 3.5L11.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    this.moreBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.moreBtn.addEventListener('click', () => this.setMoreOpen(!this.moreBtn.classList.contains('open')));
    const marginBox = document.createElement('div');
    marginBox.append(this.marginBtns.el, this.margin.box);
    const marginField = captioned('Margin', marginBox);
    this.marginCaption = marginField.querySelector('.caption') as HTMLElement;
    this.moreBox.className = 'more-box';
    this.moreBox.hidden = true;
    // Cut marks (v0.25.0): four icon buttons, ticks by default.
    const cutField = captioned('Cut marks', this.cutBtns.el);
    this.cutCaption = cutField.querySelector('.caption') as HTMLElement;
    // Frame first under "More options" (v0.28.1): most labels have none.
    const frameField = captioned('Frame', frameBox);
    this.frameCaption = frameField.querySelector('.caption') as HTMLElement;
    const spacingField = captioned('Letter spacing', this.spacingBtns.el);
    this.spacingCaption = spacingField.querySelector('.caption') as HTMLElement;
    this.moreBox.append(frameField, marginField, spacingField, cutField);
    const group = (...fields: HTMLElement[]) => {
      const g = document.createElement('div');
      g.className = 'group';
      g.append(...fields);
      return g;
    };
    // Align right under Length (v0.28.0): it acts on a label longer than its text, and between
    // two lines; always shown, so the panel does not jump.
    this.el.append(head,
      group(plain(tapeBox)),
      group(plain(this.font), captioned('Size', sizeBox), plain(styleBox), this.clearAll),
      group(captioned('Length', lengthBox), plain(alignBox)),
      this.moreBtn, this.moreBox);
    document.body.append(this.el);
    this.update(host.settings());
    this.setFormatted(host.formattedCount());
  }

  /** The list in the window (v0.32.0): its name on the button, its tooltip. */
  setList(name: string, scratch: boolean, path: string): void {
    this.listName.textContent = name;
    this.listBtn.title = scratch ? 'Scratchpad: saved automatically. Save list as… keeps these labels under a name.' : `${path}\nSaved automatically`;
    this.listBtn.setAttribute('aria-label', `List: ${name}`);
  }

  /** "Clear all formatting (N)": disabled at 0. */
  setFormatted(n: number): void {
    if (n === this.formatted) return;
    this.formatted = n;
    this.clearAll.textContent = `Clear all formatting (${n})`;
    this.clearAll.disabled = n === 0;
  }

  /** The margin buttons and, for Custom, the mm field. */
  private showMargin(mm: number): void {
    const preset = presetOf(mm);
    if (preset === null) this.lastCustomMm = mm;
    const custom = this.marginCustom || preset === null;
    this.marginBtns.set(custom ? 'custom' : preset);
    this.margin.box.hidden = !custom;
    this.margin.show(mm);
  }

  /** Fold "More options" out (true) or in. */
  setMoreOpen(open: boolean): void {
    this.moreBox.hidden = !open;
    this.moreBtn.classList.toggle('open', open);
    this.moreBtn.setAttribute('aria-expanded', String(open));
  }

  /**
   * Align is disabled while it would change no label (v0.37.0): Length Auto, no label at the
   * 10 mm minimum and no two lines of different width. Called after each drawing.
   */
  setAlignActive(active: boolean): void {
    this.alignBtns.setDisabled(!active);
  }

  /**
   * Show the given settings (after load, undo, or a change). `printerTapeMm`: the tape the
   * printer reports; it replaces the dropdown (plan section 4).
   */
  update(s: Settings, printerTapeMm?: number, size?: SizeView): void {
    const on: Partial<Record<StyleButton, boolean>> = {
      bold: s.style.bold, italic: s.style.italic, all: s.style.caps === 'all', small: s.style.caps === 'small',
      underline: s.style.underline, strike: s.style.strike,
    };
    for (const key of this.styleBtns.keys()) this.styleBtns.set(key, on[key] ? 'on' : 'off');
    this.alignBtns.set(s.align);
    this.styleBtns.setDisabled('bold', this.host.boldWeight() === null && !s.style.bold, 'Bold: no heavier weight of this font is installed');
    // "More options": the accent colour and a tooltip naming the changes while an option
    // inside differs from its default; the caption of the changed option too (v0.19.0).
    const changed = changedMoreOptions(s);
    this.moreBtn.classList.toggle('changed', changed.length > 0);
    this.moreBtn.title = moreOptionsTooltip(changed);
    this.frameCaption.classList.toggle('changed', changed.some((c) => c.startsWith('Frame')));
    this.marginCaption.classList.toggle('changed', changed.some((c) => c.startsWith('Margin')));
    this.cutCaption.classList.toggle('changed', changed.some((c) => c.startsWith('Cut marks')));
    this.spacingCaption.classList.toggle('changed', changed.some((c) => c.startsWith('Letter spacing')));
    this.spacingBtns.set(s.letterSpacing);
    this.cutBtns.set(s.cutMarks);
    // Length and frame
    this.length.set(LENGTH_OPTIONS, s.length.mode);
    this.showFixed(s.length);
    this.frameBtns.set(s.frame);
    this.roundBtn.classList.toggle('on', s.frameRound && s.frame !== 'none');
    this.roundBtn.setAttribute('aria-pressed', String(s.frameRound && s.frame !== 'none'));
    this.roundBtn.disabled = s.frame === 'none';
    this.showMargin(s.marginMm);
    // Tape
    this.tape.set(TAPE_WIDTHS_MM.concat(TAPE_WIDTHS_MM.includes(s.tapeMm) ? [] : [s.tapeMm])
      .map((mm) => ({ key: String(mm), label: `${mm} mm tape` })), String(s.tapeMm));
    // With a printer that holds a tape the row is text (v0.32.0: the list's own tape). The
    // same tape: "12 mm tape · from printer". Another: "9 mm tape · printer has 12 mm" and
    // the button "Use 12 mm" under it.
    const fixed = printerTapeMm !== undefined;
    this.tape.el.hidden = fixed;
    this.tapeFixed.hidden = !fixed;
    if (fixed) {
      const muted = document.createElement('span');
      muted.className = 'sz small';
      const same = printerTapeMm === s.tapeMm;
      muted.textContent = same ? ' · from printer' : ` · printer has ${printerTapeMm} mm`;
      const line = document.createElement('div');
      line.className = 'tape-line';
      line.append(`${s.tapeMm} mm tape`, muted);
      if (same) {
        this.tapeFixed.replaceChildren(line);
        this.tapeFixed.title = 'Set by the tape in the printer';
      } else {
        const use = document.createElement('button');
        use.type = 'button';
        use.className = 'text-btn use-tape';
        use.textContent = `Use ${printerTapeMm} mm`;
        use.title = `Make this a list for ${printerTapeMm} mm tape (sizes that do not fit are made smaller)`;
        use.addEventListener('mousedown', (e) => e.preventDefault());
        use.addEventListener('click', () => this.host.useTape(printerTapeMm));
        this.tapeFixed.replaceChildren(line, use);
        this.tapeFixed.title = `This list is for ${s.tapeMm} mm tape; the printer has ${printerTapeMm} mm`;
      }
      this.tapeFixed.classList.toggle('mismatch', !same);
    }

    // Font: installed choices; the current one is kept even if it is not in the list.
    const fonts = this.fonts.slice();
    if (!fonts.some((f) => f.family === s.font.family && f.weight === s.font.weight)) {
      fonts.unshift({ family: s.font.family, weight: s.font.weight, name: fontName(s.font.family, s.font.weight) });
    }
    // Rebuilt only when the entries change (a missing current font is added in front): the
    // list has a hundred or more options, each in its own font (review after v0.27.0).
    const fontsKey = fonts === this.fonts || fonts.length === this.fonts.length ? '' : `${s.font.weight}|${s.font.family}`;
    if (fontsKey !== this.fontsKey || this.font.options.length === 0) {
      this.fontsKey = fontsKey;
      this.font.replaceChildren(...fonts.map((f) => fontOption(f)));
    }
    this.font.value = `${s.font.weight}|${s.font.family}`;

    // Size: "Auto · 5.8 mm", the letter height in the secondary colour.
    if (size) this.sizeView = size;
    const v = this.sizeView;
    const letters = document.createElement('span');
    letters.className = 'sz';
    letters.textContent = v ? ` · ${v.letterMm.toFixed(1)} mm` : '';
    // The size in use: a saved size above the largest shows lowered, as it renders (undo to
    // another tape while a printer reports this one).
    const shown: SizeSetting = s.size.mode === 'manual' && v ? { mode: 'manual', pt: Math.min(s.size.pt, v.largest) } : s.size;
    const value = document.createElement('span');
    value.className = 'size-text';
    value.append(sizeValueText(shown), letters);
    this.sizeValue.replaceChildren(value);
    this.sizeValue.title = v ? sizeTooltip(v) : '';
    this.sizeValue.setAttribute('aria-label', `Size: ${sizeValueText(shown)}`);
    this.sizeValue.setAttribute('aria-haspopup', 'menu');
    const down = v ? stepSize(v.nowPt, -1, v.largest) : null;
    const up = v ? stepSize(v.nowPt, 1, v.largest) : null;
    this.sizeDown.disabled = down === null;
    this.sizeUp.disabled = up === null;
    this.sizeDown.title = 'Smaller letters';
    this.sizeUp.title = up === null && v ? 'The capital letters already fill the tape' : 'Larger letters';
  }

  /**
   * − and + (v0.28.0): the next size step below or above the size used now. `byKeys` (↑ ↓ in
   * the Size row, v0.37.0): the focus stays where it is.
   */
  private stepSize(dir: -1 | 1, byKeys = false): void {
    const v = this.sizeView;
    const pt = v ? stepSize(v.nowPt, dir, v.largest) : null;
    const cur = this.host.settings();
    if (pt !== null && !(cur.size.mode === 'manual' && cur.size.pt === pt)) this.host.setSettings({ ...cur, size: { mode: 'manual', pt } });
    if (!byKeys) this.host.focusEditor();
  }

  /** The value's menu (v0.28.0): Auto and Fit two lines, the current mode checked. */
  private openSizeMenu(): void {
    const mode = this.host.settings().size.mode;
    const pick = (size: SizeSetting) => () => {
      const cur = this.host.settings();
      if (cur.size.mode !== size.mode) this.host.setSettings({ ...cur, size });
    };
    this.host.openMenuBelow(this.sizeValue, [
      { label: 'Auto', enabled: true, checked: mode === 'auto', run: pick({ mode: 'auto' }) },
      { label: 'Fit two lines', enabled: true, checked: mode === 'two-lines', run: pick({ mode: 'two-lines' }) },
    ]);
  }

  /** A style button: toggle it in the list style (all caps and small caps exclude each other). */
  private toggleStyle(key: StyleButton): void {
    const cur = this.host.settings();
    const st = { ...cur.style };
    if (key === 'all') st.caps = st.caps === 'all' ? 'none' : 'all';
    else if (key === 'small') st.caps = st.caps === 'small' ? 'none' : 'small';
    else if (key === 'bold' || key === 'italic' || key === 'underline' || key === 'strike') st[key] = !st[key];
    this.host.setSettings({ ...cur, style: st });
    this.host.focusEditor();
  }

  /** The mm field: shown with "Fixed", holding its value (unless it is being edited). */
  private showFixed(len: LengthSetting): void {
    this.fixedBox.hidden = len.mode !== 'fixed';
    if (len.mode === 'fixed' && document.activeElement !== this.fixedMm) this.fixedMm.value = String(len.mm);
  }

  /**
   * Length menu: "Fixed" starts at the longest label's length and puts the focus in the mm
   * field. `byKeys` (↑ ↓ on the closed control, v0.37.0): the focus stays on the control.
   */
  private onLength(mode: LengthSetting['mode'], byKeys = false): void {
    const cur = this.host.settings();
    let next: LengthSetting = { mode: 'auto' };
    if (mode === 'longest') next = { mode: 'longest' };
    if (mode === 'fixed') next = { mode: 'fixed', mm: parseFixedMm(String(this.host.longestLabelMm())) ?? 60 };
    if (JSON.stringify(next) !== JSON.stringify(cur.length)) this.host.setSettings({ ...cur, length: next });
    if (byKeys) return;
    if (mode === 'fixed') {
      // After the menu has given the focus back to the label (it does so after every pick).
      queueMicrotask(() => {
        this.fixedMm.focus();
        this.fixedMm.select();
      });
    } else {
      this.host.focusEditor();
    }
  }

  /** Apply the mm field (Enter or leaving it); an empty field goes back to the current value. */
  private applyFixed(): void {
    const cur = this.host.settings();
    if (cur.length.mode !== 'fixed') return;
    const mm = parseFixedMm(this.fixedMm.value);
    if (mm !== null && mm !== cur.length.mm) this.host.setSettings({ ...cur, length: { mode: 'fixed', mm } });
    this.fixedMm.value = String(mm ?? cur.length.mm);
  }

  /** Tape menu: the list's tape. `byKeys`: the focus stays on the control. */
  private onTape(tapeMm: number, byKeys = false): void {
    const cur = this.host.settings();
    if (tapeMm !== cur.tapeMm) this.host.setSettings({ ...cur, tapeMm });
    if (!byKeys) this.host.focusEditor();
  }

  /** Font list (native). */
  private onFont(): void {
    const cur = this.host.settings();
    const [w, ...fam] = this.font.value.split('|');
    const next: Settings = { ...cur, font: { family: fam.join('|'), weight: Number(w) } };
    if (JSON.stringify(next) !== JSON.stringify(cur)) this.host.setSettings(next);
    // Back to the label after a pick with the mouse.
    if (!this.fontByKeys) this.host.focusEditor();
  }
}
