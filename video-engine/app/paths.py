"""Safe resolution of storage-relative paths.

The backend only ever sends paths relative to STORAGE_ROOT. Every path is
resolved and checked to stay inside the storage root, so a malicious or
buggy request can never read or write elsewhere on disk.
"""
from __future__ import annotations

from pathlib import Path, PurePosixPath

from .config import get_settings
from .errors import EngineError


def storage_root() -> Path:
    return get_settings().storage_root


def resolve(relative: str, *, must_exist: bool = False) -> Path:
    if not relative or "\x00" in relative:
        raise EngineError("UNSAFE_PATH", "Empty or invalid path")
    rel = PurePosixPath(relative.replace("\\", "/"))
    if rel.is_absolute() or ":" in relative or any(part == ".." for part in rel.parts):
        raise EngineError("UNSAFE_PATH", f"Path must be relative to the storage root: {relative!r}")
    root = storage_root().resolve()
    full = (root / Path(*rel.parts)).resolve()
    try:
        full.relative_to(root)
    except ValueError as exc:
        raise EngineError("UNSAFE_PATH", f"Path escapes the storage root: {relative!r}") from exc
    if must_exist and not full.is_file():
        raise EngineError("FILE_MISSING", f"File not found: {relative}", details={"path": relative})
    return full


def to_relative(path: Path) -> str:
    """Convert an absolute path inside the storage root back to a relative POSIX path."""
    return path.resolve().relative_to(storage_root().resolve()).as_posix()


def ensure_dir(relative: str) -> Path:
    p = resolve(relative)
    p.mkdir(parents=True, exist_ok=True)
    return p
