// Scene 5 · 一键做同款：识别原片 → 替换内容 → 设置与生成。参考原片为平台内置示例（车载香薰），
// 替换为本片的保温杯；只展示任务创建，不虚构生成结果。
import React from 'react';
import {ArrowRight, Film, Monitor, Package, ScanSearch, Smartphone, SquarePen, Wand2, Check} from 'lucide-react';
import {OffthreadVideo, staticFile} from 'remotion';
import {AppWindow, BOTTOM, LEFT, RIGHT, SceneFrame, TOP} from '../components/SceneFrame';
import {Abs, BrandDot, Card, CheckDot, IconTile, Media, PrimaryButton, Progress, SelectCard, Spinner, StepNav} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {caret, clamp, ease, press, ramp, typed} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, shadow, type} from '../theme';

const DUR = 240;
export const L = {
  src: rect(LEFT.x, TOP, LEFT.w, 150),
  srcChip: rect(LEFT.x + 20, TOP + 52, 520, 80),
  product: rect(LEFT.x, 450, LEFT.w, 380),
  slot: rect(LEFT.x + 20, 498, 520, 150),
  nameLabel: rect(LEFT.x + 20, 664, 520, 24),
  name: rect(LEFT.x + 20, 694, 520, 52),
  nav: rect(LEFT.x, 846, LEFT.w, 46),
  submit: rect(LEFT.x, 902, LEFT.w, 128),
  button: rect(LEFT.x + 20, 918, 520, 62),
  right: rect(RIGHT.x, TOP, RIGHT.w, BOTTOM - TOP),
  video: rect(RIGHT.x + 32, 384, 340, 604),
  pane: rect(RIGHT.x + 396, 384, 592, 604),
  pipeRow: (i: number) => rect(RIGHT.x + 396, 430 + i * 84, 592, 72),
  shot: (i: number) => rect(RIGHT.x + 396, 780 + i * 70, 592, 62),
  update: rect(RIGHT.x + 396, 930, 592, 56),
  toast: rect(LEFT.x + 20, 840, 700, 54),
};

const CLICK_STEP2 = 116;
const CLICK_UPDATE = 178;
const CLICK_GEN = 204;

const cam: CamKey[] = [
  {f: 0, x: 960, y: 580, z: 0.92},
  {f: 18, x: 960, y: 580, z: 0.92},
  {f: 42, x: 1280, y: 580, z: 1.3},
  {f: 76, x: 1300, y: 640, z: 1.32},
  {f: 96, x: 1300, y: 780, z: 1.3},
  {f: 116, x: 620, y: 800, z: 1.25},
  {f: 132, x: 450, y: 640, z: 1.55},
  {f: 156, x: 450, y: 660, z: 1.55},
  {f: 172, x: 1190, y: 720, z: 1.2},
  {f: 188, x: 1060, y: 760, z: 1.1},
  {f: 204, x: 600, y: 890, z: 1.34},
  {f: 222, x: 940, y: 840, z: 1.12},
  {f: 240, x: 950, y: 840, z: 1.15},
];

const navStep = (i: number) => rect(L.nav.x + i * ((L.nav.w + 8) / 3), L.nav.y, (L.nav.w - 16) / 3, L.nav.h);

export const cursor = path(0, {x: 1500, y: 1000})
  .move(94, 112, center(navStep(1), 0, 2))
  .click(CLICK_STEP2)
  .move(140, 152, center(L.name, 160, 0))
  .move(160, 174, center(L.update, -60, 2))
  .click(CLICK_UPDATE)
  .move(186, 200, center(L.button, -30, 4))
  .click(CLICK_GEN)
  .done([80, 236]);

export const Remake: React.FC = () => {
  const c = useCopy();
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor}>
      {(f) => {
        const step = f >= CLICK_UPDATE + 2 ? 2 : f >= CLICK_STEP2 + 2 ? 1 : 0;
        const done = [step > 0 ? 0 : -1, step > 1 ? 1 : -1].filter((x) => x >= 0);
        const drop = ramp(f, 122, 14, ease.outBack);
        const name = typed(c.task.product, f, 136, 16);
        const prog = ramp(f, 20, 56, ease.inOutSine);
        const pipeDone = [34, 52, 72];
        const v2 = ramp(f, CLICK_STEP2 + 4, 12, ease.outCubic);
        const v3 = ramp(f, CLICK_UPDATE + 4, 12, ease.outCubic);
        const toast = ramp(f, CLICK_GEN + 6, 10, ease.outCubic);
        const headerTitle = step === 0 ? c.remake.pipeTitle : step === 1 ? c.remake.step2 : c.remake.step3;
        return (
          <AppWindow icon={Wand2} title={c.remake.title} sub={c.remake.sub}>
            <Card r={L.src} icon={Film} title={c.remake.sourceTitle} />
            <Abs r={L.srcChip} style={{borderRadius: 12, background: color.surfaceSoft, border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', gap: 14, padding: 8, boxSizing: 'border-box'}}>
              <div style={{width: 36, height: 64, borderRadius: 6, overflow: 'hidden', flex: 'none'}}>
                <Media src="media/remake-poster.jpg" />
              </div>
              <Fit text={c.remake.sourceMeta} max={type.label} min={11} width={380} weight={500} style={{color: color.inkSoft}} />
              <Check size={20} color={color.ok} strokeWidth={2.6} style={{marginLeft: 'auto', marginRight: 8}} />
            </Abs>
            <Card r={L.product} icon={Package} title={c.remake.productTitle} style={{opacity: 0.55 + 0.45 * v2}} />
            <Abs r={L.slot} style={{borderRadius: 11, border: `1.5px dashed ${color.lineStrong}`, background: color.surfaceSoft, opacity: (0.55 + 0.45 * v2) * (1 - drop), display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
              <Package size={28} color={color.faint} />
            </Abs>
            {drop > 0 && (
              <Abs r={L.slot} style={{opacity: clamp(drop * 1.5), transform: `scale(${0.9 + 0.1 * drop})`, borderRadius: 11, background: '#fff', border: `1px solid ${color.brandLine}`, display: 'flex', alignItems: 'center', gap: 16, padding: 10, boxSizing: 'border-box'}}>
                <div style={{width: 230, height: 130, borderRadius: 8, overflow: 'hidden', flex: 'none'}}>
                  <Media src="media/reference-tumbler.png" />
                </div>
                <Fit text={c.text.refFile} max={type.label} min={11} width={240} weight={600} />
              </Abs>
            )}
            <Abs r={L.nameLabel} style={{opacity: 0.55 + 0.45 * v2}}>
              <Fit text={c.remake.productName} max={type.meta + 1} min={11} width={520} weight={600} style={{color: color.muted}} />
            </Abs>
            <Abs r={L.name} style={{opacity: 0.55 + 0.45 * v2, borderRadius: 10, background: color.surfaceSoft, border: `1px solid ${f > 134 && f < 160 ? color.brandLine : color.line}`, padding: '0 16px', display: 'flex', alignItems: 'center', fontSize: type.body * c.meta.uiScale, color: color.ink, boxSizing: 'border-box'}}>
              {name}
              {f > 132 && f < 160 && <span style={{display: 'inline-block', width: 2, height: 22, background: color.brand, marginLeft: 2, opacity: f > 152 ? caret(f) : 1}} />}
            </Abs>
            <StepNav r={L.nav} steps={[c.remake.step1, c.remake.step2, c.remake.step3]} active={step} done={done} f={f} doneAt={[CLICK_STEP2 + 2, CLICK_UPDATE + 2]} />
            <Card r={L.submit} />
            <PrimaryButton r={L.button} f={f} label={c.common.generate} clicks={[CLICK_GEN]} enabled={v3} busy={f > CLICK_GEN + 2} />
            <BrandDot r={rect(LEFT.x, 990, LEFT.w, 28)} />

            {/* Right panel */}
            <Card r={L.right} pad={0} />
            <Abs r={rect(RIGHT.x + 24, TOP + 14, 700, 48)} style={{display: 'flex', alignItems: 'center', gap: 14}}>
              <IconTile icon={step === 0 ? ScanSearch : step === 1 ? Package : Monitor} size={42} />
              <Fit text={headerTitle} max={type.cardTitle + 1} min={14} width={600} weight={650} />
            </Abs>
            <Abs r={rect(RIGHT.x, TOP + 76, RIGHT.w, 1)} style={{background: color.line}} />
            <Abs r={L.video} style={{borderRadius: 14, overflow: 'hidden', background: '#111', boxShadow: shadow.card}}>
              <OffthreadVideo src={staticFile('media/remake-default-source.mp4')} muted style={{width: '100%', height: '100%', objectFit: 'cover'}} />
              <div style={{position: 'absolute', left: 14, top: 14, padding: '5px 12px', borderRadius: 999, background: 'rgba(15,23,41,0.6)', color: '#fff', fontSize: 14, fontWeight: 600}}>{c.remake.sourceTitle}</div>
            </Abs>

            {/* Step 1: recognition pipeline + reference structure */}
            <Abs r={L.pane} style={{opacity: 1 - v2}}>
              <Fit text={c.remake.pipeTitle} max={type.label} min={12} width={400} weight={650} style={{color: color.inkSoft}} />
            </Abs>
            {[0, 1, 2].map((i) => {
              const r = L.pipeRow(i);
              const isDone = f >= pipeDone[i];
              const running = !isDone && f >= (i === 0 ? 16 : pipeDone[i - 1]);
              const labels = [
                [c.remake.pipe1, c.remake.pipe1Hint],
                [c.remake.pipe2, c.remake.pipe2Hint],
                [c.remake.pipe3, c.remake.pipe3Hint],
              ][i];
              return (
                <Abs key={i} r={r} style={{opacity: 1 - v2, display: 'flex', alignItems: 'center', gap: 16, borderRadius: 12, padding: '0 16px', boxSizing: 'border-box', background: running ? color.brandSoft : color.surfaceSoft, border: `1px solid ${running ? color.brandLine : color.line}`}}>
                  {isDone ? <CheckDot size={26} on={ramp(f, pipeDone[i], 10, ease.linear)} /> : running ? <Spinner f={f} size={26} /> : <div style={{width: 26, height: 26, borderRadius: 26, border: `2px solid ${color.line}`}} />}
                  <div>
                    <Fit text={labels[0]} max={type.label + 1} min={12} width={500} weight={650} />
                    <Fit text={labels[1]} max={type.meta} min={11} width={500} weight={400} style={{color: color.muted}} />
                  </div>
                </Abs>
              );
            })}
            <Abs r={rect(L.pane.x, 690, L.pane.w, 40)} style={{opacity: 1 - v2, display: 'flex', alignItems: 'center', gap: 14}}>
              <Fit text={c.remake.progress} max={type.meta} min={11} width={180} weight={500} style={{color: color.muted, width: 'auto', maxWidth: 180}} />
              <div style={{flex: 1}}>
                <Progress value={prog} width="100%" height={8} />
              </div>
              <div style={{fontSize: type.meta, fontWeight: 700, color: color.brand, width: 48, textAlign: 'right'}}>{Math.round(prog * 100)}%</div>
            </Abs>
            <Abs r={rect(L.pane.x, 742, 400, 28)} style={{opacity: (1 - v2) * ramp(f, 76, 8)}}>
              <Fit text={c.remake.shotsTitle} max={type.label} min={12} width={400} weight={650} style={{color: color.inkSoft}} />
            </Abs>
            {[c.remake.shot1, c.remake.shot2, c.remake.shot3].map((t, i) => {
              const a = ramp(f, 80 + i * 6, 10, ease.outCubic);
              return (
                <Abs key={i} r={L.shot(i)} style={{opacity: a * (1 - v2), transform: `translateX(${(1 - a) * 16}px)`, display: 'flex', alignItems: 'center', gap: 14, borderRadius: 10, background: '#fff', border: `1px solid ${color.line}`, padding: '0 12px', boxSizing: 'border-box'}}>
                  <div style={{width: 30, height: 50, borderRadius: 5, overflow: 'hidden', flex: 'none'}}>
                    <Media src={`media/remake-shot-${i + 1}.jpg`} />
                  </div>
                  <div style={{fontSize: 13, fontWeight: 700, color: color.brand, width: 22}}>0{i + 1}</div>
                  <Fit text={t} max={type.label} min={11} width={440} weight={500} />
                </Abs>
              );
            })}

            {/* Step 2: replace content */}
            {v2 > 0 && (
              <>
                <Abs r={rect(L.pane.x, 384, L.pane.w, 34)} style={{opacity: v2 * (1 - v3)}}>
                  <Fit text={c.remake.replaceQuestion} max={type.body + 1} min={13} width={L.pane.w} weight={650} />
                </Abs>
                <Abs r={rect(L.pane.x, 436, L.pane.w, 250)} style={{opacity: v2 * (1 - v3), transform: `translateY(${(1 - v2) * 14}px)`, display: 'flex', alignItems: 'center', gap: 18, borderRadius: 14, background: color.surfaceSoft, border: `1px solid ${color.line}`, padding: 20, boxSizing: 'border-box'}}>
                  <div style={{width: 118, height: 210, borderRadius: 10, overflow: 'hidden', flex: 'none'}}>
                    <Media src="media/remake-shot-1.jpg" />
                  </div>
                  <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 110}}>
                    <ArrowRight size={30} color={color.brand} />
                    <Fit text={c.remake.replaceArrow} max={type.meta} min={11} width={110} weight={600} style={{color: color.brand, textAlign: 'center'}} />
                  </div>
                  <div style={{flex: 1, height: 210, borderRadius: 10, overflow: 'hidden', background: '#fff', border: `2px solid ${color.brand}`, opacity: drop}}>
                    <Media src="media/reference-tumbler.png" position="42% center" />
                  </div>
                </Abs>
                <Abs r={rect(L.pane.x, 706, L.pane.w, 28)} style={{opacity: v2 * (1 - v3), display: 'flex', alignItems: 'center', gap: 8}}>
                  <SquarePen size={18} color={color.inkSoft} />
                  <Fit text={c.remake.replaceTitle} max={type.label} min={12} width={500} weight={650} />
                </Abs>
                <Abs r={rect(L.pane.x, 744, L.pane.w, 166)} style={{opacity: v2 * (1 - v3), borderRadius: 12, background: color.surfaceSoft, border: `1px solid ${color.line}`, padding: '14px 18px', boxSizing: 'border-box', fontSize: 19 * c.meta.uiScale, lineHeight: 1.65, color: color.ink}}>
                  {c.remake.replaceText}
                </Abs>
                <Abs r={L.update} style={{opacity: v2 * (1 - v3), borderRadius: 10, background: color.ink, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, transform: `scale(${press(f, CLICK_UPDATE)})`}}>
                  <Fit text={c.remake.update} max={type.label + 1} min={12} width={480} weight={600} style={{width: 'auto', maxWidth: 480}} />
                  <ArrowRight size={20} />
                </Abs>
              </>
            )}

            {/* Step 3: settings & generate */}
            {v3 > 0 && (
              <>
                <SelectCard r={rect(L.pane.x, 400, 288, 84)} icon={Smartphone} label={c.remake.ratio} hint={c.remake.ratioHint} />
                <SelectCard r={rect(L.pane.x + 304, 400, 288, 84)} icon={Monitor} label={c.remake.quality} hint={c.remake.qualityHint} />
                <Abs r={rect(L.pane.x, 504, L.pane.w, 300)} style={{opacity: v3, display: 'flex', gap: 16, borderRadius: 14, background: color.surfaceSoft, border: `1px solid ${color.line}`, padding: 18, boxSizing: 'border-box'}}>
                  <div style={{width: 150, height: 264, borderRadius: 10, overflow: 'hidden', flex: 'none'}}>
                    <Media src="media/reference-tumbler.png" position="42% center" />
                  </div>
                  <div style={{flex: 1}}>
                    <Fit text={c.task.product} max={type.body + 1} min={13} width={380} weight={650} />
                    <div style={{marginTop: 12, fontSize: type.meta + 1, lineHeight: 1.6, color: color.muted}}>{c.remake.replaceText}</div>
                  </div>
                </Abs>
              </>
            )}
            {toast > 0 && (
              <Abs r={rect(L.pane.x, 828, L.pane.w, 120)} style={{opacity: toast, transform: `translateY(${(1 - toast) * 14}px)`, borderRadius: 14, background: color.okSoft, border: '1px solid #BFE6D8', display: 'flex', alignItems: 'center', gap: 16, padding: '0 22px', boxSizing: 'border-box'}}>
                <CheckDot size={30} on={toast} />
                <Fit text={c.remake.created} max={type.body} min={12} width={480} weight={600} lines={2} lineHeight={1.45} style={{color: '#14624A'}} />
              </Abs>
            )}
          </AppWindow>
        );
      }}
    </SceneFrame>
  );
};
