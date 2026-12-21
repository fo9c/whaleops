// Screen-Studio-style camera: keyframed focus/zoom, eased between keys, then passed
// through a critically damped spring so motion is continuous and lags slightly behind
// the cursor. Everything is simulated from frame 0, so any frame renders identically.
import {clamp, ease} from './motion';
import {W, H} from '../theme';

export type CamKey = {f: number; x: number; y: number; z: number};
export type CamState = {x: number; y: number; z: number; vx: number; vy: number; vz: number};

const target = (keys: CamKey[], f: number) => {
  if (f <= keys[0].f) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i];
    if (f <= b.f) {
      const a = keys[i - 1];
      const t = ease.inOutCubic(clamp((f - a.f) / Math.max(1, b.f - a.f)));
      // Zoom interpolates in log space so 1x→2x feels as even as 2x→4x.
      return {
        f,
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t),
      };
    }
  }
  return keys[keys.length - 1];
};

const cache = new WeakMap<CamKey[], CamState[]>();
const OMEGA = 0.2; // spring stiffness per frame (≈ 0.4 s settle)
const SUB = 4;

const simulate = (keys: CamKey[], until: number) => {
  const out: CamState[] = [];
  const t0 = target(keys, 0);
  let x = t0.x, y = t0.y, lz = Math.log(t0.z);
  let vx = 0, vy = 0, vz = 0;
  for (let f = 0; f <= until; f++) {
    const t = target(keys, f);
    const tl = Math.log(t.z);
    for (let s = 0; s < SUB; s++) {
      const dt = 1 / SUB;
      const ax = -2 * OMEGA * vx - OMEGA * OMEGA * (x - t.x);
      const ay = -2 * OMEGA * vy - OMEGA * OMEGA * (y - t.y);
      const az = -2 * OMEGA * vz - OMEGA * OMEGA * (lz - tl);
      vx += ax * dt; vy += ay * dt; vz += az * dt;
      x += vx * dt; y += vy * dt; lz += vz * dt;
    }
    out.push({x, y, z: Math.exp(lz), vx, vy, vz});
  }
  return out;
};

export const camAt = (keys: CamKey[], f: number): CamState => {
  const frame = Math.max(0, Math.floor(f));
  let arr = cache.get(keys);
  if (!arr || arr.length <= frame) {
    arr = simulate(keys, Math.max(frame, keys[keys.length - 1].f + 90));
    cache.set(keys, arr);
  }
  return arr[frame];
};

/** World (stage) coordinates → screen pixels for a given camera. */
export const toScreen = (cam: {x: number; y: number; z: number}, px: number, py: number) => ({
  x: (px - cam.x) * cam.z + W / 2,
  y: (py - cam.y) * cam.z + H / 2,
});

export const camTransform = (cam: {x: number; y: number; z: number}) =>
  `translate(${W / 2}px, ${H / 2}px) scale(${cam.z}) translate(${-cam.x}px, ${-cam.y}px)`;
