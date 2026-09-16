import test from 'node:test';
import assert from 'node:assert/strict';
import { TURBO_IMAGE_NEGATIVE_PROMPT, turboImagePrompt, turboSize, turboShots, turboReady, turboSignature, turboVideoPrompt } from '../src/remake-turbo.js';
import { replacementSignature, outputRatio } from '../src/one-click-remake.js';

test('Turbo selects semantic representatives across the whole timeline and invalidates approval on changes', () => {
  const sections = Array.from({length:8}, (_, i) => ({id:`s${i}`,start:i*3,end:(i+1)*3,shotIds:[`f${i}`],visual:`镜头${i}`}));
  const p = {source:{duration:24,width:1920,height:1080},analysis:{sections},materials:sections.map((s,i)=>({id:`f${i}`,time:s.start+1,mediaPath:`/original/${i}`})),keyframeIds:sections.map((_,i)=>`f${i}`),changes:{product:{enabled:false},copy:{enabled:false}},settings:{ratio:'16:9',duration:24,audio:true},transcript:'你好',finalPrompt:'内容'};
  const shots = turboShots(p);
  assert.equal(shots.length,5);
  assert.equal(shots[0].id,'f0');
  assert.equal(shots.at(-1).id,'f7');
  p.turbo = {signature:turboSignature(p),approved:true,frames:shots.map(s=>({id:s.id,status:'completed',mediaId:`e${s.id}`}))};
  p.materials.push(...shots.map(s=>({id:`e${s.id}`,mediaPath:`/edited/${s.id}`})));
  assert.equal(turboReady(p),true);
  assert.match(turboVideoPrompt(p),/你好/);
  const signature = p.turbo.signature;
  p.turbo.signature = JSON.stringify([replacementSignature(p), p.finalPrompt, p.promptOverride, outputRatio(p), turboShots(p), 'turbo-v1']);
  assert.equal(turboReady(p),false, 'legacy collage-prone prompts cannot retain approval after policy/size upgrade');
  p.turbo.signature = signature;
  p.settings.ratio='9:16';
  assert.equal(turboReady(p),false);
});

test('image editing is a single frozen frame; sequence descriptions and spoken copy never enter its prompt', () => {
  const sequence = '第一人称近景调整香薰；随后把瓶子放入杯架；最后从后排拍摄广角全景。';
  const p = { changes: {product: {enabled: true, materialId: 'product', description: '车载香薰，内部为固体'}, copy: {enabled: true, text: '这是口播原文'}}, revision: {sections: [{visual: sequence}]}, finalPrompt: sequence };
  const prompt = turboImagePrompt(p, {section: {visual: sequence, prompt: '然后展示另一张照片'}, frame: {time: 3.6}});
  assert.doesNotMatch(prompt, /第一人称近景调整|后排拍摄|然后展示|口播原文|目标画面：/);
  assert.match(prompt, /同一时刻、同一机位/);
  assert.match(prompt, /车载香薰，内部为固体/);
  assert.match(prompt, /图2只提供目标产品/);
  assert.match(prompt, /图1中没有原产品时不新增产品/);
  assert.match(prompt, /禁止拼图、分屏/);
  assert.match(TURBO_IMAGE_NEGATIVE_PROMPT, /上下分栏/);
  p.changes.product.enabled = false;
  const preserved = turboImagePrompt(p);
  assert.doesNotMatch(preserved, /图2|车载香薰/);
  assert.match(preserved, /保持图1中的人物、产品和其他物体不变/);
});

test('low-resolution requests reduce pixels without switching model or mixing in video quality', () => {
  for (const [ratio, expected] of Object.entries({'9:16':'512*896','16:9':'896*512','1:1':'512*512','4:3':'688*512','3:4':'512*688','21:9':'1200*512'})) {
    const size = turboSize({settings:{ratio,quality:'1080P'}});
    assert.equal(size, expected);
    const dimensions = size.split('*').map(Number);
    assert.ok(dimensions.every(v => v >= 512 && v % 16 === 0));
    assert.ok(dimensions[0] * dimensions[1] < 768 * 1344);
  }
  assert.equal(turboSize({settings:{ratio:'adaptive'},source:{width:1080,height:1920}}),'512*896');
});
