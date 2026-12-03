// SPDX-License-Identifier: GPL-3.0-or-later
// Pure 1-bit greyscale PNG encoder (plan section 6, step 6).
// Opaque, bit depth 1, colour type 0: sample 0 = black (ink), 1 = white.
// Kept free of enums and other non-erasable syntax so Node can run it directly
// (scripts/check-pipeline.ts).

import { deflateSync } from 'node:zlib';
import type { Bitmap } from '../shared/types.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePng(bmp: Bitmap): Buffer {
  const { width, height, px } = bmp;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Invalid bitmap size ${width}x${height}`);
  }
  if (px.length !== width * height) {
    throw new Error(`Bitmap has ${px.length} dots, expected ${width * height}`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // colour type: greyscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace: none

  // Each row: filter byte 0, then MSB-first bits. Start all white (0xff) and clear ink bits;
  // padding bits at the row end stay white.
  const rowBytes = Math.ceil(width / 8);
  const raw = Buffer.alloc((rowBytes + 1) * height, 0xff);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0;
    const src = y * width;
    for (let x = 0; x < width; x++) {
      if (px[src + x]) raw[rowStart + 1 + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
