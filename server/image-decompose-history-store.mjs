import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRecordLifecycleStore, liveRecordPredicate } from "./record-lifecycle-store.mjs";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_ARCHIVE_BYTES = 24 * 1024 * 1024;
const fail = (message, statusCode = 400, code = "IMAGE_DECOMPOSE_HISTORY_INVALID") => Object.assign(new Error(message), { statusCode, code });
const cleanText = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

export function imageDecomposeHistoryId(value) {
  if (typeof value !== "string" || !UUID.test(value)) throw fail("图像拆解记录编号无效");
  return value.toLowerCase();
}

function normalizeSource(value) {
  const width = Number(value?.width);
  const height = Number(value?.height);
  const size = Number(value?.size);
  if (!Number.isInteger(width) || width < 1 || width > 100000
    || !Number.isInteger(height) || height < 1 || height > 100000
    || !Number.isFinite(size) || size < 0 || size > 20 * 1024 * 1024) {
    throw fail("原图尺寸或文件大小无效");
  }
  return {
    name: cleanText(value?.name, 240) || "未命名图片",
    type: cleanText(value?.type, 80) || "image/jpeg",
    size,
    width,
    height,
  };
}

function decodePreview(value) {
  const match = typeof value === "string" && value.match(/^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i);
  if (!match || value.length > MAX_ARCHIVE_BYTES * 1.4) throw fail("图像预览数据无效");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > MAX_ARCHIVE_BYTES) throw fail("图像预览超出本地归档上限", 413);
  const format = match[1].toLowerCase();
  const valid = format === "png"
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : format === "jpeg"
      ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid) throw fail("图像预览内容无效");
  return { bytes, extension: format === "jpeg" ? "jpg" : format, mimeType: `image/${format}` };
}

export function createImageDecomposeHistoryStore({ dataDirectory, databasePath = path.join(dataDirectory, "whaleops.db") }) {
  const directory = path.join(dataDirectory, "image-decompose-inputs");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(databasePath);
  fs.chmodSync(databasePath, 0o600);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS image_decompose_records (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL,
      record_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_image_decompose_records_owner_created
      ON image_decompose_records(owner_user_id, created_at DESC, id DESC);
  `);

  const lifecycle = createRecordLifecycleStore({ database, dataDirectory });
  const unpack = row => row ? JSON.parse(row.record_json) : null;
  const get = id => {
    const row = database.prepare("SELECT record_json FROM image_decompose_records WHERE id = ?").get(id);
    const record = unpack(row);
    return record?.status === "deleted" ? null : record;
  };
  const requireOwner = (id, ownerUserId) => {
    const record = get(id);
    if (!record) throw fail("图像拆解记录不存在", 404, "NOT_FOUND");
    if (lifecycle.isDeleted("image_prompt_record", id)) throw fail("图像拆解记录已删除，请重新创建", 410, "RECORD_DELETED");
    if (record.ownerUserId !== ownerUserId) throw fail("无权读取或修改其他用户的图像拆解记录", 403, "OWNER_REQUIRED");
    return record;
  };
  const publicRecord = (record, { summary = false } = {}) => {
    if (!record) return null;
    const { sourceMedia, result, ...rest } = record;
    return {
      ...rest,
      source: { ...record.source, url: `/api/image-decompose/records/${record.id}/source` },
      ...(summary ? { summary: result?.summary || "" } : { result }),
    };
  };

  return {
    directory,
    get,
    requireOwner,
    publicRecord,
    createCompleted({ id: rawId, ownerUserId, source: rawSource, previewDataUrl, input, result }) {
      const id = imageDecomposeHistoryId(rawId || crypto.randomUUID());
      if (!ownerUserId) throw fail("缺少图像拆解记录归属");
      if (!result || typeof result !== "object" || Array.isArray(result)) throw fail("图像拆解结果无效");
      if (get(id)) return requireOwner(id, ownerUserId);
      const source = normalizeSource(rawSource);
      const preview = decodePreview(previewDataUrl);
      const localFile = `${id}.${preview.extension}`;
      const filePath = path.join(directory, localFile);
      const now = new Date().toISOString();
      const record = {
        id,
        ownerUserId,
        createdAt: now,
        updatedAt: now,
        status: "completed",
        source,
        sourceMedia: { localFile, mimeType: preview.mimeType, byteSize: preview.bytes.length },
        input: {
          clientTaskId: cleanText(input?.clientTaskId, 160),
          analysisType: cleanText(input?.analysisType, 80) || "auto",
          depth: cleanText(input?.depth, 80) || "fast",
          visionModel: cleanText(input?.visionModel, 160),
          textModel: cleanText(input?.textModel, 160),
          sliceCount: Math.max(0, Math.min(100, Math.floor(Number(input?.sliceCount) || 0))),
        },
        result,
      };
      try {
        fs.writeFileSync(filePath, preview.bytes, { mode: 0o600, flag: "wx" });
        database.prepare("INSERT INTO image_decompose_records (id, owner_user_id, created_at, updated_at, status, record_json) VALUES (?, ?, ?, ?, ?, ?)")
          .run(id, ownerUserId, now, now, record.status, JSON.stringify(record));
        return record;
      } catch (error) {
        try { fs.unlinkSync(filePath); } catch {}
        throw error;
      }
    },
    list(ownerUserId = null, { limit = 200, offset = 0 } = {}) {
      const count = Math.max(1, Math.min(500, Math.floor(Number(limit) || 200)));
      const skip = Math.max(0, Math.floor(Number(offset) || 0));
      return database.prepare(`SELECT record_json FROM image_decompose_records WHERE (? IS NULL OR owner_user_id = ?) AND status != 'deleted' AND ${liveRecordPredicate("'image_prompt_record'", "id")} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(ownerUserId, ownerUserId, count, skip)
        .map(row => publicRecord(unpack(row), { summary: true }));
    },
    remove(id, ownerUserId, options = {}) {
      const record = requireOwner(id, ownerUserId);
      return { ...record, ...lifecycle.remove("image_prompt_record", id, options) };
    },
    close() { database.close(); },
  };
}
