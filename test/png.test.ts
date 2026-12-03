// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { crc32, encodePng } from '../src/main/png.ts';
import type { Bitmap } from '../src/shared/types.ts';

function makeBitmap(width: number, height: number, ink: (x: number, y: number) => boolean): Bitmap {
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px[y * width + x] = ink(x, y) ? 1 : 0;
  return { width, height, px };
}

/** Deterministic pseudo-random generator so failures are reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function roundTrip(bmp: Bitmap) {
  const buf = encodePng(bmp);
  const png = PNG.sync.read(buf);
  const decoded = new Uint8Array(png.width * png.height);
  for (let i = 0; i < decoded.length; i++) {
    const r = png.data[i * 4], g = png.data[i * 4 + 1], b = png.data[i * 4 + 2], a = png.data[i * 4 + 3];
    expect(r === g && g === b).toBe(true);
    expect(r === 0 || r === 255).toBe(true);
    expect(a).toBe(255);
    decoded[i] = r === 0 ? 1 : 0;
  }
  return { png, decoded, buf };
}

describe('encodePng', () => {
  it('crc32 matches the reference value', () => {
    expect(crc32(Buffer.from('IEND', 'ascii'))).toBe(0xae426082);
    expect(crc32(Buffer.from('123456789', 'ascii'))).toBe(0xcbf43926);
  });

  const cases: Array<[string, Bitmap]> = [
    ['1x1 ink', makeBitmap(1, 1, () => true)],
    ['1x1 white', makeBitmap(1, 1, () => false)],
    ['8 wide (whole byte)', makeBitmap(8, 3, (x, y) => (x + y) % 2 === 0)],
    ['13 wide (partial byte)', makeBitmap(13, 120, (x, y) => (x * 7 + y * 3) % 5 === 0)],
    ['checkerboard 160x120', makeBitmap(160, 120, (x, y) => (x + y) % 2 === 1)],
    ['single-dot lines', makeBitmap(97, 120, (x, y) => x === 0 || x === 96 || y === 0 || y === 119 || x === y)],
    ['random 1063x120', (() => { const r = lcg(42); return makeBitmap(1063, 120, () => r() < 0.3); })()],
  ];

  for (const [name, bmp] of cases) {
    it(`round-trips ${name}: size, bit depth, colour type, pixels`, () => {
      const { png, decoded, buf } = roundTrip(bmp);
      expect(png.width).toBe(bmp.width);
      expect(png.height).toBe(bmp.height);
      // IHDR is at a fixed offset: signature (8) + length (4) + type (4).
      expect(buf.readUInt32BE(16)).toBe(bmp.width);
      expect(buf.readUInt32BE(20)).toBe(bmp.height);
      expect(buf[24]).toBe(1); // bit depth
      expect(buf[25]).toBe(0); // colour type: greyscale
      expect(buf[28]).toBe(0); // no interlace
      expect(png.depth).toBe(1);
      expect(png.colorType).toBe(0);
      expect(png.alpha).toBe(false);
      expect(Buffer.from(decoded).equals(Buffer.from(bmp.px))).toBe(true);
    });
  }

  it('contains no alpha or palette chunks', () => {
    const buf = encodePng(makeBitmap(20, 120, (x) => x < 3));
    const types: string[] = [];
    for (let off = 8; off < buf.length; ) {
      const len = buf.readUInt32BE(off);
      types.push(buf.toString('ascii', off + 4, off + 8));
      off += 12 + len;
    }
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('rejects inconsistent bitmaps', () => {
    expect(() => encodePng({ width: 0, height: 120, px: new Uint8Array(0) })).toThrow();
    expect(() => encodePng({ width: 10, height: 120, px: new Uint8Array(5) })).toThrow();
  });
});
