"""Cinematic scene rendering (OpenCV -> FFmpeg pipe) and final composition.

Cinematic motion = Ken Burns camera moves computed per frame with a
sub-pixel affine warp from the full-resolution source image (no jitter, no
stretching). This is classic camera animation, NOT generative AI.
"""
from __future__ import annotations

import logging
import math
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from . import audio_processor
from .config import FPS, HEIGHT, WIDTH, get_settings
from .errors import EngineError
from .ffmpeg_utils import ProbeInfo, atomic_replace, probe, run_ffmpeg
from .image_processor import load_image, make_background, viewport_size, viewport_top

log = logging.getLogger("engine.render")

Report = Callable[[float, "str | None"], None]

# Transition styles cycled between scenes (FFmpeg xfade names)
TRANSITIONS = ["smoothleft", "circleopen", "slideup", "fadewhite", "smoothright", "radial", "wipeleft", "fade"]


def _ease_in_out(t: float) -> float:
    return 0.5 - 0.5 * math.cos(math.pi * t)


def _motion_params(motion: str) -> tuple[float, float]:
    """(start_zoom, end_zoom) relative to 'cover' scale."""
    return {
        "zoom_in": (1.0, 1.18),
        "zoom_out": (1.18, 1.0),
        "pan_left": (1.14, 1.14),
        "pan_right": (1.14, 1.14),
        "pan_up": (1.14, 1.14),
        "pan_down": (1.14, 1.14),
    }.get(motion, (1.0, 1.15))


def render_cinematic_clip(image_path: Path, output: Path, duration: float, motion: str, seed: int,
                          report: Report) -> dict:
    img = np.asarray(load_image(image_path))  # RGB uint8
    ih, iw = img.shape[:2]
    vw, vh = viewport_size(iw, ih)
    top = viewport_top(vh)
    z0, z1 = _motion_params(motion)

    cover = max(vw / iw, vh / ih)
    # Pre-scale large sources so the per-frame warp is never a heavy downscale (avoids aliasing/shimmer).
    max_scale = cover * max(z0, z1)
    if max_scale < 0.85:
        f = min(1.0, max_scale * 1.1)
        img = cv2.resize(img, (max(1, round(iw * f)), max(1, round(ih * f))), interpolation=cv2.INTER_AREA)
        ih, iw = img.shape[:2]
        cover = max(vw / iw, vh / ih)

    bg = make_background(img, vh, top)
    frames = max(1, round(duration * FPS))
    rng = np.random.default_rng(seed)
    # gentle focal drift for zoom moves (fraction of available slack)
    drift = rng.uniform(-0.35, 0.35, size=2)

    tmp = output.with_suffix(".part.mp4")
    output.parent.mkdir(parents=True, exist_ok=True)

    def feed(proc) -> None:
        frame = bg.copy()
        for i in range(frames):
            t = i / (frames - 1) if frames > 1 else 1.0
            e = _ease_in_out(t)
            zoom = z0 + (z1 - z0) * e
            s = cover * zoom
            cw, ch = vw / s, vh / s  # visible source window
            slack_x, slack_y = max(0.0, iw - cw), max(0.0, ih - ch)
            cx, cy = iw / 2, ih / 2
            if motion == "pan_right":
                cx = cw / 2 + slack_x * (0.1 + 0.8 * e)
            elif motion == "pan_left":
                cx = cw / 2 + slack_x * (0.9 - 0.8 * e)
            elif motion == "pan_down":
                cy = ch / 2 + slack_y * (0.1 + 0.8 * e)
            elif motion == "pan_up":
                cy = ch / 2 + slack_y * (0.9 - 0.8 * e)
            else:
                cx += drift[0] * slack_x / 2 * e
                cy += drift[1] * slack_y / 2 * e
            # subtle handheld sway (in output pixels)
            sec = i / FPS
            sway_x = 1.6 * math.sin(2 * math.pi * 0.13 * sec + seed)
            sway_y = 1.2 * math.sin(2 * math.pi * 0.09 * sec + seed * 1.7)
            cx = min(max(cx - sway_x / s, cw / 2), iw - cw / 2)
            cy = min(max(cy - sway_y / s, ch / 2), ih - ch / 2)
            m = np.array([[s, 0, vw / 2 - s * cx], [0, s, vh / 2 - s * cy]], dtype=np.float64)
            fg = cv2.warpAffine(img, m, (vw, vh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            frame[top : top + vh, :] = fg
            proc.stdin.write(frame.tobytes())
            if i % 15 == 0:
                report(i / frames, f"Rendering cinematic motion ({motion.replace('_', ' ')})")

    run_ffmpeg(
        ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0",
         "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(tmp)],
        stdin_feeder=feed,
        timeout=900,
    )
    atomic_replace(tmp, output)
    info = probe(output)
    return {"durationSec": info.duration, "width": info.width, "height": info.height, "fps": info.fps}


def compose(
    scenes: list[tuple[Path, float, float]],
    transition: float,
    voice: Path,
    music: bool,
    category: str,
    seed: str,
    captions_list: Path | None,
    output: Path,
    duration: float,
    report: Report,
) -> dict:
    """Join scene clips with transitions, burn captions, mix audio, encode the final MP4."""
    from .subtitle_generator import STRIP_TOP

    if not scenes:
        raise EngineError("NO_SCENES", "Nothing to compose")
    inputs: list[str] = []
    for clip, _s, _e in scenes:
        inputs += ["-i", str(clip)]
    voice_idx = len(scenes)
    inputs += ["-i", str(voice)]

    music_idx = None
    music_source = None
    if music:
        try:
            music_path, music_source = audio_processor.pick_music(category, seed, duration)
            music_idx = voice_idx + 1
            inputs += ["-stream_loop", "-1", "-i", str(music_path)]
        except Exception as exc:  # music is optional: never fail the render because of it
            log.warning("Background music unavailable: %s", exc)
            music_idx, music_source = None, None

    captions_idx = None
    if captions_list:
        captions_idx = (music_idx or voice_idx) + 1
        inputs += ["-f", "concat", "-safe", "0", "-i", str(captions_list)]

    rot = int.from_bytes(seed.encode()[:4].ljust(4, b"\0"), "little") % len(TRANSITIONS)
    parts: list[str] = []
    for i in range(len(scenes)):
        parts.append(f"[{i}:v]fps={FPS},scale={WIDTH}:{HEIGHT}:flags=bicubic,setsar=1,format=yuv420p,settb=AVTB[c{i}]")
    last = "c0"
    for k in range(1, len(scenes)):
        offset = scenes[k][1]  # start of scene k on the output timeline
        name = TRANSITIONS[(rot + k - 1) % len(TRANSITIONS)]
        out = f"x{k}"
        if transition > 0:
            parts.append(f"[{last}][c{k}]xfade=transition={name}:duration={transition:.3f}:offset={offset:.4f}[{out}]")
        else:
            parts.append(f"[{last}][c{k}]concat=n=2:v=1:a=0[{out}]")
        last = out
    parts.append(f"[{last}]eq=contrast=1.04:saturation=1.08,vignette=angle=PI/6,trim=0:{duration:.3f},setpts=PTS-STARTPTS[graded]")
    video_out = "graded"
    if captions_idx is not None:
        parts.append(f"[{captions_idx}:v]format=rgba[caps]")
        parts.append(f"[graded][caps]overlay=x=0:y={STRIP_TOP}:eof_action=pass:format=auto[subbed]")
        video_out = "subbed"
    parts.append(f"[{video_out}]format=yuv420p[vout]")
    parts.append(audio_processor.audio_filter(voice_idx, music_idx, duration))

    tmp = output.with_name(output.stem + ".part.mp4")
    output.parent.mkdir(parents=True, exist_ok=True)
    args = [
        *inputs,
        "-filter_complex", ";".join(parts),
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", get_settings().final_preset, "-crf", "20",
        "-profile:v", "high", "-level:v", "4.2", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", str(FPS * 2),
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        "-t", f"{duration:.3f}",
        "-movflags", "+faststart",
        "-metadata", "comment=Created with AI Gaming Shorts Generator",
        str(tmp),
    ]
    report(0.01, "Encoding final H.264/AAC video")
    run_ffmpeg(args, total_duration=duration, progress=lambda f: report(f * 0.97, f"Encoding final video {f * 100:.0f}%"),
               timeout=3600)

    info: ProbeInfo = probe(tmp)
    problems = []
    if (info.width, info.height) != (WIDTH, HEIGHT):
        problems.append(f"resolution {info.width}x{info.height}")
    if not info.has_audio:
        problems.append("missing audio")
    if info.duration is None or abs(info.duration - duration) > 0.5:
        problems.append(f"duration {info.duration}")
    if problems:
        tmp.unlink(missing_ok=True)
        raise EngineError("OUTPUT_INVALID", f"Rendered video failed validation: {', '.join(problems)}")
    atomic_replace(tmp, output)
    return {
        "sizeBytes": info.size_bytes,
        "durationSec": round(info.duration or duration, 3),
        "width": info.width,
        "height": info.height,
        "fps": round(info.fps or FPS, 3),
        "videoCodec": info.video_codec or "h264",
        "audioCodec": info.audio_codec or "aac",
        "hasMusic": music_idx is not None,
        "musicSource": music_source,
    }
