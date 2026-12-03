// SPDX-License-Identifier: GPL-3.0-or-later
// Drawn icons (plan section 12): inline SVG instead of text characters, so they look the same
// in every font and at every Windows scaling. They take the text colour (currentColor). The
// same paths are inlined in index.html for the bottom bar.

const svg = (size: number, body: string, cls = 'icon') =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${body}</svg>`;

const stroke = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';

export const ICON = {
  /** The message panel's close button. */
  x: svg(12, `<path d="M4 4l8 8M12 4l-8 8" ${stroke}/>`),
  /** Delete button (v0.14.0; × until v0.13.1). */
  trash: svg(14, `<path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.6 8.5h6.8l.6-8.5M6.7 7v4M9.3 7v4" ${stroke} stroke-width="1.3"/>`),
  /** Size's − and + (v0.28.0), the zoom control's icons. */
  minus: svg(14, `<path d="M3.5 8h9" ${stroke}/>`),
  plus: svg(14, `<path d="M8 3.5v9M3.5 8h9" ${stroke}/>`),
  /** Printed mark. */
  check: svg(14, `<path d="M3 8.5l3.2 3L13 4.5" ${stroke} stroke-width="2"/>`),
} as const;
