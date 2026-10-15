import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createDesktopMaintenanceGuard, desktopMaintenanceAuthorized, maintenanceStatusState, storedMaintenanceCounts, runtimeMaintenanceCounts, trackCollectorMaintenance } from '../server/desktop-maintenance.mjs';

const token = 'a'.repeat(64);
const env = { YINGYAN_ALLOW_FILE_ORIGIN: '1', YINGYAN_FILE_ORIGIN_TOKEN: token };
const request = (overrides = {}) => ({ method: 'POST', headers: { 'x-desktop-origin-token': token }, socket: { remoteAddress: '127.0.0.1' }, ...overrides });
const project = fileURLToPath(new URL('..', import.meta.url));

test('maintenance capability requires its desktop token and the actual loopback socket', () => {
  for (const remoteAddress of ['127.0.0.1', '127.3.4.5', '::1', '::ffff:127.0.0.1']) assert.equal(desktopMaintenanceAuthorized(request({ socket: { remoteAddress } }), env), true);
  for (const remoteAddress of ['10.0.0.1', '192.168.0.2', '::ffff:192.168.0.2', '203.0.113.1', '127.0.0.999', '']) {
    assert.equal(desktopMaintenanceAuthorized(request({ socket: { remoteAddress }, headers: { 'x-desktop-origin-token': token, 'x-forwarded-for': '127.0.0.1', authorization: 'admin-session' } }), env), false);
  }
  for (const headers of [{}, { 'x-desktop-origin-token': 'b'.repeat(64) }, { 'x-desktop-origin-token': [token] }, { 'x-desktop-origin-token': token, origin: 'null' }, { 'x-desktop-origin-token': token, origin: 'http://127.0.0.1' }]) assert.equal(desktopMaintenanceAuthorized(request({ headers }), env), false);
  assert.equal(desktopMaintenanceAuthorized(request({ method: 'GET' }), env), false);
  assert.equal(desktopMaintenanceAuthorized(request(), { ...env, YINGYAN_ALLOW_FILE_ORIGIN: '0' }), false);
  assert.equal(desktopMaintenanceAuthorized(request(), { ...env, YINGYAN_FILE_ORIGIN_TOKEN: '' }), false);
});

test('known running states and unknown task outcomes prevent maintenance', () => {
  for (const status of ['PENDING', 'RUNNING', 'PROCESSING', 'queued', 'submitting', 'video-generating', 'storyboarding', 'recording', 'archiving', 'uncertain']) assert.equal(maintenanceStatusState(status), 'active');
  for (const status of ['SUCCEEDED', 'FAILED', 'CANCELED', 'completed']) assert.equal(maintenanceStatusState(status, { task: true }), 'idle');
  for (const status of ['UNKNOWN', '', null, 'new-provider-status']) assert.equal(maintenanceStatusState(status, { task: true }), 'unknown');
  assert.equal(maintenanceStatusState('pending', { pendingIsDraft: true }), 'idle');
  assert.equal(maintenanceStatusState('rules-review'), 'idle');
});

test('request is busy until both handler settlement and response completion; reservation rejects new work', async () => {
  const guard = createDesktopMaintenanceGuard({ env, inspect: () => ({}) });
  const response = new EventEmitter();
  let settle;
  const running = guard.run(request(), response, () => new Promise(resolve => { settle = resolve; }));
  assert.equal(guard.prepare(request()).body.counts.requests, 1);
  response.emit('close');
  assert.equal(guard.prepare(request()).status, 409);
  settle();
  await running;
  assert.deepEqual(guard.prepare(request()), { status: 200, body: { ready: true } });
  let called = false;
  assert.equal(await guard.run(request(), new EventEmitter(), () => { called = true; }), false);
  assert.equal(called, false);
  assert.equal(guard.prepare(request({ headers: {} })).status, 403);
  assert.equal(guard.prepare(request()).status, 200);
});

test('inspection failure and asynchronous inspection cannot report ready', () => {
  for (const inspect of [() => { throw new Error('private database path'); }, () => Promise.resolve({}), () => ({ storedTasks: -1 })]) {
    const result = createDesktopMaintenanceGuard({ env, inspect }).prepare(request());
    assert.equal(result.status, 409);
    assert.doesNotMatch(JSON.stringify(result), /private database path/);
  }
});

function temporaryDatabase(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-maintenance-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, 'whaleops.db');
  const db = new DatabaseSync(databasePath);
  db.exec(`CREATE TABLE video_runs (task_status TEXT);
    CREATE TABLE audio_transcription_runs (task_status TEXT);
    CREATE TABLE shot_timeline_records (id TEXT, status TEXT);
    CREATE TABLE image_decompose_records (status TEXT);
    CREATE TABLE digital_human_records (record_json TEXT);
    CREATE TABLE long_video_projects (record_json TEXT);
    CREATE TABLE video_breakdown_records (analysis_status TEXT, analysis_stage TEXT);`);
  t.after(() => db.close());
  return { db, databasePath };
}

test('read-only scan includes all outstanding tasks, nested workflow work and paid pending results', t => {
  const { db, databasePath } = temporaryDatabase(t);
  db.exec("INSERT INTO video_runs VALUES ('SUCCEEDED'), ('RUNNING'), ('UNKNOWN'); INSERT INTO audio_transcription_runs VALUES ('completed'), ('pending'); INSERT INTO shot_timeline_records VALUES ('draft', 'pending'), ('paid', 'failed'); INSERT INTO image_decompose_records VALUES ('completed'); INSERT INTO video_breakdown_records VALUES ('draft', 'idle');");
  db.prepare('INSERT INTO digital_human_records VALUES (?)').run(JSON.stringify({ status: 'storyboard-review' }));
  db.prepare('INSERT INTO long_video_projects VALUES (?)').run(JSON.stringify({ status: 'review', turbo: { frames: [{ status: 'archiving' }] } }));
  const counts = storedMaintenanceCounts(databasePath, { pendingShotResult: id => id === 'paid' ? { analysis: true } : null });
  assert.equal(counts.storedTasks, 3);
  assert.equal(counts.unknown, 1);
  assert.equal(counts.pendingResults, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM video_runs').get().count, 3);
  db.exec('DELETE FROM video_runs; DELETE FROM audio_transcription_runs; DELETE FROM long_video_projects;');
  assert.equal(Object.values(storedMaintenanceCounts(databasePath)).reduce((a, b) => a + b, 0), 0);
});

test('malformed records, unavailable database and unknown schema fail closed', t => {
  const { db, databasePath } = temporaryDatabase(t);
  db.exec("INSERT INTO digital_human_records VALUES ('not-json'), ('{}');");
  assert.equal(storedMaintenanceCounts(databasePath).unknown, 2);
  assert.equal(storedMaintenanceCounts(path.join(path.dirname(databasePath), 'absent.db')).unknown, 1);
  assert.equal(fs.existsSync(path.join(path.dirname(databasePath), 'absent.db')), false);
  db.exec('DROP TABLE video_runs');
  assert.ok(storedMaintenanceCounts(databasePath).unknown > 0);
});

test('open browsers, background close intervals and live audio sessions are busy', async t => {
  const { databasePath } = temporaryDatabase(t);
  let finish;
  const collector = { sessions: new Map([['shared', {}]]), creatingSessions: new Map(), clearingSessions: new Map(), async closeIdleSessions() { this.sessions.clear(); await new Promise(resolve => { finish = resolve; }); } };
  const tracking = trackCollectorMaintenance(collector);
  const options = { collectors: [{ collector, tracking }], realtimeSessions: new Map([['live', {}]]), databasePath };
  assert.equal(runtimeMaintenanceCounts(options).collectorSessions, 1);
  const closing = collector.closeIdleSessions();
  assert.equal(runtimeMaintenanceCounts(options).collectorOperations, 1);
  assert.equal(runtimeMaintenanceCounts(options).realtimeSessions, 1);
  finish();
  await closing;
  assert.equal(runtimeMaintenanceCounts(options).collectorOperations, 0);
});

function httpRequest(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers, agent: false }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.setTimeout(4000, () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    req.end();
  });
}

test('actual isolated API prepares before login/license gates, refuses stored work and seals subsequent business routes', { timeout: 15000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-maintenance-runtime-'));
  const child = spawn(process.execPath, [path.join(project, 'server/index.mjs')], {
    cwd: project, env: { ...process.env, ...env, YINGYAN_DATA_DIR: directory, YINGYAN_API_HOST: '127.0.0.1', YINGYAN_API_PORT: '0', YINGYAN_REQUIRE_APP_LICENSE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const url = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; const match = /YINGYAN_API_READY (http:\/\/[^\s]+)/.exec(output); if (match) resolve(match[1]); });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Isolated runtime exited ${code}`)));
  });
  const capability = { method: 'POST', headers: { 'X-Desktop-Origin-Token': token } };
  const endpoint = `${url}/api/desktop/prepare-maintenance`;
  assert.equal((await httpRequest(endpoint, { method: 'POST' })).status, 403);
  assert.equal((await httpRequest(endpoint, { ...capability, headers: { ...capability.headers, Origin: 'null' } })).status, 403);
  const db = new DatabaseSync(path.join(directory, 'whaleops.db'));
  db.prepare('INSERT INTO digital_human_records (id, owner_user_id, record_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('maintenance-test', 'workspace-user', JSON.stringify({ status: 'video-generating' }), 'now', 'now');
  const busy = await httpRequest(endpoint, capability);
  assert.equal(busy.status, 409);
  assert.equal(busy.body.counts.storedTasks, 1);
  db.prepare('UPDATE digital_human_records SET record_json = ? WHERE id = ?').run(JSON.stringify({ status: 'completed' }), 'maintenance-test');
  db.close();
  assert.deepEqual(await httpRequest(endpoint, capability), { status: 200, body: { ready: true } });
  assert.deepEqual(await httpRequest(`${url}/api/health`), { status: 200, body: { ok: true } });
  for (const pathname of ['/api/auth/login', '/api/collector/login/start', '/api/videos/tasks', '/api/software-license/redeem']) {
    const blocked = await httpRequest(`${url}${pathname}`, { method: 'POST' });
    assert.equal(blocked.status, 503);
    assert.equal(blocked.body.code, 'DESKTOP_MAINTENANCE_RESERVED');
  }
  assert.equal((await httpRequest(`${url}/api/video-runs`)).status, 503);
});
