# Changelog

All versions of TapeTyper, newest first.

## 0.37.0 – 2026-12-03

### New
- Ctrl+N makes a new list (also "New list…" in the list menu). It asks for the name first, then opens an empty list with the same tape, font and other settings as the list before.
- Ctrl+P prints, as the Print button does; the Print button's tooltip names it.
- TapeTyper opens at the size and place it had when it was closed, maximized too. If that place is no longer on a screen (a monitor unplugged), it opens in the middle as before.
- TapeTyper asks before printing more than 2 m of tape. "Don't ask again in this session" stops the question until TapeTyper is closed.
- Every menu works with the keyboard: ↑ and ↓ to move, Enter to pick, Escape to close.
- ↑ and ↓ make the letters larger and smaller while Size has the focus.

### Changed
- Once every label is printed, the Print button reads "All printed" and is greyed out, so a click no longer prints everything again by mistake. To print again, use the arrow next to it ("Print all") or click a label's checkmark. A new or changed label makes it "Print 1 new" again, and changing a setting after printing says how to print the labels again with it.
- Align is greyed out while it would change nothing (one-line labels under Length Auto); its tooltip says when it takes effect. The same for the Align row in the right-click menu, and Ctrl+L, Ctrl+E, Ctrl+R then say once why nothing happens.
- Tape and Length open a menu of their own, like Size, instead of the Windows list. As before, ↑ and ↓ change them without opening it.
- The label with the caret has a yellow bar at the left of its row, so it is easier to find.
- Every chosen button in a row of choices is yellow, the default too (it was grey).
- A setting changed from its default ("More options", its captions, a label's own size) is now bold with a small yellow dot instead of gold text.
- Focus rings and the outline of a right-clicked label are yellow and a little wider.
- A new app icon, a square of yellow label tape with a T.
- "Keys and about" shows the logo at the top, and a click outside it closes it. Its list of keys is shorter and adds Ctrl+wheel, Ctrl+N and Ctrl+P.
- The caret no longer blinks when "Show animations in Windows" is turned off.

### Fixed
- The focus ring of a button in a row of buttons (Bold, Align, Frame, …) shows whole; it was cut off to one edge or not shown at all.
- ↑ and ↓ on the Font list no longer send the focus back to the label after each key.

## 0.36.2 – 2026-12-02

### Fixed
- A printer that prints at 360 dpi (three old models) now gets a clear message instead of labels at half size.
- If TapeTyper fails while starting, the window now says so and shows what went wrong, instead of staying empty.

### Changed
- List files now say which format version they are, so later versions of TapeTyper can always tell them apart. A list saved by a newer TapeTyper is not opened by an older one, so nothing in it gets lost.

## 0.36.1 – 2026-11-30

### Fixed
- The "?" and the settings no longer jump to the left when "More options" opens in a low window.

## 0.36.0 – 2026-11-30

### New
- 3.5 mm and 24 mm tape, for the P-touch printers that take them. TapeTyper should now work with any printer ptouch-rs supports over USB (only the PT-D410 is tested).

### Changed
- Behind the scenes: updating the bundled printing program (ptouch-rs) is checked more thoroughly before a release.

## 0.35.3 – 2026-11-30

### Fixed
- On a PC without the Microsoft Visual C++ Redistributable, which the printing program needs, the status bar now says to install it (with Microsoft's link in its tooltip) instead of a confusing message.

## 0.35.2 – 2026-11-30

### New
- First steps for macOS and Linux (untested, from source only): the app finds `ptouch` there, uses Cmd for its shortcuts on a Mac, and shows a Linux hint when the printer is not found.

### Changed
- The zip also contains the source code of ptouch-rs 0.15.7, the printing program it ships (`source/ptouch-rs-0.15.7-source.zip`), not only a link to it.

### Fixed
- The tooltips of the tape choice and of "Clear all formatting" say more clearly what they do.
- Security: `TapeTyper.exe` can no longer be started as a plain Node.js program or with a debugger, and it stops a print with Windows' own `taskkill` only.

## 0.35.1 – 2026-11-28

### Changed
- The app's tests use English example texts instead of German ones, keeping some special characters (Crème, Façade, Niño, ß). Nothing changes in the app itself.

## 0.35.0 – 2026-11-27

### Changed
- The accent colour is yellow instead of blue: the Print button, pressed style buttons, a changed choice, the selection and the line when dragging a label. Text on yellow is dark.
- The Print button's text is bold.
- Text in the accent colour ("More options" while something there is changed, a label's own size) and focus rings are a dark gold, since thin yellow cannot be seen on the light background. The caret is black.

## 0.34.2 – 2026-11-22

### Fixed
- A very long label (from a pasted line, a long line in a TXT, or a stray quote in a CSV) could freeze TapeTyper. Long labels are fast again, and a label now holds at most 2,000 characters (more can never be printed).
- Pasting a very large number of lines (over about 125,000) failed and pasted nothing.
- A stray quote in a CSV no longer swallows the rest of the file into one label.
- Typing in a very long list is fast again (10,000 labels: 5 ms per keystroke instead of 26). A list now holds at most 10,000 labels: a bigger import, paste or series is cut and says how many were left out, and a bigger list file is not opened.
- A list file with two labels of the same id lost one of them; both are kept now.
- A list saved as UTF-16 (Notepad's "Unicode") opens.
- A few rare cases in hand-edited list files: a tape width no tape has, a style range that split an emoji in two, and a label that could never be marked printed.
- A list file larger than 50 MB is no longer read into memory (it could hang or crash TapeTyper); it is not opened, with a message.
- Saving a list can no longer overwrite another file through a link planted next to it.

## 0.34.1 – 2026-11-22

### Fixed
- A print that ended after you opened another list lost its printed marks. While printing, the list now stays; a list double-clicked in Explorer meanwhile opens when the print has finished.
- With TapeTyper in a folder it cannot write to, changes to your named lists were not saved, even after "Saved as …". They are now.
- Typing just as you opened another list could write the old list into the new list's file.
- If the Scratchpad could not be read when you switched back to it, nothing said so. Now a message does.
- In a label's Size row, − did nothing at 7, 9 or 11 pt except turn the size blue.
- A list you emptied (Clear list, deleting its labels) now takes the printer's tape at once instead of showing a tape conflict.
- "Add series…" on an empty label now fills that label instead of leaving it empty in front of the series.
- A margin or length being typed in the panel no longer ends up in the next list you open.
- A list double-clicked while "Keys and about" or "Add series" was open is now opened afterwards instead of being ignored.
- Two recent lists with the same name now show their folder in the list menu, with the path as tooltip.
- Save errors name the file that could not be saved, not always tapetyper.json.
- Smaller fixes: a list file given with a relative path on a second launch, the recent lists at start after a list file that could not be opened, and slightly blurred rows on 6, 9 and 18 mm tape.

## 0.34.0 – 2026-11-22

### Fixed
- Symbols and emoji print cleanly. Characters the font lacks (arrows, Ω, ✓, ★, ⚡ and emoji from Win + .) come from Windows' black-and-white symbol font instead of a colour emoji font, which printed as outlines or blobs.
- A character that no font on the PC has now prints as a box instead of nothing.

### New
- "Keys and about" mentions Win + . for symbols and emoji.

## 0.33.1 – 2026-11-20

### New
- Three example lists in the Lists folder: a fuse box (12 mm tape), parts drawers (6 mm) and jam jars (18 mm). Open one with "Open list…" to see what TapeTyper can do.

## 0.33.0 – 2026-11-20

### Changed
- Every tape is shown at the same height, that of 12 mm tape. Switching tape no longer makes the list grow or shrink; what changes is how much of the tape the text fills, as on the real tape. 12 mm tape looks exactly as before.

### New
- The font DIN Dortmund comes as loose files too (in licenses\DIN Dortmund), so you can install it and make matching labels in other programs.

## 0.32.0 – 2026-11-18

### New
- Lists: keep a set of labels with its style and come back to it later. "Save list as…" (Ctrl+S) gives the current list a name; "Open list…" (Ctrl+O) opens one again. Every change is saved automatically.
- The Scratchpad: the list TapeTyper always starts with, as you left it. Saved lists only change when you open them.
- The list's name sits at the top of the settings panel; a click shows the Scratchpad, your recent lists, Open, Save as and Import.
- At start, your recent lists are one click away.
- Open a list by dropping its file on the window or on TapeTyper.exe, or by double-clicking it once you have chosen TapeTyper in Windows' "Open with".

### Changed
- A list keeps its tape. If the printer holds a different tape, printing waits and tells you why, with a one-click "Use 12 mm" to switch the list.
- Ctrl+O now opens a list; Import is in the list menu, the right-click menu and on file drop.
- The heading "All labels" is gone; the list's name takes its place.

## 0.31.0 – 2026-11-18

### New
- A label can have its own size: right-click it and use − and + in the Size row. A click on the size gives it back the size of all labels.

## 0.30.0 – 2026-11-18

### New
- Duplicate a label with Ctrl+D or from its right-click menu. The copy appears right after it, with the same formatting and copies.
- Letter spacing under "More options": Narrow for shorter labels, Wide for letters that are easier to tell apart on narrow tape.

## 0.29.1 – 2026-11-18

### Fixed
- The formatting pop-up over selected text no longer covers the white edge of its own label on narrow tape.

## 0.29.0 – 2026-11-17

### Changed
- The preview shows the whole tape: the white edges above and below the text, which the printer cannot print, are drawn too. A label on 6 mm tape now looks as it comes out of the printer, and a frame no longer seems to touch the tape's edge.
- Rows are a little taller, most on 6 mm tape, so fewer fit in the window.

## 0.28.1 – 2026-11-17

### New
- Right-click a label and choose "Print this label only".

### Changed
- Frame moved under "More options", as its first option.
- The Print menu says what its numbers mean: "Print all · 9 labels", "Print selected · label 3", "Print from selected · labels 3–7".

### Fixed
- "Add series…" from the right-click menu on a label adds the series after that label instead of at the end.

## 0.28.0 – 2026-11-17

### New
- Size has − and + buttons: each click makes the letters one step smaller or larger. A click on the value switches back to Auto or Fit two lines.
- The largest size is where the capital letters fill the tape, so you can no longer pick a size far too big for the tape.

### Changed
- A calmer settings panel: fewer captions ("12 mm tape" says what it is), tighter spacing, and Align sits under Length.
- Blue in the panel now means "changed": a setting at its default is shown in grey.
- A size too large for a narrower tape is lowered to fit.
- The settings panel reacts a little faster when you change a setting.
- Lists saved by much older versions are no longer converted; settings a list does not have get their default.

### Fixed
- "Clear formatting" in the right-click menu is only offered when it would change something.
- With Size "Fit two lines", the caret in a one-line label is as tall as its letters, not the whole tape.
- "Keys and about" can be scrolled with the keyboard in a small window.
- The message about a label that is too long names the right label, also when two labels have the same text.

## 0.27.0 – 2026-11-17

### New
- Every button and setting explains itself when you hover over it, for example what Auto, "Same as longest" and Fixed do.
- The Print button's tooltip says which labels it will print.

### Changed
- Clearer wording of the tooltips that were already there.

## 0.26.0 – 2026-11-17

### New
- Frames can have rounded corners.

### Changed
- The frame is chosen with four buttons (None, Thin, Medium, Thick) instead of typing millimetres.
- The margin is chosen with Narrow, Normal or Wide; Custom still takes an exact width.

## 0.25.0 – 2026-11-17

### New
- Choose the cut marks under "More options": short ticks, a full line, a dashed line or none.

## 0.24.0 – 2026-11-17

### New
- Text alignment: left, centre or right, for all labels in the settings panel.
- One label can have its own alignment: right-click it, or press Ctrl+L, Ctrl+E or Ctrl+R.

## 0.23.0 – 2026-11-17

### New
- Size "Fit two lines": every label gets the size of a two-line label, so a mixed list has one letter height.

## 0.22.0 – 2026-11-17

### New
- "Keys and about" lists every key and mouse action and shows the licence. Open it with the "?" next to "All labels" or with F1.

### Changed
- "Clear all formatting" is back in the settings panel, under the style buttons.
- Faint lines separate the groups of the settings panel.

## 0.21.1 – 2026-11-17

### Changed
- The font list opens faster the first time.
- Labels can be as short as 10 mm (before: 20 mm).

### Fixed
- Backspace or Delete between two two-line labels did nothing; now it joins the lines that touch.
- Shift+Enter in a label that already has two lines did nothing; now it starts a new label, like Enter.

## 0.21.0 – 2026-11-17

### New
- Labels can have two lines: Shift+Enter starts the second line. Both lines share one smaller size.
- Up and Down move between the two lines; Home and End work per line.

## 0.20.0 – 2026-11-17

### New
- "Add series…" adds numbered labels in one go, such as "Port 01" to "Port 24" or "Shelf A" to "Shelf F", counting up or down.

## 0.19.0 – 2026-11-17

### Changed
- The settings panel is grouped. Margin moved under "More options", which turns blue while something inside is changed.
- Size shows how tall the capital letters are, for example "Auto · 5.8 mm".
- Errors stand out with a light red background.
- The Print menu names labels by their row number ("Print label 6"), and after printing you see "Printed 9 labels (0.53 m of tape)".
- "Delete label" is the last entry of the right-click menu.
- The buttons in the bottom bar no longer shift when the Print button's text changes.

## 0.18.0 – 2026-11-16

### New
- One more, smaller zoom size.
- Small dots under "Reset" show which zoom size you are at.

## 0.17.0 – 2026-11-16

### New
- Zoom with Ctrl+−, Ctrl++ and Ctrl+0.

### Changed
- Zoom shows no percentages any more: "Zoom" turns into "Reset" while zoomed in or out.
- At the standard size the labels look about as big as on 12 mm tape.
- New lists use the DIN Dortmund font.

## 0.16.4 – 2026-11-16

### New
- The font DIN Dortmund comes with TapeTyper, no installation needed.

## 0.16.3 – 2026-11-16

### New
- Adjustable side margin.
- Adjustable line width of the frame.

### Changed
- The frame has its own row in the settings panel.
- Clearer hint about the WinUSB driver when the printer is not found.

## 0.16.2 – 2026-11-16

### Changed
- A length shown in red is also bold, so it stands out.

### Fixed
- Deleting a label with the trash can left the pictures of the labels below it in place.
- Clicking next to the Frame button switched Bold on.

## 0.16.1 – 2026-11-16

### New
- The font list shows every font name in its own font.

### Changed
- The grip dots on the row numbers are gone; the whole number column is the handle.

## 0.16.0 – 2026-11-16

### New
- Label length: Auto, "Same as longest" or a fixed length.
- A frame around the labels.

## 0.15.0 – 2026-11-16

### New
- Copies per label, from ×1 to ×10.
- "Print current label" in the Print menu.

## 0.14.0 – 2026-11-16

### Changed
- Formatting buttons appear in a small pop-up above selected text.
- The label's length and the trash can moved into the left column.
- "Clear all formatting" in the settings panel removes the formatting of every label at once.
- A calmer bottom bar; the printer driver hint sits behind an info icon.

## 0.13.1 – 2026-11-16

### Fixed
- The download zip was really a different archive type, and some programs could not open it.

## 0.13.0 – 2026-11-16

### New
- Format single words or single labels: bold, italic, caps, small caps, superscript, subscript, underline, strikethrough.
- Ctrl+B, Ctrl+I and Ctrl+U.
- "Clear formatting" in the right-click menu.

## 0.12.0 – 2026-11-16

### New
- A text style for all labels: bold, italic, all caps, small caps, underline, strikethrough.
- A style test strip (Ctrl+Shift+T) to check the styles on your tape.

## 0.11.0 – 2026-11-15

### Changed
- A new, calmer look: drawn icons, one accent colour, a quieter bottom bar, thin scrollbars.
- TapeTyper has its own app icon.

## 0.10.2 – 2026-11-15

### Changed
- TapeTyper is free software under the GNU GPL, version 3 or later. The download includes the licences and the source code.

## 0.10.1 – 2026-11-15

### Fixed
- The list no longer jumps back to the caret when you change a setting while scrolled away.

## 0.10.0 – 2026-11-15

### New
- The Dots view shows every printer dot, exactly as it prints.

### Changed
- Every tape is shown at the same height on screen; narrow tape looks as coarse as it prints.
- The row numbers stay in place when long labels scroll sideways.
- Every label shows its length, and Size shows how tall the letters are.

## 0.9.1 – 2026-11-15

### Changed
- Messages appear in a small panel above the bottom bar and are never cut off.
- A label over 1 m is shown in full, greyed out past 1 m.
- Export PNG suggests a file name with the date and time.

## 0.9.0 – 2026-11-15

### Changed
- The settings sit in a panel on the right that never covers a label.
- The tape width comes from the printer while one is connected.
- The bottom bar shows the printer status, a summary of what will print, and messages.
- The window title shows the version.
- Shorter cut marks on narrow tape.
- Import says how many empty lines it skipped.
- The Cancel button is gone: a label prints faster than it could be cancelled.

## 0.8.2 – 2026-11-15

### Fixed
- Labels longer than 1 m are refused with a clear notice instead of printing wrong.
- Important notices (settings not saved, label too long) no longer disappear too early.
- A settings file that another program has locked is no longer overwritten.
- Spaces at the start or end of a label count towards its length.
- A printer plugged into another USB port is found again.
- The delete button acts only when released on it.

## 0.8.1 – 2026-11-15

### Changed
- Text prints a little bolder, tuned on the PT-D410.

### Fixed
- Printing no longer waits forever for a confirmation the PT-D410 never sends.

## 0.8.0 – 2026-11-15

### New
- A portable zip: unzip and run, the printer driver tool is included.
- A right-click menu on labels.

### Changed
- The delete button sits left of the label.

## 0.7.0 – 2026-11-15

### New
- Import labels from a .txt or .csv file with Ctrl+O or by dropping the file on the window.

## 0.6.0 – 2026-11-15

### New
- Printing on the Brother PT-D410, with the printer status in the window.
- Printed labels get a checkmark, and Print sends only the new ones.
- "Remove printed labels".

## 0.5.1 – 2026-11-15

### New
- A zoom control.
- Drag a label by its number to move it.
- A delete button on every label.

## 0.5.0 – 2026-11-15

### New
- Choose the tape width, the font and the size.
- The list and the settings are saved next to the app and come back on the next start.
- Only one TapeTyper window opens at a time.

## 0.4.0 – 2026-11-15

### New
- Edit a whole list: Enter for the next label, Backspace and Delete to join labels, arrow keys between labels.
- Paste several lines at once, drag labels into order, undo and redo, clear the list.

## 0.3.0 – 2026-11-15

### New
- Fixed font sizes besides Auto.
- A font test sheet to compare fonts on real tape.

## 0.2.0 – 2026-11-14

### New
- Type directly in the label preview.

## 0.1.1 – 2026-11-14

### Changed
- TapeTyper keeps its data next to the app, not in your user profile.

## 0.1.0 – 2026-11-14

### New
- First version: a label drawn exactly as it prints, saved as a PNG.
