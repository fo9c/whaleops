// Scene 6 · 数字人口播：人物图 + 文案阶段的口播稿 → 确认规则（人工确认 1）→ 审核分镜（人工确认 2）→
// 生成视频。三步等宽导航与两次人工确认均保留，与 DigitalHumanWorkspace 一致。
import React from 'react';
import {ChevronDown, Mic2, Monitor, ShieldCheck, Smartphone, SquarePen, UserCheck, UserRound, Clapperboard, SlidersHorizontal, ImageIcon, Video as VideoIcon} from 'lucide-react';
import {AppWindow, BOTTOM, LEFT, RIGHT, SceneFrame, TOP} from '../components/SceneFrame';
import {Abs, BrandDot, Card, CardTitle, CheckDot, IconTile, Media, Pill, PrimaryButton, Progress, SelectCard, Spinner, StepNav} from '../components/ui';
import {center, path, rect} from '../lib/cursor';
import type {CamKey} from '../lib/camera';
import {clamp, ease, ramp} from '../lib/motion';
import {Fit, useCopy} from '../lib/copy';
import {color, shadow, type} from '../theme';
import {Img, staticFile} from 'remotion';

const DUR = 360;
const CLICK_START = 54;
const RULES_ON = 86;
const CLICK_RULES = 160;
const SB_ON = 196;
const CLICK_SB = 264;
const VIDEO_ON = 272;

export const L = {
  person: rect(LEFT.x, TOP, LEFT.w, 170),
  personTile: rect(LEFT.x + 20, TOP + 52, 520, 100),
  script: rect(LEFT.x, 470, LEFT.w, 200),
  scriptText: rect(LEFT.x + 20, 518, 520, 140),
  settings: rect(LEFT.x, 686, LEFT.w, 150),
  nav: rect(LEFT.x, 846, LEFT.w, 46),
  submit: rect(LEFT.x, 902, LEFT.w, 128),
  button: rect(LEFT.x + 20, 918, 520, 62),
  right: rect(RIGHT.x, TOP, RIGHT.w, BOTTOM - TOP),
  intro: (i: number) => rect(RIGHT.x + 32, 470 + i * 118, RIGHT.w - 64, 104),
  cardA: rect(RIGHT.x + 24, 380, RIGHT.w - 48, 196),
  cardB: rect(RIGHT.x + 24, 590, RIGHT.w - 48, 222),
  callout: rect(RIGHT.x + 24, 828, RIGHT.w - 48, 170),
  board: rect(RIGHT.x + 32, 384, 338, 600),
  quad: (i: number) => rect(RIGHT.x + 32 + (i % 2) * 169, 384 + Math.floor(i / 2) * 300, 169, 300),
  node: (i: number) => rect(RIGHT.x + 396, 384 + i * 108, 592, 96),
  callout2: rect(RIGHT.x + 396, 822, 592, 162),
  video: rect(RIGHT.x + 32, 384, 338, 600),
};

const cam: CamKey[] = [
  {f: 0, x: 960, y: 580, z: 0.92},
  {f: 16, x: 960, y: 580, z: 0.92},
  {f: 34, x: 450, y: 590, z: 1.4},
  {f: 52, x: 450, y: 860, z: 1.36},
  {f: 68, x: 1240, y: 650, z: 1.08},
  {f: 96, x: 1250, y: 600, z: 1.3},
  {f: 128, x: 1250, y: 760, z: 1.32},
  {f: 150, x: 820, y: 880, z: 1.22},
  {f: 170, x: 1050, y: 650, z: 1.05},
  {f: 214, x: 1254, y: 684, z: 1.38},
  {f: 246, x: 1254, y: 700, z: 1.4},
  {f: 262, x: 820, y: 880, z: 1.22},
  {f: 284, x: 1120, y: 660, z: 1.05},
  {f: 312, x: 1240, y: 690, z: 1.28},
  {f: 360, x: 1240, y: 690, z: 1.33},
];

export const cursor = path(0, {x: 900, y: 1000})
  .move(20, 36, center(L.scriptText, 120, 10))
  .move(42, 50, center(L.button, -30, 4))
  .click(CLICK_START)
  .move(92, 106, center(L.cardA, 120, 20))
  .move(116, 130, center(L.callout, 200, 0))
  .move(140, 154, center(L.button, -30, 4))
  .click(CLICK_RULES)
  .move(196, 206, center(L.quad(0)))
  .move(210, 216, center(L.quad(1)))
  .move(222, 228, center(L.quad(2)))
  .move(234, 240, center(L.quad(3)))
  .move(248, 258, center(L.button, -30, 4))
  .click(CLICK_SB)
  .move(282, 302, center(L.video, 220, 40))
  .done([8, 350]);

export const Presenter: React.FC = () => {
  const c = useCopy();
  const p = c.presenter;
  return (
    <SceneFrame dur={DUR} cam={cam} cursor={cursor}>
      {(f) => {
        const phase = f >= VIDEO_ON ? 3 : f >= SB_ON ? 2 : f >= RULES_ON ? 1 : 0;
        const analyzing = f >= CLICK_START + 2 && f < RULES_ON;
        const storyboarding = f >= CLICK_RULES + 2 && f < SB_ON;
        const fadeIn = (at: number) => ramp(f, at, 14, ease.outCubic);
        const step = phase >= 3 ? 2 : phase === 2 || storyboarding ? 1 : 0;
        const done = [f >= CLICK_RULES + 2 ? 0 : -1, f >= CLICK_SB + 2 ? 1 : -1].filter((x) => x >= 0);
        const rules = f >= RULES_ON;
        const confirmed1 = f >= CLICK_RULES + 2;
        const confirmed2 = f >= CLICK_SB + 2;
        const btnLabel = phase === 0 ? c.common.generate : phase === 1 ? p.confirmRules : phase === 2 ? p.confirmStoryboard : p.videoStatus;
        const headerIcon = [UserCheck, SlidersHorizontal, ImageIcon, VideoIcon][phase];
        const headerTitle = [p.introTitle, p.rulesTitle, p.storyboardTitle, p.videoTitle][phase];
        const headerSub = [p.introSub, p.step1Hint, p.storyboardSub, p.videoNote][phase];
        const hoverQuad = [196, 210, 222, 234].findIndex((a, i) => f >= a + 6 && f < [210, 222, 234, 250][i]);
        return (
          <AppWindow icon={UserRound} title={p.title} sub={p.sub}>
            <Card r={L.person} icon={UserRound} title={p.personTitle} />
            <Abs r={L.personTile} style={{borderRadius: 12, background: color.surfaceSoft, border: `1px solid ${color.line}`, display: 'flex', alignItems: 'center', gap: 16, padding: 8, boxSizing: 'border-box'}}>
              <div style={{width: 48, height: 84, borderRadius: 7, overflow: 'hidden', flex: 'none'}}>
                <Media src="media/digital-human-model-sample.png" />
              </div>
              <Fit text={p.personFile} max={type.label + 1} min={12} width={380} weight={600} />
            </Abs>
            <Card r={L.script} icon={SquarePen} title={p.scriptTitle} />
            <Abs r={L.scriptText} style={{borderRadius: 10, background: color.surfaceSoft, border: `1px solid ${color.line}`, padding: '10px 14px', boxSizing: 'border-box', fontSize: 16 * c.meta.uiScale, lineHeight: 1.6, color: color.inkSoft, overflow: 'hidden'}}>
              {c.text.script}
            </Abs>
            {/* Settings → performance settings once rules exist */}
            <Card r={L.settings} icon={rules ? SlidersHorizontal : Monitor} title={rules ? p.settingsTitle : p.paramsTitle} />
            {!rules ? (
              <>
                <SelectCard r={rect(LEFT.x + 20, 734, 254, 82)} icon={Smartphone} label={p.ratio} hint={p.ratioHint} />
                <SelectCard r={rect(LEFT.x + 286, 734, 254, 82)} icon={Monitor} label={p.quality} hint={p.qualityHint} />
              </>
            ) : (
              [
                [p.role, p.roleValue],
                [p.frequency, p.frequencyValue],
                [p.style, p.styleValue],
              ].map(([k, v], i) => (
                <Abs key={k} r={rect(LEFT.x + 20, 732 + i * 32, 520, 30)} style={{opacity: fadeIn(RULES_ON + i * 3), display: 'flex', alignItems: 'center', gap: 12}}>
                  <Fit text={k} max={type.meta + 1} min={11} width={140} weight={400} style={{color: color.muted}} />
                  <Fit text={v} max={type.label} min={11} width={300} weight={650} style={{color: color.ink, width: 'auto', maxWidth: 300}} />
                  {!confirmed1 && <ChevronDown size={16} color={color.faint} />}
                </Abs>
              ))
            )}
            <StepNav r={L.nav} steps={[p.step1, p.step2, p.step3]} active={step} done={done} f={f} doneAt={[CLICK_RULES + 2, CLICK_SB + 2]} />
            <Card r={L.submit} />
            <PrimaryButton r={L.button} f={f} label={btnLabel} clicks={[CLICK_START, CLICK_RULES, CLICK_SB]} busy={analyzing || storyboarding || phase === 3} enabled={analyzing || storyboarding ? 0.6 : 1} />
            <BrandDot r={rect(LEFT.x, 990, LEFT.w, 28)} />

            {/* Right panel */}
            <Card r={L.right} pad={0} />
            <Abs r={rect(RIGHT.x + 24, TOP + 14, 640, 48)} style={{display: 'flex', alignItems: 'center', gap: 14}}>
              <IconTile icon={headerIcon} size={42} />
              <div>
                <Fit text={headerTitle} max={type.cardTitle + 1} min={14} width={560} weight={650} />
                <Fit text={headerSub} max={type.meta} min={11} width={560} weight={400} style={{color: color.muted}} />
              </div>
            </Abs>
            <Abs r={rect(RIGHT.x + 600, TOP + 22, RIGHT.w - 624, 36)} style={{display: 'flex', justifyContent: 'flex-end', gap: 8}}>
              {phase >= 1 && <CheckPill label={p.check1} ok={confirmed1} />}
              {phase >= 2 && <CheckPill label={p.check2} ok={confirmed2} />}
            </Abs>
            <Abs r={rect(RIGHT.x, TOP + 76, RIGHT.w, 1)} style={{background: color.line}} />

            {/* Phase 0 · the three-step promise */}
            {phase === 0 && !analyzing &&
              [
                [SlidersHorizontal, p.step1, p.step1Hint],
                [ImageIcon, p.step2, p.step2Hint],
                [Clapperboard, p.step3, p.step3Hint],
              ].map(([Icon, t, h], i) => {
                const r = L.intro(i);
                return (
                  <Abs key={i} r={r} style={{display: 'flex', alignItems: 'center', gap: 20, borderRadius: 14, background: '#fff', border: `1px solid ${color.line}`, padding: '0 24px', boxSizing: 'border-box', opacity: fadeIn(4 + i * 4)}}>
                    <div style={{width: 30, fontSize: 18, fontWeight: 700, color: color.faint}}>{i + 1}</div>
                    <IconTile icon={Icon as typeof UserRound} size={48} />
                    <div>
                      <Fit text={t as string} max={type.body + 1} min={13} width={680} weight={650} />
                      <Fit text={h as string} max={type.meta + 1} min={11} width={680} weight={400} style={{color: color.muted, marginTop: 4}} />
                    </div>
                  </Abs>
                );
              })}
            {phase === 0 && !analyzing && (
              <Abs r={rect(RIGHT.x + 32, 392, RIGHT.w - 64, 60)}>
                <Fit text={p.introTitle} max={28 * c.meta.titleScale} min={18} width={RIGHT.w - 64} weight={700} />
              </Abs>
            )}
            {(analyzing || storyboarding) && <StageMessage f={f} text={analyzing ? p.analyzing : p.storyboarding} />}

            {/* Phase 1 · rules review — human confirmation 1 */}
            {phase === 1 && !storyboarding && (
              <>
                <Card r={L.cardA} icon={UserRound} title={p.contentTitle} style={{opacity: fadeIn(RULES_ON)}}>
                  <Dl rows={[[p.features, p.featuresValue], [p.contentType, p.contentTypeValue], [p.purpose, p.purposeValue]]} />
                </Card>
                <Card r={L.cardB} icon={Mic2} title={p.directionTitle} style={{opacity: fadeIn(RULES_ON + 5)}}>
                  <Dl rows={[[p.tone, p.toneValue], [p.gaze, p.gazeValue], [p.avoid, p.avoidValue]]} />
                </Card>
                <Callout r={L.callout} f={f} at={RULES_ON + 10} title={p.check1} hint={p.step1Hint} ok={confirmed1} okAt={CLICK_RULES + 2} />
              </>
            )}

            {/* Phase 2 · storyboard review — human confirmation 2 */}
            {phase === 2 && (
              <>
                <Abs r={L.board} style={{borderRadius: 12, overflow: 'hidden', boxShadow: shadow.card, opacity: fadeIn(SB_ON), transform: `scale(${0.97 + 0.03 * fadeIn(SB_ON)})`}}>
                  <Media src="media/digital-human-storyboard-sample.png" fit="cover" />
                </Abs>
                {hoverQuad >= 0 && <Abs r={L.quad(hoverQuad)} style={{border: `3px solid ${color.brand}`, borderRadius: 4, boxSizing: 'border-box', boxShadow: '0 0 0 4px rgba(77,107,254,0.18)'}} />}
                {[
                  [p.panel1, p.panel1Hint],
                  [p.panel2, p.panel2Hint],
                  [p.panel3, p.panel3Hint],
                  [p.panel4, p.panel4Hint],
                ].map(([t, h], i) => (
                  <Abs key={i} r={L.node(i)} style={{opacity: fadeIn(SB_ON + 4 + i * 3), display: 'flex', alignItems: 'center', gap: 16, borderRadius: 12, padding: '0 18px', boxSizing: 'border-box', background: hoverQuad === i ? color.brandSoft : color.surfaceSoft, border: `1px solid ${hoverQuad === i ? color.brandLine : color.line}`}}>
                    <div style={{width: 30, height: 30, borderRadius: 30, background: '#fff', border: `1px solid ${color.line}`, fontSize: 14, fontWeight: 700, color: color.brand, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none'}}>{i + 1}</div>
                    <div>
                      <Fit text={t} max={type.label + 1} min={12} width={480} weight={650} />
                      <Fit text={h} max={type.meta} min={11} width={480} weight={400} style={{color: color.muted, marginTop: 3}} />
                    </div>
                  </Abs>
                ))}
                <Callout r={L.callout2} f={f} at={SB_ON + 16} title={p.check2} hint={p.step2Hint} ok={confirmed2} okAt={CLICK_SB + 2} />
              </>
            )}

            {/* Phase 3 · generate video (in progress; no fabricated result) */}
            {phase === 3 && (
              <>
                <Abs r={L.video} style={{borderRadius: 14, overflow: 'hidden', background: color.ink, boxShadow: shadow.float, opacity: fadeIn(VIDEO_ON)}}>
                  <div style={{position: 'absolute', inset: -30, filter: 'blur(22px)', opacity: 0.6}}>
                    <Media src="media/digital-human-model-sample.png" />
                  </div>
                  <div style={{position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(15,23,41,0.1), rgba(15,23,41,0.6))'}} />
                  <div style={{position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, color: '#fff', padding: 24, textAlign: 'center'}}>
                    <Spinner f={f} size={34} c="#fff" />
                    <Fit text={p.videoStatus} max={type.body} min={12} width={290} weight={650} lines={2} style={{textAlign: 'center'}} />
                    <Progress value={0.1 + 0.25 * ramp(f, VIDEO_ON, 80)} width={220} />
                  </div>
                </Abs>
                {[
                  [p.check1, p.step1],
                  [p.check2, p.step2],
                ].map(([t], i) => (
                  <Abs key={i} r={rect(RIGHT.x + 396, 384 + i * 96, 592, 84)} style={{opacity: fadeIn(VIDEO_ON + 4 + i * 4), display: 'flex', alignItems: 'center', gap: 16, borderRadius: 12, padding: '0 20px', boxSizing: 'border-box', background: color.okSoft, border: '1px solid #BFE6D8'}}>
                    <CheckDot size={28} />
                    <Fit text={t} max={type.label + 1} min={12} width={480} weight={650} style={{color: '#14624A'}} />
                  </Abs>
                ))}
                <Abs r={rect(RIGHT.x + 396, 588, 592, 200)} style={{opacity: fadeIn(VIDEO_ON + 12), borderRadius: 12, background: color.surfaceSoft, border: `1px solid ${color.line}`, padding: 20, boxSizing: 'border-box'}}>
                  <div style={{display: 'flex', gap: 10, flexWrap: 'wrap'}}>
                    <Pill tone="muted">{p.ratio} {p.ratioHint}</Pill>
                    <Pill tone="muted">{p.quality} {p.qualityHint}</Pill>
                    <Pill tone="muted">{p.roleValue}</Pill>
                  </div>
                  <div style={{marginTop: 18, fontSize: type.meta + 1, lineHeight: 1.6, color: color.inkSoft}}>{p.videoNote}</div>
                </Abs>
              </>
            )}
          </AppWindow>
        );
      }}
    </SceneFrame>
  );
};

const Dl: React.FC<{rows: string[][]}> = ({rows}) => (
  <div style={{marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12}}>
    {rows.map(([k, v]) => (
      <div key={k} style={{display: 'flex', gap: 18, alignItems: 'baseline'}}>
        <div style={{width: 120, flex: 'none', fontSize: type.meta + 1, color: color.muted}}>{k}</div>
        <div style={{fontSize: type.label + 1, color: color.ink, lineHeight: 1.45}}>{v}</div>
      </div>
    ))}
  </div>
);

const CheckPill: React.FC<{label: string; ok: boolean}> = ({label, ok}) => (
  <Pill tone={ok ? 'ok' : 'brand'}>
    {ok ? <ShieldCheck size={16} /> : <UserCheck size={16} />}
    {label}
  </Pill>
);

const Callout: React.FC<{r: ReturnType<typeof rect>; f: number; at: number; title: string; hint: string; ok: boolean; okAt: number}> = ({r, f, at, title, hint, ok, okAt}) => {
  const a = ramp(f, at, 14, ease.outCubic);
  const okT = ramp(f, okAt, 10, ease.outCubic);
  return (
    <Abs r={r} style={{opacity: a, transform: `translateY(${(1 - a) * 12}px)`, borderRadius: 14, padding: '0 26px', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 20, background: ok ? color.okSoft : color.brandSoft, border: `1.5px solid ${ok ? '#BFE6D8' : color.brandLine}`}}>
      {ok ? <CheckDot size={44} on={okT} /> : (
        <div style={{width: 44, height: 44, borderRadius: 44, background: '#fff', border: `1.5px solid ${color.brandLine}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none'}}>
          <UserCheck size={22} color={color.brand} />
        </div>
      )}
      <div>
        <Fit text={title} max={type.body + 2} min={13} width={r.w - 120} weight={700} style={{color: ok ? '#14624A' : color.brandDeep}} />
        <Fit text={hint} max={type.meta + 1} min={11} width={r.w - 120} weight={400} style={{color: color.muted, marginTop: 6}} />
      </div>
    </Abs>
  );
};

const StageMessage: React.FC<{f: number; text: string}> = ({f, text}) => (
  <Abs r={rect(RIGHT.x, 420, RIGHT.w, 520)} style={{display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18}}>
    <Spinner f={f} size={40} />
    <Fit text={text} max={type.body + 2} min={13} width={700} weight={600} style={{textAlign: 'center', color: color.inkSoft}} />
    <div style={{display: 'flex', gap: 10}}>
      {[0, 1, 2].map((i) => (
        <div key={i} style={{width: 120, height: 8, borderRadius: 8, background: color.surfaceSunken, overflow: 'hidden'}}>
          <div style={{width: `${clamp(((f + i * 9) % 40) / 40) * 100}%`, height: '100%', background: color.brandLine}} />
        </div>
      ))}
    </div>
  </Abs>
);
