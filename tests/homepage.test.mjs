import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import test from 'node:test';
import {HOME_MODES,HOME_FEATURES,HOME_SHOWCASE} from '../src/home-content.mjs';
import {HOME_CREATION_DEFAULTS,IMAGE_ASPECT_PRESETS,IMAGE_RESOLUTION_PRESETS,IMAGE_SIZE_MATRIX,VIDEO_RATIO_OPTIONS,VIDEO_RESOLUTION_OPTIONS,homeCreationRequest,normalizeHomeParameters} from '../src/home-creation.mjs';
import {homeMotionRuns} from '../src/useHomeMotion.mjs';

const source=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('showcase video marker stays top-right and yields to the shared hover caption',()=>{
  const css=source('src/homepage.css'),homepage=source('src/Homepage.jsx');
  assert.match(css,/\.home-page \.home-video-mark \{[^}]*right:12px;top:12px/);
  assert.match(css,/\.home-work:hover \.home-video-mark,\.home-work:focus-visible \.home-video-mark \{opacity:0\}/);
  assert.match(css,/\.home-work:hover \.home-work-caption,\.home-work:focus-visible \.home-work-caption \{opacity:1\}/);
  assert.doesNotMatch(css,/\.home-work:hover \.home-video-mark[^}]*bottom:auto/);
  assert.match(homepage,/<span className="home-work-caption"><span>\{asset.title\}<\/span><ArrowUpRight aria-hidden="true"\/>/);
});

test('ambient motion runs only while visible, active and permitted',()=>{
  const ready={active:true,inView:true,documentVisible:true,paused:false,reducedMotion:false};
  assert.equal(homeMotionRuns(ready),true);
  for(const key of ['active','inView','documentVisible'])assert.equal(homeMotionRuns({...ready,[key]:false}),false,key);
  for(const key of ['paused','reducedMotion'])assert.equal(homeMotionRuns({...ready,[key]:true}),false,key);
  const hook=source('src/useHomeMotion.mjs');
  assert.match(hook,/IntersectionObserver/);
  assert.match(hook,/visibilitychange/);
  assert.match(hook,/prefers-reduced-motion: reduce/);
  assert.match(hook,/observer.disconnect\(\)/);
  assert.match(hook,/removeEventListener\('visibilitychange'/);
  assert.match(hook,/preference.removeEventListener\('change'/);
  assert.doesNotMatch(hook,/requestAnimationFrame|setInterval/);
});

test('home ambient has a pause control and plain creation and carousel actions',()=>{
  const creator=source('src/HomeCreator.jsx'),homepage=source('src/Homepage.jsx'),css=source('src/homepage.css');
  assert.match(creator,/aria-pressed=\{ambient.paused\}/);
  assert.match(creator,/暂停背景动效/);
  assert.match(creator,/aria-hidden="true" data-running=\{ambient.running\}/);
  assert.doesNotMatch(creator,/ArrowUpRight/);
  assert.doesNotMatch(homepage,/ChevronLeft|ChevronRight|home-feature-arrow/);
  assert.match(homepage,/上一组/);
  assert.match(homepage,/下一组/);
  assert.match(homepage,/active=\{active&&!selected\}/);
  assert.match(css,/infinite alternate/);
  assert.match(css,/data-running="true"[^\n]+animation-play-state:running/);
  assert.match(css,/pointer-events:none;contain:paint/);
  assert.match(css,/prefers-reduced-transparency:reduce/);
});

test('default homepage retains three preset creation modes',()=>{
  assert.deepEqual(HOME_MODES.map(mode=>mode.id),['generate','image-call','text-chat']);
  const app=source('src/App.jsx');
  assert.match(app,/useState\('home'\)/);
  assert.match(app,/new Set\(\['home'\]\)/);
  const registered=app.match(/const WORKSPACE_TOOL_IDS = new Set\(\[([\s\S]*?)\]\)/)[1];
  for(const feature of HOME_FEATURES)assert.ok(registered.includes('"'+feature.tool+'"'));
});

test('editorial showcase uses distinct packaged media with real aspect ratios',()=>{
  assert.ok(HOME_SHOWCASE.length>0);
  assert.equal(new Set(HOME_SHOWCASE.map(asset=>asset.id)).size,HOME_SHOWCASE.length);
  assert.equal(new Set(HOME_SHOWCASE.map(asset=>asset.mediaUrl)).size,HOME_SHOWCASE.length);
  assert.ok(HOME_SHOWCASE.some(asset=>asset.kind==='video'));
  assert.ok(HOME_SHOWCASE.some(asset=>asset.kind==='image'));
  assert.ok(HOME_SHOWCASE.some(asset=>asset.width>asset.height));
  assert.ok(HOME_SHOWCASE.some(asset=>asset.width<asset.height));
  for(const asset of [...HOME_SHOWCASE,...HOME_FEATURES]){
    assert.ok(asset.prompt.trim());
    assert.ok(asset.width>0&&asset.height>0);
    assert.ok(existsSync(new URL('../public/'+asset.mediaUrl.replace(/^\.\//,''),import.meta.url)));
    assert.ok(existsSync(new URL('../public/'+asset.previewSrc.replace(/^\.\//,''),import.meta.url)));
    if(asset.kind==='video')assert.ok(existsSync(new URL('../public/'+asset.poster.replace(/^\.\//,''),import.meta.url)));
  }
});

test('homepage is an editorial display without history queries, search or filters',()=>{
  const homepage=source('src/Homepage.jsx');
  assert.doesNotMatch(homepage,/apiRequest|fetch\(|\/api\/|HOME_TOOLS|type="search"|sourceScope|发现灵感|全部功能|工作台作品/);
  assert.match(homepage,/HOME_SHOWCASE.map/);
  assert.match(homepage,/HOME_FEATURES.map/);
  const creator=source('src/HomeCreator.jsx');
  assert.match(creator,/onPrefill\(mode,request.prompt,request.parameters\)/);
  assert.doesNotMatch(creator,/apiRequest|fetch\(|\/api\/|Agent|模型选择|生成数量|先写下你的创作想法/);
  assert.match(homepage,/scrollBy\(/);
  const css=source('src/homepage.css');
  assert.match(css,/column-count:3/);
  assert.match(css,/break-inside:avoid/);
  assert.match(css,/aspect-ratio:var\(--media-ratio/);
  assert.match(css,/overflow-x:auto/);
  assert.match(css,/prefers-reduced-motion/);
});

test('empty shortcuts navigate without overwriting a draft; explicit parameters remain transferable',()=>{
  for(const mode of HOME_MODES.map(item=>item.id))assert.equal(homeCreationRequest(mode,'  ',HOME_CREATION_DEFAULTS[mode]),null);
  assert.deepEqual(homeCreationRequest('image-call','', {aspect:'9:16',resolution:'fine'},true),{
    prompt:undefined,parameters:{aspect:'9:16',resolution:'fine'},
  });
  assert.deepEqual(homeCreationRequest('generate','  广告短片  ',{ratio:'16:9',resolution:'1080P',duration:12}),{
    prompt:'广告短片',parameters:{ratio:'16:9',resolution:'1080P',duration:12},
  });
  assert.deepEqual(homeCreationRequest('text-chat','你好',undefined),{prompt:'你好',parameters:undefined});
});

test('homepage options are shared with real workspaces and exclude unsupported inputs',()=>{
  for(const quality of IMAGE_RESOLUTION_PRESETS)for(const aspect of IMAGE_ASPECT_PRESETS.filter(item=>item.id!=='auto'))assert.match(IMAGE_SIZE_MATRIX[quality.id][aspect.id],/^\d+\*\d+$/);
  assert.equal(VIDEO_RATIO_OPTIONS.length,6);
  assert.deepEqual(VIDEO_RESOLUTION_OPTIONS.map(item=>item.id),['480P','720P','1080P']);
  assert.deepEqual(normalizeHomeParameters('generate',{ratio:'bad',resolution:'4K',duration:31,model:'bad',n:4}),HOME_CREATION_DEFAULTS.generate);
  assert.deepEqual(normalizeHomeParameters('image-call',{aspect:'2:3',resolution:'4K',n:4}),HOME_CREATION_DEFAULTS['image-call']);
  for(const file of ['ImageWorkspace','VideoGeneration']){
    const workspace=source('src/'+file+'.jsx');
    assert.match(workspace,/from '.\/home-creation.mjs'/);
    assert.match(workspace,/onApply:\(value,parameters\)/);
    assert.match(workspace,/if\(typeof value==='string'\)/);
  }
});

test('composer focus stays on the outer surface and entry motion is reduced-motion safe',()=>{
  const css=source('src/homepage.css');
  assert.match(css,/\.home-page \.home-composer textarea:focus[^\{]*\{outline:none;box-shadow:none\}/);
  assert.match(css,/\.home-composer:focus-within \{[^}]*box-shadow:/);
  assert.match(css,/\.home-create\.is-active \.home-composer \{animation:home-composer-enter/);
  assert.match(css,/prefers-reduced-motion:reduce[^\n]+animation:none!important/);
});

test('composer has a clean reading zone and perceptible edge motion',()=>{
  const css=source('src/homepage.css');
  assert.match(css,/\.home-page \.home-composer \{[^}]*background:#fdfefe/);
  assert.match(css,/\.home-composer-ambient::after/);
  for(const [name,duration] of [['a','6s'],['b','7.5s'],['c','9s']])assert.ok(css.includes('animation:home-ambient-'+name+' '+duration));
  assert.doesNotMatch(css,/#adc5de70|#c9ddd570|#e2d9cb80/);
});

test('prefill respects busy tasks and asks before replacing a draft',()=>{
  const hook=source('src/useHomePrefill.jsx');
  assert.match(hook,/if\(state.busy\)/);
  assert.match(hook,/if\(state.dirty\)setPending\(request\)/);
  assert.match(hook,/useId\(\)/);
  for(const file of ['TextWorkspace','ImageWorkspace','VideoGeneration']){
    assert.match(source('src/'+file+'.jsx'),/useHomePrefill\(/);
  }
});

test('retained hidden workspaces cannot disable homepage scrolling',()=>{
  const app=source('src/App.jsx');
  assert.match(app,/aria-hidden=\{!active\}/);
  const workspaces=[
    ['src/text-tool.css','.text-tool-layout.developer-playground'],
    ['src/asset-library.css','.asset-library-shell'],
    ['src/collection-libraries.css','.collection-library-shell'],
    ['src/digital-human.css','.dh-workspace'],
  ];
  for(const [file,workspace] of workspaces){
    const css=source(file);
    const scoped='.main-shell:has(> .workspace-route[aria-hidden="false"] '+workspace+')';
    assert.ok(css.includes(scoped+' { overflow-y: hidden; }'),file+' must lock only the visible workspace');
    assert.ok(!css.includes('.main-shell:has('+workspace+')'),file+' must not match hidden routes');
  }
});
