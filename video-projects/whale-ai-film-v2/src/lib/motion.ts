// Deterministic, frame-driven motion helpers. No timers, no randomness.

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const ease = {
  linear: (t: number) => t,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inCubic: (t: number) => t * t * t,
  outQuint: (t: number) => 1 - Math.pow(1 - t, 5),
  outExpo: (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  // Slight overshoot for UI elements popping into place.
  outBack: (t: number) => {
    const c1 = 1.25;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
};
export type Ease = (t: number) => number;

/** 0→1 progress of `f` across [start, start+dur], eased. */
export const ramp = (f: number, start: number, dur: number, e: Ease = ease.inOutCubic) =>
  dur <= 0 ? (f >= start ? 1 : 0) : e(clamp((f - start) / dur));

/** Fade in at `start`, optionally fade out at `end`. */
export const window01 = (f: number, start: number, inDur: number, end = Infinity, outDur = 10) =>
  Math.min(ramp(f, start, inDur, ease.outCubic), 1 - ramp(f, end - outDur, outDur, ease.inCubic));

/** Piecewise keyframed value with per-segment easing. */
export const keyed = (f: number, keys: Array<[number, number]>, e: Ease = ease.inOutCubic) => {
  if (f <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [f1, v1] = keys[i];
    const [f0, v0] = keys[i - 1];
    if (f <= f1) return lerp(v0, v1, e(clamp((f - f0) / Math.max(1, f1 - f0))));
  }
  return keys[keys.length - 1][1];
};

/** Typewriter: reveals a fixed fraction of the string over a fixed duration,
 *  so timing never depends on text length (safe for localisation). */
export const typed = (text: string, f: number, start: number, dur: number) => {
  const chars = Array.from(text);
  const n = Math.round(chars.length * clamp((f - start) / Math.max(1, dur)));
  return chars.slice(0, n).join('');
};
export const typing = (f: number, start: number, dur: number) => f >= start && f < start + dur;

/** Button press: quick dip then settle, centred on the click frame. */
export const press = (f: number, clickF: number) => {
  const d = f - clickF;
  if (d < -3 || d > 9) return 1;
  if (d < 0) return 1 - 0.035 * ((d + 3) / 3);
  return 1 - 0.035 * (1 - ease.outCubic(d / 9));
};

/** Blinking caret, deterministic. */
export const caret = (f: number) => (Math.floor(f / 15) % 2 === 0 ? 1 : 0);
