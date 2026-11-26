"""FFmpeg discovery, safe execution and media probing.

All FFmpeg invocations use argument lists (never a shell string), so no
user-controlled value can be interpreted by a shell.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
from collections import deque
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Callable

from .config import get_settings
from .errors import EngineError

log = logging.getLogger("engine.ffmpeg")

# Hide console windows spawned from a GUI/service context on Windows
_CREATION_FLAGS = 0x08000000 if sys.platform == "win32" else 0  # CREATE_NO_WINDOW


@lru_cache(maxsize=1)
def find_ffmpeg() -> str:
    configured = get_settings().ffmpeg_path
    if configured:
        if Path(configured).is_file():
            return configured
        raise EngineError("FFMPEG_NOT_FOUND", f"FFMPEG_PATH does not exist: {configured}")
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:  # bundled static binary fallback
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:  # pragma: no cover - depends on environment
        raise EngineError(
            "FFMPEG_NOT_FOUND",
            "FFmpeg was not found. Install it (winget install Gyan.FFmpeg) or set FFMPEG_PATH.",
        ) from exc


@lru_cache(maxsize=1)
def find_ffprobe() -> str | None:
    ffmpeg = Path(find_ffmpeg())
    sibling = ffmpeg.with_name(ffmpeg.name.replace("ffmpeg", "ffprobe"))
    if sibling.is_file():
        return str(sibling)
    return shutil.which("ffprobe")


@lru_cache(maxsize=1)
def ffmpeg_version() -> str | None:
    try:
        out = subprocess.run(
            [find_ffmpeg(), "-hide_banner", "-version"],
            capture_output=True, text=True, timeout=15, creationflags=_CREATION_FLAGS,
        ).stdout
        return out.splitlines()[0] if out else None
    except Exception:
        return None


ProgressFn = Callable[[float], None]


def run_ffmpeg(
    args: list[str],
    *,
    total_duration: float | None = None,
    progress: ProgressFn | None = None,
    timeout: float | None = None,
    stdin_feeder: Callable[[subprocess.Popen], None] | None = None,
) -> None:
    """Run ffmpeg with machine-readable progress on stdout.

    `stdin_feeder` (optional) writes raw input to the process (used for frame
    piping); it runs in the calling thread.
    """
    cmd = [find_ffmpeg(), "-hide_banner", "-y", "-loglevel", "error", "-progress", "pipe:1", "-nostats"]
    if stdin_feeder is None:
        cmd.append("-nostdin")
    cmd.extend(args)
    log.debug("ffmpeg %s", " ".join(cmd[1:]))
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE if stdin_feeder else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=_CREATION_FLAGS,
    )
    stderr_tail: deque[str] = deque(maxlen=25)

    def read_stderr() -> None:
        assert proc.stderr is not None
        for raw in iter(proc.stderr.readline, b""):
            stderr_tail.append(raw.decode("utf-8", "replace").rstrip())

    def read_stdout() -> None:
        assert proc.stdout is not None
        for raw in iter(proc.stdout.readline, b""):
            line = raw.decode("utf-8", "replace").strip()
            if progress and total_duration and line.startswith("out_time_us="):
                try:
                    us = int(line.split("=", 1)[1])
                    progress(max(0.0, min(1.0, us / 1e6 / total_duration)))
                except ValueError:
                    pass

    threads = [threading.Thread(target=read_stderr, daemon=True), threading.Thread(target=read_stdout, daemon=True)]
    for t in threads:
        t.start()
    try:
        if stdin_feeder:
            try:
                stdin_feeder(proc)
            finally:
                if proc.stdin and not proc.stdin.closed:
                    try:
                        proc.stdin.close()
                    except OSError:
                        pass
        code = proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        proc.kill()
        raise EngineError("FFMPEG_TIMEOUT", f"FFmpeg did not finish within {timeout}s", retryable=True) from exc
    except BrokenPipeError:
        proc.wait(timeout=30)
        code = proc.returncode or 1
    except BaseException:
        proc.kill()
        raise
    for t in threads:
        t.join(timeout=5)
    if code != 0:
        tail = "\n".join(stderr_tail) or "(no error output)"
        raise EngineError(
            "FFMPEG_FAILED",
            f"FFmpeg exited with code {code}: {tail[-1500:]}",
            retryable=False,
            details={"exitCode": code},
        )
    if progress:
        progress(1.0)


@dataclass
class ProbeInfo:
    duration: float | None
    has_video: bool
    has_audio: bool
    width: int | None
    height: int | None
    fps: float | None
    video_codec: str | None
    audio_codec: str | None
    size_bytes: int

    def to_api(self) -> dict:
        return {
            "durationSec": self.duration,
            "hasAudio": self.has_audio,
            "hasVideo": self.has_video,
            "width": self.width,
            "height": self.height,
        }


def _parse_rate(rate: str | None) -> float | None:
    if not rate or rate == "0/0":
        return None
    if "/" in rate:
        n, d = rate.split("/", 1)
        try:
            return float(n) / float(d) if float(d) else None
        except ValueError:
            return None
    try:
        return float(rate)
    except ValueError:
        return None


def probe(path: Path) -> ProbeInfo:
    if not path.is_file():
        raise EngineError("FILE_MISSING", f"File not found: {path.name}")
    size = path.stat().st_size
    ffprobe = find_ffprobe()
    if ffprobe:
        res = subprocess.run(
            [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True, text=True, timeout=60, creationflags=_CREATION_FLAGS,
        )
        if res.returncode != 0:
            raise EngineError("PROBE_FAILED", f"Unreadable media file: {res.stderr.strip()[-300:]}")
        data = json.loads(res.stdout or "{}")
        streams = data.get("streams", [])
        v = next((s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")), None)
        a = next((s for s in streams if s.get("codec_type") == "audio"), None)
        dur = data.get("format", {}).get("duration")
        return ProbeInfo(
            duration=float(dur) if dur not in (None, "N/A") else None,
            has_video=v is not None,
            has_audio=a is not None,
            width=int(v["width"]) if v and v.get("width") else None,
            height=int(v["height"]) if v and v.get("height") else None,
            fps=_parse_rate(v.get("avg_frame_rate") or v.get("r_frame_rate")) if v else None,
            video_codec=v.get("codec_name") if v else None,
            audio_codec=a.get("codec_name") if a else None,
            size_bytes=size,
        )
    # Fallback: parse `ffmpeg -i` output (no ffprobe available)
    res = subprocess.run([find_ffmpeg(), "-hide_banner", "-i", str(path)], capture_output=True, text=True,
                         timeout=60, creationflags=_CREATION_FLAGS)
    err = res.stderr
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err)
    duration = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None
    vm = re.search(r"Video: (\w+).*?, (\d{2,5})x(\d{2,5})", err)
    fm = re.search(r"(\d+(?:\.\d+)?) fps", err)
    am = re.search(r"Audio: (\w+)", err)
    if not vm and not am:
        raise EngineError("PROBE_FAILED", "Unreadable media file")
    return ProbeInfo(
        duration=duration,
        has_video=vm is not None,
        has_audio=am is not None,
        width=int(vm.group(2)) if vm else None,
        height=int(vm.group(3)) if vm else None,
        fps=float(fm.group(1)) if fm else None,
        video_codec=vm.group(1) if vm else None,
        audio_codec=am.group(1) if am else None,
        size_bytes=size,
    )


def atomic_replace(tmp: Path, final: Path) -> None:
    final.parent.mkdir(parents=True, exist_ok=True)
    os.replace(tmp, final)
