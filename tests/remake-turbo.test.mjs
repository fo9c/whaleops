import test from 'node:test';
import assert from 'node:assert/strict';
import { turboShots, turboReady, turboSignature, turboVideoPrompt } from '../src/remake-turbo.js';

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
  p.settings.ratio='9:16';
  assert.equal(turboReady(p),false);
});
