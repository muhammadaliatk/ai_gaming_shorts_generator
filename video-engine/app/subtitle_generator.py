"""Subtitle cues from Whisper word timings, rendered as transparent PNG captions.

Captions are burned into the video with a single FFmpeg overlay of an image
sequence (concat demuxer), which works with any FFmpeg build (no libass /
fontconfig dependency on Windows). Style: bold white text, thick dark outline
and a translucent dark box, placed in the lower safe area and shifted left so
YouTube Shorts' right-side buttons and bottom title never cover it.
"""
from __future__ import annotations

import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .config import FPS, WIDTH, get_settings
from .schemas import Segment

# Caption strip geometry (in the 1080x1920 frame)
STRIP_HEIGHT = 360
SUBTITLE_CENTER_Y = 1340  # ~70% height: above Shorts' bottom title/channel area (~y>1480)
STRIP_TOP = SUBTITLE_CENTER_Y - STRIP_HEIGHT // 2
TEXT_CENTER_X = 480  # left of centre: right edge (x>950) holds like/comment buttons
MAX_TEXT_WIDTH = 820
BASE_FONT_SIZE = 74
MIN_FONT_SIZE = 50

MAX_WORDS = 4
MAX_CHARS = 26
MAX_GAP = 0.6
MIN_CUE = 0.5
HOLD_AFTER = 0.35


@dataclass
class Cue:
    start: float
    end: float
    text: str


def _flatten_words(segments: list[Segment]) -> list[tuple[float, float, str]]:
    words: list[tuple[float, float, str]] = []
    for seg in segments:
        if seg.words:
            words.extend((w.start, max(w.end, w.start + 0.05), w.word.strip()) for w in seg.words if w.word.strip())
        else:
            # No word timings: spread the segment's words evenly over its duration.
            tokens = seg.text.split()
            if not tokens:
                continue
            step = max(0.05, (seg.end - seg.start) / len(tokens))
            words.extend((seg.start + i * step, seg.start + (i + 1) * step, t) for i, t in enumerate(tokens))
    words.sort(key=lambda w: w[0])
    return words


def build_cues(segments: list[Segment], total_duration: float) -> list[Cue]:
    words = _flatten_words(segments)
    groups: list[list[tuple[float, float, str]]] = []
    current: list[tuple[float, float, str]] = []
    for w in words:
        if current:
            text_len = len(" ".join(x[2] for x in current)) + 1 + len(w[2])
            gap = w[0] - current[-1][1]
            sentence_end = bool(re.search(r"[.!?]$", current[-1][2]))
            comma_break = current[-1][2].endswith(",") and len(current) >= 2
            if len(current) >= MAX_WORDS or text_len > MAX_CHARS or gap > MAX_GAP or sentence_end or comma_break:
                groups.append(current)
                current = []
        current.append(w)
    if current:
        groups.append(current)

    cues: list[Cue] = []
    for i, g in enumerate(groups):
        start = g[0][0]
        end = g[-1][1] + HOLD_AFTER
        next_start = groups[i + 1][0][0] if i + 1 < len(groups) else total_duration
        end = min(end, next_start, total_duration)
        if end - start < MIN_CUE:
            end = min(start + MIN_CUE, next_start, total_duration)
        text = " ".join(x[2] for x in g)
        if end - start > 1.0 / FPS and start < total_duration:
            cues.append(Cue(round(start, 3), round(end, 3), text))
    return cues


def _srt_time(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def write_srt(cues: list[Cue], path: Path) -> None:
    lines = []
    for i, c in enumerate(cues, 1):
        lines += [str(i), f"{_srt_time(c.start)} --> {_srt_time(c.end)}", c.text, ""]
    path.write_text("\n".join(lines), encoding="utf-8")


def _font_candidates() -> list[str]:
    configured = get_settings().subtitle_font
    out = [configured] if configured else []
    if sys.platform == "win32":
        fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        out += [str(fonts / n) for n in ("seguibl.ttf", "segoeuib.ttf", "arialbd.ttf", "ariblk.ttf", "impact.ttf")]
    out += [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
        "/Library/Fonts/Arial Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ]
    return out


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in _font_candidates():
        if path and Path(path).is_file():
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    line = ""
    for w in words:
        trial = f"{line} {w}".strip()
        if draw.textlength(trial, font=font) <= max_width or not line:
            line = trial
        else:
            lines.append(line)
            line = w
    if line:
        lines.append(line)
    return lines


def render_caption(text: str, path: Path) -> None:
    img = Image.new("RGBA", (WIDTH, STRIP_HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    text = text.upper()
    size = BASE_FONT_SIZE
    while True:
        font = load_font(size)
        lines = _wrap(draw, text, font, MAX_TEXT_WIDTH)
        if len(lines) <= 2 or size <= MIN_FONT_SIZE:
            break
        size -= 6
    stroke = max(4, size // 12)
    line_h = int(size * 1.18)
    block_h = line_h * len(lines)
    widths = [draw.textlength(l, font=font) for l in lines]
    block_w = max(widths) if widths else 0
    pad_x, pad_y = 30, 18
    top = (STRIP_HEIGHT - block_h) // 2
    cx = TEXT_CENTER_X
    box = (cx - block_w / 2 - pad_x, top - pad_y, cx + block_w / 2 + pad_x, top + block_h + pad_y)
    draw.rounded_rectangle(box, radius=22, fill=(8, 8, 14, 165))
    for i, (line, w) in enumerate(zip(lines, widths)):
        y = top + i * line_h
        draw.text((cx - w / 2, y), line, font=font, fill=(255, 255, 255, 255),
                  stroke_width=stroke, stroke_fill=(0, 0, 0, 255))
    img.save(path, format="PNG", optimize=False)


def build_overlay_track(cues: list[Cue], total: float, out_dir: Path) -> Path:
    """Write caption PNGs + an FFmpeg concat list that shows each for its cue time."""
    out_dir.mkdir(parents=True, exist_ok=True)
    blank = out_dir / "blank.png"
    Image.new("RGBA", (WIDTH, STRIP_HEIGHT), (0, 0, 0, 0)).save(blank)

    def align(t: float) -> float:
        return round(t * FPS) / FPS

    entries: list[tuple[str, float]] = []
    cursor = 0.0
    for i, cue in enumerate(cues):
        start, end = align(cue.start), align(cue.end)
        if end <= cursor:
            continue
        start = max(start, cursor)
        if start - cursor >= 1.0 / FPS:
            entries.append((blank.name, start - cursor))
        name = f"cue-{i:03d}.png"
        render_caption(cue.text, out_dir / name)
        entries.append((name, end - start))
        cursor = end
    if total - cursor >= 1.0 / FPS:
        entries.append((blank.name, total - cursor))

    list_path = out_dir / "captions.txt"
    lines = ["ffconcat version 1.0"]
    for name, dur in entries:
        lines.append(f"file '{name}'")
        lines.append(f"duration {dur:.4f}")
    # concat demuxer quirk: repeat the last file so its duration is honoured
    if entries:
        lines.append(f"file '{entries[-1][0]}'")
    list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return list_path
