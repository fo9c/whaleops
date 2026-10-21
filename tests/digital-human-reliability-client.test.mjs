import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  createRecordSaveQueue,
  RecordSaveError,
  digitalHumanVideoPatch,
  hasUnresolvedVideo,
} from '../src/digital-human-persistence.mjs';

// These tests use only pure client state helpers and controlled promises:
// no business server, database, network, model generation or billing.
function deferred() {
  let resolve, reject;
  const promise = new Promise((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('failed save retains the exact generated result and retry only saves that snapshot', async () => {
  const result = { id: 'generated-rules', status: 'rules-review', rules: { purpose: '已生成的完整解析结果' }, analysisConversationId: 'existing-analysis' };
  const cause = new Error('simulated storage unavailable');
  const calls = [], states = [], saved = [];
  let fail = true;
  const queue = createRecordSaveQueue({
    save: async record => { calls.push(record); if (fail) throw cause; return { ...record, persisted: true }; },
    onState: (id, state) => states.push({ id, ...state }),
    onSaved: record => saved.push(record),
  });
  await queue.enqueue(result);
  assert.equal(queue.state(result.id), 'error');
  assert.equal(states.at(-1).snapshot, result, 'the generated content remains available for retry');
  assert.equal(saved.length, 0, 'failed persistence is not presented as saved');
  await assert.rejects(queue.flush(result.id), error => error instanceof RecordSaveError && error.cause === cause);
  fail = false;
  await queue.retry(result.id);
  assert.equal(calls.length, 2);
  assert.equal(calls[1], result, 'retry does not rebuild or replace generated content');
  assert.equal(saved[0].analysisConversationId, 'existing-analysis');
  assert.equal(queue.state(result.id), 'saved');
  await queue.retry(result.id);
  assert.equal(calls.length, 2, 'retrying an already saved result performs no extra request');
});

test('old save success cannot overwrite a newer pending revision', async () => {
  const first = deferred(), second = deferred();
  const saved = [], states = [], calls = [];
  const queue = createRecordSaveQueue({
    save: record => { calls.push(record); return record.version === 1 ? first.promise : second.promise; },
    onSaved: record => saved.push(record),
    onState: (id, value) => states.push(value),
  });
  queue.enqueue({ id: 'rules', version: 1 });
  await nextTurn();
  queue.enqueue({ id: 'rules', version: 2 });
  assert.equal(calls.length, 1, 'saves for one record are serialized');
  first.resolve({ id: 'rules', version: 1, response: 'late old response' });
  await nextTurn();
  assert.equal(calls.length, 2);
  assert.equal(saved.length, 0);
  assert.equal(queue.state('rules'), 'saving');
  second.resolve({ id: 'rules', version: 2 });
  await queue.flush('rules');
  assert.deepEqual(saved, [{ id: 'rules', version: 2 }]);
  assert.equal(states.filter(value => value.status === 'saved').length, 1);
});

test('old save failure does not mark the newer revision failed or prevent its save', async () => {
  const first = deferred();
  const states = [];
  const queue = createRecordSaveQueue({
    save: record => record.version === 1 ? first.promise : Promise.resolve(record),
    onState: (id, value) => states.push(value),
  });
  queue.enqueue({ id: 'rules', version: 1 });
  await nextTurn();
  queue.enqueue({ id: 'rules', version: 2 });
  first.reject(new Error('late old failure'));
  await queue.flush('rules');
  assert.equal(queue.state('rules'), 'saved');
  assert.equal(states.some(value => value.status === 'error'), false);
});

test('flush waits for new revisions enqueued while an earlier save is in flight', async () => {
  const first = deferred(), second = deferred();
  const queue = createRecordSaveQueue({ save: record => record.version === 1 ? first.promise : second.promise });
  queue.enqueue({ id: 'rules', version: 1 });
  await nextTurn();
  let flushed = false;
  const waiting = queue.flush('rules').then(() => { flushed = true; });
  queue.enqueue({ id: 'rules', version: 2 });
  first.resolve({ id: 'rules', version: 1 });
  await nextTurn();
  assert.equal(flushed, false, 'next paid stage must wait until the latest save finishes');
  second.resolve({ id: 'rules', version: 2 });
  await waiting;
  assert.equal(flushed, true);
});

test('removing a record invalidates its late save and skips queued snapshots', async () => {
  const pending = deferred();
  const calls = [], saved = [], states = [];
  const queue = createRecordSaveQueue({
    save: record => { calls.push(record); return pending.promise; },
    onSaved: record => saved.push(record),
    onState: (id, value) => states.push(value),
  });
  queue.enqueue({ id: 'deleted', version: 1 });
  await nextTurn();
  queue.enqueue({ id: 'deleted', version: 2 });
  const countBeforeRemove = states.length;
  queue.remove('deleted');
  pending.resolve({ id: 'deleted', version: 1 });
  await nextTurn();
  await queue.flush('deleted');
  assert.equal(queue.state('deleted'), undefined);
  assert.equal(calls.length, 1, 'deleted queued work never sends another persistence request');
  assert.equal(saved.length, 0, 'late response cannot restore a deleted UI record');
  assert.equal(states.length, countBeforeRemove);
});

test('reusing an id after removal does not accept the original record late response', async () => {
  const pending = deferred();
  const saved = [];
  const queue = createRecordSaveQueue({
    save: record => record.version === 1 ? pending.promise : Promise.resolve(record),
    onSaved: record => saved.push(record),
  });
  queue.enqueue({ id: 'same-id', version: 1 });
  await nextTurn();
  queue.remove('same-id');
  await queue.enqueue({ id: 'same-id', version: 2 });
  pending.resolve({ id: 'same-id', version: 1 });
  await nextTurn();
  assert.deepEqual(saved, [{ id: 'same-id', version: 2 }]);
});

test('different records save independently and retry failures remain explicitly unsaved', async () => {
  const pending = deferred();
  const queue = createRecordSaveQueue({
    save: record => {
      if (record.id === 'slow') return pending.promise;
      if (record.id === 'failed') return Promise.reject(new Error('still unavailable'));
      return Promise.resolve(record);
    },
  });
  queue.enqueue({ id: 'slow' });
  await queue.enqueue({ id: 'ready' });
  assert.equal(queue.state('ready'), 'saved');
  assert.equal(queue.state('slow'), 'saving');
  await queue.enqueue({ id: 'failed' });
  await assert.rejects(queue.retry('failed'), RecordSaveError);
  assert.equal(queue.state('failed'), 'error');
  pending.resolve({ id: 'slow' });
  await queue.flush('slow');
});

test('completed playback chooses local archive and also accepts a local-only result', () => {
  const patch = digitalHumanVideoPatch({
    id: 'completed', taskId: 'provider', taskStatus: 'SUCCEEDED',
    videoUrl: 'https://expired.invalid/old.mp4', archivedVideoUrl: '/api/assets/local/media',
  });
  assert.equal(patch.status, 'completed');
  assert.equal(patch.videoUrl, '/api/assets/local/media');
  assert.equal(patch.videoMediaMissing, false);
  const localOnly = digitalHumanVideoPatch({ id: 'local-only', taskStatus: 'SUCCEEDED', archivedVideoUrl: '/api/assets/local/media' });
  assert.equal(localOnly.status, 'completed');
  assert.equal(localOnly.videoUrl, '/api/assets/local/media');
  assert.equal(localOnly.videoMediaMissing, false);
});

test('unknown and in-flight tasks remain unresolved without allowing a new paid task', () => {
  for (const taskStatus of ['UNKNOWN', 'RUNNING', 'PENDING', 'NEW_PROVIDER_STATE', undefined]) {
    const patch = digitalHumanVideoPatch({ id: 'existing-run', taskId: 'existing-provider-task', taskStatus });
    assert.equal(patch.status, 'video-generating');
    assert.equal(patch.errorStage, '');
    assert.equal(hasUnresolvedVideo(patch), true);
  }
  for (const videoSubmissionState of ['submitting', 'submitted', 'uncertain']) {
    assert.equal(hasUnresolvedVideo({ videoSubmissionState }), true, `${videoSubmissionState} blocks resubmission even before the response supplies a task id`);
  }
  assert.equal(hasUnresolvedVideo({ status: 'storyboard-review' }), false);
  assert.equal(hasUnresolvedVideo({ videoSubmissionState: 'rejected', videoTaskStatus: 'SUBMIT_FAILED' }), false);
});

test('successful missing media and explicit provider failures are distinct states', () => {
  const missing = digitalHumanVideoPatch({ id: 'done-no-file', taskStatus: 'SUCCEEDED' });
  assert.equal(missing.status, 'completed');
  assert.equal(missing.videoMediaMissing, true);
  assert.equal(hasUnresolvedVideo(missing), true, 'successful generation without a file cannot silently submit again');
  for (const taskStatus of ['FAILED', 'SUBMIT_FAILED', 'CANCELED', 'CANCELLED']) {
    const failure = digitalHumanVideoPatch({ id: 'failed-run', taskStatus, errorMessage: 'real provider failure', errorCode: 'real-code' });
    assert.equal(failure.status, 'failed');
    assert.equal(failure.errorStage, 'video');
    assert.equal(failure.error, 'real provider failure');
    assert.equal(failure.videoErrorCode, 'real-code');
    assert.equal(hasUnresolvedVideo(failure), false);
  }
});

// Execute the component's two dependency-injected, pure helpers without
// importing React, the API client, or any browser/network implementation.
const mediaSource = readFileSync(new URL('../src/DigitalHumanMedia.jsx', import.meta.url), 'utf8');
const loaderSource = mediaSource.slice(mediaSource.indexOf('export function createDigitalHumanMediaLoader('), mediaSource.indexOf('function useDigitalHumanMedia(')).replaceAll('export function', 'function');
const { createDigitalHumanMediaLoader, isDigitalHumanProtectedMedia } = runInNewContext(
  `${loaderSource}; ({ createDigitalHumanMediaLoader, isDigitalHumanProtectedMedia });`,
  { URL },
  { timeout: 100 },
);

test('desktop media requests only trust the current local API origin', () => {
  const api = 'http://127.0.0.1:49001/api/', origin = 'file:///Applications/whaleops.app/app/index.html';
  assert.equal(isDigitalHumanProtectedMedia('/api/assets/current/media', api, origin), true);
  assert.equal(isDigitalHumanProtectedMedia('http://127.0.0.1:49001/api/assets/current/media', api, origin), true);
  assert.equal(isDigitalHumanProtectedMedia('http://127.0.0.1:49002/api/assets/old/media', api, origin), false);
  assert.equal(isDigitalHumanProtectedMedia('https://expired.invalid/api/assets/remote/media', api, origin), false);
  assert.equal(isDigitalHumanProtectedMedia('data:image/png;base64,AAA', api, origin), false);
  assert.equal(isDigitalHumanProtectedMedia('blob:http://127.0.0.1:49001/example', api, origin), false);
  assert.equal(isDigitalHumanProtectedMedia('http://127.0.0.1:5193/api/qa/avatar.png', '/api/', 'http://127.0.0.1:5193/'), true);
});

test('switching archived media ignores an older response and releases prior Blob URLs', async () => {
  const a = deferred(), b = deferred();
  const changes = [], created = [], revoked = [];
  const loader = createDigitalHumanMediaLoader({
    fetchMedia: source => source === '/api/a' ? a.promise : b.promise,
    createObjectUrl: blob => { const url = `blob:${blob}`; created.push(url); return url; },
    revokeObjectUrl: url => revoked.push(url),
    onChange: value => changes.push(value),
  });
  const loadingA = loader.load('/api/a');
  const loadingB = loader.load('/api/b');
  assert.equal(changes.at(-1).source, '/api/b');
  assert.equal(changes.at(-1).url, '', 'the old media is cleared before the next source resolves');
  a.resolve('A');
  await loadingA;
  assert.equal(created.length, 0, 'late source A never creates a Blob URL or overwrites B');
  b.resolve('B');
  await loadingB;
  assert.equal(changes.at(-1).url, 'blob:B');
  loader.dispose();
  assert.deepEqual(revoked, ['blob:B']);
  assert.equal(changes.at(-1).source, '/api/b');
});

test('media failures show a recoverable state and retry the same local source only', async () => {
  const calls = [], changes = [], revoked = [];
  let failed = true;
  const loader = createDigitalHumanMediaLoader({
    fetchMedia: async source => { calls.push(source); if (failed) throw new Error('local media temporarily unavailable'); return 'LOCAL'; },
    createObjectUrl: blob => `blob:${blob}`,
    revokeObjectUrl: url => revoked.push(url),
    onChange: value => changes.push(value),
  });
  await loader.load('/api/local');
  assert.equal(changes.at(-1).status, 'error');
  assert.equal(changes.at(-1).url, '');
  failed = false;
  await loader.load('/api/local');
  assert.equal(changes.at(-1).status, 'ready');
  assert.deepEqual(calls, ['/api/local', '/api/local']);
  await loader.load('/api/local');
  assert.deepEqual(revoked, ['blob:LOCAL'], 'retry releases the prior Blob before creating a fresh one');
  loader.dispose();
  assert.equal(revoked.length, 2);
});

test('unmounted media cancels late publication and does not create unused Blob URLs', async () => {
  const pending = deferred();
  const changes = [], created = [];
  const loader = createDigitalHumanMediaLoader({
    fetchMedia: () => pending.promise,
    createObjectUrl: blob => { created.push(blob); return 'blob:late'; },
    revokeObjectUrl: () => {},
    onChange: value => changes.push(value),
  });
  const waiting = loader.load('/api/local');
  loader.dispose();
  pending.resolve('late');
  await waiting;
  assert.equal(changes.length, 1, 'cleanup suppresses ready/error callbacks');
  assert.equal(created.length, 0);
  await loader.load('/api/another');
  assert.equal(changes.length, 1, 'disposed loader cannot start new requests');
});
