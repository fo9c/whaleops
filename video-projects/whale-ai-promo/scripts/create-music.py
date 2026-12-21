#!/usr/bin/env python3
"""Render an original, restrained electronic bed for the Whale AI film.

No samples, downloaded assets, or third-party composition are used. All voices
are additive oscillators or gently filtered, seeded noise. Requires NumPy only.
"""

from pathlib import Path
import json
import wave
import numpy as np


SAMPLE_RATE = 48_000
DURATION = 60.0
BPM = 92
BEAT = 60 / BPM
RNG = np.random.default_rng(20261002)
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "music.wav"
mix = np.zeros((round(DURATION * SAMPLE_RATE), 2), dtype=np.float64)


def frequency(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def add(signal, start, gain=1.0, pan=0.0):
    first = round(start * SAMPLE_RATE)
    skip = max(0, -first)
    first = max(0, first)
    count = min(len(signal) - skip, len(mix) - first)
    if count <= 0:
        return
    # Constant-power pan; width is deliberately modest for laptop playback.
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    mix[first:first + count, 0] += signal[skip:skip + count] * gain * np.cos(angle)
    mix[first:first + count, 1] += signal[skip:skip + count] * gain * np.sin(angle)


def warm_pad(midi, hold):
    release = 0.95
    t = np.arange(round((hold + release) * SAMPLE_RATE)) / SAMPLE_RATE
    f = frequency(midi)
    envelope = np.minimum(t / 0.38, 1) * np.where(
        t <= hold, 1, np.exp(-(t - hold) / 0.27))
    envelope[-round(0.03 * SAMPLE_RATE):] *= np.linspace(1, 0, round(0.03 * SAMPLE_RATE))
    # Slight detune and a slow amplitude breath make a smooth, warm texture.
    voice = (
        0.64 * np.sin(2 * np.pi * f * t)
        + 0.19 * np.sin(2 * np.pi * f * 1.0018 * t + 0.5)
        + 0.12 * np.sin(2 * np.pi * f * 2 * t + 0.1)
        + 0.035 * np.sin(2 * np.pi * f * 3 * t)
    )
    return voice * envelope * (0.97 + 0.03 * np.sin(2 * np.pi * 0.19 * t))


def bell(midi, length=1.3):
    t = np.arange(round(length * SAMPLE_RATE)) / SAMPLE_RATE
    f = frequency(midi)
    attack = np.minimum(t / 0.012, 1)
    envelope = attack * np.exp(-t / 0.30)
    voice = (
        np.sin(2 * np.pi * f * t)
        + 0.22 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t / 0.10)
        + 0.05 * np.sin(2 * np.pi * f * 3 * t) * np.exp(-t / 0.055)
    )
    return voice * envelope


def bass(midi):
    t = np.arange(round(1.12 * SAMPLE_RATE)) / SAMPLE_RATE
    f = frequency(midi)
    envelope = np.minimum(t / 0.035, 1) * np.exp(-t / 0.44)
    return (np.sin(2 * np.pi * f * t) + 0.08 * np.sin(4 * np.pi * f * t)) * envelope


def pulse():
    t = np.arange(round(0.23 * SAMPLE_RATE)) / SAMPLE_RATE
    phase = 2 * np.pi * (53 * t + 1.25 * (1 - np.exp(-t / 0.030)))
    return np.sin(phase) * np.minimum(t / 0.006, 1) * np.exp(-t / 0.052)


def brush():
    size = round(0.09 * SAMPLE_RATE)
    noise = RNG.normal(size=size)
    # A soft band-limited brush, without the sharp highs of a hi-hat.
    smooth = np.convolve(noise, np.ones(10) / 10, mode="same")
    darker = np.convolve(noise, np.ones(65) / 65, mode="same")
    t = np.arange(size) / SAMPLE_RATE
    return (smooth - darker) * np.minimum(t / 0.009, 1) * np.exp(-t / 0.020)


# Major/ninth voicings: optimistic, without a bombastic advertising cadence.
progression = [
    (36, [60, 64, 67, 71, 74]),  # Cmaj9
    (33, [60, 64, 67, 71, 72]),  # Am9
    (29, [57, 60, 64, 67, 69]),  # Fmaj9
    (31, [59, 62, 67, 69, 74]),  # G6/9
    (28, [59, 62, 64, 67, 71]),  # Em7
    (33, [60, 64, 67, 71, 72]),
    (29, [57, 60, 64, 67, 69]),
    (31, [59, 62, 67, 69, 74]),
]
pluck_order = [0, 2, 4, 1, 3, 2, 4, 1]
for bar in range(23):
    start = bar * 4 * BEAT
    root, notes = progression[bar % len(progression)]
    intensity = 0.82 if 26 <= start < 39 else 1.0
    for i, note in enumerate(notes):
        add(warm_pad(note, 4 * BEAT), start, 0.052 * intensity, (i - 2) * 0.18)
    if start >= 3:
        for beat_offset in (0, 2):
            add(bass(root + 12), start + beat_offset * BEAT, 0.080 * intensity)
            add(pulse(), start + beat_offset * BEAT, 0.023 * intensity)
    if start >= 5 and start < 57:
        for step in range(8):
            # Leave breathing room, and change the melodic density at the midpoint.
            if 26 <= start < 39 and step in (1, 3, 5, 7):
                continue
            if (bar + step) % 7 == 5:
                continue
            index = pluck_order[(step + bar // 4) % 8]
            note = notes[index] + 12
            at = start + step * 0.5 * BEAT + RNG.uniform(-0.009, 0.009)
            add(bell(note), at, 0.047 * intensity * (0.8 + RNG.random() * 0.2),
                -0.27 if step % 2 == 0 else 0.27)
            # A faint answer echo is part of the composition, not a sharp repeat.
            add(bell(note), at + 0.75 * BEAT, 0.008 * intensity,
                0.32 if step % 2 == 0 else -0.32)
    if 7 <= start < 55:
        for step in range(8):
            if step % 2 == 0 and bar % 3 == 0:
                continue
            add(brush(), start + (step + 0.025) * 0.5 * BEAT,
                0.017 * intensity * (0.75 + RNG.random() * 0.25),
                0.21 if step % 2 else -0.21)

# A light top-line phrase appears only twice, giving the film a musical identity.
motif = [(0, 76), (1.5, 79), (3, 74), (4, 76), (6.5, 72)]
for phrase_start in (10.43, 41.74):
    for offset, note in motif:
        add(bell(note, 1.65), phrase_start + offset * BEAT, 0.048, -0.08)

# Resolve the final brand card softly to C, with no final impact or cymbal hit.
for i, note in enumerate([60, 64, 67, 71, 74]):
    add(warm_pad(note, 3), 57, 0.045, (i - 2) * 0.18)
add(bell(72, 2), 57.08, 0.036, 0)

# Short cross-channel room reflections add space while retaining center clarity.
dry = mix.copy()
for delay, level in [(0.089, 0.045), (0.173, 0.034), (0.281, 0.022), (0.419, 0.014)]:
    n = round(delay * SAMPLE_RATE)
    mix[n:] += dry[:-n, ::-1] * level

# Fade-in/fade-out and DC removal. Equal-power-style fades avoid a sudden cutoff.
mix -= np.mean(mix, axis=0)
fade_in = round(2 * SAMPLE_RATE)
fade_out = round(3 * SAMPLE_RATE)
mix[:fade_in] *= np.sin(np.linspace(0, np.pi / 2, fade_in))[:, None] ** 2
mix[-fade_out:] *= np.cos(np.linspace(0, np.pi / 2, fade_out))[:, None] ** 2
peak_before = float(np.max(np.abs(mix)))
mix *= 0.38 / peak_before
peak_after = float(np.max(np.abs(mix)))
rms = float(np.sqrt(np.mean(mix ** 2)))
pcm = np.rint(np.clip(mix, -1, 1) * 32767).astype("<i2")
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
with wave.open(str(OUTPUT), "wb") as wav:
    wav.setnchannels(2)
    wav.setsampwidth(2)
    wav.setframerate(SAMPLE_RATE)
    wav.writeframes(pcm.tobytes())
print(json.dumps({
    "path": str(OUTPUT), "duration_seconds": DURATION, "sample_rate": SAMPLE_RATE,
    "channels": 2, "bpm": BPM, "peak": round(peak_after, 4),
    "rms_dbfs": round(20 * np.log10(rms), 2),
    "original_procedural_composition": True,
}, ensure_ascii=False, indent=2))
