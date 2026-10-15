import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('remake final attempts retry only after definite refunded failure, using isolated real API', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-remake-retry-'));
  const previous = { data: process.env.YINGYAN_DATA_DIR, license: process.env.YINGYAN_REQUIRE_APP_LICENSE, password: process.env.YINGYAN_ADMIN_PASSWORD };
  process.env.YINGYAN_DATA_DIR = directory;
  process.env.YINGYAN_REQUIRE_APP_LICENSE = '0';
  process.env.YINGYAN_ADMIN_PASSWORD = 'isolated-remake-admin';
  const store = await import('../server/store.mjs');
  const app = await import('../server/app.mjs');
  const realFetch = globalThis.fetch;
  const server = http.createServer(app.handleApi);
  let creationMode = 'success';
  let queryStatus = 'FAILED';
  let upstreamCalls = 0;
  let releaseCreation = null;
  let reportCreation = null;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/video-synthesis')) {
      upstreamCalls++;
      assert.equal(options.method, 'POST');
      if (creationMode === 'rejected') return Response.json({ error: { message: 'Isolated explicit refusal' } }, { status: 502 });
      if (creationMode === 'transport') throw new Error('Isolated connection loss after submission');
      if (creationMode === 'malformed') return Response.json({ output: {} });
      if (creationMode === 'hold') {
        reportCreation?.();
        await new Promise(resolve => { releaseCreation = resolve; });
      }
      return Response.json({ request_id: crypto.randomUUID(), output: { task_id: crypto.randomUUID(), task_status: creationMode === 'failed' ? 'FAILED' : 'PENDING' } });
    }
    if (url.pathname.includes('/api/v1/tasks/')) return Response.json({ output: { task_status: queryStatus, code: 'ISOLATED_TASK_FAILURE', message: 'Isolated task result' } });
    throw new Error(`Unexpected external request forbidden: ${url.origin}${url.pathname}`);
  };
  t.after(async () => {
    releaseCreation?.();
    await new Promise(resolve => server.close(resolve));
    await app.closeApiResources();
    globalThis.fetch = realFetch;
    for (const [key, value] of [['YINGYAN_DATA_DIR', previous.data], ['YINGYAN_REQUIRE_APP_LICENSE', previous.license], ['YINGYAN_ADMIN_PASSWORD', previous.password]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  store.saveProvider({ name: 'Isolated remake provider', baseUrl: 'https://remake-retry.invalid/v1', workspaceId: 'isolated-remake', apiKey: 'isolated-placeholder' });
  store.grantCredits('admin', 2000, { description: 'Isolated fixture budget' });
  const login = async body => {
    const response = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return { origin: base, 'content-type': 'application/json', cookie: response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ') };
  };
  const admin = await login({ admin: true, password: 'isolated-remake-admin' });
  const member = await login({ password: 'jingyu123' });
  const project = (record = {}) => store.createLongVideoProject({ id: crypto.randomUUID(), ownerUserId: 'workspace-user', record: { workflowType: 'one-click-remake-turbo', source: { duration: 10 }, status: 'submitting', submissionStartedAt: new Date().toISOString(), ...record } });
  const request = async (route, { headers = member, method = 'GET', body } = {}) => {
    const response = await realFetch(base + route, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, payload: await response.json() };
  };
  const submit = (value, headers = member) => request('/api/videos/tasks', {
    method: 'POST', headers: { ...headers, 'x-remake-project-id': value.id },
    body: { mode: 'one-click-remake', model: 'wan3.0-video', region: 'cn-beijing', prompt: 'Isolated fixed scene', duration: 10, ratio: '9:16', resolution: '720P', audio: false },
  });
  const refresh = (id, headers = member) => request(`/api/video-runs/${id}/refresh`, { method: 'POST', headers });
  const balance = () => store.getCreditAccount('workspace-user').balance;
  const entries = id => store.listCreditLedger('admin', 1000).filter(entry => entry.metadata?.projectId === id);

  await t.test('502 refund enables same project retry and preserves all original ledger rows', async () => {
    const value = project();
    app.recordModelCallStart({ session: { user: store.getAppUser('admin') }, remakeProjectId: value.id }, 'model.text.generate', crypto.randomUUID(), 'test', {});
    const before = balance();
    creationMode = 'rejected';
    const rejected = await submit(value);
    assert.equal(rejected.status, 502);
    assert.equal(rejected.payload.creditRefunded, true);
    assert.equal(balance(), before);
    const failedAttempt = store.getRemakeVideoSubmission(value.id);
    assert.equal(failedAttempt.status, 'failed-refunded');
    const view = await request(`/api/long-video/projects/${value.id}`);
    assert.equal(view.payload.project.status, 'ready');
    assert.equal(view.payload.project.submissionStartedAt, null);
    assert.equal(store.getLongVideoProject(value.id, null).status, 'submitting', 'read-only projection does not rewrite saved inputs');
    creationMode = 'success';
    const retry = await submit(value, admin);
    assert.equal(retry.status, 200, JSON.stringify(retry.payload));
    assert.equal(balance(), before - 100, 'the unrefunded preparation fee is discounted once');
    const successfulReference = store.getVideoRun(retry.payload.run.id).request.billingReference;
    assert.notEqual(successfulReference, failedAttempt.billingReference);
    assert.equal(store.getRemakeVideoSubmission(value.id).status, 'submitted');
    assert.equal(entries(value.id).filter(entry => entry.entryType === 'consume').length, 3);
    const oldRefund = store.refundCreditCharge('admin', failedAttempt.billingReference);
    assert.equal(oldRefund.duplicate, true);
    assert.equal(balance(), before - 100, 'an old refund cannot refund the new attempt');
    const callCount = upstreamCalls;
    assert.equal((await submit(value)).status, 409);
    assert.equal(upstreamCalls, callCount);
  });

  await t.test('a refunded fixed-reference legacy project recovers across a fresh process', async () => {
    const value = project();
    const oldReference = `remake-video:${value.id}`;
    store.consumeCredits('workspace-user', 120, { referenceId: oldReference, metadata: { projectId: value.id, phase: 'video' } });
    store.refundCreditCharge('admin', oldReference, { metadata: { action: 'model.video.generate', providerStatus: 502, failureCode: 'UPSTREAM_PROVIDER_REJECTED' } });
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `import assert from 'node:assert/strict'; const store=await import('./server/store.mjs'); assert.equal(store.getRemakeVideoSubmission(${JSON.stringify(value.id)}).status,'failed-refunded');`], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, YINGYAN_PROVIDER_SEED: '' }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    assert.equal((await request(`/api/long-video/projects/${value.id}`)).payload.project.status, 'ready');
    const before = balance();
    const retry = await submit(value);
    assert.equal(retry.status, 200);
    assert.equal(balance(), before - 120);
    assert.equal(store.getCreditCharge('admin', oldReference).refunded, true);
  });

  await t.test('shared identities cannot submit another charged attempt while the first response is pending', async () => {
    const value = project();
    creationMode = 'hold';
    const attempted = new Promise(resolve => { reportCreation = resolve; });
    const count = upstreamCalls;
    const before = balance();
    const first = submit(value, admin);
    await attempted;
    assert.equal(store.getRemakeVideoSubmission(value.id).status, 'unknown');
    const second = await submit(value, member);
    assert.equal(second.status, 409);
    assert.equal(upstreamCalls, count + 1);
    assert.equal(balance(), before - 120);
    releaseCreation();
    assert.equal((await first).status, 200);
    releaseCreation = reportCreation = null;
    creationMode = 'success';
    assert.equal(entries(value.id).filter(entry => entry.entryType === 'consume').length, 1);
  });

  for (const mode of ['transport', 'malformed']) await t.test(`${mode} response stays unknown and cannot create another charge`, async () => {
    const value = project();
    creationMode = mode;
    const before = balance();
    const first = await submit(value);
    assert.ok(first.status >= 400);
    assert.notEqual(first.payload.creditRefunded, true);
    assert.equal(balance(), before - 120);
    assert.equal(store.getRemakeVideoSubmission(value.id).status, 'unknown');
    const count = upstreamCalls;
    creationMode = 'success';
    assert.equal((await submit(value)).status, 409);
    assert.equal(upstreamCalls, count);
    assert.equal((await request(`/api/long-video/projects/${value.id}`)).payload.project.status, 'submitting');
  });

  await t.test('confirmed failed task refund permits retry and old refreshes cannot refund the new run', async () => {
    const value = project();
    creationMode = 'success';
    const before = balance();
    const first = await submit(value);
    assert.equal(first.status, 200);
    queryStatus = 'FAILED';
    const failed = await refresh(first.payload.run.id);
    assert.equal(failed.payload.creditRefunded, true);
    assert.equal(balance(), before);
    store.updateLongVideoProject(value.id, value.ownerUserId, { ...value, videoRunId: first.payload.run.id, videoTaskId: first.payload.run.taskId, status: 'generating' });
    const projected = (await request(`/api/long-video/projects/${value.id}`)).payload.project;
    assert.equal(projected.status, 'ready');
    assert.equal(projected.videoRunId, null);
    const second = await submit(value);
    assert.equal(second.status, 200);
    assert.equal(balance(), before - 120);
    const oldRefreshes = await Promise.all([refresh(first.payload.run.id, admin), refresh(first.payload.run.id, member)]);
    assert.ok(oldRefreshes.every(value => value.payload.creditRefunded === false));
    assert.ok(oldRefreshes.every(value => value.payload.creditRefundAlreadyApplied === true));
    assert.equal(balance(), before - 120);
    assert.equal(store.getVideoRun(second.payload.run.id).taskStatus, 'PENDING');
    assert.equal(store.getRemakeVideoSubmission(value.id).runId, second.payload.run.id);
  });

  await t.test('UNKNOWN provider task remains charged and a generic refund is not proof of definite failure', async () => {
    const value = project();
    const first = await submit(value);
    queryStatus = 'UNKNOWN';
    assert.equal((await refresh(first.payload.run.id)).payload.creditRefunded, false);
    assert.equal((await submit(value)).status, 409);
    const legacy = project();
    const referenceId = `remake-video:${legacy.id}`;
    store.consumeCredits('admin', 120, { referenceId, metadata: { projectId: legacy.id, phase: 'video' } });
    store.refundCreditCharge('admin', referenceId, { reason: 'Isolated generic adjustment without provider outcome' });
    assert.equal(store.getRemakeVideoSubmission(legacy.id).status, 'unknown');
    assert.equal((await submit(legacy)).status, 409);
  });

  await t.test('immediate failed task refunds and a refunded preparation charge is never discounted again', async () => {
    const value = project();
    const baseReference = `remake-base:${value.id}`;
    store.consumeCredits('admin', 20, { referenceId: baseReference });
    store.refundCreditCharge('admin', baseReference, { metadata: { providerStatus: 502 } });
    const before = balance();
    creationMode = 'failed';
    const failed = await submit(value);
    assert.equal(failed.payload.creditRefunded, true);
    assert.equal(balance(), before);
    assert.equal(store.getCreditCharge('admin', store.getVideoRun(failed.payload.run.id).request.billingReference).amountMicros, 120000000);
    assert.equal((await request(`/api/long-video/projects/${value.id}`)).payload.project.status, 'ready');
    creationMode = 'success';
    assert.equal((await submit(value)).status, 200);
    assert.equal(balance(), before - 120);
  });
});
