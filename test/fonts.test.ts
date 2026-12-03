// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { fontChoices, fontName, hasFamily, styleWeight } from '../src/renderer/ui/fonts.ts';

describe('styleWeight', () => {
  it('maps upright style names to CSS weights', () => {
    expect(styleWeight('Regular')).toBe(400);
    expect(styleWeight('Semibold')).toBe(600);
    expect(styleWeight('SemiBold')).toBe(600);
    expect(styleWeight('Demi Bold')).toBe(600);
    expect(styleWeight('Bold')).toBe(700);
    expect(styleWeight('Semilight')).toBe(350);
    expect(styleWeight('ExtraLight')).toBe(200);
    expect(styleWeight('Black')).toBe(900);
  });

  it('skips italics, widths and unknown styles', () => {
    expect(styleWeight('Bold Italic')).toBeNull();
    expect(styleWeight('Italic')).toBeNull();
    expect(styleWeight('SemiBold Condensed')).toBeNull();
    expect(styleWeight('Oblique')).toBeNull();
  });
});

describe('fontChoices', () => {
  it('groups upright styles by family and weight, sorted', () => {
    const c = fontChoices([
      { family: 'Segoe UI', style: 'Bold' },
      { family: 'Segoe UI', style: 'Semibold' },
      { family: 'Segoe UI', style: 'Italic' },
      { family: 'Arial', style: 'Bold' },
      { family: 'Arial', style: 'Regular' },
      { family: 'Segoe UI', style: 'Regular' },
      { family: 'Segoe UI', style: 'Regular' },
    ]);
    expect(c.map((x) => x.name)).toEqual(['Arial', 'Arial Bold', 'Segoe UI', 'Segoe UI Semibold', 'Segoe UI Bold']);
    expect(c[3]).toEqual({ family: 'Segoe UI', weight: 600, name: 'Segoe UI Semibold' });
  });

  it('finds fonts and families', () => {
    const c = fontChoices([{ family: 'Segoe UI', style: 'Semibold' }]);
    expect(hasFamily(c, 'segoe ui')).toBe(true);
    expect(hasFamily(c, 'Comic Neue')).toBe(false);
  });

  it('names a family at a weight: the style for any weight but 400', () => {
    expect(fontName('Segoe UI', 600)).toBe('Segoe UI Semibold');
    expect(fontName('Arial', 400)).toBe('Arial');
  });
});

describe('withBundled', () => {
  it('adds DIN Dortmund Regular and Bold in family order, once even when installed', async () => {
    const { withBundled } = await import('../src/renderer/ui/fonts.ts');
    const installed = fontChoices([{ family: 'Arial', style: 'Regular' }, { family: 'Segoe UI', style: 'Semibold' }]);
    expect(withBundled(installed).map((c) => c.name)).toEqual(['Arial', 'DIN Dortmund', 'DIN Dortmund Bold', 'Segoe UI Semibold']);
    const also = fontChoices([{ family: 'DIN Dortmund', style: 'Regular' }, { family: 'Segoe UI', style: 'Semibold' }]);
    expect(withBundled(also).map((c) => c.name)).toEqual(['DIN Dortmund', 'DIN Dortmund Bold', 'Segoe UI Semibold']);
  });
});
