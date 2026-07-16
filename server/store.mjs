import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = process.env.YINGYAN_DATA_DIR || path.join(projectRoot, ".data");
const assetsDirectory = path.join(dataDirectory, "assets");
const referencesDirectory = path.join(dataDirectory, "references");

fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(assetsDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(referencesDirectory, { recursive: true, mode: 0o700 });

const databasePath = path.join(dataDirectory, "yingyan.db");
const database = new DatabaseSync(databasePath);
fs.chmodSync(databasePath, 0o600);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS provider_configs (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT '',
    default_model TEXT NOT NULL,
    api_key_cipher TEXT,
    api_key_iv TEXT,
    api_key_tag TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    system_prompt TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_runs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    request_json TEXT,
    parameters_json TEXT NOT NULL,
    response_json TEXT,
    usage_json TEXT,
    latency_ms INTEGER,
    request_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS image_runs (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    mode TEXT NOT NULL,
    protocol TEXT NOT NULL,
    input_images_json TEXT NOT NULL DEFAULT '[]',
    request_json TEXT,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    response_json TEXT,
    result_images_json TEXT NOT NULL DEFAULT '[]',
    usage_json TEXT,
    latency_ms INTEGER,
    request_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_image_runs_created_at
  ON image_runs(created_at DESC);

  CREATE TABLE IF NOT EXISTS video_runs (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL,
    mode TEXT NOT NULL,
    region TEXT NOT NULL,
    task_id TEXT NOT NULL,
    task_status TEXT NOT NULL,
    input_media_json TEXT NOT NULL DEFAULT '[]',
    request_json TEXT,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    response_json TEXT,
    video_url TEXT,
    usage_json TEXT,
    latency_ms INTEGER,
    request_id TEXT,
    create_endpoint TEXT NOT NULL,
    query_endpoint TEXT NOT NULL,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_video_runs_created_at
  ON video_runs(created_at DESC);

  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
    source_run_id TEXT NOT NULL,
    source_index INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    media_url TEXT NOT NULL,
    local_file TEXT,
    mime_type TEXT,
    byte_size INTEGER,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(kind, source_run_id, source_index)
  );

  CREATE INDEX IF NOT EXISTS idx_assets_created_at
  ON assets(created_at DESC);

  CREATE TABLE IF NOT EXISTS deleted_assets (
    kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
    source_run_id TEXT NOT NULL,
    source_index INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (kind, source_run_id, source_index)
  );

  PRAGMA optimize;
`);

const modelRunColumns = database.prepare("PRAGMA table_info(model_runs)").all();
if (!modelRunColumns.some((column) => column.name === "request_json")) {
  database.exec("ALTER TABLE model_runs ADD COLUMN request_json TEXT");
}
const conversationColumns = database.prepare("PRAGMA table_info(conversations)").all();
if (!conversationColumns.some((column) => column.name === "system_prompt")) {
  database.exec("ALTER TABLE conversations ADD COLUMN system_prompt TEXT NOT NULL DEFAULT ''");
}

const secretPath = path.join(dataDirectory, "local-secret.key");

function getEncryptionKey() {
  if (fs.existsSync(secretPath)) return fs.readFileSync(secretPath);
  const key = crypto.randomBytes(32);
  fs.writeFileSync(secretPath, key, { mode: 0o600, flag: "wx" });
  return key;
}

function encrypt(value) {
  if (!value) return { cipher: null, iv: null, tag: null };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    cipher: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

function decrypt(row) {
  if (!row?.api_key_cipher) return "";
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(row.api_key_iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(row.api_key_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.api_key_cipher, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function providerRow() {
  return database.prepare("SELECT * FROM provider_configs WHERE id = 1").get();
}

export function getProvider({ includeSecret = false } = {}) {
  const row = providerRow();
  if (!row) {
    return {
      name: "阿里云百炼",
      baseUrl: "https://ws-oqhnp6f6zytzcq63.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      workspaceId: "ws-oqhnp6f6zytzcq63",
      defaultModel: "qwen3.8-flash",
      hasApiKey: false,
      updatedAt: null,
      ...(includeSecret ? { apiKey: "" } : {}),
    };
  }

  return {
    name: row.name,
    baseUrl: row.base_url,
    workspaceId: row.workspace_id,
    defaultModel: row.default_model,
    hasApiKey: Boolean(row.api_key_cipher),
    updatedAt: row.updated_at,
    ...(includeSecret ? { apiKey: decrypt(row) } : {}),
  };
}

export function saveProvider(input) {
  const current = getProvider({ includeSecret: true });
  const apiKey = typeof input.apiKey === "string" && input.apiKey.trim()
    ? input.apiKey.trim()
    : current.apiKey;
  const encrypted = encrypt(apiKey);
  const updatedAt = new Date().toISOString();

  database.prepare(`
    INSERT INTO provider_configs (
      id, name, base_url, workspace_id, default_model,
      api_key_cipher, api_key_iv, api_key_tag, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      base_url = excluded.base_url,
      workspace_id = excluded.workspace_id,
      default_model = excluded.default_model,
      api_key_cipher = excluded.api_key_cipher,
      api_key_iv = excluded.api_key_iv,
      api_key_tag = excluded.api_key_tag,
      updated_at = excluded.updated_at
  `).run(
    input.name?.trim() || current.name,
    (input.baseUrl?.trim() || current.baseUrl).replace(/\/$/, ""),
    input.workspaceId?.trim() ?? current.workspaceId,
    input.defaultModel?.trim() || current.defaultModel,
    encrypted.cipher,
    encrypted.iv,
    encrypted.tag,
    updatedAt,
  );

  return getProvider();
}

export function listConversations() {
  return database.prepare(`
    SELECT c.id, c.title, c.model, c.created_at AS createdAt, c.updated_at AS updatedAt,
           COUNT(m.id) AS messageCount
    FROM conversations c
    LEFT JOIN messages m ON m.conversation_id = c.id
    GROUP BY c.id
    ORDER BY c.updated_at DESC
    LIMIT 50
  `).all();
}

export function getConversation(id) {
  const conversation = database.prepare(`
    SELECT id, title, model, system_prompt AS systemPrompt,
           created_at AS createdAt, updated_at AS updatedAt
    FROM conversations WHERE id = ?
  `).get(id);
  if (!conversation) return null;
  const messages = database.prepare(`
    SELECT id, role, content, attachments_json AS attachmentsJson, created_at AS createdAt
    FROM messages WHERE conversation_id = ? ORDER BY created_at ASC
  `).all(id).map(({ attachmentsJson, ...message }) => ({
    ...message,
    attachments: JSON.parse(attachmentsJson || "[]"),
  }));
  const runs = database.prepare(`
    SELECT id, model, request_json AS requestJson, parameters_json AS parametersJson,
           response_json AS responseJson, usage_json AS usageJson,
           latency_ms AS latencyMs, request_id AS requestId, created_at AS createdAt
    FROM model_runs WHERE conversation_id = ? ORDER BY created_at ASC
  `).all(id).map(({ requestJson, parametersJson, responseJson, usageJson, ...run }) => ({
    ...run,
    request: requestJson ? JSON.parse(requestJson) : null,
    parameters: JSON.parse(parametersJson || "{}"),
    response: responseJson ? JSON.parse(responseJson) : null,
    usage: usageJson ? JSON.parse(usageJson) : null,
  }));
  return { ...conversation, messages, runs };
}

export function saveExchange({ conversationId, title, model, systemPrompt = "", prompt, attachments, answer, request = null, parameters = {}, response = null, usage = null, latencyMs = null, requestId = null }) {
  const id = conversationId || crypto.randomUUID();
  const now = new Date().toISOString();
  const exists = database.prepare("SELECT id FROM conversations WHERE id = ?").get(id);

  if (exists) {
    database.prepare("UPDATE conversations SET model = ?, system_prompt = ?, updated_at = ? WHERE id = ?")
      .run(model, systemPrompt, now, id);
  } else {
    database.prepare(`
      INSERT INTO conversations (id, title, model, system_prompt, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, title, model, systemPrompt, now, now);
  }

  const insertMessage = database.prepare(`
    INSERT INTO messages (id, conversation_id, role, content, attachments_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertMessage.run(crypto.randomUUID(), id, "user", prompt, JSON.stringify(attachments || []), now);
  insertMessage.run(crypto.randomUUID(), id, "assistant", answer, "[]", new Date(Date.now() + 1).toISOString());
  database.prepare(`
    INSERT INTO model_runs (
      id, conversation_id, model, request_json, parameters_json, response_json, usage_json,
      latency_ms, request_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    id,
    model,
    request ? JSON.stringify(request) : null,
    JSON.stringify(parameters),
    response ? JSON.stringify(response) : null,
    usage ? JSON.stringify(usage) : null,
    latencyMs,
    requestId,
    now,
  );
  return getConversation(id);
}

export function deleteConversation(id) {
  return database.prepare("DELETE FROM conversations WHERE id = ?").run(id).changes > 0;
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function mapImageRun(row) {
  if (!row) return null;
  const {
    inputImagesJson,
    requestJson,
    parametersJson,
    responseJson,
    resultImagesJson,
    usageJson,
    ...run
  } = row;
  return {
    ...run,
    inputImages: parseJson(inputImagesJson, []),
    request: parseJson(requestJson, null),
    parameters: parseJson(parametersJson, {}),
    response: parseJson(responseJson, null),
    resultImages: parseJson(resultImagesJson, []),
    usage: parseJson(usageJson, null),
  };
}

export function listImageRuns() {
  return database.prepare(`
    SELECT id, prompt, model, mode, protocol,
           result_images_json AS resultImagesJson,
           usage_json AS usageJson,
           latency_ms AS latencyMs,
           request_id AS requestId,
           created_at AS createdAt
    FROM image_runs
    ORDER BY created_at DESC
    LIMIT 50
  `).all().map((row) => {
    const resultImages = parseJson(row.resultImagesJson, []);
    return {
      id: row.id,
      prompt: row.prompt,
      model: row.model,
      mode: row.mode,
      protocol: row.protocol,
      previewImage: resultImages[0] || null,
      resultImages,
      imageCount: resultImages.length,
      usage: parseJson(row.usageJson, null),
      latencyMs: row.latencyMs,
      requestId: row.requestId,
      createdAt: row.createdAt,
    };
  });
}

export function getImageRun(id) {
  return mapImageRun(database.prepare(`
    SELECT id, prompt, model, mode, protocol,
           input_images_json AS inputImagesJson,
           request_json AS requestJson,
           parameters_json AS parametersJson,
           response_json AS responseJson,
           result_images_json AS resultImagesJson,
           usage_json AS usageJson,
           latency_ms AS latencyMs,
           request_id AS requestId,
           created_at AS createdAt
    FROM image_runs
    WHERE id = ?
  `).get(id));
}

export function saveImageRun({
  id = crypto.randomUUID(),
  prompt,
  model,
  mode,
  protocol,
  inputImages = [],
  request = null,
  parameters = {},
  response = null,
  resultImages = [],
  usage = null,
  latencyMs = null,
  requestId = null,
}) {
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO image_runs (
      id, prompt, model, mode, protocol, input_images_json, request_json,
      parameters_json, response_json, result_images_json, usage_json,
      latency_ms, request_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    prompt,
    model,
    mode,
    protocol,
    JSON.stringify(inputImages),
    request ? JSON.stringify(request) : null,
    JSON.stringify(parameters),
    response ? JSON.stringify(response) : null,
    JSON.stringify(resultImages),
    usage ? JSON.stringify(usage) : null,
    latencyMs,
    requestId,
    createdAt,
  );
  const run = getImageRun(id);
  syncImageAssets(run);
  return run;
}

export function deleteImageRun(id) {
  const run = getImageRun(id);
  const deleted = database.prepare("DELETE FROM image_runs WHERE id = ?").run(id).changes > 0;
  if (deleted) {
    for (const reference of run?.inputImages || []) {
      if (!reference.localFile) continue;
      const filePath = path.join(referencesDirectory, path.basename(reference.localFile));
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (error) {
        console.warn(`[reference] local file cleanup: ${error.message}`);
      }
    }
  }
  return deleted;
}

function mapVideoRun(row) {
  if (!row) return null;
  const {
    inputMediaJson,
    requestJson,
    parametersJson,
    responseJson,
    usageJson,
    ...run
  } = row;
  return {
    ...run,
    inputMedia: parseJson(inputMediaJson, []),
    request: parseJson(requestJson, null),
    parameters: parseJson(parametersJson, {}),
    response: parseJson(responseJson, null),
    usage: parseJson(usageJson, null),
  };
}

const VIDEO_RUN_COLUMNS = `
  id, prompt, model, mode, region,
  task_id AS taskId, task_status AS taskStatus,
  input_media_json AS inputMediaJson,
  request_json AS requestJson,
  parameters_json AS parametersJson,
  response_json AS responseJson,
  video_url AS videoUrl,
  usage_json AS usageJson,
  latency_ms AS latencyMs,
  request_id AS requestId,
  create_endpoint AS createEndpoint,
  query_endpoint AS queryEndpoint,
  error_code AS errorCode,
  error_message AS errorMessage,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

export function listVideoRuns() {
  return database.prepare(`
    SELECT ${VIDEO_RUN_COLUMNS}
    FROM video_runs
    ORDER BY created_at DESC
    LIMIT 50
  `).all().map(mapVideoRun);
}

export function getVideoRun(id) {
  return mapVideoRun(database.prepare(`
    SELECT ${VIDEO_RUN_COLUMNS}
    FROM video_runs
    WHERE id = ?
  `).get(id));
}

export function saveVideoRun({
  prompt = "",
  model,
  mode,
  region,
  taskId,
  taskStatus,
  inputMedia = [],
  request = null,
  parameters = {},
  response = null,
  videoUrl = null,
  usage = null,
  latencyMs = null,
  requestId = null,
  createEndpoint,
  queryEndpoint,
  errorCode = null,
  errorMessage = null,
}) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO video_runs (
      id, prompt, model, mode, region, task_id, task_status,
      input_media_json, request_json, parameters_json, response_json,
      video_url, usage_json, latency_ms, request_id,
      create_endpoint, query_endpoint, error_code, error_message,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    prompt,
    model,
    mode,
    region,
    taskId,
    taskStatus,
    JSON.stringify(inputMedia),
    request ? JSON.stringify(request) : null,
    JSON.stringify(parameters),
    response ? JSON.stringify(response) : null,
    videoUrl,
    usage ? JSON.stringify(usage) : null,
    latencyMs,
    requestId,
    createEndpoint,
    queryEndpoint,
    errorCode,
    errorMessage,
    createdAt,
    createdAt,
  );
  const run = getVideoRun(id);
  if (run?.videoUrl) syncVideoAsset(run);
  return run;
}

export function updateVideoRun(id, {
  taskStatus,
  response,
  videoUrl = null,
  usage = null,
  latencyMs = null,
  requestId = null,
  errorCode = null,
  errorMessage = null,
}) {
  database.prepare(`
    UPDATE video_runs SET
      task_status = ?, response_json = ?, video_url = ?, usage_json = ?,
      latency_ms = ?, request_id = ?, error_code = ?, error_message = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    taskStatus,
    response ? JSON.stringify(response) : null,
    videoUrl,
    usage ? JSON.stringify(usage) : null,
    latencyMs,
    requestId,
    errorCode,
    errorMessage,
    new Date().toISOString(),
    id,
  );
  const run = getVideoRun(id);
  if (run?.videoUrl) syncVideoAsset(run);
  return run;
}

export function deleteVideoRun(id) {
  return database.prepare("DELETE FROM video_runs WHERE id = ?").run(id).changes > 0;
}

function mapAsset(row) {
  if (!row) return null;
  const { metadataJson, ...asset } = row;
  return { ...asset, metadata: parseJson(metadataJson, {}), isLocal: Boolean(asset.localFile) };
}

function assetColumns() {
  return `
    id, kind, source_run_id AS sourceRunId, source_index AS sourceIndex,
    title, prompt, model, media_url AS mediaUrl, local_file AS localFile,
    mime_type AS mimeType, byte_size AS byteSize,
    metadata_json AS metadataJson,
    created_at AS createdAt, updated_at AS updatedAt
  `;
}

function insertAsset({ kind, sourceRunId, sourceIndex = 0, title = "", prompt = "", model = "", mediaUrl, metadata = {}, createdAt }) {
  if (!mediaUrl) return null;
  const deleted = database.prepare(`
    SELECT 1 FROM deleted_assets
    WHERE kind = ? AND source_run_id = ? AND source_index = ?
  `).get(kind, sourceRunId, sourceIndex);
  if (deleted) return null;
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO assets (
      id, kind, source_run_id, source_index, title, prompt, model,
      media_url, metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, source_run_id, source_index) DO UPDATE SET
      title = excluded.title,
      prompt = excluded.prompt,
      model = excluded.model,
      media_url = excluded.media_url,
      metadata_json = excluded.metadata_json,
      updated_at = excluded.updated_at
  `).run(
    crypto.randomUUID(), kind, sourceRunId, sourceIndex, title, prompt, model,
    mediaUrl, JSON.stringify(metadata), createdAt || now, now,
  );
  return getAssetBySource(kind, sourceRunId, sourceIndex);
}

function syncImageAssets(run) {
  if (!run) return [];
  return (run.resultImages || []).map((mediaUrl, index) => insertAsset({
    kind: "image",
    sourceRunId: run.id,
    sourceIndex: index,
    title: `${run.prompt.slice(0, 36) || "图像生成"}${run.resultImages.length > 1 ? ` · ${index + 1}` : ""}`,
    prompt: run.prompt,
    model: run.model,
    mediaUrl,
    metadata: {
      mode: run.mode,
      protocol: run.protocol,
      parameters: run.parameters,
      usage: run.usage,
      latencyMs: run.latencyMs,
      requestId: run.requestId,
      outputIndex: index,
    },
    createdAt: run.createdAt,
  })).filter(Boolean);
}

function syncVideoAsset(run) {
  if (!run?.videoUrl) return null;
  return insertAsset({
    kind: "video",
    sourceRunId: run.id,
    sourceIndex: 0,
    title: run.prompt.slice(0, 36) || `${run.model} 视频结果`,
    prompt: run.prompt,
    model: run.model,
    mediaUrl: run.videoUrl,
    metadata: {
      mode: run.mode,
      region: run.region,
      taskId: run.taskId,
      taskStatus: run.taskStatus,
      parameters: run.parameters,
      usage: run.usage,
      latencyMs: run.latencyMs,
      requestId: run.requestId,
    },
    createdAt: run.createdAt,
  });
}

function syncStoredAssets() {
  database.prepare(`
    SELECT id, prompt, model, mode, protocol,
           parameters_json AS parametersJson,
           result_images_json AS resultImagesJson,
           usage_json AS usageJson,
           latency_ms AS latencyMs,
           request_id AS requestId,
           created_at AS createdAt
    FROM image_runs
  `).all().forEach((row) => syncImageAssets({
    ...row,
    parameters: parseJson(row.parametersJson, {}),
    resultImages: parseJson(row.resultImagesJson, []),
    usage: parseJson(row.usageJson, null),
  }));
  database.prepare(`
    SELECT ${VIDEO_RUN_COLUMNS}
    FROM video_runs
    WHERE video_url IS NOT NULL AND video_url != ''
  `).all().map(mapVideoRun).forEach(syncVideoAsset);
}

export function listAssets(kind = "all") {
  const filtered = kind === "image" || kind === "video";
  const statement = database.prepare(`
    SELECT ${assetColumns()}
    FROM assets
    ${filtered ? "WHERE kind = ?" : ""}
    ORDER BY created_at DESC, source_index ASC
    LIMIT 300
  `);
  return (filtered ? statement.all(kind) : statement.all()).map(mapAsset);
}

export function listAssetsBySource(kind, sourceRunId) {
  return database.prepare(`
    SELECT ${assetColumns()}
    FROM assets
    WHERE kind = ? AND source_run_id = ?
    ORDER BY source_index ASC
  `).all(kind, sourceRunId).map(mapAsset);
}

export function getAsset(id) {
  return mapAsset(database.prepare(`SELECT ${assetColumns()} FROM assets WHERE id = ?`).get(id));
}

export function getAssetBySource(kind, sourceRunId, sourceIndex = 0) {
  return mapAsset(database.prepare(`
    SELECT ${assetColumns()}
    FROM assets
    WHERE kind = ? AND source_run_id = ? AND source_index = ?
  `).get(kind, sourceRunId, sourceIndex));
}

export function markAssetLocal(id, { localFile, mimeType, byteSize }) {
  database.prepare(`
    UPDATE assets SET local_file = ?, mime_type = ?, byte_size = ?, updated_at = ?
    WHERE id = ?
  `).run(localFile, mimeType || null, byteSize ?? null, new Date().toISOString(), id);
  return getAsset(id);
}

export function deleteAsset(id) {
  const asset = getAsset(id);
  if (!asset) return null;
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare(`
      INSERT INTO deleted_assets (kind, source_run_id, source_index, deleted_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, source_run_id, source_index) DO UPDATE SET
        deleted_at = excluded.deleted_at
    `).run(asset.kind, asset.sourceRunId, asset.sourceIndex, new Date().toISOString());
    database.prepare("DELETE FROM assets WHERE id = ?").run(id);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  let localFileRemoved = false;
  if (asset.localFile) {
    const filePath = path.join(assetsDirectory, path.basename(asset.localFile));
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        localFileRemoved = true;
      }
    } catch (error) {
      console.warn(`[asset] local file cleanup: ${error.message}`);
    }
  }
  return { ...asset, localFileRemoved };
}

syncStoredAssets();

export function getDatabaseStats() {
  return {
    conversations: database.prepare("SELECT COUNT(*) AS count FROM conversations").get().count,
    messages: database.prepare("SELECT COUNT(*) AS count FROM messages").get().count,
    modelRuns: database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count,
    imageRuns: database.prepare("SELECT COUNT(*) AS count FROM image_runs").get().count,
    videoRuns: database.prepare("SELECT COUNT(*) AS count FROM video_runs").get().count,
    assets: database.prepare("SELECT COUNT(*) AS count FROM assets").get().count,
    localAssets: database.prepare("SELECT COUNT(*) AS count FROM assets WHERE local_file IS NOT NULL").get().count,
    databaseBytes: fs.statSync(databasePath).size,
  };
}

export const storageInfo = {
  databasePath,
  dataDirectory,
  assetsDirectory,
  referencesDirectory,
  host: os.hostname(),
};
