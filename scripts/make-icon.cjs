// SPDX-License-Identifier: GPL-3.0-or-later
// `npm run make:icon`: assets/icon/*.svg -> assets/icon/tapetyper.ico (plan section 12, app
// icon). Runs in Electron (Chromium draws the SVGs, so no image library is needed). Each size
// comes from its own file (size rule in assets/logo/README.md):
//   tapetyper-icon-16.svg  16 px (an upright T on whole pixels, no cut marks)
//   tapetyper-icon-24.svg  24 px (cut marks 1 px wide on whole pixels)
//   tapetyper-icon-32.svg  32 px (the same at 32)
//   tapetyper-icon.svg     48, 64, 128 and 256 px
// The small files are drawn at exactly their own size, never scaled. It also writes
// tapetyper-256.png (the dev window's icon). The .ico holds one PNG per size (supported by
// Windows Vista and later) and is committed, so `npm run package` does not need to draw it.
// The SVGs are copies of assets/logo/ (built by make-brand.py there); to change the icon,
// rebuild them there, copy them here and run this.

const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const dir = join(__dirname, '..', 'assets', 'icon');
/** Every size in the .ico and the file it is drawn from. */
const SIZES = [
  [16, 'tapetyper-icon-16.svg'],
  [24, 'tapetyper-icon-24.svg'],
  [32, 'tapetyper-icon-32.svg'],
  [48, 'tapetyper-icon.svg'],
  [64, 'tapetyper-icon.svg'],
  [128, 'tapetyper-icon.svg'],
  [256, 'tapetyper-icon.svg'],
];

/** ICO file with PNG images: 6-byte header, 16-byte entry per image, then the PNG data. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    e.writeUInt8(size >= 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2); // palette colours
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<!DOCTYPE html><html><body></body></html>');
  const draw = (svg, size) => win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = ${size};
    c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size});
    return c.toDataURL('image/png').split(',')[1];
  })()`);
  const images = [];
  for (const [size, file] of SIZES) {
    const svg = readFileSync(join(dir, file), 'utf8');
    const png = Buffer.from(await draw(svg, size), 'base64');
    images.push({ size, png });
  }
  writeFileSync(join(dir, 'tapetyper.ico'), ico(images));
  writeFileSync(join(dir, 'tapetyper-256.png'), images[images.length - 1].png);
  console.log(`assets/icon/tapetyper.ico: ${images.map((i) => i.size).join(', ')} px`);
  app.quit();
});
