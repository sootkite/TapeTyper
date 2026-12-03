// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  TAPE_DOTS_180,
  autoFit,
  layoutLength,
  manualFontDots,
  mmToDots,
  placeFont,
} from '../src/renderer/render/geometry.ts';
import { asText, downsample } from '../src/renderer/render/rasterize.ts';

describe('geometry', () => {
  it('converts mm to dots at 180 dpi', () => {
    expect(mmToDots(2, 180)).toBe(14);
    expect(mmToDots(0.5, 180)).toBe(4);
    expect(mmToDots(20, 180)).toBe(142);
  });

  it('auto-fit fills H minus the vertical margins and keeps whole dots', () => {
    const fit = autoFit({ ascent: 90, descent: 22 }, 120, 180); // 112 at 100 px
    expect(fit.fontDots).toBe(100); // 112 available / 112 measured × 100
    expect(fit.baseline).toBe(4 + 90);
    const odd = autoFit({ ascent: 93.3, descent: 24.1 }, 120, 180);
    expect(Number.isInteger(odd.fontDots)).toBe(true);
    expect(Number.isInteger(odd.baseline)).toBe(true);
    expect((odd.fontDots * (93.3 + 24.1)) / 100).toBeLessThanOrEqual(112);
  });

  it('places a manual size centred between the margins', () => {
    const m = { ascent: 90, descent: 22 };
    expect(placeFont(m, 50, 120, 180)).toEqual({ fontDots: 50, baseline: Math.round(4 + (112 - 56) / 2 + 45) });
    // Same as auto-fit when the size is the auto-fit size.
    expect(placeFont(m, 100, 120, 180)).toEqual(autoFit(m, 120, 180));
  });

  it('converts manual pt to whole dots, round-tripping exact dot sizes', () => {
    expect(manualFontDots(12, 180)).toBe(30);
    for (const d of [17, 23, 58, 101]) expect(manualFontDots((d * 72) / 180, 180)).toBe(d);
  });

  it('auto-fit at every D410 tape height leaves the margins free', () => {
    const m = { ascent: 93.3, descent: 24.1 };
    for (const H of Object.values(TAPE_DOTS_180)) {
      const fit = autoFit(m, H, 180);
      const top = fit.baseline - (m.ascent * fit.fontDots) / 100;
      const bottom = fit.baseline + (m.descent * fit.fontDots) / 100;
      expect(top).toBeGreaterThanOrEqual(4 - 0.5);
      expect(bottom).toBeLessThanOrEqual(H - 4 + 0.5);
    }
  });

  it('spaces at the ends count towards the length; without them nothing changes (bug 10)', () => {
    // Ink 20..320 from the origin: ten leading spaces of 20 dots each before it.
    const ink = layoutLength(-200, 320, 180);
    expect(layoutLength(-200, 320, 180, { advance: 330, lead: false, trail: false })).toEqual(ink);
    const lead = layoutLength(-200, 320, 180, { advance: 330, lead: true, trail: false });
    expect(lead.length).toBe(320 + 28); // from the origin to the ink's end
    expect(lead.originX).toBe(14); // the first space starts at the side margin
    const trail = layoutLength(-200, 320, 180, { advance: 520, lead: false, trail: true });
    expect(trail.length).toBe(320 + 28); // from the ink's start to the advance width
    // So the caret after the last space (origin + advance) stays on the label.
    expect(trail.originX + 520).toBeLessThanOrEqual(trail.length);
  });

});

describe('downsample', () => {
  function rgbaFromGrey(grey: number[][], factor: number): { data: Uint8Array; width: number } {
    const h = grey.length * factor, w = grey[0].length * factor;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = grey[Math.floor(y / factor)][Math.floor(x / factor)];
      const o = (y * w + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
    return { data, width: w };
  }

  it('thresholds coverage per 4×4 block', () => {
    const { data, width } = rgbaFromGrey([[0, 255, 127, 128]], 4);
    const bmp = downsample(data, width, 4, 1, 4, 0.5);
    // coverage: 1, 0, 0.502 (ink), 0.498 (white)
    expect(Array.from(bmp.px)).toEqual([1, 0, 1, 0]);
  });

  it('averages all 16 samples', () => {
    // One block with 8 black and 8 white samples = coverage 0.5 = ink at threshold 0.5.
    const data = new Uint8Array(4 * 4 * 4).fill(255);
    for (let i = 0; i < 8; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 0;
    expect(downsample(data, 4, 1, 1, 4, 0.5).px[0]).toBe(1);
    expect(downsample(data, 4, 1, 1, 4, 0.6).px[0]).toBe(0);
  });

  it('ignores alpha', () => {
    const data = new Uint8Array(4 * 4 * 4); // RGB 0, alpha 0
    expect(downsample(data, 4, 1, 1, 4, 0.5).px[0]).toBe(1);
  });
});

describe('symbols print cleanly (v0.34.0)', () => {
  const EMOJI = String.fromCharCode(0xfe0f);
  const TEXT = String.fromCharCode(0xfe0e);
  it('the emoji marker is drawn as the text marker, one character for one', () => {
    const typed = `A❄${EMOJI}B🔌C⚠${EMOJI}`;
    const drawn = asText(typed);
    expect(drawn).toBe(`A❄${TEXT}B🔌C⚠${TEXT}`);
    expect(drawn.length).toBe(typed.length);
    expect(asText('Plain text')).toBe('Plain text');
  });
});
