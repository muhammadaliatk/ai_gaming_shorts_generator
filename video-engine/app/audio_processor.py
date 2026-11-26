"""Background music and the final audio mix.

No copyrighted music is bundled. Music comes from either
  1. royalty-free files YOU put in storage/music/ (mp3/wav/ogg/m4a/flac), or
  2. a procedurally generated synth track (created here with numpy), which is
     original and free to use.
The voice always stays the dominant element: music is quiet, ducked under
speech with a sidechain compressor, and faded in/out.
"""
from __future__ import annotations

import hashlib
import logging
import wave
from pathlib import Path

import numpy as np

from .paths import storage_root

log = logging.getLogger("engine.audio")

SR = 44100
MUSIC_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"}

# Category moods: (bpm, root_hz, progression as semitone offsets from root, minor?)
MOODS: dict[str, tuple[int, float, list[int]]] = {
    "RACING": (128, 55.0, [0, 8, 3, 10]),
    "CALL_OF_DUTY": (96, 49.0, [0, 8, 5, 7]),
    "PUBG": (100, 51.9, [0, 8, 3, 10]),
    "GTA": (94, 46.2, [0, 5, 8, 7]),
    "MINECRAFT": (84, 65.4, [0, 5, 9, 7]),
    "FORTNITE": (118, 58.3, [0, 7, 9, 5]),
    "VALORANT": (110, 55.0, [0, 3, 8, 10]),
    "APEX_LEGENDS": (112, 49.0, [0, 8, 10, 7]),
    "FREE_FIRE": (120, 51.9, [0, 10, 8, 7]),
    "OTHER": (105, 55.0, [0, 8, 3, 10]),
}


def _env(n: int, attack: int, decay_rate: float) -> np.ndarray:
    t = np.arange(n, dtype=np.float32)
    env = np.exp(-t / max(1.0, decay_rate))
    a = min(attack, n)
    if a > 0:
        env[:a] *= np.linspace(0, 1, a, dtype=np.float32)
    return env


def generate_music(path: Path, duration: float, category: str, seed: int) -> None:
    """Synthesize an original instrumental loop: pad chords, bass, kick, snare, hats."""
    bpm, root, prog = MOODS.get(category, MOODS["OTHER"])
    rng = np.random.default_rng(seed)
    n = int(duration * SR)
    t = np.arange(n, dtype=np.float32) / SR
    beat = 60.0 / bpm
    bar = beat * 4
    mix = np.zeros((n, 2), np.float32)

    def note(semi: float) -> float:
        return root * 2 ** (semi / 12)

    # Pad: detuned sine stacks per chord, slow swells
    pad = np.zeros(n, np.float32)
    for k in range(int(np.ceil(duration / bar))):
        s0, s1 = int(k * bar * SR), min(n, int((k + 1) * bar * SR))
        if s0 >= n:
            break
        semi = prog[k % len(prog)]
        tt = t[s0:s1]
        chord = (0, 3, 7, 12) if semi in (0, 5, 7) else (0, 4, 7, 12)
        seg = np.zeros(s1 - s0, np.float32)
        for c in chord:
            f = note(semi + c + 24)
            for det in (-0.12, 0.12):
                seg += np.sin(2 * np.pi * f * (1 + det / 100) * tt).astype(np.float32)
        env = np.minimum(1, np.minimum(np.arange(s1 - s0) / (0.6 * SR), (s1 - s0 - np.arange(s1 - s0)) / (0.3 * SR) + 0.0))
        pad[s0:s1] += seg * np.clip(env, 0, 1).astype(np.float32) * 0.05

    # Bass: plucked root on eighth notes
    bass = np.zeros(n, np.float32)
    eighth = beat / 2
    for k in range(int(duration / eighth)):
        s0 = int(k * eighth * SR)
        L = min(int(eighth * SR * 0.95), n - s0)
        if L <= 0:
            break
        semi = prog[int(k * eighth // bar) % len(prog)]
        f = note(semi + 12)
        tt = np.arange(L, dtype=np.float32) / SR
        wave_ = np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(4 * np.pi * f * tt)
        bass[s0 : s0 + L] += (wave_ * _env(L, 60, 0.18 * SR)).astype(np.float32) * 0.22

    # Drums
    drums = np.zeros(n, np.float32)
    kick_len = int(0.35 * SR)
    kt = np.arange(kick_len, dtype=np.float32) / SR
    kick = np.sin(2 * np.pi * (45 * kt + (110 / 18) * (1 - np.exp(-18 * kt)))) * np.exp(-kt * 9)
    snare_len = int(0.2 * SR)
    noise = rng.standard_normal(snare_len).astype(np.float32)
    snare = (np.diff(noise, prepend=0) * 0.5) * _env(snare_len, 20, 0.05 * SR)
    hat_len = int(0.05 * SR)
    hat = np.diff(rng.standard_normal(hat_len).astype(np.float32), prepend=0) * _env(hat_len, 5, 0.012 * SR)
    beats = int(duration / beat)
    for b in range(beats):
        s0 = int(b * beat * SR)
        if s0 >= n:
            break
        if b % 4 in (0, 2) or (bpm >= 115 and b % 2 == 1 and b % 8 == 7):
            L = min(kick_len, n - s0)
            drums[s0 : s0 + L] += kick[:L] * 0.55
        if b % 4 in (1, 3):
            L = min(snare_len, n - s0)
            drums[s0 : s0 + L] += snare[:L] * 0.25
        for h in (0, 0.5):
            hs = int((b + h) * beat * SR)
            L = min(hat_len, n - hs)
            if L > 0:
                drums[hs : hs + L] += hat[:L] * (0.08 if h else 0.05)

    # Arrangement: pad-only intro/outro (4s), full groove in between
    groove = np.ones(n, np.float32)
    intro, outro = int(4 * SR), int(4 * SR)
    groove[:intro] = np.linspace(0, 1, intro) ** 2
    groove[n - outro :] = np.linspace(1, 0, outro) ** 2
    mono_bed = pad + (bass + drums) * groove
    # light stereo width on the pad
    mix[:, 0] = mono_bed + pad * 0.15
    mix[:, 1] = mono_bed - pad * 0.15
    peak = float(np.max(np.abs(mix))) or 1.0
    mix = mix / peak * 0.8
    pcm = (mix * 32767).astype(np.int16)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part.wav")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    tmp.replace(path)


def pick_music(category: str, seed: str, duration: float) -> tuple[Path, str]:
    """Return (music file, human-readable source). User library first, else generated."""
    music_dir = storage_root() / "music"
    digest = int(hashlib.sha256(seed.encode()).hexdigest(), 16)
    user_files = sorted(p for p in music_dir.glob("*") if p.is_file() and p.suffix.lower() in MUSIC_EXTS)
    if user_files:
        chosen = user_files[digest % len(user_files)]
        return chosen, f"your music library ({chosen.name})"
    variant = digest % 3
    gen = music_dir / "generated" / f"{category.lower()}-v{variant}-{int(duration)}s.wav"
    if not gen.is_file():
        log.info("Generating background music %s", gen.name)
        generate_music(gen, duration + 1.0, category, seed=variant * 7919 + len(category))
    return gen, "generated synth track (original, royalty-free)"


def audio_filter(voice_idx: int, music_idx: int | None, duration: float) -> str:
    """FFmpeg filtergraph producing [aout]: clear voice + optional ducked music."""
    d = f"{duration:.3f}"
    voice = (
        f"[{voice_idx}:a]aformat=sample_rates=48000:channel_layouts=mono,"
        "highpass=f=70,"
        "acompressor=threshold=0.125:ratio=3:attack=10:release=200:makeup=1.5,"
        "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,"
        "pan=stereo|c0=c0|c1=c0,"
        f"apad=whole_dur={d}"
    )
    if music_idx is None:
        return f"{voice},alimiter=limit=0.95,atrim=0:{d},asetpts=N/SR/TB[aout]"
    fade_out_start = max(0.0, duration - 3.0)
    return (
        f"{voice},asplit=2[vmix][vsc];"
        f"[{music_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{d},asetpts=N/SR/TB,"
        "volume=0.20,"
        f"afade=t=in:st=0:d=2,afade=t=out:st={fade_out_start:.3f}:d=3[music];"
        # duck the music while the voice is speaking
        "[music][vsc]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=400[ducked];"
        "[vmix][ducked]amix=inputs=2:duration=first:normalize=0,"
        f"alimiter=limit=0.95,atrim=0:{d},asetpts=N/SR/TB[aout]"
    )
