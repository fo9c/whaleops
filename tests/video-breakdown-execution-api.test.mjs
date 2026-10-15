import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const TOKEN = 'isolated-breakdown-execution-capability-one';
const OTHER_TOKEN = 'isolated-breakdown-execution-capability-two';
const INTERRUPTED = 'BREAKDOWN_ANALYSIS_INTERRUPTED';
const oldTime = '2000-01-01T00:00:00.000Z';
const plainRows = rows => rows.map(row => ({ ...row }));

test('breakdown HTTP lifecycle reconciles abandoned workers and protects live executions without model calls', { timeout: 30_000 }, async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-breakdown-execution-api-'));
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const previousLicenseRequirement = process.env.YINGYAN_REQUIRE_APP_LICENSE;
  process.env.YINGYAN_DATA_DIR = directory;
  process.env.YINGYAN_REQUIRE_APP_LICENSE = '0';
  const store = await import('../server/store.mjs');
  const { handleApi, closeApiResources } = await import('../server/app.mjs');
  const database = new DatabaseSync(store.storageInfo.databasePath);
  const server = http.createServer(handleApi);
  let listening = false;
  const originalFetch = globalThis.fetch;
  const upstreamAttempts = [];
  context.after(async () => {
    globalThis.fetch = originalFetch;
    if (listening) await new Promise(resolve => server.close(resolve));
    await closeApiResources();
    database.close();
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDirectory;
    if (previousLicenseRequirement === undefined) delete process.env.YINGYAN_REQUIRE_APP_LICENSE;
    else process.env.YINGYAN_REQUIRE_APP_LICENSE = previousLicenseRequirement;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { listening = true; resolve(); });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    if (url.origin !== baseUrl) {
      upstreamAttempts.push(url.origin);
      throw new Error('This isolated test forbids all upstream requests');
    }
    return originalFetch(input, options);
  };

  const login = async admin => {
    const headers = { origin: baseUrl, 'content-type': 'application/json' };
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers,
      body: JSON.stringify({ ...(admin && { admin: true }), password: 'jingyu123' }) });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    return { ...headers, cookie: response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ') };
  };
  const userHeaders = await login(false);
  const adminHeaders = await login(true);
  const request = async (route, { method = 'GET', body, admin = false, token } = {}) => {
    const headers = { ...(admin ? adminHeaders : userHeaders), ...(token && { 'x-breakdown-execution-token': token }) };
    const response = await fetch(`${baseUrl}${route}`, { method, headers,
      ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, payload: await response.json() };
  };
  const preview = (id, options) => request(`/api/record-deletion-preview?type=video_breakdown_record&id=${encodeURIComponent(id)}`, options);
  const details = (id, options) => request(`/api/video-breakdown/records/${encodeURIComponent(id)}`, options);
  const payloadFor = (id, { runId = `${id}-analysis-one`, stage = 'queued', stableKey = `${id}-source`, startedAt = new Date(Date.now() - 10_000).toISOString() } = {}) => ({
    id, stableKey, sourceName: `${id}.mp4`, sourceMimeType: 'video/mp4', sourceByteSize: 23,
    facts: { duration: 12, width: 160, height: 120, analysisRunId: runId, analysisStartedAt: startedAt },
    transcript: '', transcriptSegments: [], segments: [], analysisStatus: 'draft', analysisStage: stage,
    analysisErrorCode: null, analysisErrorMessage: null, asrRunId: null,
  });
  const readyPayloadFor = body => {
    const section = { id: 'section-one', title: '完整说明', start: 0, end: 12, sentenceIds: [], shotIds: [],
      boundarySource: 'semantic-model', startBoundaryId: 'video:start', endBoundaryId: 'video:end',
      evidenceUnavailableReason: '当前隔离样本没有口播或可归档画面证据。' };
    const report = {
      schemaVersion: 2, reportStatus: 'complete', analysisRunId: body.facts.analysisRunId,
      overview: {
        coreKernel: '以完整说明呈现当前样本。', hook: '开场直接说明主题。', hookEvidence: [],
        hookEvidenceAbsenceReason: '当前隔离样本没有可转写的人声。', emotionStages: [],
        emotionAbsenceReason: '当前隔离样本没有可核验的情绪递进。', conversionStages: [],
        conversionAbsenceReason: '当前隔离样本没有可核验的转化引导。',
      },
      narrativeStages: [{ label: '完整说明', description: '从开头到结尾完成同一主题说明。', sectionIds: [section.id] }],
      replication: { mustKeep: ['保留完整主题说明。'], replaceable: [], bonus: [], avoid: [] },
      sectionAnalyses: [{ sectionId: section.id, summary: '当前样本完成主题说明。', purpose: '覆盖完整视频并明确其结构作用。',
        evidence: { sentenceIds: [], shotIds: [] }, transition: { fromPrevious: '视频开场。', whyNow: '直接进入主题。', pacing: '保持连续说明。', toNext: '视频结束。' } }],
      coverage: { duration: 12, sectionIds: [section.id], sentenceIds: [], shotIds: [] },
    };
    assert.equal(Object.hasOwn(report.overview, 'contentMechanism'), false);
    return { ...body, facts: { ...body.facts, breakdownInsights: report }, segments: [section], transcript: '', transcriptSegments: [],
      analysisStatus: 'ready', analysisStage: 'ready', analysisErrorCode: null, analysisErrorMessage: null };
  };
  const expired = id => database.prepare('UPDATE video_breakdown_records SET updated_at=? WHERE id=?').run(oldTime, id);
  // A persisted accounting fixture is not a provider call. Verify neither
  // reconciliation nor deletion changes even a pre-existing charge.
  store.grantCredits('admin', 10, { referenceId: 'isolated-breakdown-existing-credit' });
  store.consumeCredits('workspace-user', 3, { referenceId: 'isolated-breakdown-existing-charge' });
  const ledgerBefore = plainRows(database.prepare('SELECT * FROM credit_ledger ORDER BY id').all());
  const balanceBefore = store.getCreditAccount('workspace-user').balance;
  const modelsBefore = database.prepare('SELECT COUNT(*) AS count FROM model_runs').get().count;

  await context.test('legacy missing, queued and completed ASR parents become interrupted and deletable while preserving archives', async () => {
    for (const asrState of ['missing', 'queued', 'completed']) {
      const id = `legacy-${asrState}`;
      const asrId = `asr-${id}`;
      const fileName = `${id}-source.mp4`;
      const filePath = path.join(store.storageInfo.audioInputsDirectory, fileName);
      const fixtureBytes = Buffer.from(`isolated media fixture ${asrState}`);
      fs.writeFileSync(filePath, fixtureBytes);
      if (asrState !== 'missing') store.saveAudioTranscriptionRun({
        id: asrId, ownerUserId: 'admin', providerKey: 'fixture', model: 'fixture', mode: 'media', taskStatus: asrState,
        sourceName: `${id}.mp4`, sourceMimeType: 'video/mp4', sourceByteSize: fixtureBytes.length,
        sourceLocalFile: fileName, transcriptText: '已归档语音结果',
      });
      const record = store.saveVideoBreakdownRecord({
        id, ownerUserId: 'admin', stableKey: `${id}-source`, sourceName: `${id}.mp4`, sourceMimeType: 'video/mp4', sourceByteSize: fixtureBytes.length,
        facts: { duration: 12, width: 160, height: 120, sourceLocalFile: fileName, retainedEvidence: '已保存的部分视觉证据' },
        transcript: '已保存的完整口播文稿', transcriptSegments: [{ start: 0, end: 12, text: '已保存的完整口播文稿' }],
        segments: [{ id: 'retained-section', start: 0, end: 12, title: '原有内容板块' }],
        analysisStatus: 'draft', analysisStage: asrState === 'completed' ? 'analyzing' : 'transcribing', asrRunId: asrId,
      });
      expired(id);
      const before = database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(id);
      const opened = await details(id);
      assert.equal(opened.status, 200);
      assert.equal(opened.payload.record.analysisStage, 'failed');
      assert.equal(opened.payload.record.analysisErrorCode, INTERRUPTED);
      assert.equal(opened.payload.record.executionState, 'interrupted');
      assert.equal(opened.payload.record.transcript, record.transcript);
      assert.deepEqual(opened.payload.record.segments, record.segments);
      const after = database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(id);
      for (const column of ['facts_json', 'transcript_text', 'transcript_segments_json', 'segments_json', 'asr_run_id', 'created_at']) {
        assert.equal(after[column], before[column], `${asrState}: ${column} must not be regenerated or erased`);
      }
      const removalPreview = await preview(id);
      assert.equal(removalPreview.status, 200, JSON.stringify(removalPreview.payload));
      assert.ok(removalPreview.payload.files.some(file => file.name === fileName));
      if (asrState === 'queued') {
        assert.equal(removalPreview.payload.files.find(file => file.name === fileName).canDelete, false, 'running upstream source remains protected by its ASR reference');
      }
      const deleted = await request(`/api/video-breakdown/records/${id}`, { method: 'DELETE', body: { deleteLocalFiles: asrState === 'queued' } });
      assert.equal(deleted.status, 200, JSON.stringify(deleted.payload));
      assert.deepEqual(fs.readFileSync(filePath), fixtureBytes);
      const archive = await details(id);
      assert.equal(archive.status, 200);
      assert.equal(archive.payload.record.recordDeleted, true);
      assert.equal(archive.payload.record.transcript, record.transcript);
      assert.deepEqual(archive.payload.record.facts, record.facts);
      if (asrState !== 'missing') assert.equal(store.getAudioTranscriptionRun(asrId).taskStatus, asrState);
    }
    const history = await request('/api/video-breakdown/records');
    assert.equal(history.status, 200);
    assert.ok(!history.payload.records.some(record => record.id.startsWith('legacy-')));
    assert.ok(['legacy-missing', 'legacy-queued', 'legacy-completed'].every(id => history.payload.deletedRecordIds.includes(id)));
  });

  await context.test('shared accounts can inspect but cannot delete or take over a live execution without its capability', async () => {
    const body = payloadFor('active-workspace');
    const created = await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN });
    assert.equal(created.status, 201, JSON.stringify(created.payload));
    assert.equal(created.payload.record.ownerUserId, 'workspace-user');
    assert.equal(created.payload.record.executionState, 'active');
    assert.ok(!JSON.stringify(created.payload).includes(TOKEN));
    assert.ok(!JSON.stringify(created.payload).includes('token_hash'));
    assert.equal((await details(body.id, { admin: true })).status, 200);
    assert.equal((await preview(body.id, { admin: true })).status, 409);
    const deleted = await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE', body: { deleteLocalFiles: true }, admin: true });
    assert.equal(deleted.status, 409);
    assert.equal(deleted.payload.code, 'RECORD_BUSY');
    for (const attempt of [
      { ...body, transcript: '不可覆盖的其他会话内容' },
      { ...body, analysisStatus: 'failed', analysisStage: 'failed' },
      { ...body, facts: { ...body.facts, analysisRunId: 'unauthorized-new-generation', analysisStartedAt: new Date().toISOString() } },
    ]) {
      const taken = await request(`/api/video-breakdown/records/${body.id}`, { method: 'PUT', body: attempt, admin: true, token: OTHER_TOKEN });
      assert.equal(taken.status, 409, JSON.stringify(taken.payload));
      assert.equal(taken.payload.code, 'RECORD_BUSY');
    }
    assert.equal((await request(`/api/video-breakdown/records/${body.id}/execution`, { method: 'POST', body: { analysisRunId: body.facts.analysisRunId }, token: TOKEN })).status, 200);
    assert.equal((await request(`/api/video-breakdown/records/${body.id}/execution`, { method: 'POST', body: { analysisRunId: body.facts.analysisRunId }, admin: true, token: OTHER_TOKEN })).status, 409);
    const current = await details(body.id);
    assert.equal(current.payload.record.analysisStatus, 'draft');
    assert.equal(current.payload.record.transcript, '');
    assert.equal(current.payload.record.facts.analysisRunId, body.facts.analysisRunId);
  });

  await context.test('released execution rejects all late writes but supports an explicit newer retry and shared deletion', async () => {
    const body = payloadFor('release-retry');
    const created = await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN });
    assert.equal(created.status, 201);
    const released = await request(`/api/video-breakdown/records/${body.id}/execution`, {
      method: 'POST', body: { analysisRunId: body.facts.analysisRunId, release: true }, token: TOKEN,
    });
    assert.equal(released.status, 200);
    assert.equal(released.payload.state, 'interrupted');
    const releasedFinal = await request('/api/video-breakdown/records', { method: 'POST', body: readyPayloadFor(body), token: TOKEN });
    assert.equal(releasedFinal.status, 409);
    assert.ok(['BREAKDOWN_EXECUTION_REQUIRED', 'BREAKDOWN_EXECUTION_RELEASED'].includes(releasedFinal.payload.code));
    const late = await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN });
    assert.equal(late.status, 409);
    assert.equal(late.payload.code, INTERRUPTED);
    const retry = { ...body, facts: { ...body.facts, analysisRunId: 'release-retry-analysis-two', analysisStartedAt: new Date().toISOString() },
      transcript: '保留的新任务口播' };
    const restarted = await request('/api/video-breakdown/records', { method: 'POST', body: retry, token: OTHER_TOKEN, admin: true });
    assert.equal(restarted.status, 201, JSON.stringify(restarted.payload));
    assert.equal(restarted.payload.record.id, body.id);
    assert.equal(restarted.payload.record.ownerUserId, 'workspace-user', 'shared retry preserves creator provenance');
    assert.equal(restarted.payload.record.executionState, 'active');
    assert.equal(restarted.payload.record.analysisErrorCode, null);
    const oldHeartbeat = await request(`/api/video-breakdown/records/${body.id}/execution`, { method: 'POST', body: { analysisRunId: body.facts.analysisRunId }, token: TOKEN });
    assert.equal(oldHeartbeat.status, 409);
    assert.equal(oldHeartbeat.payload.code, 'BREAKDOWN_ANALYSIS_STALE');
    const ended = await request('/api/video-breakdown/records', { method: 'POST', body: { ...retry, analysisStatus: 'failed', analysisStage: 'failed' }, admin: true, token: OTHER_TOKEN });
    assert.equal(ended.status, 201, JSON.stringify(ended.payload));
    assert.equal(ended.payload.record.executionState, 'inactive');
    assert.equal((await preview(body.id, { admin: true })).status, 200);
    assert.equal((await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE', admin: true })).status, 200);
  });

  await context.test('a real tracked request protects its source beyond lease expiry and even a prematurely settled lifecycle', async () => {
    const body = payloadFor('tracked-worker', { stage: 'analyzing' });
    assert.equal((await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN })).status, 201);
    let finish;
    const work = store.breakdownExecution.track(body.id, body.facts.analysisRunId, TOKEN, () => new Promise(resolve => { finish = resolve; }));
    try {
      database.prepare('UPDATE video_breakdown_execution_leases SET expires_at=1 WHERE record_id=?').run(body.id);
      assert.equal((await details(body.id)).payload.record.executionState, 'active');
      assert.equal((await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE', admin: true })).status, 409);
      database.prepare("UPDATE video_breakdown_records SET analysis_status='failed',analysis_stage='failed' WHERE id=?").run(body.id);
      assert.equal((await details(body.id)).payload.record.executionState, 'active');
      assert.equal((await preview(body.id)).status, 409);
      assert.equal((await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE' })).status, 409);
    } finally {
      finish('isolated operation complete');
      assert.equal(await work, 'isolated operation complete');
    }
    assert.equal((await details(body.id)).payload.record.executionState, 'inactive');
    assert.equal((await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE' })).status, 200);
  });

  await context.test('deleted-source revisions retain their durable id and revision key through repeated old-key POSTs', async () => {
    const originalKey = 'same-video-original-key';
    const initial = payloadFor('revision-old', { stableKey: originalKey });
    initial.facts = { duration: 12, width: 160, height: 120 };
    initial.analysisStage = 'idle';
    assert.equal((await request('/api/video-breakdown/records', { method: 'POST', body: initial })).status, 201);
    assert.equal((await request(`/api/video-breakdown/records/${initial.id}`, { method: 'DELETE' })).status, 200);
    const revised = payloadFor('revision-new', { stableKey: originalKey });
    const started = await request('/api/video-breakdown/records', { method: 'POST', body: revised, token: TOKEN });
    assert.equal(started.status, 201, JSON.stringify(started.payload));
    const durableKey = started.payload.record.stableKey;
    assert.ok(durableKey.startsWith(`${originalKey}:revision:`));
    assert.equal(started.payload.record.id, revised.id);
    for (const stage of ['transcribing', 'analyzing']) {
      const advanced = await request('/api/video-breakdown/records', {
        method: 'POST', body: { ...revised, analysisStage: stage, transcript: `已保存至${stage}` }, token: TOKEN,
      });
      assert.equal(advanced.status, 201, JSON.stringify(advanced.payload));
      assert.equal(advanced.payload.record.id, revised.id);
      assert.equal(advanced.payload.record.stableKey, durableKey);
    }
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_records WHERE id=?').get(revised.id).count, 1);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_records WHERE stable_key=?').get(durableKey).count, 1);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_records WHERE stable_key LIKE ?').get(`${originalKey}%`).count, 2, 'one deleted archive plus one live revision, never duplicate revisions');
    const settled = await request('/api/video-breakdown/records', { method: 'POST', body: { ...revised, analysisStatus: 'failed', analysisStage: 'failed' }, token: TOKEN });
    assert.equal(settled.status, 201, JSON.stringify(settled.payload));
    const history = await request('/api/video-breakdown/records');
    assert.equal(history.payload.records.filter(record => record.stableKey.startsWith(originalKey)).length, 1);
    assert.equal((await request(`/api/video-breakdown/records/${revised.id}`, { method: 'DELETE' })).status, 200);
  });

  await context.test('expired capabilities reject late HTTP heartbeats before any model or media operation', async () => {
    const body = payloadFor('late-heartbeat');
    assert.equal((await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN })).status, 201);
    database.prepare('UPDATE video_breakdown_execution_leases SET expires_at=1 WHERE record_id=?').run(body.id);
    const heartbeat = await request(`/api/video-breakdown/records/${body.id}/execution`, { method: 'POST', body: { analysisRunId: body.facts.analysisRunId }, token: TOKEN });
    assert.equal(heartbeat.status, 409);
    assert.equal(heartbeat.payload.code, INTERRUPTED);
    assert.equal((await preview(body.id)).status, 200);
    assert.equal((await request(`/api/video-breakdown/records/${body.id}`, { method: 'DELETE' })).status, 200);
  });

  await context.test('an expired same-run capability archives only a validated ready report and is then consumed', async () => {
    const body = payloadFor('expired-final-archive', { stage: 'analyzing' });
    assert.equal((await request('/api/video-breakdown/records', { method: 'POST', body, token: TOKEN })).status, 201);
    database.prepare('UPDATE video_breakdown_execution_leases SET expires_at=1 WHERE record_id=?').run(body.id);
    const reconciled = await details(body.id);
    assert.equal(reconciled.status, 200);
    assert.equal(reconciled.payload.record.analysisErrorCode, INTERRUPTED);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=? AND expires_at>0').get(body.id).count, 1,
      'history reconciliation preserves the expired hashed finalization proof');

    const ready = readyPayloadFor(body);
    const wrongToken = await request('/api/video-breakdown/records', { method: 'POST', body: ready, token: OTHER_TOKEN });
    assert.equal(wrongToken.status, 409);
    assert.equal(wrongToken.payload.code, 'BREAKDOWN_EXECUTION_REQUIRED');
    const stale = readyPayloadFor({ ...body, facts: { ...body.facts, analysisRunId: 'expired-final-archive-new-run' } });
    const staleRun = await request('/api/video-breakdown/records', { method: 'POST', body: stale, token: TOKEN });
    assert.equal(staleRun.status, 409);
    assert.equal(staleRun.payload.code, 'BREAKDOWN_ANALYSIS_STALE');

    const archived = await request('/api/video-breakdown/records', { method: 'POST', body: ready, token: TOKEN });
    assert.equal(archived.status, 201, JSON.stringify(archived.payload));
    assert.equal(archived.payload.record.analysisStatus, 'ready');
    assert.equal(archived.payload.record.analysisStage, 'ready');
    assert.equal(archived.payload.record.analysisErrorCode, null);
    assert.equal(archived.payload.record.analysisErrorMessage, null);
    assert.equal(Object.hasOwn(archived.payload.record.facts.breakdownInsights.overview, 'contentMechanism'), false);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=?').get(body.id).count, 0);
  });

  assert.deepEqual(upstreamAttempts, [], 'no external provider or platform was contacted');
  assert.deepEqual(plainRows(database.prepare('SELECT * FROM credit_ledger ORDER BY id').all()), ledgerBefore);
  assert.equal(store.getCreditAccount('workspace-user').balance, balanceBefore);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM model_runs').get().count, modelsBefore);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action IN ('model.audio.transcribe','model.text.generate')").get().count, 0);
  const audits = database.prepare('SELECT details_json FROM audit_events').all().map(row => row.details_json).join('\n');
  assert.ok(!audits.includes(TOKEN) && !audits.includes(OTHER_TOKEN), 'execution capabilities never leak to business audits');
});
