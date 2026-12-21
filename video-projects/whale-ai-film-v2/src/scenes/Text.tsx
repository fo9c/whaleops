// Scene 2 · 文案：文本模型调用。首页想法被预填进用户消息 → 附产品图 → 补充要求 → 开始生成 →
// 对话记录中返回卖点文案与口播稿。
import React from 'react';
import {Check, History, MessageSquareText, Paperclip, SquarePen} from 'lucide-react';
import {AppWindow, BOTTOM, LEFT, RIGHT, SceneFrame, TOP} from '../components/SceneFrame';
import {Abs, BrandDot, Card, IconTile, Media, PrimaryButton} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {caret, ease, ramp, typed} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, type} from '../theme';
import {Img, staticFile} from 'remotion';

const DUR = 240;
export const L = {
  ref: rect(LEFT.x, TOP, LEFT.w, 170),
  chip: rect(LEFT.x + 20, TOP + 54, LEFT.w - 40, 96),
  msg: rect(LEFT.x, 470, LEFT.w, 416),
  editor: rect(LEFT.x + 20, 522, LEFT.w - 40, 318),
  submit: rect(LEFT.x, 902, LEFT.w, 128),
  button: rect(LEFT.x + 20, 918, LEFT.w - 40, 62),
  right: rect(RIGHT.x, TOP, RIGHT.w, BOTTOM - TOP),
  bubble: rect(RIGHT.x + 360, 384, 620, 112),
  answer: rect(RIGHT.x + 32, 522, RIGHT.w - 64, 486),
  row: (i: number) => rect(RIGHT.x + 64, 582 + i * 58, RIGHT.w - 128, 50),
  script: rect(RIGHT.x + 64, 818, RIGHT.w - 128, 170),
};

const CLICK_GEN = 108;
const T_MSG = [34, 44] as const;

const cam: CamKey[] = [
  {f: 0, x: 960, y: 580, z: 0.92},
  {f: 22, x: 960, y: 580, z: 0.92},
  {f: 42, x: 450, y: 690, z: 1.5},
  {f: 80, x: 450, y: 720, z: 1.55},
  {f: 100, x: 450, y: 880, z: 1.45},
  {f: 118, x: 760, y: 720, z: 1.06},
  {f: 140, x: 1250, y: 650, z: 1.34},
  {f: 172, x: 1250, y: 660, z: 1.38},
  {f: 194, x: 1250, y: 850, z: 1.5},
  {f: 240, x: 1250, y: 870, z: 1.58},
];

export const cursor = path(0, {x: 980, y: 990})
  .move(84, 102, center(L.button, -30, 4))
  .click(CLICK_GEN)
  .move(150, 170, center(L.row(0), 120, 6))
  .move(198, 222, center(L.script, 200, 40))
  .done([70, 238]);

export const Text: React.FC = () => {
  const c = useCopy();
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor}>
      {(f) => {
        const chip = ramp(f, 16, 14, ease.outBack);
        const prefillGlow = 1 - ramp(f, 40, 30);
        const msg = typed(c.text.message, f, T_MSG[0], T_MSG[1]);
        const count = Array.from(c.task.idea + msg).length;
        const bubble = ramp(f, CLICK_GEN + 4, 12, ease.outCubic);
        const answer = ramp(f, CLICK_GEN + 14, 12, ease.outCubic);
        const thinking = f >= CLICK_GEN + 14 && f < 132;
        const rows = [c.text.selling1, c.text.selling2, c.text.selling3];
        const scriptT = typed(c.text.script, f, 180, 44);
        const hoverRow = f >= 168 && f < 200;
        return (
          <AppWindow icon={MessageSquareText} title={c.text.title} sub={c.text.sub}>
            <Card r={L.ref} icon={Paperclip} title={c.text.refTitle} />
            <Abs r={L.chip} style={{opacity: Math.min(1, chip * 1.5), transform: `scale(${0.94 + 0.06 * chip})`, borderRadius: 12, background: color.surfaceSoft, border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', gap: 16, padding: 8, boxSizing: 'border-box'}}>
              <div style={{width: 128, height: 78, borderRadius: 8, overflow: 'hidden', flex: 'none'}}>
                <Media src="media/reference-tumbler.png" />
              </div>
              <div style={{flex: 1}}>
                <Fit text={c.text.refFile} max={type.label + 1} min={12} width={300} weight={600} style={{color: color.ink}} />
                <Fit text={c.text.refMeta} max={type.meta} min={11} width={300} weight={400} style={{color: color.muted, marginTop: 4}} />
              </div>
              <Check size={22} color={color.ok} strokeWidth={2.4} style={{marginRight: 10}} />
            </Abs>
            <Card r={L.msg} icon={SquarePen} title={c.text.msgTitle} />
            <Abs r={L.editor} style={{borderRadius: 10, background: color.surfaceSoft, border: `1px solid ${f > T_MSG[0] && f < 100 ? color.brandLine : color.line}`, padding: '16px 18px', boxSizing: 'border-box', fontSize: 21 * c.meta.uiScale, lineHeight: 1.65, color: color.ink}}>
              <span style={{background: `rgba(77,107,254,${0.14 * prefillGlow})`, borderRadius: 4}}>{c.task.idea}</span>
              <br />
              {msg}
              {f < 100 && <span style={{display: 'inline-block', width: 2, height: 24, background: color.brand, marginLeft: 2, verticalAlign: -4, opacity: f < T_MSG[0] || f > T_MSG[0] + T_MSG[1] ? caret(f) : 1}} />}
            </Abs>
            <Abs r={rect(LEFT.x + 22, 850, 300, 24)} style={{color: color.faint, fontSize: type.meta}}>
              {count} {c.text.counter}
            </Abs>
            <Card r={L.submit} />
            <PrimaryButton r={L.button} f={f} label={c.common.generate} clicks={[CLICK_GEN]} busy={f > CLICK_GEN && f < 226} />
            <BrandDot r={rect(LEFT.x, 990, LEFT.w, 28)} />

            {/* Right: conversation */}
            <Card r={L.right} pad={0} />
            <Abs r={rect(RIGHT.x + 24, TOP + 14, 600, 48)} style={{display: 'flex', alignItems: 'center', gap: 14}}>
              <IconTile icon={History} size={42} />
              <div>
                <Fit text={c.text.resultTitle} max={type.cardTitle + 1} min={14} width={500} weight={650} />
                <Fit text={c.text.resultSub} max={type.meta} min={11} width={500} weight={400} style={{color: color.muted}} />
              </div>
            </Abs>
            <Abs r={rect(RIGHT.x, TOP + 76, RIGHT.w, 1)} style={{background: color.line}} />
            <Abs r={L.bubble} style={{opacity: bubble, transform: `translateY(${(1 - bubble) * 16}px)`, borderRadius: '16px 16px 4px 16px', background: color.brandSoft, border: `1px solid ${color.brandLine}`, padding: '14px 18px', boxSizing: 'border-box', fontSize: 16 * c.meta.uiScale, lineHeight: 1.6, color: color.inkSoft, overflow: 'hidden'}}>
              {c.task.idea} {c.text.message}
            </Abs>
            <Abs r={L.answer} style={{opacity: answer, transform: `translateY(${(1 - answer) * 18}px)`, borderRadius: 14, background: color.surfaceSoft, border: `1px solid ${color.line}`}}>
              <div style={{position: 'absolute', left: -14, top: -14, width: 40, height: 40, borderRadius: 40, background: '#fff', border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                <Img src={staticFile('media/whale-mark.png')} style={{width: 28}} />
              </div>
              {thinking && (
                <div style={{position: 'absolute', left: 32, top: 26, display: 'flex', gap: 8}}>
                  {[0, 1, 2].map((i) => (
                    <div key={i} style={{width: 9, height: 9, borderRadius: 9, background: color.brand, opacity: 0.3 + 0.7 * Math.abs(Math.sin((f - i * 4) / 6))}} />
                  ))}
                </div>
              )}
              <div style={{position: 'absolute', left: 32, top: 20, opacity: ramp(f, 130, 8)}}>
                <Fit text={c.text.sellingTitle} max={type.label} min={12} width={500} weight={700} style={{color: color.brandDeep}} />
              </div>
              <div style={{position: 'absolute', left: 32, top: 272, opacity: ramp(f, 176, 8)}}>
                <Fit text={c.text.scriptTitle} max={type.label} min={12} width={500} weight={700} style={{color: color.brandDeep}} />
              </div>
            </Abs>
            {rows.map((t, i) => {
              const start = 134 + i * 13;
              const vis = ramp(f, start, 6);
              return (
                <Abs key={i} r={L.row(i)} style={{opacity: vis * answer, display: 'flex', alignItems: 'center', gap: 14, borderRadius: 10, padding: '0 12px', marginLeft: -12, background: hoverRow && i === 0 ? '#fff' : 'transparent', boxShadow: hoverRow && i === 0 ? '0 6px 16px -10px rgba(30,40,80,0.35)' : 'none'}}>
                  <div style={{width: 28, height: 28, borderRadius: 8, background: '#fff', border: `1px solid ${color.line}`, fontSize: 15, fontWeight: 700, color: color.brand, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none'}}>{i + 1}</div>
                  <div style={{fontSize: 21 * c.meta.uiScale, color: color.ink, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden'}}>{typed(t, f, start, 14)}</div>
                </Abs>
              );
            })}
            <Abs r={L.script} style={{opacity: answer, fontSize: 21 * c.meta.uiScale, lineHeight: 1.75, color: color.ink}}>
              {scriptT}
              {f >= 180 && f < 230 && <span style={{display: 'inline-block', width: 2, height: 24, background: color.brand, marginLeft: 2, verticalAlign: -4}} />}
            </Abs>
          </AppWindow>
        );
      }}
    </SceneFrame>
  );
};
