#!/usr/bin/env python3
"""Draws the PWA icons in public/icons/ from the StockShift mark.

The mark is the one in src/components/brand/stockshift-logo.tsx (24-unit
viewBox: a filled box and an outlined box shifted above it), in
--primary-foreground on --primary (light theme). Run after changing either:

    python3 scripts/generate-pwa-icons.py

Needs Pillow. The outputs are committed; src/pwa-manifest.repo.test.ts checks
their sizes against public/manifest.webmanifest.
"""
from pathlib import Path

from PIL import Image, ImageDraw

PRIMARY = "#432dd7"  # --primary, light theme
MARK = "#eef2ff"  # --primary-foreground
SUPERSAMPLE = 8
OUT = Path(__file__).resolve().parent.parent / "public" / "icons"

# The mark's bounding box in viewBox units: x 2..22, y 2.5..21.5.
MARK_WIDTH_UNITS = 20
MARK_CENTER = (12, 12)


def draw_mark(draw, size, mark_share):
    """Draws the mark centred, `mark_share` of the canvas wide."""
    scale = size * mark_share / MARK_WIDTH_UNITS
    ox = size / 2 - MARK_CENTER[0] * scale
    oy = size / 2 - MARK_CENTER[1] * scale

    def box(x0, y0, x1, y1, radius, fill):
        draw.rounded_rectangle(
            (ox + x0 * scale, oy + y0 * scale, ox + x1 * scale, oy + y1 * scale),
            radius=radius * scale,
            fill=fill,
        )

    box(2, 12.5, 15, 21.5, 2, MARK)  # the box that stays
    box(8, 2.5, 22, 12.5, 2.5, MARK)  # outline of the box that moves (1.5 wide)
    box(9.5, 4, 20.5, 11, 1, PRIMARY)


def icon(size, mark_share, corner_share):
    """Primary square (rounded by `corner_share`, 0 = full bleed) with the mark."""
    big = size * SUPERSAMPLE
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, big - 1, big - 1), radius=big * corner_share, fill=PRIMARY)
    draw_mark(draw, big, mark_share)
    return image.resize((size, size), Image.LANCZOS)


def save(image, name, opaque=False):
    if opaque:
        image = image.convert("RGB")
    image.save(OUT / name, optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # "any": the launcher shows it as is, so it carries its own rounded corners.
    for size in (192, 512):
        save(icon(size, mark_share=0.62, corner_share=0.22), f"icon-{size}.png")
    # "maskable": full bleed; the mark stays inside the central 80% circle
    # every launcher mask keeps (corners of the mark at ~36% from the centre).
    for size in (192, 512):
        save(icon(size, mark_share=0.52, corner_share=0), f"icon-maskable-{size}.png", opaque=True)
    # iOS rounds the corners itself and fills transparency with black.
    save(icon(180, mark_share=0.6, corner_share=0), "apple-touch-icon-180.png", opaque=True)


if __name__ == "__main__":
    main()
