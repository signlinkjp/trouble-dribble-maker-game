#!/usr/bin/env python3
"""Build readable frame strips (3 frames per row) for visual arm checks.

arm-preview.cjs frames the player at the canvas centre, so a constant crop keeps
scale and position identical between frames.
"""
import os, sys
from PIL import Image, ImageDraw, ImageFont

BOX_W, BOX_H, TOP, PERROW = 340, 400, 15, 3

def crop(path):
    im = Image.open(path).convert('RGB')
    W, H = im.size
    left = int(W / 2 - BOX_W / 2)
    return im.crop((left, TOP, left + BOX_W, TOP + BOX_H))

def build(src, outdir, move, variants, views, n):
    font = None
    try:
        font = ImageFont.truetype('/workspace/.fonts/DejaVuSans-Bold.ttf', 18)
    except Exception:
        font = ImageFont.load_default()
    for var in variants:
        rows = []
        for view in views:
            frames = [crop(os.path.join(src, f'{move}_{var}_{view}_{i}.png'))
                      for i in range(n) if os.path.exists(os.path.join(src, f'{move}_{var}_{view}_{i}.png'))]
            for k in range(0, len(frames), PERROW):
                chunk = frames[k:k + PERROW]
                strip = Image.new('RGB', (BOX_W * PERROW, BOX_H), (25, 45, 30))
                for i, c in enumerate(chunk):
                    strip.paste(c, (i * BOX_W, 0))
                d = ImageDraw.Draw(strip)
                d.rectangle([0, 0, 380, 24], fill=(0, 0, 0))
                d.text((5, 3), f'{move} / {var} / {view} {k}-{k + len(chunk) - 1}', fill=(255, 240, 150), font=font)
                rows.append(strip)
        if not rows:
            continue
        out = Image.new('RGB', (rows[0].width, BOX_H * len(rows)), (25, 45, 30))
        for i, r in enumerate(rows):
            out.paste(r, (0, i * BOX_H))
        p = os.path.join(outdir, f'STRIP_{move}_{var}.jpg')
        out.save(p, quality=90)
        print(p, out.size)

if __name__ == '__main__':
    src, outdir = sys.argv[1], sys.argv[2]
    moves = sys.argv[3].split(',')
    variants = (sys.argv[4] if len(sys.argv) > 4 else 'on').split(',')
    views = (sys.argv[5] if len(sys.argv) > 5 else 'rear,side').split(',')
    n = int(sys.argv[6]) if len(sys.argv) > 6 else 6
    os.makedirs(outdir, exist_ok=True)
    for m in moves:
        build(src, outdir, m, variants, views, n)
