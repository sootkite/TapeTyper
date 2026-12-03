<h1><img src="assets/logo/tapetyper-logo.svg" alt="TapeTyper" width="320"></h1>

A simple, quick and minimalist label editor for Brother P-touch label printers.

> [!WARNING]
> This app was vibe coded, I'm not a programmer; TapeTyper was written almost entirely by
> LLMs (mostly Claude). It works well for me, but there might be rough edges.

Open TapeTyper, instantly start typing, hit print. Done.

Drop in a huge list. Number fifty ports in one go. Paste a column straight from Excel. Open a
list you set up once and reprint the one label that wore off.

The preview is exactly what gets printed, so no more wasted tape.

![TapeTyper with five labels on 18 mm tape, the last one being typed, and the printer ready](docs/screenshot.png)

## Features

- One label per row, edited right on the preview
- Import from .csv and .txt files
- Lists you can save, reopen and print again; already printed labels are remembered
- Any installed font
- Format the whole list at once, a single label, or just one word
- Numbered or lettered series in one go, with your own text before and after the number
- Frames, two lines per label, labels of equal or fixed length
- Multiple copies of any single label
- Print a single label or the whole list as one strip, with cut marks
- Export labels as PNG
- Works without a printer connected

## Printers

TapeTyper is the editor; the printing itself is done by
[ptouch-rs](https://github.com/vowstar/ptouch-rs) by [@vowstar](https://github.com/vowstar), an
open-source tool that talks to the printer (thanks for their work!). It comes with the download,
so there's nothing else to install.

Tested with the **PT-D410**. Other P-touch printers that ptouch-rs supports over USB should work
too (for example the PT-P700, PT-P750W, PT-E550W or PT-D600), with tape from 3.5 to 24 mm. They
haven't been tried. A printer with a cutter cuts only after the last label.

## Lists

Everything you type is saved as you go. TapeTyper always opens with the **Scratchpad**, just as
you left it. You can keep a set of labels and open it again at any time. TapeTyper remembers
which labels you have already printed, so by default it prints only the new ones next time.

A list is a small `.tapetyper` file (plain JSON text) in the `Lists` folder next to the app, or
wherever you save it.

## Download and run

1. Download the zip from [Releases](../../releases).
2. Unzip it anywhere, even on a USB stick, and run `TapeTyper.exe`.
3. Windows may warn that the app is from an unknown publisher (it isn't code-signed). Click
   **More info**, then **Run anyway**.

Connect the printer by USB and switch it on. Usually no extra driver is needed.

Printing needs the free
[Microsoft Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)
(x64). Most PCs already have it; if not, TapeTyper tells you.

TapeTyper is portable: it installs nothing and keeps everything in its own folder. To remove
it, delete the folder.

## macOS and Linux

TapeTyper is built and tested on Windows, the only system its maintainer uses. It should also
run on macOS and Linux from source (see below), but nobody has tried that yet and there are no
downloads for them. Help is very welcome: reports, fixes and packages for either system. Use
the `ptouch` program of ptouch-rs for your system. On Linux, ptouch needs a udev rule to reach
the printer; the ptouch-rs packages install one.

## Building from source

You need [Node.js](https://nodejs.org) 22.18 or newer (built with 26).

```
npm install
npm run dev
```

To print from a dev build, put `ptouch.exe` (`ptouch` on macOS and Linux) from
[ptouch-rs](https://github.com/vowstar/ptouch-rs/releases) in a `ptouch-rs` folder in the
project, or set `PTOUCH_EXE` to its path.

No printer? `npm run dev:fake` starts the app with a pretend printer. Make it act unplugged,
out of tape or broken in `local-test-output/fake-ptouch.json`; the last "printed" label is
saved there as `last-print.png`.

- `npm test` runs the tests
- `npm run package` builds the Windows zip in `release/`

## Contributing

Help is welcome, especially from people who know more about code than I do (which is
anyone on GitHub). I may be slow to reply, though. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

TapeTyper is free software under the GNU General Public License, version 3 or later
([LICENSE](LICENSE)).

It ships with ptouch-rs by Huang Rui (GPL-3.0-or-later) and the font DIN Dortmund, based on
Alte DIN 1451 Mittelschrift by Peter Wiegel (SIL Open Font License 1.1). See [NOTICE](NOTICE).

TapeTyper is not affiliated with or endorsed by Brother. Brother and P-touch are trademarks of
Brother Industries, Ltd.
