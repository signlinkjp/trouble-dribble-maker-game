#!/usr/bin/env python3
"""Compose the 3-row comparison sheets used in downloads/dribble-mocap-preview.

rows: base (older build) / off (technique layer only) / on (technique + captured)
columns: N phases of the move
"""
import os, sys
from PIL import Image, ImageDraw, ImageFont

CROP = (438, 8, 758, 418)     # x0, y0, x1, y1 in the 1196x778 render
CELL = (425, 543)
LABELS = {'base': 'BASELINE (No.001-J)', 'off': 'TECHNIQUE LAYER (mocap off)', 'on': 'TECHNIQUE + CAPTURED MOTION'}

def cell(path):
    im = Image.open(path).convert('RGB').crop(CROP)
    return im.resize(CELL, Image.LANCZOS)

def build(src, outdir, move, n=6, rows=('base', 'off', 'on')):
    try:
        font = ImageFont.truetype('/workspace/.fonts/DejaVuSans-Bold.ttf', 22)
    except Exception:
        font = ImageFont.load_default()
    out = Image.new('RGB', (CELL[0] * n, CELL[1] * len(rows)), (20, 40, 30))
    y = 0
    for r in rows:
        files = [os.path.join(src, f'{move}_{r}_{i}.png') for i in range(n)]
        if not all(os.path.exists(f) for f in files):
            continue
        for i, f in enumerate(files):
            out.paste(cell(f), (i * CELL[0], y))
        d = ImageDraw.Draw(out)
        d.rectangle([0, y, 420, y + 30], fill=(0, 0, 0))
        d.text((6, y + 4), LABELS.get(r, r), fill=(255, 240, 150), font=font)
        y += CELL[1]
    if y == 0:
        return None
    sheet = out.crop((0, 0, CELL[0] * n, y))
    p = os.path.join(outdir, f'cmp_{move}.jpg')
    sheet.save(p, quality=90)
    return sheet.size

if __name__ == '__main__':
    src, outdir = sys.argv[1], sys.argv[2]
    moves = sys.argv[3].split(',')
    n = int(sys.argv[4]) if len(sys.argv) > 4 else 6
    os.makedirs(outdir, exist_ok=True)
    for m in moves:
        print(m, build(src, outdir, m, n))
