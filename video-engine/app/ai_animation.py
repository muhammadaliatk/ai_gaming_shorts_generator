"""Post-processing for clips produced by online AI image-to-video providers.

The AI generation itself happens through the backend's provider adapters
(backend/src/ai-providers). Hosted models return short clips (typically
2-6 s, 480p-720p, any aspect ratio). This module fits such a clip to a
scene: 1080x1920 @ 30 fps, blurred fill background, and - if the clip is
shorter than the scene - a forward/backward "ping-pong" loop so motion stays
continuous without hard jumps. Nothing here generates AI content.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Callable

from .config import FPS, HEIGHT, WIDTH
from .errors import EngineError
from .ffmpeg_utils import atomic_replace, probe, run_ffmpeg
from .image_processor import VIEWPORT_CENTER_Y, VIEWPORT_MAX_H

Report = Callable[[float, "str | None"], None]
WORK_WIDTH = 720  # loop at reduced size to bound memory, upscale once at the end


def fit_clip(src: Path, output: Path, duration: float, report: Report) -> dict:
    info = probe(src)
    if not info.has_video or not info.duration or info.duration <= 0.1:
        raise EngineError("AI_CLIP_INVALID", "AI provider returned an empty or unreadable video")
    report(0.05, f"AI clip is {info.duration:.1f}s {info.width}x{info.height}")

    chain = f"[0:v]fps={FPS},scale='min(iw,{WORK_WIDTH})':-2:flags=bicubic,setsar=1"
    if info.duration < duration:
        frames = math.ceil(info.duration * FPS) + 2
        # forward + reversed = seamless ping-pong, then loop it
        chain += f",split[f][r];[r]reverse[rv];[f][rv]concat=n=2:v=1:a=0,loop=loop=-1:size={frames * 2}:start=0"
    center_y = int(HEIGHT * VIEWPORT_CENTER_Y)
    graph = (
        f"{chain},trim=0:{duration:.3f},setpts=PTS-STARTPTS,split[fgsrc][bgsrc];"
        f"[bgsrc]scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase,crop={WIDTH}:{HEIGHT},"
        "boxblur=24:2,eq=brightness=-0.22:saturation=0.9[bg];"
        f"[fgsrc]scale={WIDTH}:{VIEWPORT_MAX_H}:force_original_aspect_ratio=decrease:flags=lanczos[fg];"
        f"[bg][fg]overlay=x=(W-w)/2:y='max(40,{center_y}-h/2)',format=yuv420p[v]"
    )
    tmp = output.with_suffix(".part.mp4")
    output.parent.mkdir(parents=True, exist_ok=True)
    run_ffmpeg(
        ["-i", str(src), "-filter_complex", graph, "-map", "[v]", "-an", "-t", f"{duration:.3f}",
         "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", str(tmp)],
        total_duration=duration,
        progress=lambda f: report(0.05 + 0.9 * f, "Fitting AI clip to 9:16"),
        timeout=900,
    )
    atomic_replace(tmp, output)
    out = probe(output)
    return {"durationSec": out.duration, "width": out.width, "height": out.height, "fps": out.fps}
