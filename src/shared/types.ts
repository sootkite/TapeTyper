// SPDX-License-Identifier: GPL-3.0-or-later
// Shared data model (plan section 5). Parts are added in the milestone that needs them.

export type Mm = number;
export type Dots = number;

/** The frame (v0.26.0; until then on/off with a line width in mm). */
export type FrameChoice = 'none' | 'thin' | 'medium' | 'thick';

/** Cut marks at both edges of every label (v0.25.0; until then always ticks). */
export type CutMarks = 'ticks' | 'line' | 'dashed' | 'none';

/** Letter spacing (v0.30.0), under "More options". */
export type LetterSpacing = 'narrow' | 'normal' | 'wide';

/** Alignment of the text in a label longer than its text, and of two lines (v0.24.0). */
export type Align = 'left' | 'center' | 'right';

/** A list file (v0.32.0): the Scratchpad or a named `.tapetyper` file. */
export interface ListFile {
  settings: Settings;                     // the list's settings, its tape included
  labels: Label[];
  printed: Record<string, string>;        // label id -> signature as it was printed (section 8)
}

/** tapetyper.json next to the exe (v0.32.0): app state only. */
/** The window's size and place when it last closed (v0.37.0); the size before maximising. */
export interface WindowState { x: number; y: number; width: number; height: number; maximized: boolean }

export interface AppFile {
  recent: string[];                       // named list files, newest first, at most 5
  lastFolder?: string;                    // where Open and Save list as… start
  window?: WindowState;                   // v0.37.0; missing = the default size, centred
  tapeDots: Record<string, Dots>;         // "180:18" -> 120; learned from `ptouch info`,
}                                         // seeded with the 180-dpi rows of tape.rs

export interface Label {
  id: string;                             // stable key for undo, drag, render cache, printed marks
  content: TextContent;                   // later: union with other kinds (barcode, image)
  copies?: number;                        // 1 to 10 printed pieces (v0.15.0); missing = 1
  align?: Align;                          // the label's own alignment (v0.24.0); missing = the list's
  size?: number;                          // the label's own size in pt (v0.31.0); missing = the list's
}

export interface TextContent {
  kind: 'text';
  text: string;                           // at most one '\n' (two lines)
  spans?: StyleSpan[];                    // style ranges (v0.13.0, plan section 11)
}

/** Overrides for part of one label; a missing field follows the list style. */
export interface StyleOverride {
  bold?: boolean;
  italic?: boolean;
  caps?: 'none' | 'all' | 'small';
  position?: 'normal' | 'super' | 'sub';  // ranges only
  underline?: boolean;
  strike?: boolean;
}

/** A style range: UTF-16 indices like the selection, end exclusive. */
export interface StyleSpan {
  start: number;
  end: number;
  style: StyleOverride;
}

/** Auto, "Fit two lines" (v0.23.0: every label in the two-line size) or a manual size. */
export type SizeSetting = { mode: 'auto' } | { mode: 'two-lines' } | { mode: 'manual'; pt: number };

export interface FontSetting {
  family: string;
  weight: number;
}

/** Text style (plan section 11). In the list style every field is set. */
export interface TextStyle {
  bold: boolean;
  italic: boolean;
  caps: 'none' | 'all' | 'small';         // all caps and small caps exclude each other
  underline: boolean;
  strike: boolean;
}

export const PLAIN_STYLE: TextStyle = { bold: false, italic: false, caps: 'none', underline: false, strike: false };

/** Length setting (v0.16.0): own length, the longest label's, or at least a fixed length. */
export type LengthSetting = { mode: 'auto' } | { mode: 'longest' } | { mode: 'fixed'; mm: number };

export interface Settings {               // apply to the whole list
  tapeMm: number;                         // remembered choice; a reading from the printer overrides it
  font: FontSetting;                      // default DIN Dortmund 400 (Segoe UI 600 if it cannot load)
  size: SizeSetting;
  style: TextStyle;                       // list style (v0.12.0); default plain
  length: LengthSetting;                  // v0.16.0; default auto
  frame: FrameChoice;                     // v0.26.0 (on/off from v0.16.0); default none
  frameRound: boolean;                    // v0.26.0: rounded corners; default off
  marginMm: number;                       // side margin, the same left and right, 0 to 20 mm; default 2
  align: Align;                           // v0.24.0: the list's alignment; default centre
  cutMarks: CutMarks;                     // v0.25.0: under "More options"; default ticks
  letterSpacing: LetterSpacing;           // v0.30.0: under "More options"; default normal
}

export interface PrinterState {
  phase: 'checking' | 'ready' | 'absent' | 'error' | 'printing';
  selector: string[];                     // [] or ['--usbprint', id] (plan section 3, driver detail)
  model?: string;
  dpi?: number;
  tapeMm?: number;
  tapeDots?: Dots;                        // undefined = no tape / unknown
  message?: string;                       // human text for the status bar
  detail?: string;                        // ptouch's own text behind the message (tooltip)
}

/** 1 byte per dot, 1 = ink. Row-major, width = along the tape, height = across it. */
export interface Bitmap {
  width: Dots;
  height: Dots;
  px: Uint8Array;
}
