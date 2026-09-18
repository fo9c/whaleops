import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canDeleteRemake } from '../src/remake-saved-process.js';

const source = fs.readFileSync(new URL('../src/OneClickRemakeWorkspace.jsx', import.meta.url), 'utf8');
test('selecting source video stays local and does not create or archive history', () => {
  const upload = source.slice(source.indexOf('async function uploadSource('), source.indexOf('async function recognize('));
  assert.match(upload, /setCurrent\(\{ \.\.\.next, localDraft: true \}\)/);
  assert.doesNotMatch(upload, /await persist\(|uploadLongVideoProjectMedia\(/);
  assert.equal(canDeleteRemake({ localDraft: true, viewerCanDelete: true }), false);
});
test('explicit recognition creates draft before media archival and model calls', () => {
  const recognize = source.slice(source.indexOf('async function recognize('), source.indexOf('async function uploadProduct('));
  const create = recognize.indexOf('if (value.localDraft) value = await persist(value, true)');
  assert.ok(create > recognize.indexOf('if (!providerValue.hasApiKey)'));
  assert.ok(create < recognize.indexOf('await uploadLongVideoProjectMedia'));
  assert.ok(create < recognize.indexOf('await recognizeSourceVideo'));
  const persist = source.slice(source.indexOf('async function persist('), source.indexOf('function edit('));
  assert.match(persist, /next.localDraft && !create/);
  assert.ok(persist.indexOf('const response = await request') < persist.indexOf('remember(saved)'));
});
