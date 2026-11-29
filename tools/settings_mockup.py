#!/usr/bin/env python3
"""Compose a preview of BMW HUBS' Settings > Language / Dil page.

    python3 tools/settings_mockup.py

Writes docs/screenshots/aref_carlyrics/settings-language.png at 1920 x 720. This is a design mockup:
the real Settings screen is BMW's HMI settings list, not drawn by the app. Needs Pillow on the
development machine; nothing here goes into the app package.
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'screenshots', 'aref_carlyrics', 'settings-language.png')

BG = (8, 11, 16, 255)
PANEL = (18, 24, 34, 255)
PANEL2 = (14, 19, 27, 255)
LINE = (255, 255, 255, 20)
TEXT = (245, 247, 250, 255)
DIM = (154, 163, 178, 220)
PURPLE = (201, 167, 255, 255)
BLUE = (94, 200, 255, 255)
GREEN = (118, 212, 155, 255)


def font(size, bold=False):
    names = ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else
             '/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']
    for name in names:
        if os.path.exists(name):
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                pass
    return ImageFont.load_default()


def main():
    im = Image.new('RGBA', (1920, 720), BG)
    d = ImageDraw.Draw(im, 'RGBA')
    # a quiet gradient and a soft accent glow behind the page
    for y in range(720):
        t = y / 719.0
        d.line([0, y, 1919, y], fill=(int(7 + 5 * t), int(10 + 7 * t), int(15 + 9 * t), 255))

    # the screen's top strip, as in the hub mockup
    d.rectangle([0, 0, 1919, 79], fill=(4, 6, 10, 255))
    d.line([0, 79, 1920, 79], fill=(255, 255, 255, 20), width=1)
    d.text((116, 40), 'BMW HUBS', font=font(21), fill=TEXT)
    d.text((1870, 40), 'Roiteam', font=font(13), fill=DIM, anchor='ra')
    d.text((35, 360), '‹', font=font(54), fill=(245, 247, 250, 150))

    # left navigation
    d.rounded_rectangle([84, 100, 456, 690], radius=26, fill=PANEL, outline=LINE, width=1)
    d.text((116, 132), 'SETTINGS', font=font(11), fill=PURPLE)
    d.line([116, 154, 424, 154], fill=LINE, width=1)
    d.text((116, 180), 'Ayarlar', font=font(34), fill=TEXT)
    d.text((116, 218), 'BMW HUBS  ·  0.24.1', font=font(12), fill=DIM)
    nav = [
        ('Language / Dil', 'Turkce', True),
        ('Media', 'Medium, English', False),
        ('Weather & clock', 'Ankara, UTC+3', False),
        ('Screen', 'White, full screen', False),
        ('GitHub images', 'owner/repo/folder', False),
        ('More', 'Probe', False),
    ]
    y = 280
    for title, sub, active in nav:
        if active:
            d.rounded_rectangle([104, y - 13, 436, y + 55], radius=14, fill=(36, 30, 50, 255), outline=(201, 167, 255, 90), width=1)
            d.rounded_rectangle([104, y - 13, 108, y + 55], radius=2, fill=PURPLE)
        d.text((130, y + 3), title, font=font(18), fill=TEXT if active else (220, 224, 232, 235))
        d.text((130, y + 28), sub, font=font(12), fill=PURPLE if active else DIM)
        y += 68

    # content
    d.rounded_rectangle([478, 100, 1836, 690], radius=26, fill=PANEL2, outline=LINE, width=1)
    d.rounded_rectangle([508, 132, 542, 135], radius=1.5, fill=PURPLE)
    d.text((508, 158), 'LANGUAGE / DIL', font=font(11), fill=PURPLE)
    d.text((508, 190), 'Uygulama dili', font=font(38), fill=TEXT)
    d.text((508, 240), 'BMW HUBS arayüzü, haber kaynakları, hava durumu ve takvim seçilen dilde gösterilir.', font=font(15), fill=DIM)

    # option cards
    def option(x, y, w, title, sub, selected):
        d.rounded_rectangle([x, y, x + w, y + 116], radius=18,
                            fill=(31, 27, 43, 255) if selected else (19, 25, 35, 255),
                            outline=(201, 167, 255, 150) if selected else (255, 255, 255, 24), width=1)
        if selected:
            d.rounded_rectangle([x, y + 18, x + 4, y + 98], radius=2, fill=PURPLE)
        cx, cy = x + 48, y + 58
        d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], outline=PURPLE if selected else (255, 255, 255, 55), width=2)
        if selected:
            d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=PURPLE)
        d.text((x + 82, y + 31), title, font=font(24), fill=TEXT)
        d.text((x + 82, y + 68), sub, font=font(14), fill=DIM)
        if selected:
            d.text((x + w - 40, y + 44), '✓', font=font(28), fill=PURPLE, anchor='ra')

    option(508, 300, 756, 'Türkçe', 'Arayüz, haberler, hava durumu ve takvim Türkçe', True)
    option(508, 438, 756, 'English', 'Interface and news in English', False)
    d.text((508, 590), 'Değişiklik anında uygulanır  ·  Applied immediately', font=font(13), fill=(154, 163, 178, 200))
    d.text((508, 618), 'Türkçe varsayılandır  ·  Turkce is the default', font=font(12), fill=(154, 163, 178, 150))

    # a small live preview card on the right
    d.rounded_rectangle([1300, 300, 1804, 616], radius=20, fill=(9, 13, 20, 255), outline=(255, 255, 255, 22), width=1)
    d.text((1330, 332), 'ÖNİZLEME  /  PREVIEW', font=font(11), fill=BLUE)
    d.line([1330, 354, 1774, 354], fill=LINE, width=1)
    d.text((1330, 386), 'Türkçe', font=font(28), fill=TEXT)
    d.text((1330, 426), 'HABERLER', font=font(10), fill=(255, 138, 101, 255))
    d.text((1330, 452), 'Türkiye\'de elektrikli araç', font=font(21), fill=TEXT)
    d.text((1330, 481), 'şarj ağı hızla büyüyor', font=font(21), fill=TEXT)
    d.text((1330, 530), 'ÇOĞUNLUKLA AÇIK', font=font(10), fill=(210, 216, 226, 220))
    d.text((1330, 554), '18°', font=font(30), fill=TEXT)
    d.text((1424, 562), 'Cuma, 6 Kasım 2026', font=font(12), fill=DIM)
    d.text((1330, 588), '18:42  ·  ANKARA', font=font(11), fill=(154, 163, 178, 190))

    im.convert('RGB').save(OUT, quality=94)
    print('wrote', OUT)


if __name__ == '__main__':
    main()
