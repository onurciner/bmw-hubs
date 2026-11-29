#!/usr/bin/env python3
"""Compose the 1920 x 720 centre-screen mockup from the app's own 1576 x 535 render.

    python3 tools/mockup.py

Reads docs/screenshots/aref_carlyrics/hub.png (tools/screens.js writes it) and writes
docs/screenshots/aref_carlyrics/hub-car.png: the page at display.js' 1.165 scale and (84, 80)
placement inside the iDrive 7 screen, with the HMI's top strip and back column kept dark.
Needs Pillow on the development machine; nothing here goes into the app package.
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'screenshots', 'aref_carlyrics')
SRC = os.path.join(OUT, 'hub.png')
DST = os.path.join(OUT, 'hub-car.png')


def font(size):
    for name in ('/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Helvetica.ttc',
                 '/System/Library/Fonts/Supplemental/Arial.ttf'):
        if os.path.exists(name):
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                pass
    return ImageFont.load_default()


def main():
    page = Image.open(SRC).convert('RGBA')
    page = page.resize((round(page.width * 1.165), round(page.height * 1.165)), Image.LANCZOS)
    screen = Image.new('RGBA', (1920, 720), (4, 6, 10, 255))
    screen.alpha_composite(page, (84, 80))
    d = ImageDraw.Draw(screen, 'RGBA')
    d.rectangle([0, 0, 1919, 719], outline=(255, 255, 255, 18), width=1)
    d.line([0, 79, 1920, 79], fill=(255, 255, 255, 20), width=1)
    d.line([84, 80, 84, 720], fill=(255, 255, 255, 14), width=1)
    d.text((116, 40), 'BMW HUBS', font=font(21), fill=(245, 247, 250, 235))
    # header tabs, as the app draws them: Hub selected, Settings last
    tab_font = font(13)
    x = 300
    for label, on in [('MERKEZ', True), ('AYARLAR', False)]:
        w = int(d.textlength(label, font=tab_font)) + 36
        if on:
            d.rectangle([x, 59, x + w, 61], fill=(201, 167, 255, 210))
        d.text((x + w / 2, 42), label, font=tab_font, fill=(245, 247, 250, 235) if on else (154, 163, 178, 210), anchor='ma')
        x += w + 8
    d.text((1870, 40), 'Roiteam', font=font(13), fill=(154, 163, 178, 210), anchor='ra')
    d.text((35, 360), '‹', font=font(54), fill=(245, 247, 250, 150))
    screen.convert('RGB').save(DST, quality=94)
    print('wrote', DST)


if __name__ == '__main__':
    main()
