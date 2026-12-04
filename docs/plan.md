# TapeTyper – plan v7

Document version: v7.32 (2026-12-04).

**TapeTyper** is a label editor for Brother P-touch printers. It renders its own labels and uses the ptouch-rs CLI only as its printer driver.

**This plan** describes the app as it is; everything in it is built except what is under "Later" at the end. What each version changed is in `CHANGELOG.md`.

**Versions:** semantic versioning. Every finished change gets its own version: v0.x.1 for a fix or a small change, v0.x.0 for a new feature. A new feature, even a small one, is written into this plan first, then built. v1.0.0 has no fixed date or feature list: it comes once the app has proven itself in everyday use and the maintainer is happy with it.

**Companion file:** behaviour and UI are specified here, placement and wording included; where this plan says nothing, the built app is the reference. Colours, spacing and fonts are in section 12. How UI questions are decided, and what is settled, is in the design manual, `docs/design.md`.

## 1. Goal and acceptance test

A simple, fast, intuitive Windows front end that does 80% of labelling jobs well:
1. Type one label and print it.
2. Type or paste several labels and print them all in one go.
3. Import a list from a file, check it in the preview, print it.

Acceptance test for the whole app: **open, type, change the font, look at the preview, print, done**, with no friction, and then **type the next label and print only that one**. Everything after startup feels instant; nothing ever blocks typing. When a trade-off comes up, choose the simplest thing that keeps this flow. In-place editing in the preview may not be simplified away.

## 2. Decisions

**Name, platform and packaging**
- The app is called TapeTyper: window title, `TapeTyper.exe`, zip name. The window title carries the open list's name and the version: "Scratchpad – TapeTyper *version*", "Fuse box – TapeTyper *version*".
- Built for Windows (macOS and Linux: below). Electron + TypeScript, scaffolded with electron-vite. No UI framework: the hot path is canvases and one hidden text field, and a framework adds nothing there.
- **macOS and Linux:** welcome, but not tested or packaged by the maintainer, who works on Windows only; reports, fixes and packages for them are wanted. The app should run there from source (`npm run dev`). What differs there: the CLI is `ptouch` (not `ptouch.exe`), next to the exe or in `ptouch-rs/` in dev, and the bar's messages name it so; on macOS Cmd is the shortcut key instead of Ctrl (for every Ctrl shortcut; the tooltips and "Keys and about" still say Ctrl), and the app menu holds only the app menu (Quit), Cut, Copy, Paste, Select all and the Window menu, so Cmd+Z and Cmd+± reach the app's own undo and zoom; the symbol fallback goes on to macOS's and Linux's black-and-white symbol fonts (Symbols below); the printer hint differs (section 4).
- Portable zip: TapeTyper.exe + ptouch.exe side by side. Every list is a `.tapetyper` file with its settings, labels and printed marks; the Scratchpad, the list TapeTyper starts with, is `Lists\Scratchpad.tapetyper` next to the exe, and named lists are by default in that `Lists` folder too (section 4, Lists). `tapetyper.json` next to the exe keeps only app state: the recent lists, the last folder used, the learned tape heights, the window's size and place (v0.37.0). The zip also holds three example lists in `Lists` (section 4, Lists; v0.33.1) and the DIN Dortmund font files next to their licence in `licenses\DIN Dortmund` (v0.33.0), for installing the font for other programs. Nothing is written outside the app's folder except list files the user saves elsewhere; the app writes no file association.
- Nothing is written to %APPDATA%. Electron's own data (`userData`: cache, permissions) is redirected to a `data` folder next to the exe before the app is ready. If the app folder is read-only: show a notice ("App folder is read-only; the Scratchpad and the app settings are not saved this session."), keep working without saving, and point `userData` at a temporary folder for that session. Named lists elsewhere are saved as usual: whether a list is saved is decided for each list that is opened or saved as (v0.34.1).
- Single instance: a second launch focuses the existing window (`requestSingleInstanceLock`), so two instances can never overwrite each other's file. A second launch with a list file (double-click, a drop on the exe) opens that file in the existing window; while a dialog is open or a print runs, once that is over (v0.34.1). A relative path is taken from the folder the second launch was started in.

**Printer**
- Printing via the ptouch CLI as an external process; no ptouch-rs code linked.
- Built and tested on the PT-D410 (USB, 180 dpi, TZe up to 18 mm, manual cutter). Every printer ptouch-rs drives over USB should work (v0.36.0): nothing assumes the D410 but the tested numbers, the tape height always comes from the printer (`info`), tapes are 3.5 to 24 mm. The one condition is the resolution: TapeTyper draws at 180 dpi (`PRINT_DPI`), which is every model on ptouch-rs's list except three old 360 dpi ones (PT-9200DX, PT-9500PC, PT-9700PC). A printer that reports another resolution is not used: the status says so and Print stays disabled (v0.36.2; section 4). A printer with a cutter cuts only at the end of the strip; between labels the cut marks stay. Untested on any other model.
- Works without a printer: typing, preview and PNG export always work; only Print is disabled, with the reason shown.

**Labels and rendering**
- The preview is the printed bitmap, scaled so that every tape has the same height on screen, that of 12 mm tape (section 6, step 7; v0.33.0). Each row shows the whole tape, the white edges the printer cannot print included, so a row looks like the real tape; what changes with the tape is how much of it the text fills (display only; the printed strip is unchanged). Enlarged, each printer dot stays a visible square and is not smoothed, so 6 mm tape looks as coarse on screen as it prints; shrunk, dots are averaged. The Dots view shows the exact dots. No second renderer.
- Labels are always previewed black on white; the tape colour is neither set nor detected ("Not planned").
- Layout values in mm, converted to dots. Label height always comes from the printer (`ptouch info`) or the cached value for the chosen tape. A list keeps its own tape (v0.32.0): a different tape in the printer stops printing until the user decides, and an empty list takes the printer's tape (section 4, Tape).
- The settings in the panel apply to the whole list: tape width, font, size, the list style, length, alignment, frame, margin, letter spacing and cut marks. A label has its own text (at most two lines), its own style ranges for single words or the whole label (section 11), a number of copies (1 to 10) and, if wanted, its own alignment and its own size. Changing a list setting never removes a label's own formatting.
- Text is centred whenever the label is longer than its text (at the minimum length, with "Same as longest" or "Fixed", and between the two lines of a two-line label), unless the alignment says left or right (section 6, step 3).
- Installed system fonts plus one bundled font: **DIN Dortmund** (Regular and Bold), a DIN 1451 Mittelschrift and a renamed Modified Version of Peter Wiegel's "Alte DIN 1451 Mittelschrift" under the SIL Open Font License 1.1. It ships inside the app, is offered in the font list like an installed font (once, even when it is also installed) and works without installing anything. The portable zip carries its OFL.txt and FONTLOG.txt in `licenses/DIN Dortmund/`. It is on the font sheet (Ctrl+Alt+Shift+T). Its Bold (the original "gepraegt" cut) closes its counters on 6 mm tape.
- **Symbols** (v0.34.0): characters the label's font lacks (arrows, Ω, ✓, ★, ⚡, emoji) come from Windows' black-and-white symbol font "Segoe UI Symbol", named after the label's font, before Windows' own choice (which for ⚡ and every emoji is the colour emoji font; its colours became outlines or blobs in printer dots). After Segoe UI Symbol come Apple Symbols, Noto Sans Symbols 2, Noto Sans Symbols and DejaVu Sans, for macOS and Linux; Windows always has Segoe UI Symbol. For measuring and drawing, the emoji marker U+FE0F ("show as emoji", which Win + . adds) is replaced by U+FE0E ("show as text"), one character for one, so the text, caret positions and the saved list stay as typed. A character that no installed font has (⏻, U+23FB, on Windows today) prints as a box: DIN Dortmund's .notdef is a rectangle outline in both cuts (it was empty, so such characters printed as nothing). There is no symbol panel: Windows' own (Win + .) inserts them, and "Keys and about" names it.
- **Limits** (v0.34.2, robustness review): a label holds at most 2,000 characters (more cannot be printed: it is far over 1 m) and a list at most 10,000 labels (`MAX_LABEL_CHARS`, `MAX_LABELS` in `shared/settings.ts`). Typing stops at 2,000 characters; a join by Backspace or Delete that would make more does nothing. A paste, an import or a series is cut to what fits, with a message ("12 left out: a list holds at most 10,000 labels"); Enter and Ctrl+D in a full list say "A list holds at most 10,000 labels."; a list file with more labels is not opened ("Could not open Big: it has more than 10,000 labels."). A list file larger than 50 MB is not read at all ("Could not open Huge: the file is larger than 50 MB.", `MAX_LIST_FILE_BYTES`; v0.34.2, security review); 10,000 short labels take about 1 MB. A list of 1,000 labels and more sends its saves at most once a second, and always before a list switch, Save list as… and closing the window.
- Default font: DIN Dortmund Regular (400), with ink threshold 0.4 (chosen on the PT-D410 font sheet with Segoe UI semibold, and confirmed there for DIN Dortmund on 6 and 12 mm tape). If the bundled font cannot be loaded, Segoe UI semibold (600). Lists keep their font. A missing saved font falls back to the default with a small notice.
- Text input: Western European languages (Latin script with accents and umlauts such as äöüß, é, è, ê, ç, ñ, å, ø), including dead keys. Not supported: CJK IME, right-to-left scripts (Arabic, Hebrew), Vietnamese and other scripts with stacked diacritics.
- Empty labels, and labels of only spaces (or only a line break), are skipped when printing and exporting and are not counted. Spaces at the start or end of a label count towards its length, so the caret stays on the label.
- **Longest label: 1 m** (the 4× canvas cannot hold much more). A longer label keeps all its text visible: it is drawn at its full length, black up to 1 m and grey after a red line at the 1 m point (drawn at 1× instead of 4×, display only, up to about 4.6 m). It cannot be printed or exported; a notice gives its length ("Label 3 is 1.90 m long; at most 1 m can be printed. Shorten it (the grey part) or split it with Enter.") and Print stays disabled until it is shortened. Print and Export also refuse a label that renders as more than 90% ink (a failed render). The several cues (red length, red line, grey part, notice, Print disabled) are kept on purpose. Copies only lengthen the strip; the limit is per label.

**Printing behaviour**
- Each label remembers whether it has been printed. Print sends only labels that are not printed yet. Nothing is ever removed from the list automatically (details in section 8).
- Removing labels is separate from printing: its own Clear button, not an entry in the Print menu.
- One CLI call per Print; the labels of the job go out as one strip, each label once per copy.
- Reporting kept basic: "Printing… 0:12", then "Printed 9 labels (0.53 m of tape)", or "Sent 9 labels to the printer (0.53 m of tape), not confirmed by the printer" (section 3, completion), or ptouch's error. The count is printed pieces, as the Print button counts them; ptouch's own line ("Printed 1 copy (534.1 mm of tape each)") counts the strip, not the labels, and is not shown.
- No Cancel: the printer takes a whole label in well under a second (286 mm in 0.37 s), so stopping ptouch could almost never stop a print.

## 3. CLI contract (from ptouch-rs v0.15.7 source)

These rules apply even when the CLI works perfectly; breaking them produces wrong prints. Source references are to ptouch-rs v0.15.7.

- **Orientation:** PNG width = length along the tape, height = across the tape, upright as read (`crates/ptouch-render/src/bitmap.rs:6-11`).
- **Height must equal the printer's tape pixels exactly.** `print -i` scales any other height with Lanczos3 and re-binarises (`crates/ptouch-cli/src/main.rs:1262-1270`, `crates/ptouch-render/src/image_loader.rs:387-395`). Use `info`'s `Tape width: N px` (at 180 dpi, ptouch-rs's `crates/ptouch-core/src/tape.rs`: 3.5 mm = 24, 6 = 32, 9 = 52, 12 = 76, 18 = 120, 24 = 128; some models, such as the PT-E550W, use fewer, so TapeTyper always takes what the printer reports).
- **Opaque PNG.** Alpha is discarded (`image_loader.rs:380`), so transparent pixels would print as their RGB value. Write 1-bit greyscale, white background.
- **Auto-invert:** if more than half the pixels are black, the CLI inverts the image (`image_loader.rs:397-405`). Guard against it (section 6, step 6).
- **Call:** `ptouch print -i strip.png --binarize threshold`. One image per call (`-i` takes one value, `main.rs:116-118`).
- **`--job-timeout`:** verified (`crates/ptouch-cli/src/main.rs:198-200`, default 600 s, alias `--timeout`); it bounds sending and waiting for the printer's confirmation together. Passed as 30 s + 1 s per 5 mm of strip, so it never cuts off a long label while it is being sent.
- **Completion:** after sending, ptouch waits for a "printing completed" status (`crates/ptouch-core/src/session.rs`, `receive_print_completion`). Through Windows' own driver the PT-D410 never sends it (tested: nothing in 16 s after a 286 mm label), so ptouch would wait until `--job-timeout` and exit 1 with "Label sent, but completion is unconfirmed…". Print therefore runs with `--debug`; the log line "…awaiting device status" marks the end of sending. From there ptouch gets the strip's print time (20 mm/s) + 2 s to confirm; then TapeTyper stops it and counts the job as sent. ptouch's own "completion is unconfirmed" exit counts the same. A real confirmation (e.g. with WinUSB) ends the job at once. Status requests (`info`) work normally right after.
- **`info` output** is plain text (`main.rs:764-821`): parse `Model:`, `Media width: N mm`, `Tape width: N px` (or `unknown`), `Resolution: N DPI`, optional `Errors:`. 3.5 mm tape reports `Media width: 4 mm` (tape.rs lists it as 4); it is read as 3.5 mm (v0.36.0). It exits 0 even when the printer reports an error. Check `ptouch --version` ≥ 0.15.7.
- **Exit codes:** 0 success (stdout `Printed 1 copy (…)`); 1 with `Error: <message>` on stderr for any failure; clap argument errors exit 2. Warnings may also appear on stderr, so only the exit code decides success.
- **No-printer check:** `ptouch print -i a.png -w 120 -o b.png --binarize threshold` runs the same loading and binarisation without a device (`main.rs:870-881, 1198-1225`); `b.png` must match `a.png` pixel for pixel.
- **Driver detail:** on Windows' built-in driver, automatic selection refuses the D410 as "experimental" (`crates/ptouch-core/src/usbprint/mod.rs:160-170`); confirmed on the PT-D410. The selector is used: `ptouch doctor --json` → `usbprint_devices[0].instance_id` → pass `--usbprint <id>` to `info` and `print`. With WinUSB (Zadig), plain calls work.
- **Licence:** ptouch.exe is GPL-3.0-or-later (some parts of its source are also MIT, see its NOTICE); the zip ships `LICENSE`, `LICENSE-MIT` and `NOTICE` from the v0.15.7 tag and a source link (`licenses/ptouch-rs/`), and the source itself: GitHub's archive of the tag, unchanged, as `source/ptouch-rs-0.15.7-source.zip` (`npm run package` checks its SHA-256 and that ptouch.exe is that version). TapeTyper only spawns it, so its own licence is unaffected.
- **Runtime:** the Windows ptouch.exe needs the Microsoft Visual C++ v14 runtime (it imports VCRUNTIME140.dll; ptouch-rs's release notes say so). Neither Electron nor the zip brings it; most PCs have it. The README says so, and the status says what to install when it is missing (section 4).
- **Updating ptouch-rs** (v0.36.0). The shipped version, its files and their SHA-256 are in `third_party/ptouch-rs.json`, the one place to change; `npm run package` refuses any file that does not match it, an exe of another version, and a `SOURCE.txt` or `NOTICE` that names another version. Steps:
  1. Read the release notes and the changes in `crates/ptouch-cli` and `crates/ptouch-core` since the shipped version: anything about `info`, `doctor`, `print`, USBPRINT or the printers in use?
  2. From the release: `ptouch-windows-amd64.exe`, saved as `ptouch-rs/ptouch.exe`, and `SHA256SUMS`; the tag's source archive (`archive/refs/tags/v<version>.zip`) as `ptouch-rs/ptouch-rs-<version>-source.zip`.
  3. `third_party/ptouch-rs.json`: the version, the links, the exe's SHA-256 from `SHA256SUMS`, the archive's as computed. `LICENSE`, `LICENSE-MIT` and `NOTICE` from the tag into `third_party/ptouch-rs/`; the version in `SOURCE.txt` and `NOTICE`.
  4. Without a printer: `PTOUCH_EXE=ptouch-rs/ptouch.exe npm run check:pipeline` (the options TapeTyper passes, `doctor --json`, `info` without a printer, the wording TapeTyper looks for, searched in the exe, the DLLs, a bitmap printed to a file unchanged) and `npm test` (also runs the real exe).
  5. With the printer: `info` with two tapes; a short and a long label printed (the status goes to "Printed" soon after the tape stops); unplugged: "Printer not found".
  6. If the output format changed: `test/fake-ptouch.js`, the parse fixtures and this section's references; `MIN_PTOUCH_VERSION` only if the app needs the new version.

## 4. Window layout

- **Window:** the list on the left and the settings panel on the right, above the bottom bar. Minimum window size 760 × 400. At the first start 960 × 600, centred. When the window closes, its size and place (and whether it is maximized) go into `tapetyper.json`, and the next start opens it there (v0.37.0). If that place no longer lies on a screen (a monitor removed, the resolution smaller), so that too little of the title bar would be on one: the first-start size, centred; a window larger than its screen now is made as large as the screen. In a read-only folder the place is not kept.
- **List area:** the preview is the editor. Labels are stacked vertically, one per row, each the real bitmap scaled to the common row height (section 6, step 7), on a neutral background. The list scrolls vertically. Labels also scroll sideways (a label can be wider than the list); the left column does not. The caret is always kept in view; when the label with the caret fits into the list, the sideways scroll returns to the start. The list shows a vertical scrollbar only when its rows do not fit; a message panel never adds one.
- **Left column** (fixed, never scrolls sideways), two lines per row:
  - First line: row number, checkmark, delete button. The label with the caret has a yellow bar (the accent, 3 px wide, 2 px clear at top and bottom, square corners) at the left edge of this column, and a bold row number (v0.37.0); only that row, not the one a right-click menu acts on (that one has the outline). The row number is the drag handle: it spans the full row height and shows the four-way move cursor and a light shade on hover; the whole column is the handle (no grip). A checkmark marks a printed label, which is also drawn dimmed; clicking it toggles the mark. The delete button (a trash can) removes the label (one undo step); it shows on hover and on the label with the caret, with a clear gap to the checkmark, grey and red on hover. While the right-click menu is open, only the label it acts on shows the trash can and "×1"; the caret's row shows them again when the menu closes, so only one label ever looks current.
  - Second line, small: the label's length ("52 mm"; from 1 m on "1.18 m"), so it never scrolls out of view. It is red and bold when the label is over 1 m, or longer than a Fixed length. After it the copies: a label with more than one copy always shows "×3"; on hover and on the label with the caret a label with one copy shows a muted "×1". A click on it opens a menu with 1 to 10, the current number checked; one undo step. A blank label shows no copies (it is never printed). The copies sit inside the drag handle, but a click on them never starts a drag.
- **Rows:** 14 px apart; no band behind the row with the caret (the yellow bar marks it).
- **Empty list:** one empty label with the caret, and the hint "Type a label. Enter adds the next. Drop a .txt or .csv file to import a list." At a cold start the recent lists can stand under it (Lists). Kept this short on purpose: Shift+Enter is explained in "Keys and about".
- **End of the list:** under the last label in the label column, the quiet text button "Add series…" (on the empty list under the hint). Import has no button there: the hint of the empty list explains it, and it stays in the right-click menu and on file drop. A series is explained nowhere else, so it gets the button.
- **Settings panel:** fixed on the right, as tall as the list area, about 196 px wide. It never covers a label. At the top the open list's name as a menu button (Lists, below), with a small "?" icon button at the right end of that row that opens "Keys and about" (below), as F1 does. The name says what the settings below belong to. The style and align tooltips keep "(all labels)", so the panel still says that it acts on all labels, not on the selection. The controls stand in three groups with a faint line between them (section 12):
  1. Tape.
  2. Font, Size, Style; under the Style row the quiet text button "Clear all formatting (N)".
  3. Length; Align right under it, always shown.

  Captions (small, above the control) only where the value alone does not say what it is: Size, Length, and inside "More options" Frame, Margin and Cut marks. Tape, Font, Style and Align have none: the tape value says "12 mm tape", a font name is drawn in its own font, and the style and alignment icons explain themselves.

  At the bottom "More options", which folds out Frame, Margin and Cut marks.
  - **Tape:** the list's own tape (v0.32.0). A dropdown while no printer with a tape is connected; otherwise read-only text. The same tape in the printer: "18 mm tape · from printer", "· from printer" in the secondary text colour at the caption size; the row keeps the dropdown's height, so nothing below it moves when a printer connects or goes. Values "3.5 mm tape" … "24 mm tape" (v0.36.0), without a caption.
    - **A list keeps its tape** (otherwise the printer's tape would silently turn a 9 mm list into a 12 mm one and lower its sizes for good). The preview always shows the list on its own tape; nothing is lowered or rewritten because of what the printer holds.
    - Another tape in the printer and a list with labels: the row reads "9 mm tape · printer has 12 mm" with the quiet text button "Use 12 mm" under it (two lines in this state only); Print and its menu are disabled, the job summary says "This list is for 9 mm tape; the printer has 12 mm", and Print's tooltip "Put in 9 mm tape, or use 12 mm for this list". "Use 12 mm" changes the list's tape like the dropdown (one undo step; sizes too large are lowered then). Putting the 9 mm tape in makes it printable again.
    - An empty list (no label with text) takes the printer's tape, not as an undo step, when it is opened, whenever the printer reports and as soon as it becomes empty (Clear list, deleting its labels, undo; v0.34.1), and never shows a conflict, so a fresh Scratchpad never asks.
  - **Font:** a dropdown; in the open list every name is drawn in its own font and weight, symbol fonts included. The closed control keeps the UI font. So the list opens quickly the first time, its fonts are loaded while the app is idle after start (section 9, Fonts).
  - **Size:** Auto, Fit two lines (every label in the two-line size, section 6, step 2) or a size in pt. The value shows after it the real height of a capital letter on the tape, in the secondary text colour at the caption size: "Auto · 7.9 mm", "Fit two lines · 2.6 mm", "8 pt · 2.0 mm". Size is one outlined row "− value +", like the zoom control in the bar, as wide as the panel (kept full width, since "Fit two lines · 2.6 mm" would not fit the width of the style buttons); − and + are as wide as the style buttons and give way first, so the value is never cut.
    - − and + step through 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 44, 48, 56, 64 and 72 pt, and the largest size (section 6, step 2) as a last step when it is none of these. From Auto or Fit two lines, − goes to the next step below the size that mode uses now and + to the next step above it, so the first click changes the letters by one step, not to 6 pt. + is disabled at the largest size, − at 6 pt.
    - A click on the value opens a small menu (the app's own, opening downward, as wide as the value) with "Auto" and "Fit two lines", the current mode with a checkmark; a pt size checks neither. It is the way back from a pt size; the pt sizes are not in it.
    - One undo step per click, like every setting; the focus goes back to the label.
    - A pt size above the largest for the tape and font is lowered to it: with a tape or font change in the panel (the same undo step), when an empty list takes a narrower printer tape (not an undo step, like the tape itself), and at start. The render never uses more than the largest.
  - **Style:** B, I, TT, Tᴛ, U̲, S̶ as one segmented control for the list style (section 11).
  - **Clear all formatting (N):** removes the own formatting (style ranges, own alignment and own size) of every label, so all follow the panel again; one undo step. N counts the labels with own formatting. Always shown, disabled at 0, so nothing below it jumps when a label gets its own formatting. It stands here because when the panel's style does not reach some labels (their own formatting wins, section 11), the way out belongs next to the style just changed.
  - **Length:** a dropdown (its own menu, section 12) and, with "Fixed", an mm field next to it.

    | Value | Effect |
    |---|---|
    | Auto | Each label as long as its text needs, at least 10 mm |
    | Same as longest | Every label is as long as the longest non-empty label (never more than 1 m: one label over 1 m must not make the others unprintable) |
    | Fixed | Every label is at least the length in the field, 10 to 1000 mm. A label whose text needs more keeps its own length, and its length in the left column is red; it can still be printed |

    Fixed keeps an mm field: a fixed length is a real measurement (a slot, a drawer front). Choosing "Fixed" starts at the longest label's length (whole mm, at least 10) and puts the focus into the field. Changing the length does not un-mark printed labels. One undo step.
  - **Align:** three icon buttons, left, centre and right, as one segmented control; default Centre. It places the text in a label that is longer than it, and the two lines of a two-line label (section 6, step 3). A label can have its own alignment (right-click menu, Ctrl+L/E/R, section 7). Disabled while it would change nothing (v0.37.0): no label is longer than a line with ink (Length Auto, no label at the 10 mm minimum, no two lines of different width; Fixed or "Same as longest" no longer than the labels). The choice stays faintly visible and nothing moves; the tooltip says "Takes effect when labels are longer than their text (Length) or have two lines." (a disabled button shows its tooltip). The right-click Align row follows the same rule for its label, with "Takes effect when the label is longer than its text (Length) or has two lines."; Ctrl+L/E/R then change nothing, and the first such press of a session says "Align changes nothing here. It takes effect when the label is longer than its text (Length) or has two lines." in the message panel, later ones stay quiet.
  - **mm fields** (Length "Fixed", Margin "Custom"): the unit "mm" stands right after the number, not at the far end of the field. Only digits (and for the margin one decimal with a point or a comma) can be typed. Enter or leaving the field applies it and returns the focus to the label; Escape restores the value. Fixed takes whole mm, Margin one decimal. A field that is hidden (Custom given up for a preset) never writes its text back.
  - **More options:** a text button with a chevron at the bottom of the panel. A click folds its options out under it, in place; a second click folds them in. It starts folded in at every launch; its state is not saved. Options added later that are rarely changed go here too. Inside:
    - **Frame** (first; under "More options" from v0.28.1, since most labels have none): a segmented control of four icon buttons, None, Thin, Medium and Thick (a rectangle drawn with a growing line: 0.3, 0.6 and 1 mm), and next to it the icon toggle "Rounded corners", disabled while the frame is None. List setting only; the selection pop-up has no frame. Buttons, not a number to type: typing millimetres is not intuitive for a frame or a margin. Geometry in section 6, step 4.
    - **Margin**, the white left and right of the text, the same on both sides: the buttons Narrow, Normal and Wide (1, 2 and 4 mm; Normal is the default) and Custom, which shows an mm field (0 to 20 mm) under the buttons. Custom keeps the last custom value: choosing it again after a preset brings that value back. A value that is none of the presets shows as Custom; once chosen, Custom stays chosen while the app runs, even when its value is 1, 2 or 4 mm. With a frame the margin counts from the inside of the frame line.
    - **Letter spacing:** the buttons Narrow, Normal and Wide (words, like Margin; Normal is the default): −0.03 em, 0 and +0.08 em of the font size after every character, the same gap for every style (small caps, superscript and subscript included). Narrow makes labels shorter (a slot, less tape); Wide makes letters easier to tell apart on narrow tape. It changes the label's length, caret positions and hit-testing (measured on the same canvas) and both lines of a two-line label. Underline and strikethrough run under the gaps and stop at the last letter. At the end of a label the caret stands after the last letter's gap, where the next letter goes. A list setting: it does not un-mark printed labels; one undo step. Buttons, not a stepper or a number field: at 180 dpi only a few gaps differ visibly, the setting has no unit people know, and Margin next to it uses words too.
    - **Cut marks:** four icon buttons, each a small label edge with its mark: Ticks (default: two short stubs), Line, Dashed line and None (the plain edge). Buttons, not a dropdown: four fixed, visual choices that a small picture tells apart, one click, the current one visible. Every label edge gets the mark (section 6, step 5).
    - While any option inside is not at its default (Frame None; Margin Normal, 2 mm; Letter spacing Normal; Cut marks Ticks), "More options" is marked as changed (bold, with a yellow dot after it; section 12), folded in or out, and so is the caption of each changed option inside. Its tooltip then names the changes: "Changed: Frame Thin (rounded), Margin 5 mm, Letter spacing Wide, Cut marks Line". With everything at its default it is in the primary text colour, with the tooltip "Frame, margin, letter spacing and cut marks".
  - Like the other panel buttons, a click in the panel does not take the focus from the label. A click on the empty space of a row or on a caption presses nothing (a caption over a group of controls is not a `<label>`).
  - With "More options" open, the panel may need scrolling in a low window (accepted).
- **Selection pop-up:** all eight style buttons in a small panel above the selected text, shown only while text is selected (section 11).
- **Bottom bar, left to right,** in three groups with a wider gap between them: status dot with printer and tape (click checks the printer again), job summary (it follows the status with the same " · " spacing as inside it), free space (shows "Printing… 0:12" while printing); then the Clear button, the zoom control (`−`, "Zoom" or "Reset", `+`; section 6, step 7) and the Dots button (a toggle; an icon without text: a small grid with some squares filled); then Export PNG and the Print button. The buttons keep their place whatever the status says. The tape width shows in both the panel and the bar, and the count in both the job summary and the Print button, on purpose.
- **Printer not found:** the status reads "Printer not found. Check USB and power." followed by an info icon (ⓘ). Hovering or clicking the icon shows "Still not found? Some setups need the WinUSB driver, which you can install with the Zadig tool." (WinUSB is the driver, Zadig installs it; the PT-D410 also works with Windows' own driver, section 3.) A click pins the hint; a click elsewhere closes it. On Linux the hint reads "Still not found? On Linux, ptouch needs a udev rule to reach the printer. The ptouch-rs packages install one."; on macOS there is no hint and no icon.
- **A printer at another resolution** (v0.36.2): the status reads "✕ PT-9700PC prints at 360 dpi; TapeTyper works with 180 dpi printers only." and Print is disabled.
- **ptouch.exe cannot start** (v0.35.3): it needs the Microsoft Visual C++ Redistributable (section 3, Runtime). If Windows ends it for a missing DLL (0xC0000135), at the version check or at `info`, the status reads "✕ ptouch.exe could not start: install the Microsoft Visual C++ Redistributable. Typing and Export still work." and its tooltip "Download it from Microsoft: " with the link to Microsoft's page of the current downloads.
- **TapeTyper could not start** (v0.36.2): if the window's start fails, a panel over the window (the error look of the message panel) reads "TapeTyper could not start." and "Your lists are unchanged. Close TapeTyper and start it again. If this keeps happening, the text below says what went wrong.", then the error and a few lines of where it happened, selectable; the bar and the settings panel are hidden, since nothing in them would work. An error nothing caught in the main process writes the pending saves and shows Windows' error box once per session: "TapeTyper ran into an error: … If something no longer works, close TapeTyper and start it again."; the app keeps running.
- **Messages:** a small panel floating above the bottom bar over the bottom left of the list, at most two thirds of the list's width, shown only while there is a message. It wraps onto more lines instead of cutting the text and never replaces the printer status or the job summary. Two kinds:
  - A **result** (print, export, import, series) and a start-up fact (font missing, file renamed) go at the next change to the list, a click on the panel or its ✕.
  - A **notice** that is still true ("settings are not saved this session", "could not save", "label too long") stays without ✕ until it is no longer true.
  - An **error** is the same panel with a light red background, a red border and dark text, and no mark in front of the text, so it reads as an error from the corner of the eye. A ✕ in a message only ever means "close", at its right end. The bar itself never turns red. The panel never takes the focus, and the list scrolls so the row with the caret is never under it.
- **Lists** (v0.32.0): the list in the window is always saved, and TapeTyper always starts with the **Scratchpad** as it was left; named lists change only in a session where they were opened on purpose.
  - **Scratchpad:** the always-there list without a file name of its own, `Lists\Scratchpad.tapetyper` next to the exe. It never empties on its own; a missing file is made again, empty, without a notice. Its name button's tooltip: "Scratchpad: saved automatically. Save list as… keeps these labels under a name."
  - **List files:** one `.tapetyper` file per list (JSON: settings with the tape, labels, printed marks). Every change is written into the open list's file 500 ms later. A list file that cannot be read is never renamed or changed; the Scratchpad and `tapetyper.json` are renamed when broken (section 9, store.ts).
  - **The list menu:** the list's name with a chevron at the top of the panel ("Scratchpad ⌄", "Fuse box ⌄"), the "?" at the right end of that row. A click opens a menu downward (the app's own): "Scratchpad" (checked while open); a separator and the recent lists, newest first, at most 5, the open one checked; a separator, "New list…" (Ctrl+N, v0.37.0), "Open list…" (Ctrl+O), "Save list as…" (Ctrl+S), "Import list…" (the .txt/.csv import, without a shortcut; also on file drop and in the right-click menu). Two recent lists with the same name show their folder after it ("Labels · House"); each recent entry's tooltip is its path (v0.34.1). While printing, "Scratchpad", the recent lists, "New list…" and "Open list…" are disabled (section 8). The name button's tooltip for a named list: its full path, then "Saved automatically". A recent list that is gone: the error message "Fuse box was not found; removed from the recent lists.", the open list stays.
  - **New list…** (Ctrl+N, v0.37.0): the Windows save dialog with the title "New list", starting in the last folder used, the name "New list" suggested, the system asking before it replaces a file. An empty list with the open list's settings (tape, font, size, spacing and the rest) is written there and opened, like Open list…; the list shown before (the Scratchpad too) stays as it was. Cancel changes nothing. Choosing the Scratchpad's own file or the open list's file is refused ("That is the Scratchpad; choose another name.", "That is the open list; choose another name."). Why the dialog first: a named list lives in a file, so it needs its name at once; an unnamed list is what the Scratchpad is.
  - **Open list…** (Ctrl+O): the Windows open dialog, filtered to `.tapetyper`, starting in the last folder used (at first `Lists`). The list shown before is already saved, so nothing asks. Undo starts fresh on every open and switch (an undo must never carry labels from one file into another). Opening `Scratchpad.tapetyper` goes to the Scratchpad. A file that cannot be read: "Could not open Fuse box: not a TapeTyper list.", the open list stays. A list file is read like an import: UTF-8, or UTF-16 with its BOM (v0.34.2). What a hand-edited file gets wrong is put right on reading (v0.34.2): a tape width no TZe tape comes in gives the default tape; a second label with the same id, and a label with the id "__proto__", get a new id (none is dropped); a style range that would split a character of two UTF-16 units moves out to the whole character; text over 2,000 characters is cut. A font the list asks for that is missing: the default, with a message, as at start.
  - **Save list as…** (Ctrl+S; there is no plain Save, everything saves itself): the Windows save dialog, starting in the last folder used (at first `Lists`), the system asking before it replaces a file; the result "Saved as House". From the Scratchpad its labels, printed marks and settings go into the new file, which is then the open list, and the Scratchpad is left empty with the same settings; undo keeps its history. From a named list a copy under the new name, which is then the open list; the old file stays as it was; this is also how a list is renamed. Deleting and moving lists is done in Explorer. Saving as the Scratchpad's own file is refused: "That is the Scratchpad; choose another name."
  - **Opening from outside:** a `.tapetyper` file dropped on the window opens it (a .txt or .csv is still imported; with several files the first list opens and the rest is left, with a message). Started with a file (a drop on TapeTyper.exe or its shortcut, or a double-click after the user chose TapeTyper once in Windows' "Open with"), TapeTyper opens that file instead of the Scratchpad; a second launch with a file opens it in the running window. Moving the app folder means choosing "Open with" once more.
  - **Recent lists at a cold start** (only when there are any, and not when started with a file), one click each: when the Scratchpad is empty under the empty-list hint, the caption "Recent lists" and the names as quiet text buttons; when it has labels in the start message, "Recent lists: House · Fuse box", the names as underlined links. Never both. They go at the first change or when a list is opened (the message also on its ✕). Several start-up notices share the message panel in one text (a missing font and the recent lists), so none hides another; an error still shows alone.
  - **Example lists** (v0.33.1): three ordinary list files in `Lists` next to the exe, where "Open list…" starts, so a new user sees what TapeTyper can do without reading anything. No subfolder; each name starts with "Example - " so they sort together and are not taken for one's own, and ends with the tape they are for: `Example - Fuse box (12 mm)`, `Example - Parts drawers (6 mm)`, `Example - Jam jars (18 mm)`. Each has 5 or 6 labels showing a pattern and one more at the end to continue it. In English. They are kept in `examples/` in the project and copied into `Lists` when packaging.
    - Their labels and settings are in the files in `examples/`, which are the reference.
    - Together they show equal lengths, Fixed, bold on part of a label, all caps, letter spacing, two lines, frames and rounded corners, cut marks, and three tapes. Copies, a label's own size and the Dots view are not shown; they are easy to find (the "×1", the right-click menu, the bar).
    - They are ordinary files: opening one and editing it changes it; they can be deleted in Explorer; unzipping a new version over the folder brings them back (the Scratchpad and one's own lists are never in the zip). They are not added to the recent lists. Opening one with another tape in the printer shows the tape conflict and "Use … mm" (Tape, above).
- **Right-click menu**, opens at the pointer: on a label "Print this label only" (v0.28.1: that label alone, each copy, printed or not, like "Print selected" for a label without moving the caret; disabled for an empty label, while printing and without a printer), "Mark as printed" / "Mark as not printed" (same as clicking the checkmark; disabled for an empty label), "Duplicate label" with the shortcut Ctrl+D, "Clear formatting" (section 11; enabled only when it changes something), a row "Align" with the three alignment icons for the label's own alignment (the current one marked; choosing the list's alignment removes the label's own), a row "Size" for the label's own size (below), "Import list…", "Add series…", then a separator and "Delete label" last, away from where the menu opens under the pointer. On empty space only "Import list…" and "Add series…". "Add series…" on a label adds the series right after that label, and the rest of the list moves down (v0.28.1); on an empty label the series takes its place, so on the empty list it starts in row 1 (v0.34.1); on empty space and under the last label it adds at the end. While the menu is open, the label it acts on is outlined and is the only row with the trash can (left column). Right-click does not move the caret. Escape or a click elsewhere closes it.
- **Duplicate label** (Ctrl+D and the right-click menu, v0.30.0): the copy goes right after the label, with the same text, style ranges, own alignment, own size and copies; it gets a new id, so it is not marked printed. The caret goes into the copy: at the same place, a selection kept, when it was in that label; from the right-click menu on another label at the copy's end. One undo step; an empty label can be duplicated too. No button: Ctrl+D is the shortcut word processors and many editors use, and "Keys and about" lists it.
- **A label's own size** (the right-click row "Size", v0.31.0): "− value +", like the panel's Size. The value shows the size the label really uses with its letter height (a two-line label under Auto: its smaller letters): in the secondary text colour while the label follows the panel ("Auto · 5.8 mm"), marked as changed when it has its own ("14 pt · 3.5 mm" bold, with a yellow dot after it; section 12), as the Align row is grey or in the accent colour. − and + step through the panel's steps from the size the label uses now, up to the largest for the tape and font; a click on the value gives the label back to the panel's size. Unlike the other rows the menu stays open for all three, so several clicks go in a row and the label shows each size; each click is one undo step; Escape or a click elsewhere closes it. An own size is a pt size (section 6, step 2), also when the panel says Fit two lines; the panel's size no longer reaches that label. It is own formatting (section 11) and part of the printed signature, so giving a printed label its own size takes its checkmark away (section 8). No shortcut: < and > sit on different keys on German and US keyboards. Not in the selection pop-up: size belongs to a label, not to a range ("mixed sizes within a line" stays out of scope, "Not planned"). The row height does not change; only the letters do.
- **Clear button:** clicking it always opens a menu (upwards); it has no default action (section 8).
- **Print button:** a split button. The main part runs the default action; the arrow part next to it opens a menu (upwards), so it is visible at a glance that there are more options. It is at least as wide as with the text "Print all again" (the old label for everything printed; the width stays), so the buttons to its left never move when its label changes. With everything printed (v0.37.0) the main part reads "All printed" and is disabled, while the arrow part stays enabled and yellow, so the menu's reprint choices stay in view.
- **"Add series"**, from "Add series…" under the last label or in the right-click menus: a dialog inside the window, over the list, modal (a click outside does nothing; Tab stays inside and selects a field's text).
  - Fields "Text before", "From", "To", "Text after". Under them a preview line with the first two and the last label: "Port 01, Port 02, … Port 24". Buttons "Cancel" and "Add 24 labels" ("Add 1 label"; "Add labels", disabled, while there is nothing to add). Enter adds, Escape cancels. It opens with the focus in "Text before", its text selected; the fields keep their values while the app runs.
  - From and To are whole numbers (0 to 9999) or single letters (A to Z, a to z). Leading zeros set the width: "01" to "24" gives "01", "02", … "24"; a leading zero in To counts too, so "24" to "01" counts down "24" … "01". To may be smaller than From; then the series counts down. Spaces around From and To are ignored; Text before and Text after are kept as typed.
  - At most 500 labels. While a field is wrong the Add button is disabled and the preview line gives the reason in red: "From and To must both be numbers or both be letters", "Both letters must be capitals, or both small letters", "Numbers go from 0 to 9999", "At most 500 labels". While From or To is empty the line is empty.
  - The labels are added like an import, at the end of the list or after the right-clicked label (above), as one undo step, with the result "Added 24 labels". They take the list style, 1 copy and no own alignment.
  - No step size and no patterns in the label text.
- **"Keys and about"**, from the "?" in the panel heading and F1. Why: nothing else in the app tells anyone that Shift+Enter makes a second line, nor the other keys, and the GNU GPL expects an interactive program to show its licence notice; one small sheet does both. A dialog like "Add series" (inside the window over the list, modal; Escape, Enter, F1, "Close" or a click outside it closes it (v0.37.0: the click outside; nothing can be lost in it, unlike "Add series", which a click outside leaves open), and the focus goes back to the label). About 460 px wide; its text has the keyboard focus, so arrow keys and Page Down scroll it when the window is low (without a focus ring: it only shows text, and its scrollbar says it scrolls; v0.37.0); Tab moves between the text and Close. At the top the logo (`assets/logo/tapetyper-logo.svg`, 180 px wide; v0.37.0) in place of the title "TapeTyper" (kept as a heading for screen readers), and beside it, as one header block, "Version 0.37.0" (the version from the build) and under that "Label editor for Brother P-touch printers" in the secondary text colour. Then three parts with small captions:
  - **Keys** (key left, what it does right), in the sheet's own words (`ui/helptext.ts`): Enter: next label (splits at the caret). Shift+Enter: a second line. Backspace at the start, Delete at the end: join with the label before or after. ↑ ↓: the line or label above or below. Alt+↑ ↓: move the label. Ctrl+D: duplicate the label. Ctrl+B, Ctrl+I, Ctrl+U: bold, italic, underline. Ctrl+L, Ctrl+E, Ctrl+R: this label left, centred, right (when it is longer than its text). Ctrl+Z, Ctrl+Y: undo, redo. Ctrl+N, Ctrl+O, Ctrl+S: new list, open a list, save the list under a name. Ctrl+P: print (what the Print button does). Ctrl and − + 0: smaller, larger, standard size. Win+.: symbols and emoji (from Windows). Escape and F1 are not listed; nor are the panel's keys (↑ ↓ on a dropdown, Alt+↓ or F4, the arrows in a menu): standard Windows behaviour.
  - **Mouse:** drag a row number: move the label. "×1": copies. The checkmark: printed or not. Right-click a label: everything you can do with that label. Double-click, triple-click: a word, the whole label. Ctrl+wheel: smaller, larger (v0.37.0). Drop a .txt or .csv file on the window: import it. Drop a .tapetyper file: open the list.
  - **About:** "Free software under the GNU General Public License, version 3 or later, with no warranty. Copyright © 2026 sootkite." "Prints with ptouch-rs by Huang Rui (GPL-3.0-or-later). The font DIN Dortmund is based on Alte DIN 1451 Mittelschrift by Peter Wiegel (SIL Open Font License 1.1)." "Licences and source: the folder licenses next to TapeTyper.exe." "To use DIN Dortmund in other programs, install the font files in licenses\DIN Dortmund." Last (v0.37.0): "To open lists from Explorer with a double-click, choose TapeTyper in "Open with"."
  - No links (the app does not go online). The texts live in one module (`ui/helptext.ts`), so the sheet and this plan stay in step.
- **Keyboard focus:** after a setting is chosen, and on Escape, the focus returns to the label with the caret, so typing always continues in the label. While a dialog is open, no key reaches the label, and shortcuts and file drops wait.
- **Menus and the keyboard** (v0.37.0; every menu: the list menu, Size, Tape, Length, Clear, Print, copies, right-click): a menu opened from the keyboard (Enter or Space on its button) starts on its current choice, or else on its first entry; one opened with the mouse leaves the focus in the label until the first ↑ or ↓ takes it into the menu. ↑ and ↓ move between the entries (a row of buttons, such as Align in the right-click menu, is one line; ← and → move inside it), Home and End go to the first and last, Enter or Space picks, Escape and Tab close the menu and the focus goes back to the label. Tape and Length, while closed, change with ↑ and ↓ (Home, End) at once and keep the focus, as a Windows dropdown does; Alt+↓ or F4 opens their menu. So does the native Font list, which keeps the focus after a change from the keyboard (only a pick with the mouse returns to the label). In the Size row ↑ makes the letters larger and ↓ smaller, the focus staying; Alt+↓ or F4 on its value opens its menu. The list's name, Clear and the Print menu button open their menu on ↑ or ↓ too (switching lists or clearing straight from an arrow key would be too much).
- **Tooltips:** every control of the panel and the bar has one; short, says what happens, the shortcut in brackets where there is one. A dropdown's tooltip sits on the closed control and explains every choice (the open list of a dropdown cannot be relied on to show tooltips).

  | Control | Tooltip |
  |---|---|
  | "?" in the panel heading | Keys and about (F1) |
  | Tape (no printer) | The tape this list is for. An empty list takes the printer's tape. |
  | Tape (from printer) | Set by the tape in the printer – with another tape: This list is for 9 mm tape; the printer has 12 mm |
  | "Use 12 mm" | Make this a list for 12 mm tape (sizes that do not fit are made smaller) |
  | List name at the top of the panel | Scratchpad: saved automatically. Save list as… keeps these labels under a name. – a named list: its path, then Saved automatically |
  | Font | Font of all labels. Each name in the list is shown in its own font. |
  | Size value | Auto: the largest letters that fit the tape. Fit two lines: the size for two lines, on every label. − and +: a fixed size in pt. – after a blank line: Capital letters are 4.5 mm high on the tape. 6 mm tape prints at most 4.5 mm high. |
  | Size − and + | Smaller letters; Larger letters; at the largest size: The capital letters already fill the tape |
  | Style buttons | In the panel the name with "(all labels)" ("Bold (all labels)"); Small caps: "Small caps: small letters as small capitals (all labels)". In the pop-up the name and its shortcut ("Bold (Ctrl+B)"). (The shortcuts act on the selection or the label, not on the panel's list style, so the panel does not name them.) |
  | Align buttons | In the panel: Align left / Centre / Align right "(all labels)" – then: Takes effect when labels are longer than their text (Length) or have two lines. (v0.37.0). In the right-click row: Align left (Ctrl+L), Centre (Ctrl+E), Align right (Ctrl+R) (the shortcuts set the current label's own alignment). Disabled (v0.37.0): that second line alone; in the right-click row "Takes effect when the label is longer than its text (Length) or has two lines." |
  | Clear all formatting (N) | Remove the own formatting, alignment and size of every label, so all follow the panel |
  | Length | Auto: each label as long as its text. Same as longest: every label as long as the longest. Fixed: every label at least the length you enter. |
  | Fixed field | Length of every label, 10 to 1000 mm. A longer text keeps its own length, shown in red. |
  | Frame buttons | No frame; Thin frame (0.3 mm); Medium frame (0.6 mm); Thick frame (1 mm); Rounded corners |
  | More options | Frame, margin, letter spacing and cut marks – or, while something is changed: Changed: Frame Thin, Margin 5 mm |
  | Letter spacing buttons | Narrow: letters closer together, shorter labels; Normal; Wide: letters further apart, easier to read on narrow tape |
  | Margin buttons | Narrow: 1 mm; Normal: 2 mm; Wide: 4 mm, each "of white left and right of the text"; Custom: your own width in mm |
  | Right-click Size row | On the value: This label's size. Click: back to the size of all labels. – while it follows the panel: The size of all labels; − and + give this label its own. On − and +: Smaller letters (this label); Larger letters (this label); at the largest: The capital letters already fill the tape |
  | Cut marks | Ticks: short marks at the top and bottom. Line or dashed line: across the tape. None: no marks. |
  | Printer status | The printer's detail, then "Click to check the printer again" |
  | Clear | Remove printed labels or clear the list |
  | −, Reset, + | Zoom out (Ctrl+−); "Size 2 of 7 (standard is 3). Back to the standard size (Ctrl+0)"; Zoom in (Ctrl++) |
  | Dots | Show the printer's dots: each dot as a square, as it prints |
  | Export PNG | Save all labels as one PNG strip |
  | Print | What the button will print, with its shortcut (v0.37.0): "Print the 9 labels (Ctrl+P)", "Print the 7 new labels (Ctrl+P)", ("Print the label (Ctrl+P)" for one); with everything printed "Everything is printed. To print again: the arrow next to it, or click a label's checkmark."; with nothing to print "Nothing to print yet" |
  | Print menu arrow | More print options |
  | Row number | Drag to move this label |
  | Length in the left column | Length of this label on the tape |
  | "×N" | Copies of this label |
  | Checkmark | Printed. Click to mark it as not printed. – on an unprinted label: Click to mark it as printed. |
  | Trash can | Delete label |
  | "Add series…" | Add numbered labels, such as Port 01 to Port 24 |
- Only one menu is open at a time. The window opens with the caret in the first label. The list stays editable while printing; the job uses a snapshot. While printing, the Print button stays in place, disabled. While printing no other list can be opened (v0.34.1: the print's marks belong to the list that printed): the list menu's lists and "Open list…" are disabled, and Ctrl+O or a dropped list file shows "Printing… Another list can be opened when the print has finished."; a list from a second launch opens when the print has finished.

## 5. Data model

**Saved files keep opening:** lists saved by any published version keep opening with all their labels and settings. Loading checks every value; a missing or bad one gets its default, so a new setting needs nothing more. A renamed or changed setting is also read in its old form. A newer list in an older version need not open. Every list file starts with its format version, `"version": 1` (`LIST_FORMAT_VERSION`, v0.36.2, before the first public release); a file without one counts as 1. The version goes up only when the format changes in a way an older TapeTyper would get wrong. A list with a higher version is not opened ("Could not open House: it was saved by a newer TapeTyper."), since every change is saved at once and would drop what this version does not know; a Scratchpad with a higher version is shown but nothing is saved that session ("The Scratchpad was saved by a newer TapeTyper; it is left unchanged and nothing is saved this session."), and it is not renamed. `tapetyper.json` (app state only) carries no version.

```ts
// shared/types.ts
export type Mm = number;
export type Dots = number;
export type Align = 'left' | 'center' | 'right';
export type FrameChoice = 'none' | 'thin' | 'medium' | 'thick';
export type CutMarks = 'ticks' | 'line' | 'dashed' | 'none';

export interface ListFile {               // a .tapetyper file (v0.32.0): the Scratchpad or a named list;
                                          // written with "version": 1 first (see above)
  settings: Settings;                     // the list's settings, its tape included
  labels: Label[];
  printed: Record<string, string>;        // label id -> signature as it was printed (section 8)
}
export interface AppFile {                // tapetyper.json next to the exe (v0.32.0): app state only
  recent: string[];                       // named list files, newest first, at most 5
  lastFolder?: string;                    // where Open and Save list as… start
  tapeDots: Record<string, Dots>;         // "180:18" -> 120; learned from `ptouch info`,
}                                         // seeded with the 180-dpi rows of tape.rs

export interface Label {
  id: string;                             // stable key for undo, drag, render cache, printed marks
  content: TextContent;
  copies?: number;                        // 1 to 10 printed pieces; missing = 1
  align?: Align;                          // the label's own alignment; missing = the list's
  size?: number;                          // the label's own size in pt; missing = the list's
}
export interface TextContent {
  kind: 'text';
  text: string;                           // at most one '\n' (two lines); at most 2,000 characters
  spans?: StyleSpan[];                    // style ranges (section 11); UTF-16 indices
}

export interface Settings {               // apply to the whole list
  tapeMm: number;                         // the list's tape, one of the TZe widths (3.5 to 36 mm)
  font: { family: string; weight: number };   // default DIN Dortmund 400
  size: { mode: 'auto' } | { mode: 'two-lines' } | { mode: 'manual'; pt: number };
  style: TextStyle;                       // the list style (section 11); default plain
  length: { mode: 'auto' } | { mode: 'longest' } | { mode: 'fixed'; mm: number };   // mm 10 to 1000
  frame: FrameChoice;                     // default none
  frameRound: boolean;                    // rounded corners; default off
  marginMm: number;                       // side margin, the same left and right, 0 to 20 mm; default 2
  align: Align;                           // the list's alignment; default centre
  cutMarks: CutMarks;                     // default ticks
  letterSpacing: 'narrow' | 'normal' | 'wide';  // under "More options"; default normal
}

export interface PrinterState {
  phase: 'checking' | 'ready' | 'absent' | 'error' | 'printing';
  selector: string[];                     // [] or ['--usbprint', id] (section 3, driver detail)
  model?: string; dpi?: number;
  tapeMm?: number; tapeDots?: Dots;       // undefined = no tape / unknown
  message?: string;                       // human text for the status bar
  detail?: string;                        // ptouch's own text behind the message (tooltip)
}

export interface Bitmap { width: Dots; height: Dots; px: Uint8Array }  // 1 byte per dot, 1 = ink

// renderer only
export interface Selection { labelId: string; start: number; end: number }
export interface Snapshot { labels: Label[]; settings: Settings; sel: Selection }  // undo; excludes `printed`
export interface LabelKey { text: string; spans?: StyleSpan[]; align?: Align; size?: number }   // what a label's picture depends on
```

`LabelKey` is the one key of the render cache, the background queue and print jobs, so a new per-label attribute is added in one place.

Layout constants live in code, not in Settings. Values: side margin 2 mm (the default of the Margin setting), vertical margin 0.5 mm, minimum length 10 mm (a choice, not a limit of the printer or of ptouch-rs), tick length 1.5 mm but at most 15% of the label height, supersampling 4×, ink threshold 0.4, the standard row height of section 6, step 7.

## 6. Rendering pipeline

All conversions are pure functions in `render/geometry.ts`.

1. **Units:** `dots = round(mm × dpi / 25.4)`; `pt → dots = pt × dpi / 72`. Label height H is the printer's `Tape width: N px`, or the cached value for the chosen tape; never computed from mm.
2. **Size:**
   - **Auto:** measure the font once at 100 px with `measureText('ÄÖÜÅÉÊÇgjpqyß|')` (actual ascent and descent; covers Western European accents and descenders), scale so ascent + descent = H − 2 × vertical margin, floor to whole dots, cache per font and weight. Every one-line label shares one size and one baseline (rounded to a whole dot), so "ace" and "Äg" come out the same size.
   - **Two lines:** a two-line label uses its own size, the same for both lines: with Auto, the largest size at which two measured blocks and a gap of 0.5 mm fit between the vertical margins; with a manual size, that size, or the largest that fits if it is too big. The two lines are centred together. One-line labels are not affected, so a list can hold big one-line and small two-line labels; the letter height in the Size control is the value for one-line labels.
   - **Fit two lines:** every label, one-line or two-line, uses the two-line Auto size; a one-line label is centred between the vertical margins in that size. For a batch that hangs side by side (a fuse box, a patch panel) the letter heights are then all the same. It is a Size choice, not a switch elsewhere: Size is where the letter height is set, and a manual size that fits two lines already gives every label one size.
   - **A label's own size** (section 4) is a manual size for that label alone; the render cache gives it the list's params with that pt size.
   - **Manual sizes** (pt): placed centred between the vertical margins. The largest is the largest whole pt at which the font's capital letters (the ink height of "H") fit the printable height H; it depends on tape and font (DIN Dortmund on 6 mm tape: 18 pt, capitals 4.5 mm). Up to Auto everything fits; between Auto and the largest, accents and descenders are cut at the edges of the printable area, and the preview shows it (it is the printed bitmap). A size whose ascent + descent do not fit is placed so that its capital letters stand centred in H. When the tape gets narrower and the size no longer fits, it is lowered to the new largest. The printable heights in dots are in section 3.
3. **Length and placement:** a line's content is its ink width (`actualBoundingBoxLeft + Right`), widened to the text origin when it starts with spaces and to its advance width when it ends with spaces. Its own length = max(minimum length, content + 2 × side margin); a two-line label takes the longer line's. The Length setting raises it: Same as longest to the longest non-empty label's own length (at most 1 m), Fixed to its mm. When the label is longer than a line, the line is placed by the alignment (the label's own, else the list's): left puts its left edge at the side margin, right its right edge, centre leaves the same white on both sides. Each line of a two-line label is placed on its own.
4. **Rasterise:** draw on a 4× canvas (white fill, black text), context created with `{ willReadFrequently: true }` and default alpha. `willReadFrequently` keeps the canvas in software, so reading it back on every keystroke does not cost a GPU readback; a non-opaque context avoids subpixel (ClearType) antialiasing. Coverage per dot = 1 − mean of R, G and B over its 4×4 block / 255; a dot is ink if coverage ≥ threshold. Snap text x and baseline to whole dots. Using all 16 samples per dot gives even stem widths at 180 dpi; thin strokes below the threshold vanish, which is why weight and threshold were chosen together on the printer. Underline and strikethrough are drawn per line; the first line's underline stays above the second line. The font string names the symbol fallback fonts (section 2, Symbols) after the label's font, and the text is drawn with the emoji marker as the text marker (section 2, Symbols). Letter spacing (section 4) is the canvas's `letterSpacing`, set for measuring and for drawing, so caret positions and the length follow.
   - **Frame:** a rectangle around the label (both lines of a two-line label). Line widths: Thin 0.3 mm (2 dots at 180 dpi), Medium 0.6 mm (4 dots), Thick 1 mm (7 dots). Top and bottom lines lie at the edge of the printable area: the printer cannot print the outer 0.5 to 0.9 mm of the tape, so that much white always stays outside the frame. Left and right lines stand 1 mm inside the label's ends, clear of the cut marks, which stay. With a frame the vertical margin is the line width + 0.5 mm and the side margin is 1 mm + line + the Margin setting, so Auto makes the text a little smaller. Square corners are set as exact dots after averaging; rounded corners (radius 1.5 mm, at most a third of the tape height) are drawn on the 4× canvas, so the curve is averaged like the text. The tape can sit slightly off-centre, which a frame shows as uneven white above and below.
5. **Cut marks:** each label bitmap gets a mark at its left and right edge, 1 dot wide, so neighbours in a strip mark their cut 2 dots wide; the start of the first label and the end of the last get a mark too (they show where to trim the blank tape around a job). Ticks (default): from the top and bottom of the printable area, tick length = min(1.5 mm in dots, round(0.15 × H)): 5 dots on 6 mm tape, 8 on 9 mm, 11 on 12 and 18 mm. Line: the whole height. Dashed line: the whole height, 4 dots on and 4 off from the top. None: no marks. Preview rows show their marks, so a row is always exactly what prints. (Considered and dropped: marks only between labels; it was hard to word, rarely needed, and would have made a printed label differ from its row.)
6. **Strip:** `strip(labels)` takes an ordered list of labels (not always the whole list) and joins their bitmaps end to end, each label once per copy. Guard: if ink covers 50% or more of the strip, add white padding so the CLI does not invert it. Encode as opaque 1-bit greyscale PNG (bit depth 1, colour type 0), about 60 lines in the main process using Node's zlib and a CRC32 function. Export PNG uses the same function on all non-empty labels, regardless of printed marks, each once per copy.
7. **Display:** every tape is shown at one height, that of 12 mm tape, so changing the tape does not change the size of the rows and nothing has to be zoomed (v0.33.0). R, the zoom's row height, is the height of 12 mm tape's printed part; every row shows the whole tape (see "Tape edges").
   - **Row height:** R is a whole multiple of 32 device pixels. 32 is the height of 6 mm tape in dots, so the narrowest tape is always enlarged by a whole number. Standard R = the multiple nearest to 45 CSS px, which is 12 mm on screen at Windows' 96 dpi, the size of the most common tape, but at least 2 × 32 device px: 64 device px at 100%, 125% and 150% Windows scaling, 96 at 200%.
   - **Tape height and scale** (v0.33.0): the tape is T = R × W12 / 76 device px tall on screen, W12 the 12 mm tape's width in dots from its mm (12 × dpi / 25.4, not rounded) and 76 its printable height on the PT-D410: 71.6 when R is 64, so rows are 72 device px for every tape at the standard size. Each tape is drawn at f = T / W, W its own width in dots from its mm: 12 mm R / 76 (0.84 at the standard size), 18 mm 0.56, 9 mm 1.12, 6 mm 1.68. The printed part is round(H × f) tall and the white edges share the rest of T (one device px more below when it is odd). Letters at Auto therefore look biggest on 18 mm tape and smallest on 6 mm, as on the real tape. 6 mm tape is not shown with whole-number dots at any zoom size (f = R / 38); its dots get edges up to one device pixel soft, like 9 mm (section 10, item 3).
   - **Scale:** f as above. The display canvas is round(L·f) × round(H·f) device pixels; CSS size = canvas size ÷ `devicePixelRatio`. Row positions are snapped to whole device pixels. Ink dots black (grey on printed labels), the rest white.
   - **f a whole number:** nearest-neighbour; each dot is an f × f square.
   - **f above 1, not whole** (for example 9 mm tape, 1.12×): enlarge by ceil(f) with nearest-neighbour, then shrink to R with averaging. The dots stay even squares with edges at most one device pixel soft. Nothing is smoothed beyond that: the coarseness of narrow tape must stay visible.
   - **f below 1** (for example 18 mm tape, 0.56×): averaging; a display pixel is as dark as the share of ink dots it covers.
   - **Zoom** changes R, not the scale of one tape: −/+ in the bar, Ctrl+wheel over the list, Ctrl+− and Ctrl++ step through 1, 1.5, 2, 3, 4, 6 and 8 × 32 device px, seven sizes (at 1.5 the 6 mm tape is enlarged by 2 and shrunk with averaging, like 9 mm tape). Nothing smaller than 32 device px: the left column (row number and length) would no longer fit its row, and the text would be too small to read. There is no number: every tape shows at one height on purpose, so a percentage would not be a scale of anything. At the standard height the middle of the control is the plain word "Zoom"; zoomed in or out it becomes the button "Reset", which returns to the standard height, like Ctrl+0. Under "Reset" a row of seven small dots (4 px) shows the size: one dot per size, the current one filled in the primary text colour, the standard one a hollow ring of about 6 px with a 1 px line in the grey of the other dots, so the two stay apart even side by side; at the standard height there are no dots. The dots are not separate buttons: a click anywhere on Reset returns to the standard. Reset has no border, like the other bar buttons; its word stays on the bar's text line with the dots just under it. The standard is size 3 at 100–175% Windows scaling and size 4 at 200%. Not saved.
   - **Tape edges** (v0.29.0): the printed bitmap, unchanged, stands centred on a white strip as tall as the tape, and the label's outline goes around the whole strip; cut marks stay where they print, at the edges of the printed part, so they do not reach the outline. No tape colour, texture, shadow or rounded ends. White edge per side e = (tape width in dots − H) / 2, with the tape width from its mm (mm × dpi / 25.4, not rounded), about 0.5 to 0.9 mm. On screen the edges fill the tape height T around the printed part (v0.33.0). Rows stay 14 px apart. The left column spans the whole tape. The Dots view has no edges. Display only: the PNG, the strip sent to the printer and Export PNG stay H dots high (section 3), and the label's length is unchanged.
   - **Dots view** (the Dots button; not saved): every printer dot is drawn as 4 × 4 device pixels with nearest-neighbour, for checking the exact print. Rows are then 4 × H tall, so they differ by tape again. The zoom control is disabled while it is on.
   - Caret, selection and hit-testing use the same scale factor as the row and are offset by the upper white edge; a click in a white edge acts like a click on the label at that x. Drag reorder and the 1 m line are placed on the printed part too, the selection pop-up above the whole tape (v0.29.1).
8. **Scheduling:** a keystroke re-renders only its own label, synchronously (budget under 8 ms, also for a 150 mm label). Settings changes re-render visible rows first, then the rest in ~8 ms chunks via `setTimeout`. Bitmaps are cached by `LabelKey` (section 5) per set of render settings, at most 64 MB, least recently used first. With "Same as longest", typing in the longest label changes every label's length; only the typed label is rendered at once, the others follow in the background, so they lag by a moment.

## 7. In-place editing

**Choice:** a hidden `<textarea>` (opacity 0, no wrapping, spellcheck and autocomplete off) receives all text input; the app draws caret and selection itself on the label bitmap. The caret blinks; with "Show animations in Windows" turned off (prefers-reduced-motion) it stays steady (v0.37.0). The text field gives native dead keys, accented letters, Shift/Ctrl+arrow selection, Home/End per line and clipboard. A textarea, not an `<input>`: an input cannot hold the line break of a two-line label. Caret positions come from our own measurement of the same font on the same canvas, so they cannot drift from the bitmap.

Rejected: transparent input with its native caret (Chromium's CSS text layout differs from the 4× canvas, so the caret drifts with kerning and zoom); `contenteditable` (same drift, messier editing); raw keydown handling (dead keys unreliable).

- **Caret positions:** `Intl.Segmenter` for character boundaries (a letter plus accent is one step); prefix widths per line measured once per render, converted to dots, cached with the bitmap, with the line of each position. Caret is a 2-device-pixel bar as tall as its line (a one-line label: between the vertical margins; a two-line label, or "Fit two lines": the line's measured block); selection a translucent rectangle per line (across the line break, the first line's part runs to its end); both drawn in an overlay above the row.
- **Sync:** on `input` and `selectionchange`, read `value`, `selectionStart`, `selectionEnd`; update the model, re-render the label, redraw the caret.
- **Dead keys:** on Windows a dead key inserts nothing until the next key, and Chromium normally fires no composition events for it, so the plain `input` event must be enough. Composition events are handled the same way as `input` in case they do occur. A line break never comes from the text field itself, only from Shift+Enter.
- **Mouse:** pointerdown on a row focuses the text field; hit-test against the prefix widths (on a two-line label the line by the y of the click) and call `setSelectionRange`; dragging extends the selection; double-click selects a word (segmenter word boundaries); a triple-click selects the whole label, like Ctrl+A.

**Keys** (handled before the browser default, which is then prevented):

| Key | Effect |
|---|---|
| Enter | Split the label at the caret; at the end this creates an empty label. Caret to start of the new one |
| Shift+Enter | Line break at the caret, over the selection. A label has at most two lines; in a label that already has two lines it does what Enter does (Shift was most likely still held; someone who wanted a third line sees from the result that there is none). Ctrl+Enter and Alt+Enter do nothing |
| Backspace at start, no selection | Empty label: delete it, caret to end of previous. Otherwise merge into previous. When both labels have two lines, only the touching lines join, as a text editor joins a line with the one before: "a / b" and "c / d" become "a / bc" and "d"; caret at the join, one undo step |
| Delete at end | Merge the next label into this one; with two two-line labels the same join as Backspace |
| Backspace at the start of a second line, Delete at the end of a first | Join the two lines |
| Up / Down | Between the two lines of a label first, then to the previous label's last line or the next label's first line, keeping the caret's horizontal position in dots |
| Home / End | Start / end of the line |
| Alt+Up / Alt+Down | Move the label |
| Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z | App undo/redo; native undo always blocked |
| Ctrl+N | New list… (section 4, Lists; v0.37.0) |
| Ctrl+O | Open list… (section 4, Lists) |
| Ctrl+S | Save list as… (section 4, Lists) |
| Ctrl+P | Print: what the Print button does; nothing while it is disabled (section 8; v0.37.0). With everything printed the first press of a session says "Everything is printed. To print again, use the arrow next to Print, or click a label's checkmark." |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / italic / underline on the selection, or on the whole label with no selection (section 11) |
| Ctrl+L / Ctrl+E / Ctrl+R | The current label's own alignment: left, centre, right (the shortcuts of word processors); nothing while it would change nothing (section 4, Align) |
| Ctrl+A | Select the whole label |
| Ctrl+D | Duplicate the label (section 4) |
| Ctrl+− / Ctrl++ / Ctrl+0 | Zoom out, in, back to the standard size (section 6, step 7) |
| F1 | "Keys and about" (section 4) |
| Escape | Back to the label; with a selection, hide the selection pop-up |

**Paste:** intercept `paste`, read `text/plain`, normalise line endings, tabs to spaces, drop empty lines. One line: insert over the selection. Several: first line at the caret, middle lines become new labels, text that followed the caret ends up after the last pasted line. Every line of the source becomes a label (paste never makes a two-line label). Only the lines that still fit in the list are pasted, each label at most 2,000 characters; what is left out is said (v0.34.2, section 2, Limits).

**What a label keeps through editing:**
- **Copies:** a split leaves the copies with the first part and gives the new part 1; a merge keeps the first label's copies; pasted, imported and series labels get 1.
- **Own size:** as the own alignment; a duplicate keeps everything.
- **Own alignment:** a split gives it to both parts; a merge keeps the earlier label's; new labels of a multi-line paste get the current label's; imported and series labels have none.
- **Style ranges:** section 11.

**Undo:** each command stores a `Snapshot` (labels immutable, mostly shared). Typing in one label merges into one step until a 1-second pause, a caret jump or a structural change. Split, merge, delete (Backspace, the trash can or the right-click menu), paste, reorder, import, a series, settings changes, copies, alignment, "Clear formatting", "Clear all formatting", "Remove printed labels" and "Clear list" are one step each. 200 steps kept. Undo restores the selection. Undo starts fresh when another list is opened (v0.32.0).

**Drag reorder:** the row number is the handle; pointer-events drag with an insertion line, the dragged row dimmed; one undo step. File drop on the window is handled separately and accepts files only.

## 8. Printing, printed marks and clearing

**Printed marks**
- `printed` maps a label id to its signature as it was printed: its text, plus its style ranges, its own alignment and its own size when it has them (section 11); a label without any of them keeps the plain text. A label counts as printed while its current signature equals that entry. Editing the text or restyling the label therefore un-marks it without extra logic, and undoing the edit marks it again.
- Changing a list setting (font, size, tape, the list style, length, alignment, frame, margin, cut marks) does not un-mark anything. "Print all" exists for reprinting with new settings.
- Clicking a row's checkmark toggles the mark (sets the entry to the current signature, or deletes it). This is how one label is queued for a second print.
- Changing a list setting while labels are printed: the first such change of a session says "Printed labels keep their checkmarks. To print them with this change, use Print all (the arrow next to Print)." (v0.37.0; otherwise a font change after printing would leave the printed labels marked without a word).
- Marks are saved in the file and survive a restart. They are not part of undo snapshots: undo never changes what the printer has produced. Entries whose label no longer exists are dropped on load.
- **Copies:** one mark per label. Changing the copies does not un-mark a printed label; to print more of it, click its checkmark off.

**Print button (main part)**

| List state | Label | Prints |
|---|---|---|
| Nothing printed yet | `Print 3` | all non-empty labels |
| Some printed, some not | `Print 1 new` | the unprinted labels |
| Everything printed | `All printed`, disabled; the arrow part stays enabled (v0.37.0) | – (a reprint: the menu, or a label's checkmark) |
| No non-empty labels, or no printer | disabled (reason in the status bar) | – |

The Print button, the Print menu and the job summary count printed pieces, not rows: two labels with ×2 each read "Print 4 new" and "4 new · 0.21 m". "Remove printed labels (N)" counts rows. The status bar summarises the default job: `1 new · 0.03 m`.

**Print menu (arrow part)**

| Entry | Effect |
|---|---|
| Print all · 9 labels | All non-empty labels, ignoring marks; the number counts pieces |
| Print selected · label 6 | Only the caret's label, named by its row number, ignoring marks; it is marked as printed. Disabled when that label is empty |
| Print from selected · labels 6–7 | From the caret's label to the last one, named by their row numbers, ignoring marks. Recovery when the tape ran out or a job failed part-way. With the caret in the last label it reads "Print from selected · label 7" and is disabled, so the menu keeps its shape |

The words before a number say what it is (v0.28.1): after "all" a count of pieces, after "label" a row number. One label can also be printed from its right-click menu ("Print this label only", section 4).

**Clear menu (Clear button)**

| Entry | Effect |
|---|---|
| Remove printed labels (N) | Deletes the marked labels; one undo step. Disabled when no label is printed. With every label printed it leaves one empty label |
| Clear list | Deletes all labels; one undo step |

No entry asks for confirmation; Ctrl+Z restores the labels and their formatting. The Clear button itself is disabled only when the list is empty. The menu is about removing labels; "Clear all formatting (N)" is in the panel (section 4).

**Print sequence**
1. Collect the job: label ids for the chosen action, empty labels skipped, with a snapshot of their keys (text, ranges, own alignment and own size), copies and the settings.
2. Refresh printer state. If the printer now holds another tape than the list's, stop (the job summary says why, section 4, Tape). If `tapeDots ≠ H`, re-render, show "Tape changed to 12 mm – check and press Print again", stop.
3. Build the strip from the snapshot (each label once per copy) and write it to a temporary PNG. A label over 1 m or one that renders as solid ink stops the job with a message that names its row.
   **Asks first** (v0.37.0) when the strip is longer than 2 m, from the button, Ctrl+P or the menu, printed or not. A dialog like "Add series" over the list: "Print 3.40 m of tape?" with "38 labels. TapeTyper asks before printing more than 2 m.", a checkbox "Don't ask again in this session", then Cancel and Print. Print has the focus, so Enter prints (also with the focus on the checkbox, which Enter leaves unticked); Escape and Cancel print nothing and leave no message; a click outside does nothing. The checkbox, with Print, stops the question until TapeTyper is closed; nothing is saved, so there is no setting and nothing to reset. Why no "never": a warning that can be turned off for good needs a way back, and that needs a settings place the app does not have; a rare threshold instead. No question before reprints: with "All printed" a reprint is a deliberate menu choice.
4. Run `ptouch print <selector> -i tmp.png --binarize threshold --debug --job-timeout <s>`; stop it after the grace time once sending has ended (section 3, completion).
5. Exit 0: set `printed[id]` to the snapshot signature for every label in the job and show "Printed 9 labels (0.53 m of tape)": the printed pieces, counted as the Print button counts them, and the strip length in the job summary's format ("Printed 1 label (0.04 m of tape)"). Sent but not confirmed: the same marks, message "Sent 9 labels to the printer (0.53 m of tape), not confirmed by the printer" (not an error). A label edited during printing is thereby unmarked, which is correct.
6. Any other exit: mark nothing; show "Print failed" with ptouch's stderr. The user continues with "Print from selected · labels 6–7" (from the caret's label on) or by toggling checkmarks.

## 9. Modules and files

```
src/shared/types.ts   data model (section 5);  src/shared/api.ts   IPC types
src/main/
  index.ts        single-instance lock, userData redirect, window, IPC registration and the
                  file dialogs, app paths
  session.ts      the lists of a session (v0.34.1): the app file and the open list's store;
                  start (the Scratchpad, the start file, a reload), open, switch, Save list as…,
                  a second launch, saves for the open list only, flush on quit; no Electron
                  imports, the file system passed in, so it is unit-tested
  paths.ts        app folder, read-only check, data folder; leftover print PNGs removed at start
  ptouch.ts       locate exe (dirname(app.getPath('exe')) or PTOUCH_EXE in dev; `ptouch` off
                  Windows), version check,
                  run(args, onStderr) -> {code, stdout, stderr}; one queue so calls never
                  overlap; spawn with windowsHide; kill() (stop after the grace time);
                  accepts a command prefix for tests
  printer.ts      info -> PrinterState (+ doctor selector only if needed, see 3);
                  refresh at startup, before Print, and on click of the status dot
  parse.ts        pure: parseInfo (+ parseDoctor if needed)
  png.ts          pure 1-bit PNG encoder
  lists.ts        pure: the Scratchpad's path, list names, recent lists, the start file (v0.32.0)
  windowState.ts  pure: the saved window size and place, read back, and where the window opens (v0.37.0)
  store.ts        load/validate/save the app file and list files, debounced 500 ms, write temp + rename;
                  read-only folder -> notice, keep working without saving; a locked file is
                  left alone and nothing is saved; broken JSON is renamed to
                  tapetyper.json.unreadable-YYYYMMDD-HHMMSS
  importFile.ts   a file to import (only .txt and .csv, at most 5 MB); pure: decode bytes
                  (BOM / strict UTF-8 / else Windows-1252),
                  txt lines or CSV first column (quote-aware; ';' vs ',' by count in first lines;
                  a quote not closed within 10,000 characters, or not at all, was a stray one
                  and is read as a character, v0.34.2); at most 10,000 labels, the rest counted;
                  line breaks and tabs become spaces; empty lines and cells are skipped and
                  counted for the message
src/preload/index.ts   contextBridge API
src/renderer/
  main.ts         start-up, global keys (zoom, F1, Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+P), file drop (lists and imports)
  platform.ts     the system from the user agent, the shortcut key (Cmd on macOS) (pure)
  starterror.ts   the panel when the window cannot start
  state.ts        document commands, printed marks, undo (pure, unit-tested)
  spans.ts        style ranges, LabelKey and signatures (pure)
  series.ts       number series (pure);  wording.ts   message and menu words (pure)
  render/geometry.ts  render/rasterize.ts  render/strip.ts  render/scheduler.ts  render/caret.ts
  render/display.ts   render/style.ts  render/fontsheet.ts  render/stylesheet.ts
  ui/app.ts       the app: wires the views to the document, printing, export
  ui/list.ts      rows, fixed left column, checkmarks, copies, row height and Dots view, scrolling,
                  drag reorder (pointer events), "Add series…"
  ui/editor.ts    hidden text field, caret, selection, keyboard
  ui/panel.ts     settings panel;  ui/fonts.ts  ui/bundledfonts.ts  ui/fontwarmup.ts   fonts
  ui/dropdown.ts  a panel dropdown that opens our own menu (Tape, Length)
  ui/stylebuttons.ts  ui/aligndefs.ts  ui/iconchoice.ts   segmented controls
  ui/popup.ts     selection pop-up;  ui/seriesdialog.ts  ui/helpdialog.ts  ui/helptext.ts  ui/printask.ts   dialogs
  ui/statusbar.ts status, job summary, printing timer, message panel (results and notices),
                  Clear button, zoom control, Dots button, split Print button
  ui/menu.ts      the one menu at a time: Clear and Print menus upwards, right-click and copies
                  menus at the pointer, a row of icon buttons (alignment)
test/fake-ptouch.js   simulates exit codes, delays, stderr, an unconfirmed print, a USBPRINT id,
                      tape widths and, on request, another tape height; can copy each printed
                      PNG for inspection
scripts/package.mjs   `npm run package`: the zip, assembled outside the project (only the zip
                      is written into release/)
scripts/check-app.mjs `npm run check:app`: the dev app driven over CDP with the fake printer
scripts/check-pipeline.ts `npm run check:pipeline`: the real ptouch.exe without a printer (what the
                      app relies on, and a bitmap printed to a file comes back unchanged)
third_party/ptouch-rs.json the shipped ptouch-rs version, its files and their SHA-256
```

**IPC**

| Call | Returns / does |
|---|---|
| `app:info` | read-only folder flag, the app's version |
| `lists:start` | at start (and on a reload): the list to show (the Scratchpad, or the file TapeTyper was started with; a reload keeps the open list) with its file and whether it is saved, the recent lists, the learned tape heights, whether tapetyper.json can be written, start-up notices, and whether it was started with a file |
| `lists:save(path, file)` (send) | the open list, the whole file, after every change; written 500 ms after the last one. A save whose path is not the open list's is dropped (v0.34.1) |
| `lists:open(path?)` | a list file; without a path the open dialog. The list (file, whether it is saved), the recent lists and notices (the last list's final save failed); or canceled, or an error ("… was not found; removed from the recent lists.") |
| `lists:scratchpad` | back to the Scratchpad: the same result, its notices included (could not be read, renamed) |
| `lists:saveAs(file)` | the save dialog; the open list goes into the chosen file, which is then the open list (from the Scratchpad its labels move and it is left empty). The new list, the recent lists and notices; or canceled, or an error |
| `lists:file` (event) | a list file from a second launch, for the running window |
| `app:tapeDots(tapeDots)` (send) | the learned tape heights, kept in tapetyper.json |
| `store:error` (event) | a save error naming its file ("Could not save Kitchen: …"); null when saving works again |
| `printer:refresh` | `printer:state` event |
| `printer:state` (event) | the printer's state (start-up check, refresh, printing) |
| `print:start(bitmap)` | `{ok, unconfirmed, code, message, stdout, stderr}` |
| `export:png(bitmap)` | save dialog, writes the strip PNG |
| `import:pick` | file dialog, returns lines and the number of skipped empty lines/cells |
| `import:read(path)` | the same for a dropped file (renderer gets the path via `webUtils.getPathForFile`) |

Installed fonts come from `queryLocalFonts()` in the window itself (below), not over IPC.

**Fonts:** `queryLocalFonts()`, with main granting the `local-fonts` permission via `setPermissionRequestHandler`. Fallback if it is unavailable or refused: a fixed few Windows fonts (Arial Regular and Bold, Segoe UI Regular, Semibold and Bold) plus the bundled font, and a list's missing font is then known only for the bundled one (`renderer/main.ts`). The bundled font (section 2) lives in `src/renderer/fonts/` (built into app.asar) and is loaded with `FontFace` before the first render (`ui/bundledfonts.ts`); installed fonts need no loading, so a measurement is never taken from a fallback font; its licence files are in `third_party/din-dortmund/`. **Warm-up:** 1 s after start, while the app is idle, every name of the Font list is drawn once in its own font, off screen and invisible, in pieces of at most 6 ms, so typing and rendering are never delayed; then the element is removed. So the first open of the Font list is about twice as fast; the cost is some memory. The first open right after a Windows restart may stay slower, as Windows reads the fonts from disk. Not chosen: an own font list that draws only the visible names (a new control that would need its own keyboard search and accessibility).

## 10. Known limitations and open questions

1. **Jobs longer than 1 m:** not tested on the printer, and copies make them likely. ptouch-rs sends any length as one page (it refuses more than 1 m per page only for the PT-E550W). Only a test print can change the print design ("Later").
2. **Grace time:** it assumes 20 mm/s. If the PT-D410 prints slower, a job could count as sent while the printer still prints.
3. **One tape height:** at an enlargement that is not a whole number (9 mm tape, and 6 mm tape at every zoom size) the dots get edges up to one device pixel soft. If that looks wrong, the fallback is a row height per tape at the nearest whole multiple of its dots; rows would then differ a little between tapes.
4. **Text styles on narrow tape:** italic, small caps and superscript or subscript may be hard to read on 6–9 mm tape at 180 dpi. Not decided whether each is offered on narrow tape; the style test strip (Ctrl+Shift+T) is the tool to decide it.
5. **Typing in very long labels:** a keystroke should take under 8 ms (section 6, step 8). Measured with real keystrokes (2026-11-22, the packaged app the same): about 4 ms at 50 mm, 8.5 ms at 150 mm, 17 ms at 350 mm; check:app checks 50 and 150 mm. A label over 1 m, which cannot be printed, costs up to about 160 ms per keystroke. Accepted. If it gets annoying: render only from the edited character on, checked pixel for pixel against a full render (kerning across the edit point, style ranges and centred text in a Fixed length make that hard), or supersample 3× instead of 4×.
6. **`ptouch info` output** is not a stable interface; the version check and a parser fixture catch changes on ptouch upgrades.
7. **Tape off-centre:** the white edges on screen are nominal and centred (section 6, step 7); real tape can sit a little off-centre, so the white above and below a printed label may be uneven.
8. **Lists are saved as they change:** every change is written into the open list's file, wherever it is. A USB stick pulled while a list is open, a cloud-synced folder that changes the file, or a file edited elsewhere (last writer wins) can lose changes.

## 11. Text styling

**Use cases**, most common first: (1) a batch of labels in one style; (2) one label different within a batch (a heading or a warning label); (3) words within one label (a bold number in "F12 · Kitchen").

**Model: two layers.**
- **List style** (`Settings.style`): applies to all labels, like the font. Set with the style buttons in the settings panel. Changing it does not un-mark printed labels.
- **Style ranges** (`TextContent.spans`): explicit on/off overrides for a part of one label; a field that is not set inherits the list style. A whole-label style is a range over the whole text. Ranges are kept normalised: no overlaps, no empty ranges, neighbours with the same style merged, so each character has exactly one effective style. The line break counts as one character.

```ts
export interface TextStyle {              // a missing field inherits (list style -> range)
  bold?: boolean;
  italic?: boolean;
  caps?: 'none' | 'all' | 'small';        // all caps and small caps exclude each other
  position?: 'normal' | 'super' | 'sub';  // ranges only, not in the list style
  underline?: boolean;
  strike?: boolean;
}
export interface StyleSpan { start: number; end: number; style: TextStyle }   // UTF-16 indices, as the selection
```

**Styles**

| Button | Style | Rendering rule |
|---|---|---|
| **B** | Bold | The lightest installed weight of the family that is at least max(700, list weight + 200); if there is none, the heaviest installed weight above the list weight; if the list weight is already the heaviest, the button is disabled with a tooltip. Segoe UI 600 → Segoe UI Black (900). A small step such as 600 → 700 is invisible at 180 dpi |
| *I* | Italic | The family's italic face (Chromium slants it if there is none) |
| TT | All caps | Display only: the stored text keeps its case. Each character is upper-cased on its own, so "ß" becomes "SS" and still counts as one caret step |
| Tᴛ | Small caps | Lower-case letters drawn as capitals at 75% of the size on the same baseline (own synthesis, not the font's) |
| T¹ | Superscript | 60% of the size; its top aligns with the capital height. Ranges only |
| T₁ | Subscript | 60% of the size; baseline lowered, bottom kept within the descent. Ranges only |
| U̲ | Underline | A bar of max(2 dots, 7% of the size) inside the descent area, so it never leaves the label height; drawn per line |
| S̶ | Strikethrough | The same bar at half the x-height |

Underline and strikethrough of neighbouring runs join without gaps. Mixed sizes, mixed fonts and colour are not offered: they would break the shared size and baseline of section 6.

**Buttons** (Photoshop-style: small square toggle buttons with glyph icons, tooltip with name and shortcut; on = filled, off = plain, mixed = half-filled):
- **Settings panel**, the Style row: B, I, TT, Tᴛ, U̲, S̶ for all labels (the list style). Superscript and subscript are not offered for the whole list.
- **Selection pop-up:** all eight, in a small panel above the selected text.
  - It shows while a label has a selection that is not empty: after a mouse selection on release of the button, after a keyboard selection at once. It goes when the selection collapses or is typed over. Escape hides it until the selection changes. It hides while the window or the label loses the focus (e.g. while a panel dropdown is open) and comes back with the focus.
  - It stands above the whole tape of its row, its white edges included (v0.29.1), centred on the selection and kept inside the list area (with rows 14 px apart it covers the bottom of the label above); below the label when there is no room above. It never takes the focus; a click on a button keeps the selection and the caret.
  - The buttons show the effective style of the selection (mixed when it differs inside it). Clicking sets the style on the selection; on "mixed" it sets it on everywhere.
  - A whole label is styled by selecting all of it: Ctrl+A or a triple-click.
  - With no selection nothing is shown.
- **Keys:** Ctrl+B, Ctrl+I, Ctrl+U act on the selection, or on the whole label when nothing is selected. The other styles have no shortcut.
- **The two layers are independent:** changing the list style never removes or changes a label's ranges. The panel buttons are settings, and trying a list style and turning it off again must not lose a label's formatting. "Clear all formatting (N)" under the Style row in the panel (section 4) removes all ranges, and every label's own alignment and own size, at once.
- **Right-click on a label:** "Clear formatting" removes the ranges of the selection, or of the whole label (and then its own alignment and size too), so it follows the list style again. Disabled when it would change nothing.

**Editing rules**
- Typed text takes the style of the character before the caret (at the start of a label: the one after it). In an empty label, Ctrl+B/I/U set a pending style for the next typed text; it is not saved while the label stays empty.
- Paste and import insert text in the style at the caret (import: the list style). Copying puts plain text on the clipboard; styles are not copied.
- Split (Enter) keeps each part's ranges; merge joins them; drag reorder and delete move them with the label. Every style change is one undo step.
- Printed marks use the label's signature (text, plus its ranges, own alignment and own size if it has any; section 8).

**Rendering:** the text is split into runs of equal effective style; each run is measured and drawn with its own font string and transform on the same baseline; caret positions are prefix widths per grapheme within its run plus the run's offset. Kerning across a run boundary is lost (accepted). The label length uses the union of the runs' ink bounds, so an italic overhang at either end is included. The size comes from the list font and weight (section 6, step 2). The render cache key includes the list style and the label's ranges.

## 12. Look

This plan fixes placement and wording; this section fixes the look. All of it is CSS and inline SVG.

- **Icons:** drawn (inline SVG) instead of text characters: the chevrons on Clear, Print and the dropdowns, the trash can, the checkmark, zoom − and +, the info icon, "?", the Dots button (a 3 × 3 grid with two small squares filled, the colour and line weight of − and +, so it is no heavier than its neighbours), the alignment, frame and cut mark buttons.
- **Segmented controls:** the style buttons and the pick-one controls (Align, Frame, Margin, Cut marks) are one row each, the buttons joined in one outlined row with thin dividers, instead of separate boxes. Style buttons: on = filled with the accent, off = plain, mixed = half-filled; the panel and the selection pop-up use the same outlined component; the glyphs are a little larger than the UI text and the thin ones (*I*, TT, Tᴛ) a little heavier, so each reads at a glance.
- **Selection pop-up:** a white panel with the menus' border, corner radius and shadow.
- **Dialogs:** white, with the menus' border and an 8 px radius, a soft shadow, over the list.
- **Controls:** one height (28 px) and one corner radius (6 px) for buttons, dropdowns and style buttons; 8 px for the panel's, the menus' and the dialogs' corners.
- **Text:** three levels and no more. Primary (near-black) for content, values and every action: Clear, −, +, Reset, Export PNG, "More options", "Add series…", menu entries. Secondary (grey) for captions, the printer status and job summary, the plain word "Zoom", lengths in the left column, units, "· from printer", the letter height and shortcut hints in menus. Disabled (light grey) only for what cannot be clicked. Actions and status text are told apart by colour alone; the thin weights stay.
- **Settings panel spacing:** a caption stands 4 px above its control; controls within a group are 8 px apart. Between groups a faint 1 px line in the border colour with 8 px above and below it; space alone was too subtle and read as uneven spacing. No group headings. Several controls have no caption (section 4).
- **Dropdowns:** the closed control is styled like a button, with a chevron. Tape and Length open the app's own menu under the control, as wide as it, the current choice checked, like the Size value (v0.37.0), with the keys of a Windows dropdown (section 4, Menus and the keyboard). **Font keeps the native open list, on purpose:** about 130 fonts, with the native keyboard and type-to-find, and every name drawn in its own font; a list of our own for that costs far more work than it gains.
- **Tooltips:** the Windows ones (the `title` attribute), on purpose. They do not match the app's look, but own-styled tooltips were weighed and dropped as much work for little gain.
- **Colour:** one accent, yellow #F5C518 (v0.35.0), for the Print button (its text bold), toggles that are on (the style buttons, Rounded corners), the chosen segment of a pick-one control (Align, Frame, Margin, Cut marks; the default too, v0.37.0), the selection (translucent), the insertion line and the drop outline. Text on the yellow is dark (#161616), never white. No text is drawn in the accent, because yellow text cannot be read on the light background: a setting changed from its default ("More options" and the captions inside it while an option there is changed, a label's own size in the right-click menu) is in the primary text colour, bold, with a small yellow dot after it (v0.37.0). Focus rings and the outline of the label a right-click menu acts on are the accent yellow, 3 px wide so the light colour can be seen (v0.37.0); the caret is in the text colour. Links in the message panel stay in the text colour on hover. **Not final:** the yellow selection and the yellow default segment (v0.37.0) are on trial; the caret in the text colour and the bold Print text are final. Green only for the status dot and checkmarks. Red only for errors (the error message panel's background and border; a label over 1 m and its length; a length past Fixed; a wrong field in "Add series") and the trash can on hover.
- **Chosen segments** (v0.37.0, on trial, not decided for good): in a pick-one control the chosen segment is in the accent colour, the default too, and so is the right-click Align row's choice. "Changed from the default" is said by the bold caption with its yellow dot. A disabled pick-one control (Align while it changes nothing) keeps its choice faintly visible: a light grey fill and grey icons, not the accent.
- **Bottom bar:** Print is the only filled button. Clear, the zoom control with Reset, the Dots icon and Export PNG have no border until hovered; Dots looks pressed while it is on. Print has a minimum width (section 4). The three groups (section 4) are set apart by a gap of 16 px, without dividers.
- **Left column:** number, checkmark and trash can in one compact column, the length under the number in the small muted text of the captions.
- **Message panel:** white; an error has a light red background and a red border.
- **Scrollbars:** thin and light, darker on hover. The settings panel always keeps its scrollbar's room free, taken from its right padding, so nothing in it moves when the scrollbar comes ("More options" in a low window; v0.36.1).
- **App icon:** an own icon for the exe and the window instead of Electron's default: a tilted square of yellow tape with a bold T and cut marks, from the logo (`assets/logo/`). Each size of the `.ico` is drawn from its own file: 16, 24 and 32 px from their own small drawings (on whole pixels), 48 px and up from the large one (`npm run make:icon`).
- **No dark mode:** labels are black on white and the app stays light.
- **Kept on purpose:** the neutral background, grey ink plus checkmark for printed labels, the whole list scrolling sideways, Clear as a menu without a default, Export PNG in the bar, the printer hint only on the info icon.

## Later

Wanted, but not scheduled.

- **Selecting several labels** (on hold: it might bring more problems than it solves). Most of what it would give exists already: "Print from selected · labels 3–7", "Print this label only", the checkmarks, "Remove printed labels" and Ctrl+Z; the panel styles all labels at once. What is missed: deleting, restyling or copying a block in the middle of the list in one go. Open points if it comes back: text-editor selection or whole rows (Shift+click on row numbers); whether deleting across labels joins the first and the last label or keeps both ends; labels that are not next to each other (Ctrl+click); moving a selected block; Ctrl+A. A design written earlier:
  - **Why:** print, delete, copy or style several labels at once. No button: it is the behaviour of text editors, where each label is a line, and people try it there first. "Keys and about" lists it.
  - **Making a selection:** Shift+click in another label; dragging from one label into another; Shift+Left/Right across a label's start or end; Shift+Up/Down into the label above or below; Ctrl+Shift+Home/End to the start or end of the list. Ctrl+A selects the whole label, a second Ctrl+A the whole list. A click without Shift, or an arrow key without Shift, collapses it.
  - **Model:** the selection has an anchor and a focus, each a label and an offset (section 5). The caret is at the focus. The text field holds the focus's label; the part in other labels is the app's own.
  - **Drawn:** in the first and last label the selected part, the labels between wholly, with the same translucent colour as now. The selection pop-up stands above the focus's label.
  - **What acts on it:**
    - Typing, Backspace, Delete and Ctrl+X remove the selected text and join the first and the last label, as a text editor joins lines; the labels between go; typing goes in at the join. The joined label keeps the first label's copies, alignment and size. A selection from the start of the first label to the end of the last leaves one empty label; to remove whole labels, the right-click "Delete labels" does it. One undo step.
    - Ctrl+C and Ctrl+X: plain text, a line break after each label (and at a two-line label's break), so pasting it gives the same labels again (section 7, paste).
    - The style buttons, Ctrl+B/I/U and the selection pop-up: on the selected text of every label it touches; a button shows mixed when they differ.
    - Ctrl+L/E/R and the right-click Align and Size rows: every selected label. "Clear formatting": the selected text of each label (whole labels in between: also their own alignment and size).
    - Ctrl+D: all selected labels, as one block after the last (v0.30.0).
    - Print menu: "Print selected · labels 2–5" prints every label the selection touches; "Print from selected · labels 2–7" starts at the first.
    - Right-click on a selected label: "Print these labels only", "Duplicate labels", "Delete labels" (whole labels; one undo step) and the rows act on all of them. Right-click elsewhere acts on that one label as now; the selection stays.
  - **Unchanged:** the checkmark, the "×N" menu, the trash can and drag reorder act on one label (moving a block: not in this step). Undo restores the selection.
  - **To test by hand then:** dead keys, the clipboard and undo across labels (the text field holds one label, so a selection across labels is the app's own).

- **Jobs longer than 1 m:** first one test print of a strip of about 1.5 m (for example fifteen 100 mm labels on 6 mm tape). Only if the PT-D410 refuses or garbles it does Print split a job at label boundaries into several ptouch calls (`strip(labels)` allows that). Open then: blank tape fed after each part, or `--chain` without the feed; the next part starting while the printer may still print (the grace time assumes 20 mm/s, section 10, item 2); printed marks and the message per part; the CLI contract (section 3).
- **Any number of copies** (medium): after ×10 in the copies menu an entry such as "Other…" opens a small number field like the mm fields (Enter applies, Escape cancels). The field takes 1 to 99; the menu keeps 1 to 10. Today `MAX_COPIES` = 10 (`shared/settings.ts`) also caps what a list file may hold, so it becomes 99 with the feature. The 1 m limit per label stays.
- **Import from .xlsx and similar** (to explore): today Import takes .txt and .csv only (section 9, importFile). To find out: which formats are worth it (Excel's .xlsx, LibreOffice's .ods), which sheet and column to take, and whether it can be read without a new runtime dependency (an .xlsx is a zip of XML files; a library would need the maintainer's OK).
- **Find** (Ctrl+F): find a text in a long list. Bigger than polish: a find field, next and previous, how hits are drawn.
- **Date placeholder:** a placeholder such as `{date}` in a label, filled in at print time. Open: the date format, whether the list shows the placeholder or the date.
- **Sort the list:** right-click "Sort labels A–Z", in natural order ("Port 2" before "Port 10"), one undo step.
- **A signed TapeTyper.exe:** Windows SmartScreen warns about an unknown publisher today (the README explains it). The way to try first is SignPath Foundation's free signing for open-source projects; the certificate then names SignPath Foundation as the publisher. It needs the zip built by GitHub Actions from the repository instead of `npm run package` on a PC, a "Code signing policy" section in the README, and their acceptance, which asks for a project with some users. `ptouch.exe` stays as ptouch-rs ships it. Open: whether they sign the exe of an Electron app.
- **Maybe** (only if they prove useful):
  - Labels with the same text get a quiet marker on the row number (no dialog), so "Port 12" is not printed twice by mistake.
  - Pasting many lines fills the labels from the caret down (a column from Excel over existing labels) instead of inserting them; needs a clear rule first.
  - The Print button offers the last used Print menu choice again (e.g. "Print from selected"), only if that choice turns out to be reached for often.

## Not planned

- **Out of scope** (TapeTyper types lists of text labels; it is not a label designer): images, free positioning, layers, rotation, mixed sizes or fonts within a line.
- **Not planned, but open to talk about:** barcodes and QR codes, more than two lines per label, the tape colour in the preview (it is always black on white), inverse text (ptouch inverts a mostly dark image and the tape's outer edge cannot be printed; white-on-black tape does it better), a step size or patterns for series, dark mode, Cancel while printing, Bluetooth.

## Changelog

- v7.32 (2026-12-04): "Later" gains a signed TapeTyper.exe.
- v7.31 (2026-12-03): a small change may be a patch version, as in CONTRIBUTING.md.
- v7.26 to v7.30 (2026-12-03): ready for the public repository: decisions give their reasons without who made them; no references to unpublished documents; no milestones section (the versioning rule is at the top, v1.0.0 without fixed goals); "Later" unnumbered before "Not planned"; Risks (now section 10) became "Known limitations and open questions", eight items numbered anew; history notes ("it was …", "as before", dates) removed throughout; the changelog condensed.
- v7.20 to v7.25 (2026-12-03): New list… (Ctrl+N) and Ctrl+P; the window opens at its last size and place; the caret stays steady with animations off; "All printed" and the question before more than 2 m of tape (sections 2, 4, 7, 8, 9). "Later" gains Find, a date placeholder, sorting and three maybes. The file is now `docs/plan.md`, and "Not in v1" is "Not planned", split as in CONTRIBUTING.md.
- v7.7 to v7.18 (2026-12-02): printers stated by their resolution (section 2); the app icon, the accent colours, the current label's yellow bar, the app's own menus for Tape and Length, menus and the keyboard, a shorter "Keys and about" with the logo (sections 4, 7, 12).
- v7.0 to v7.6 (2026-11-30): plan v7, a review of v6 for repeats and what belongs elsewhere; the list files' format version (section 5); start-up errors (section 4); the settings panel's scrollbar room; "Any number of copies" and "Import from .xlsx and similar" in "Later".
