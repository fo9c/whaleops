// Opening and closing frames, both over the Three.js flow field.
import React from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from 'remotion';
import {FlowField} from '../components/FlowField';
import {Fit, useCopy} from '../lib/copy';
import {ease, ramp} from '../lib/motion';
import {color, font, type} from '../theme';

export const Opening: React.FC = () => {
  const f = useCurrentFrame();
  const c = useCopy();
  const bg = ramp(f, 0, 24, ease.outCubic) * (1 - ramp(f, 100, 20, ease.inCubic));
  const out = ramp(f, 82, 22, ease.inCubic);
  const mark = ramp(f, 8, 26, ease.outBack);
  const title = ramp(f, 24, 30, ease.outQuint);
  const sub = ramp(f, 44, 22, ease.outCubic);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{opacity: bg * 0.9}}>
        <FlowField dolly={f / 60} />
      </AbsoluteFill>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse 50% 40% at 50% 46%, rgba(245,247,251,0.92), rgba(245,247,251,0) 100%)', opacity: bg}} />
      <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', flexDirection: 'column', opacity: 1 - out, transform: `scale(${1 + out * 0.08})`}}>
        <Img src={staticFile('media/whale-mark.png')} style={{height: 112, opacity: Math.min(1, mark * 1.4), transform: `translateY(${(1 - mark) * 18}px) scale(${0.85 + 0.15 * mark})`}} />
        <div style={{marginTop: 34, clipPath: `inset(-20% ${(1 - title) * 100}% -20% 0)`, transform: `translateY(${(1 - title) * 10}px)`}}>
          <Fit text={c.captions.opening.title} max={type.display * c.meta.displayScale} min={44} width={1500} weight={700} style={{color: color.ink, textAlign: 'center', letterSpacing: c.meta.headlineLetterSpacing}} />
        </div>
        <div style={{marginTop: 22, opacity: sub, transform: `translateY(${(1 - sub) * 10}px)`}}>
          <Fit text={c.captions.opening.sub} max={28} min={18} width={1200} weight={500} style={{color: color.muted, textAlign: 'center', letterSpacing: '0.04em'}} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const End: React.FC = () => {
  const f = useCurrentFrame();
  const c = useCopy();
  // Text waits until the outputs grid has cleared (15-frame overlap).
  const a = ramp(f, 12, 22, ease.outCubic);
  const b = ramp(f, 22, 22, ease.outCubic);
  const d = ramp(f, 32, 20, ease.outCubic);
  return (
    <AbsoluteFill style={{opacity: ramp(f, 0, 14)}}>
      <AbsoluteFill style={{opacity: 0.85}}>
        <FlowField offset={1725} dolly={0.6 + f / 80} />
      </AbsoluteFill>
      <AbsoluteFill style={{background: 'radial-gradient(ellipse 48% 42% at 50% 46%, rgba(245,247,251,0.95), rgba(245,247,251,0) 100%)'}} />
      <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', flexDirection: 'column'}}>
        <div style={{display: 'flex', alignItems: 'center', gap: 26, opacity: a, transform: `translateY(${(1 - a) * 16}px)`}}>
          <Img src={staticFile('media/whale-mark.png')} style={{height: 104}} />
          <div style={{fontFamily: font.cjkFirst, fontSize: 84, fontWeight: 750, color: color.brand, letterSpacing: '0.02em', whiteSpace: 'nowrap'}}>{c.brand.name}</div>
        </div>
        <div style={{marginTop: 30, opacity: b, transform: `translateY(${(1 - b) * 12}px)`}}>
          <Fit text={c.end.tagline} max={40 * c.meta.titleScale} min={24} width={1400} weight={650} style={{color: color.ink, textAlign: 'center', letterSpacing: c.meta.headlineLetterSpacing}} />
        </div>
        <div style={{marginTop: 18, opacity: b, display: 'flex', alignItems: 'center', gap: 14, color: color.muted, fontSize: 24, fontWeight: 500}}>
          <span>{c.brand.category}</span>
          <span style={{width: 5, height: 5, borderRadius: 5, background: color.silver}} />
          <span>{c.end.modes}</span>
        </div>
      </AbsoluteFill>
      <div style={{position: 'absolute', left: 0, right: 0, bottom: 54, display: 'flex', justifyContent: 'center', opacity: d}}>
        <Fit text={c.end.disclaimer} max={17} min={12} width={1500} weight={400} style={{color: color.faint, textAlign: 'center'}} />
      </div>
    </AbsoluteFill>
  );
};
