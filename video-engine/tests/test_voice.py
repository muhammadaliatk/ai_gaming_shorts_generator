"""Voice analysis tests. The transcription test uses the real Whisper model
(tiny.en in tests, downloaded once ~75 MB) on the committed sample narration."""
import shutil
from pathlib import Path

import pytest

from app.errors import EngineError
from app.voice_processor import analyze_voice
from conftest import SAMPLES, make_tone_wav, noop_report


def test_silence_skips_transcription(work: Path):
    src = make_tone_wav(work / "quiet.wav", 3.0, amp=0.0)
    res = analyze_voice(src, work, "en", noop_report)
    assert res["speechDetected"] is False and res["segments"] == []
    assert abs(res["durationSec"] - 3.0) < 0.05


def test_too_short_is_rejected(work: Path):
    src = make_tone_wav(work / "blip.wav", 0.2)
    with pytest.raises(EngineError) as e:
        analyze_voice(src, work, "en", noop_report)
    assert e.value.code == "VOICE_TOO_SHORT"


def test_non_audio_rejected(work: Path):
    p = work / "fake.webm"
    p.write_bytes(b"\x00" * 1000)
    with pytest.raises(EngineError):
        analyze_voice(p, work, "en", noop_report)


@pytest.mark.slow
def test_transcribes_sample_narration(work: Path):
    sample = SAMPLES / "voice" / "narration.wav"
    if not sample.is_file():
        pytest.skip("samples/voice/narration.wav missing (run scripts/generate-sample-voice.ps1)")
    src = work / "narration.wav"
    shutil.copy(sample, src)
    res = analyze_voice(src, work, "en", noop_report)
    text = " ".join(s["text"] for s in res["segments"]).lower()
    assert res["speechDetected"]
    assert 20 < res["durationSec"] < 60
    for word in ("neon", "city", "subscribe"):
        assert word in text, text
    words = [w for s in res["segments"] for w in s["words"]]
    assert words and all(0 <= w["start"] <= w["end"] <= res["durationSec"] + 0.01 for w in words)
    starts = [w["start"] for w in words]
    assert starts == sorted(starts)
