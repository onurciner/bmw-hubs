#!/usr/bin/env python3
"""Draw BMW HUBS' app icon: four cards for news, music, weather and the GitHub gallery.

    python3 tools/icon.py

Writes apps/aref_carlyrics/icon.png at 140 x 140, with a transparent 2 px margin on every side
(the rounded square keeps 2 px clear all round). Needs Pillow; nothing here goes into the app
package. The icon follows the app's own accents: news orange, weather blue, media purple and the
mint of the GitHub card.
"""
import os
import math
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'apps', 'aref_carlyrics', 'icon.png')

N = 140
S = 4                         # draw large, then resample: clean curves at 140 px
W = N * S
PAD = 2                       # transparent margin on every side

ORANGE = (255, 138, 101, 255)
BLUE = (94, 200, 255, 255)
PURPLE = (201, 167, 255, 255)
MINT = (120, 215, 176, 255)
GOLD = (255, 196, 84, 255)
WHITE = (255, 255, 255, 255)


def c(v):
    return int(round(v * S))


def rr(d, box, r, fill=None, outline=None, width=1):
    d.rounded_rectangle([c(box[0]), c(box[1]), c(box[2]), c(box[3])], radius=c(r),
                        fill=fill, outline=outline, width=c(width) if outline else 0)


def vgrad(size, top, bottom):
    im = Image.new('RGBA', (1, size[1]))
    px = im.load()
    for y in range(size[1]):
        t = y / max(1, size[1] - 1)
        px[0, y] = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(4))
    return im.resize(size, Image.Resampling.BILINEAR)


def background():
    im = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    grad = vgrad((W, W), (29, 36, 51, 255), (7, 10, 16, 255))
    mask = Image.new('L', (W, W), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([c(PAD), c(PAD), c(N - PAD), c(N - PAD)], radius=c(30), fill=255)
    im.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(im)
    rr(d, (PAD, PAD, N - PAD, N - PAD), 30, outline=(255, 255, 255, 22), width=1)
    rr(d, (PAD + 2, PAD + 2, N - PAD - 2, N - PAD - 2), 28, outline=(255, 255, 255, 9), width=1)
    return im


def card(im, d, x, y, w, h, accent):
    g = vgrad((c(w), c(h)), (35, 42, 58, 255), (23, 29, 42, 255))
    m = Image.new('L', (c(w), c(h)), 0)
    md = ImageDraw.Draw(m)
    md.rounded_rectangle([0, 0, c(w) - 1, c(h) - 1], radius=c(13), fill=255)
    im.paste(g, (c(x), c(y)), m)
    rr(d, (x, y, x + w, y + h), 13, outline=(255, 255, 255, 20), width=1)
    rr(d, (x + 9, y + 7, x + w - 9, y + 9), 1, fill=accent)


def news(d, x, y):
    rr(d, (x + 1, y + 3, x + 4, y + 27), 1.5, fill=ORANGE)
    for i, width in enumerate([17, 14, 10]):
        rr(d, (x + 8, y + 6 + i * 8, x + 8 + width, y + 8 + i * 8), 1,
           fill=(255, 255, 255, 235 if i == 0 else 165 if i == 1 else 100))


def sun(d, cx, cy, r=7):
    for i in range(8):
        a = math.radians(i * 45 + 22.5)
        d.line([c(cx + math.cos(a) * (r + 3)), c(cy + math.sin(a) * (r + 3)),
                c(cx + math.cos(a) * (r + 7)), c(cy + math.sin(a) * (r + 7))],
               fill=GOLD, width=c(2.2))
    d.ellipse([c(cx - r), c(cy - r), c(cx + r), c(cy + r)], fill=GOLD)
    d.ellipse([c(cx - r * 0.45), c(cy - r * 0.55), c(cx - r * 0.05), c(cy - r * 0.15)],
              fill=(255, 236, 170, 180))


def note(d, x, y):
    d.ellipse([c(x + 1), c(y + 21), c(x + 12), c(y + 29)], fill=PURPLE)
    d.ellipse([c(x + 16), c(y + 18), c(x + 27), c(y + 26)], fill=PURPLE)
    d.line([c(x + 11), c(y + 25), c(x + 11), c(y + 6)], fill=WHITE, width=c(2.6))
    d.line([c(x + 26), c(y + 22), c(x + 26), c(y + 3)], fill=WHITE, width=c(2.6))
    d.polygon([c(x + 9), c(y + 4), c(x + 28), c(y + 1), c(x + 28), c(y + 7), c(x + 9), c(y + 10)], fill=WHITE)


def photo(d, x, y):
    # a small stack of pictures: the back one peeks out, the front one shows a mountain and sun
    rr(d, (x + 3, y + 8, x + 29, y + 32), 6, fill=(120, 215, 176, 45), outline=(120, 215, 176, 80), width=1)
    rr(d, (x + 8, y + 3, x + 34, y + 27), 6, fill=(16, 22, 31, 255), outline=(255, 255, 255, 55), width=1)
    d.ellipse([c(x + 24), c(y + 8), c(x + 30), c(y + 14)], fill=GOLD)
    d.polygon([c(x + 10), c(y + 24), c(x + 18), c(y + 13), c(x + 24), c(y + 21),
               c(x + 29), c(y + 16), c(x + 33), c(y + 24)], fill=MINT)
    rr(d, (x + 10, y + 24, x + 32, y + 25), 0.5, fill=MINT)


def main():
    im = background()
    d = ImageDraw.Draw(im)
    x0 = y0 = 14
    gap = 8
    s = 52
    accents = [ORANGE, BLUE, PURPLE, MINT]
    for j in range(2):
        for i in range(2):
            card(im, d, x0 + i * (s + gap), y0 + j * (s + gap), s, s, accents[j * 2 + i])
    news(d, x0 + 10, y0 + 12)
    sun(d, x0 + s + gap + 26, y0 + 25, 7)
    note(d, x0 + 10, y0 + s + gap + 9)
    photo(d, x0 + s + gap + 8, y0 + s + gap + 9)

    im = im.resize((N, N), Image.Resampling.LANCZOS)
    # the resampler's soft edge can reach 1-2 px past the rounded square: keep the requested
    # transparent margin exactly, on every side.
    px = im.load()
    for y in range(N):
        for x in range(N):
            if x < PAD or y < PAD or x >= N - PAD or y >= N - PAD:
                px[x, y] = (0, 0, 0, 0)
    im.save(OUT, optimize=True)
    print('wrote %s %dx%d, transparent margin %d px' % (os.path.relpath(OUT, ROOT), N, N, PAD))


if __name__ == '__main__':
    main()
