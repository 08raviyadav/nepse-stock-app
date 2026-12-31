#!/usr/bin/env python3
"""Generate NEPSE Stock icons (orange chart mark). Requires Pillow.
Created by Ravi Yadav (github.com/08raviyadav). MIT — see ../LICENSE."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")


def icon(size, path):
    img = Image.new("RGB", (size, size), (253, 246, 236))
    d = ImageDraw.Draw(img)
    m = size * 0.06
    d.rounded_rectangle([m, m, size - m, size - m], radius=size * 0.22, fill=(234, 88, 12))
    draw_mark(d, size, 0.0, 1.0)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print("wrote", os.path.relpath(path, ROOT))


def draw_mark(d, size, pad, scale):
    def p(x, y):
        return ((pad + x * scale) * size, (pad + y * scale) * size)

    pts = [(0.20, 0.68), (0.38, 0.52), (0.52, 0.60), (0.70, 0.34), (0.82, 0.26)]
    xy = [p(x, y) for x, y in pts]
    d.line(xy, fill=(255, 255, 255), width=max(4, int(size * scale * 0.045)), joint="curve")
    for x, y in xy:
        r = size * scale * 0.035
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255))
    for i, h in enumerate([0.16, 0.24, 0.20, 0.32]):
        x0, y0 = p(0.20 + i * 0.17, 0.84 - h)
        x1, y1 = p(0.20 + i * 0.17 + 0.09, 0.84)
        d.rectangle([x0, y0, x1, y1], fill=(255, 214, 178))


def adaptive_foreground(size, path):
    """Transparent foreground scaled inside Android's 66% adaptive safe zone."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    scale = 0.66
    pad = (1.0 - scale) / 2.0
    draw_mark(d, size, pad, scale)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print("wrote", os.path.relpath(path, ROOT))


if __name__ == "__main__":
    icon(512, os.path.join(ROOT, "icons/icon-512.png"))
    icon(192, os.path.join(ROOT, "icons/icon-192.png"))
    for name, size in [("mdpi", 48), ("hdpi", 72), ("xhdpi", 96),
                       ("xxhdpi", 144), ("xxxhdpi", 192)]:
        icon(size, os.path.join(
            ROOT, f"android/app/src/main/res/mipmap-{name}/ic_launcher.png"))
    adaptive_foreground(432, os.path.join(
        ROOT, "android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png"))
