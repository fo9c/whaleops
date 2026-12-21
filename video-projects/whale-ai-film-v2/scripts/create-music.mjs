// Original, fully synthesized 60 s score + UI click — no samples, no third-party audio.
// Deterministic (no randomness): re-running produces byte-identical WAV files.
//   node scripts/create-music.mjs → public/audio/music.wav, public/audio/click.wav
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SR = 48000;
const DUR = 60;
const BPM = 96;
const BEAT = 60 / BPM;
const N = SR * DUR;

const L = new Float32Array(N);
const R = new Float32Array(N);
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Dmaj9 – Bm9 – Gmaj9 – A6sus, two bars each (bar = 4 beats = 2.5 s).
const CHORDS = [
  [50, 57, 61, 64, 66, 69],
  [47, 54, 57, 61, 62, 66],
  [43, 50, 54, 57, 59, 62],
  [45, 52, 54, 57, 59, 64],
];
const BAR = BEAT * 4;
const chordAt = (t) => CHORDS[Math.floor(t / (BAR * 2)) % CHORDS.length];

// Global intensity curve following the film: calm open, build through workflows, resolve.
const intensity = (t) => {
  if (t < 4) return 0.35 + 0.15 * (t / 4);
  if (t < 40) return 0.5 + 0.35 * ((t - 4) / 36);
  if (t < 53) return 0.85 + 0.15 * ((t - 40) / 13);
  if (t < 57.5) return 1.0;
  return Math.max(0, 1 - (t - 57.5) / 2.5);
};

const add = (i, l, r) => {
  if (i >= 0 && i < N) {
    L[i] += l;
    R[i] += r;
  }
};

// 1) Pad: chord tones with slow cross-fades between chords, light detune for width.
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const seg = t / (BAR * 2);
  const k = Math.floor(seg);
  const frac = seg - k;
  const cur = CHORDS[k % 4];
  const nxt = CHORDS[(k + 1) % 4];
  const xf = frac > 0.85 ? (frac - 0.85) / 0.15 : 0;
  const amp = 0.05 * (0.55 + 0.45 * intensity(t)) * Math.min(1, t / 2.5) * Math.min(1, (DUR - t) / 2.5);
  let l = 0;
  let r = 0;
  for (const [set, w] of [
    [cur, 1 - xf],
    [nxt, xf],
  ]) {
    if (w <= 0) continue;
    set.forEach((m, j) => {
      const f = midi(m + 12);
      const ph = 2 * Math.PI * f * t;
      const s = Math.sin(ph) + 0.18 * Math.sin(2 * ph) + 0.06 * Math.sin(3 * ph);
      const det = Math.sin(2 * Math.PI * f * 1.003 * t);
      const pan = j % 2 ? 0.62 : 0.38;
      l += w * (s * (1 - pan) + det * 0.4 * pan);
      r += w * (s * pan + det * 0.4 * (1 - pan));
    });
  }
  const lfo = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.11 * t);
  L[i] += l * amp * lfo / 4;
  R[i] += r * amp * lfo / 4;
}

// 2) Pluck arpeggio (eighth notes) with a ping-pong echo.
const pluck = (start, f, vel, pan) => {
  const len = Math.floor(SR * 1.2);
  const s0 = Math.floor(start * SR);
  for (let n = 0; n < len; n++) {
    const t = n / SR;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.28);
    const v = vel * env * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t / 0.08));
    add(s0 + n, v * (1 - pan), v * pan);
    // echoes at 3/8 beat, alternating sides
    for (let e = 1; e <= 3; e++) {
      const d = Math.floor(SR * BEAT * 0.75 * e);
      const g = Math.pow(0.38, e);
      add(s0 + n + d, e % 2 ? v * g * 0.2 : v * g, e % 2 ? v * g : v * g * 0.2);
    }
  }
};
const ARP = [0, 2, 3, 4, 5, 4, 3, 2];
for (let step = 0; step * BEAT / 2 < DUR - 2.5; step++) {
  const t = step * BEAT / 2;
  if (t < 3.6) continue;
  const ch = chordAt(t);
  const m = ch[ARP[step % ARP.length]] + 12;
  const accent = step % 4 === 0 ? 1 : 0.7;
  pluck(t, midi(m), 0.055 * accent * intensity(t), step % 2 ? 0.65 : 0.35);
}

// 3) Sub bass on beats 1 and 3, from bar 3.
for (let b = 0; b * BEAT < DUR - 2.5; b += 2) {
  const t = b * BEAT;
  if (t < BAR * 2) continue;
  const f = midi(chordAt(t)[0] - 12);
  const s0 = Math.floor(t * SR);
  const len = Math.floor(SR * BEAT * 1.8);
  for (let n = 0; n < len; n++) {
    const tt = n / SR;
    const env = Math.min(1, tt / 0.02) * Math.exp(-tt / 0.7);
    const v = 0.11 * intensity(t) * env * Math.sin(2 * Math.PI * f * tt);
    add(s0 + n, v, v);
  }
}

// 4) Soft pulse (felt kick) on beat 1 of each bar during the workflow section.
for (let bar = 0; bar * BAR < DUR; bar++) {
  const t = bar * BAR;
  if (t < 10 || t > 55) continue;
  const s0 = Math.floor(t * SR);
  for (let n = 0; n < SR * 0.35; n++) {
    const tt = n / SR;
    const f = 48 + 40 * Math.exp(-tt / 0.03);
    const v = 0.16 * intensity(t) * Math.exp(-tt / 0.12) * Math.sin(2 * Math.PI * f * tt);
    add(s0 + n, v, v);
  }
}

// 5) Airy swell into the opening and a bell resolve at the end card.
for (let i = 0; i < N; i++) {
  const t = i / SR;
  if (t < 4.2) {
    const env = Math.sin(Math.PI * Math.min(1, t / 4.2)) * 0.05;
    const v = env * (Math.sin(2 * Math.PI * midi(81) * t) * 0.5 + Math.sin(2 * Math.PI * midi(88) * t) * 0.3);
    L[i] += v;
    R[i] += v * 0.9;
  }
}
[[57.5, [74, 78, 81, 85]]].forEach(([t0, notes]) =>
  notes.forEach((m, k) => {
    const s0 = Math.floor((t0 + k * 0.09) * SR);
    for (let n = 0; n < SR * 2.4 && s0 + n < N; n++) {
      const tt = n / SR;
      const v = 0.05 * Math.exp(-tt / 0.9) * (Math.sin(2 * Math.PI * midi(m) * tt) + 0.3 * Math.sin(2 * Math.PI * midi(m) * 2.76 * tt) * Math.exp(-tt / 0.2));
      add(s0 + n, v * (k % 2 ? 0.4 : 0.6), v * (k % 2 ? 0.6 : 0.4));
    }
  }),
);

// Master: gentle saturation, normalise to −3 dBFS, 30 ms fades.
const writeWav = (file, left, right) => {
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(Math.tanh(left[i] * 1.2)), Math.abs(Math.tanh(right[i] * 1.2)));
  const gain = 0.708 / (peak || 1);
  const buf = Buffer.alloc(44 + left.length * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + left.length * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(left.length * 4, 40);
  const fade = Math.floor(SR * 0.03);
  for (let i = 0; i < left.length; i++) {
    const f = Math.min(1, i / fade, (left.length - 1 - i) / fade);
    buf.writeInt16LE(Math.round(Math.tanh(left[i] * 1.2) * gain * f * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.tanh(right[i] * 1.2) * gain * f * 32767), 46 + i * 4);
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, buf);
  console.log(`wrote ${path.relative(root, file)}`);
};

writeWav(path.join(root, 'public/audio/music.wav'), L, R);

// UI click: short filtered tick.
const CN = Math.floor(SR * 0.06);
const cl = new Float32Array(CN);
for (let n = 0; n < CN; n++) {
  const t = n / SR;
  cl[n] = Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * 2400 * t) * 0.8 + Math.exp(-t / 0.018) * Math.sin(2 * Math.PI * 900 * t) * 0.35;
}
writeWav(path.join(root, 'public/audio/click.wav'), cl, cl);
