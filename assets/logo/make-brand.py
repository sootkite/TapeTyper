# SPDX-License-Identifier: GPL-3.0-or-later
"""Builds the TapeTyper logo and app icon SVGs from the bundled DIN Dortmund Bold font.

    pip install fonttools
    python assets/logo/make-brand.py [output folder]     (default: this folder)

A reference tool, not part of the app's build. See README.md next to it.
"""
import math, os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, '..', '..', 'src', 'renderer', 'fonts', 'DINDortmund-Bold.ttf')

YELLOW, BLACK = '#F5C518', '#000000'
ANGLE = -4.0                # tilt in degrees; negative rises to the right

# Logo, in font units (2048 per em; 1 mm of 12 mm tape is about 247)
TEXT = 'TapeTyper'
KERN = {('T', 'a'): -70}    # the font has no kerning table
TAPE_H = 2960               # tape height: capitals about half of it, like a 12 mm label
MARGIN = 2100               # blank tape from the letters to each end
DROP = 50                   # capitals this much below the exact centre, against the descenders
PX_TAPE = 104               # tape height in px at the SVG's natural size
MARK_OFF, MARK_INSET, MARK_LEN, MARK_W = 493, 0, 520, 90   # cut marks: from the letters, from the tape edge, length, width

# Icon, on a 256 grid
C = 256
SIDE = 0.84 * C             # the square of tape
CAP = 0.56 * SIDE           # height of the T
ICON_MARK_X, ICON_MARK_L, ICON_MARK_W = 0.36 * SIDE, 0.17 * SIDE, 7.2

# Small sizes: (crossbar x0, x1, top y, bar height, stem x0, x1, bottom y) for an upright T on
# whole pixels, and cut marks (left column, right column, length) on whole pixels.
UPRIGHT_T_16 = (5, 11, 4, 2, 7, 9, 12)
PIXEL_MARKS = {24: (4, 19, 3), 32: (6, 25, 4)}

font = TTFont(FONT)
gs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font['hmtx']
cap = font['OS/2'].sCapHeight


def logo():
    x, placed, prev = 0, [], None
    for ch in TEXT:
        if prev: x += KERN.get((prev, ch), 0)
        g = cmap[ord(ch)]; placed.append((g, x)); x += hmtx[g][0]; prev = ch
    bp = BoundsPen(gs)
    for g, gx in placed:
        gs[g].draw(TransformPen(bp, (1, 0, 0, 1, gx, 0)))
    xmin, _, xmax, _ = bp.bounds
    W = (xmax - xmin) + 2 * MARGIN
    baseline = (TAPE_H - cap) / 2 + DROP + cap
    ox = MARGIN - xmin
    pen = SVGPathPen(gs)
    for g, gx in placed:   # font y up -> SVG y down
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, ox + gx, baseline)))
    # the viewBox is the box around the tilted tape, turned about its centre
    cx, cy, a = W / 2, TAPE_H / 2, math.radians(ANGLE)
    pts = [(px - cx, py - cy) for px, py in [(0, 0), (W, 0), (W, TAPE_H), (0, TAPE_H)]]
    rot = [(px * math.cos(a) - py * math.sin(a), px * math.sin(a) + py * math.cos(a)) for px, py in pts]
    bx0, bx1 = min(p[0] for p in rot), max(p[0] for p in rot)
    by0, by1 = min(p[1] for p in rot), max(p[1] for p in rot)
    s, vw, vh = PX_TAPE / TAPE_H, bx1 - bx0, by1 - by0
    xl, xr = MARGIN - MARK_OFF - MARK_W / 2, W - MARGIN + MARK_OFF - MARK_W / 2
    marks = ''.join(f'\n<rect x="{x:.0f}" y="{y:.0f}" width="{MARK_W:.0f}" height="{MARK_LEN:.0f}" fill="{BLACK}"/>'
                    for x in (xl, xr) for y in (MARK_INSET, TAPE_H - MARK_INSET - MARK_LEN))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{bx0:.0f} {by0:.0f} {vw:.0f} {vh:.0f}" width="{vw*s:.0f}" height="{vh*s:.0f}" role="img" aria-label="TapeTyper">
<g transform="rotate({ANGLE}) translate({-cx:.0f} {-cy:.0f})">
<rect width="{W:.0f}" height="{TAPE_H}" fill="{YELLOW}"/>
<path fill="{BLACK}" d="{pen.getCommands()}"/>{marks}
</g>
</svg>
'''


def icon_body(marks):
    """The large icon's drawing on the 256 grid: tilted tape, leaning T, cut marks if asked."""
    g = cmap[ord('T')]; k = CAP / cap
    bp = BoundsPen(gs); gs[g].draw(bp); x0, _, x1, _ = bp.bounds
    pen = SVGPathPen(gs)
    gs[g].draw(TransformPen(pen, (k, 0, 0, -k, -(x0 + x1) / 2 * k, CAP / 2)))
    h = SIDE / 2
    m = ''.join(f'<rect x="{x - ICON_MARK_W/2:.2f}" y="{y:.2f}" width="{ICON_MARK_W:.2f}" height="{ICON_MARK_L:.2f}"/>'
                for x in (-ICON_MARK_X, ICON_MARK_X) for y in (-h, h - ICON_MARK_L)) if marks else ''
    return f'''
<g transform="translate({C/2} {C/2}) rotate({ANGLE:.0f})">
<rect x="{-h:.2f}" y="{-h:.2f}" width="{SIDE:.2f}" height="{SIDE:.2f}" fill="{YELLOW}"/>
<g fill="{BLACK}"><path d="{pen.getCommands()}"/>{m}</g>
</g>
'''


def icon_large():
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {C} {C}" width="{C}" height="{C}">{icon_body(True)}</svg>\n'


def pixel_tape(N):
    """Corners of the tilted tape at N px (top left, top right, bottom right, bottom left)."""
    side, a = 0.84 * N, math.radians(ANGLE)
    h, c = side / 2, N / 2
    rot = lambda x, y: (c + x * math.cos(a) - y * math.sin(a), c + x * math.sin(a) + y * math.cos(a))
    return [rot(-h, -h), rot(h, -h), rot(h, h), rot(-h, h)]


def pixel_marks(N):
    lc, rc, ln = PIXEL_MARKS[N]; k = pixel_tape(N)
    edge_y = lambda p, q, x: p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0])
    rects = []
    for col in (lc, rc):
        xm = col + 0.5
        t0 = math.ceil(edge_y(k[0], k[1], xm) - 0.25); b1 = math.floor(edge_y(k[3], k[2], xm) + 0.25)
        rects += [(col, t0, 1, ln), (col, b1 - ln, 1, ln)]
    return rects


def rects_svg(rects):
    return ''.join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}"/>' for x, y, w, h in rects)


def icon_hybrid(N):
    """32 and 24 px: the large drawing scaled down (the T keeps its lean), cut marks on whole pixels."""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {N} {N}" width="{N}" height="{N}">
<g transform="scale({N / C})">{icon_body(False)}</g>
<g fill="{BLACK}" shape-rendering="crispEdges">{rects_svg(pixel_marks(N))}</g>
</svg>
'''


def icon_16():
    """16 px: tilted tape, an upright T on whole pixels, no cut marks."""
    bx0, bx1, ty, bh, sx0, sx1, by = UPRIGHT_T_16
    tape = ' '.join(f'{x:.3f},{y:.3f}' for x, y in pixel_tape(16))
    t = [(bx0, ty, bx1 - bx0, bh), (sx0, ty + bh, sx1 - sx0, by - ty - bh)]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">
<polygon points="{tape}" fill="{YELLOW}"/>
<g fill="{BLACK}" shape-rendering="crispEdges">{rects_svg(t)}</g>
</svg>
'''


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else HERE
    files = {
        'tapetyper-logo.svg': logo(),
        'tapetyper-icon.svg': icon_large(),
        'tapetyper-icon-32.svg': icon_hybrid(32),
        'tapetyper-icon-24.svg': icon_hybrid(24),
        'tapetyper-icon-16.svg': icon_16(),
    }
    for name, svg in files.items():
        with open(os.path.join(out, name), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(svg)
        print(name)
