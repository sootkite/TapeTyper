# Contributing to TapeTyper

Issues and pull requests are welcome, small ones as much as big ones. TapeTyper is kept by
one person in their spare time, so for a larger change it can help to open an issue first and
talk it over; that is a suggestion, not a requirement.

## What it is

A Windows label editor for Brother P-touch printers. Electron + TypeScript (electron-vite),
no UI framework. It prints by running the [ptouch-rs](https://github.com/vowstar/ptouch-rs)
CLI (`ptouch.exe`).

## Where things are described

- `docs/plan.md`: how the app behaves, the data model, the CLI contract, the
  placement and wording of the UI. It describes the app as it is.
- `docs/design.md`: the design manual. Read it before changing the UI.
- Where the plan says nothing about placement or wording, the app as built is the reference.

If your change alters how the app behaves or what it says, please include the matching change
to the plan (`docs/plan.md`) in the pull request. Plain words are fine: the maintainer has the
last word on the plan and may reword it when merging, so it stays in one voice. If you are not
sure where it belongs, say so and the maintainer will add it. For bigger changes to behaviour
or wording, an issue first saves both sides work.

## Before you start

- The plan's "Later" section lists ideas that are wanted but not scheduled: a good place to
  pick from. Say in an issue which one you take, so two people do not build the same thing.
- TapeTyper types lists of text labels; it is not a label designer. Out of scope: images,
  free positioning, layers, rotation, mixed sizes or fonts within a line.
- Not planned, but open to talk about (please open an issue first): barcodes and QR codes,
  more than two lines, the tape colour in the preview, inverse text, steps and patterns for
  series, dark mode, Cancel while printing, Bluetooth.
- New printer models come from [ptouch-rs](https://github.com/vowstar/ptouch-rs), which does
  the printing; TapeTyper follows what it supports. Ask there for a model it lacks.
- TapeTyper is made and tested on Windows, the only system the maintainer uses. macOS and
  Linux should run from source but are untested; reports, fixes and packages for them are
  very welcome.
- The interface is in English only for now.

## Building and checking

```
npm install
npm run dev          # the app with hot reload
npm run build        # the app into out/, without packaging
npm test             # unit tests
npm run typecheck
npm run check:app    # drives the dev app with the fake printer (about 260 checks, a few minutes)
npm run package      # the Windows zip in release/
npm run check:pipeline   # the CLI contract against a real ptouch.exe (PTOUCH_EXE set), no printer
```

- Run `npm test` and `npm run typecheck` after every change, `npm run check:app` before a
  pull request.
- GitHub runs `npm test` and `npm run typecheck` on Windows with Node 22 for every pull
  request and every push to main (`.github/workflows/ci.yml`; changes to only docs and
  images are skipped). `check:app` needs a desktop session, so it is not part of that.
- No printer needed: see "Without a printer" below.
- A timing check (typing speed, background rendering) can fail on a busy machine, for
  example with a second copy of the app running. Rerun it once; if it passes, it was that.
- Something found by hand gets a check where it can.

## Without a printer

`npm run dev:fake` starts the dev app with a fake printer, `test/fake-ptouch.js`, in place of
`ptouch.exe`; the unit tests and `npm run check:app` use it too. Its settings are in
`local-test-output/fake-ptouch.json`, written on the first run (a printer with 18 mm tape,
prints taking 3 s). The fake reads the file on every call, so you can change it while the app
runs: save it, then click the printer status or press Print.

| Field | Values |
|---|---|
| `mode` | `ok`; `absent` (unplugged); `fail` (a print fails); `notape`; `error` (cover open); `experimental` (found only with the USB selector, like the PT-D410 on Windows' own driver); `old` (a ptouch that is too old); `unconfirmed` (the print is sent but never confirmed, like the PT-D410 on Windows' own driver); `unconfirmed-quiet`; `noruntime` (the Visual C++ runtime is missing) |
| `delayMs` | how long a print takes, in ms |
| `tapeMm` | 3.5, 6, 9, 12, 18 or 24 |
| `dpi` | 180; 360 acts as a printer TapeTyper cannot use |
| `tapePx` | a tape height in pixels other than the standard one, to test how the app learns it |
| `out` | where each printed PNG is copied (`last-print.png` by default) |

Every print also checks the CLI contract: the PNG must be exactly as tall as the tape's
pixels. The details, and the same settings as environment variables, are at the top of
`test/fake-ptouch.js`.

## Rules that matter

- **Saved lists keep opening.** Lists saved by any published version must open with all
  their labels and settings. A new setting gets a default when it is missing; a renamed or
  changed setting is also read in its old form. (A newer list in an older version: not
  required.)
- **No new runtime dependencies** without talking it over first (an issue is fine).
- **The CLI contract** (plan section 3) is followed exactly. The PNG height is the printer's
  tape pixels, never computed from mm.
- **The preview is the printed bitmap.** There is no second renderer.
- **A keystroke re-renders only its own label**, in under 8 ms (very long labels are a known
  exception, plan section 10).
- **Nothing is written to %APPDATA%**, and nothing is removed from a list automatically.
- Do not leave the build broken between commits.

## A pull request

- New behaviour comes with a check: a unit test in `test/`, or a check in
  `scripts/check-app.mjs` when it needs the running app. A fixed bug gets a check that would
  have caught it.
- Every source file starts with `// SPDX-License-Identifier: GPL-3.0-or-later`.
- Say what changed and how you tested it; for a change to the interface, a screenshot helps.
  If you tested on a real printer, name the model and tape.
- AI tools are fine to use; `AGENTS.md` has notes for them. If a large part was written
  with one, please say so and name the tool. You are responsible for what you submit, as
  with any code.

## Versions and changelog

- Every change to the app or its zip gets its own 0.x version in the same commit: a fix or
  small change is a patch (0.36.2 → 0.36.3), a new feature a minor (0.36.2 → 0.37.0).
  Changes only to docs, tests or check scripts get none.
- That commit also holds the version in `package.json` and an entry at the top of
  `CHANGELOG.md` (New / Changed / Fixed, a few plain lines a user understands; there is no
  "Unreleased" section). In a pull request, leave this out: the maintainer adds the version
  and changelog entry when merging, so two open pull requests never claim the same number.
- Every version is tagged on its commit (`v0.36.3`). GitHub releases are made by the
  maintainer and cover every version since the last release.

## Licence

TapeTyper is GPL-3.0-or-later; contributions are accepted under the same licence.
