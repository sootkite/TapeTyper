// SPDX-License-Identifier: GPL-3.0-or-later
// Installed fonts (plan section 9, Fonts): queryLocalFonts(), grouped into the choices the font
// dropdown shows, e.g. "Segoe UI Semibold" = family "Segoe UI" at weight 600.

export interface LocalFont {
  family: string;
  style: string;
}

export interface FontChoice {
  family: string;
  weight: number;
  /** Shown in the dropdown: family plus style unless it is the regular one. */
  name: string;
}

const WEIGHTS: Array<[RegExp, number]> = [
  [/^(thin|hairline)$/, 100],
  [/^(extra|ultra)\s*light$/, 200],
  [/^light$/, 300],
  [/^semi\s*light$/, 350],
  [/^(regular|normal|book|roman|plain)$/, 400],
  [/^medium$/, 500],
  [/^(semi|demi)\s*bold$/, 600],
  [/^bold$/, 700],
  [/^(extra|ultra)\s*bold$/, 800],
  [/^(black|heavy)$/, 900],
];

const WEIGHT_NAMES: Record<number, string> = {
  100: 'Thin',
  200: 'ExtraLight',
  300: 'Light',
  350: 'Semilight',
  500: 'Medium',
  600: 'Semibold',
  700: 'Bold',
  800: 'ExtraBold',
  900: 'Black',
};

/** CSS weight for an upright style name, or null for italics, widths and unknown styles. */
export function styleWeight(style: string): number | null {
  const s = style.trim().toLowerCase();
  for (const [re, w] of WEIGHTS) if (re.test(s)) return w;
  return null;
}

/** Display name of a family at a weight ("Segoe UI Semibold", "Arial Bold", "Arial"). */
export function fontName(family: string, weight: number, style?: string): string {
  if (weight === 400) return family;
  const suffix = style && styleWeight(style) === weight ? style : (WEIGHT_NAMES[weight] ?? String(weight));
  return `${family} ${suffix}`;
}

/** Upright styles of every family, sorted by family then weight, without duplicates. */
export function fontChoices(fonts: readonly LocalFont[]): FontChoice[] {
  const byKey = new Map<string, FontChoice>();
  for (const f of fonts) {
    const weight = styleWeight(f.style);
    if (weight === null || !f.family) continue;
    const key = `${f.family}|${weight}`;
    if (!byKey.has(key)) byKey.set(key, { family: f.family, weight, name: fontName(f.family, weight, f.style.trim()) });
  }
  return [...byKey.values()].sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight);
}

/** The bundled font's family (bundledfonts.ts): offered with the installed fonts. */
export const BUNDLED_FAMILY = 'DIN Dortmund';
export const BUNDLED_CHOICES: readonly FontChoice[] = [
  { family: BUNDLED_FAMILY, weight: 400, name: BUNDLED_FAMILY },
  { family: BUNDLED_FAMILY, weight: 700, name: `${BUNDLED_FAMILY} Bold` },
];

/**
 * The installed choices plus the bundled font, in the same order (family, then weight). A
 * bundled style that is also installed is listed once.
 */
export function withBundled(choices: readonly FontChoice[]): FontChoice[] {
  const key = (c: FontChoice) => `${c.family.toLowerCase()}|${c.weight}`;
  const have = new Set(choices.map(key));
  return [...choices, ...BUNDLED_CHOICES.filter((c) => !have.has(key(c)))]
    .sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight);
}

export function hasFamily(choices: readonly FontChoice[], family: string): boolean {
  return choices.some((c) => c.family.toLowerCase() === family.toLowerCase());
}

interface FontData {
  family: string;
  style: string;
}
type QueryLocalFonts = () => Promise<FontData[]>;

/** Installed fonts, or null if queryLocalFonts is unavailable or refused. */
export async function loadLocalFonts(): Promise<LocalFont[] | null> {
  const q = (window as unknown as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts;
  if (!q) return null;
  try {
    const list = await q();
    return list.map((f) => ({ family: f.family, style: f.style }));
  } catch {
    return null;
  }
}
