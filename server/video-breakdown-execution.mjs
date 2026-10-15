import { createHash, timingSafeEqual } from 'node:crypto';

const PENDING_STAGES = new Set(['scanning', 'queued', 'transcribing', 'analyzing']);
export const BREAKDOWN_INTERRUPTED_CODE = 'BREAKDOWN_ANALYSIS_INTERRUPTED';
const INTERRUPTED_MESSAGE = '分析执行已中断，已停止等待；已保存的文案和分析结果仍保留。请查看已有结果后再决定是否重新拆解。';
const failure = (message, code, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const decode = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
const runFor = record => String(record?.facts?.analysisRunId || '').trim();
const pending = record => PENDING_STAGES.has(String(record?.analysisStage || '').toLowerCase())
  && !['ready', 'failed'].includes(String(record?.analysisStatus || '').toLowerCase());
const interrupted = record => record?.analysisErrorCode === BREAKDOWN_INTERRUPTED_CODE;
const normalizedToken = token => typeof token === 'string' && token.length >= 16 && token.length <= 512 ? token : '';
const digest = token => createHash('sha256').update(token).digest('hex');
const sameDigest = (hash, token) => Boolean(normalizedToken(token) && /^[a-f0-9]{64}$/.test(String(hash || ''))
  && timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(digest(token), 'hex')));

/**
 * A browser orchestrates breakdowns. A saved processing stage is therefore
 * not proof that a worker still exists. Persist short execution capabilities,
 * while retaining independent protection for actual in-process requests.
 * This module never queries an upstream task, retries a model or touches media.
 */
export function createVideoBreakdownExecution({ database, now = Date.now, leaseMs = 180_000 } = {}) {
  if (!database?.prepare || !database?.exec) throw new TypeError('A SQLite database is required');
  if (typeof now !== 'function' || !Number.isSafeInteger(leaseMs) || leaseMs <= 0) throw new TypeError('Invalid execution clock or lease duration');
  database.exec(`CREATE TABLE IF NOT EXISTS video_breakdown_execution_leases (
    record_id TEXT PRIMARY KEY,
    analysis_run_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  const inFlight = new Map();
  const timestamp = () => {
    const value = Number(now());
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Invalid execution clock');
    return value;
  };
  const hasTable = table => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  const leaseFor = id => database.prepare('SELECT * FROM video_breakdown_execution_leases WHERE record_id=?').get(id);
  const requestCount = id => [...(inFlight.get(id)?.values() || [])].reduce((sum, count) => sum + count, 0);
  const isDeleted = id => (hasTable('record_lifecycle')
    && Boolean(database.prepare("SELECT 1 FROM record_lifecycle WHERE record_type='video_breakdown_record' AND record_id=?").get(id)))
    || (hasTable('deleted_video_breakdown_records')
      && Boolean(database.prepare('SELECT 1 FROM deleted_video_breakdown_records WHERE id=?').get(id)));

  function read(id, { allowDeleted = false } = {}) {
    if (typeof id !== 'string' || !id.trim() || id.length > 512) throw failure('拆解记录 ID 无效', 'BREAKDOWN_RECORD_INVALID', 400);
    if (!hasTable('video_breakdown_records')) throw failure('拆解记录存储尚不可用', 'BREAKDOWN_RECORD_STORAGE_UNAVAILABLE', 503);
    const row = database.prepare('SELECT * FROM video_breakdown_records WHERE id=?').get(id);
    if (!row) throw failure('拆解记录不存在', 'NOT_FOUND', 404);
    if (!allowDeleted && isDeleted(id)) throw failure('该拆解记录已删除，请创建新的解析', 'BREAKDOWN_RECORD_DELETED', 410);
    return {
      id: row.id, ownerUserId: row.owner_user_id, stableKey: row.stable_key,
      sourceName: row.source_name, sourceMimeType: row.source_mime_type, sourceByteSize: row.source_byte_size,
      facts: decode(row.facts_json, {}), transcript: row.transcript_text,
      segments: decode(row.segments_json, []), transcriptSegments: decode(row.transcript_segments_json, []),
      analysisStatus: row.analysis_status, analysisStage: row.analysis_stage,
      analysisErrorCode: row.analysis_error_code, analysisErrorMessage: row.analysis_error_message,
      asrRunId: row.asr_run_id, createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  function stateFor(record, time = timestamp()) {
    // Even an incorrectly or prematurely settled record must not expose files
    // to cleanup while a local request is still using them.
    if (requestCount(record.id)) return 'active';
    if (isDeleted(record.id)) return 'inactive';
    if (interrupted(record)) return 'interrupted';
    if (!pending(record)) return 'inactive';
    const lease = leaseFor(record.id);
    if (lease) return lease.expires_at > time ? 'active' : 'interrupted';
    const updated = Date.parse(record.updatedAt || record.createdAt || '');
    // Legacy clients cannot prove ownership. A short grace period protects
    // their just-created records without locking abandoned rows forever.
    return Number.isFinite(updated) && updated + leaseMs > time ? 'active' : 'interrupted';
  }

  function runtimeState(record) {
    const current = read(record?.id, { allowDeleted: true });
    return stateFor(current);
  }

  function capability(recordId, analysisRunId, token, { allowReleased = false } = {}) {
    const record = read(recordId);
    if (interrupted(record)) throw failure('此分析已中断，请显式创建新的拆解任务', BREAKDOWN_INTERRUPTED_CODE);
    if (!analysisRunId || runFor(record) !== analysisRunId) throw failure('分析任务已更新，旧执行者不能继续', 'BREAKDOWN_ANALYSIS_STALE');
    const lease = leaseFor(recordId);
    if (!lease || lease.analysis_run_id !== analysisRunId || !sameDigest(lease.token_hash, token)) {
      throw failure('分析执行凭据不匹配，请使用当前任务', 'BREAKDOWN_EXECUTION_REQUIRED');
    }
    if (!allowReleased && lease.expires_at === 0) throw failure('此分析执行凭据已释放', 'BREAKDOWN_EXECUTION_RELEASED');
    if (lease.expires_at > 0 && lease.expires_at <= timestamp() && !requestCount(recordId)) {
      reconcile(recordId);
      throw failure('分析执行租约已过期，不能恢复旧任务', BREAKDOWN_INTERRUPTED_CODE);
    }
    return { record, lease };
  }

  function renew(recordId, analysisRunId, token) {
    const expiresAt = timestamp() + leaseMs;
    database.prepare(`UPDATE video_breakdown_execution_leases SET expires_at=?
      WHERE record_id=? AND analysis_run_id=? AND token_hash=?`).run(expiresAt, recordId, analysisRunId, digest(token));
    return expiresAt;
  }

  function assertWritable(recordId, analysisRunId, token, { finalizing = false } = {}) {
    let record = read(recordId);
    if (pending(record) && stateFor(record) === 'interrupted') record = reconcile(recordId);
    const runId = String(analysisRunId || '').trim();
    const currentRun = runFor(record);
    const lease = leaseFor(recordId);
    const state = stateFor(record);
    // A completed, already-validated report may arrive just after the browser
    // lease expires (for example while the local API is restarting). Keep the
    // expired capability as a one-way archival proof: it cannot renew the
    // worker, call a model, revive a released token or authorize another run.
    if (finalizing && interrupted(record)) {
      if (runId !== currentRun) throw failure('分析任务已更新，旧执行者不能归档结果', 'BREAKDOWN_ANALYSIS_STALE');
      if (!lease || lease.analysis_run_id !== runId || !sameDigest(lease.token_hash, token)) {
        throw failure('分析执行凭据不匹配，不能归档过期任务', 'BREAKDOWN_EXECUTION_REQUIRED');
      }
      if (lease.expires_at === 0) throw failure('此分析执行凭据已释放', 'BREAKDOWN_EXECUTION_RELEASED');
      return record;
    }
    if (interrupted(record) && currentRun === runId) throw failure('此分析已中断，旧任务不能覆盖历史结果', BREAKDOWN_INTERRUPTED_CODE);
    if (state === 'active') {
      if (runId !== currentRun || lease && (lease.analysis_run_id !== runId || !sameDigest(lease.token_hash, token))) {
        throw failure('当前拆解任务仍在执行，不能接管或覆盖', 'RECORD_BUSY');
      }
      // Only a legacy record with no registered capability permits legacy
      // same-generation writes. A new generation must wait for its grace.
      if (!lease && requestCount(recordId)) throw failure('当前拆解请求仍在执行', 'RECORD_BUSY');
    } else if (lease && lease.analysis_run_id === runId && !sameDigest(lease.token_hash, token)) {
      throw failure('分析执行凭据不匹配', 'BREAKDOWN_EXECUTION_REQUIRED');
    }
    return record;
  }

  function register(record, token) {
    const current = read(record?.id);
    const requestedRun = runFor(record);
    const currentRun = runFor(current);
    if (requestedRun !== currentRun) throw failure('分析任务已更新', 'BREAKDOWN_ANALYSIS_STALE');
    if (interrupted(current)) throw failure('此分析已中断，请显式创建新的拆解任务', BREAKDOWN_INTERRUPTED_CODE);
    if (!normalizedToken(token)) {
      if (token != null && token !== '') throw failure('分析执行凭据无效', 'BREAKDOWN_EXECUTION_REQUIRED', 400);
      return { state: stateFor(current) };
    }
    const existing = leaseFor(current.id);
    if (!pending(current)) {
      if (existing) {
        if (existing.analysis_run_id !== currentRun || !sameDigest(existing.token_hash, token)) {
          const code = existing.expires_at > timestamp() || requestCount(current.id) ? 'RECORD_BUSY' : 'BREAKDOWN_EXECUTION_REQUIRED';
          throw failure(code === 'RECORD_BUSY' ? '当前拆解任务仍在执行，不能接管' : '分析执行凭据不匹配', code);
        }
        database.prepare('DELETE FROM video_breakdown_execution_leases WHERE record_id=?').run(current.id);
      }
      return { state: stateFor(current) };
    }
    const liveExisting = existing && (existing.expires_at > timestamp() || requestCount(current.id));
    if (liveExisting && (existing.analysis_run_id !== currentRun || !sameDigest(existing.token_hash, token))) {
      throw failure('当前拆解任务仍在执行，不能接管', 'RECORD_BUSY');
    }
    if (existing?.analysis_run_id === currentRun && !sameDigest(existing.token_hash, token)) {
      throw failure('分析执行凭据不匹配', 'BREAKDOWN_EXECUTION_REQUIRED');
    }
    if (existing?.analysis_run_id === currentRun && existing.expires_at === 0 && pending(current)) {
      throw failure('此分析执行凭据已释放，请显式创建新的任务', 'BREAKDOWN_EXECUTION_RELEASED');
    }
    if (existing?.analysis_run_id === currentRun && existing.expires_at > 0
      && existing.expires_at <= timestamp() && !requestCount(current.id)) {
      reconcile(current.id);
      throw failure('分析执行租约已过期，不能重新注册旧任务', BREAKDOWN_INTERRUPTED_CODE);
    }
    if (!existing && pending(current) && stateFor(current) === 'interrupted') {
      reconcile(current.id);
      throw failure('此分析没有存活的执行者，请显式创建新的任务', BREAKDOWN_INTERRUPTED_CODE);
    }
    if (!currentRun || currentRun.length > 160) throw failure('分析任务 ID 无效', 'BREAKDOWN_ANALYSIS_STALE', 400);
    const expiresAt = timestamp() + leaseMs;
    database.prepare(`INSERT INTO video_breakdown_execution_leases (record_id,analysis_run_id,token_hash,expires_at)
      VALUES (?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET analysis_run_id=excluded.analysis_run_id,
      token_hash=excluded.token_hash,expires_at=excluded.expires_at`).run(current.id, currentRun, digest(token), expiresAt);
    return { state: 'active', expiresAt };
  }

  function heartbeat(recordId, analysisRunId, token) {
    const { record } = capability(recordId, analysisRunId, token);
    if (!pending(record)) return release(recordId, analysisRunId, token);
    return { state: 'active', expiresAt: renew(recordId, analysisRunId, token) };
  }

  async function track(recordId, analysisRunId, token, operation) {
    if (typeof operation !== 'function') throw new TypeError('An execution operation is required');
    const { record } = capability(recordId, analysisRunId, token);
    if (!pending(record)) throw failure('分析已结束，不能继续调用模型', 'BREAKDOWN_ANALYSIS_STALE');
    renew(recordId, analysisRunId, token);
    const counts = inFlight.get(recordId) || new Map();
    inFlight.set(recordId, counts);
    counts.set(analysisRunId, (counts.get(analysisRunId) || 0) + 1);
    try { return await operation(); }
    finally {
      const count = (counts.get(analysisRunId) || 1) - 1;
      if (count) counts.set(analysisRunId, count); else counts.delete(analysisRunId);
      if (!counts.size) inFlight.delete(recordId);
      // Long requests can outlive a lease. Leave enough time for the browser
      // to archive the response, without replacing another generation's lease.
      try {
        const current = read(recordId);
        const lease = leaseFor(recordId);
        if (pending(current) && !interrupted(current) && runFor(current) === analysisRunId
          && lease?.analysis_run_id === analysisRunId && lease.expires_at > 0 && sameDigest(lease.token_hash, token)) renew(recordId, analysisRunId, token);
      } catch { /* Failure to renew never masks an upstream result or error. */ }
    }
  }

  function release(recordId, analysisRunId, token) {
    const { record, lease } = capability(recordId, analysisRunId, token, { allowReleased: true });
    if (pending(record)) {
      // Keep a capability tombstone so a recently released task cannot regain
      // protection from the grace intended only for unregistered legacy rows.
      database.prepare('UPDATE video_breakdown_execution_leases SET expires_at=0 WHERE record_id=? AND analysis_run_id=? AND token_hash=?')
        .run(recordId, analysisRunId, lease.token_hash);
    } else {
      database.prepare('DELETE FROM video_breakdown_execution_leases WHERE record_id=? AND analysis_run_id=? AND token_hash=?')
        .run(recordId, analysisRunId, lease.token_hash);
    }
    return { state: stateFor(record) };
  }

  function reconcile(id) {
    const record = read(id, { allowDeleted: true });
    if (isDeleted(id) || !pending(record) || stateFor(record) === 'active') return record;
    // Change lifecycle columns only. Existing evidence, transcript, report,
    // ASR child and source metadata are deliberately left byte-for-byte intact.
    database.prepare(`UPDATE video_breakdown_records SET analysis_status='failed',analysis_stage='failed',
      analysis_error_code=?,analysis_error_message=?,updated_at=? WHERE id=?`)
      .run(BREAKDOWN_INTERRUPTED_CODE, INTERRUPTED_MESSAGE, new Date(timestamp()).toISOString(), id);
    // Keep automatic expiry and explicit release distinguishable across
    // history reads and restarts. Only a positive expired timestamp can
    // authorize finalization; expires_at=0 remains a durable revocation marker
    // that also prevents the separate server-owned archive restore path.
    return read(id);
  }

  return { register, heartbeat, track, reconcile, runtimeState, release, assertWritable };
}
