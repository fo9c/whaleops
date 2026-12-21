// Film-only reconstructions of Whale AI interface components.
// Simplified and enlarged versions of the real controls; all text comes from locales.
import React from 'react';
import {Img, staticFile} from 'remotion';
import {Check, ChevronDown, LoaderCircle, Zap, type LucideIcon} from 'lucide-react';
import {color, font, radius, shadow, type} from '../theme';
import {press, ramp, ease, clamp} from '../lib/motion';
import type {Rect} from '../lib/cursor';
import {Fit, useCopy} from '../lib/copy';

export const Abs: React.FC<{r: Rect; style?: React.CSSProperties; children?: React.ReactNode}> = ({r, style, children}) => (
  <div style={{position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, ...style}}>{children}</div>
);

export const IconTile: React.FC<{icon: LucideIcon; size?: number; active?: boolean; style?: React.CSSProperties}> = ({icon: Icon, size = 44, active, style}) => (
  <div
    style={{
      width: size, height: size, borderRadius: size * 0.27, flex: 'none',
      background: active ? color.brand : color.brandSoft,
      display: 'flex', alignItems: 'center', justifyContent: 'center', ...style,
    }}
  >
    <Icon size={size * 0.48} color={active ? '#fff' : color.brand} strokeWidth={1.9} />
  </div>
);

export const CardTitle: React.FC<{icon?: LucideIcon; title: string; width?: number; right?: React.ReactNode}> = ({icon: Icon, title, width = 400, right}) => {
  const c = useCopy();
  return (
    <div style={{display: 'flex', alignItems: 'center', gap: 10, height: 28}}>
      {Icon && <Icon size={21} color={color.inkSoft} strokeWidth={1.8} />}
      <Fit text={title} max={type.cardTitle * c.meta.uiScale} min={14} width={width} weight={600} style={{color: color.ink}} />
      <div style={{marginLeft: 'auto'}}>{right}</div>
    </div>
  );
};

export const Card: React.FC<{
  r: Rect;
  icon?: LucideIcon;
  title?: string;
  right?: React.ReactNode;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  pad?: number;
}> = ({r, icon, title, right, style, children, pad = 20}) => (
  <Abs
    r={r}
    style={{
      background: color.surface, borderRadius: radius.surface, border: `1px solid ${color.line}`,
      boxShadow: shadow.card, padding: pad, boxSizing: 'border-box', ...style,
    }}
  >
    {title && <CardTitle icon={icon} title={title} width={r.w - pad * 2 - 40} right={right} />}
    {children}
  </Abs>
);

/** Primary action button (video-generation-primary): cobalt, Zap icon, press feedback. */
export const PrimaryButton: React.FC<{
  r: Rect;
  f: number;
  label: string;
  clicks?: number[];
  enabled?: number; // 0..1 → disabled look to enabled
  icon?: LucideIcon | null;
  busy?: boolean;
}> = ({r, f, label, clicks = [], enabled = 1, icon = Zap, busy}) => {
  const c = useCopy();
  const s = clicks.reduce((acc, k) => acc * press(f, k), 1);
  const Icon = busy ? LoaderCircle : icon;
  return (
    <Abs
      r={r}
      style={{
        borderRadius: radius.control + 2,
        background: `color-mix(in srgb, ${color.brand} ${55 + 45 * enabled}%, #ffffff)`,
        boxShadow: enabled > 0.5 ? '0 10px 22px -12px rgba(77,107,254,0.8)' : 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#fff',
        transform: `scale(${s})`,
      }}
    >
      {Icon && <Icon size={22} strokeWidth={2} style={busy ? {transform: `rotate(${f * 12}deg)`} : undefined} />}
      <Fit text={label} max={type.body * 1.05 * c.meta.uiScale} min={13} width={r.w - 80} weight={600} style={{textAlign: 'center', width: 'auto', maxWidth: r.w - 80}} />
    </Abs>
  );
};

export const BrandDot: React.FC<{r: Rect; text?: string}> = ({r, text}) => {
  const c = useCopy();
  return (
    <Abs r={r} style={{display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: color.muted, fontSize: type.meta}}>
      <span style={{width: 7, height: 7, borderRadius: 7, background: color.ok, boxShadow: `0 0 0 3px ${color.ok}22`}} />
      {text ?? c.common.brandDot}
    </Abs>
  );
};

/** Two-line select card used for ratio / quality presets. */
export const SelectCard: React.FC<{r: Rect; icon: LucideIcon; label: string; hint: string; highlight?: number}> = ({r, icon: Icon, label, hint, highlight = 0}) => (
  <Abs
    r={r}
    style={{
      borderRadius: 10, background: color.surfaceSoft,
      border: `1px solid color-mix(in srgb, ${color.brand} ${highlight * 100}%, ${color.line})`,
      display: 'flex', alignItems: 'center', gap: 12, padding: '0 14px 0 16px', boxSizing: 'border-box',
    }}
  >
    <Icon size={24} color={color.inkSoft} strokeWidth={1.6} />
    <div style={{flex: 1, minWidth: 0}}>
      <Fit text={label} max={type.label + 1} min={12} width={r.w - 100} weight={600} style={{color: color.ink}} />
      <Fit text={hint} max={type.meta - 1} min={11} width={r.w - 100} weight={400} style={{color: color.muted}} />
    </div>
    <ChevronDown size={18} color={color.faint} />
  </Abs>
);

export const Spinner: React.FC<{f: number; size?: number; c?: string}> = ({f, size = 20, c = color.brand}) => (
  <LoaderCircle size={size} color={c} strokeWidth={2.2} style={{transform: `rotate(${f * 10}deg)`, flex: 'none'}} />
);

export const CheckDot: React.FC<{size?: number; on?: number}> = ({size = 22, on = 1}) => (
  <div
    style={{
      width: size, height: size, borderRadius: size, flex: 'none',
      background: color.brand, transform: `scale(${0.4 + 0.6 * ease.outBack(clamp(on))})`, opacity: clamp(on * 2),
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}
  >
    <Check size={size * 0.62} color="#fff" strokeWidth={3} />
  </div>
);

export const Progress: React.FC<{value: number; width: number | string; height?: number}> = ({value, width, height = 6}) => (
  <div style={{width, height, borderRadius: height, background: color.surfaceSunken, overflow: 'hidden'}}>
    <div style={{width: `${clamp(value) * 100}%`, height: '100%', borderRadius: height, background: `linear-gradient(90deg, ${color.brand}, #7B93FF)`}} />
  </div>
);

export const Media: React.FC<{src: string; style?: React.CSSProperties; fit?: 'cover' | 'contain'; position?: string}> = ({src, style, fit = 'cover', position = 'center'}) => (
  <Img src={staticFile(src)} style={{width: '100%', height: '100%', objectFit: fit, objectPosition: position, display: 'block', ...style}} />
);

export const Pill: React.FC<{children: React.ReactNode; tone?: 'brand' | 'ok' | 'muted'; style?: React.CSSProperties}> = ({children, tone = 'brand', style}) => {
  const map = {
    brand: [color.brandSoft, color.brandDeep, color.brandLine],
    ok: [color.okSoft, '#147a5c', '#BFE6D8'],
    muted: [color.surfaceSunken, color.muted, color.line],
  } as const;
  const [bg, fg, bd] = map[tone];
  return (
    <div
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px', borderRadius: 999,
        background: bg, color: fg, border: `1px solid ${bd}`, fontSize: type.meta, fontWeight: 600, whiteSpace: 'nowrap', ...style,
      }}
    >
      {children}
    </div>
  );
};

/** Equal-width step navigation (e.g. 确认规则 / 审核分镜 / 生成视频). */
export const StepNav: React.FC<{r: Rect; steps: string[]; active: number; done: number[]; f: number; doneAt?: number[]}> = ({r, steps, active, done, f, doneAt = []}) => {
  const w = (r.w - (steps.length - 1) * 8) / steps.length;
  return (
    <Abs r={r} style={{display: 'flex', gap: 8}}>
      {steps.map((s, i) => {
        const isActive = i === active;
        const isDone = done.includes(i);
        const pop = doneAt[i] !== undefined ? ramp(f, doneAt[i], 12, ease.linear) : 1;
        return (
          <div
            key={i}
            style={{
              width: w, height: r.h, borderRadius: 10, boxSizing: 'border-box',
              background: isActive ? color.brandSoft : color.surfaceSoft,
              border: `1px solid ${isActive ? color.brandLine : color.line}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            {isDone ? (
              <CheckDot size={20} on={pop} />
            ) : (
              <div
                style={{
                  width: 20, height: 20, borderRadius: 20, flex: 'none', fontSize: 12, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: isActive ? color.brand : color.surfaceSunken, color: isActive ? '#fff' : color.faint,
                }}
              >
                {i + 1}
              </div>
            )}
            <Fit text={s} max={type.label - 1} min={11} width={w - 48} weight={isActive ? 600 : 500} style={{color: isActive ? color.brandDeep : isDone ? color.inkSoft : color.faint, width: 'auto', maxWidth: w - 48}} />
          </div>
        );
      })}
    </Abs>
  );
};

export const textStyle = (size: number, weight = 400, c: string = color.ink): React.CSSProperties => ({
  fontSize: size, fontWeight: weight, color: c, fontFamily: font.family,
});
