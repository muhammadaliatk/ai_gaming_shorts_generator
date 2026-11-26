"""Voice analysis: normalize the recording, measure it, transcribe with Whisper.

Transcription uses faster-whisper (the Whisper model running on CTranslate2),
which runs well on a CPU with int8 quantization - no GPU or PyTorch needed.
The model (~75-150 MB for tiny.en/base.en) is downloaded once from the
Hugging Face Hub into video-engine/models/.
"""
from __future__ import annotations

import logging
import os
import threading
import wave
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .config import get_settings
from .errors import EngineError
from .ffmpeg_utils import probe, run_ffmpeg

log = logging.getLogger("engine.voice")

# The Hub's Xet transfer protocol can stall behind corporate proxies/firewalls;
# plain HTTPS downloads are reliable everywhere. Override with HF_HUB_DISABLE_XET=0.
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
# Windows without Developer Mode can't symlink; the cache still works (copies files).
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

VOICE_SAMPLE_RATE = 48000
SILENCE_RMS = 0.004  # ~ -48 dBFS

_model = None
_model_lock = threading.Lock()
_model_loaded = threading.Event()


def model_loaded() -> bool:
    return _model_loaded.is_set()


def get_model(report: Callable[[float, str | None], None] | None = None):
    """Lazily load (and on first run download) the Whisper model. Thread-safe."""
    global _model
    with _model_lock:
        if _model is not None:
            return _model
        s = get_settings()
        if report:
            report(0.05, f"Loading Whisper model '{s.whisper_model}' (downloads once on first run)")
        try:
            from faster_whisper import WhisperModel

            s.models_dir.mkdir(parents=True, exist_ok=True)
            _model = WhisperModel(
                s.whisper_model,
                device="cpu",
                compute_type=s.whisper_compute_type,
                cpu_threads=s.whisper_cpu_threads,
                download_root=str(s.models_dir),
            )
        except Exception as exc:
            raise EngineError(
                "WHISPER_UNAVAILABLE",
                f"Could not load Whisper model '{s.whisper_model}': {exc}. "
                "The first run needs internet access to download the model.",
                retryable=True,
            ) from exc
        _model_loaded.set()
        log.info("Whisper model %s loaded", s.whisper_model)
        return _model


def normalize_audio(src: Path, dst: Path) -> None:
    """Decode any supported container/codec to 48 kHz mono 16-bit WAV."""
    info = probe(src)
    if not info.has_audio:
        raise EngineError("NO_AUDIO_STREAM", "The recording contains no audio track")
    dst.parent.mkdir(parents=True, exist_ok=True)
    run_ffmpeg(
        ["-i", str(src), "-vn", "-map", "0:a:0", "-ac", "1", "-ar", str(VOICE_SAMPLE_RATE),
         "-c:a", "pcm_s16le", str(dst)],
        timeout=300,
    )


def wav_stats(path: Path) -> tuple[float, float]:
    """(duration_seconds, rms 0..1) of a 16-bit PCM WAV."""
    with wave.open(str(path), "rb") as w:
        frames = w.getnframes()
        rate = w.getframerate()
        data = np.frombuffer(w.readframes(frames), dtype=np.int16).astype(np.float32) / 32768.0
    duration = frames / float(rate) if rate else 0.0
    rms = float(np.sqrt(np.mean(np.square(data)))) if data.size else 0.0
    return duration, rms


WHISPER_SAMPLE_RATE = 16000


def load_whisper_audio(src: Path, work_dir: Path) -> np.ndarray:
    """Decode to 16 kHz mono float32 with FFmpeg (Whisper's native input).

    Passing a numpy array means faster-whisper never needs its own PyAV
    decoder, which avoids PyAV version incompatibilities.
    """
    wav16 = work_dir / "voice-16k.wav"
    run_ffmpeg(["-i", str(src), "-ac", "1", "-ar", str(WHISPER_SAMPLE_RATE), "-c:a", "pcm_s16le", str(wav16)],
               timeout=300)
    with wave.open(str(wav16), "rb") as w:
        data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    wav16.unlink(missing_ok=True)
    return data.astype(np.float32) / 32768.0


def transcribe(path: Path, duration: float, language: str,
               report: Callable[[float, str | None], None]) -> list[dict[str, Any]]:
    if not model_loaded():
        report(0.06, f"Loading Whisper model '{get_settings().whisper_model}' (first run downloads it once)")
    model = get_model(report)
    report(0.15, "Transcribing speech with Whisper")
    try:
        audio = load_whisper_audio(path, path.parent)
        segments_iter, _info = model.transcribe(
            audio,
            language=language,
            word_timestamps=True,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
            beam_size=1,
            condition_on_previous_text=False,
        )
        segments: list[dict[str, Any]] = []
        for seg in segments_iter:
            text = seg.text.strip()
            if not text:
                continue
            words = [
                {
                    "start": round(max(0.0, min(duration, w.start)), 3),
                    "end": round(max(0.0, min(duration, w.end)), 3),
                    "word": w.word.strip(),
                    "probability": round(float(w.probability), 3),
                }
                for w in (seg.words or [])
                if w.word.strip()
            ]
            segments.append({
                "start": round(max(0.0, seg.start), 3),
                "end": round(min(duration, seg.end), 3),
                "text": text,
                "words": words,
            })
            if duration > 0:
                report(0.15 + 0.85 * min(1.0, seg.end / duration), f"Transcribed {seg.end:.0f}s of {duration:.0f}s")
        return segments
    except EngineError:
        raise
    except Exception as exc:
        raise EngineError("TRANSCRIPTION_FAILED", f"Whisper transcription failed: {exc}", retryable=True) from exc


def analyze_voice(src: Path, work_dir: Path, language: str,
                  report: Callable[[float, str | None], None]) -> dict[str, Any]:
    report(0.01, "Converting recording")
    wav = work_dir / "voice.wav"
    normalize_audio(src, wav)
    duration, rms = wav_stats(wav)
    if duration < 0.5:
        raise EngineError("VOICE_TOO_SHORT", f"Recording is only {duration:.2f}s long")
    report(0.05, f"Recording is {duration:.1f}s")

    segments: list[dict[str, Any]] = []
    if rms >= SILENCE_RMS:
        segments = transcribe(wav, duration, language, report)
    else:
        log.info("Recording is near-silent (rms=%.5f); skipping transcription", rms)
    return {
        "durationSec": round(duration, 3),
        "normalizedAudioPath": wav,
        "language": language,
        "segments": segments,
        "speechDetected": bool(segments),
        "whisperModel": get_settings().whisper_model,
    }
