// Cursor paths anchored to component rectangles (never to text length).
import {clamp, ease} from './motion';

export type Pt = {x: number; y: number};
export type Rect = {x: number; y: number; w: number; h: number};
export type CursorKey = {f: number; x: number; y: number};
export type CursorTrack = {keys: CursorKey[]; clicks: number[]; show: [number, number]};

export const rect = (x: number, y: number, w: number, h: number): Rect => ({x, y, w, h});
export const center = (r: Rect, dx = 0, dy = 0): Pt => ({x: r.x + r.w / 2 + dx, y: r.y + r.h / 2 + dy});

/** Builder: `path(f, pt).move(f0, f1, pt).click(f)` — holds between moves create the
 *  move → pause → click rhythm. */
export const path = (f: number, p: Pt) => {
  const keys: CursorKey[] = [{f, ...p}];
  const clicks: number[] = [];
  const api = {
    move(from: number, to: number, q: Pt) {
      const last = keys[keys.length - 1];
      if (from > last.f) keys.push({f: from, x: last.x, y: last.y});
      keys.push({f: to, ...q});
      return api;
    },
    click(at: number) {
      clicks.push(at);
      return api;
    },
    done(show: [number, number]): CursorTrack {
      return {keys, clicks, show};
    },
  };
  return api;
};

export const cursorAt = (track: CursorTrack, f: number): Pt => {
  const k = track.keys;
  if (f <= k[0].f) return k[0];
  for (let i = 1; i < k.length; i++) {
    const b = k[i];
    if (f <= b.f) {
      const a = k[i - 1];
      const t = ease.inOutCubic(clamp((f - a.f) / Math.max(1, b.f - a.f)));
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      // Gentle arc perpendicular to the direction of travel, like a real hand.
      const arc = Math.sin(Math.PI * t) * Math.min(60, dist * 0.08);
      const nx = dist ? -dy / dist : 0;
      const ny = dist ? dx / dist : 0;
      return {x: a.x + dx * t + nx * arc, y: a.y + dy * t + ny * arc};
    }
  }
  return k[k.length - 1];
};
