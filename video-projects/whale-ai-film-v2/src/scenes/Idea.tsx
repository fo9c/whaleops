// Scene 1 · 想法：首页创作框。输入想法 → 打开创作类型菜单（视频/图像/文字）→ 选择文字 → 进入创作。
// Home only prefills and navigates; it never generates (matches the platform rule).
import React from 'react';
import {Check, ChevronDown, Image as ImageIcon, SlidersHorizontal, Type, Video} from 'lucide-react';
import {SceneFrame} from '../components/SceneFrame';
import {Abs, Media} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {caret, ease, press, ramp, typed} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, radius, shadow, type} from '../theme';

const DUR = 225;
export const L = {
  card: rect(360, 410, 1200, 330),
  input: rect(404, 446, 1112, 170),
  mode: rect(400, 660, 270, 58),
  params: rect(686, 660, 300, 58),
  enter: rect(1310, 660, 210, 58),
  menu: rect(400, 728, 380, 254),
  item: (i: number) => rect(408, 736 + i * 80, 364, 74),
};

const T_TYPE = [30, 62] as const;
const CLICK_MODE = 122;
const CLICK_TEXT = 174;
const CLICK_ENTER = 207;

const cam: CamKey[] = [
  {f: 0, x: 960, y: 600, z: 1.04},
  {f: 30, x: 960, y: 580, z: 1.0},
  {f: 92, x: 900, y: 560, z: 1.2},
  {f: 112, x: 760, y: 650, z: 1.28},
  {f: 134, x: 610, y: 830, z: 1.72},
  {f: 174, x: 610, y: 836, z: 1.74},
  {f: 196, x: 1000, y: 640, z: 1.18},
  {f: 225, x: 960, y: 580, z: 1.22},
];

export const cursor = path(0, {x: 1480, y: 1010})
  .move(92, 118, center(L.mode, -40, 4))
  .click(CLICK_MODE)
  .move(132, 142, center(L.item(0), -60))
  .move(146, 156, center(L.item(1), -60))
  .move(160, 170, center(L.item(2), -60))
  .click(CLICK_TEXT)
  .move(184, 202, center(L.enter, -10, 4))
  .click(CLICK_ENTER)
  .done([84, 222]);

const MODES = [
  {icon: Video, label: 'modeVideo', hint: 'hintVideo'},
  {icon: ImageIcon, label: 'modeImage', hint: 'hintImage'},
  {icon: Type, label: 'modeText', hint: 'hintText'},
] as const;

export const Idea: React.FC = () => {
  const c = useCopy();
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor} enterZoom={0.9}>
      {(f) => {
        const picked = f >= CLICK_TEXT + 2 ? 2 : 0;
        const open = ramp(f, CLICK_MODE + 2, 10, ease.outCubic) * (1 - ramp(f, CLICK_TEXT + 4, 8, ease.inCubic));
        const hover = f >= 140 && f < 146 ? 0 : f >= 153 && f < 160 ? 1 : f >= 166 && f < CLICK_TEXT + 6 ? 2 : -1;
        const M = MODES[picked];
        const glow = Math.sin(f / 26);
        const idea = typed(c.task.idea, f, T_TYPE[0], T_TYPE[1]);
        const typingNow = f < T_TYPE[0] + T_TYPE[1] + 8;
        return (
          <>
            <Abs r={rect(360, 250, 1200, 80)} style={{textAlign: 'center'}}>
              <Fit text={c.home.title} max={56 * c.meta.displayScale} min={34} width={1200} weight={700} style={{color: color.ink, letterSpacing: c.meta.headlineLetterSpacing}} />
            </Abs>
            <Abs r={rect(360, 330, 1200, 40)} style={{textAlign: 'center', color: color.muted}}>
              <Fit text={c.home.sub} max={22} min={14} width={1200} weight={400} />
            </Abs>
            {/* Latest showcase strip, softly faded — real built-in sample media */}
            <Abs r={rect(240, 830, 1440, 260)} style={{display: 'flex', gap: 20, opacity: 0.9, WebkitMaskImage: 'linear-gradient(180deg, #000 20%, transparent 95%)'}}>
              {['media/result-tumbler.png', 'media/model-tumbler.png', 'media/reference-tumbler.png'].map((src) => (
                <div key={src} style={{flex: 1, height: 250, borderRadius: radius.surface, overflow: 'hidden', boxShadow: shadow.card}}>
                  <Media src={src} position="center 40%" />
                </div>
              ))}
            </Abs>
            {/* Creation card */}
            <Abs
              r={L.card}
              style={{
                borderRadius: 20, background: '#FCFDFF', border: '1px solid #CFD8EA', boxShadow: '0 30px 60px -30px rgba(40,60,120,0.35), 0 2px 6px rgba(40,60,120,0.06)', overflow: 'hidden',
              }}
            >
              <div style={{position: 'absolute', left: `${30 + glow * 18}%`, top: -160, width: 700, height: 260, background: 'radial-gradient(closest-side, rgba(120,148,255,0.22), rgba(255,255,255,0))'}} />
              <div style={{position: 'absolute', left: `${55 - glow * 20}%`, bottom: -170, width: 640, height: 240, background: 'radial-gradient(closest-side, rgba(170,186,214,0.30), rgba(255,255,255,0))'}} />
            </Abs>
            <Abs r={L.input} style={{fontSize: 30 * c.meta.uiScale, lineHeight: 1.5, color: color.ink, fontWeight: 500}}>
              {idea}
              {typingNow && <span style={{display: 'inline-block', width: 2, height: 34, background: color.brand, marginLeft: 3, verticalAlign: -6, opacity: f < T_TYPE[0] ? caret(f) : 1}} />}
            </Abs>
            {/* Creation type trigger */}
            <Abs
              r={L.mode}
              style={{
                borderRadius: radius.control, background: open > 0.01 ? color.brandSoft : color.surfaceSunken,
                border: `1px solid ${open > 0.01 ? color.brandLine : color.line}`, display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', boxSizing: 'border-box',
                transform: `scale(${press(f, CLICK_MODE)})`,
              }}
            >
              <M.icon size={22} color={color.brand} />
              <Fit text={c.home[M.label]} max={20} min={13} width={180} weight={600} style={{color: color.brandDeep}} />
              <ChevronDown size={18} color={color.muted} style={{marginLeft: 'auto', transform: `rotate(${open * 180}deg)`}} />
            </Abs>
            <Abs r={L.params} style={{borderRadius: radius.control, background: color.surfaceSunken, border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', boxSizing: 'border-box'}}>
              <SlidersHorizontal size={20} color={color.muted} />
              <Fit text={picked === 2 ? c.home.paramsText : c.home.paramsVideo} max={18} min={12} width={220} weight={500} style={{color: color.inkSoft}} />
            </Abs>
            <Abs
              r={L.enter}
              style={{
                borderRadius: radius.control, background: color.brand, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 12px 24px -12px rgba(77,107,254,0.9)', transform: `scale(${press(f, CLICK_ENTER)})`,
              }}
            >
              <Fit text={c.home.enter} max={20} min={13} width={170} weight={600} style={{textAlign: 'center'}} />
            </Abs>
            <Abs r={rect(360, 752, 1200, 30)} style={{textAlign: 'center', color: color.faint, opacity: 1 - open}}>
              <Fit text={c.home.note} max={16} min={12} width={1200} weight={400} />
            </Abs>
            {/* Redesigned mode menu: larger rows with real per-mode parameter hints */}
            {open > 0.01 && (
              <Abs
                r={L.menu}
                style={{
                  borderRadius: 14, background: '#fff', border: `1px solid ${color.line}`, boxShadow: shadow.menu,
                  opacity: open, transform: `translateY(${(1 - open) * -10}px) scale(${0.97 + 0.03 * open})`, transformOrigin: '20% 0',
                }}
              />
            )}
            {open > 0.01 &&
              MODES.map((m, i) => {
                const r = L.item(i);
                const isSel = i === (f >= CLICK_TEXT ? 2 : 0);
                const isHover = hover === i;
                return (
                  <Abs
                    key={i}
                    r={r}
                    style={{
                      opacity: open, transform: `translateY(${(1 - open) * -10}px)`,
                      borderRadius: 10, background: isSel ? color.brandSoft : isHover ? color.surfaceSunken : 'transparent',
                      display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px', boxSizing: 'border-box',
                    }}
                  >
                    <div style={{width: 42, height: 42, borderRadius: 10, background: isSel ? '#fff' : color.surfaceSoft, border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                      <m.icon size={22} color={isSel ? color.brand : color.inkSoft} />
                    </div>
                    <div style={{flex: 1}}>
                      <Fit text={c.home[m.label]} max={20} min={13} width={230} weight={600} style={{color: isSel ? color.brandDeep : color.ink}} />
                      <Fit text={c.home[m.hint]} max={15} min={11} width={230} weight={400} style={{color: color.muted}} />
                    </div>
                    {isSel && <Check size={20} color={color.brand} strokeWidth={2.4} />}
                  </Abs>
                );
              })}
          </>
        );
      }}
    </SceneFrame>
  );
};
export const IDEA = {DUR, L};
