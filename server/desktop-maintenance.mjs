import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';

export const DESKTOP_MAINTENANCE_PATH = '/api/desktop/prepare-maintenance';

function loopbackSocket(request) {
  const address = String(request.socket?.remoteAddress || '').toLowerCase().replace(/^::ffff:/, '');
  return address === '::1' || (isIP(address) === 4 && address.startsWith('127.'));
}

// This capability is for the owning main process, not a workspace/admin API.
// Forwarded addresses, login cookies and Origin-based CORS permission cannot
// replace the actual socket and per-instance secret.
export function desktopMaintenanceAuthorized(request, env = process.env) {
  const expected = String(env.YINGYAN_FILE_ORIGIN_TOKEN || '');
  const provided = request.headers?.['x-desktop-origin-token'];
  if (request.method !== 'POST' || env.YINGYAN_ALLOW_FILE_ORIGIN !== '1'
    || request.headers?.origin !== undefined || !loopbackSocket(request)
    || !/^[a-f0-9]{64}$/.test(expected) || typeof provided !== 'string'
    || !/^[a-f0-9]{64}$/.test(provided)) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

const normalizedStatus = value => typeof value === 'string' ? value.trim().toLowerCase().replaceAll('-', '_') : '';
const TERMINAL_TASK = new Set(['succeeded', 'success', 'completed', 'failed', 'canceled', 'cancelled', 'submit_failed', 'deleted']);
const ACTIVE_STATUS = new Set(['pending', 'queued', 'running', 'processing', 'submitted', 'submitting', 'generating', 'video_generating', 'storyboarding', 'analyzing', 'scanning', 'transcribing', 'recording', 'archiving', 'uploading', 'saving', 'uncertain']);
const IDLE_WORKFLOW = new Set(['draft', 'idle', 'ready', 'review', 'rules_review', 'storyboard_review', 'video_ready', 'approved', 'rejected', ...TERMINAL_TASK]);

export function maintenanceStatusState(value, { task = false, pendingIsDraft = false } = {}) {
  const status = normalizedStatus(value);
  if (TERMINAL_TASK.has(status) || (!task && (IDLE_WORKFLOW.has(status) || pendingIsDraft && status === 'pending'))) return 'idle';
  if (ACTIVE_STATUS.has(status)) return 'active';
  return 'unknown';
}

function emptyCounts() {
  return { requests: 0, collectorSessions: 0, collectorOperations: 0, realtimeSessions: 0, storedTasks: 0, pendingResults: 0, unknown: 0 };
}

function inspectRecordState(value, counts, { requireStatus = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { counts.unknown++; return; }
  if (requireStatus && !Object.hasOwn(value, 'status')) counts.unknown++;
  const stack = [value];
  let inspected = 0;
  let active = false;
  let unknown = false;
  while (stack.length) {
    const item = stack.pop();
    if (++inspected > 10000) { unknown = true; break; }
    for (const [key, field] of Object.entries(item)) {
      if (['status', 'taskStatus', 'videoTaskStatus', 'analysisStage'].includes(key)) {
        const state = maintenanceStatusState(field, { task: key.endsWith('TaskStatus') || key === 'taskStatus' });
        active ||= state === 'active';
        unknown ||= state === 'unknown';
      } else if (field && typeof field === 'object') stack.push(field);
    }
  }
  if (active) counts.storedTasks++;
  if (unknown) counts.unknown++;
}

// Inspect every row, including hidden/deleted task records: upstream work can
// outlive its visibility. The read-only connection never repairs or resumes it.
export function storedMaintenanceCounts(databasePath, { pendingShotResult = () => null } = {}) {
  const counts = emptyCounts();
  let database;
  try {
    database = new DatabaseSync(databasePath, { readOnly: true });
    database.exec('PRAGMA busy_timeout = 1000; PRAGMA query_only = ON;');
    for (const table of ['video_runs', 'audio_transcription_runs']) {
      for (const row of database.prepare(`SELECT task_status FROM ${table}`).all()) {
        const state = maintenanceStatusState(row.task_status, { task: true });
        if (state === 'active') counts.storedTasks++;
        if (state === 'unknown') counts.unknown++;
      }
    }
    for (const row of database.prepare('SELECT id, status FROM shot_timeline_records').all()) {
      const state = maintenanceStatusState(row.status, { pendingIsDraft: true });
      if (state === 'active') counts.storedTasks++;
      if (state === 'unknown') counts.unknown++;
      if (pendingShotResult(row.id)) counts.pendingResults++;
    }
    for (const row of database.prepare('SELECT status FROM image_decompose_records').all()) {
      const state = maintenanceStatusState(row.status);
      if (state === 'active') counts.storedTasks++;
      if (state === 'unknown') counts.unknown++;
    }
    for (const table of ['digital_human_records', 'long_video_projects']) {
      for (const row of database.prepare(`SELECT record_json FROM ${table}`).all()) {
        try { inspectRecordState(JSON.parse(row.record_json), counts, { requireStatus: true }); }
        catch { counts.unknown++; }
      }
    }
    for (const row of database.prepare('SELECT analysis_status, analysis_stage FROM video_breakdown_records').all()) {
      for (const value of [row.analysis_status, row.analysis_stage]) {
        const state = maintenanceStatusState(value);
        if (state === 'active') counts.storedTasks++;
        if (state === 'unknown') counts.unknown++;
      }
    }
  } catch { counts.unknown++; }
  finally { database?.close(); }
  return counts;
}

// Idle cleanup is autonomous and may remove a session from its map before the
// browser has finished closing. Track that interval for both collectors.
export function trackCollectorMaintenance(collector) {
  const state = { operations: 0 };
  const original = collector.closeIdleSessions;
  if (typeof original !== 'function') return { ...state, unknown: true };
  collector.closeIdleSessions = async function (...args) {
    state.operations++;
    try { return await original.apply(this, args); }
    finally { state.operations--; }
  };
  return state;
}

export function runtimeMaintenanceCounts({ collectors = [], realtimeSessions, databasePath, pendingShotResult }) {
  const counts = storedMaintenanceCounts(databasePath, { pendingShotResult });
  if (!(realtimeSessions instanceof Map)) counts.unknown++;
  else counts.realtimeSessions = realtimeSessions.size;
  for (const { collector, tracking } of collectors) {
    if (!(collector?.sessions instanceof Map) || !tracking || tracking.unknown) { counts.unknown++; continue; }
    counts.collectorSessions += collector.sessions.size;
    counts.collectorOperations += tracking.operations;
    for (const name of ['creatingSessions', 'clearingSessions']) {
      if (collector[name] !== undefined && !(collector[name] instanceof Map)) counts.unknown++;
      else counts.collectorOperations += collector[name]?.size || 0;
    }
  }
  return counts;
}

export function createDesktopMaintenanceGuard({ inspect, env = process.env }) {
  let reserved = false;
  let requests = 0;
  return {
    get reserved() { return reserved; },
    prepare(request) {
      if (!desktopMaintenanceAuthorized(request, env)) return { status: 403, body: { error: '仅所属桌面实例可准备维护', code: 'DESKTOP_MAINTENANCE_FORBIDDEN' } };
      if (reserved) return { status: 200, body: { ready: true } };
      // No await between reservation and inspection: request admission cannot
      // slip between the idle check and reservation on this event loop.
      reserved = true;
      let counts;
      try {
        const snapshot = inspect();
        if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.then === 'function') throw new Error('Synchronous state required');
        counts = Object.fromEntries(Object.entries(emptyCounts()).map(([key, fallback]) => [key, snapshot[key] ?? fallback]));
        counts.requests = requests;
        for (const [key, count] of Object.entries(counts)) {
          if (!Number.isSafeInteger(count) || count < 0) throw new Error('Unconfirmed state count');
        }
      }
      catch { counts = { ...emptyCounts(), requests, unknown: 1 }; }
      if (Object.values(counts).some(count => count > 0)) {
        reserved = false;
        return { status: 409, body: { error: '仍有任务、浏览器会话或未确认状态，请完成并关闭后重试', code: 'DESKTOP_MAINTENANCE_BUSY', counts } };
      }
      return { status: 200, body: { ready: true } };
    },
    async run(request, response, handler) {
      if (reserved) return false;
      requests++;
      let settled = false;
      let finished = false;
      let released = false;
      const release = () => {
        if (!released && settled && finished) { released = true; requests--; }
      };
      const finish = () => { finished = true; release(); };
      response.once('finish', finish);
      response.once('close', finish);
      try { await handler(request, response); }
      finally { settled = true; finished ||= Boolean(response.writableFinished || response.destroyed); release(); }
      return true;
    },
  };
}
