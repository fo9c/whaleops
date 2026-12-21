// Scene 7 · 成品：一个想法延展出的全部内容，从中心想法卡片向外展开。
// Video tiles show what each task is built from (no fabricated finished videos).
import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {Lightbulb} from 'lucide-react';
import {FlowField} from '../components/FlowField';
import {SceneFrame} from '../components/SceneFrame';
import {Abs, Media, Pill} from '../components/ui';
import {center, rect, type Rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {ease, ramp} from '../lib/motion';
import {Fit, fitBlockSize, useCopy} from '../lib/copy';
import {color, shadow, type} from '../theme';

const DUR = 165;
const IDEA = rect(530, 548, 480, 176);

type Tile = {r: Rect; kind: 'text' | 'image' | 'video'; title: string; meta: string; media?: string; pos?: string; mediaH?: number; body?: string[]; depth: number; inset?: string};

const cam: CamKey[] = [
  {f: 0, x: 960, y: 610, z: 0.9},
  {f: 60, x: 960, y: 590, z: 0.97},
  {f: 165, x: 966, y: 584, z: 1.02},
];

export const Outputs: React.FC = () => {
  const c = useCopy();
  const o = c.outputs;
  const tiles: Tile[] = [
    {r: rect(120, 214, 380, 316), kind: 'text', title: o.copy, meta: o.copyMeta, body: [c.text.selling1, c.text.selling2, c.text.selling3], depth: 1.1},
    {r: rect(120, 548, 380, 502), kind: 'text', title: o.script, meta: o.scriptMeta, body: [c.text.script], depth: 0.9},
    {r: rect(530, 214, 480, 316), kind: 'image', title: o.hero, meta: o.heroMeta, media: 'media/result-tumbler.png', pos: 'center 55%', mediaH: 252, depth: 1.0},
    {r: rect(1040, 214, 330, 426), kind: 'image', title: o.scene, meta: o.sceneMeta, media: 'media/model-tumbler.png', pos: 'center 25%', mediaH: 362, depth: 1.15},
    {r: rect(530, 742, 480, 308), kind: 'video', title: o.firstFrame, meta: o.firstFrameMeta, media: 'media/result-tumbler.png', pos: 'center 60%', mediaH: 244, depth: 0.95},
    {r: rect(1400, 214, 400, 836), kind: 'video', title: o.remake, meta: o.remakeMeta, media: 'media/remake-poster.jpg', pos: 'center 30%', mediaH: 772, depth: 1.2, inset: 'media/reference-tumbler.png'},
    {r: rect(1040, 658, 330, 392), kind: 'video', title: o.presenter, meta: o.presenterMeta, media: 'media/digital-human-storyboard-sample.png', pos: 'center top', mediaH: 328, depth: 0.85},
  ];
  const ic = center(IDEA);
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{opacity: 0.85 * ramp(frame, 0, 20) * (1 - ramp(frame, DUR - 15, 15))}}>
        <OutputsBg />
      </AbsoluteFill>
      <SceneFrame dur={DUR} cam={cam} enterZoom={0.9}>
        {(f) => (
          <>
            <svg width={1920} height={1080} style={{position: 'absolute', left: 0, top: 0, overflow: 'visible'}}>
              {tiles.map((t, i) => {
                const tc = center(t.r);
                const draw = ramp(f, 14 + i * 5, 26, ease.inOutCubic);
                const len = Math.hypot(tc.x - ic.x, tc.y - ic.y);
                return (
                  <line key={i} x1={ic.x} y1={ic.y} x2={tc.x} y2={tc.y} stroke={color.brand} strokeOpacity={0.35} strokeWidth={2} strokeDasharray={`${len}`} strokeDashoffset={len * (1 - draw)} />
                );
              })}
            </svg>
            {tiles.map((t, i) => (
              <OutputTile key={i} t={t} f={f} i={i} from={ic} />
            ))}
            <Abs r={IDEA} style={{borderRadius: 18, background: '#fff', border: `2px solid ${color.brand}`, boxShadow: '0 30px 60px -28px rgba(77,107,254,0.55)', padding: '22px 26px', boxSizing: 'border-box', transform: `scale(${0.96 + 0.04 * ramp(f, 0, 16, ease.outBack)})`}}>
              <div style={{display: 'flex', alignItems: 'center', gap: 10, color: color.brand}}>
                <Lightbulb size={22} />
                <Fit text={c.rail.idea} max={type.label} min={12} width={300} weight={700} />
              </div>
              <Fit text={o.center} max={type.body + 5} min={14} width={IDEA.w - 52} weight={700} style={{marginTop: 10}} />
              <div style={{marginTop: 8, fontSize: type.meta, lineHeight: 1.5, color: color.muted, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical'}}>{c.task.idea}</div>
            </Abs>
          </>
        )}
      </SceneFrame>
    </AbsoluteFill>
  );
};

const OutputsBg: React.FC = () => <FlowField offset={1575} dolly={0.6} />;

const OutputTile: React.FC<{t: Tile; f: number; i: number; from: {x: number; y: number}}> = ({t, f, i, from}) => {
  const c = useCopy();
  const a = ramp(f, 8 + i * 6, 24, ease.outCubic);
  const tc = center(t.r);
  const float = Math.sin(f / 38 + i * 1.3) * 5 * t.depth;
  const dx = (from.x - tc.x) * (1 - a);
  const dy = (from.y - tc.y) * (1 - a) + float;
  const tag = t.kind === 'text' ? c.outputs.typeText : t.kind === 'image' ? c.outputs.typeImage : c.outputs.typeVideo;
  const mh = t.mediaH ?? 0;
  return (
    <Abs
      r={t.r}
      style={{
        opacity: a, transform: `translate(${dx}px, ${dy}px) scale(${0.55 + 0.45 * a})`, borderRadius: 16, background: '#fff',
        border: `1px solid ${color.line}`, boxShadow: shadow.float, overflow: 'hidden',
      }}
    >
      {t.media && (
        <div style={{height: mh, overflow: 'hidden', position: 'relative'}}>
          <Media src={t.media} position={t.pos} />
          {t.inset && (
            <div style={{position: 'absolute', right: 16, bottom: 16, width: 170, height: 120, borderRadius: 12, overflow: 'hidden', border: '3px solid #fff', boxShadow: shadow.float}}>
              <Media src={t.inset} />
            </div>
          )}
        </div>
      )}
      {t.body && (() => {
        const list = t.body.length > 1;
        const size = fitBlockSize(t.body, {width: t.r.w - 48 - (list ? 24 : 0), height: t.r.h - 64 - 76, max: list ? type.label + 1 : type.body + 4, min: 12, lineHeight: list ? 1.5 : 1.7, gap: 12});
        return (
          <div style={{padding: '60px 24px 0', display: 'flex', flexDirection: 'column', gap: 12}}>
            {t.body.map((line, k) => (
              <div key={k} style={{display: 'flex', gap: 10, fontSize: size, lineHeight: list ? 1.5 : 1.7, color: color.inkSoft}}>
                {list && <span style={{color: color.brand, fontWeight: 700, width: 14, flex: 'none'}}>{k + 1}</span>}
                <span>{line}</span>
              </div>
            ))}
          </div>
        );
      })()}
      <div style={{position: 'absolute', left: 16, top: 16}}>
        <Pill tone={t.kind === 'video' ? 'brand' : t.kind === 'image' ? 'ok' : 'muted'} style={{background: 'rgba(255,255,255,0.94)', height: 28, fontSize: 13}}>{tag}</Pill>
      </div>
      <div style={{position: 'absolute', left: 18, right: 18, bottom: 12, height: 44}}>
        <Fit text={t.title} max={type.label + 1} min={12} width={t.r.w - 36} weight={700} />
        <Fit text={t.meta} max={type.meta - 1} min={10} width={t.r.w - 36} weight={400} style={{color: color.muted, marginTop: 1}} />
      </div>
    </Abs>
  );
};

export const OUTPUTS_DUR = DUR;
