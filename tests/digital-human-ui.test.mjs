import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// Read-only UI regression checks. These tests do not import the application,
// server, store, or API client, and never connect to a database or paid model.
const source = readFileSync(new URL('../src/DigitalHumanWorkspace.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/digital-human.css', import.meta.url), 'utf8');
const shellCss = readFileSync(new URL('../src/video-workspace.css', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `UI source section exists: ${start}`);
  return source.slice(from, to);
}

const stageRail = section('function StageRail(', 'function HistoryActions(');
const historyActions = section('function HistoryActions(', 'function RecordPoster(');
const recordsList = section('function RecordsList(', 'function AvatarInput(');
const createPanel = section('function CreatePanel(', 'function RuleSelect(');
const detail = section('function DetailPage(', 'export function DigitalHumanWorkspace(');
const rendering = section('function StatusBadge(', 'export function DigitalHumanWorkspace(');

test('digital human creation and review use the shared fixed-column video workspace', () => {
  assert.match(source, /className="dh-workspace video-business-workspace"/);
  assert.match(tokens, /--tool-input-column-width:\s*430px/);
  assert.match(tokens, /--tool-workspace-gap:\s*14px/);
  assert.match(shellCss, /\.video-business-workspace:is\([^)]*\.dh-workspace[^)]*\)\s*\{[^}]*grid-template-columns:\s*var\(--tool-input-column-width\) minmax\(0, 1fr\)/s);
  assert.match(detail, /className="dh-create-column"/);
  assert.match(detail, /className="dh-records-panel dh-detail-result"/);
  assert.match(detail, /VideoWorkspaceHeading[^>]*\bintro\b/);
  assert.doesNotMatch(detail, /dh-detail-page|dh-detail-body|<aside\b/);
  assert.doesNotMatch(css, /grid-template-columns:\s*214px|\.dh-detail-page\b|\.dh-detail-actions\b/);
});

test('completed step markers follow task progress rather than the currently viewed step', () => {
  const helper = source.match(/^export function getDigitalHumanStepState\(record, index\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(helper, 'step state is available as a pure source helper');
  // Execute only this pure helper in an isolated VM, never the React module.
  const getState = runInNewContext(`${helper.replace(/^export /, '')}; getDigitalHumanStepState`, {}, { timeout: 100 });
  const cases = [
    { status: 'analyzing', stage: 0, done: [false, false, false], available: [true, false, false] },
    { status: 'rules-review', stage: 0, done: [false, false, false], available: [true, false, false] },
    { status: 'storyboarding', stage: 1, done: [true, false, false], available: [true, true, false] },
    { status: 'storyboard-review', stage: 1, done: [true, false, false], available: [true, true, false] },
    { status: 'video-generating', stage: 2, done: [true, true, false], available: [true, true, true] },
    { status: 'completed', stage: 2, done: [true, true, true], available: [true, true, true] },
    { status: 'failed', stage: 0, done: [false, false, false], available: [true, false, false] },
    { status: 'failed', stage: 1, done: [true, false, false], available: [true, true, false] },
    { status: 'failed', stage: 2, done: [true, true, false], available: [true, true, true] },
  ];
  for (const scenario of cases) {
    for (const selectedStage of [0, 1, 2]) {
      for (const index of [0, 1, 2]) {
        const actual = getState({ ...scenario, selectedStage }, index);
        assert.deepEqual({ ...actual }, { done: scenario.done[index], available: scenario.available[index] },
          `${scenario.status}, stage ${scenario.stage}, viewing ${selectedStage}, step ${index}`);
      }
    }
  }
});

test('three equal-width step buttons support safe review and accessible completion feedback', () => {
  assert.match(css, /\.dh-step-navigation\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/s);
  assert.match(stageRail, /getDigitalHumanStepState\(record, index\)/);
  assert.match(stageRail, /disabled=\{!available\}/);
  assert.match(stageRail, /aria-pressed=\{selectedStage === index\}/);
  assert.match(stageRail, /done \? <Check\b[^>]*\/> : index \+ 1/);
  assert.match(stageRail, /onClick=\{\(\) => onSelect\(index\)\}/);
  assert.doesNotMatch(stageRail, /confirmRules|confirmStoryboard|generateStoryboard|startVideo|apiRequest/);
  assert.match(detail, /<StageRail record=\{record\} selectedStage=\{selectedStage\} onSelect=\{setSelectedStage\}/);
});

test('creation, manual reviews and completed records share the video submission controls', () => {
  for (const panel of [createPanel, detail]) {
    assert.match(panel, /<footer className="dh-create-footer video-generation-submit"/);
    assert.match(panel, /className="video-generation-primary"/);
    assert.match(panel, /className="video-generation-caption"/);
    const primary = panel.match(/<button\b[^>]*className="video-generation-primary"[\s\S]*?<\/button>/)?.[0];
    assert.ok(primary, 'the primary action remains a semantic button');
    assert.doesNotMatch(primary, /<CreditCost|<StageEstimate|预计消耗/);
  }
  assert.match(detail, /record\.status === "completed"\) \{ action = \(\) => editInputs\(record\); label = "重新创作"/);
  assert.match(detail, /确认规则，生成分镜/);
  assert.match(detail, /确认分镜，生成视频/);
  assert.match(detail, /<StageEstimate record=\{record\}/);
  assert.doesNotMatch(detail, /className="primary"|className="secondary"|submit-credit-label/);
});

test('the rendered workflow removes internal technical copy while preserving useful content', () => {
  assert.doesNotMatch(rendering, /人物\s*A\b|口播稿\s*T\b|系统图片\s*B\b|不可变|真实异步|异步任务已经提交/);
  assert.doesNotMatch(rendering, /流程说明 · 此处不自动创建任务或消耗积分|文本模型结合人物图与口播目的生成/);
  for (const title of ['主体人物', '口播稿', '演绎设置', '动作分镜', '生成参数']) {
    assert.ok(rendering.includes(`title="${title}"`), `preserves clear input or stage label: ${title}`);
  }
  for (const stage of [0, 1, 2]) assert.ok(detail.includes(`selectedStage === ${stage}`), 'only the chosen stage is rendered');
  assert.match(rendering, /PNG、JPG、WebP · 最大 10MB/);
  assert.match(detail, /className="dh-save-notice" role="status" aria-live="polite"/);
});

test('history actions reuse the fixed-width count and do not reset list filters on detail return', () => {
  assert.match(historyActions, /className="shot-history-toggle"/);
  assert.match(historyActions, /<History\b[^>]*\/>历史生成记录<small>\{count >= 100 \? "99\+" : count\}<\/small>/);
  assert.match(historyActions, /className="shot-delete-record"/);
  assert.match(historyActions, /disabled=\{busy \|\| record\.sample\}/);
  assert.match(detail, /<HistoryActions\b[^>]*busy=\{busy\}/);
  assert.doesNotMatch(historyActions, /disabled=\{[^}]*record\.(?:status|stage|ownerUserId)/);
  assert.match(shellCss, /:is\([^)]*\.shot-history-toggle[^)]*\)\s*\{\s*width:\s*164px;\s*min-width:\s*164px/);
  assert.match(shellCss, /:is\([^)]*\.shot-history-toggle[^)]*\) > small\s*\{\s*width:\s*3ch;\s*min-width:\s*3ch/);
  assert.doesNotMatch(recordsList, /useState\(/);
  assert.match(source, /const \[inspiration, setInspiration\] = useState\(true\)/);
  assert.match(source, /const \[historyFilter, setHistoryFilter\] = useState\("all"\)/);
  assert.match(source, /back=\{\(\) => \{ setActiveRecordId\(null\); setInspiration\(false\); \}\}/);
  assert.match(css, /\.dh-filter-tabs button\[aria-pressed="true"\]/);
});

test('history thumbnails and completed previews share the glass video player', () => {
  const poster = section('function RecordPoster(', 'function RecordsList(');
  const media = readFileSync(new URL('../src/DigitalHumanMedia.jsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ DigitalHumanVideo as GlassVideo, DigitalHumanImage \} from "\.\/DigitalHumanMedia\.jsx"/);
  assert.match(poster, /<GlassVideo compact src=\{record\.videoUrl\} muted preload="metadata" disablePictureInPicture/);
  assert.match(detail, /<GlassVideo src=\{record\.videoUrl\} controls playsInline disablePictureInPicture/);
  assert.match(media, /import \{ GlassVideo \} from "\.\/GlassVideo\.jsx"/);
  assert.match(media, /protectedSource && usesHeaderAuthTransport\(\)/);
  assert.match(media, /fetchMedia: fetchAuthenticatedMedia/);
  assert.match(media, /return <GlassVideo [^>]*src=\{media\.url \|\| undefined\}/);
  assert.equal((media.match(/<GlassVideo\b/g) || []).length, 1, 'each wrapper renders a single native player through GlassVideo');
  assert.match(media, /aria-label=\{`重新读取\$\{label\}`\}/);
  assert.match(media, /onError=\{event => \{ media\.onError\(\); onError\?\.\(event\); \}\}/);
  assert.doesNotMatch(poster + detail, /<video\b|\bautoPlay\b/);
  assert.doesNotMatch(media, /<video\b|\bautoPlay\b/);
  assert.doesNotMatch(detail, /setMediaError|dh-video-unavailable/);
});

test('portrait upload reserves the same height before and after selection without cropping', () => {
  assert.match(css, /\.dh-avatar-dropzone\s*\{[^}]*height:\s*190px/s);
  assert.match(css, /\.dh-avatar-preview\s*\{[^}]*height:\s*190px/s);
  assert.match(css, /\.dh-avatar-preview > img\s*\{[^}]*object-fit:\s*contain/s);
  assert.match(css, /\.dh-avatar-preview b\s*\{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/s);
});

test('hover controls stay stationary and animations respect reduced motion', () => {
  const hoverRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes(':hover'));
  assert.ok(hoverRules.length > 0);
  for (const [, selector, declarations] of hoverRules) {
    const transforms = [...declarations.matchAll(/\btransform:\s*([^;}]*)/g)];
    for (const [, value] of transforms) assert.equal(value.trim(), 'none', `${selector.trim()} must not move on hover`);
  }
  assert.match(css, /\.dh-disclosure-content\s*\{[^}]*grid-template-rows:\s*0fr[^}]*transition:\s*grid-template-rows/s);
  assert.match(css, /\.dh-prompt-disclosure\.is-open \.dh-disclosure-content\s*\{[^}]*grid-template-rows:\s*1fr/s);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.dh-disclosure-content[\s\S]*transition:\s*none;[\s\S]*\.dh-stage-content\s*\{\s*animation:\s*none;/);
  assert.match(css, /\.dh-workspace button:focus-visible/);
});
