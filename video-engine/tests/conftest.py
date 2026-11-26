"""Test setup: isolated temporary STORAGE_ROOT and helpers for synthetic media."""
from __future__ import annotations

import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import pytest

ENGINE_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_ROOT.parent
sys.path.insert(0, str(ENGINE_ROOT))

_tmp_storage = Path(tempfile.mkdtemp(prefix="engine-test-storage-"))
os.environ["STORAGE_ROOT"] = str(_tmp_storage)
os.environ["VIDEO_ENGINE_TOKEN"] = "test-token"
os.environ["WHISPER_PRELOAD"] = "false"
os.environ.setdefault("WHISPER_MODEL", "tiny.en")
os.environ["FINAL_RENDER_PRESET"] = "ultrafast"

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()

SAMPLES = REPO_ROOT / "samples"


@pytest.fixture(scope="session")
def storage() -> Path:
    yield _tmp_storage
    shutil.rmtree(_tmp_storage, ignore_errors=True)


@pytest.fixture
def work(storage: Path, request) -> Path:
    d = storage / "temp" / "11111111-1111-4111-8111-111111111111" / request.node.name.replace("[", "_").replace("]", "")
    d.mkdir(parents=True, exist_ok=True)
    return d


def rel(p: Path) -> str:
    return p.resolve().relative_to(_tmp_storage.resolve()).as_posix()


def make_image(path: Path, w: int, h: int, seed: int = 0) -> Path:
    import numpy as np
    from PIL import Image

    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    arr = np.stack([(xx * 255 // max(1, w - 1)), (yy * 255 // max(1, h - 1)), np.full_like(xx, 80 + seed * 30 % 150)], -1)
    arr = (arr + rng.integers(0, 20, arr.shape)).clip(0, 255).astype("uint8")
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr).save(path, quality=92)
    return path


def make_tone_wav(path: Path, seconds: float, rate: int = 16000, freq: float = 220.0, amp: float = 0.3) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = b"".join(
            struct.pack("<h", int(amp * 32767 * math.sin(2 * math.pi * freq * i / rate))) for i in range(int(seconds * rate))
        )
        w.writeframes(frames)
    return path


def make_test_clip(path: Path, seconds: float, w: int = 640, h: int = 360) -> Path:
    from app.ffmpeg_utils import find_ffmpeg

    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [find_ffmpeg(), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
         f"testsrc2=size={w}x{h}:rate=24:duration={seconds}", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path)],
        check=True,
    )
    return path


def noop_report(_p: float, _m: str | None = None) -> None:
    pass
