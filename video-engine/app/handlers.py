"""Task handlers: validate payload, resolve safe paths, run the work, return JSON results.

All paths in payloads and results are relative to STORAGE_ROOT.
"""
from __future__ import annotations

from typing import Any, Callable

from pydantic import BaseModel, ValidationError

from . import ai_animation, scene_planner, subtitle_generator, video_renderer, voice_processor
from .config import FPS
from .errors import EngineError
from .ffmpeg_utils import probe
from .image_processor import normalize_image
from .paths import ensure_dir, resolve, to_relative
from .schemas import (
    CinematicClipPayload,
    ComposePayload,
    FitClipPayload,
    PrepareImagesPayload,
    SubtitlesPayload,
    VoiceAnalyzePayload,
)
from .tasks import Reporter

Handler = Callable[[Any, Reporter], dict[str, Any]]


def voice_analyze(p: VoiceAnalyzePayload, report: Reporter) -> dict[str, Any]:
    src = resolve(p.audioPath, must_exist=True)
    work = ensure_dir(p.workDir)
    result = voice_processor.analyze_voice(src, work, p.language, report)
    result["normalizedAudioPath"] = to_relative(result["normalizedAudioPath"])
    return result


def prepare_images(p: PrepareImagesPayload, report: Reporter) -> dict[str, Any]:
    work = ensure_dir(p.workDir)
    prepared = []
    for i, rel in enumerate(p.imagePaths):
        src = resolve(rel, must_exist=True)
        dst = work / f"image-{i}.jpg"
        w, h = normalize_image(src, dst)
        prepared.append((to_relative(dst), w, h))
        report((i + 1) / (len(p.imagePaths) + 1), f"Processed image {i + 1}/{len(p.imagePaths)} ({w}x{h})")

    ranges, source = scene_planner.plan_scenes(p.segments, target=p.targetDuration, count=len(prepared))
    t = scene_planner.TRANSITION_SECONDS
    scenes = []
    for i, ((start, end), (path, w, h)) in enumerate(zip(ranges, prepared)):
        last = i == len(ranges) - 1
        dur = round(end - start, 4)
        scenes.append({
            "index": i,
            "start": start,
            "end": end,
            "duration": dur,
            "clipDuration": round(dur + (0 if last else t), 4),
            "motion": scene_planner.assign_motion(i, w, h),
            "imagePath": path,
            "width": w,
            "height": h,
        })
    report(1.0, f"Planned 5 scenes ({'synced to speech pauses' if source == 'speech' else 'evenly timed'})")
    return {"scenes": scenes, "transitionDuration": t, "totalDuration": p.targetDuration, "boundarySource": source}


def cinematic_clip(p: CinematicClipPayload, report: Reporter) -> dict[str, Any]:
    src = resolve(p.imagePath, must_exist=True)
    out = resolve(p.outputPath)
    meta = video_renderer.render_cinematic_clip(src, out, p.duration, p.motion, p.seed, report)
    return {"path": p.outputPath, "durationSec": meta["durationSec"], "width": meta["width"],
            "height": meta["height"], "fps": meta["fps"]}


def fit_clip(p: FitClipPayload, report: Reporter) -> dict[str, Any]:
    src = resolve(p.inputPath, must_exist=True)
    out = resolve(p.outputPath)
    meta = ai_animation.fit_clip(src, out, p.duration, report)
    return {"path": p.outputPath, "durationSec": meta["durationSec"], "width": meta["width"],
            "height": meta["height"], "fps": meta["fps"]}


def build_subtitles(p: SubtitlesPayload, report: Reporter) -> dict[str, Any]:
    work = ensure_dir(p.workDir)
    cues = subtitle_generator.build_cues(p.segments, p.totalDuration)
    report(0.2, f"{len(cues)} caption(s)")
    srt = work / "subtitles.srt"
    subtitle_generator.write_srt(cues, srt)
    list_path = None
    if cues:
        list_path = to_relative(subtitle_generator.build_overlay_track(cues, p.totalDuration, work / "captions"))
    report(1.0, f"Rendered {len(cues)} caption image(s)")
    return {
        "cues": [{"index": i, "start": c.start, "end": c.end, "text": c.text} for i, c in enumerate(cues)],
        "srtPath": to_relative(srt),
        "overlayListPath": list_path,
    }


def compose(p: ComposePayload, report: Reporter) -> dict[str, Any]:
    scenes = []
    for s in p.scenes:
        clip = resolve(s.clipPath, must_exist=True)
        scenes.append((clip, s.start, s.end))
    # sanity: scene timeline must be contiguous and frame aligned
    for a, b in zip(p.scenes, p.scenes[1:]):
        if abs(a.end - b.start) > 1.0 / FPS:
            raise EngineError("BAD_SCENE_PLAN", "Scenes are not contiguous")
    voice = resolve(p.voicePath, must_exist=True)
    captions = resolve(p.subtitleOverlayList, must_exist=True) if p.subtitleOverlayList else None
    out = resolve(p.outputPath)
    meta = video_renderer.compose(
        scenes, p.transitionDuration, voice, p.backgroundMusic, p.category, p.seed, captions, out, p.duration, report
    )
    return {"outputPath": p.outputPath, **meta}


HANDLERS: dict[str, tuple[type[BaseModel], Handler]] = {
    "voice-analyze": (VoiceAnalyzePayload, voice_analyze),
    "prepare-images": (PrepareImagesPayload, prepare_images),
    "cinematic-clip": (CinematicClipPayload, cinematic_clip),
    "fit-clip": (FitClipPayload, fit_clip),
    "build-subtitles": (SubtitlesPayload, build_subtitles),
    "compose": (ComposePayload, compose),
}


def parse_payload(task_type: str, payload: dict) -> tuple[BaseModel, Handler]:
    if task_type not in HANDLERS:
        raise EngineError("UNKNOWN_TASK", f"Unknown task type '{task_type}'", status=404)
    model, fn = HANDLERS[task_type]
    try:
        return model.model_validate(payload), fn
    except ValidationError as exc:
        raise EngineError("INVALID_PAYLOAD", f"Invalid payload for {task_type}",
                          details={"errors": exc.errors(include_url=False, include_context=False)}, status=422) from exc


def probe_file(relative: str) -> dict[str, Any]:
    return probe(resolve(relative, must_exist=True)).to_api()
