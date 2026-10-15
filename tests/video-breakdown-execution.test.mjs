import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { BREAKDOWN_INTERRUPTED_CODE, createVideoBreakdownExecution } from '../server/video-breakdown-execution.mjs';

const TOKEN = 'fixture-secret-execution-token-one';
const OTHER_TOKEN = 'fixture-secret-execution-token-two';

function fixture(t) {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(`CREATE TABLE video_breakdown_records (
    id TEXT PRIMARY KEY,owner_user_id TEXT,stable_key TEXT,source_name TEXT,source_mime_type TEXT,source_byte_size INTEGER,
    facts_json TEXT,transcript_text TEXT,segments_json TEXT,transcript_segments_json TEXT,
    analysis_status TEXT,analysis_stage TEXT,analysis_error_code TEXT,analysis_error_message TEXT,asr_run_id TEXT,
    created_at TEXT,updated_at TEXT
  ); CREATE TABLE record_lifecycle(record_type TEXT,record_id TEXT,deleted_at TEXT);
  CREATE TABLE deleted_video_breakdown_records(id TEXT PRIMARY KEY);
  CREATE TABLE audio_transcription_runs(id TEXT PRIMARY KEY,task_status TEXT,local_file TEXT);
  CREATE TABLE credit_ledger(id TEXT PRIMARY KEY,amount INTEGER);
  INSERT INTO credit_ledger VALUES ('unchanged-charge',-5);`);
  let clock = Date.parse('2026-10-10T12:00:00Z');
  const now = () => clock;
  const leaseMs = 1_000;
  const create = () => createVideoBreakdownExecution({ database, now, leaseMs });
  let execution = create();
  const insert = ({ id = 'fixture', runId = 'analysis-one', stage = 'analyzing', status = 'draft', age = 0, asrStatus = 'completed' } = {}) => {
    const facts = { analysisRunId: runId, analysisStartedAt: new Date(clock - age).toISOString(), duration: 55,
      breakdownInsights: { schemaVersion: 2, partial: true, minimumCore: '真实的部分报告' } };
    const created = new Date(clock - age).toISOString();
    database.prepare(`INSERT INTO video_breakdown_records VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, 'admin', `source-${id}`, '源视频.mp4', 'video/mp4', 1234, JSON.stringify(facts), '已有口播文案',
        '[{"id":"section-one","start":0,"end":55}]', '[{"text":"已有口播文案","start":0,"end":55}]',
        status, stage, null, null, `asr-${id}`, created, created);
    database.prepare('INSERT INTO audio_transcription_runs VALUES (?,?,?)').run(`asr-${id}`, asrStatus, `${id}-source.mp4`);
    return { id, facts, analysisStage: stage, analysisStatus: status, createdAt: created, updatedAt: created };
  };
  return { database, insert, get execution() { return execution; }, advance(ms) { clock += ms; },
    restart() { execution = create(); return execution; }, now, leaseMs };
}

test('capabilities persist only a hash; heartbeat and restart preserve a live execution', t => {
  const f = fixture(t);
  const record = f.insert();
  const registration = f.execution.register(record, TOKEN);
  assert.deepEqual(registration, { state: 'active', expiresAt: f.now() + f.leaseMs });
  const lease = f.database.prepare('SELECT * FROM video_breakdown_execution_leases').get();
  assert.equal(lease.token_hash, createHash('sha256').update(TOKEN).digest('hex'));
  assert.ok(!JSON.stringify(lease).includes(TOKEN));
  f.advance(800);
  f.restart();
  assert.equal(f.execution.runtimeState(record), 'active');
  assert.equal(f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN).expiresAt, f.now() + f.leaseMs);
  f.advance(800);
  assert.equal(f.execution.reconcile(record.id).analysisStage, 'analyzing');
});

test('orphan reconciliation preserves report, source, ASR, transcript and billing without polling', t => {
  const f = fixture(t);
  for (const asrStatus of ['queued', 'running', 'unknown', 'completed', 'failed']) {
    const record = f.insert({ id: asrStatus, age: 1_001, asrStatus });
    const before = f.database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(record.id);
    assert.equal(f.execution.runtimeState(record), 'interrupted');
    const result = f.execution.reconcile(record.id);
    assert.equal(result.analysisStatus, 'failed');
    assert.equal(result.analysisStage, 'failed');
    assert.equal(result.analysisErrorCode, BREAKDOWN_INTERRUPTED_CODE);
    assert.equal(f.execution.runtimeState(result), 'interrupted');
    const after = f.database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(record.id);
    for (const column of ['facts_json', 'transcript_text', 'segments_json', 'transcript_segments_json', 'asr_run_id', 'source_name', 'source_byte_size', 'created_at']) {
      assert.equal(after[column], before[column], `${asrStatus}: ${column} must survive`);
    }
    assert.equal(f.database.prepare('SELECT task_status FROM audio_transcription_runs WHERE id=?').get(result.asrRunId).task_status, asrStatus);
    assert.throws(() => f.execution.register(result, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
    assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
    assert.equal(f.execution.reconcile(record.id).updatedAt, result.updatedAt, 'repeated reads do not keep rewriting interrupted records');
  }
  assert.deepEqual([...f.database.prepare('SELECT * FROM credit_ledger').all()].map(row => ({ ...row })), [{ id: 'unchanged-charge', amount: -5 }]);
});

test('recent legacy pending rows receive a grace, but no capability is created without a token', t => {
  const f = fixture(t);
  for (const stage of ['scanning', 'queued', 'transcribing', 'analyzing']) {
    const record = f.insert({ id: stage, stage, runId: '' });
    assert.deepEqual(f.execution.register(record), { state: 'active' });
    assert.equal(f.execution.reconcile(record.id).analysisStage, stage);
    assert.equal(f.execution.assertWritable(record.id, '').id, record.id);
    assert.throws(() => f.execution.assertWritable(record.id, 'new-run', TOKEN), { code: 'RECORD_BUSY' });
  }
  assert.equal(f.database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_execution_leases').get().count, 0);
  f.advance(1_001);
  for (const stage of ['scanning', 'queued', 'transcribing', 'analyzing']) assert.equal(f.execution.reconcile(stage).analysisStage, 'failed');
});

test('long and concurrent tracked operations protect even a terminal record beyond lease expiry', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  let resolveFirst;
  let resolveSecond;
  const first = f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => new Promise(resolve => { resolveFirst = resolve; }));
  const second = f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => new Promise(resolve => { resolveSecond = resolve; }));
  f.advance(5_000);
  assert.equal(f.execution.reconcile(record.id).analysisStage, 'analyzing');
  assert.equal(f.execution.runtimeState(record), 'active');
  assert.throws(() => f.execution.assertWritable(record.id, 'analysis-two', TOKEN), { code: 'RECORD_BUSY' });
  resolveFirst('first');
  assert.equal(await first, 'first');
  f.advance(5_000);
  f.database.prepare("UPDATE video_breakdown_records SET analysis_status='ready',analysis_stage='ready' WHERE id=?").run(record.id);
  assert.equal(f.execution.register({ ...record, analysisStatus: 'ready', analysisStage: 'ready' }, TOKEN).state, 'active');
  assert.equal(f.execution.runtimeState(record), 'active', 'settling lifecycle does not hide an in-flight request');
  resolveSecond('second');
  assert.equal(await second, 'second');
  assert.equal(f.execution.runtimeState(record), 'inactive');
});

test('failed operations release in-flight protection and preserve the original rejection', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  const original = new Error('upstream fixture failed');
  await assert.rejects(f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => { f.advance(2_000); throw original; }), error => error === original);
  assert.equal(f.execution.runtimeState(record), 'active', 'completed request leaves time to archive its response');
  f.advance(1_001);
  assert.equal(f.execution.reconcile(record.id).analysisErrorCode, BREAKDOWN_INTERRUPTED_CODE);
});

test('wrong capabilities and generations cannot steal, settle, heartbeat or invoke an execution', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  assert.throws(() => f.execution.register(record, OTHER_TOKEN), { code: 'RECORD_BUSY' });
  assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, OTHER_TOKEN), { code: 'BREAKDOWN_EXECUTION_REQUIRED' });
  assert.throws(() => f.execution.release(record.id, record.facts.analysisRunId, OTHER_TOKEN), { code: 'BREAKDOWN_EXECUTION_REQUIRED' });
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, OTHER_TOKEN), { code: 'RECORD_BUSY' });
  assert.throws(() => f.execution.assertWritable(record.id, 'analysis-two', TOKEN), { code: 'RECORD_BUSY' });
  let invoked = false;
  await assert.rejects(f.execution.track(record.id, 'analysis-two', TOKEN, () => { invoked = true; }), { code: 'BREAKDOWN_ANALYSIS_STALE' });
  assert.equal(invoked, false);
  f.database.prepare("UPDATE video_breakdown_records SET analysis_status='ready',analysis_stage='ready' WHERE id=?").run(record.id);
  assert.throws(() => f.execution.register({ ...record, analysisStatus: 'ready' }, OTHER_TOKEN), { code: 'RECORD_BUSY' });
  f.execution.register({ ...record, analysisStatus: 'ready' }, TOKEN);
  assert.equal(f.execution.runtimeState(record), 'inactive');
});

test('a new explicit generation starts only after an inactive execution; interrupted generation stays rejected', t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  f.advance(1_001);
  const old = f.execution.reconcile(record.id);
  assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
  assert.equal(f.execution.assertWritable(record.id, 'analysis-two', OTHER_TOKEN).id, record.id);
  f.database.prepare("UPDATE video_breakdown_records SET facts_json=?,analysis_status='draft',analysis_stage='queued',analysis_error_code=NULL,updated_at=? WHERE id=?")
    .run(JSON.stringify({ ...old.facts, analysisRunId: 'analysis-two' }), new Date(f.now()).toISOString(), record.id);
  const next = { ...record, facts: { ...record.facts, analysisRunId: 'analysis-two' } };
  assert.equal(f.execution.register(next, OTHER_TOKEN).state, 'active');
  assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN), { code: 'BREAKDOWN_ANALYSIS_STALE' });
});

test('deleted records are never reconciled or revived, and missing storage fails closed', t => {
  const f = fixture(t);
  for (const table of ['record_lifecycle', 'deleted_video_breakdown_records']) {
    const record = f.insert({ id: table, age: 1_001 });
    if (table === 'record_lifecycle') f.database.prepare('INSERT INTO record_lifecycle VALUES (?,?,?)').run('video_breakdown_record', record.id, new Date(f.now()).toISOString());
    else f.database.prepare('INSERT INTO deleted_video_breakdown_records VALUES (?)').run(record.id);
    assert.equal(f.execution.runtimeState(record), 'inactive');
    assert.equal(f.execution.reconcile(record.id).analysisStage, 'analyzing');
    assert.throws(() => f.execution.register(record, TOKEN), { code: 'BREAKDOWN_RECORD_DELETED' });
    assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN), { code: 'BREAKDOWN_RECORD_DELETED' });
    assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN, { finalizing: true }), { code: 'BREAKDOWN_RECORD_DELETED' });
  }
  assert.throws(() => f.execution.reconcile('missing'), { code: 'NOT_FOUND' });
  f.database.exec('DROP TABLE video_breakdown_records');
  assert.throws(() => f.execution.reconcile('missing'), { code: 'BREAKDOWN_RECORD_STORAGE_UNAVAILABLE' });
});

test('release requires current capability and does not release an in-flight request', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  let finish;
  const operation = f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => new Promise(resolve => { finish = resolve; }));
  assert.equal(f.execution.release(record.id, record.facts.analysisRunId, TOKEN).state, 'active');
  assert.equal(f.execution.runtimeState(record), 'active');
  f.advance(2_000);
  finish('done');
  assert.equal(await operation, 'done');
  assert.equal(f.execution.reconcile(record.id).analysisStage, 'failed');
});

test('release revokes a recent pending capability without falling back to the legacy grace', t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  assert.equal(f.execution.release(record.id, record.facts.analysisRunId, TOKEN).state, 'interrupted');
  assert.equal(f.execution.runtimeState(record), 'interrupted');
  assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN), { code: 'BREAKDOWN_EXECUTION_RELEASED' });
  assert.throws(() => f.execution.register(record, TOKEN), { code: 'BREAKDOWN_EXECUTION_RELEASED' });
  assert.equal(f.execution.reconcile(record.id).analysisErrorCode, BREAKDOWN_INTERRUPTED_CODE);
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN, { finalizing: true }),
    cause => ['BREAKDOWN_EXECUTION_REQUIRED', 'BREAKDOWN_EXECUTION_RELEASED'].includes(cause.code));
});

test('register fails closed if the caller bypasses pre-save checks and replaces a live generation in the database', t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  const replaced = { ...record, facts: { ...record.facts, analysisRunId: 'unauthorized-generation' } };
  f.database.prepare('UPDATE video_breakdown_records SET facts_json=? WHERE id=?').run(JSON.stringify(replaced.facts), record.id);
  assert.throws(() => f.execution.register(replaced, TOKEN), { code: 'RECORD_BUSY' });
  assert.throws(() => f.execution.register(replaced, OTHER_TOKEN), { code: 'RECORD_BUSY' });
  assert.equal(f.database.prepare('SELECT analysis_run_id FROM video_breakdown_execution_leases').get().analysis_run_id, 'analysis-one');
});

test('late heartbeat and registration cannot revive an expired generation before a history read reconciles it', t => {
  for (const method of ['heartbeat', 'register']) {
    const f = fixture(t);
    const record = f.insert({ id: method });
    f.execution.register(record, TOKEN);
    f.advance(f.leaseMs);
    assert.throws(() => method === 'heartbeat'
      ? f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN)
      : f.execution.register(record, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
    const row = f.database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(record.id);
    assert.equal(row.analysis_status, 'failed');
    assert.equal(row.analysis_error_code, BREAKDOWN_INTERRUPTED_CODE);
    assert.equal(row.transcript_text, '已有口播文案');
    const tombstone = f.database.prepare('SELECT * FROM video_breakdown_execution_leases WHERE record_id=?').get(record.id);
    assert.ok(tombstone.expires_at > 0, 'automatic expiry keeps only the hashed finalization proof');
    assert.equal(tombstone.token_hash, createHash('sha256').update(TOKEN).digest('hex'));
  }
});

test('an expired matching capability can archive one validated terminal result without reviving execution', t => {
  const f = fixture(t);
  const record = f.insert({ id: 'finalize-expired' });
  f.execution.register(record, TOKEN);
  f.advance(f.leaseMs + 1);
  const interrupted = f.execution.reconcile(record.id);
  assert.equal(interrupted.analysisErrorCode, BREAKDOWN_INTERRUPTED_CODE);
  const before = f.database.prepare('SELECT * FROM video_breakdown_execution_leases WHERE record_id=?').get(record.id);
  assert.ok(before.expires_at > 0 && before.expires_at <= f.now());
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, OTHER_TOKEN, { finalizing: true }), { code: 'BREAKDOWN_EXECUTION_REQUIRED' });
  assert.throws(() => f.execution.assertWritable(record.id, 'analysis-two', TOKEN, { finalizing: true }), { code: 'BREAKDOWN_ANALYSIS_STALE' });
  assert.equal(f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN, { finalizing: true }).id, record.id);
  assert.deepEqual(f.database.prepare('SELECT * FROM video_breakdown_execution_leases WHERE record_id=?').get(record.id), before,
    'finalization authorization neither renews nor replaces the expired capability');
  assert.throws(() => f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });

  f.database.prepare("UPDATE video_breakdown_records SET analysis_status='ready',analysis_stage='ready',analysis_error_code=NULL,analysis_error_message=NULL WHERE id=?").run(record.id);
  assert.equal(f.execution.register({ ...record, analysisStatus: 'ready', analysisStage: 'ready' }, TOKEN).state, 'inactive');
  assert.equal(f.database.prepare('SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=?').get(record.id).count, 0,
    'successful terminal registration consumes the finalization proof');

  const released = f.insert({ id: 'finalize-released' });
  f.execution.register(released, TOKEN);
  f.execution.release(released.id, released.facts.analysisRunId, TOKEN);
  f.execution.reconcile(released.id);
  f.restart();
  f.execution.reconcile(released.id);
  const revokedLease = f.database.prepare('SELECT * FROM video_breakdown_execution_leases WHERE record_id=?').get(released.id);
  assert.equal(revokedLease.expires_at, 0, 'explicit revocation must survive reconciliation and restart');
  assert.throws(() => f.execution.assertWritable(released.id, released.facts.analysisRunId, TOKEN, { finalizing: true }),
    { code: 'BREAKDOWN_EXECUTION_RELEASED' });
});

test('a late tracked call is rejected before invocation, and an expired writer must choose a new generation', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  f.advance(f.leaseMs + 1);
  let invoked = false;
  await assert.rejects(f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => { invoked = true; }), { code: BREAKDOWN_INTERRUPTED_CODE });
  assert.equal(invoked, false);
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
  assert.equal(f.execution.assertWritable(record.id, 'analysis-two', OTHER_TOKEN).analysisStatus, 'failed');
});

test('pre-save validation reconciles an expired generation before it can write a late result', t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  f.advance(f.leaseMs + 1);
  assert.throws(() => f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
  assert.equal(f.database.prepare('SELECT analysis_error_code FROM video_breakdown_records WHERE id=?').get(record.id).analysis_error_code, BREAKDOWN_INTERRUPTED_CODE);
  const legacy = f.insert({ id: 'old-legacy', age: f.leaseMs + 1 });
  assert.throws(() => f.execution.register(legacy, TOKEN), { code: BREAKDOWN_INTERRUPTED_CODE });
});

test('heartbeats and registration may renew an expired lease while a real long request is in flight', async t => {
  const f = fixture(t);
  const record = f.insert();
  f.execution.register(record, TOKEN);
  let finish;
  const operation = f.execution.track(record.id, record.facts.analysisRunId, TOKEN, () => new Promise(resolve => { finish = resolve; }));
  f.advance(f.leaseMs + 1);
  assert.equal(f.execution.assertWritable(record.id, record.facts.analysisRunId, TOKEN).id, record.id);
  assert.equal(f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN).state, 'active');
  f.advance(f.leaseMs + 1);
  assert.equal(f.execution.register(record, TOKEN).state, 'active');
  f.advance(f.leaseMs + 1);
  finish('long request completed');
  assert.equal(await operation, 'long request completed');
  assert.equal(f.execution.runtimeState(record), 'active');
  assert.equal(f.execution.heartbeat(record.id, record.facts.analysisRunId, TOKEN).state, 'active', 'finally renewed the lease for result archival');
});
