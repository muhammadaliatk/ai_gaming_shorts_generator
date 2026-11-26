from pathlib import Path

from PIL import Image

from app.scene_planner import assign_motion, frame_align, plan_scenes
from app.schemas import Segment, Word
from app.subtitle_generator import (
    STRIP_HEIGHT,
    TEXT_CENTER_X,
    build_cues,
    build_overlay_track,
    write_srt,
)


def speech(words_with_times):
    """[(start, end, word)] -> single segment with word timings."""
    words = [Word(start=s, end=e, word=w) for s, e, w in words_with_times]
    return [Segment(start=words[0].start, end=words[-1].end, text=" ".join(w.word for w in words), words=words)]


def steady_speech(duration=58.0, word_len=0.3, gap=0.05, pauses=()):
    out, t, i = [], 0.2, 0
    while t + word_len < duration:
        out.append((t, t + word_len, f"w{i}"))
        t += word_len + gap
        if any(abs(t - p) < 0.2 for p in pauses):
            t += 0.8  # a clear pause
        i += 1
    return speech(out)


class TestScenePlanner:
    def test_equal_split_without_speech(self):
        scenes, source = plan_scenes([], target=60, count=5)
        assert source == "equal"
        assert [round(s, 3) for s, _ in scenes] == [0, 12, 24, 36, 48]
        assert scenes[-1][1] == 60

    def test_cuts_snap_to_pauses(self):
        segs = steady_speech(pauses=(10.5, 25.0, 37.5, 46.0))
        scenes, source = plan_scenes(segs, target=60, count=5)
        assert source == "speech"
        cuts = [s for s, _ in scenes[1:]]
        for cut, pause in zip(cuts, (10.5, 25.0, 37.5, 46.0)):
            assert abs(cut - pause) < 1.0, (cut, pause)

    def test_scenes_contiguous_frame_aligned_and_cover_target(self):
        scenes, _ = plan_scenes(steady_speech(pauses=(11.0, 23.0, 39.0, 50.0)), target=60, count=5)
        assert scenes[0][0] == 0 and scenes[-1][1] == 60
        for (a0, a1), (b0, _b1) in zip(scenes, scenes[1:]):
            assert a1 == b0
            assert abs(a1 * 30 - round(a1 * 30)) < 1e-6
        assert all(e - s >= 6.0 for s, e in scenes)

    def test_short_voice_still_fills_60s(self):
        scenes, _ = plan_scenes(steady_speech(duration=15, pauses=(8.0,)), target=60, count=5)
        assert scenes[-1][1] == 60 and len(scenes) == 5

    def test_portrait_images_pan_vertically(self):
        assert assign_motion(1, 1080, 1920) in ("pan_up", "pan_down")
        assert assign_motion(1, 1920, 1080) in ("pan_left", "pan_right")
        assert frame_align(12.345) * 30 == round(12.345 * 30)


class TestSubtitles:
    def test_cues_group_words_and_break_on_punctuation(self):
        segs = speech([(0.0, 0.3, "Hello"), (0.35, 0.6, "gamers."), (0.7, 0.9, "Today"), (0.95, 1.2, "we"),
                       (1.25, 1.5, "drop"), (1.55, 1.8, "into"), (1.85, 2.1, "the"), (2.15, 2.4, "zone")])
        cues = build_cues(segs, 60)
        assert cues[0].text == "Hello gamers."
        assert all(len(c.text.split()) <= 4 for c in cues)
        assert " ".join(c.text for c in cues) == "Hello gamers. Today we drop into the zone"

    def test_cues_never_overlap_and_stay_in_range(self):
        cues = build_cues(steady_speech(duration=59.5), 60)
        assert cues
        for a, b in zip(cues, cues[1:]):
            assert a.end <= b.start + 1e-6
        assert cues[-1].end <= 60 and cues[0].start >= 0

    def test_long_gap_splits_cue(self):
        cues = build_cues(speech([(0, 0.3, "one"), (2.0, 2.3, "two")]), 60)
        assert [c.text for c in cues] == ["one", "two"]

    def test_segments_without_word_timings(self):
        segs = [Segment(start=1.0, end=3.0, text="no word timings here at all", words=[])]
        cues = build_cues(segs, 60)
        assert " ".join(c.text for c in cues) == "no word timings here at all"
        assert cues[0].start >= 1.0 and cues[-1].end <= 3.5

    def test_srt_format(self, work: Path):
        cues = build_cues(speech([(1.0, 1.4, "Clutch"), (1.5, 2.0, "victory!")]), 60)
        p = work / "s.srt"
        write_srt(cues, p)
        text = p.read_text(encoding="utf-8")
        assert text.startswith("1\n00:00:01,000 --> 00:00:02,")
        assert "Clutch victory!" in text

    def test_overlay_track_durations_cover_video(self, work: Path):
        cues = build_cues(steady_speech(duration=20), 30)
        list_path = build_overlay_track(cues, 30, work / "caps")
        lines = list_path.read_text().splitlines()
        total = sum(float(l.split()[1]) for l in lines if l.startswith("duration"))
        assert abs(total - 30) < 0.05
        img = Image.open(work / "caps" / "cue-000.png")
        assert img.mode == "RGBA" and img.size == (1080, STRIP_HEIGHT)
        # text box is left of centre (clear of the Shorts side buttons) and inside the frame
        bbox = img.getbbox()
        assert bbox is not None and bbox[2] < 1000 and (bbox[0] + bbox[2]) / 2 <= TEXT_CENTER_X + 5
