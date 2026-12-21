// Scene 4 · 视频：调用模式特写（全模态参考 / 文生视频 / 首帧生视频 / 首尾帧）→ 选首帧生视频 →
// 上传刚生成的主图作为首帧 → 开始生成 → 任务卡片（生成中）+ 更多视频工作流。
import React from 'react';
import {ChevronDown, Clapperboard, Columns2, History, ImageIcon, Repeat, SquarePen, UserRound, Video as VideoIcon, WandSparkles, Wand2, Layers} from 'lucide-react';
import {AppWindow, BOTTOM, LEFT, RIGHT, SceneFrame, TOP} from '../components/SceneFrame';
import {Abs, BrandDot, Card, IconTile, Media, Pill, PrimaryButton, Progress, Spinner} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {clamp, ease, lerp, press, ramp, typed} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, shadow, type} from '../theme';

const DUR = 195;
export const L = {
  mode: rect(LEFT.x, TOP, LEFT.w, 128),
  select: rect(LEFT.x + 20, TOP + 50, 520, 60),
  modeCard: (i: number) => rect(LEFT.x + 20 + (i % 2) * 266, 410 + Math.floor(i / 2) * 136, 254, 124),
  slotCard: rect(LEFT.x, 428, LEFT.w, 256),
  slot: rect(LEFT.x + 20, 478, 520, 186),
  prompt: rect(LEFT.x, 700, LEFT.w, 186),
  editor: rect(LEFT.x + 20, 748, 520, 80),
  submit: rect(LEFT.x, 902, LEFT.w, 128),
  button: rect(LEFT.x + 20, 918, 520, 62),
  right: rect(RIGHT.x, TOP, RIGHT.w, BOTTOM - TOP),
  task: rect(RIGHT.x + 24, 380, RIGHT.w - 48, 390),
  more: rect(RIGHT.x + 24, 790, RIGHT.w - 48, 220),
  tile: (i: number) => rect(RIGHT.x + 24 + 20 + i * 314, 846, 296, 146),
};

const CLICK_SELECT = 38;
const CLICK_FIRST = 102;
const CLICK_GEN = 148;
const HOVER = [
  [52, 62],
  [64, 74],
  [76, 88],
  [90, 110],
]; // grid order: 0 ref, 1 text, 3 first-last, 2 first
const HOVER_ORDER = [0, 1, 3, 2];

const cam: CamKey[] = [
  {f: 0, x: 960, y: 580, z: 0.92},
  {f: 16, x: 960, y: 580, z: 0.92},
  {f: 36, x: 470, y: 470, z: 1.5},
  {f: 52, x: 450, y: 505, z: 1.74},
  {f: 102, x: 450, y: 505, z: 1.76},
  {f: 118, x: 460, y: 610, z: 1.45},
  {f: 134, x: 450, y: 800, z: 1.42},
  {f: 150, x: 450, y: 880, z: 1.4},
  {f: 166, x: 1160, y: 660, z: 1.07},
  {f: 195, x: 1190, y: 690, z: 1.14},
];

export const cursor = path(0, {x: 900, y: 1000})
  .move(16, 34, center(L.select, 120, 4))
  .click(CLICK_SELECT)
  .move(50, 58, center(L.modeCard(0), 30, 10))
  .move(62, 70, center(L.modeCard(1), 30, 10))
  .move(74, 82, center(L.modeCard(3), 30, 10))
  .move(88, 96, center(L.modeCard(2), 30, 10))
  .click(CLICK_FIRST)
  .move(128, 142, center(L.button, -30, 4))
  .click(CLICK_GEN)
  .done([10, 182]);

export const Video: React.FC = () => {
  const c = useCopy();
  const modes = [
    {icon: Layers, label: c.video.modeRef, hint: c.video.modeRefHint},
    {icon: Clapperboard, label: c.video.modeText, hint: c.video.modeTextHint},
    {icon: ImageIcon, label: c.video.modeFirst, hint: c.video.modeFirstHint},
    {icon: Columns2, label: c.video.modeFirstLast, hint: c.video.modeFirstLastHint},
  ];
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor}>
      {(f) => {
        const open = ramp(f, CLICK_SELECT + 2, 12, ease.outCubic) * (1 - ramp(f, CLICK_FIRST + 4, 8, ease.inCubic));
        const sel = f >= CLICK_FIRST ? 2 : 1;
        const hoverIdx = HOVER.findIndex(([a, b]) => f >= a && f < b);
        const hovered = hoverIdx >= 0 ? HOVER_ORDER[hoverIdx] : -1;
        const fly = ramp(f, 108, 22, ease.inOutCubic);
        const landed = f >= 130;
        const prompt = typed(c.video.prompt, f, 116, 20);
        const task = ramp(f, CLICK_GEN + 4, 12, ease.outCubic);
        const M = modes[sel];
        // Hero image travelling in as an uploaded first frame (from off-canvas right).
        const from = {x: 1500, y: 180, w: 330, h: 186};
        const fr = {x: lerp(from.x, L.slot.x, fly), y: lerp(from.y, L.slot.y, fly), w: lerp(from.w, L.slot.w, fly), h: lerp(from.h, L.slot.h, fly)};
        return (
          <AppWindow icon={VideoIcon} title={c.video.title} sub={c.video.sub}>
            <Card r={L.mode} icon={WandSparkles} title={c.video.modeTitle} />
            <Abs r={L.select} style={{borderRadius: 10, background: open > 0.01 ? color.brandSoft : color.surfaceSoft, border: `1px solid ${open > 0.01 ? color.brandLine : color.line}`, display: 'flex', alignItems: 'center', gap: 12, padding: '0 16px', boxSizing: 'border-box', transform: `scale(${press(f, CLICK_SELECT)})`}}>
              <M.icon size={22} color={color.inkSoft} />
              <Fit text={M.label} max={type.label + 1} min={12} width={220} weight={600} style={{width: 'auto', maxWidth: 220}} />
              <div style={{marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10}}>
                <Fit text={M.hint} max={type.meta} min={11} width={170} weight={400} style={{color: color.muted, textAlign: 'right'}} />
                <ChevronDown size={18} color={color.faint} style={{transform: `rotate(${open * 180}deg)`}} />
              </div>
            </Abs>

            <Card r={L.slotCard} icon={ImageIcon} title={c.video.slotTitle} />
            <Abs r={L.slot} style={{borderRadius: 11, border: `1.5px dashed ${color.lineStrong}`, background: color.surfaceSoft, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: f < CLICK_FIRST ? 0.5 : 1}}>
              <ImageIcon size={28} color={color.faint} />
            </Abs>
            {landed && (
              <Abs r={rect(L.slot.x + 12, L.slot.y + L.slot.h - 46, 400, 34)} style={{zIndex: 3, opacity: ramp(f, 130, 8)}}>
                <Pill tone="muted" style={{background: 'rgba(255,255,255,0.92)', color: color.inkSoft}}>{c.video.slotFrom}</Pill>
              </Abs>
            )}

            <Card r={L.prompt} icon={SquarePen} title={c.video.promptTitle} />
            <Abs r={L.editor} style={{borderRadius: 10, background: color.surfaceSoft, border: `1px solid ${f > 114 && f < 140 ? color.brandLine : color.line}`, padding: '10px 14px', boxSizing: 'border-box', fontSize: 18 * c.meta.uiScale, lineHeight: 1.55, color: color.ink}}>
              {prompt}
            </Abs>
            <Abs r={rect(LEFT.x + 20, 840, 520, 32)} style={{display: 'flex', gap: 8}}>
              {[`${c.video.ratio} ${c.video.ratioHint}`, `${c.video.quality} ${c.video.qualityHint}`, c.video.duration].map((t) => (
                <Pill key={t} tone="muted" style={{height: 30, fontSize: 14}}>{t}</Pill>
              ))}
            </Abs>
            <Card r={L.submit} />
            <PrimaryButton r={L.button} f={f} label={c.common.generate} clicks={[CLICK_GEN]} enabled={ramp(f, 130, 10)} />
            <BrandDot r={rect(LEFT.x, 990, LEFT.w, 28)} />

            {/* Mode grid close-up: the 4-option menu, enlarged into cards */}
            {open > 0.01 && (
              <Abs r={rect(LEFT.x + 8, 398, 544, 284)} style={{opacity: open, borderRadius: 16, background: '#fff', border: `1px solid ${color.line}`, boxShadow: shadow.menu, transform: `translateY(${(1 - open) * -12}px)`}} />
            )}
            {open > 0.01 &&
              modes.map((m, i) => {
                const r = L.modeCard(i);
                const isSel = i === sel;
                const isHover = hovered === i;
                return (
                  <Abs key={i} r={r} style={{opacity: open, transform: `translateY(${(1 - open) * -12}px) scale(${i === 2 ? press(f, CLICK_FIRST) : 1})`, borderRadius: 12, background: isSel ? color.brandSoft : isHover ? color.surfaceSunken : color.surfaceSoft, border: `1.5px solid ${isSel ? color.brand : isHover ? color.lineStrong : color.line}`, padding: 16, boxSizing: 'border-box'}}>
                    <m.icon size={26} color={isSel ? color.brand : color.inkSoft} strokeWidth={1.7} />
                    <Fit text={m.label} max={type.body} min={12} width={r.w - 32} weight={650} style={{marginTop: 12, color: isSel ? color.brandDeep : color.ink}} />
                    <Fit text={m.hint} max={type.meta} min={11} width={r.w - 32} weight={400} style={{marginTop: 4, color: color.muted}} />
                  </Abs>
                );
              })}

            {/* Right: video records */}
            <Card r={L.right} pad={0} />
            <Abs r={rect(RIGHT.x + 24, TOP + 14, 600, 48)} style={{display: 'flex', alignItems: 'center', gap: 14}}>
              <IconTile icon={History} size={42} />
              <div>
                <Fit text={c.video.recordsTitle} max={type.cardTitle + 1} min={14} width={500} weight={650} />
                <Fit text={c.video.recordsSub} max={type.meta} min={11} width={500} weight={400} style={{color: color.muted}} />
              </div>
            </Abs>
            <Abs r={rect(RIGHT.x, TOP + 76, RIGHT.w, 1)} style={{background: color.line}} />
            <Abs r={L.task} style={{borderRadius: 14, border: `1.5px dashed ${color.lineStrong}`, opacity: 1 - task}} />
            {task > 0 && (
              <Abs r={L.task} style={{opacity: task, transform: `translateY(${(1 - task) * 16}px)`, borderRadius: 14, overflow: 'hidden', background: color.ink, boxShadow: shadow.card}}>
                <div style={{position: 'absolute', inset: -30, filter: 'blur(26px) saturate(0.9)', opacity: 0.55}}>
                  <Media src="media/result-tumbler.png" />
                </div>
                <div style={{position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(15,23,41,0.15), rgba(15,23,41,0.55))'}} />
                <div style={{position: 'absolute', left: 28, top: 24}}>
                  <Pill tone="brand" style={{background: 'rgba(255,255,255,0.92)'}}>{c.video.modeFirst}</Pill>
                </div>
                <div style={{position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, color: '#fff'}}>
                  <Spinner f={f} size={34} c="#fff" />
                  <Fit text={c.video.taskTitle} max={type.cardTitle + 2} min={14} width={700} weight={650} style={{textAlign: 'center'}} />
                  <Fit text={c.video.taskSub} max={type.meta + 1} min={11} width={700} weight={400} style={{textAlign: 'center', opacity: 0.85}} />
                  <div style={{marginTop: 6}}>
                    <Progress value={0.12 + 0.18 * ramp(f, CLICK_GEN + 6, 30)} width={320} />
                  </div>
                </div>
              </Abs>
            )}
            <Abs r={L.more} style={{borderRadius: 14, background: color.surfaceSoft, border: `1px solid ${color.line}`}}>
              <div style={{position: 'absolute', left: 20, top: 16}}>
                <Fit text={c.video.moreTitle} max={type.label} min={12} width={600} weight={650} style={{color: color.inkSoft}} />
              </div>
            </Abs>
            {[
              {icon: UserRound, t: c.video.morePresenter, h: c.video.morePresenterHint},
              {icon: Repeat, t: c.video.moreReplace, h: c.video.moreReplaceHint},
              {icon: Wand2, t: c.video.moreRemake, h: c.video.moreRemakeHint},
            ].map((m, i) => {
              const a = ramp(f, 158 + i * 5, 12, ease.outCubic);
              const r = L.tile(i);
              return (
                <Abs key={i} r={r} style={{opacity: clamp(0.35 + a), transform: `translateY(${(1 - a) * 10}px)`, borderRadius: 12, background: '#fff', border: `1px solid ${color.line}`, padding: 18, boxSizing: 'border-box', display: 'flex', gap: 14}}>
                  <IconTile icon={m.icon} size={44} />
                  <div>
                    <Fit text={m.t} max={type.label + 1} min={12} width={r.w - 100} weight={650} />
                    <Fit text={m.h} max={type.meta} min={11} width={r.w - 100} weight={400} lines={2} style={{color: color.muted, marginTop: 6}} lineHeight={1.4} />
                  </div>
                </Abs>
              );
            })}
            {/* Uploaded first frame travelling into the slot */}
            {fly > 0 && (
              <Abs r={fr} style={{borderRadius: 11, overflow: 'hidden', boxShadow: landed ? 'none' : shadow.float, opacity: ramp(f, 108, 6), zIndex: 2}}>
                <Media src="media/result-tumbler.png" position="center 55%" />
              </Abs>
            )}
          </AppWindow>
        );
      }}
    </SceneFrame>
  );
};
