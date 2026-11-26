"""FFmpeg rendering tests (real encodes, kept short so they run in ~1 minute on a laptop CPU)."""
import subprocess
from pathlib import Path

import numpy as np
import pytest

from app import audio_processor
from app.ai_animation import fit_clip
from app.ffmpeg_utils import find_ffmpeg, probe
from app.subtitle_generator import build_cues, build_overlay_track
from app.video_renderer import compose, render_cinematic_clip
from conftest import make_image, make_test_clip, make_tone_wav, noop_report
from test_scenes_and_subtitles import steady_speech


def grab_frame(video: Path, t: float) -> np.ndarray:
    out = subprocess.run(
        [find_ffmpeg(), "-v", "error", "-ss", str(t), "-i", str(video), "-frames:v", "1",
         "-f", "rawvideo", "-pix_fmt", "gray", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(out, np.uint8).reshape(1920, 1080).astype(np.int16)


@pytest.mark.parametrize("motion", ["zoom_in", "pan_left"])
def test_cinematic_clip_format_and_motion(work: Path, motion):
    img = make_image(work / "src.jpg", 1600, 900, seed=3)
    out = work / f"clip-{motion}.mp4"
    meta = render_cinematic_clip(img, out, 1.5, motion, seed=1, report=noop_report)
    info = probe(out)
    assert (info.width, info.height) == (1080, 1920)
    assert info.video_codec == "h264"
    assert abs(info.fps - 30) < 0.01
    assert abs(meta["durationSec"] - 1.5) < 0.1
    first, last = grab_frame(out, 0), grab_frame(out, 1.4)
    assert np.mean(np.abs(first - last)) > 1.0, "camera should move between first and last frame"


def test_fit_ai_clip_ping_pongs_short_clip(work: Path):
    src = make_test_clip(work / "ai.mp4", 1.0, 832, 480)
    out = work / "fitted.mp4"
    fit_clip(src, out, 2.5, noop_report)
    info = probe(out)
    assert (info.width, info.height) == (1080, 1920)
    assert abs(info.duration - 2.5) < 0.15


def test_generated_music_is_original_audio(work: Path):
    p = work / "music.wav"
    audio_processor.generate_music(p, 6.0, "RACING", seed=1)
    info = probe(p)
    assert info.has_audio and abs(info.duration - 6.0) < 0.05


def test_compose_final_video(work: Path):
    """5 scenes + transitions + voice + ducked music + burned subtitles -> valid Shorts MP4."""
    total, n, trans = 6.0, 5, 0.3
    bounds = [i * total / n for i in range(n + 1)]
    scenes = []
    for i in range(n):
        dur = bounds[i + 1] - bounds[i] + (trans if i < n - 1 else 0)
        img = make_image(work / f"img{i}.jpg", 1280, 720, seed=i)
        clip = work / f"scene{i}.mp4"
        render_cinematic_clip(img, clip, dur, "zoom_in", i, noop_report)
        scenes.append((clip, bounds[i], bounds[i + 1]))
    voice = make_tone_wav(work / "voice.wav", 4.0)
    cues = build_cues(steady_speech(duration=5.5), total)
    captions = build_overlay_track(cues, total, work / "caps")
    out = work / "final" / "gaming-short.mp4"
    progress = []
    meta = compose(scenes, trans, voice, True, "FORTNITE", "seed", captions, out, total,
                   lambda p, m=None: progress.append(p))
    info = probe(out)
    assert (info.width, info.height) == (1080, 1920)
    assert info.video_codec == "h264" and info.audio_codec == "aac"
    assert abs(info.fps - 30) < 0.01
    assert abs(info.duration - total) < 0.2
    assert meta["hasMusic"] is True and "generated" in meta["musicSource"]
    assert progress and max(progress) > 0.5
    assert not list(out.parent.glob("*.part.mp4")), "temp file must be renamed atomically"


def test_compose_without_music_or_subtitles(work: Path):
    img = make_image(work / "img.jpg", 1080, 1920)
    clip = work / "only.mp4"
    render_cinematic_clip(img, clip, 2.0, "pan_up", 0, noop_report)
    voice = make_tone_wav(work / "v.wav", 1.0)
    out = work / "plain.mp4"
    meta = compose([(clip, 0.0, 2.0)], 0.0, voice, False, "OTHER", "x", None, out, 2.0, noop_report)
    assert meta["hasMusic"] is False
    assert probe(out).has_audio


def test_ffmpeg_errors_are_reported(work: Path):
    from app.errors import EngineError
    from app.ffmpeg_utils import run_ffmpeg

    with pytest.raises(EngineError) as e:
        run_ffmpeg(["-i", str(work / "missing.mp4"), str(work / "x.mp4")])
    assert e.value.code == "FFMPEG_FAILED"
