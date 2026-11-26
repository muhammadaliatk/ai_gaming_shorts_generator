"""Generate 5 original, procedurally drawn "gaming" scenes for tests and demos.

These contain no copyrighted game assets - every pixel is drawn here.
Usage:  video-engine\\.venv\\Scripts\\python scripts\\generate_sample_images.py [out_dir]
"""
from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "samples" / "images"


def gradient(w: int, h: int, top: tuple, bottom: tuple) -> Image.Image:
    t = np.linspace(0, 1, h)[:, None, None]
    arr = (np.array(top)[None, None, :] * (1 - t) + np.array(bottom)[None, None, :] * t)
    return Image.fromarray(np.repeat(arr, w, axis=1).astype(np.uint8), "RGB")


def font(size: int):
    for p in ("C:/Windows/Fonts/seguibl.ttf", "C:/Windows/Fonts/arialbd.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if Path(p).is_file():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def hud(img: Image.Image, label: str) -> None:
    d = ImageDraw.Draw(img, "RGBA")
    w, h = img.size
    d.rounded_rectangle((30, 30, 420, 74), 10, fill=(0, 0, 0, 140))
    d.rectangle((40, 44, 40 + 300, 60), fill=(60, 60, 60, 200))
    d.rectangle((40, 44, 40 + 230, 60), fill=(80, 220, 120, 255))
    d.text((350, 38), "HP", font=font(22), fill=(255, 255, 255))
    d.text((w - 330, 34), label, font=font(30), fill=(255, 255, 255, 230))
    cx, cy = w // 2, h // 2
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        d.line((cx + dx * 10, cy + dy * 10, cx + dx * 26, cy + dy * 26), fill=(255, 255, 255, 220), width=3)


def neon_city(w=1920, h=1080) -> Image.Image:
    rnd = random.Random(1)
    img = gradient(w, h, (12, 6, 40), (90, 20, 90))
    d = ImageDraw.Draw(img, "RGBA")
    x = 0
    while x < w:
        bw, bh = rnd.randint(80, 200), rnd.randint(250, 750)
        d.rectangle((x, h - bh - 160, x + bw, h - 160), fill=(18, 14, 34))
        for wy in range(h - bh - 140, h - 180, 28):
            for wx in range(x + 10, x + bw - 14, 22):
                if rnd.random() < 0.45:
                    d.rectangle((wx, wy, wx + 10, wy + 14), fill=rnd.choice([(255, 210, 90), (120, 220, 255), (255, 90, 200)]))
        x += bw + rnd.randint(4, 20)
    d.rectangle((0, h - 160, w, h), fill=(25, 22, 35))
    for i in range(14):  # light trails
        y = h - 130 + i * 8
        d.line((0, y, w, y - 30), fill=(255, 60 + i * 10, 80, 120), width=3)
    d.text((w // 2 - 260, 120), "NIGHT CITY RUN", font=font(80), fill=(255, 80, 220))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    hud(img, "WANTED ★★★")
    return img


def racing(w=1920, h=1080) -> Image.Image:
    img = gradient(w, h, (255, 140, 60), (60, 20, 80))
    d = ImageDraw.Draw(img, "RGBA")
    horizon = int(h * 0.45)
    d.ellipse((w // 2 - 160, horizon - 220, w // 2 + 160, horizon + 100), fill=(255, 220, 120, 230))
    d.rectangle((0, horizon, w, h), fill=(30, 30, 38))
    d.polygon([(w // 2 - 40, horizon), (w // 2 + 40, horizon), (w, h), (0, h)], fill=(55, 55, 65))
    for i in range(12):
        t0, t1 = (i / 12) ** 2, ((i + 0.5) / 12) ** 2
        y0, y1 = horizon + (h - horizon) * t0, horizon + (h - horizon) * t1
        d.polygon([(w // 2 - 4 - 30 * t0, y0), (w // 2 + 4 + 30 * t0, y0), (w // 2 + 4 + 30 * t1, y1), (w // 2 - 4 - 30 * t1, y1)],
                  fill=(250, 250, 250))
    # car
    cx, cy = w // 2, h - 230
    d.rounded_rectangle((cx - 230, cy - 60, cx + 230, cy + 90), 40, fill=(220, 30, 50))
    d.rounded_rectangle((cx - 150, cy - 130, cx + 150, cy - 40), 30, fill=(40, 40, 60))
    d.rectangle((cx - 210, cy + 10, cx - 140, cy + 40), fill=(255, 80, 80))
    d.rectangle((cx + 140, cy + 10, cx + 210, cy + 40), fill=(255, 80, 80))
    for i in range(40):
        y = random.Random(i).randint(horizon + 20, h)
        d.line((0, y, random.Random(i + 99).randint(100, 600), y), fill=(255, 255, 255, 60), width=2)
    d.text((60, h - 120), "LAP 3/3   287 KM/H", font=font(56), fill=(255, 255, 255))
    hud(img, "POS 1/12")
    return img


def voxel_world(w=1920, h=1080) -> Image.Image:
    rnd = random.Random(3)
    img = gradient(w, h, (110, 180, 255), (200, 235, 255))
    d = ImageDraw.Draw(img)
    s = 48
    for col in range(w // s + 1):
        height = int(8 + 4 * math.sin(col / 5) + 3 * math.sin(col / 2.3) + rnd.random() * 2)
        for row in range(height):
            y = h - (row + 1) * s
            colr = (100, 70, 40) if row < height - 1 else (80, 170, 60)
            if row < height - 4:
                colr = (120, 120, 125)
            jitter = rnd.randint(-10, 10)
            c = tuple(max(0, min(255, v + jitter)) for v in colr)
            d.rectangle((col * s, y, col * s + s - 2, y + s - 2), fill=c)
    for i in range(5):  # clouds
        x, y = rnd.randint(0, w - 300), rnd.randint(40, 300)
        d.rectangle((x, y, x + 260, y + 60), fill=(250, 250, 250))
    d.text((w // 2 - 250, 80), "BUILD • SURVIVE", font=font(70), fill=(40, 60, 90))
    hud(img, "DAY 12")
    return img


def battle_arena(w=1920, h=1080) -> Image.Image:
    rnd = random.Random(4)
    img = gradient(w, h, (150, 170, 190), (190, 160, 110))
    d = ImageDraw.Draw(img, "RGBA")
    d.polygon([(0, h * 0.6), (w * 0.3, h * 0.45), (w * 0.6, h * 0.55), (w, h * 0.42), (w, h), (0, h)], fill=(120, 100, 70))
    for i in range(6):
        x = rnd.randint(100, w - 200)
        y = rnd.randint(int(h * 0.5), int(h * 0.8))
        d.rectangle((x, y - 120, x + 90, y), fill=(90, 80, 70))
    for i in range(3):  # explosions
        cx, cy, r = rnd.randint(300, w - 300), rnd.randint(300, 650), rnd.randint(90, 170)
        for k in range(10, 0, -1):
            rr = r * k / 10
            d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=(255, 120 + k * 12, 30, 40))
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    d = ImageDraw.Draw(img, "RGBA")
    d.text((w - 520, h - 140), "SQUADS LEFT: 4", font=font(56), fill=(255, 255, 255))
    d.text((60, h - 140), "30 / 120", font=font(56), fill=(255, 230, 120))
    hud(img, "ZONE CLOSING")
    return img


def space_portrait(w=1080, h=1920) -> Image.Image:
    rnd = random.Random(5)
    img = gradient(w, h, (5, 5, 20), (30, 10, 60))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(500):
        x, y, r = rnd.randint(0, w), rnd.randint(0, h), rnd.choice([1, 1, 2, 3])
        d.ellipse((x, y, x + r, y + r), fill=(255, 255, 255, rnd.randint(120, 255)))
    d.ellipse((w - 520, 200, w + 200, 920), fill=(70, 110, 220))
    d.ellipse((w - 470, 240, w + 120, 860), fill=(90, 140, 240))
    cx, cy = w // 2, int(h * 0.68)
    d.polygon([(cx, cy - 160), (cx - 110, cy + 120), (cx + 110, cy + 120)], fill=(220, 230, 240))
    d.polygon([(cx - 40, cy + 120), (cx + 40, cy + 120), (cx, cy + 220)], fill=(255, 140, 40))
    for i in range(5):
        x = cx - 200 + i * 100
        d.line((x, cy - 200, x, cy - 900), fill=(80, 255, 200, 200), width=8)
    d.text((80, 120), "WAVE 7", font=font(90), fill=(255, 255, 255))
    hud(img, "SHIELD 80%")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    scenes = [neon_city(), racing(), voxel_world(), battle_arena(), space_portrait()]
    for i, img in enumerate(scenes, 1):
        p = OUT / f"scene-{i}.jpg"
        img.save(p, quality=90)
        print(f"wrote {p} {img.size[0]}x{img.size[1]}")


if __name__ == "__main__":
    main()
