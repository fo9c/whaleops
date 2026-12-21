// Screen-space caption and workflow rail. They sit above the camera so they never
// scale or blur, and they tie every scene back to the single creation task.
import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Check} from 'lucide-react';
import {color, type} from '../theme';
import {RAIL, SCENES, type SceneId} from '../timeline';
import {clamp, ease, ramp} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';

const CAPTION_SCENES: SceneId[] = ['idea', 'text', 'image', 'video', 'remake', 'presenter', 'outputs'];
const SHOW_FROM = 112;
const SHOW_UNTIL = 1735;

export const Overlay: React.FC = () => {
  const f = useCurrentFrame();
  const c = useCopy();
  const vis = Math.min(ramp(f, SHOW_FROM, 18, ease.outCubic), 1 - ramp(f, SHOW_UNTIL - 14, 14, ease.inCubic));
  if (vis <= 0) return null;
  return (
    <AbsoluteFill style={{opacity: vis, pointerEvents: 'none'}}>
      {/* Scrim keeps the caption legible when the camera zooms UI underneath it. */}
      <div style={{position: 'absolute', left: 0, top: 0, width: '100%', height: 250, background: 'linear-gradient(180deg, rgba(242,245,249,1) 0%, rgba(242,245,249,0.98) 58%, rgba(242,245,249,0.75) 72%, rgba(242,245,249,0) 100%)'}} />
      {CAPTION_SCENES.map((id, i) => {
        const s = SCENES.find((x) => x.id === id)!;
        const start = s.from + 7;
        const next = CAPTION_SCENES[i + 1];
        const end = next ? SCENES.find((x) => x.id === next)!.from + 7 : SHOW_UNTIL + 20;
        if (f < start || f > end + 4) return null;
        // Outgoing caption clears just before the next one slides in — never overlapping.
        const inT = ramp(f, start + 4, 16, ease.outCubic);
        const outT = ramp(f, end - 8, 10, ease.inCubic);
        const o = inT * (1 - outT);
        if (o <= 0) return null;
        const cap = c.captions[id as keyof typeof c.captions] as {kicker: string; title: string};
        return (
          <div key={id} style={{position: 'absolute', left: 96, top: 54, opacity: o, transform: `translateY(${(1 - inT) * 14 - outT * 8}px)`}}>
            <div style={{display: 'flex', alignItems: 'center', gap: 10, color: color.brand, fontSize: type.kicker, fontWeight: 600, letterSpacing: c.meta.letterSpacing}}>
              <span style={{width: 22, height: 2, background: color.brand, borderRadius: 2}} />
              {cap.kicker}
            </div>
            <Fit
              text={cap.title}
              max={type.headline * c.meta.titleScale}
              min={30}
              width={1080}
              weight={650}
              style={{color: color.ink, marginTop: 10, letterSpacing: c.meta.headlineLetterSpacing}}
            />
          </div>
        );
      })}
      <Rail f={f} />
    </AbsoluteFill>
  );
};

const NODE_W = 96;
const Rail: React.FC<{f: number}> = ({f}) => {
  const c = useCopy();
  // Rail progress follows the scene table: a node becomes active when its scene starts.
  const starts = RAIL.map((id) => SCENES.find((s) => s.rail === id)!.from + 7);
  const idx = starts.reduce((acc, s, i) => (f >= s ? i : acc), 0);
  const seg = idx < RAIL.length - 1 ? clamp((f - starts[idx]) / (starts[idx + 1] - starts[idx])) : 1;
  const fill = (idx + ease.inOutSine(seg)) / (RAIL.length - 1);
  const width = NODE_W * (RAIL.length - 1);
  return (
    <div style={{position: 'absolute', right: 96 + NODE_W / 2, top: 66, width, height: 70}}>
      <div style={{position: 'absolute', left: 0, top: 11, width, height: 2, background: color.line, borderRadius: 2}} />
      <div style={{position: 'absolute', left: 0, top: 11, width: width * Math.min(1, fill), height: 2, background: color.brand, borderRadius: 2}} />
      {RAIL.map((id, i) => {
        const on = ramp(f, starts[i], 12, ease.outBack);
        const done = i < idx;
        const active = i === idx;
        return (
          <div key={id} style={{position: 'absolute', left: i * NODE_W - NODE_W / 2, top: 0, width: NODE_W, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10}}>
            <div
              style={{
                width: 24, height: 24, borderRadius: 24, boxSizing: 'border-box',
                background: done ? color.brand : active ? '#fff' : color.surface,
                border: `2px solid ${done || active ? color.brand : color.lineStrong}`,
                boxShadow: active ? `0 0 0 ${4 + 2 * on}px rgba(77,107,254,${0.14 * on})` : 'none',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              {done ? <Check size={14} color="#fff" strokeWidth={3} /> : active ? <div style={{width: 8, height: 8, borderRadius: 8, background: color.brand}} /> : null}
            </div>
            <Fit text={c.rail[id]} max={16} min={11} width={NODE_W - 6} weight={active ? 650 : 500} style={{textAlign: 'center', color: active ? color.ink : done ? color.inkSoft : color.faint}} />
          </div>
        );
      })}
    </div>
  );
};
