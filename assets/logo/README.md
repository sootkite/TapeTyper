# TapeTyper logo and icon

The name on a strip of yellow label tape, tilted 4° so it rises to the right, with blank tape at
both ends and cut marks. The lettering is DIN Dortmund Bold, the app's own font
(`src/renderer/fonts/`, SIL Open Font License, see `third_party/din-dortmund/`). Its letters are
unchanged except that T and a sit closer together.

Colours: tape `#F5C518` (yellow), lettering and marks `#000000` (black). There is no black
or white version.

## Files

| File | What it is for |
| --- | --- |
| `tapetyper-logo.svg` | The logo: README, website, About. The lettering is outlined, so no font is needed. |
| `tapetyper-icon.svg` | The app icon at 48 px and larger: a tilted square of tape with a bold T and cut marks. |
| `tapetyper-icon-32.svg` | The icon at 32 px: the large drawing scaled down, with sharp 1 px cut marks. |
| `tapetyper-icon-24.svg` | The icon at 24 px: the same as 32 px. |
| `tapetyper-icon-16.svg` | The icon at 16 px: tilted tape, an upright T on whole pixels, no cut marks. |
| `make-brand.py` | Builds the five SVGs above. |
| `social-preview.png` | GitHub's social preview (1280×640, uploaded by hand under Settings → General): the logo 820 px wide over "Label editor for Brother P-touch printers" in DIN Dortmund Regular, 46 px, `#161616`, on the app's background `#F3F2EE`. |

Size rule for the `.ico`: 16 px from the 16 file, 24 from the 24, 32 from the 32, and every size
from 48 up from `tapetyper-icon.svg`. Each small file is drawn for exactly its size; do not
scale them.

The app icon is built from copies of the four icon files in `assets/icon/`: after changing
them here, copy them there and run `npm run make:icon`.

## Building them again

Only needed to change a measurement. This is not part of the app's build and needs Python 3
with fontTools:

```powershell
pip install fonttools
python assets/logo/make-brand.py
```

It writes the SVGs next to itself (or into the folder given as its argument). The measurements
are named at the top of the script.
