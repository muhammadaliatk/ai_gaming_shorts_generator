"""Engine settings, loaded from the repository-root .env (shared with the backend)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE_ROOT = Path(__file__).resolve().parents[1]

load_dotenv(REPO_ROOT / ".env", override=False)

# Output format required for YouTube Shorts
WIDTH = 1080
HEIGHT = 1920
FPS = 30


def _int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    return int(raw) if raw else default


@dataclass(frozen=True)
class Settings:
    storage_root: Path
    token: str
    host: str
    port: int
    ffmpeg_path: str | None
    whisper_model: str
    whisper_compute_type: str
    whisper_cpu_threads: int
    whisper_preload: bool
    final_preset: str
    max_parallel_tasks: int
    models_dir: Path
    subtitle_font: str | None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    storage = os.getenv("STORAGE_ROOT", "./storage").strip() or "./storage"
    storage_path = Path(storage)
    if not storage_path.is_absolute():
        storage_path = (REPO_ROOT / storage_path).resolve()
    preset = os.getenv("FINAL_RENDER_PRESET", "fast").strip() or "fast"
    if preset not in {"ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"}:
        preset = "fast"
    return Settings(
        storage_root=storage_path,
        token=os.getenv("VIDEO_ENGINE_TOKEN", "").strip(),
        host=os.getenv("VIDEO_ENGINE_HOST", "127.0.0.1").strip() or "127.0.0.1",
        port=_int("VIDEO_ENGINE_PORT", 8000),
        ffmpeg_path=os.getenv("FFMPEG_PATH", "").strip() or None,
        whisper_model=os.getenv("WHISPER_MODEL", "base.en").strip() or "base.en",
        whisper_compute_type=os.getenv("WHISPER_COMPUTE_TYPE", "int8").strip() or "int8",
        whisper_cpu_threads=_int("WHISPER_CPU_THREADS", 4),
        whisper_preload=os.getenv("WHISPER_PRELOAD", "true").strip().lower() in {"1", "true", "yes"},
        final_preset=preset,
        max_parallel_tasks=max(1, _int("ENGINE_MAX_PARALLEL_TASKS", 1)),
        models_dir=Path(os.getenv("WHISPER_MODELS_DIR", str(ENGINE_ROOT / "models"))),
        subtitle_font=os.getenv("SUBTITLE_FONT", "").strip() or None,
    )
