import test from 'node:test';
import assert from 'node:assert/strict';
import { hasSubmittedRemake, savedTurboFrames } from '../src/remake-saved-process.js';

test('history uses archived frame associations and their order instead of rerunning current frame selection', () => {
  const record = { materials:[{id:'shot-b',time:7,mediaPath:'/original-b'}, {id:'shot-a',time:2}, {id:'edited-b',mediaPath:'/edited-b'}, {id:'unrelated-edit',mediaPath:'/older-attempt'}],
    analysis:{sections:[{title:'原始片段',start:0,end:10,shotIds:['shot-a','shot-b']}]},
    revision:{sections:[{title:'已修改片段',start:0,end:10,shotIds:['shot-a','shot-b']}]},
    turbo:{signature:'old-policy',frames:[{id:'shot-b',mediaId:'edited-b',status:'completed'}, {id:'shot-a',mediaId:'missing',status:'completed'}]} };
  const before = structuredClone(record);
  const frames = savedTurboFrames(record);
  assert.deepEqual(frames.map(f=>f.source.id),['shot-b','shot-a']);
  assert.equal(frames[0].target.mediaPath,'/edited-b');
  assert.equal(frames[0].title,'已修改片段');
  assert.equal(frames[1].target,undefined,'missing history is not replaced by another archived image');
  assert.deepEqual(record,before);
});

test('incomplete and legacy histories remain readable without fabricated frames', () => {
  assert.deepEqual(savedTurboFrames({}),[]);
  assert.deepEqual(savedTurboFrames({turbo:{frames:'legacy'}}),[]);
  const [frame] = savedTurboFrames({materials:[null],revision:{sections:{}},turbo:{frames:[null,{id:'gone',status:'failed'}]}});
  assert.equal(frame.source,undefined);
  assert.equal(frame.target,undefined);
  assert.equal(frame.time,undefined);
});

test('submitted, uncertain and failed video records are read-only; creation drafts stay editable', () => {
  for (const record of [{status:'completed'}, {status:'generating'}, {status:'submitting'}, {status:'failed',videoRunId:'run'}, {status:'review',submissionStartedAt:'2026-09-16'}]) assert.equal(hasSubmittedRemake(record),true);
  for (const record of [null,{}, {status:'ready'}, {status:'failed',turbo:{frames:[{status:'failed'}]}}]) assert.equal(hasSubmittedRemake(record),false);
});
