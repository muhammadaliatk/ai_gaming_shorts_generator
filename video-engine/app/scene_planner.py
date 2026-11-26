"""Divide the video into scenes, snapping scene cuts to natural pauses in speech.

Cuts are placed near the equal split points (12s, 24s, ... for 5 scenes in 60s)
but moved, within a window, to the closest pause between words so images
change between phrases rather than mid-word. All times are frame-aligned.
"""
from __future__ import annotations

from dataclasses import dataclass

from .config import FPS
from .schemas import Segment

MOTION_CYCLE = ["zoom_in", "pan_right", "zoom_out", "pan_left", "zoom_in", "pan_right", "zoom_out", "pan_left"]
TRANSITION_SECONDS = 0.6  # 18 frames at 30 fps


def frame_align(t: float) -> float:
    return round(t * FPS) / FPS


@dataclass
class PlannedScene:
    index: int
    start: float
    end: float
    motion: str

    @property
    def duration(self) -> float:
        return round(self.end - self.start, 6)


def pause_candidates(segments: list[Segment], min_gap: float = 0.12) -> list[tuple[float, float]]:
    """(time, gap_length) for every pause between consecutive words / segments."""
    words = [w for s in segments for w in s.words]
    if not words:
        # no word timings: fall back to segment boundaries
        return [((a.end + b.start) / 2, max(0.0, b.start - a.end)) for a, b in zip(segments, segments[1:])]
    words.sort(key=lambda w: w.start)
    out = []
    for a, b in zip(words, words[1:]):
        gap = b.start - a.end
        if gap >= min_gap:
            out.append(((a.end + b.start) / 2, gap))
    return out


def plan_scenes(
    segments: list[Segment],
    target: float = 60.0,
    count: int = 5,
    min_scene: float = 6.0,
    window: float = 3.0,
) -> tuple[list[tuple[float, float]], str]:
    """Returns ([(start, end)] * count, source) where source is 'speech' or 'equal'."""
    if target < count * 1.0:
        raise ValueError("target duration too short for the number of scenes")
    min_scene = min(min_scene, target / count * 0.6)
    candidates = pause_candidates(segments)
    boundaries: list[float] = []
    used_speech = False
    prev = 0.0
    for i in range(1, count):
        ideal = target * i / count
        remaining = count - i
        lo = max(prev + min_scene, ideal - window)
        hi = min(ideal + window, target - min_scene * remaining)
        best = None
        best_score = float("inf")
        for t, gap in candidates:
            if lo <= t <= hi:
                # prefer close to the ideal cut AND longer pauses
                score = abs(t - ideal) - 2.0 * min(gap, 1.0)
                if score < best_score:
                    best, best_score = t, score
        if best is not None:
            used_speech = True
            cut = best
        else:
            cut = min(max(ideal, lo), hi) if lo <= hi else ideal
        cut = frame_align(cut)
        boundaries.append(cut)
        prev = cut
    edges = [0.0, *boundaries, frame_align(target)]
    return [(edges[i], edges[i + 1]) for i in range(count)], "speech" if used_speech else "equal"


def assign_motion(index: int, img_w: int, img_h: int) -> str:
    motion = MOTION_CYCLE[index % len(MOTION_CYCLE)]
    if img_h > img_w * 1.05 and motion in ("pan_left", "pan_right"):
        # portrait images have vertical room to travel, not horizontal
        return "pan_down" if motion == "pan_left" else "pan_up"
    return motion
