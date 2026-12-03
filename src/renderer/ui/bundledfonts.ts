// SPDX-License-Identifier: GPL-3.0-or-later
// The bundled font: DIN Dortmund, a DIN 1451 Mittelschrift and a
// renamed Modified Version of Peter Wiegel's "Alte DIN 1451 Mittelschrift", SIL Open Font
// License 1.1 (third_party/din-dortmund/OFL.txt; copied into licenses/ of the zip). It ships
// with the app and is loaded with FontFace, so it works without being installed; the canvas
// renderer uses document fonts, so preview and print use the same outlines.

import regularUrl from '../fonts/DINDortmund-Regular.ttf?url';
import boldUrl from '../fonts/DINDortmund-Bold.ttf?url';
import { BUNDLED_FAMILY } from './fonts.ts';

const FACES: Array<{ url: string; weight: string }> = [
  { url: regularUrl, weight: '400' },
  { url: boldUrl, weight: '700' },
];

/**
 * Load the bundled faces into the document before the first render. Returns false if one
 * fails to load (the font is then not offered; installed fonts still work).
 */
export async function loadBundledFonts(): Promise<boolean> {
  try {
    const faces = await Promise.all(FACES.map((f) => new FontFace(BUNDLED_FAMILY, `url("${f.url}")`, { weight: f.weight }).load()));
    for (const face of faces) document.fonts.add(face);
    return true;
  } catch {
    return false;
  }
}
