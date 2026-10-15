import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRecordLifecycleStore, liveRecordPredicate } from "./record-lifecycle-store.mjs";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_FRAME_BYTES = 48 * 1024 * 1024;
const error = (message, statusCode = 400, code = "SHOT_HISTORY_INVALID") => Object.assign(new Error(message), { statusCode, code });
const text = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

export function safeShotHistoryError(value) {
  return text(value, 4000)
    .replace(/https?:\/\/[^\s"<>]+/gi, "[服务地址]")
    .replace(/data:[^\s]+/gi, "[媒体数据]")
    .replace(/\b(?:Bearer\s+[^\s]+|sk-[a-z0-9_-]+)/gi, "[已隐藏]")
    .replace(/((?:api[_ -]?key|token|authorization|cookie|password|secret)\s*[:=]\s*)[^\s,;]+/gi, "$1[已隐藏]")
    .slice(0, 1000);
}

export function shotHistoryId(value) {
  const id = value || crypto.randomUUID();
  if (typeof id !== "string" || !UUID.test(id)) throw error("识别记录编号无效");
  return id.toLowerCase();
}

export function shotHistorySource(value) {
  const duration = Number(value?.duration);
  const width = Number(value?.width);
  const height = Number(value?.height);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 3600
    || !Number.isInteger(width) || width < 1 || width > 32768
    || !Number.isInteger(height) || height < 1 || height > 32768) {
    throw error("原视频时长或尺寸无效");
  }
  return { name: text(value?.name, 240) || "原视频", duration, width, height };
}

function decodeFrame(value) {
  const match = typeof value === "string" && value.match(/^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i);
  if (!match || value.length > MAX_FRAME_BYTES) throw error("镜头关键帧格式无效");
  const bytes = Buffer.from(match[2], "base64");
  const format = match[1].toLowerCase();
  const valid = format === "png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : format === "jpeg" ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid) throw error("镜头关键帧内容无效");
  return { bytes, extension: format === "jpeg" ? "jpg" : format, mimeType: `image/${format}` };
}

export function createShotHistoryStore({ dataDirectory, databasePath = path.join(dataDirectory, "whaleops.db") }) {
  // Reserve bounded slots before paid work so a failed final database write
  // never forces eviction of an already-paid result to admit another request.
  const activeAnalyses = new Map();
  const pendingSaves = new Map();
  const directory = path.join(dataDirectory, "shot-timeline-inputs");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(databasePath);
  fs.chmodSync(databasePath, 0o600);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS shot_timeline_records (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      source_json TEXT NOT NULL,
      record_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_shot_timeline_records_created
      ON shot_timeline_records(created_at DESC, id DESC);
  `);

  const lifecycle = createRecordLifecycleStore({ database, dataDirectory });
  const rowFor = id => database.prepare("SELECT * FROM shot_timeline_records WHERE id = ?").get(id);
  const unpack = row => row ? JSON.parse(row.record_json) : null;
  const get = id => { const row = rowFor(id); return row?.status === "deleted" ? null : unpack(row); };
  const requireOwner = (id, ownerUserId) => {
    const record = get(id);
    if (!record) throw error("识别记录不存在", 404, "NOT_FOUND");
    if (lifecycle.isDeleted("video_prompt_record", id)) throw error("识别记录已删除，请重新创建", 410, "RECORD_DELETED");
    // Administrator history access is also read-only for records owned by others.
    if (record.ownerUserId !== ownerUserId) throw error("无权修改其他用户的识别记录", 403, "OWNER_REQUIRED");
    return record;
  };
  const save = record => {
    const next = { ...record, updatedAt: new Date().toISOString() };
    database.prepare("UPDATE shot_timeline_records SET status = ?, updated_at = ?, record_json = ? WHERE id = ?")
      .run(next.status, next.updatedAt, JSON.stringify(next), next.id);
    return next;
  };
  // A process restart cannot establish the outcome of interrupted upstream calls.
  // Record that uncertainty once; merely reading history never resumes a call.
  for (const row of database.prepare("SELECT * FROM shot_timeline_records WHERE status = 'analyzing'").all()) {
    save({ ...unpack(row), status: "failed", errorMessage: "服务已重启，识别被中断；部分模型调用可能已完成并计费。请查看已保存证据后再决定是否重试。" });
  }

  const publicRecord = record => {
    if (!record) return null;
    const { sourceMedia, frameMedia, ...rest } = record;
    const pending = pendingSaves.get(record.id);
    return {
      ...rest,
      ...(pending ? { status: "failed", analysis: pending.analysis, prompt: pending.analysis.replicaPrompt || "", archiveError: pending.archiveError } : {}),
      source: { ...record.source, url: `/api/shot-timeline/records/${record.id}/source` },
      shots: record.shots.map(shot => ({ ...shot, frame: `/api/shot-timeline/records/${record.id}/frames/${encodeURIComponent(shot.id)}` })),
    };
  };

  return {
    directory,
    get,
    requireOwner,
    publicRecord,
    remove(id, ownerUserId, options = {}) {
      const record = get(id);
      if (!record) throw error("识别记录不存在", 404, "NOT_FOUND");
      if (record.ownerUserId !== ownerUserId) throw error("无权修改识别记录", 403, "OWNER_REQUIRED");
      if (record.status === "analyzing" || activeAnalyses.has(id)) throw error("识别处理中，暂不能删除记录", 409);
      const result = lifecycle.remove("video_prompt_record", id, options);
      pendingSaves.delete(id);
      return { ...record, ...result };
    },
    pendingResult(id) { return pendingSaves.get(id) || null; },
    list({ limit = 200, offset = 0 } = {}) {
      const count = Math.max(1, Math.min(500, Math.floor(Number(limit) || 200)));
      const skip = Math.max(0, Math.floor(Number(offset) || 0));
      return database.prepare(`SELECT record_json FROM shot_timeline_records WHERE status != 'deleted' AND ${liveRecordPredicate("'video_prompt_record'", "id")} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(count, skip).map(row => {
        const record = publicRecord(unpack(row));
        const { analysis, shots, transcript, transcriptSegments, prompt, ...summary } = record;
        return { ...summary, thumbnailUrl: shots[0]?.frame || "", frameCount: shots.length, sectionCount: analysis?.sections?.length || 0, model: analysis?.model || "" };
      });
    },
    async archiveSource({ id: rawId, ownerUserId, source: rawSource, media }) {
      const id = shotHistoryId(rawId);
      const source = shotHistorySource(rawSource);
      if (!ownerUserId) throw error("缺少识别记录归属");
      const filePath = path.join(directory, path.basename(media.localFile));
      const hash = crypto.createHash("sha256");
      for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
      const fingerprint = hash.digest("hex");
      const existing = rowFor(id);
      if (existing) {
        requireOwner(id, ownerUserId);
        if (existing.source_hash !== fingerprint || existing.source_json !== JSON.stringify(source)) {
          throw error("记录编号已用于另一份视频，请重新创建识别记录", 409, "SHOT_HISTORY_SOURCE_CONFLICT");
        }
        return { record: unpack(existing), duplicate: true };
      }
      const now = new Date().toISOString();
      const record = {
        id, ownerUserId, createdAt: now, updatedAt: now, status: "pending", source,
        sourceMedia: { localFile: path.basename(media.localFile), mimeType: media.mimeType, byteSize: media.byteSize },
        frameMedia: {}, analysis: null, shots: [], transcript: "", transcriptSegments: [],
        transcriptionRunId: "", warning: "", scanRate: 0, errorMessage: "", prompt: "",
      };
      database.prepare("INSERT INTO shot_timeline_records (id, owner_user_id, created_at, updated_at, status, source_hash, source_json, record_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, ownerUserId, now, now, record.status, fingerprint, JSON.stringify(source), JSON.stringify(record));
      return { record, duplicate: false };
    },
    beginAnalysis(id, ownerUserId, input) {
      const record = requireOwner(id, ownerUserId);
      if (record.status === "completed") return { record, completed: true };
      if (record.status === "analyzing") throw error("该记录正在识别，请稍后查看历史结果", 409, "SHOT_HISTORY_ANALYZING");
      if (activeAnalyses.size >= 32) throw error("当前识别或待保存任务较多，请先保存已有结果后重试", 503, "SHOT_HISTORY_BUSY");
      if (input.workflowType && input.workflowType !== "shot-timeline") throw error("识别记录不能用于其他制作流程");
      if (Math.abs(Number(input.duration) - record.source.duration) > .05
        || Number(input.width) !== record.source.width || Number(input.height) !== record.source.height) throw error("识别尺寸或时长与归档原视频不一致");
      if (!Array.isArray(input.shots) || !input.shots.length || input.shots.length > 120) throw error("识别镜头数量应为 1–120 个");
      let frameBytes = 0;
      const ids = new Set();
      const prepared = input.shots.map((shot, index) => {
        const shotId = text(shot?.id, 80);
        const start = Number(shot?.start);
        const end = Number(shot?.end);
        if (!/^[a-z0-9_-]{1,80}$/i.test(shotId) || ids.has(shotId)
          || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > record.source.duration + .05) throw error("镜头编号或时间范围无效");
        ids.add(shotId);
        frameBytes += Buffer.byteLength(typeof shot.frame === "string" ? shot.frame : "", "utf8");
        if (frameBytes > MAX_FRAME_BYTES) throw error("镜头关键帧总量超过 48MB", 413, "SHOT_FRAMES_TOO_LARGE");
        const frame = decodeFrame(shot.frame);
        const time = Number(shot.time);
        return {
          frame,
          shot: { id: shotId, index: index + 1, start, end, time: Number.isFinite(time) && time >= start && time <= end ? time : (start + end) / 2, text: text(shot.transcript ?? shot.text, 3000), transcript: text(shot.transcript ?? shot.text, 3000) },
        };
      });
      const segments = (Array.isArray(input.transcriptSegments) ? input.transcriptSegments : []).slice(0, 3000).map(segment => ({
        start: Number(segment?.start), end: Number(segment?.end), text: text(segment?.text, 3000),
      })).filter(segment => Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.start >= 0 && segment.end > segment.start && segment.end <= record.source.duration + .05 && segment.text);
      if (segments.reduce((size, segment) => size + segment.text.length, 0) > 60000) throw error("语音时间码内容过长");
      const frameMedia = Object.create(null);
      try {
        for (const item of prepared) {
          const localFile = `${id}-${crypto.randomUUID()}.${item.frame.extension}`;
          fs.writeFileSync(path.join(directory, localFile), item.frame.bytes, { mode: 0o600, flag: "wx" });
          frameMedia[item.shot.id] = { localFile, mimeType: item.frame.mimeType };
        }
        const next = save({
          ...record, status: "analyzing", shots: prepared.map(item => item.shot), frameMedia,
          transcript: text(input.transcript, 30000), transcriptSegments: segments,
          transcriptionRunId: text(input.transcriptionRunId, 120), warning: safeShotHistoryError(input.warning),
          scanRate: Math.max(0, Math.min(60, Number(input.scanRate) || 0)), errorMessage: "",
        });
        for (const media of Object.values(record.frameMedia)) {
          try { fs.unlinkSync(path.join(directory, path.basename(media.localFile))); } catch {}
        }
        activeAnalyses.set(id, next);
        return { record: next, completed: false };
      } catch (failure) {
        for (const media of Object.values(frameMedia)) {
          try { fs.unlinkSync(path.join(directory, media.localFile)); } catch {}
        }
        throw failure;
      }
    },
    complete(id, ownerUserId, analysis) {
      const active = activeAnalyses.get(id);
      if (active?.ownerUserId === ownerUserId) {
        pendingSaves.set(id, { analysis, archiveError: "识别已完成，但保存失败；请重试保存，不会重复调用模型。" });
      }
      const record = requireOwner(id, ownerUserId);
      if (record.status === "completed") return record;
      if (record.status !== "analyzing") throw error("识别记录状态不允许保存分析结果", 409);
      pendingSaves.set(id, { analysis, archiveError: "识别已完成，但保存失败；请重试保存，不会重复调用模型。" });
      const next = save({ ...record, status: "completed", analysis, prompt: analysis.replicaPrompt || "", errorMessage: "" });
      pendingSaves.delete(id);
      activeAnalyses.delete(id);
      return next;
    },
    fail(id, ownerUserId, message, { pendingOnly = false, warning = "" } = {}) {
      const record = requireOwner(id, ownerUserId);
      if (record.status === "completed" || (pendingOnly && record.status !== "pending")) return record;
      activeAnalyses.delete(id);
      return save({ ...record, status: "failed", errorMessage: safeShotHistoryError(message) || "识别失败，请重试", warning: safeShotHistoryError(warning) || record.warning });
    },
    close() { database.close(); },
  };
}
