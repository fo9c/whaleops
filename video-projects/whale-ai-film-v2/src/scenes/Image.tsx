// Scene 3 · 图像：从素材库选择产品图作为参考 → 写提示词 → 生成主图 → 改写提示词再生成人物场景图 →
// 将主图添加到素材库。Phase labels mirror ImageWorkspace GENERATION_PHASES.
import React from 'react';
import {Check, CloudUpload, FolderOpen, FolderPlus, History, Images, Monitor, RectangleHorizontal, SlidersHorizontal, SquarePen, ImageIcon} from 'lucide-react';
import {AppWindow, BOTTOM, LEFT, RIGHT, SceneFrame, TOP} from '../components/SceneFrame';
import {Abs, BrandDot, Card, IconTile, Media, Pill, PrimaryButton, Progress, SelectCard, Spinner} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {caret, clamp, ease, press, ramp, typed} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, shadow, type} from '../theme';

const DUR = 300;
export const L = {
  params: rect(LEFT.x, TOP, LEFT.w, 150),
  ratio: rect(LEFT.x + 20, TOP + 50, 264, 80),
  quality: rect(LEFT.x + 296, TOP + 50, 244, 80),
  ref: rect(LEFT.x, 450, LEFT.w, 230),
  tabLocal: rect(LEFT.x + 20, 498, 260, 48),
  tabLib: rect(LEFT.x + 280, 498, 260, 48),
  slot: rect(LEFT.x + 20, 558, 520, 104),
  prompt: rect(LEFT.x, 696, LEFT.w, 190),
  editor: rect(LEFT.x + 20, 744, 520, 126),
  submit: rect(LEFT.x, 902, LEFT.w, 128),
  button: rect(LEFT.x + 20, 918, 520, 62),
  picker: rect(LEFT.x + 280, 556, 440, 318),
  pickItem: (i: number) => rect(LEFT.x + 298 + i * 208, 614, 196, 186),
  pickAdd: rect(LEFT.x + 298, 814, 404, 44),
  right: rect(RIGHT.x, TOP, RIGHT.w, BOTTOM - TOP),
  card: (i: number) => rect(RIGHT.x + 24 + i * 490, 380, 474, 404),
  addBtn: rect(RIGHT.x + 24 + 474 - 214, 396, 200, 42),
  toast: rect(RIGHT.x + RIGHT.w / 2 - 170, 960, 340, 50),
};

const CLICK_TAB = 46;
const CLICK_ITEM = 74;
const CLICK_ADD = 96;
const CLICK_GEN1 = 156;
const CLICK_GEN2 = 198;
const CLICK_LIB = 262;
const REVEAL = [206, 240];
const START = [CLICK_GEN1 + 4, CLICK_GEN2 + 4];

const cam: CamKey[] = [
  {f: 0, x: 960, y: 580, z: 0.92},
  {f: 20, x: 960, y: 580, z: 0.92},
  {f: 46, x: 540, y: 600, z: 1.5},
  {f: 64, x: 610, y: 690, z: 1.55},
  {f: 100, x: 560, y: 700, z: 1.5},
  {f: 118, x: 450, y: 800, z: 1.52},
  {f: 150, x: 450, y: 860, z: 1.46},
  {f: 204, x: 450, y: 860, z: 1.46},
  {f: 226, x: 1250, y: 610, z: 1.18},
  {f: 248, x: 1060, y: 560, z: 1.45},
  {f: 268, x: 1090, y: 530, z: 1.62},
  {f: 300, x: 1090, y: 530, z: 1.66},
];

export const cursor = path(0, {x: 1000, y: 990})
  .move(22, 42, center(L.tabLib, -10, 4))
  .click(CLICK_TAB)
  .move(58, 70, center(L.pickItem(0), 0, -10))
  .click(CLICK_ITEM)
  .move(80, 92, center(L.pickAdd, -20, 2))
  .click(CLICK_ADD)
  .move(110, 130, center(L.editor, 160, 80))
  .move(138, 152, center(L.button, -40, 4))
  .click(CLICK_GEN1)
  .move(160, 170, center(L.button, 40, 4))
  .move(186, 194, center(L.button, -20, 4))
  .click(CLICK_GEN2)
  .move(220, 240, center(L.card(0), 0, -60))
  .move(248, 258, center(L.addBtn, -20, 2))
  .click(CLICK_LIB)
  .done([16, 296]);

export const Image: React.FC = () => {
  const c = useCopy();
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor}>
      {(f) => {
        const pick = ramp(f, CLICK_TAB + 2, 10, ease.outCubic) * (1 - ramp(f, CLICK_ADD + 2, 8, ease.inCubic));
        const added = ramp(f, CLICK_ADD + 4, 12, ease.outBack);
        const libActive = f >= CLICK_TAB;
        const p1 = typed(c.image.prompt1, f, 108, 30);
        const selectAll = f >= 162 && f < 168;
        const promptText = f < 168 ? p1 : typed(c.image.prompt2, f, 168, 22);
        const editing = (f >= 104 && f < 152) || (f >= 162 && f < 194);
        const toast = ramp(f, CLICK_LIB + 4, 10, ease.outCubic) * (1 - ramp(f, 292, 8));
        return (
          <AppWindow icon={ImageIcon} title={c.image.title} sub={c.image.sub}>
            <Card r={L.params} icon={SlidersHorizontal} title={c.image.paramsTitle} />
            <SelectCard r={L.ratio} icon={RectangleHorizontal} label={c.image.ratio} hint={c.image.ratioHint} />
            <SelectCard r={L.quality} icon={Monitor} label={c.image.quality} hint={c.image.qualityHint} />

            <Card r={L.ref} icon={Images} title={c.image.refTitle} />
            <Abs r={rect(LEFT.x + 20, 498, 520, 48)} style={{borderRadius: 10, background: color.surfaceSunken}} />
            {[L.tabLocal, L.tabLib].map((r, i) => {
              const on = i === 1 ? libActive : !libActive;
              const Icon = i === 0 ? CloudUpload : FolderOpen;
              return (
                <Abs key={i} r={{...r, x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8}} style={{borderRadius: 8, background: on ? '#fff' : 'transparent', boxShadow: on ? '0 1px 4px rgba(20,30,60,0.12)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, transform: i === 1 ? `scale(${press(f, CLICK_TAB)})` : undefined}}>
                  <Icon size={18} color={on ? color.brand : color.muted} />
                  <Fit text={i === 0 ? c.image.tabLocal : c.image.tabLibrary} max={type.label} min={11} width={180} weight={on ? 600 : 500} style={{color: on ? color.brandDeep : color.muted, width: 'auto', maxWidth: 180}} />
                </Abs>
              );
            })}
            <Abs r={L.slot} style={{borderRadius: 11, border: `1.5px dashed ${color.lineStrong}`, background: color.surfaceSoft, opacity: 1 - added, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
              <CloudUpload size={28} color={color.faint} />
            </Abs>
            {added > 0 && (
              <Abs r={L.slot} style={{opacity: clamp(added * 1.4), transform: `scale(${0.92 + 0.08 * added})`, borderRadius: 11, background: '#fff', border: `1px solid ${color.brandLine}`, display: 'flex', alignItems: 'center', gap: 16, padding: 8, boxSizing: 'border-box'}}>
                <div style={{width: 140, height: 86, borderRadius: 8, overflow: 'hidden', flex: 'none'}}>
                  <Media src="media/reference-tumbler.png" />
                </div>
                <div style={{flex: 1}}>
                  <Fit text={c.image.pickerItem1} max={type.label + 1} min={12} width={300} weight={600} />
                  <Pill tone="brand" style={{marginTop: 8, height: 26, fontSize: 13}}>{c.image.pickerTitle}</Pill>
                </div>
              </Abs>
            )}

            <Card r={L.prompt} icon={SquarePen} title={c.image.promptTitle} />
            <Abs r={L.editor} style={{borderRadius: 10, background: color.surfaceSoft, border: `1px solid ${editing ? color.brandLine : color.line}`, padding: '12px 16px', boxSizing: 'border-box', fontSize: 19 * c.meta.uiScale, lineHeight: 1.6, color: color.ink, overflow: 'hidden'}}>
              <span style={{background: selectAll ? 'rgba(77,107,254,0.22)' : 'transparent'}}>{promptText}</span>
              {editing && <span style={{display: 'inline-block', width: 2, height: 22, background: color.brand, marginLeft: 2, verticalAlign: -4, opacity: caret(f) || (f > 108 && f < 140) || f > 168 ? 1 : 0}} />}
            </Abs>
            <Card r={L.submit} />
            <PrimaryButton r={L.button} f={f} label={c.common.generate} clicks={[CLICK_GEN1, CLICK_GEN2]} enabled={ramp(f, 100, 10)} />
            <BrandDot r={rect(LEFT.x, 990, LEFT.w, 28)} />

            {/* Right: image records */}
            <Card r={L.right} pad={0} />
            <Abs r={rect(RIGHT.x + 24, TOP + 14, 600, 48)} style={{display: 'flex', alignItems: 'center', gap: 14}}>
              <IconTile icon={History} size={42} />
              <div>
                <Fit text={c.image.recordsTitle} max={type.cardTitle + 1} min={14} width={500} weight={650} />
                <Fit text={c.image.recordsSub} max={type.meta} min={11} width={500} weight={400} style={{color: color.muted}} />
              </div>
            </Abs>
            <Abs r={rect(RIGHT.x, TOP + 76, RIGHT.w, 1)} style={{background: color.line}} />
            {[0, 1].map((i) => (
              <RecordCard key={i} f={f} i={i} start={START[i]} reveal={REVEAL[i]} />
            ))}
            {f >= 236 && (
              <Abs r={L.addBtn} style={{opacity: ramp(f, 236, 8), borderRadius: 10, background: 'rgba(255,255,255,0.94)', border: `1px solid ${color.line}`, boxShadow: shadow.card, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, transform: `scale(${press(f, CLICK_LIB)})`}}>
                {f >= CLICK_LIB + 2 ? <Check size={18} color={color.ok} strokeWidth={2.6} /> : <FolderPlus size={18} color={color.brand} />}
                <Fit text={f >= CLICK_LIB + 2 ? c.image.added : c.image.addToLibrary} max={type.meta + 1} min={11} width={150} weight={600} style={{color: color.ink, width: 'auto', maxWidth: 150}} />
              </Abs>
            )}
            {toast > 0 && (
              <Abs r={L.toast} style={{opacity: toast, transform: `translateY(${(1 - toast) * 12}px)`, borderRadius: 12, background: color.ink, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, boxShadow: shadow.float}}>
                <Check size={20} color="#7DDBB9" strokeWidth={2.6} />
                <Fit text={c.image.added} max={type.label} min={12} width={260} weight={600} style={{width: 'auto', maxWidth: 260}} />
              </Abs>
            )}
            {/* Library picker popover */}
            {pick > 0.01 && (
              <Abs r={L.picker} style={{opacity: pick, transform: `translateY(${(1 - pick) * -10}px)`, borderRadius: 14, background: '#fff', border: `1px solid ${color.line}`, boxShadow: shadow.menu}}>
                <div style={{display: 'flex', gap: 22, padding: '16px 18px 0', fontSize: type.label}}>
                  <span style={{fontWeight: 650, color: color.ink, borderBottom: `2px solid ${color.brand}`, paddingBottom: 6}}>{c.image.pickerTitle}</span>
                  <span style={{color: color.muted}}>{c.image.pickerTabRole}</span>
                </div>
              </Abs>
            )}
            {pick > 0.01 &&
              [
                {src: 'media/reference-tumbler.png', label: c.image.pickerItem1},
                {src: 'media/digital-human-model-sample.png', label: c.image.pickerItem2},
              ].map((it, i) => {
                const sel = i === 0 && f >= CLICK_ITEM;
                return (
                  <Abs key={i} r={L.pickItem(i)} style={{opacity: pick, borderRadius: 12, border: `2px solid ${sel ? color.brand : color.line}`, overflow: 'hidden', background: '#fff', transform: i === 0 ? `scale(${press(f, CLICK_ITEM)})` : undefined}}>
                    <div style={{height: 128}}>
                      <Media src={it.src} position="center 30%" />
                    </div>
                    <div style={{padding: '12px 12px', display: 'flex', alignItems: 'center', gap: 6}}>
                      <Fit text={it.label} max={type.meta + 1} min={11} width={146} weight={600} />
                      {sel && <Check size={18} color={color.brand} strokeWidth={2.6} />}
                    </div>
                  </Abs>
                );
              })}
            {pick > 0.01 && (
              <Abs r={L.pickAdd} style={{opacity: pick * (0.5 + 0.5 * ramp(f, CLICK_ITEM, 6)), borderRadius: 10, background: color.brand, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${press(f, CLICK_ADD)})`}}>
                <Fit text={c.image.pickerAdd} max={type.label} min={12} width={360} weight={600} style={{textAlign: 'center'}} />
              </Abs>
            )}

          </AppWindow>
        );
      }}
    </SceneFrame>
  );
};

const RecordCard: React.FC<{f: number; i: number; start: number; reveal: number}> = ({f, i, start, reveal}) => {
  const c = useCopy();
  const r = L.card(i);
  const appear = ramp(f, start, 10, ease.outCubic);
  if (appear <= 0) return null;
  const rev = ramp(f, reveal, 16, ease.outCubic);
  const phases = [c.image.phase1, c.image.phase2, c.image.phase3];
  const span = reveal - start;
  const ph = Math.min(2, Math.floor(((f - start) / span) * 3));
  const prog = [16, 38, 66, 88][ph] / 100 + (((f - start) / span) * 3 - ph) * 0.12;
  const src = i === 0 ? 'media/result-tumbler.png' : 'media/model-tumbler.png';
  return (
    <Abs r={r} style={{opacity: appear, transform: `translateY(${(1 - appear) * 18}px)`, borderRadius: 14, background: '#fff', border: `1px solid ${color.line}`, overflow: 'hidden', boxShadow: shadow.card}}>
      <div style={{position: 'absolute', left: 0, top: 0, width: r.w, height: 300, background: color.surfaceSunken, overflow: 'hidden'}}>
        {/* Pending placeholder with real phase labels */}
        <div style={{position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, opacity: 1 - rev}}>
          <Spinner f={f} size={30} />
          <div style={{fontSize: type.label, color: color.inkSoft, fontWeight: 500}}>{phases[Math.max(0, ph)]}</div>
          <Progress value={rev > 0 ? 1 : prog} width={220} />
        </div>
        {rev > 0 && (
          <div style={{position: 'absolute', inset: 0, clipPath: `inset(0 ${(1 - rev) * 100}% 0 0)`, transform: `scale(${1.06 - 0.06 * rev})`}}>
            <Media src={src} position={i === 0 ? 'center 55%' : 'center 30%'} />
          </div>
        )}
      </div>
      <div style={{position: 'absolute', left: 18, top: 316, right: 18, display: 'flex', alignItems: 'center', gap: 10}}>
        <Pill tone={rev > 0.5 ? 'ok' : 'muted'} style={{height: 28, fontSize: 13}}>{rev > 0.5 ? c.common.done : <Spinner f={f} size={14} />}</Pill>
        <Fit text={i === 0 ? c.image.result1 : c.image.result2} max={type.label + 1} min={12} width={300} weight={650} />
      </div>
      <div style={{position: 'absolute', left: 18, top: 356, right: 18, fontSize: type.meta, color: color.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'}}>
        {i === 0 ? c.image.prompt1 : c.image.prompt2}
      </div>
    </Abs>
  );
};
