import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeleteRemake, hasSubmittedRemake, isLegacyRemake, remakeCompletedSteps, remakeHistory, remakeResultSource, REMAKE_WORKFLOW_TYPE, savedTurboFrames } from '../src/remake-saved-process.js';

test('completed checkmarks are independent of the viewed step and do not mutate saved work', () => {
  for (const stage of [1, 2, 3]) {
    const record = Object.freeze({stage, status:'completed'});
    assert.deepEqual(remakeCompletedSteps(record), [true, true, true]);
    assert.deepEqual(remakeCompletedSteps({stage, status:'generating'}), [true, true, false]);
    assert.deepEqual(remakeCompletedSteps({stage, status:'failed', videoRunId:'run'}), [true, true, false]);
    assert.deepEqual(remakeCompletedSteps({stage, analysis:{}, finalPrompt:'saved prompt'}), [true, true, false]);
    assert.deepEqual(remakeCompletedSteps({stage, analysis:{}}), [true, false, false]);
  }
  assert.deepEqual(remakeCompletedSteps(null), [false, false, false]);
  assert.deepEqual(remakeCompletedSteps({status:'failed'}), [false, false, false]);
  assert.deepEqual(remakeCompletedSteps({legacyAnalysis:{}}), [true, false, false]);
});

test('shared saved records remain deletable despite legacy owner capability flags', () => {
  assert.equal(canDeleteRemake(null), false);
  assert.equal(canDeleteRemake({ localDraft: true }), false);
  assert.equal(canDeleteRemake({ viewerReadOnly: true }), true);
  assert.equal(canDeleteRemake({ viewerReadOnly: true, viewerCanDelete: true }), true);
  assert.equal(canDeleteRemake({ viewerReadOnly: false, viewerCanDelete: false }), true);
  assert.equal(canDeleteRemake({ viewerReadOnly: false }), true);
  for (const status of ['review', 'ready', 'generating', 'completed']) {
    assert.equal(canDeleteRemake({ viewerReadOnly: true, viewerCanDelete: true, status }), true);
  }
});

test('historical playback prefers archived video without rewriting original URLs', () => {
  const project = {videoUrl:'/api/saved-output'};
  const run = {videoUrl:'https://expired.example/video',archivedVideoUrl:'/api/assets/local/media'};
  assert.equal(remakeResultSource(project,run),run.archivedVideoUrl);
  assert.equal(remakeResultSource(project,{...run,archivedVideoUrl:null}),project.videoUrl);
  assert.equal(remakeResultSource({},run),run.archivedVideoUrl);
  assert.equal(remakeResultSource(null,{videoUrl:run.videoUrl}),run.videoUrl);
  assert.equal(remakeResultSource(null,null),'');
  assert.equal(remakeResultSource({videoRunId:'saved',videoUrl:run.videoUrl},null),'','wait for task archive lookup before using an expiring URL');
  assert.equal(remakeResultSource({videoRunId:'saved',videoUrl:run.videoUrl},{id:'previous',...run}),'','do not play another history record while switching');
  assert.equal(remakeResultSource({videoRunId:'saved',videoUrl:run.videoUrl},{id:'saved',...run}),run.archivedVideoUrl);
});

test('unified history includes both workflows without migrating, duplicating or changing ownership', () => {
  const old = {id:'old', workflowType:'one-click-remake', ownerUserId:'member', updatedAt:'2026-09-15', videoRunId:'old-run', submittedPrompt:'original prompt'};
  const edited = {id:'edited', workflowType:REMAKE_WORKFLOW_TYPE, ownerUserId:'admin', createdAt:'2026-09-16', turbo:{frames:[{id:'frame'}]}};
  const rows = [old, null, {id:'other',workflowType:'long-video'}, edited, {id:'untyped'}];
  const before = structuredClone(rows);
  assert.deepEqual(remakeHistory(rows).map(p=>p.id),['edited','old']);
  assert.deepEqual(rows,before,'records and source order are not mutated');
  assert.equal(remakeHistory(rows)[1],old,'same original record, no copy or new ID');
  assert.equal(isLegacyRemake(old),true);
  assert.equal(isLegacyRemake(edited),false);
  assert.deepEqual(remakeHistory(null),[]);
});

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
