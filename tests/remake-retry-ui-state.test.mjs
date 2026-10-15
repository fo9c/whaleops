import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { remakePrice } from '../server/remake-pricing.mjs';
import { hasSubmittedRemake } from '../src/remake-saved-process.js';

const source = fs.readFileSync(new URL('../src/OneClickRemakeWorkspace.jsx', import.meta.url), 'utf8');
const taskHandler = source.slice(source.indexOf('  async function withTask('), source.indexOf('  useEffect(() => {\n    alive.current = true;', source.indexOf('  async function withTask(')));
const generateHandler = source.slice(source.indexOf('  async function generate() {'), source.indexOf('  useEffect(() => {\n    if (!project?.videoRunId)', source.indexOf('  async function generate() {')));
assert.ok(taskHandler.startsWith('  async function withTask('));
assert.ok(generateHandler.startsWith('  async function generate() {'));

function fixture() {
  const current = { current: { id: 'isolated-remake', status: 'ready', analysis: {}, finalPrompt: 'reviewed prompt', revisionSignature: 'fixed-signature', materials: [{ id: 'target-frame', name: 'target.png' }], turbo: { frames: [{ mediaId: 'target-frame' }] }, settings: { model: 'wan3.0-video', quality: '720P', duration: 10, audio: false } } };
  let response = { run: { id: 'isolated-video-run', taskId: 'isolated-task', taskStatus: 'PENDING' }, creditRefunded: false };
  let error = null;
  const calls = [];
  const writes = [];
  const notices = [];
  const alive = { current: true };
  const taskLock = { current: false };
  const names = ['current', 'taskLock', 'alive', 'persist', 'notify', 'setBusy', 'setRun', 'setResultView', 'setHistoryOpen', 'apiRequest', 'turboReady', 'replacementSignature', 'mediaBlob', 'imageData', 'turboVideoPrompt', 'outputRatio', 'remakePrice'];
  const values = [current, taskLock, alive, async next => { current.current = next; writes.push(structuredClone(next)); return next; }, message => notices.push(message), () => {}, () => {}, () => {}, () => {}, async (path, options) => { calls.push({ path, body: JSON.parse(options.body) }); if (error) throw error; return response; }, () => true, () => 'fixed-signature', async () => new Blob(['isolated']), async () => 'data:image/png;base64,aXNvbGF0ZWQ=', () => 'fixed reviewed prompt', () => '9:16', remakePrice];
  const generate = new Function(...names, `${taskHandler}\n${generateHandler}\nreturn generate;`)(...values);
  return { current, calls, writes, notices, generate, setError: value => { error = value; }, setResponse: value => { response = value; } };
}

test('actual remake handlers return to editable ready state after a 502 refund and allow an explicit button retry', async () => {
  const value = fixture();
  value.setError(Object.assign(new Error('Provider rejected and refunded'), { status: 502, creditRefunded: true }));
  await value.generate();
  assert.equal(value.calls.length, 1);
  assert.equal(value.current.current.status, 'ready');
  assert.equal(value.current.current.submissionStartedAt, null);
  assert.equal(hasSubmittedRemake(value.current.current), false);
  value.setError(null);
  await value.generate();
  assert.equal(value.calls.length, 2);
  assert.equal(value.current.current.status, 'generating');
  assert.equal(value.current.current.videoRunId, 'isolated-video-run');
});

test('actual remake handlers preserve submitting on unknown transport outcome and block another button attempt', async () => {
  const value = fixture();
  value.setError(new Error('Unknown response lost'));
  await value.generate();
  assert.equal(value.current.current.status, 'submitting');
  assert.ok(value.current.current.submissionStartedAt);
  assert.equal(hasSubmittedRemake(value.current.current), true);
  value.setError(null);
  await value.generate();
  assert.equal(value.calls.length, 1);
});

for (const refundFlag of ['creditRefunded', 'creditRefundAlreadyApplied']) test(`an immediately FAILED response with ${refundFlag} restores ready without a read-only submitted project`, async () => {
  const value = fixture();
  value.setResponse({ run: { id: 'failed-run', taskId: 'failed-task', taskStatus: 'FAILED' }, [refundFlag]: true });
  await value.generate();
  assert.equal(value.current.current.status, 'ready');
  assert.equal(value.current.current.videoRunId, null);
  assert.equal(value.current.current.submissionStartedAt, null);
  assert.equal(hasSubmittedRemake(value.current.current), false);
});
