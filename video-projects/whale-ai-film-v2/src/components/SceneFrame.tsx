// A scene = a world-space stage viewed through the smoothed camera, plus a cursor
// overlay in screen space. Scene entry/exit is a continuous push (zoom + fade), so
// consecutive scenes read as one camera move rather than slides.
import React from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from 'remotion';
import {camAt, camTransform, toScreen, type CamKey} from '../lib/camera';
import {cursorAt, type CursorTrack} from '../lib/cursor';
import {clamp, ease, lerp, ramp} from '../lib/motion';
import {color, font, radius, shadow, type, W, H} from '../theme';
import type {LucideIcon} from 'lucide-react';
import {Fit, useCopy} from '../lib/copy';
import {IconTile} from './ui';

export const ENTER = 15;
export const EXIT = 15;

export type SceneProps = {
  dur: number;
  cam: CamKey[];
  cursor?: CursorTrack;
  enter?: number;
  exit?: number;
  enterZoom?: number;
  exitZoom?: number;
  children: (f: number) => React.ReactNode;
};

export const sceneCamera = (p: Pick<SceneProps, 'dur' | 'cam' | 'enter' | 'exit' | 'enterZoom' | 'exitZoom'>, f: number) => {
  const enter = p.enter ?? ENTER;
  const exit = p.exit ?? EXIT;
  const inT = ramp(f, 0, enter, ease.outCubic);
  const outT = ramp(f, p.dur - exit, exit, ease.inCubic);
  const cam = camAt(p.cam, f);
  const z = cam.z * lerp(p.enterZoom ?? 0.93, 1, inT) * lerp(1, p.exitZoom ?? 1.12, outT);
  return {cam: {...cam, z}, opacity: inT * (1 - outT), inT, outT};
};

export const SceneFrame: React.FC<SceneProps> = (props) => {
  const f = useCurrentFrame();
  const {cam, opacity} = sceneCamera(props, f);
  // Inertia tilt: a hint of 3D while the camera travels, exactly flat when at rest
  // (no 3D transform at all) so resting text stays crisp.
  const ry = clamp(cam.vx * 0.045, -2.2, 2.2);
  const rx = clamp(-cam.vy * 0.045, -1.8, 1.8);
  const tilted = Math.abs(rx) > 0.04 || Math.abs(ry) > 0.04;
  return (
    <AbsoluteFill style={{opacity, overflow: 'hidden'}}>
      <ParallaxLayer cam={cam} />
      <AbsoluteFill style={tilted ? {transform: `perspective(2600px) rotateX(${rx}deg) rotateY(${ry}deg)`, transformOrigin: '50% 50%'} : undefined}>
        <div style={{position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '0 0', transform: camTransform(cam)}}>
          {props.children(f)}
        </div>
      </AbsoluteFill>
      {props.cursor && <CursorOverlay track={props.cursor} cam={cam} f={f} />}
    </AbsoluteFill>
  );
};

/** Soft out-of-focus shapes that move slower than the UI to suggest depth. */
const ParallaxLayer: React.FC<{cam: {x: number; y: number; z: number}}> = ({cam}) => {
  const k = 0.35;
  const s = Math.pow(cam.z, 0.35);
  const blobs = [
    {x: 260, y: 220, r: 420, c: 'rgba(120,145,255,0.16)'},
    {x: 1680, y: 860, r: 520, c: 'rgba(160,178,205,0.20)'},
    {x: 1500, y: 140, r: 300, c: 'rgba(77,107,254,0.08)'},
  ];
  return (
    <AbsoluteFill style={{transform: `translate(${W / 2}px, ${H / 2}px) scale(${s}) translate(${-(W / 2 + (cam.x - W / 2) * k)}px, ${-(H / 2 + (cam.y - H / 2) * k)}px)`, transformOrigin: '0 0'}}>
      {blobs.map((b, i) => (
        <div key={i} style={{position: 'absolute', left: b.x - b.r, top: b.y - b.r, width: b.r * 2, height: b.r * 2, borderRadius: '50%', background: `radial-gradient(circle, ${b.c} 0%, rgba(255,255,255,0) 70%)`}} />
      ))}
    </AbsoluteFill>
  );
};

const CursorOverlay: React.FC<{track: CursorTrack; cam: {x: number; y: number; z: number}; f: number}> = ({track, cam, f}) => {
  const vis = Math.min(ramp(f, track.show[0], 8, ease.outCubic), 1 - ramp(f, track.show[1] - 8, 8, ease.inCubic));
  if (vis <= 0) return null;
  const p = cursorAt(track, f);
  const s = toScreen(cam, p.x, p.y);
  const scale = 0.95 + 0.3 * (Math.sqrt(cam.z) - 1);
  let dip = 1;
  const ripples: React.ReactNode[] = [];
  for (const c of track.clicks) {
    const d = f - c;
    if (d >= -3 && d < 8) dip = Math.min(dip, d < 0 ? 1 - 0.14 * ((d + 3) / 3) : 0.86 + 0.14 * ease.outCubic(d / 8));
    if (d >= 0 && d < 18) {
      const t = d / 18;
      const at = cursorAt(track, c);
      const sp = toScreen(cam, at.x, at.y);
      const rr = (10 + 34 * ease.outCubic(t)) * scale;
      ripples.push(
        <div key={c} style={{position: 'absolute', left: sp.x - rr, top: sp.y - rr, width: rr * 2, height: rr * 2, borderRadius: '50%', border: `2px solid rgba(77,107,254,${0.55 * (1 - t)})`, background: `rgba(77,107,254,${0.12 * (1 - t)})`}} />,
      );
    }
  }
  return (
    <AbsoluteFill style={{pointerEvents: 'none', opacity: vis}}>
      {ripples}
      <svg
        width={34}
        height={34}
        viewBox="0 0 34 34"
        style={{position: 'absolute', left: s.x - 4, top: s.y - 3, transform: `scale(${scale * dip})`, transformOrigin: '4px 3px', filter: 'drop-shadow(0 4px 6px rgba(15,23,41,0.28))'}}
      >
        <path d="M5 3 L5 26 L11 20.5 L15 30 L19.5 28 L15.5 18.8 L23.5 18.8 Z" fill="#0F1729" stroke="#fff" strokeWidth={2} strokeLinejoin="round" />
      </svg>
    </AbsoluteFill>
  );
};

// ---- App window chrome --------------------------------------------------------------
export const WIN = {x: 140, y: 196, w: 1640, h: 850};
export const LEFT = {x: 164, w: 560};
export const RIGHT = {x: 744, w: 1012};
export const TOP = 284; // first content row
export const BOTTOM = 1030;

export const AppWindow: React.FC<{icon: LucideIcon; title: string; sub: string; children?: React.ReactNode; right?: React.ReactNode}> = ({icon, title, sub, children, right}) => {
  const c = useCopy();
  return (
    <>
      <div
        style={{
          position: 'absolute', left: WIN.x, top: WIN.y, width: WIN.w, height: WIN.h, borderRadius: radius.window,
          background: 'linear-gradient(180deg, rgba(250,251,253,0.97), rgba(241,244,249,0.97))',
          boxShadow: shadow.window, border: '1px solid rgba(255,255,255,0.9)',
        }}
      />
      <div style={{position: 'absolute', left: WIN.x + 28, top: WIN.y + 14, height: 60, display: 'flex', alignItems: 'center', gap: 14}}>
        <Img src={staticFile('media/whale-mark.png')} style={{height: 30}} />
        <div style={{fontSize: 21, fontWeight: 700, color: color.brand, fontFamily: font.cjkFirst, letterSpacing: '0.01em', whiteSpace: 'nowrap'}}>{c.brand.name}</div>
        <div style={{width: 1, height: 26, background: color.line, margin: '0 8px'}} />
        <IconTile icon={icon} size={40} />
        <div>
          <Fit text={title} max={type.windowTitle * c.meta.uiScale} min={16} width={520} weight={650} style={{color: color.ink}} />
          <Fit text={sub} max={type.meta} min={12} width={620} weight={400} style={{color: color.muted, marginTop: 1}} />
        </div>
      </div>
      {right}
      <div style={{position: 'absolute', left: WIN.x, top: WIN.y + 74, width: WIN.w, height: 1, background: color.line}} />
      {children}
    </>
  );
};
