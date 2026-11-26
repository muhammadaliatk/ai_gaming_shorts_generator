"""Image loading, validation and layout helpers (Pillow + OpenCV).

Layout of every frame (1080x1920):
  - a blurred, darkened "cover" version of the image fills the background
  - the image itself sits in a full-width viewport whose height follows the
    image's aspect ratio (clamped), so it is never stretched; any cropping is
    only what the camera motion needs.
"""
from __future__ import annotations

import warnings
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

from .config import HEIGHT, WIDTH
from .errors import EngineError

# Decompression-bomb guard (backend also limits to 40 MP)
Image.MAX_IMAGE_PIXELS = 50_000_000
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP", "MPO"}

# Max long side of the normalized working copy. Enough for a 1.25x zoom on a 1080 px wide viewport.
WORK_MAX_SIDE = 2880

VIEWPORT_MIN_H = 900  # 16:9 screenshots show ~75% of their width, leaving room to pan
VIEWPORT_MAX_H = 1500
VIEWPORT_CENTER_Y = 0.42  # fraction of frame height; leaves the lower area for subtitles


def load_image(path: Path) -> Image.Image:
    """Fully decode and validate an image; returns an RGB image with EXIF orientation applied."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(path) as im:
                fmt = im.format
                if fmt not in ALLOWED_FORMATS:
                    raise EngineError("UNSUPPORTED_IMAGE", f"{path.name}: unsupported image format {fmt}")
                im.load()  # forces a full decode -> catches truncated/corrupt files
                im = ImageOps.exif_transpose(im)
                if im.mode in ("RGBA", "LA", "P"):
                    im = im.convert("RGBA")
                    bg = Image.new("RGB", im.size, (0, 0, 0))
                    bg.paste(im, mask=im.split()[-1])
                    im = bg
                elif im.mode != "RGB":
                    im = im.convert("RGB")
                return im.copy()
    except EngineError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise EngineError("IMAGE_TOO_LARGE", f"{path.name}: image has too many pixels") from exc
    except FileNotFoundError as exc:
        raise EngineError("FILE_MISSING", f"Image not found: {path.name}") from exc
    except Exception as exc:
        raise EngineError("CORRUPT_IMAGE", f"{path.name}: image could not be decoded ({exc})") from exc


def normalize_image(src: Path, dst: Path) -> tuple[int, int]:
    """Decode, orient, cap resolution and save a high-quality working copy. Returns (w, h)."""
    im = load_image(src)
    if max(im.size) > WORK_MAX_SIDE:
        scale = WORK_MAX_SIDE / max(im.size)
        im = im.resize((round(im.width * scale), round(im.height * scale)), Image.Resampling.LANCZOS)
    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, format="JPEG", quality=95, subsampling=0, optimize=True)
    return im.width, im.height


def viewport_size(img_w: int, img_h: int) -> tuple[int, int]:
    """Full-width viewport whose height follows the image aspect ratio (clamped, even)."""
    natural = WIDTH * img_h / img_w
    h = int(round(min(VIEWPORT_MAX_H, max(VIEWPORT_MIN_H, natural)) / 2) * 2)
    return WIDTH, h


def viewport_top(vh: int) -> int:
    return int(max(40, min(HEIGHT - vh - 40, round(HEIGHT * VIEWPORT_CENTER_Y - vh / 2))))


def cover_resize(img: np.ndarray, w: int, h: int) -> np.ndarray:
    """Scale to cover (w, h) preserving aspect ratio, then center-crop."""
    ih, iw = img.shape[:2]
    s = max(w / iw, h / ih)
    nw, nh = max(w, round(iw * s)), max(h, round(ih * s))
    interp = cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR
    r = cv2.resize(img, (nw, nh), interpolation=interp)
    x, y = (nw - w) // 2, (nh - h) // 2
    return r[y : y + h, x : x + w]


def make_background(img: np.ndarray, vh: int, top: int) -> np.ndarray:
    """Blurred, darkened full-frame background with a soft shadow + accent lines around the viewport."""
    # Blur at quarter resolution for speed, then upscale (it's blurry anyway).
    small = cover_resize(img, WIDTH // 4, HEIGHT // 4)
    small = cv2.GaussianBlur(small, (0, 0), sigmaX=9)
    bg = cv2.resize(small, (WIDTH, HEIGHT), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    bg *= 0.45  # darken

    # vertical gradient: darker at top/bottom for depth
    ys = np.linspace(-1, 1, HEIGHT, dtype=np.float32)[:, None, None]
    bg *= 1.0 - 0.35 * np.abs(ys) ** 1.5

    # soft drop shadow around the viewport
    mask = np.zeros((HEIGHT, WIDTH), np.float32)
    cv2.rectangle(mask, (-50, top - 6), (WIDTH + 50, top + vh + 26), 1.0, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=28)
    bg *= (1.0 - 0.55 * mask)[:, :, None]
    out = np.clip(bg, 0, 255).astype(np.uint8)

    # thin neon accent lines framing the viewport
    accent = (168, 85, 247)  # RGB
    accent2 = (34, 211, 238)
    if top - 4 >= 0:
        out[top - 4 : top - 1, :] = (np.linspace(0, 1, WIDTH)[:, None] * np.array(accent2) + (1 - np.linspace(0, 1, WIDTH))[:, None] * np.array(accent)).astype(np.uint8)
    if top + vh + 4 <= HEIGHT:
        out[top + vh + 1 : top + vh + 4, :] = (np.linspace(1, 0, WIDTH)[:, None] * np.array(accent2) + np.linspace(0, 1, WIDTH)[:, None] * np.array(accent)).astype(np.uint8)
    return out
