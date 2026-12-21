import {createAppLicenseStore} from './app-license-store.mjs';
import { migrateSignedCreditCodes } from './credit-code-migration.mjs';
import crypto from "node:crypto";
import { verifyLicenseSignature, decodeCanonicalBase64Url, RELEASE_LICENSE_PUBLIC_KEY } from './license-trust.mjs';
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openWorkspaceDatabase } from './workspace-database.mjs';
import { defaultDataDirectory, databaseFilename } from './data-paths.mjs';
import { assertProjectIdentifier, protectProjectMedia } from "./media-security.mjs";
import { initializeRecordVisibility } from "./record-visibility-store.mjs";
import { createRecordLifecycleStore, liveRecordPredicate } from "./record-lifecycle-store.mjs";
import { BREAKDOWN_INTERRUPTED_CODE, createVideoBreakdownExecution } from "./video-breakdown-execution.mjs";
import { BREAKDOWN_REPORT_LIMITS, assertBreakdownPayloadCapacity, validateBreakdownReport } from "../shared/video-breakdown-report.mjs";
import {
  BREAKDOWN_ARCHIVE_RESTORE_CODES,
  BREAKDOWN_RECOVERY_LIMITS,
  rebuildInterruptedVideoBreakdownArchive,
  recoverVideoBreakdownRecord,
} from "./video-breakdown-recovery.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = defaultDataDirectory();
const assetsDirectory = path.join(dataDirectory, "assets");
const referencesDirectory = path.join(dataDirectory, "references");
const videoInputsDirectory = path.join(dataDirectory, "video-inputs");
const audioInputsDirectory = path.join(dataDirectory, "audio-inputs");
const digitalHumanDirectory = path.join(dataDirectory, "digital-human-inputs");
const longVideoDirectory = path.join(dataDirectory, "long-video-inputs");
const materialsDirectory = path.join(dataDirectory, "materials");
const charactersDirectory = path.join(dataDirectory, "characters");

const selectedDatabaseName = databaseFilename();
const databasePath = path.join(dataDirectory, selectedDatabaseName);
const database = openWorkspaceDatabase({ dataDirectory, databaseName: selectedDatabaseName, openMode: process.env.YINGYAN_DATABASE_OPEN_MODE || 'default' });

fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(assetsDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(referencesDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(videoInputsDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(audioInputsDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(digitalHumanDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(longVideoDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(materialsDirectory, { recursive: true, mode: 0o700 });
fs.mkdirSync(charactersDirectory, { recursive: true, mode: 0o700 });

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
    analysis_run_id TEXT,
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

  CREATE TABLE IF NOT EXISTS audio_transcription_runs (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT REFERENCES app_users(id),
    provider_key TEXT NOT NULL,
    model TEXT NOT NULL,
    mode TEXT NOT NULL,
    task_status TEXT NOT NULL,
    task_id TEXT,
    query_endpoint TEXT,
    source_name TEXT NOT NULL,
    source_mime_type TEXT NOT NULL DEFAULT '',
    source_byte_size INTEGER NOT NULL DEFAULT 0,
    source_duration_ms INTEGER,
    source_local_file TEXT,
    request_json TEXT,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    response_json TEXT,
    transcript_text TEXT NOT NULL DEFAULT '',
    segments_json TEXT NOT NULL DEFAULT '[]',
    usage_json TEXT,
    latency_ms INTEGER,
    request_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_audio_transcription_runs_owner_created
  ON audio_transcription_runs(owner_user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS digital_human_records (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id),
    record_json TEXT NOT NULL DEFAULT '{}',
    avatar_local_file TEXT,
    avatar_mime_type TEXT,
    avatar_byte_size INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_digital_human_records_owner_updated
  ON digital_human_records(owner_user_id, updated_at DESC);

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

  CREATE TABLE IF NOT EXISTS app_users (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    avatar_color TEXT NOT NULL DEFAULT '#4D6BFE',
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_by_user_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS credit_accounts (
    user_id TEXT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
    balance_micros INTEGER NOT NULL DEFAULT 0 CHECK (balance_micros >= 0),
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS workspace_credit_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    balance_micros INTEGER NOT NULL CHECK (balance_micros >= 0),
    migration_version TEXT NOT NULL,
    legacy_accounts_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS credit_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES app_users(id),
    delta_micros INTEGER NOT NULL,
    balance_after_micros INTEGER NOT NULL CHECK (balance_after_micros >= 0),
    entry_type TEXT NOT NULL CHECK (entry_type IN ('grant', 'consume', 'refund', 'adjustment')),
    reference_id TEXT,
    description TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_created
  ON credit_ledger(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS credit_activation_codes (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    code_hint TEXT NOT NULL DEFAULT '',
    amount_micros INTEGER NOT NULL CHECK (amount_micros != 0),
    max_redemptions INTEGER NOT NULL DEFAULT 1 CHECK (max_redemptions > 0),
    redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
    expires_at TEXT,
    created_by_user_id TEXT REFERENCES app_users(id),
    created_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  );

  CREATE TABLE IF NOT EXISTS credit_redemptions (
    id TEXT PRIMARY KEY,
    code_id TEXT NOT NULL REFERENCES credit_activation_codes(id),
    user_id TEXT NOT NULL REFERENCES app_users(id),
    amount_micros INTEGER NOT NULL CHECK (amount_micros != 0),
    redeemed_at TEXT NOT NULL,
    UNIQUE(code_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_credit_codes_hash
  ON credit_activation_codes(code_hash);

  CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES app_users(id),
    device_id TEXT,
    client_instance_id TEXT,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_auth_sessions_device_created
  ON auth_sessions(device_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_auth_sessions_ip_created
  ON auth_sessions(ip_address, created_at DESC);

  CREATE TABLE IF NOT EXISTS device_bindings (
    device_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES app_users(id),
    source TEXT NOT NULL DEFAULT 'identity_create',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_device_bindings_user
  ON device_bindings(user_id);

  CREATE TABLE IF NOT EXISTS collector_records (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id),
    platform TEXT NOT NULL,
    content_id TEXT NOT NULL,
    source_url TEXT NOT NULL,
    canonical_url TEXT NOT NULL,
    result_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(owner_user_id, platform, content_id)
  );

  CREATE INDEX IF NOT EXISTS idx_collector_records_owner_updated
  ON collector_records(owner_user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS video_breakdown_records (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id),
    stable_key TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT '',
    source_mime_type TEXT NOT NULL DEFAULT '',
    source_byte_size INTEGER NOT NULL DEFAULT 0,
    facts_json TEXT NOT NULL DEFAULT '{}',
    transcript_text TEXT NOT NULL DEFAULT '',
    segments_json TEXT NOT NULL DEFAULT '[]',
    transcript_segments_json TEXT NOT NULL DEFAULT '[]',
    analysis_status TEXT NOT NULL DEFAULT 'draft' CHECK (analysis_status IN ('draft', 'ready', 'failed')),
    analysis_stage TEXT NOT NULL DEFAULT 'idle',
    analysis_error_code TEXT,
    analysis_error_message TEXT,
    asr_run_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(owner_user_id, stable_key)
  );

  CREATE INDEX IF NOT EXISTS idx_video_breakdown_owner_updated
  ON video_breakdown_records(owner_user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS deleted_video_breakdown_records (
    id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, id)
  );

  CREATE TABLE IF NOT EXISTS long_video_projects (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    record_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_long_video_projects_owner_updated
  ON long_video_projects(owner_user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS knowledge_entries (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id),
    source_record_id TEXT REFERENCES video_breakdown_records(id) ON DELETE SET NULL,
    source_name TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT '短视频运营',
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'approved', 'reconsider', 'rejected')),
    reviewed_by_user_id TEXT REFERENCES app_users(id),
    reviewed_at TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_knowledge_entries_owner_updated
  ON knowledge_entries(owner_user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_knowledge_entries_status
  ON knowledge_entries(owner_user_id, status, updated_at DESC);

  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
    actor_user_id TEXT,
    actor_name TEXT,
    actor_role TEXT,
    session_id TEXT,
    device_id TEXT,
    client_instance_id TEXT,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    target_type TEXT,
    target_id TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    error_message TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_audit_events_created
  ON audit_events(created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created
  ON audit_events(actor_user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS materials (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES app_users(id),
    source_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'generated')),
    kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    original_name TEXT NOT NULL DEFAULT '',
    local_file TEXT UNIQUE,
    mime_type TEXT,
    byte_size INTEGER,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(owner_user_id, source_asset_id)
  );

  CREATE INDEX IF NOT EXISTS idx_materials_owner_kind_created
  ON materials(owner_user_id, kind, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_materials_source_asset
  ON materials(source_asset_id);

  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT REFERENCES app_users(id),
    is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    builtin_key TEXT,
    original_name TEXT NOT NULL DEFAULT '',
    local_file TEXT UNIQUE,
    mime_type TEXT,
    byte_size INTEGER,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (is_system = 1 OR owner_user_id IS NOT NULL)
  );

  CREATE INDEX IF NOT EXISTS idx_characters_system_owner_created
  ON characters(is_system, owner_user_id, created_at DESC);

  CREATE TRIGGER IF NOT EXISTS audit_events_reject_update
  BEFORE UPDATE ON audit_events BEGIN
    SELECT RAISE(ABORT, 'audit_events is append-only');
  END;

  CREATE TRIGGER IF NOT EXISTS audit_events_reject_delete
  BEFORE DELETE ON audit_events BEGIN
    SELECT RAISE(ABORT, 'audit_events is append-only');
  END;

  CREATE TRIGGER IF NOT EXISTS credit_ledger_reject_update
  BEFORE UPDATE ON credit_ledger BEGIN
    SELECT RAISE(ABORT, 'credit_ledger is append-only');
  END;

  CREATE TRIGGER IF NOT EXISTS credit_ledger_reject_delete
  BEFORE DELETE ON credit_ledger BEGIN
    SELECT RAISE(ABORT, 'credit_ledger is append-only');
  END;

  PRAGMA optimize;
`);

migrateSignedCreditCodes(database, databasePath);
initializeRecordVisibility(database);
export const recordLifecycle = createRecordLifecycleStore({ database, dataDirectory, beforePreview(type, id) {
  if (type !== "video_breakdown_record") return;
  const record = breakdownExecution.reconcile(id);
  if (breakdownExecution.runtimeState(record) === "active") {
    throw Object.assign(new Error("任务处理中，暂不能删除记录"), { code: "RECORD_BUSY", statusCode: 409 });
  }
} });

const modelRunColumns = database.prepare("PRAGMA table_info(model_runs)").all();
if (!modelRunColumns.some((column) => column.name === "request_json")) {
  database.exec("ALTER TABLE model_runs ADD COLUMN request_json TEXT");
}
const conversationColumns = database.prepare("PRAGMA table_info(conversations)").all();
if (!conversationColumns.some((column) => column.name === "system_prompt")) {
  database.exec("ALTER TABLE conversations ADD COLUMN system_prompt TEXT NOT NULL DEFAULT ''");
}

function ensureColumn(table, name, declaration) {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((column) => column.name === name)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${declaration}`);
  }
}

ensureColumn("conversations", "owner_user_id", "TEXT");
ensureColumn("model_runs", "owner_user_id", "TEXT");
ensureColumn("model_runs", "analysis_run_id", "TEXT");
ensureColumn("image_runs", "owner_user_id", "TEXT");
ensureColumn("video_runs", "owner_user_id", "TEXT");
ensureColumn("assets", "owner_user_id", "TEXT");
ensureColumn("auth_sessions", "client_instance_id", "TEXT");
ensureColumn("audit_events", "client_instance_id", "TEXT");
ensureColumn("materials", "source_type", "TEXT NOT NULL DEFAULT 'upload'");
// Breakdown records were introduced before the asynchronous ASR workflow.
// Keep these additions idempotent so an existing local database can be opened
// without a destructive migration while still restoring the richer analysis
// state on the next save.
ensureColumn("video_breakdown_records", "transcript_segments_json", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("video_breakdown_records", "analysis_stage", "TEXT NOT NULL DEFAULT 'idle'");
ensureColumn("video_breakdown_records", "analysis_error_code", "TEXT");
ensureColumn("video_breakdown_records", "analysis_error_message", "TEXT");
ensureColumn("video_breakdown_records", "asr_run_id", "TEXT");
export const breakdownExecution = createVideoBreakdownExecution({ database });
// Knowledge review metadata was added after the first persistent schema. Keep
// opening older local databases safe before the status/update paths reference
// these columns.
ensureColumn("knowledge_entries", "reviewed_by_user_id", "TEXT");
ensureColumn("knowledge_entries", "reviewed_at", "TEXT");
database.prepare("UPDATE materials SET source_type = 'generated' WHERE source_asset_id IS NOT NULL AND source_type != 'generated'").run();

const audioRunSql = database.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'audio_transcription_runs'").get()?.sql || "";
if (/CHECK\s*\(task_status\s+IN/i.test(audioRunSql)) {
  database.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE audio_transcription_runs_next (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT REFERENCES app_users(id),
      provider_key TEXT NOT NULL,
      model TEXT NOT NULL,
      mode TEXT NOT NULL,
      task_status TEXT NOT NULL,
      task_id TEXT,
      query_endpoint TEXT,
      source_name TEXT NOT NULL,
      source_mime_type TEXT NOT NULL DEFAULT '',
      source_byte_size INTEGER NOT NULL DEFAULT 0,
      source_duration_ms INTEGER,
      source_local_file TEXT,
      request_json TEXT,
      parameters_json TEXT NOT NULL DEFAULT '{}',
      response_json TEXT,
      transcript_text TEXT NOT NULL DEFAULT '',
      segments_json TEXT NOT NULL DEFAULT '[]',
      usage_json TEXT,
      latency_ms INTEGER,
      request_id TEXT,
      error_code TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO audio_transcription_runs_next (
      id, owner_user_id, provider_key, model, mode, task_status,
      source_name, source_mime_type, source_byte_size, source_duration_ms,
      source_local_file, request_json, parameters_json, response_json,
      transcript_text, segments_json, usage_json, latency_ms, request_id,
      error_code, error_message, created_at, updated_at
    ) SELECT
      id, owner_user_id, provider_key, model, mode, task_status,
      source_name, source_mime_type, source_byte_size, source_duration_ms,
      source_local_file, request_json, parameters_json, response_json,
      transcript_text, segments_json, usage_json, latency_ms, request_id,
      error_code, error_message, created_at, updated_at
    FROM audio_transcription_runs;
    DROP TABLE audio_transcription_runs;
    ALTER TABLE audio_transcription_runs_next RENAME TO audio_transcription_runs;
    CREATE INDEX idx_audio_transcription_runs_owner_created
    ON audio_transcription_runs(owner_user_id, created_at DESC);
    COMMIT;
  `);
}
ensureColumn("audio_transcription_runs", "task_id", "TEXT");
ensureColumn("audio_transcription_runs", "query_endpoint", "TEXT");

const DEFAULT_USERS = [
  ["admin", "Admin", "admin", "#4D6BFE"],
];
export const WORKSPACE_USER_ID = "workspace-user";
export const WORKSPACE_USERNAME = "user";
export const WORKSPACE_USER_NAME = "工作台用户";
const insertDefaultUser = database.prepare(`
  INSERT OR IGNORE INTO app_users (
    id, display_name, role, avatar_color, is_active, created_by_user_id, created_at
  ) VALUES (?, ?, ?, ?, 1, NULL, ?)
`);
for (const [id, name, role, avatarColor] of DEFAULT_USERS) {
  insertDefaultUser.run(id, name, role, avatarColor, new Date().toISOString());
}

const DEFAULT_CHARACTERS = [
  ["system-character-urban", "林澈", "真人模特", "都市通勤风格，适合服饰、美妆与生活方式内容。", ["通勤", "生活方式"], "urban-presenter"],
  ["system-character-sport", "Mia", "真人模特", "活力运动风格，适合健身、户外与功能性商品。", ["运动", "户外"], "sport-presenter"],
  ["system-character-digital", "Noa", "品牌数字人", "简洁中性的品牌数字人，适合科技、家电与产品讲解。", ["数字人", "科技"], "brand-digital-human"],
];
const insertDefaultCharacter = database.prepare(`
  INSERT OR IGNORE INTO characters (
    id, owner_user_id, is_system, status, name, category, description,
    tags_json, builtin_key, original_name, local_file, mime_type,
    byte_size, metadata_json, created_at, updated_at
  ) VALUES (?, NULL, 1, 'ready', ?, ?, ?, ?, ?, '', NULL, NULL, NULL, '{}', ?, ?)
`);
for (const [id, name, category, description, tags, builtinKey] of DEFAULT_CHARACTERS) {
  const now = new Date().toISOString();
  insertDefaultCharacter.run(id, name, category, description, JSON.stringify(tags), builtinKey, now, now);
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

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.displayName,
    role: row.role,
    avatarColor: row.avatarColor,
    isActive: Boolean(row.isActive),
    createdByUserId: row.createdByUserId || null,
    createdAt: row.createdAt,
  };
}

const USER_COLUMNS = `
  id, display_name AS displayName, role, avatar_color AS avatarColor,
  is_active AS isActive, created_by_user_id AS createdByUserId,
  created_at AS createdAt
`;

export function listAppUsers() {
  return database.prepare(`
    SELECT ${USER_COLUMNS}
    FROM app_users
    WHERE is_active = 1
    ORDER BY CASE id WHEN 'admin' THEN 0 WHEN 'xiao-chen' THEN 1 WHEN 'operations' THEN 2 ELSE 3 END,
             created_at ASC
  `).all().map(mapUser);
}

export function getAppUser(id) {
  return mapUser(database.prepare(`
    SELECT ${USER_COLUMNS}
    FROM app_users
    WHERE id = ? AND is_active = 1
  `).get(id));
}

const CREDIT_SCALE = 1_000_000;
const CREDIT_CURRENCY = "CNY";
const requestedInitialCredits = String(process.env.YINGYAN_INITIAL_CREDITS ?? "").trim();
const parsedInitialCredits = requestedInitialCredits ? Number(requestedInitialCredits) : 50;
const INITIAL_CREDIT_MICROS = Number.isFinite(parsedInitialCredits)
  && parsedInitialCredits >= 0
  && parsedInitialCredits <= Number.MAX_SAFE_INTEGER / CREDIT_SCALE
  ? Math.round(parsedInitialCredits * CREDIT_SCALE)
  : 50 * CREDIT_SCALE;

function creditsToNumber(micros) {
  return Number((Number(micros || 0) / CREDIT_SCALE).toFixed(6));
}

function assertCreditBalance(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw creditError("积分余额超出安全范围", "CREDIT_BALANCE_OVERFLOW", 400);
  }
  return value;
}

function parseCreditAmount(value) {
  const raw = typeof value === "number" ? String(value) : String(value ?? "").trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(raw)) throw creditError("积分数量必须是最多 6 位小数的正数", "CREDIT_AMOUNT_INVALID", 400);
  const micros = Math.round(Number(raw) * CREDIT_SCALE);
  if (!Number.isSafeInteger(micros) || micros <= 0) throw creditError("积分数量必须大于 0", "CREDIT_AMOUNT_INVALID", 400);
  return micros;
}

function parseCreditCodeAmount(value) {
  const raw = String(value ?? '').trim();
  const negative = raw.startsWith('-');
  try {
    return parseCreditAmount(negative ? raw.slice(1) : raw) * (negative ? -1 : 1);
  } catch {
    throw creditError('积分额度必须为非零数，最多 6 位小数；正数充值，负数扣减', 'CREDIT_AMOUNT_INVALID', 400);
  }
}

function creditError(message, code = "CREDIT_ERROR", statusCode = 400, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  Object.assign(error, details);
  return error;
}

function initializeWorkspaceCreditAccount() {
  database.exec("BEGIN IMMEDIATE");
  try {
    if (!database.prepare("SELECT 1 FROM workspace_credit_account WHERE id = 1").get()) {
      // Freeze the original per-user balances and ledger in place for audit.
      // This one-time opening balance is the only live wallet after migration;
      // never count the legacy snapshots again or grant a second welcome bonus.
      const legacyAccounts = database.prepare(`
        SELECT user_id AS userId, balance_micros AS balanceMicros, updated_at AS updatedAt
        FROM credit_accounts ORDER BY user_id
      `).all();
      const balanceMicros = legacyAccounts.length
        ? legacyAccounts.reduce((total, account) => assertCreditBalance(total + Number(account.balanceMicros)), 0)
        : INITIAL_CREDIT_MICROS;
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO workspace_credit_account (
          id, balance_micros, migration_version, legacy_accounts_json, created_at, updated_at
        ) VALUES (1, ?, 'shared-workspace-credits-v1', ?, ?, ?)
      `).run(balanceMicros, JSON.stringify(legacyAccounts), now, now);
      if (!legacyAccounts.length && balanceMicros > 0) {
        insertCreditLedger({
          userId: "admin", deltaMicros: balanceMicros, balanceAfterMicros: balanceMicros,
          entryType: "grant", referenceId: "initial-balance", description: "工作台初始积分",
          metadata: { source: "initial_balance" },
        });
      }
    }
    database.exec("COMMIT");
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

function ensureCreditAccount(userId) {
  const id = String(userId || "").trim();
  if (!id) throw creditError("积分账户缺少用户 ID", "CREDIT_USER_REQUIRED", 400);
  const account = database.prepare(`
    SELECT balance_micros AS balanceMicros, updated_at AS updatedAt
    FROM workspace_credit_account WHERE id = 1
  `).get();
  return { ...account, userId: id };
}

function mapCreditAccount(row) {
  if (!row) return null;
  return {
    userId: row.userId,
    accountId: "workspace",
    scope: "workspace",
    balance: creditsToNumber(row.balanceMicros),
    balanceMicros: Number(row.balanceMicros || 0),
    currency: CREDIT_CURRENCY,
    pointsPerYuan: 1,
    updatedAt: row.updatedAt,
  };
}

export function getCreditAccount(userId) {
  return mapCreditAccount(ensureCreditAccount(userId));
}

function insertCreditLedger({ userId, deltaMicros, balanceAfterMicros, entryType, referenceId = null, description = "", metadata = {} }) {
  database.prepare(`
    INSERT INTO credit_ledger (
      id, user_id, delta_micros, balance_after_micros, entry_type,
      reference_id, description, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(), userId, deltaMicros, balanceAfterMicros,
    entryType, referenceId, String(description || "").slice(0, 240),
    JSON.stringify({
      ...(metadata && typeof metadata === "object" ? metadata : {}),
      creditScope: "workspace", accountId: "workspace", actorUserId: userId,
    }),
    new Date().toISOString(),
  );
}

initializeWorkspaceCreditAccount();

export function listCreditLedger(userId, limit = 50) {
  void userId;
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  return database.prepare(`
    SELECT id, user_id AS userId, delta_micros AS deltaMicros, balance_after_micros AS balanceAfterMicros,
           entry_type AS entryType, reference_id AS referenceId,
           description, metadata_json AS metadataJson, created_at AS createdAt
    FROM credit_ledger
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `).all(safeLimit).map(({ metadataJson, deltaMicros, balanceAfterMicros, ...entry }) => ({
    ...entry,
    delta: creditsToNumber(deltaMicros),
    balanceAfter: creditsToNumber(balanceAfterMicros),
    metadata: parseJson(metadataJson, {}),
  }));
}

export function listCreditAdminAccounts() {
  const sharedAccount = getCreditAccount("admin");
  return database.prepare(`
    SELECT u.id AS userId, u.display_name AS name, u.role, u.is_active AS isActive,
           c.username, COALESCE(c.status, 'legacy') AS status,
           COALESCE(SUM(CASE WHEN l.delta_micros < 0 THEN -l.delta_micros ELSE 0 END), 0) AS consumedMicros,
           COALESCE(SUM(CASE WHEN l.delta_micros > 0 THEN l.delta_micros ELSE 0 END), 0) AS creditedMicros,
           COUNT(l.id) AS ledgerCount, MAX(l.created_at) AS lastActivityAt
    FROM app_users u
    LEFT JOIN account_credentials c ON c.user_id = u.id
    LEFT JOIN credit_ledger l ON l.user_id = u.id
    WHERE u.id IN ('admin', 'workspace-user') AND u.is_active = 1
    GROUP BY u.id, u.display_name, u.role, u.is_active, c.username, c.status
    ORDER BY CASE COALESCE(c.status, 'legacy') WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
             COALESCE(MAX(l.created_at), u.created_at) DESC
  `).all().map(({ consumedMicros, creditedMicros, isActive, ...row }) => ({
    ...row,
    isActive: Boolean(isActive),
    accountId: sharedAccount.accountId,
    scope: sharedAccount.scope,
    balance: sharedAccount.balance,
    updatedAt: sharedAccount.updatedAt,
    consumed: creditsToNumber(consumedMicros),
    credited: creditsToNumber(creditedMicros),
  }));
}

export function listCreditLedgerAll(limit = 200) {
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 200));
  return database.prepare(`
    SELECT l.id, l.user_id AS userId, u.display_name AS userName, c.username,
           l.delta_micros AS deltaMicros, l.balance_after_micros AS balanceAfterMicros,
           l.entry_type AS entryType, l.reference_id AS referenceId,
           l.description, l.metadata_json AS metadataJson, l.created_at AS createdAt
    FROM credit_ledger l
    LEFT JOIN app_users u ON u.id = l.user_id
    LEFT JOIN account_credentials c ON c.user_id = l.user_id
    ORDER BY l.created_at DESC, l.rowid DESC
    LIMIT ?
  `).all(safeLimit).map(({ metadataJson, deltaMicros, balanceAfterMicros, ...entry }) => ({
    ...entry,
    delta: creditsToNumber(deltaMicros),
    balanceAfter: creditsToNumber(balanceAfterMicros),
    metadata: parseJson(metadataJson, {}),
  }));
}

export function getCreditAdminSummary() {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const totals = database.prepare(`
    SELECT balance_micros AS balanceMicros,
           (SELECT COUNT(*) FROM app_users WHERE is_active = 1 AND id IN ('admin', 'workspace-user')) AS accountCount
    FROM workspace_credit_account WHERE id = 1
  `).get();
  const usage = database.prepare(`
    SELECT COALESCE(SUM(CASE WHEN delta_micros < 0 THEN -delta_micros ELSE 0 END), 0) AS consumedMicros,
           COALESCE(SUM(CASE WHEN delta_micros < 0 AND created_at >= ? THEN -delta_micros ELSE 0 END), 0) AS todayConsumedMicros
    FROM credit_ledger
  `).get(todayStart.toISOString());
  return {
    accountId: "workspace",
    scope: "workspace",
    balance: creditsToNumber(totals.balanceMicros),
    consumed: creditsToNumber(usage.consumedMicros),
    todayConsumed: creditsToNumber(usage.todayConsumedMicros),
    accountCount: Number(totals.accountCount || 0),
    currency: CREDIT_CURRENCY,
    pointsPerYuan: 1,
  };
}

export function grantCredits(userId, amount, { entryType = "grant", referenceId = null, description = "积分入账", metadata = {} } = {}) {
  const amountMicros = parseCreditAmount(amount);
  if (!["grant", "refund", "adjustment"].includes(entryType)) throw creditError("积分流水类型无效", "CREDIT_ENTRY_TYPE_INVALID", 400);
  const user = getAppUser(userId);
  if (!user) throw creditError("用户不存在或已停用", "USER_NOT_FOUND", 404);
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = ensureCreditAccount(user.id);
    const nextBalance = assertCreditBalance(Number(current.balanceMicros || 0) + amountMicros);
    database.prepare("UPDATE workspace_credit_account SET balance_micros = ?, updated_at = ? WHERE id = 1").run(nextBalance, new Date().toISOString());
    insertCreditLedger({ userId: user.id, deltaMicros: amountMicros, balanceAfterMicros: nextBalance, entryType, referenceId, description, metadata });
    database.exec("COMMIT");
    return getCreditAccount(user.id);
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function hasCreditCharge(userId, referenceId) {
  void userId;
  return Boolean(database.prepare("SELECT id FROM credit_ledger WHERE reference_id = ? AND entry_type = 'consume'").get(referenceId));
}

/**
 * Return the original debit and whether it has already been refunded.  The
 * shared wallet deliberately keeps the consume row as an immutable audit
 * record; a refund is a separate positive ledger entry linked to it.
 */
export function getCreditCharge(userId, referenceId) {
  void userId;
  const charge = database.prepare(`
    SELECT id, user_id AS userId, delta_micros AS deltaMicros, reference_id AS referenceId,
           description, metadata_json AS metadataJson, created_at AS createdAt
    FROM credit_ledger
    WHERE reference_id = ? AND entry_type = 'consume'
    ORDER BY rowid DESC LIMIT 1
  `).get(referenceId);
  if (!charge) return null;
  const refund = database.prepare(`
    SELECT id, delta_micros AS deltaMicros, reference_id AS referenceId, metadata_json AS metadataJson,
           created_at AS createdAt
    FROM credit_ledger
    WHERE entry_type = 'refund' AND json_extract(metadata_json, '$.originalChargeId') = ?
    ORDER BY rowid DESC LIMIT 1
  `).get(charge.id);
  return {
    ...charge,
    amountMicros: Math.abs(Number(charge.deltaMicros || 0)),
    metadata: parseJson(charge.metadataJson, {}),
    refunded: Boolean(refund),
    refund: refund ? { ...refund, metadata: parseJson(refund.metadataJson, {}) } : null,
  };
}

/**
 * Final remake submissions are attempts, not the project's lifetime debit.
 * Keep every consume/refund immutable and only allow another attempt after a
 * definite provider failure has been refunded. An unlinked debit is an
 * uncertain submission, including after a process restart.
 */
export function getRemakeVideoSubmission(projectId) {
  const legacyReference = `remake-video:${projectId}`;
  const charges = database.prepare(`
    SELECT id, reference_id AS referenceId, metadata_json AS metadataJson
    FROM credit_ledger
    WHERE entry_type = 'consume' AND (
      reference_id = ? OR
      (json_extract(metadata_json, '$.projectId') = ? AND json_extract(metadata_json, '$.phase') = 'video')
    )
    ORDER BY rowid DESC
  `).all(legacyReference, projectId);
  const refunds = database.prepare(`
    SELECT metadata_json AS metadataJson FROM credit_ledger
    WHERE entry_type = 'refund' AND json_extract(metadata_json, '$.originalChargeId') = ?
    ORDER BY rowid DESC LIMIT 1
  `);
  const submittedRun = database.prepare(`
    SELECT id, task_id AS taskId, task_status AS taskStatus
    FROM video_runs WHERE json_extract(request_json, '$.billingReference') = ?
    ORDER BY rowid DESC LIMIT 1
  `);
  let retryable = null;
  for (const charge of charges) {
    const run = submittedRun.get(charge.referenceId);
    const refund = refunds.get(charge.id);
    const refundMetadata = parseJson(refund?.metadataJson, {});
    const failedTask = run && ['FAILED', 'CANCELED'].includes(run.taskStatus);
    const explicitRejection = !run && Number(refundMetadata.providerStatus) >= 400;
    const snapshot = {
      billingReference: charge.referenceId,
      attemptId: parseJson(charge.metadataJson, {}).attemptId || null,
      runId: run?.id || null,
      taskId: run?.taskId || null,
      taskStatus: run?.taskStatus || null,
    };
    if (!refund || (!failedTask && !explicitRejection)) {
      return { ...snapshot, status: run && !failedTask ? 'submitted' : 'unknown', retryable: false };
    }
    retryable ||= { ...snapshot, status: 'failed-refunded', retryable: true };
  }
  // Legacy accepted tasks may predate billingReference. Explicit task links
  // still prevent a new charge; a refunded FAILED/CANCELED task may retry.
  const project = database.prepare('SELECT record_json AS recordJson FROM long_video_projects WHERE id = ?').get(projectId);
  const record = parseJson(project?.recordJson, {});
  if (record.videoRunId) {
    const run = database.prepare('SELECT id, task_id AS taskId, task_status AS taskStatus FROM video_runs WHERE id = ?').get(record.videoRunId);
    if (run && !['FAILED', 'CANCELED'].includes(run.taskStatus)) {
      return { status: 'submitted', retryable: false, runId: run.id, taskId: run.taskId, taskStatus: run.taskStatus };
    }
    if (!run && !retryable) return { status: 'unknown', retryable: false, runId: record.videoRunId, taskId: record.videoTaskId || null };
  } else if (record.videoTaskId || record.status === 'completed') {
    return { status: 'unknown', retryable: false, runId: null, taskId: record.videoTaskId || null };
  }
  return retryable || { status: 'not-submitted', retryable: false, runId: null, taskId: null };
}

/**
 * Refund one failed provider call exactly once.  The consume ledger remains
 * intact for audit and a linked refund row restores the shared balance.
 */
export function refundCreditCharge(userId, referenceId, {
  reason = "模型调用失败，积分退回",
  metadata = {},
} = {}) {
  const user = getAppUser(userId);
  if (!user) throw creditError("用户不存在或已停用", "USER_NOT_FOUND", 404);
  database.exec("BEGIN IMMEDIATE");
  try {
    const charge = getCreditCharge(user.id, referenceId);
    if (!charge) {
      database.exec("COMMIT");
      return { refunded: false, missing: true, amount: 0, amountMicros: 0, account: getCreditAccount(user.id) };
    }
    if (charge.refunded) {
      database.exec("COMMIT");
      return { refunded: false, duplicate: true, amount: 0, amountMicros: 0, account: getCreditAccount(user.id) };
    }
    const amountMicros = Math.abs(Number(charge.deltaMicros || 0));
    if (!amountMicros) {
      database.exec("COMMIT");
      return { refunded: false, amount: 0, amountMicros: 0, account: getCreditAccount(user.id) };
    }
    const current = ensureCreditAccount(user.id);
    const nextBalance = assertCreditBalance(Number(current.balanceMicros || 0) + amountMicros);
    database.prepare("UPDATE workspace_credit_account SET balance_micros = ?, updated_at = ? WHERE id = 1").run(nextBalance, new Date().toISOString());
    insertCreditLedger({
      userId: user.id,
      deltaMicros: amountMicros,
      balanceAfterMicros: nextBalance,
      entryType: "refund",
      referenceId: `refund:${referenceId}`,
      description: reason,
      metadata: {
        originalChargeId: charge.id,
        originalReferenceId: referenceId,
        refundReason: reason,
        ...metadata,
      },
    });
    database.exec("COMMIT");
    return { refunded: true, amount: creditsToNumber(amountMicros), amountMicros, account: getCreditAccount(user.id) };
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function consumeCredits(userId, amount, { referenceId = null, description = "模型调用", metadata = {}, duplicatePolicy = null, remakeVideoProjectId = null } = {}) {
  const amountMicros = parseCreditAmount(amount);
  const user = getAppUser(userId);
  if (!user) throw creditError("用户不存在或已停用", "USER_NOT_FOUND", 404);
  database.exec("BEGIN IMMEDIATE");
  try {
    // This check and the debit share the workspace wallet transaction, so
    // different accounts/processes cannot submit two payable attempts.
    if (remakeVideoProjectId) {
      const submission = getRemakeVideoSubmission(remakeVideoProjectId);
      if (!['not-submitted', 'failed-refunded'].includes(submission.status)) {
        throw creditError('该同款已扣费提交或结果待确认，请查看原任务，勿重复生成', 'REMAKE_ALREADY_CHARGED', 409);
      }
    }
    if (duplicatePolicy && referenceId && hasCreditCharge(userId, referenceId)) {
      if (duplicatePolicy === 'reject') throw creditError('该同款任务已扣费提交，请查看历史记录，勿重复生成', 'REMAKE_ALREADY_CHARGED', 409);
      database.exec('COMMIT');
      return { account: getCreditAccount(userId), amount: 0, amountMicros: 0, duplicate: true };
    }
    const current = ensureCreditAccount(user.id);
    const balance = Number(current.balanceMicros || 0);
    if (balance < amountMicros) {
      throw creditError("工作台共享积分余额不足，请联系管理员充值", "CREDIT_INSUFFICIENT_BALANCE", 402, {
        creditBalance: creditsToNumber(balance),
        creditRequired: creditsToNumber(amountMicros),
      });
    }
    const nextBalance = balance - amountMicros;
    database.prepare("UPDATE workspace_credit_account SET balance_micros = ?, updated_at = ? WHERE id = 1").run(nextBalance, new Date().toISOString());
    insertCreditLedger({ userId: user.id, deltaMicros: -amountMicros, balanceAfterMicros: nextBalance, entryType: "consume", referenceId, description, metadata });
    database.exec("COMMIT");
    return { account: getCreditAccount(user.id), amount: creditsToNumber(amountMicros), amountMicros };
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

function normalizeActivationCode(value) {
  const raw = String(value || "").trim();
  return raw.startsWith("WHALE-L1.") ? raw : raw.toUpperCase().replace(/[\s-]+/g, "");
}

function hashActivationCode(value) {
  return crypto.createHash("sha256").update(normalizeActivationCode(value), "utf8").digest("hex");
}

const LICENSE_PREFIX = "WHALE-L1";
const LICENSE_ISSUER = "jingyu-ai";
const ACCEPTED_LICENSE_ISSUERS = new Set([LICENSE_ISSUER, "yingyan-ai"]);
const DEFAULT_LICENSE_HOURS = 10;
const licensePrivateKeyPath = path.join(dataDirectory, "license-signing-private.pem");
const licensePublicKeyPath = path.join(dataDirectory, "license-signing-public.pem");

function envKey(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) return null;
  return value.includes("BEGIN ") ? value.replace(/\\n/g, "\n") : Buffer.from(value, "base64").toString("utf8");
}

function ensureLicenseKeys() {
  const configuredPrivate = envKey("YINGYAN_LICENSE_PRIVATE_KEY");
  const configuredPublic = envKey("YINGYAN_LICENSE_PUBLIC_KEY");
  if (configuredPrivate) {
    const privateKey = crypto.createPrivateKey(configuredPrivate);
    return { privateKey, publicKey: configuredPublic ? crypto.createPublicKey(configuredPublic) : crypto.createPublicKey(privateKey) };
  }
  if (configuredPublic) {
    return { privateKey: null, publicKey: crypto.createPublicKey(configuredPublic) };
  }
  if (!fs.existsSync(licensePrivateKeyPath)) {
    const pair = crypto.generateKeyPairSync("ed25519");
    fs.writeFileSync(licensePrivateKeyPath, pair.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    fs.writeFileSync(licensePublicKeyPath, pair.publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
  }
  fs.chmodSync(licensePrivateKeyPath, 0o600);
  const privateKey = crypto.createPrivateKey(fs.readFileSync(licensePrivateKeyPath));
  const publicKey = configuredPublic
    ? crypto.createPublicKey(configuredPublic)
    : fs.existsSync(licensePublicKeyPath)
      ? crypto.createPublicKey(fs.readFileSync(licensePublicKeyPath))
      : crypto.createPublicKey(privateKey);
  return { privateKey, publicKey };
}

// Software activation is a verifier role. A fresh client must never create a
// signing key merely because it is checking a code. Credit-code issuance may
// still use ensureLicenseKeys() on an explicitly configured issuer/admin node;
// the software-license store below only receives this public verifier key.
function softwareLicenseVerifierKey() {
  const configuredPublic = envKey("YINGYAN_LICENSE_PUBLIC_KEY");
  if (configuredPublic) return crypto.createPublicKey(configuredPublic);
  if (fs.existsSync(licensePublicKeyPath)) return crypto.createPublicKey(fs.readFileSync(licensePublicKeyPath));
  return crypto.createPublicKey(RELEASE_LICENSE_PUBLIC_KEY);
}

function decodeSignedLicense(code) {
  const normalized = normalizeActivationCode(code);
  const parts = normalized.split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) throw creditError("许可证格式无效", "CREDIT_LICENSE_INVALID", 400);
  let payload;
  try {
    const payloadBytes = decodeCanonicalBase64Url(parts[1]);
    const signature = decodeCanonicalBase64Url(parts[2]);
    if (!verifyLicenseSignature(payloadBytes, signature, ensureLicenseKeys().publicKey)) throw new Error("signature");
    payload = JSON.parse(payloadBytes.toString("utf8"));
  } catch {
    throw creditError("许可证签名无效或内容已被修改", "CREDIT_LICENSE_SIGNATURE_INVALID", 400);
  }
  if (payload?.v !== 1 || !ACCEPTED_LICENSE_ISSUERS.has(payload?.iss) || typeof payload?.jti !== "string"
    || !Number.isSafeInteger(payload?.amt) || payload.amt === 0 || !Number.isSafeInteger(payload?.iat)
    || !Number.isSafeInteger(payload?.exp) || !Number.isSafeInteger(payload?.max) || payload.max < 1) {
    throw creditError("许可证载荷无效", "CREDIT_LICENSE_PAYLOAD_INVALID", 400);
  }
  if (Date.now() >= payload.exp) throw creditError("许可证已过期", "CREDIT_LICENSE_EXPIRED", 400);
  return { code: normalized, payload };
}

export function verifyCreditLicense(code) {
  const { payload } = decodeSignedLicense(code);
  return {
    id: payload.jti,
    amount: creditsToNumber(payload.amt),
    maxRedemptions: payload.max,
    issuedAt: new Date(payload.iat).toISOString(),
    expiresAt: new Date(payload.exp).toISOString(),
    issuer: payload.iss,
  };
}

export function createCreditActivationCode({ amount, maxRedemptions = 1, expiresAt = null, createdByUserId = null } = {}) {
  const amountMicros = parseCreditCodeAmount(amount);
  const max = Math.min(100000, Math.max(1, Math.floor(Number(maxRedemptions) || 1)));
  const issuedAt = new Date();
  const expiryDate = expiresAt ? new Date(expiresAt) : new Date(issuedAt.getTime() + DEFAULT_LICENSE_HOURS * 60 * 60 * 1000);
  if (Number.isNaN(expiryDate.getTime()) || expiryDate <= issuedAt) throw creditError("许可证有效期必须晚于当前时间", "CREDIT_EXPIRY_INVALID", 400);
  const normalizedExpiry = expiryDate.toISOString();
  const id = crypto.randomUUID();
  const payloadBytes = Buffer.from(JSON.stringify({
    v: 1, jti: id, amt: amountMicros, iat: issuedAt.getTime(), exp: expiryDate.getTime(), max, iss: LICENSE_ISSUER,
  }), "utf8");
  const { privateKey } = ensureLicenseKeys();
  if (!privateKey) throw creditError("当前节点未配置许可证签名私钥", "CREDIT_LICENSE_SIGNING_UNAVAILABLE", 503);
  const raw = `${LICENSE_PREFIX}.${payloadBytes.toString("base64url")}.${crypto.sign(null, payloadBytes, privateKey).toString("base64url")}`;
  database.prepare(`
    INSERT INTO credit_activation_codes (
      id, code_hash, code_hint, amount_micros, max_redemptions,
      redeemed_count, expires_at, created_by_user_id, created_at, active
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1)
  `).run(id, hashActivationCode(raw), raw.slice(-8), amountMicros, max, normalizedExpiry, createdByUserId || null, issuedAt.toISOString());
  return { id, code: raw, licenseVersion: 1, amount: creditsToNumber(amountMicros), maxRedemptions: max, expiresAt: normalizedExpiry };
}

export function redeemCreditActivationCode(userId, code) {
  const normalized = normalizeActivationCode(code);
  if (normalized.length < 8 || normalized.length > 2048) throw creditError("激活码格式无效", "CREDIT_CODE_INVALID", 400);
  const user = getAppUser(userId);
  if (!user) throw creditError("用户不存在或已停用", "USER_NOT_FOUND", 404);
  database.exec("BEGIN IMMEDIATE");
  try {
    const now = new Date().toISOString();
    if (normalized.startsWith(`${LICENSE_PREFIX}.`)) {
      const { payload } = decodeSignedLicense(normalized);
      const existing = database.prepare("SELECT code_hash AS codeHash FROM credit_activation_codes WHERE id = ?").get(payload.jti);
      if (existing && existing.codeHash !== hashActivationCode(normalized)) throw creditError("许可证标识冲突", "CREDIT_LICENSE_ID_CONFLICT", 409);
      if (!existing) database.prepare(`
        INSERT INTO credit_activation_codes (
          id, code_hash, code_hint, amount_micros, max_redemptions,
          redeemed_count, expires_at, created_by_user_id, created_at, active
        ) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?, 1)
      `).run(payload.jti, hashActivationCode(normalized), normalized.slice(-8), payload.amt, payload.max, new Date(payload.exp).toISOString(), new Date(payload.iat).toISOString());
    }
    const activation = database.prepare(`
      SELECT id, code_hint AS codeHint, amount_micros AS amountMicros, max_redemptions AS maxRedemptions,
             redeemed_count AS redeemedCount, expires_at AS expiresAt
      FROM credit_activation_codes
      WHERE code_hash = ? AND active = 1
        AND (expires_at IS NULL OR expires_at > ?)
        AND redeemed_count < max_redemptions
    `).get(hashActivationCode(normalized), now);
    if (!activation) throw creditError("激活码无效、已过期或已兑换完", "CREDIT_CODE_INVALID", 400);
    const duplicate = database.prepare("SELECT 1 FROM credit_redemptions WHERE code_id = ?").get(activation.id);
    if (duplicate) throw creditError("当前工作台已经兑换过这个激活码", "CREDIT_CODE_ALREADY_REDEEMED", 409);
    const current = ensureCreditAccount(user.id);
    if (Number(current.balanceMicros || 0) + Number(activation.amountMicros) < 0) {
      throw creditError('共享积分余额不足，无法兑换此扣减码；本次未扣减，兑换码仍可使用', 'CREDIT_INSUFFICIENT_BALANCE', 402);
    }
    const nextBalance = assertCreditBalance(Number(current.balanceMicros || 0) + Number(activation.amountMicros || 0));
    database.prepare("UPDATE workspace_credit_account SET balance_micros = ?, updated_at = ? WHERE id = 1").run(nextBalance, now);
    database.prepare("UPDATE credit_activation_codes SET redeemed_count = redeemed_count + 1 WHERE id = ?").run(activation.id);
    database.prepare("INSERT INTO credit_redemptions (id, code_id, user_id, amount_micros, redeemed_at) VALUES (?, ?, ?, ?, ?)").run(crypto.randomUUID(), activation.id, user.id, activation.amountMicros, now);
    const deduction = activation.amountMicros < 0;
    insertCreditLedger({ userId: user.id, deltaMicros: activation.amountMicros, balanceAfterMicros: nextBalance, entryType: deduction ? "adjustment" : "grant", referenceId: activation.id, description: deduction ? "兑换扣减码" : "兑换激活码", metadata: { codeHint: `••••${activation.codeHint || ""}`, ...(deduction ? { source: 'credit_code_deduction' } : {}) } });
    database.exec("COMMIT");
    return { amount: creditsToNumber(activation.amountMicros), account: getCreditAccount(user.id) };
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function listCreditActivationCodes(limit = 100) {
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  return database.prepare(`
    SELECT id, code_hint AS codeHint, amount_micros AS amountMicros,
           max_redemptions AS maxRedemptions, redeemed_count AS redeemedCount,
           expires_at AS expiresAt, created_by_user_id AS createdByUserId,
           created_at AS createdAt, active
    FROM credit_activation_codes
    ORDER BY created_at DESC
    LIMIT ?
  `).all(safeLimit).map((row) => ({ ...row, amount: creditsToNumber(row.amountMicros), active: Boolean(row.active) }));
}

function avatarColorFor(value) {
  const colors = ["#4D6BFE", "#2F7DE1", "#159A8C", "#7A5AF8", "#D97706", "#DB3B67"];
  const hash = [...value].reduce((total, character) => ((total * 31) + character.codePointAt(0)) >>> 0, 7);
  return colors[hash % colors.length];
}

export function createAppUser({ name, role = "member", avatarColor = null, createdByUserId = null }) {
  const displayName = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!displayName) throw new Error("请输入用户名称");
  const normalizedRole = role === "admin" ? "admin" : "member";
  const normalizedColor = /^#[0-9a-f]{6}$/i.test(avatarColor || "") ? avatarColor : avatarColorFor(displayName);
  const id = crypto.randomUUID();
  database.prepare(`
    INSERT INTO app_users (
      id, display_name, role, avatar_color, is_active, created_by_user_id, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?)
  `).run(id, displayName, normalizedRole, normalizedColor, createdByUserId, new Date().toISOString());
  ensureCreditAccount(id);
  return getAppUser(id);
}

database.exec(`CREATE TABLE IF NOT EXISTS account_credentials (
 user_id TEXT PRIMARY KEY REFERENCES app_users(id), username TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', device_id TEXT, ip TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);`);
database.exec('CREATE TABLE IF NOT EXISTS account_migrations (version TEXT PRIMARY KEY)');

function accountPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
}

function ensureFixedWorkspaceUser() {
  let user = database.prepare('SELECT id FROM app_users WHERE id=?').get(WORKSPACE_USER_ID);
  if (!user) {
    const nameConflict = database.prepare('SELECT id FROM app_users WHERE display_name=? COLLATE NOCASE').get(WORKSPACE_USER_NAME);
    if (nameConflict) {
      database.prepare('UPDATE app_users SET display_name=? WHERE id=?')
        .run(`历史账号-${String(nameConflict.id).slice(0, 8)}`, nameConflict.id);
    }
    database.prepare(`INSERT INTO app_users (
      id, display_name, role, avatar_color, is_active, created_by_user_id, created_at
    ) VALUES (?, ?, 'member', '#2F7DE1', 1, 'admin', ?)`)
      .run(WORKSPACE_USER_ID, WORKSPACE_USER_NAME, new Date().toISOString());
    user = { id: WORKSPACE_USER_ID };
  }
  ensureCreditAccount(user.id);
}

ensureFixedWorkspaceUser();
database.exec('BEGIN IMMEDIATE');
try {
  if (!database.prepare('SELECT 1 FROM account_migrations WHERE version=?').get('password-approval-v1')) {
    database.prepare('UPDATE auth_sessions SET revoked_at=? WHERE revoked_at IS NULL').run(new Date().toISOString());
    database.prepare('INSERT INTO account_migrations VALUES (?)').run('password-approval-v1');
  }
  if (!database.prepare('SELECT 1 FROM account_migrations WHERE version=?').get('admin-only-v1')) {
    const deletedAt = new Date().toISOString();
    database.prepare("UPDATE account_credentials SET status='deleted' WHERE user_id != 'admin'").run();
    database.prepare("UPDATE app_users SET is_active=0 WHERE id != 'admin'").run();
    database.prepare("UPDATE auth_sessions SET revoked_at=? WHERE user_id != 'admin' AND revoked_at IS NULL").run(deletedAt);
    database.prepare('INSERT INTO account_migrations VALUES (?)').run('admin-only-v1');
  }
  if (!database.prepare('SELECT 1 FROM account_migrations WHERE version=?').get('fixed-workspace-accounts-v1')) {
    const migratedAt = new Date().toISOString();
    const usernameConflict = database.prepare('SELECT user_id AS userId FROM account_credentials WHERE username=? COLLATE NOCASE AND user_id!=?')
      .get(WORKSPACE_USERNAME, WORKSPACE_USER_ID);
    if (usernameConflict) {
      database.prepare('UPDATE account_credentials SET username=? WHERE user_id=?')
        .run(`archived-${usernameConflict.userId}`, usernameConflict.userId);
    }
    database.prepare(`INSERT OR IGNORE INTO account_credentials (
      user_id, username, password_hash, status, device_id, ip, created_at
    ) VALUES (?, ?, ?, 'approved', NULL, NULL, ?)`)
      .run(
        WORKSPACE_USER_ID,
        WORKSPACE_USERNAME,
        accountPasswordHash(process.env.YINGYAN_USER_PASSWORD || 'jingyu123'),
        migratedAt,
      );
    database.prepare("UPDATE account_credentials SET username=?, status='approved' WHERE user_id=?")
      .run(WORKSPACE_USERNAME, WORKSPACE_USER_ID);
    database.prepare("UPDATE account_credentials SET status='deleted' WHERE user_id NOT IN ('admin', ?)")
      .run(WORKSPACE_USER_ID);
    database.prepare("UPDATE app_users SET is_active=CASE WHEN id IN ('admin', ?) THEN 1 ELSE 0 END")
      .run(WORKSPACE_USER_ID);
    database.prepare("UPDATE app_users SET role='member' WHERE id=?").run(WORKSPACE_USER_ID);
    database.prepare("UPDATE auth_sessions SET revoked_at=? WHERE user_id NOT IN ('admin', ?) AND revoked_at IS NULL")
      .run(migratedAt, WORKSPACE_USER_ID);
    database.prepare('INSERT INTO account_migrations VALUES (?)').run('fixed-workspace-accounts-v1');
  }
  database.exec('COMMIT');
} catch(error) { database.exec('ROLLBACK'); throw error; }
export function accountStatus(id) {
  return database.prepare('SELECT status FROM account_credentials WHERE user_id = ?').get(id)?.status;
}
export function accountList() {
  return database.prepare(`SELECT u.id, u.display_name AS name, u.role, c.username,
    CASE WHEN u.role='admin' THEN 'admin' ELSE COALESCE(c.status,'legacy') END AS status,
    c.device_id AS deviceId,c.ip,COALESCE(c.created_at,u.created_at) AS createdAt
    FROM app_users u LEFT JOIN account_credentials c ON u.id=c.user_id
    WHERE u.is_active=1 AND (c.status IS NULL OR c.status != 'deleted')
    ORDER BY CASE u.id WHEN 'admin' THEN 0 WHEN '${WORKSPACE_USER_ID}' THEN 1 ELSE 2 END, u.created_at ASC`).all();
}
export function registerAccount({ username, password, name }, context, approved = false) {
  void username; void password; void name; void context; void approved;
  throw Object.assign(new Error('当前仅支持固定工作台账号'), { statusCode: 403, code: 'FIXED_ACCOUNT_MODE' });
}
export function authenticateAccount(username, password) {
  const requestedUsername = String(username || WORKSPACE_USERNAME).trim().toLowerCase();
  const row = requestedUsername === WORKSPACE_USERNAME
    ? database.prepare('SELECT * FROM account_credentials WHERE user_id=? AND username=?').get(WORKSPACE_USER_ID, WORKSPACE_USERNAME)
    : null;
  const [salt,hash] = (row?.password_hash || 'invalid:' + '00'.repeat(64)).split(':');
  const valid = crypto.timingSafeEqual(crypto.scryptSync(String(password || ''),salt,64),Buffer.from(hash,'hex'));
  if (!row || !valid) throw Object.assign(new Error('账号或密码错误'),{statusCode:401});
  if (row.status !== 'approved') throw Object.assign(new Error('账号尚未开通或已停用，请联系管理员'),{statusCode:403});
  return getAppUser(row.user_id);
}
export function verifyLicenseIssuancePassword(password) {
  const expected = crypto.scryptSync(process.env.YINGYAN_LICENSE_ISSUANCE_PASSWORD || "fo9c@ai", "yingyan-license-issuance-v1", 64);
  return crypto.timingSafeEqual(expected, crypto.scryptSync(String(password || ""), "yingyan-license-issuance-v1", 64));
}
export function changeAccountStatus(id,status) {
  if (!['approved','disabled','deleted'].includes(status)) throw Object.assign(new Error('状态无效'),{statusCode:400});
  if (id === 'admin' || id === WORKSPACE_USER_ID) throw Object.assign(new Error('固定账户不能停用或删除'),{statusCode:400});
  const credential = database.prepare('SELECT status FROM account_credentials WHERE user_id=?').get(id);
  if (!credential) throw Object.assign(new Error('账号不存在'),{statusCode:404});
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare('UPDATE account_credentials SET status=? WHERE user_id=?').run(status,id);
    database.prepare('UPDATE app_users SET is_active=? WHERE id=?').run(status === 'deleted' ? 0 : 1,id);
    if (status === 'disabled' || status === 'deleted') {
      database.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(new Date().toISOString(),id);
    }
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

export function updateAccount(id, { name, password, role } = {}) {
  if (id === 'admin') throw Object.assign(new Error('管理员账户不在此处修改'), { statusCode: 400 });
  if (id !== WORKSPACE_USER_ID) throw Object.assign(new Error('当前仅支持固定工作台账号'), { statusCode: 404 });
  const current = database.prepare(`SELECT u.id, u.display_name AS name, u.role, c.username, c.status
    FROM app_users u JOIN account_credentials c ON c.user_id=u.id
    WHERE u.id=? AND u.is_active=1 AND c.status!='deleted'`).get(id);
  if (!current) throw Object.assign(new Error('账号不存在'), { statusCode: 404 });
  const nextName = name === undefined ? current.name : String(name || '').trim().replace(/\s+/g, ' ');
  if (!nextName) throw Object.assign(new Error('显示名称不能为空'), { statusCode: 400 });
  const nextPassword = password === undefined || password === '' ? null : String(password);
  if (role !== undefined && role !== 'member') throw Object.assign(new Error('工作台账号不能获得管理员权限'), { statusCode: 400 });
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare("UPDATE app_users SET display_name=?, role='member', is_active=1 WHERE id=?").run(nextName,id);
    database.prepare("UPDATE account_credentials SET status='approved' WHERE user_id=?").run(id);
    if (nextPassword) {
      database.prepare('UPDATE account_credentials SET password_hash=? WHERE user_id=?').run(accountPasswordHash(nextPassword),id);
    }
    if (nextPassword) database.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(new Date().toISOString(),id);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    if (String(error.message).includes('UNIQUE')) throw Object.assign(new Error('名称已被使用'), { statusCode: 409 });
    throw error;
  }
  return accountList().find((account) => account.id === id);
}

function mapDeviceBinding(row) {
  if (!row) return null;
  return {
    deviceId: row.deviceId,
    userId: row.userId,
    source: row.source,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    user: row.displayName ? mapUser({
      id: row.userId,
      displayName: row.displayName,
      role: row.userRole,
      avatarColor: row.avatarColor,
      isActive: row.userIsActive,
      createdByUserId: row.userCreatedByUserId,
      createdAt: row.userCreatedAt,
    }) : null,
  };
}

const DEVICE_BINDING_COLUMNS = `
  b.device_id AS deviceId, b.user_id AS userId, b.source,
  b.created_at AS createdAt, b.updated_at AS updatedAt,
  u.display_name AS displayName, u.role AS userRole, u.avatar_color AS avatarColor,
  u.is_active AS userIsActive, u.created_by_user_id AS userCreatedByUserId,
  u.created_at AS userCreatedAt
`;

export function getDeviceBinding(deviceId) {
  if (typeof deviceId !== "string" || !deviceId.trim()) return null;
  return mapDeviceBinding(database.prepare(`
    SELECT ${DEVICE_BINDING_COLUMNS}
    FROM device_bindings b
    LEFT JOIN app_users u ON u.id = b.user_id
    WHERE b.device_id = ?
  `).get(deviceId.trim()));
}

export function hasBoundAdminIdentity() {
  return Boolean(database.prepare(`
    SELECT 1
    FROM device_bindings b
    JOIN app_users u ON u.id = b.user_id
    WHERE u.is_active = 1 AND u.role = 'admin'
    LIMIT 1
  `).get());
}

function deviceBindingError(message, code, statusCode) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

export function bindDeviceIdentity({ deviceId, userId, source = "manual" }) {
  const normalizedDeviceId = typeof deviceId === "string" ? deviceId.trim() : "";
  if (!normalizedDeviceId) {
    throw deviceBindingError("无法识别当前设备", "DEVICE_ID_REQUIRED", 400);
  }
  const user = getAppUser(userId);
  if (!user) throw deviceBindingError("用户不存在或已停用", "USER_NOT_FOUND", 404);
  const existing = getDeviceBinding(normalizedDeviceId);
  if (existing) {
    if (existing.userId === user.id) return existing;
    throw deviceBindingError("当前设备已绑定其他身份", "DEVICE_ALREADY_BOUND", 409);
  }
  const now = new Date().toISOString();
  try {
    database.prepare(`
      INSERT INTO device_bindings (device_id, user_id, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(normalizedDeviceId, user.id, String(source || "manual").slice(0, 80), now, now);
  } catch (error) {
    if (/UNIQUE constraint failed: device_bindings\.device_id/i.test(error.message)) {
      throw deviceBindingError("当前设备已绑定身份", "DEVICE_ALREADY_BOUND", 409);
    }
    throw error;
  }
  return getDeviceBinding(normalizedDeviceId);
}

export function createDeviceBoundUser({ deviceId, name, role = "member", avatarColor = null }) {
  const normalizedDeviceId = typeof deviceId === "string" ? deviceId.trim() : "";
  if (!normalizedDeviceId) {
    throw deviceBindingError("无法识别当前设备", "DEVICE_ID_REQUIRED", 400);
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    if (getDeviceBinding(normalizedDeviceId)) {
      throw deviceBindingError("当前设备已有绑定身份，不能再创建", "DEVICE_ALREADY_BOUND", 409);
    }
    const user = createAppUser({
      name,
      role: role === "admin" ? "admin" : "member",
      avatarColor,
      createdByUserId: null,
    });
    const now = new Date().toISOString();
    database.prepare(`
      INSERT INTO device_bindings (device_id, user_id, source, created_at, updated_at)
      VALUES (?, ?, 'identity_create', ?, ?)
    `).run(normalizedDeviceId, user.id, now, now);
    database.exec("COMMIT");
    return { user, binding: getDeviceBinding(normalizedDeviceId) };
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    if (/UNIQUE constraint failed: app_users\.display_name/i.test(error.message)) {
      throw deviceBindingError("该用户名称已存在", "USER_NAME_EXISTS", 409);
    }
    if (/UNIQUE constraint failed: device_bindings\.device_id/i.test(error.message)) {
      throw deviceBindingError("当前设备已有绑定身份，不能再创建", "DEVICE_ALREADY_BOUND", 409);
    }
    throw error;
  }
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

function mapSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId || null,
    clientInstanceId: row.clientInstanceId || null,
    ipAddress: row.ipAddress || "",
    userAgent: row.userAgent || "",
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt || null,
    user: row.displayName ? mapUser({
      id: row.userId,
      displayName: row.displayName,
      role: row.userRole,
      avatarColor: row.avatarColor,
      isActive: row.userIsActive,
      createdByUserId: row.userCreatedByUserId,
      createdAt: row.userCreatedAt,
    }) : null,
  };
}

const SESSION_COLUMNS = `
  s.id, s.user_id AS userId, s.device_id AS deviceId,
  s.client_instance_id AS clientInstanceId,
  s.ip_address AS ipAddress, s.user_agent AS userAgent,
  s.created_at AS createdAt, s.expires_at AS expiresAt, s.revoked_at AS revokedAt,
  u.display_name AS displayName, u.role AS userRole, u.avatar_color AS avatarColor,
  u.is_active AS userIsActive, u.created_by_user_id AS userCreatedByUserId,
  u.created_at AS userCreatedAt
`;

export function createAuthSession({ userId, deviceId = null, clientInstanceId = null, ipAddress = "", userAgent = "", maxAgeSeconds = 30 * 24 * 60 * 60 }) {
  const user = getAppUser(userId);
  if (!user) throw new Error("用户不存在或已停用");
  const token = crypto.randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + maxAgeSeconds * 1000);
  database.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, user_id, device_id, client_instance_id, ip_address, user_agent,
      created_at, expires_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    id,
    tokenHash(token),
    user.id,
    deviceId || null,
    clientInstanceId || null,
    String(ipAddress || "").slice(0, 128),
    String(userAgent || "").slice(0, 1024),
    createdAt.toISOString(),
    expiresAt.toISOString(),
  );
  return {
    token,
    session: mapSession(database.prepare(`
      SELECT ${SESSION_COLUMNS}
      FROM auth_sessions s
      JOIN app_users u ON u.id = s.user_id
      WHERE s.id = ?
    `).get(id)),
  };
}

export function getAuthSession(token) {
  if (typeof token !== "string" || token.length < 32 || token.length > 256) return null;
  return mapSession(database.prepare(`
    SELECT ${SESSION_COLUMNS}
    FROM auth_sessions s
    JOIN app_users u ON u.id = s.user_id
    WHERE s.token_hash = ?
      AND s.revoked_at IS NULL
      AND s.expires_at > ?
      AND u.is_active = 1
  `).get(tokenHash(token), new Date().toISOString()));
}

export function revokeAuthSession(token) {
  const session = getAuthSession(token);
  if (!session) return null;
  database.prepare(`
    UPDATE auth_sessions SET revoked_at = ?
    WHERE id = ? AND revoked_at IS NULL
  `).run(new Date().toISOString(), session.id);
  return session;
}

export function getSuggestedUser({ deviceId = null, ipAddress = "" } = {}) {
  void ipAddress;
  return getDeviceBinding(deviceId)?.user || null;
}

const SENSITIVE_AUDIT_KEYS = new Set([
  "apikey", "authorization", "cookie", "password", "secret", "clientsecret",
  "token", "accesstoken", "refreshtoken", "sessiontoken", "idtoken", "authtoken",
  "credential", "credentials", "b64json", "base64", "dataurl",
]);
const BASE64_DATA_URL = /^data:[^;,]*;base64,/i;
const POSSIBLE_ENCODED_BLOB = /^[A-Za-z0-9+/_=-]+$/;

function sensitiveAuditKey(key) {
  return SENSITIVE_AUDIT_KEYS.has(String(key || "").replace(/[^a-z0-9]/gi, "").toLowerCase());
}

function redactAuditText(value) {
  let text = String(value || "");
  text = text
    .replace(/data:[^;,\s]+;base64,[A-Za-z0-9+/=_-]+/gi, "<base64 omitted>")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer <redacted>")
    .replace(/((?:api[-_]?key|authorization|cookie|password|secret|token|credential)[\"']?\s*[:=]\s*)[\"']?[^\"',}\s]+/gi, "$1<redacted>")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "<api key redacted>");
  try {
    const url = new URL(text);
    if ([...url.searchParams.keys()].some((key) => /(signature|credential|token|access[-_]?key|x-amz|security)/i.test(key))) {
      text = `${url.origin}${url.pathname}?<signed query redacted>`;
    }
  } catch {}
  return text;
}

function sanitizeAuditValue(value, key = "", depth = 0) {
  if (sensitiveAuditKey(key)) return "<redacted>";
  if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") return value ?? null;
  if (typeof value === "string") {
    if (BASE64_DATA_URL.test(value)) return "<base64 omitted>";
    if (value.length > 1024 && POSSIBLE_ENCODED_BLOB.test(value)) return `<encoded data omitted · ${value.length} chars>`;
    const trimmed = value.trim();
    if (trimmed.length <= 200000 && ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]")))) {
      try { return sanitizeAuditValue(JSON.parse(trimmed), key, depth + 1); } catch {}
    }
    return redactAuditText(value).slice(0, 20000);
  }
  if (depth >= 8) return "<nested data omitted>";
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeAuditValue(item, key, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).slice(0, 200).map(([childKey, childValue]) => [
      childKey,
      sanitizeAuditValue(childValue, childKey, depth + 1),
    ]));
  }
  return String(value).slice(0, 2000);
}

export function recordAuditEvent({
  action,
  outcome,
  actorUserId = null,
  actorName = null,
  actorRole = null,
  sessionId = null,
  deviceId = null,
  clientInstanceId = null,
  ipAddress = "",
  userAgent = "",
  targetType = null,
  targetId = null,
  details = {},
  errorMessage = null,
}) {
  const actor = actorUserId ? getAppUser(actorUserId) : null;
  const safeDetails = sanitizeAuditValue(details);
  const id = crypto.randomUUID();
  database.prepare(`
    INSERT INTO audit_events (
      id, action, outcome, actor_user_id, actor_name, actor_role, session_id,
      device_id, client_instance_id, ip_address, user_agent, target_type, target_id,
      details_json, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(action || "unknown").slice(0, 120),
    outcome === "success" ? "success" : "failure",
    actorUserId || null,
    actorName || actor?.name || null,
    actorRole || actor?.role || null,
    sessionId || null,
    deviceId || null,
    clientInstanceId || null,
    String(ipAddress || "").slice(0, 128),
    String(userAgent || "").slice(0, 1024),
    targetType ? String(targetType).slice(0, 80) : null,
    targetId ? String(targetId).slice(0, 160) : null,
    JSON.stringify(safeDetails),
    errorMessage ? redactAuditText(errorMessage).slice(0, 4000) : null,
    new Date().toISOString(),
  );
  return id;
}

export function listAuditEvents({ userId = null, action = null, outcome = null, before = null, limit = 100 } = {}) {
  const where = [];
  const values = [];
  if (userId) {
    where.push("actor_user_id = ?");
    values.push(userId);
  }
  if (action) {
    where.push("action = ?");
    values.push(action);
  }
  if (outcome === "success" || outcome === "failure") {
    where.push("outcome = ?");
    values.push(outcome);
  }
  if (before) {
    where.push("created_at < ?");
    values.push(before);
  }
  const normalizedLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  const rows = database.prepare(`
    SELECT id, action, outcome, actor_user_id AS actorUserId,
           actor_name AS actorName, actor_role AS actorRole,
           session_id AS sessionId, device_id AS deviceId,
           client_instance_id AS clientInstanceId,
           ip_address AS ipAddress, user_agent AS userAgent,
           target_type AS targetType, target_id AS targetId,
           details_json AS detailsJson, error_message AS errorMessage,
           created_at AS createdAt
    FROM audit_events
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `).all(...values, normalizedLimit);
  return rows.map(({ detailsJson, ...event }) => ({
    ...event,
    details: parseJson(detailsJson, {}),
  }));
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

// Packaged desktop builds may provide a one-time provider seed. It is copied
// into the writable user-data database on first launch; subsequent launches
// continue using the locally encrypted configuration.
const providerSeedPath = process.env.YINGYAN_PROVIDER_SEED || "";
if (!providerRow() && providerSeedPath && fs.existsSync(providerSeedPath)) {
  try {
    const seed = JSON.parse(fs.readFileSync(providerSeedPath, "utf8"));
    if (seed && typeof seed === "object" && typeof seed.apiKey === "string" && seed.apiKey.trim()) {
      saveProvider(seed);
    }
  } catch {
    // A missing or invalid seed should leave the app usable; Settings can
    // still configure the provider interactively.
  }
}

function historyVisibilityPredicate(typeSql, idSql, includeInternal, recordVisibility, sourceScope = "all") {
  const internal = `EXISTS (SELECT 1 FROM record_visibility v WHERE v.record_type = ${typeSql} AND v.record_id = ${idSql} AND v.visibility = 'internal')`;
  const origin = `COALESCE((SELECT origin_type FROM record_visibility v WHERE v.record_type = ${typeSql} AND v.record_id = ${idSql}), 'unknown')`;
  if (sourceScope === "user" || sourceScope === "generated_internal") {
    const generatedInternally = `EXISTS (SELECT 1 FROM record_visibility v WHERE v.record_type = ${typeSql} AND v.record_id = ${idSql} AND (v.origin_type = 'workflow' OR TRIM(v.workflow_type) != '' OR v.visibility = 'internal'))`;
    const source = sourceScope === "user" ? `NOT ${generatedInternally}` : generatedInternally;
    if (recordVisibility === "internal") return includeInternal ? `(${internal} AND ${source})` : "0";
    if (!includeInternal || recordVisibility === "workspace") return `(NOT ${internal} AND ${source})`;
    return source;
  }
  if (sourceScope === "internal") return includeInternal ? internal : "0";
  if (sourceScope === "workflow") return `(${origin} = 'workflow' AND NOT ${internal})`;
  const source = ["direct", "upload", "builtin", "unknown"].includes(sourceScope) ? ` AND ${origin} = '${sourceScope}'` : "";
  if (recordVisibility === "internal") return includeInternal ? internal : "0";
  if (!includeInternal || recordVisibility === "workspace") return `(NOT ${internal}${source})`;
  return `(1${source})`;
}

export function listConversations(ownerUserId = null, { includeInternal = true, recordVisibility = "all", sourceScope = "all" } = {}) {
  const statement = database.prepare(`
    SELECT c.id, c.title, c.model, c.owner_user_id AS ownerUserId,
           c.created_at AS createdAt, c.updated_at AS updatedAt,
           COUNT(m.id) AS messageCount
    FROM conversations c
    LEFT JOIN messages m ON m.conversation_id = c.id
    WHERE (? IS NULL OR c.owner_user_id = ?)
      AND ${liveRecordPredicate("'conversation'", "c.id")}
      AND ${historyVisibilityPredicate("'conversation'", "c.id", includeInternal, recordVisibility, sourceScope)}
    GROUP BY c.id
    ORDER BY c.updated_at DESC
    LIMIT 50
  `);
  return statement.all(ownerUserId, ownerUserId);
}

export function getConversation(id) {
  const conversation = database.prepare(`
    SELECT id, title, model, system_prompt AS systemPrompt, owner_user_id AS ownerUserId,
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
    SELECT id, model, owner_user_id AS ownerUserId, analysis_run_id AS analysisRunId,
           request_json AS requestJson, parameters_json AS parametersJson,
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

export function saveExchange({ conversationId, title, model, systemPrompt = "", prompt, attachments, answer, request = null, parameters = {}, response = null, usage = null, latencyMs = null, requestId = null, ownerUserId = null, analysisRunId = null }) {
  const id = conversationId || crypto.randomUUID();
  if (recordLifecycle.isDeleted("conversation", id)) throw Object.assign(new Error("文字记录已删除，请创建新对话"), { statusCode: 410, code: "RECORD_DELETED" });
  const now = new Date().toISOString();
  const exists = database.prepare("SELECT id, owner_user_id AS ownerUserId FROM conversations WHERE id = ?").get(id);

  if (exists) {
    database.prepare("UPDATE conversations SET model = ?, system_prompt = ?, owner_user_id = COALESCE(owner_user_id, ?), updated_at = ? WHERE id = ?")
      .run(model, systemPrompt, ownerUserId, now, id);
  } else {
    database.prepare(`
      INSERT INTO conversations (id, title, model, system_prompt, owner_user_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, title, model, systemPrompt, ownerUserId, now, now);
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
      latency_ms, request_id, created_at, owner_user_id, analysis_run_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    ownerUserId,
    typeof analysisRunId === "string" && analysisRunId.trim() && analysisRunId.trim().length <= 160 ? analysisRunId.trim() : null,
  );
  return getConversation(id);
}

export function deleteConversation(id, options = {}) {
  if (!getConversation(id)) return false;
  return recordLifecycle.remove("conversation", id, options).deleted;
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

const COLLECTOR_RECORD_COLUMNS = `
  id,
  owner_user_id AS ownerUserId,
  platform,
  content_id AS contentId,
  source_url AS sourceUrl,
  canonical_url AS canonicalUrl,
  result_json AS resultJson,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

function mapCollectorRecord(row) {
  if (!row) return null;
  const { resultJson, ...record } = row;
  return { ...record, result: parseJson(resultJson, {}) };
}

export function listCollectorRecords(ownerUserId, limit = 50) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  return database.prepare(`
    SELECT ${COLLECTOR_RECORD_COLUMNS}
    FROM collector_records
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'collector_record'", "id")}
    ORDER BY updated_at DESC
    LIMIT ?
  `).all(ownerUserId, ownerUserId, safeLimit).map(mapCollectorRecord);
}

export function collectorRecordsForMedia(assetId, ownerUserId) {
  if (!/^[a-f0-9]{64}$/.test(String(assetId))) return [];
  return database.prepare(`
    SELECT ${COLLECTOR_RECORD_COLUMNS} FROM collector_records
    WHERE (? IS NULL OR owner_user_id = ?) AND instr(result_json, ?) > 0
  `).all(ownerUserId, ownerUserId, assetId).map(mapCollectorRecord);
}

export function getCollectorRecord(id, ownerUserId) {
  return mapCollectorRecord(database.prepare(`
    SELECT ${COLLECTOR_RECORD_COLUMNS}
    FROM collector_records
    WHERE id = ? AND (? IS NULL OR owner_user_id = ?)
  `).get(id, ownerUserId, ownerUserId));
}

export function collectorAssetReferenceCount(assetId, ownerUserId = null) {
  const normalizedId = String(assetId || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedId)) return 0;
  if (ownerUserId) {
    return database.prepare(`
      SELECT COUNT(*) AS count
      FROM collector_records
      WHERE owner_user_id = ? AND instr(result_json, ?) > 0
    `).get(ownerUserId, normalizedId).count;
  }
  return database.prepare(`
    SELECT COUNT(*) AS count
    FROM collector_records
    WHERE instr(result_json, ?) > 0
  `).get(normalizedId).count;
}

export function deleteCollectorRecord(id, ownerUserId, options = {}) {
  if (!getCollectorRecord(id, ownerUserId)) return { deleted: false };
  return recordLifecycle.remove("collector_record", id, options);
}

export function saveCollectorRecord({
  ownerUserId,
  platform,
  contentId,
  sourceUrl,
  canonicalUrl,
  result,
}) {
  const existing = database.prepare(`
    SELECT id, created_at AS createdAt
    FROM collector_records
    WHERE owner_user_id = ? AND platform = ? AND content_id = ?
  `).get(ownerUserId, platform, contentId);
  if (existing && recordLifecycle.isDeleted("collector_record", existing.id)) {
    throw Object.assign(new Error("该采集记录已删除，已归档内容不会被重新采集覆盖"), { statusCode: 410, code: "RECORD_DELETED" });
  }
  const id = existing?.id || crypto.randomUUID();
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO collector_records (
      id, owner_user_id, platform, content_id, source_url,
      canonical_url, result_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, platform, content_id) DO UPDATE SET
      source_url = excluded.source_url,
      canonical_url = excluded.canonical_url,
      result_json = excluded.result_json,
      updated_at = excluded.updated_at
  `).run(
    id,
    ownerUserId,
    platform,
    contentId,
    sourceUrl,
    canonicalUrl,
    JSON.stringify(result || {}),
    existing?.createdAt || now,
    now,
  );
  return getCollectorRecord(id, ownerUserId);
}

// Video breakdown history and reusable knowledge are intentionally kept in
// owner-scoped tables.  Thumbnails are renderer-local data URLs and are not
// persisted here; this keeps the database small and avoids storing raw media
// bytes in records or audit events.
const BREAKDOWN_COLUMNS = `
  id,
  owner_user_id AS ownerUserId,
  stable_key AS stableKey,
  source_name AS sourceName,
  source_mime_type AS sourceMimeType,
  source_byte_size AS sourceByteSize,
  facts_json AS factsJson,
  transcript_text AS transcript,
  segments_json AS segmentsJson,
  transcript_segments_json AS transcriptSegmentsJson,
  analysis_status AS analysisStatus,
  analysis_stage AS analysisStage,
  analysis_error_code AS analysisErrorCode,
  analysis_error_message AS analysisErrorMessage,
  asr_run_id AS asrRunId,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

const BREAKDOWN_ANALYSIS_STAGES = new Set([
  "idle",
  "scanning",
  "queued",
  "transcribing",
  "analyzing",
  "ready",
  "failed",
]);

function sanitizeBreakdownValue(value, depth = 0, lossless = false) {
  if (depth > (lossless ? 24 : 10) || value == null) return value == null ? value : null;
  if (typeof value === "string") {
    // Data URLs can contain the complete source video/frame and signed URLs
    // can leak access tokens. They are never useful in a durable breakdown
    // record, so replace them with a small explicit marker.
    if (/^data:/i.test(value)) return "<inline media omitted>";
    return lossless ? value : value.slice(0, 120_000);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return (lossless ? value : value.slice(0, 500)).map((item) => sanitizeBreakdownValue(item, depth + 1, lossless));
  if (typeof value !== "object") return null;
  return Object.fromEntries((lossless ? Object.entries(value) : Object.entries(value).slice(0, 300)).flatMap(([key, item]) => {
    if (/(?:token|cookie|authorization|api.?key|password|secret|session)/i.test(key)) return [];
    if (/(?:url|uri)$/i.test(key) && typeof item === "string") return [[key, "<url omitted>"]];
    return [[key, sanitizeBreakdownValue(item, depth + 1, lossless)]];
  }));
}

function safeJson(value, fallback) {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(fallback);
  }
}

function sanitizeBreakdownSegments(value, durationSeconds = null, lossless = false) {
  if (!Array.isArray(value)) return [];
  if (lossless && value.length > BREAKDOWN_REPORT_LIMITS.maxSections) {
    throw Object.assign(new Error("剧情板块超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
  }
  const parsedDuration = Number(durationSeconds);
  const duration = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null;
  const preserveText = (candidate, legacyLimit) => lossless ? String(candidate ?? "") : String(candidate ?? "").slice(0, legacyLimit);
  return (lossless ? value : value.slice(0, 200)).map((item, index) => {
    const rawStart = Number(item?.start);
    const rawEnd = Number(item?.end);
    if (lossless && (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawStart < 0
      || rawEnd <= rawStart || duration != null && rawEnd > duration)) {
      throw Object.assign(new Error("剧情板块的测量时间无效，请重新分析"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
    const start = Number.isFinite(rawStart)
      ? Math.min(duration ?? Number.MAX_SAFE_INTEGER, Math.max(0, rawStart))
      : 0;
    const end = Number.isFinite(rawEnd)
      ? Math.min(duration ?? Number.MAX_SAFE_INTEGER, Math.max(start, rawEnd))
      : start;
    const labels = item?.labels && typeof item.labels === "object" && !Array.isArray(item.labels)
      ? Object.fromEntries((lossless ? Object.entries(item.labels) : Object.entries(item.labels).slice(0, 30)).map(([key, value]) => [preserveText(key, 60), preserveText(value, 400)]))
      : {};
    const reviewStatus = ["review", "approved", "reconsider", "rejected"].includes(item?.reviewStatus)
      ? item.reviewStatus
      : "review";
    const keepLevel = ["必须保留", "可替换", "加分", "不适合", "待校准"].includes(item?.keepLevel)
      ? item.keepLevel
      : "待校准";
    return {
      id: preserveText(item?.id || `segment-${index + 1}`, 120),
      start,
      end,
      title: preserveText(item?.title, 160),
      tag: preserveText(item?.tag, 64),
      summary: preserveText(item?.summary, 3000),
      purpose: preserveText(item?.purpose, 600),
      reviewStatus,
      keepLevel,
      ...(item?.reviewNote ? { reviewNote: preserveText(item.reviewNote, 1200) } : {}),
      ...(Object.keys(labels).length ? { labels } : {}),
      ...(item?.evidence && typeof item.evidence === "object" && !Array.isArray(item.evidence)
        ? { evidence: sanitizeBreakdownValue(item.evidence, 0, lossless) }
        : {}),
      ...(lossless ? Object.fromEntries([
        "sentenceIds", "shotIds", "startSentenceIndex", "endSentenceIndex",
        "startBoundaryId", "endBoundaryId", "boundarySource", "transition",
        "representativeFrameTime", "evidenceFrameTime", "evidenceUnavailableReason",
      ].filter((key) => item?.[key] != null).map((key) => [key, sanitizeBreakdownValue(item[key], 0, true)])) : {}),
    };
  });
}

function sanitizeTranscriptSegments(value, durationSeconds = null, lossless = false) {
  if (!Array.isArray(value)) return [];
  if (lossless && value.length > BREAKDOWN_REPORT_LIMITS.maxSentences) {
    throw Object.assign(new Error("视频文案超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
  }
  const parsedDuration = Number(durationSeconds);
  const duration = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null;
  const normalizeUnit = (candidate) => {
    const unit = String(candidate || "").trim().toLowerCase();
    if (["ms", "msec", "msecs", "millisecond", "milliseconds"].includes(unit)) return "ms";
    if (["s", "sec", "secs", "second", "seconds"].includes(unit)) return "s";
    return "";
  };
  const readUnit = (item) => {
    for (const key of ["timeUnit", "time_unit", "timestampUnit", "timestamp_unit", "unit"]) {
      const unit = normalizeUnit(item?.[key]);
      if (unit) return unit;
    }
    // Filetrans and several DashScope adapters use these names exclusively
    // for millisecond timestamps.  Do not leave them in the persisted record
    // as if they were seconds.
    if (["begin_time", "end_time", "begin_ms", "end_ms", "start_ms", "end_ms", "startMs", "endMs", "beginMs", "endMs"].some((key) => item?.[key] != null)) return "ms";
    if (["start_seconds", "end_seconds", "startSeconds", "endSeconds"].some((key) => item?.[key] != null)) return "s";
    return "s";
  };
  const readTimestamp = (item, side) => {
    const explicitKeys = side === "start"
      ? ["start_ms", "begin_ms", "startMs", "beginMs", "begin_time", "start_time_ms"]
      : ["end_ms", "finish_ms", "endMs", "finishMs", "end_time", "end_time_ms"];
    const explicitSecondsKeys = side === "start" ? ["start_seconds", "startSeconds"] : ["end_seconds", "endSeconds"];
    for (const key of explicitKeys) {
      const number = Number(item?.[key]);
      if (Number.isFinite(number)) return number * 0.001;
    }
    for (const key of explicitSecondsKeys) {
      const number = Number(item?.[key]);
      if (Number.isFinite(number)) return number;
    }
    const keys = side === "start"
      ? ["start", "begin", "from", "startTime", "beginTime", "start_time"]
      : ["end", "finish", "to", "endTime", "finishTime", "end_time"];
    const unit = readUnit(item);
    for (const key of keys) {
      const number = Number(item?.[key]);
      if (Number.isFinite(number)) return number * (unit === "ms" ? 0.001 : 1);
    }
    return null;
  };
  const normalized = (lossless ? value : value.slice(0, 500)).map((item, index) => {
    const rawStart = readTimestamp(item, "start");
    const rawEnd = readTimestamp(item, "end");
    if (lossless && (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawStart < 0
      || rawEnd <= rawStart || duration != null && rawEnd > duration)) {
      throw Object.assign(new Error("原片文案的测量时间无效，请重新识别"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
    const start = Number.isFinite(rawStart)
      ? Math.min(duration ?? Number.MAX_SAFE_INTEGER, Math.max(0, rawStart))
      : 0;
    const end = Number.isFinite(rawEnd)
      ? Math.min(duration ?? Number.MAX_SAFE_INTEGER, Math.max(start, rawEnd))
      : start;
    const textValue = [item?.text, item?.sentence, item?.content]
      .map((candidate) => candidate && typeof candidate === "object"
        ? (candidate.text ?? candidate.content ?? candidate.sentence)
        : candidate)
      .find((candidate) => typeof candidate === "string" || typeof candidate === "number");
    if (lossless && (!String(textValue ?? "").trim() || String(textValue).length > BREAKDOWN_REPORT_LIMITS.maxTextChars)) {
      throw Object.assign(new Error("原片文案缺失或超出单句容量，请重新识别"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
    return {
      id: lossless ? String(item?.id || `transcript-${index + 1}`) : String(item?.id || `transcript-${index + 1}`).slice(0, 120),
      start: lossless ? start : Math.round(start * 1000) / 1000,
      end: lossless ? end : Math.round(end * 1000) / 1000,
      text: lossless ? String(textValue ?? "") : String(textValue ?? "").slice(0, 6000),
      // Values are normalized before persistence; retaining an explicit unit
      // makes the storage contract unambiguous for older clients that read
      // the JSON column directly.
      timeUnit: "s",
      ...(item?.speakerId != null || item?.speaker_id != null
        ? { speakerId: lossless ? String(item.speakerId ?? item.speaker_id) : String(item.speakerId ?? item.speaker_id).slice(0, 80) }
        : {}),
      ...(item?.estimated != null ? { estimated: Boolean(item.estimated) } : {}),
    };
  }).filter((item) => item.text && item.end > item.start);
  if (lossless && normalized.reduce((total, item) => total + item.text.length, 0) > BREAKDOWN_REPORT_LIMITS.maxTranscriptChars) {
    throw Object.assign(new Error("视频文案超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
  }
  return normalized;
}

function mapBreakdownRecord(row) {
  if (!row) return null;
  const { factsJson, segmentsJson, transcriptSegmentsJson, ...record } = row;
  return {
    ...record,
    facts: parseJson(factsJson, {}),
    segments: parseJson(segmentsJson, []),
    transcriptSegments: parseJson(transcriptSegmentsJson, []),
    executionState: breakdownExecution.runtimeState(row),
  };
}

export function listVideoBreakdownRecords(ownerUserId, limit = 50) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  return database.prepare(`
    SELECT ${BREAKDOWN_COLUMNS}
    FROM video_breakdown_records
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'video_breakdown_record'", "id")}
    ORDER BY updated_at DESC
    LIMIT ?
  `).all(ownerUserId, ownerUserId, safeLimit).map(row => getVideoBreakdownRecord(row.id, ownerUserId));
}

export function getVideoBreakdownRecord(id, ownerUserId) {
  const visible = database.prepare("SELECT id FROM video_breakdown_records WHERE id=? AND (? IS NULL OR owner_user_id=?)").get(id, ownerUserId, ownerUserId);
  if (!visible) return null;
  breakdownExecution.reconcile(id);
  return mapBreakdownRecord(database.prepare(`
    SELECT ${BREAKDOWN_COLUMNS}
    FROM video_breakdown_records
    WHERE id = ? AND (? IS NULL OR owner_user_id = ?)
  `).get(id, ownerUserId, ownerUserId));
}

// Read-only recovery: never starts a provider call, updates the archive or
// reconciles a task. Only exchanges belonging to this current run are eligible.
export function getVideoBreakdownRecovery(id) {
  const record = mapBreakdownRecord(database.prepare(`
    SELECT ${BREAKDOWN_COLUMNS} FROM video_breakdown_records
    WHERE id = ? AND ${liveRecordPredicate("'video_breakdown_record'", "id")}
  `).get(id));
  if (!record) return null;
  const startedAt = Date.parse(record.facts?.analysisStartedAt);
  const updatedAt = Date.parse(record.updatedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(updatedAt)) return recoverVideoBreakdownRecord({ record });
  const rows = database.prepare(`
    SELECT m.id, m.created_at AS createdAt, m.analysis_run_id AS analysisRunId,
      m.request_json AS requestJson, m.parameters_json AS parametersJson, m.response_json AS responseJson, v.workflow_type AS workflowType,
      v.parent_record_id AS parentRecordId,
      length(CAST(COALESCE(m.request_json, '') AS BLOB)) + length(CAST(COALESCE(m.parameters_json, '') AS BLOB))
        + length(CAST(COALESCE(m.response_json, '') AS BLOB)) AS byteSize
    FROM model_runs m INNER JOIN record_visibility v
      ON v.record_type = 'conversation' AND v.record_id = m.conversation_id
    WHERE v.workflow_type = 'video-breakdown' AND v.parent_record_id = ?
      AND m.created_at >= ? AND m.created_at <= ?
    ORDER BY m.created_at ASC, m.id ASC LIMIT ?
  `).all(id, new Date(startedAt).toISOString(), new Date(updatedAt).toISOString(), BREAKDOWN_RECOVERY_LIMITS.maxRuns + 1);
  if (rows.some(row => row.byteSize > BREAKDOWN_RECOVERY_LIMITS.maxExchangeBytes)
    || rows.reduce((sum, row) => sum + row.byteSize, 0) > BREAKDOWN_RECOVERY_LIMITS.maxTotalBytes) {
    throw Object.assign(new Error("归档交换内容超过安全恢复容量"), { code: "BREAKDOWN_RECOVERY_CAPACITY", statusCode: 422 });
  }
  return recoverVideoBreakdownRecord({ record, runs: rows.map(({ requestJson, parametersJson, responseJson, byteSize, ...run }) => ({
    ...run,
    request: parseJson(requestJson, null),
    response: parseJson(responseJson, null),
  })) });
}

function archivedBreakdownRuns(record) {
  const startedAt = Date.parse(record.facts?.analysisStartedAt);
  const updatedAt = Date.parse(record.updatedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(updatedAt) || updatedAt < startedAt) return [];
  const rows = database.prepare(`
    SELECT m.id, m.created_at AS createdAt, m.analysis_run_id AS analysisRunId,
      m.request_json AS requestJson, m.parameters_json AS parametersJson, m.response_json AS responseJson, v.workflow_type AS workflowType,
      v.parent_record_id AS parentRecordId,
      length(CAST(COALESCE(m.request_json, '') AS BLOB)) + length(CAST(COALESCE(m.parameters_json, '') AS BLOB))
        + length(CAST(COALESCE(m.response_json, '') AS BLOB)) AS byteSize
    FROM model_runs m INNER JOIN record_visibility v
      ON v.record_type = 'conversation' AND v.record_id = m.conversation_id
    WHERE v.workflow_type = 'video-breakdown' AND v.parent_record_id = ?
      AND m.created_at >= ? AND m.created_at <= ?
    ORDER BY m.created_at ASC, m.id ASC LIMIT ?
  `).all(record.id, new Date(startedAt).toISOString(), new Date(updatedAt).toISOString(), BREAKDOWN_RECOVERY_LIMITS.maxRuns + 1);
  if (rows.length > BREAKDOWN_RECOVERY_LIMITS.maxRuns || rows.some(row => row.byteSize > BREAKDOWN_RECOVERY_LIMITS.maxExchangeBytes)
    || rows.reduce((sum, row) => sum + row.byteSize, 0) > BREAKDOWN_RECOVERY_LIMITS.maxTotalBytes) {
    throw Object.assign(new Error("归档交换内容超过安全恢复容量"), { code: "BREAKDOWN_RECOVERY_CAPACITY", statusCode: 422 });
  }
  return rows.map(({ requestJson, parametersJson, responseJson, byteSize, ...run }) => ({
    ...run,
    // Legacy exchanges legitimately have a null analysisRunId. Recovery never
    // fills it from the parent record; it must pass the stricter legacy
    // parent/time/ASR/measurement/plan/visual evidence chain instead.
    request: parseJson(requestJson, null),
    response: parseJson(responseJson, null),
  }));
}

/**
 * Explicitly publish a complete terminal archive reconstructed only from the
 * current record's server-side exchanges. This is intentionally separate
 * from saveVideoBreakdownRecord: callers cannot supply a report or bypass an
 * active/released execution capability.
 */
export function restoreVideoBreakdownArchive(id, analysisRunId) {
  const recordId = String(id || "").trim();
  const requestedRunId = String(analysisRunId || "").trim();
  if (!recordId || recordId.length > 512 || !requestedRunId || requestedRunId.length > 160) {
    throw Object.assign(new Error("归档恢复请求无效"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.invalidRequest, statusCode: 400 });
  }
  let transactionOpen = false;
  try {
    database.exec("BEGIN IMMEDIATE");
    transactionOpen = true;
    if (recordLifecycle.isDeleted("video_breakdown_record", recordId)
      || database.prepare("SELECT 1 FROM deleted_video_breakdown_records WHERE id=?").get(recordId)) {
      throw Object.assign(new Error("该拆解记录已删除，不能恢复归档"), { code: "BREAKDOWN_RECORD_DELETED", statusCode: 410 });
    }
    const row = database.prepare(`SELECT ${BREAKDOWN_COLUMNS} FROM video_breakdown_records WHERE id=?`).get(recordId);
    if (!row) throw Object.assign(new Error("拆解记录不存在"), { code: "NOT_FOUND", statusCode: 404 });
    const record = mapBreakdownRecord(row);
    const currentRunId = String(record.facts?.analysisRunId || "");
    if (currentRunId !== requestedRunId) {
      throw Object.assign(new Error("当前记录已切换到其他分析任务"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.runMismatch, statusCode: 409 });
    }
    if (record.analysisStatus === "ready" && record.analysisStage === "ready"
      && record.facts?.breakdownInsights?.analysisRunId === requestedRunId) {
      try {
        const report = validateBreakdownReport(record.facts.breakdownInsights, record);
        if (report.reportStatus === "complete" && !report.completeness?.issues?.length) {
          database.exec("COMMIT");
          transactionOpen = false;
          return record;
        }
      } catch { /* A malformed ready row is not permission to replace it. */ }
    }
    if (record.analysisStatus !== "failed" || record.analysisStage !== "failed" || record.analysisErrorCode !== BREAKDOWN_INTERRUPTED_CODE) {
      throw Object.assign(new Error("只能恢复已中断的终态拆解归档"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.notInterrupted, statusCode: 409 });
    }
    if (record.facts?.breakdownInsights != null || !Array.isArray(record.segments) || record.segments.length !== 0) {
      throw Object.assign(new Error("当前记录已有归档报告或逐段内容，请使用原有缺项恢复流程"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.notInterrupted, statusCode: 409 });
    }
    if (breakdownExecution.runtimeState(record) === "active") {
      throw Object.assign(new Error("当前拆解任务仍有运行中的请求"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.busy, statusCode: 409 });
    }
    const lease = database.prepare("SELECT analysis_run_id AS analysisRunId, expires_at AS expiresAt FROM video_breakdown_execution_leases WHERE record_id=?").get(recordId);
    if (lease?.expiresAt === 0) {
      throw Object.assign(new Error("此分析执行凭据已显式释放，不能恢复归档"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.released, statusCode: 409 });
    }
    if (lease && (lease.analysisRunId !== requestedRunId || lease.expiresAt > Date.now())) {
      throw Object.assign(new Error("当前拆解任务仍有活跃执行租约"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.busy, statusCode: 409 });
    }
    const restored = rebuildInterruptedVideoBreakdownArchive({
      record,
      runs: archivedBreakdownRuns(record),
      analysisRunId: requestedRunId,
    });
    const factsValue = restored.record.facts;
    const duration = Number(factsValue.duration);
    assertBreakdownPayloadCapacity({ facts: factsValue, segments: restored.record.segments, transcriptSegments: record.transcriptSegments, transcript: record.transcript });
    const segments = sanitizeBreakdownSegments(restored.record.segments, duration, true);
    const transcriptSegments = sanitizeTranscriptSegments(record.transcriptSegments, duration, true);
    const report = validateBreakdownReport(factsValue.breakdownInsights, { segments, transcriptSegments });
    if (report.reportStatus !== "complete" || report.analysisRunId !== requestedRunId || report.completeness?.issues?.length
      || !Number.isFinite(duration) || Math.abs(report.coverage.duration - duration) > .001) {
      throw Object.assign(new Error("已归档的分析结果未形成完整可验证报告"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.incomplete, statusCode: 422 });
    }
    const factsJson = safeJson(sanitizeBreakdownValue(factsValue, 0, true), {});
    const segmentsJson = safeJson(segments, []);
    const updatedAt = new Date().toISOString();
    const update = database.prepare(`UPDATE video_breakdown_records
      SET facts_json=?,segments_json=?,analysis_status='ready',analysis_stage='ready',
        analysis_error_code=NULL,analysis_error_message=NULL,updated_at=?
      WHERE id=? AND facts_json=? AND segments_json=? AND updated_at=? AND analysis_status='failed'
        AND analysis_stage='failed' AND analysis_error_code=?`).run(
      factsJson, segmentsJson, updatedAt, recordId, row.factsJson, row.segmentsJson, row.updatedAt, BREAKDOWN_INTERRUPTED_CODE,
    );
    if (update.changes !== 1) {
      throw Object.assign(new Error("拆解记录已被其他任务更新"), { code: BREAKDOWN_ARCHIVE_RESTORE_CODES.runMismatch, statusCode: 409 });
    }
    database.prepare("DELETE FROM video_breakdown_execution_leases WHERE record_id=? AND analysis_run_id=? AND expires_at>0 AND expires_at<=?")
      .run(recordId, requestedRunId, Date.now());
    database.exec("COMMIT");
    transactionOpen = false;
    return getVideoBreakdownRecord(recordId, null);
  } catch (cause) {
    if (transactionOpen) {
      try { database.exec("ROLLBACK"); } catch { /* Preserve the original failure. */ }
    }
    throw cause;
  }
}

export function getVideoBreakdownRecordByAsrRunId(asrRunId) {
  const normalizedRunId = String(asrRunId || "").trim();
  if (!normalizedRunId) return null;
  return mapBreakdownRecord(database.prepare(`
    SELECT ${BREAKDOWN_COLUMNS}
    FROM video_breakdown_records
    WHERE asr_run_id = ?
    ORDER BY updated_at DESC
    LIMIT 1
  `).get(normalizedRunId));
}

export function listDeletedVideoBreakdownRecordIds(ownerUserId = null) {
  return database.prepare("SELECT id FROM deleted_video_breakdown_records WHERE (? IS NULL OR owner_user_id = ?)")
    .all(ownerUserId, ownerUserId).map(row => row.id);
}

export function saveVideoBreakdownRecord(input = {}, { executionToken } = {}) {
  if (executionToken != null && (typeof executionToken !== "string" || executionToken.length < 16 || executionToken.length > 512)) {
    throw Object.assign(new Error("分析执行凭据无效"), { code: "BREAKDOWN_EXECUTION_REQUIRED", statusCode: 400 });
  }
  // Keep a distinction between an omitted field and an explicit null.  The
  // renderer sends null when a completed/clean run should clear an old ASR
  // error or run id; destructuring defaults would otherwise make null look
  // like "preserve the existing value" during an upsert.
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key)
    && input[key] !== undefined;
  const {
    id = crypto.randomUUID(),
    ownerUserId,
    stableKey,
    sourceName = "",
    sourceMimeType = "",
    sourceByteSize = 0,
    facts,
    transcript,
    segments,
    transcriptSegments,
    analysisStatus = "ready",
    analysisStage,
    analysisErrorCode,
    analysisErrorMessage,
    asrRunId,
  } = input;
  let normalizedKey = String(stableKey || `${sourceName}:${sourceByteSize}`).slice(0, 512);
  // A different browser may still have a snapshot or an in-flight analysis.
  // Never revive a deleted record through background migration/save. A fresh
  // explicit analysis uses a new id and can reuse the same source video.
  if (database.prepare("SELECT 1 FROM deleted_video_breakdown_records WHERE id = ?").get(id)) {
    throw Object.assign(new Error("该拆解记录已删除，请重新上传后创建新的解析"), { statusCode: 410, code: "BREAKDOWN_RECORD_DELETED" });
  }
  const now = new Date().toISOString();
  const selectExisting = () => database.prepare(`
    SELECT id, stable_key AS existingStableKey, created_at AS createdAt,
           source_name AS existingSourceName,
           source_mime_type AS existingSourceMimeType,
           source_byte_size AS existingSourceByteSize,
           facts_json AS factsJson,
           transcript_text AS transcript,
           segments_json AS segmentsJson,
           transcript_segments_json AS transcriptSegmentsJson,
           analysis_status AS existingAnalysisStatus,
           analysis_stage AS existingAnalysisStage,
           analysis_error_code AS existingAnalysisErrorCode,
           analysis_error_message AS existingAnalysisErrorMessage,
           asr_run_id AS existingAsrRunId
    FROM video_breakdown_records
    WHERE owner_user_id = ? AND stable_key = ?
  `).get(ownerUserId, normalizedKey);
  // The durable id is authoritative. A revision key issued after deletion
  // must survive every phase, even if an older client resends the source key.
  const byId = has("id") && id ? database.prepare("SELECT stable_key AS existingStableKey FROM video_breakdown_records WHERE id=? AND owner_user_id=?").get(id, ownerUserId) : null;
  if (byId) normalizedKey = byId.existingStableKey;
  let existing = selectExisting();
  if (existing && recordLifecycle.isDeleted("video_breakdown_record", existing.id)) {
    normalizedKey = `${normalizedKey.slice(0, 420)}:revision:${id}`;
    existing = selectExisting();
  }
  // A partial update from an older client may carry only the durable id.  Use
  // that id to recover the stable key before upserting; otherwise the omitted
  // source metadata would accidentally create a new `:0` record.
  if (!existing && has("id") && id) {
    const byId = database.prepare(`
      SELECT stable_key AS existingStableKey
      FROM video_breakdown_records
      WHERE id = ? AND owner_user_id = ?
    `).get(id, ownerUserId);
    if (byId?.existingStableKey) {
      normalizedKey = String(byId.existingStableKey).slice(0, 512);
      existing = selectExisting();
    }
  }
  const requestedStatus = has("analysisStatus")
    ? analysisStatus
    : (existing?.existingAnalysisStatus || "ready");
  const safeStatus = ["draft", "ready", "failed"].includes(requestedStatus) ? requestedStatus : "draft";
  // IDs are globally unique while records are owner-scoped. If a client
  // retries a legacy local ID that belongs to another owner, allocate a new
  // ID instead of allowing a primary-key collision to leak ownership details.
  const idOwner = existing?.id
    ? existing
    : database.prepare("SELECT owner_user_id AS ownerUserId FROM video_breakdown_records WHERE id = ?").get(id);
  const recordId = existing?.id || (idOwner && idOwner.ownerUserId !== ownerUserId ? crypto.randomUUID() : id);
  const fallbackStage = has("analysisStatus")
    ? (safeStatus === "ready" ? "ready" : safeStatus === "failed" ? "failed" : (existing?.existingAnalysisStage || "idle"))
    : (existing?.existingAnalysisStage
      || (safeStatus === "ready" ? "ready" : safeStatus === "failed" ? "failed" : "idle"));
  const requestedStage = has("analysisStage") ? String(analysisStage || "") : "";
  const safeStage = requestedStage && BREAKDOWN_ANALYSIS_STAGES.has(requestedStage)
    ? requestedStage
    : fallbackStage;
  let safeErrorCode = has("analysisErrorCode")
    ? (analysisErrorCode == null ? null : String(analysisErrorCode).slice(0, 160))
    : (existing?.existingAnalysisErrorCode || null);
  let safeErrorMessage = has("analysisErrorMessage")
    ? (analysisErrorMessage == null ? null : String(analysisErrorMessage).slice(0, 2000))
    : (existing?.existingAnalysisErrorMessage || null);
  const safeAsrRunId = has("asrRunId")
    ? (asrRunId == null ? null : String(asrRunId).slice(0, 160))
    : (existing?.existingAsrRunId || null);
  const factsValue = has("facts")
    ? (facts && typeof facts === "object" && !Array.isArray(facts) ? facts : {})
    : parseJson(existing?.factsJson, {});
  const existingFacts = parseJson(existing?.factsJson, {});
  const currentAnalysisId = existingFacts?.analysisRunId;
  const incomingAnalysisId = factsValue?.analysisRunId;
  if (executionToken && (typeof incomingAnalysisId !== "string" || !incomingAnalysisId.trim() || incomingAnalysisId.length > 160)) {
    throw Object.assign(new Error("分析任务 ID 无效"), { code: "BREAKDOWN_ANALYSIS_STALE", statusCode: 400 });
  }
  const startedAt = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
    ? Date.parse(value) : NaN;
  // The local write queue protects one tab only. An older tab can still send
  // a draft after a newer explicit run was created elsewhere. A new run must
  // have a newer explicit start time; missing times are not permission to
  // replace a current task. Legacy rows without a run id remain compatible.
  if (currentAnalysisId && currentAnalysisId !== incomingAnalysisId && safeStatus !== "ready") {
    const incomingStart = startedAt(factsValue.analysisStartedAt);
    const currentStart = startedAt(existingFacts.analysisStartedAt);
    if (!incomingAnalysisId || safeStatus !== "draft" || !Number.isFinite(incomingStart)
      || Number.isFinite(currentStart) && incomingStart <= currentStart) {
      throw Object.assign(new Error("此分析任务已更新，旧任务结果不会覆盖最新记录"), { code: "BREAKDOWN_ANALYSIS_STALE", statusCode: 409 });
    }
  }
  if (currentAnalysisId && incomingAnalysisId === currentAnalysisId && safeStatus === "draft" && existing?.existingAnalysisStatus === "ready") {
    throw Object.assign(new Error("此分析已完成，迟到的处理状态不会覆盖完整报告"), { code: "BREAKDOWN_ANALYSIS_STALE", statusCode: 409 });
  }
  if (incomingAnalysisId && incomingAnalysisId !== currentAnalysisId && safeStatus === "draft") {
    if (!has("analysisErrorCode")) safeErrorCode = null;
    if (!has("analysisErrorMessage")) safeErrorMessage = null;
  }
  const segmentsValue = has("segments") ? segments : parseJson(existing?.segmentsJson, []);
  const existingTranscriptSegments = parseJson(existing?.transcriptSegmentsJson, []);
  const transcriptSegmentsValue = has("transcriptSegments")
    ? transcriptSegments
    : existingTranscriptSegments.length
      ? existingTranscriptSegments
      // Records created before the dedicated timestamp column kept their
      // timeline under facts_json. Preserve that legacy data during any
      // partial update instead of silently replacing it with an empty array.
      : Array.isArray(factsValue?.transcriptSegments) ? factsValue.transcriptSegments : [];
  const v2 = factsValue?.breakdownInsights?.schemaVersion === 2 || Boolean(factsValue?.analysisRunId) || Boolean(currentAnalysisId);
  const durationForBounds = factsValue && typeof factsValue === "object" ? factsValue.duration : null;
  const transcriptValue = String(has("transcript") ? (transcript || "") : (existing?.transcript || ""));
  if (v2) {
    assertBreakdownPayloadCapacity({ facts: factsValue, segments: segmentsValue, transcriptSegments: transcriptSegmentsValue, transcript: transcriptValue });
    if (transcriptValue.length > BREAKDOWN_REPORT_LIMITS.maxTranscriptChars) {
      throw Object.assign(new Error("视频文案超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
  }
  const sanitizedSegments = sanitizeBreakdownSegments(segmentsValue, durationForBounds, v2);
  const sanitizedTranscriptSegments = sanitizeTranscriptSegments(transcriptSegmentsValue, durationForBounds, v2);
  const finalizingReadyReport = v2 && safeStatus === "ready";
  if (finalizingReadyReport) {
    const report = validateBreakdownReport(factsValue.breakdownInsights, { segments: sanitizedSegments, transcriptSegments: sanitizedTranscriptSegments });
    if (!Number.isFinite(Number(durationForBounds)) || Number(durationForBounds) <= 0
      || Math.abs(report.coverage.duration - Number(durationForBounds)) > 0.001) {
      throw Object.assign(new Error("拆解报告没有完整覆盖实际视频时长"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
    const currentRunId = currentAnalysisId;
    if (currentRunId && currentRunId !== report.analysisRunId) {
      throw Object.assign(new Error("此分析任务已更新，请查看最新拆解任务"), { code: "BREAKDOWN_ANALYSIS_STALE", statusCode: 409 });
    }
    if (factsValue.analysisRunId && factsValue.analysisRunId !== report.analysisRunId) {
      throw Object.assign(new Error("拆解报告与当前任务不一致"), { code: "BREAKDOWN_ANALYSIS_STALE", statusCode: 409 });
    }
  }
  const writableRecord = existing
    ? breakdownExecution.assertWritable(existing.id, incomingAnalysisId, executionToken, { finalizing: finalizingReadyReport })
    : null;
  // Only a fully validated report with the matching finalization capability
  // may clear the lifecycle error created by automatic lease reconciliation.
  if (finalizingReadyReport && writableRecord?.analysisErrorCode === BREAKDOWN_INTERRUPTED_CODE) {
    safeErrorCode = null;
    safeErrorMessage = null;
  }
  const factsJson = safeJson(sanitizeBreakdownValue(factsValue, 0, v2), {});
  const segmentsJson = safeJson(sanitizedSegments, []);
  const transcriptSegmentsJson = safeJson(sanitizedTranscriptSegments, []);
  const sourceNameValue = has("sourceName")
    ? String(sourceName || "").slice(0, 240)
    : String(existing?.existingSourceName || "").slice(0, 240);
  const sourceMimeTypeValue = has("sourceMimeType")
    ? String(sourceMimeType || "").slice(0, 120)
    : String(existing?.existingSourceMimeType || "").slice(0, 120);
  const sourceByteSizeValue = has("sourceByteSize")
    ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Number(sourceByteSize) || 0))
    : Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Number(existing?.existingSourceByteSize) || 0));
  database.prepare(`
    INSERT INTO video_breakdown_records (
      id, owner_user_id, stable_key, source_name, source_mime_type,
      source_byte_size, facts_json, transcript_text, segments_json,
      transcript_segments_json, analysis_status, analysis_stage,
      analysis_error_code, analysis_error_message, asr_run_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, stable_key) DO UPDATE SET
      source_name = excluded.source_name,
      source_mime_type = excluded.source_mime_type,
      source_byte_size = excluded.source_byte_size,
      facts_json = excluded.facts_json,
      transcript_text = excluded.transcript_text,
      segments_json = excluded.segments_json,
      transcript_segments_json = excluded.transcript_segments_json,
      analysis_status = excluded.analysis_status,
      analysis_stage = excluded.analysis_stage,
      analysis_error_code = excluded.analysis_error_code,
      analysis_error_message = excluded.analysis_error_message,
      asr_run_id = excluded.asr_run_id,
      updated_at = excluded.updated_at
  `).run(
    recordId,
    ownerUserId,
    normalizedKey,
    sourceNameValue,
    sourceMimeTypeValue,
    sourceByteSizeValue,
    factsJson,
    v2 ? transcriptValue : transcriptValue.slice(0, 100_000),
    segmentsJson,
    transcriptSegmentsJson,
    safeStatus,
    safeStage,
    safeErrorCode,
    safeErrorMessage,
    safeAsrRunId,
    existing?.createdAt || now,
    now,
  );
  // Register before the first read reconciles lifecycle. Execution secrets
  // are passed out-of-band and never enter facts, responses or audit data.
  breakdownExecution.register({ id: recordId, facts: factsValue }, executionToken);
  return getVideoBreakdownRecord(recordId, ownerUserId);
}

export function deleteVideoBreakdownRecord(id, ownerUserId, options = {}) {
  if (!ownerUserId) return null;
  const record = getVideoBreakdownRecord(id, ownerUserId);
  if (!record) return null;
  const result = recordLifecycle.remove("video_breakdown_record", id, options);
  database.prepare("INSERT OR IGNORE INTO deleted_video_breakdown_records (id, owner_user_id, deleted_at) VALUES (?, ?, ?)").run(id, record.ownerUserId, new Date().toISOString());
  return { ...result, record };
}

function sanitizeLongVideoValue(value, depth = 0) {
  if (depth > 8 || value == null) return value == null ? value : null;
  if (typeof value === "string") {
    if (/^data:/i.test(value)) return "";
    return value.slice(0, 120_000);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => sanitizeLongVideoValue(item, depth + 1));
  if (typeof value !== "object") return null;
  return Object.fromEntries(Object.entries(value).slice(0, 200).flatMap(([key, item]) => {
    if (["viewerCanDelete", "viewerReadOnly", "ownerDisplayName"].includes(key)) return [];
    if (/(?:api.?key|authorization|cookie|password|secret|access[_-]?token|refresh[_-]?token|session[_-]?token)/i.test(key)) return [];
    if (/(?:^|_)(?:url|uri)$/i.test(key) && typeof item === "string" && !item.startsWith("/api/")) return [];
    return [[key, sanitizeLongVideoValue(item, depth + 1)]];
  }));
}

const LONG_VIDEO_COLUMNS = `
  id, owner_user_id AS ownerUserId, record_json AS recordJson,
  created_at AS createdAt, updated_at AS updatedAt
`;

function publicLongVideoProject(row) {
  if (!row) return null;
  const { recordJson, ...metadata } = row;
  const record = sanitizeLongVideoValue(parseJson(recordJson, {}));
  const withPath = (item, pathPart) => item && typeof item === "object"
    ? {
        ...item,
        archived: Boolean(item.localFile),
        mediaPath: item.localFile ? `/api/long-video/projects/${encodeURIComponent(row.id)}/media/${pathPart}` : null,
      }
    : item;
  return {
    ...record,
    ...metadata,
    source: withPath(record.source, "source"),
    materials: Array.isArray(record.materials)
      ? record.materials.map((item) => withPath(item, encodeURIComponent(String(item.id || "material"))))
      : [],
  };
}

export function listLongVideoProjects(ownerUserId, limit = 50) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  return database.prepare(`
    SELECT ${LONG_VIDEO_COLUMNS}
    FROM long_video_projects
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'long_video_project'", "id")}
    ORDER BY updated_at DESC
    LIMIT ?
  `).all(ownerUserId, ownerUserId, safeLimit).map(publicLongVideoProject);
}

export function getLongVideoProject(id, ownerUserId) {
  return publicLongVideoProject(database.prepare(`
    SELECT ${LONG_VIDEO_COLUMNS}
    FROM long_video_projects
    WHERE id = ? AND (? IS NULL OR owner_user_id = ?)
  `).get(id, ownerUserId, ownerUserId));
}

export function createLongVideoProject({ id = crypto.randomUUID(), ownerUserId, record = {} }) {
  assertProjectIdentifier(id);
  const safeRecord = protectProjectMedia(record);
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO long_video_projects (id, owner_user_id, record_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, ownerUserId, JSON.stringify(sanitizeLongVideoValue(safeRecord) || {}), now, now);
  return getLongVideoProject(id, ownerUserId);
}

export function updateLongVideoProject(id, ownerUserId, record = {}, { uploadedMedia } = {}) {
  assertProjectIdentifier(id);
  if (recordLifecycle.isDeleted("long_video_project", id)) throw Object.assign(new Error("制作记录已删除，请重新创建"), { statusCode: 410, code: "RECORD_DELETED" });
  const current = getLongVideoProject(id, ownerUserId);
  if (!current) return null;
  const safeRecord = protectProjectMedia(record, current);
  if (uploadedMedia) {
    assertProjectIdentifier(uploadedMedia.id);
    if (uploadedMedia.role === "source") safeRecord.source = { ...(safeRecord.source || {}), ...uploadedMedia };
    else if (uploadedMedia.role === "material") {
      const existing = safeRecord.materials.find(item => item.id === uploadedMedia.id);
      safeRecord.materials = [...safeRecord.materials.filter(item => item.id !== uploadedMedia.id), { ...existing, ...uploadedMedia }];
    } else throw Object.assign(new Error("制作素材类型不受支持"), { statusCode: 400, code: "LONG_VIDEO_MEDIA_ROLE_INVALID" });
  }
  recordLifecycle.remember();
  database.prepare(`
    UPDATE long_video_projects SET record_json = ?, updated_at = ?
    WHERE id = ? AND owner_user_id = ?
  `).run(JSON.stringify(sanitizeLongVideoValue(safeRecord) || {}), new Date().toISOString(), id, ownerUserId);
  return getLongVideoProject(id, ownerUserId);
}

export function deleteLongVideoProject(id, ownerUserId, options = {}) {
  const project = getLongVideoProject(id, ownerUserId);
  if (!project) return null;
  return { ...recordLifecycle.remove("long_video_project", id, options), project };
}

const KNOWLEDGE_COLUMNS = `
  id,
  owner_user_id AS ownerUserId,
  source_record_id AS sourceRecordId,
  source_name AS sourceName,
  domain,
  title,
  summary,
  purpose,
  tag,
  status,
  reviewed_by_user_id AS reviewedByUserId,
  reviewed_at AS reviewedAt,
  metadata_json AS metadataJson,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

function mapKnowledgeEntry(row) {
  if (!row) return null;
  const { metadataJson, ...entry } = row;
  return { ...entry, metadata: parseJson(metadataJson, {}) };
}

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeKnowledgeMetadata(metadata, sourceDuration = null) {
  const next = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? { ...metadata } : {};
  const explicitDuration = positiveNumber(sourceDuration ?? next.sourceDuration);
  if (explicitDuration != null) next.sourceDuration = explicitDuration;
  const duration = positiveNumber(next.sourceDuration);
  const rawStart = Number(next.sourceStart);
  const rawEnd = Number(next.sourceEnd);
  const hasStart = Number.isFinite(rawStart);
  const hasEnd = Number.isFinite(rawEnd);
  const start = hasStart
    ? Math.max(0, duration != null ? Math.min(rawStart, duration) : rawStart)
    : null;
  const end = hasEnd
    ? Math.max(start ?? 0, duration != null ? Math.min(rawEnd, duration) : rawEnd)
    : null;
  if (start != null) next.sourceStart = start;
  else delete next.sourceStart;
  if (end != null) next.sourceEnd = end;
  else delete next.sourceEnd;
  return next;
}

export function listKnowledgeEntries(ownerUserId, { status = null, limit = 100 } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));
  const normalizedStatus = ["review", "approved", "reconsider", "rejected"].includes(status) ? status : null;
  const rows = database.prepare(`SELECT ${KNOWLEDGE_COLUMNS} FROM knowledge_entries
    WHERE (? IS NULL OR owner_user_id = ?) AND (? IS NULL OR status = ?)
    ORDER BY updated_at DESC LIMIT ?`).all(ownerUserId, ownerUserId, normalizedStatus, normalizedStatus, safeLimit);
  return rows.map(mapKnowledgeEntry);
}

export function getKnowledgeEntry(id, ownerUserId = null) {
  return mapKnowledgeEntry(database.prepare(`SELECT ${KNOWLEDGE_COLUMNS} FROM knowledge_entries
    WHERE id = ? AND (? IS NULL OR owner_user_id = ?)`).get(id, ownerUserId, ownerUserId));
}

export function saveKnowledgeEntry(input = {}) {
  const {
    id = crypto.randomUUID(),
    ownerUserId,
    sourceRecordId = null,
    sourceName = "",
    domain = "短视频运营",
    title = "",
    summary = "",
    purpose = "",
    tag = "",
    status = "review",
    reviewedByUserId = null,
    reviewedAt = null,
    metadata = {},
  } = input;
  const safeStatus = ["review", "approved", "reconsider", "rejected"].includes(status) ? status : "review";
  const now = new Date().toISOString();
  const existing = database.prepare("SELECT owner_user_id AS ownerUserId FROM knowledge_entries WHERE id = ?").get(id);
  const entryId = existing && existing.ownerUserId !== ownerUserId ? crypto.randomUUID() : id;
  const sourceRecord = sourceRecordId
    ? database.prepare(`
      SELECT id, facts_json AS factsJson
      FROM video_breakdown_records
      WHERE id = ?
    `).get(sourceRecordId)
    : null;
  const sourceDuration = positiveNumber(parseJson(sourceRecord?.factsJson, {})?.duration);
  // Knowledge entries are user-editable and can be created from imported
  // breakdown snapshots. Apply the same privacy boundary as breakdown facts:
  // credentials are dropped, inline media is replaced with a marker, and
  // signed upstream URLs are not persisted. Keep only bounded JSON metadata.
  const sanitizedMetadata = sanitizeBreakdownValue(metadata);
  const normalizedMetadata = normalizeKnowledgeMetadata(sanitizedMetadata, sourceDuration);
  database.prepare(`
    INSERT INTO knowledge_entries (
      id, owner_user_id, source_record_id, source_name, domain,
      title, summary, purpose, tag, status, reviewed_by_user_id,
      reviewed_at, metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      source_record_id = excluded.source_record_id,
      source_name = excluded.source_name,
      domain = excluded.domain,
      title = excluded.title,
      summary = excluded.summary,
      purpose = excluded.purpose,
      tag = excluded.tag,
      status = excluded.status,
      reviewed_by_user_id = excluded.reviewed_by_user_id,
      reviewed_at = excluded.reviewed_at,
      metadata_json = excluded.metadata_json,
      updated_at = excluded.updated_at
      WHERE knowledge_entries.owner_user_id = excluded.owner_user_id
  `).run(
    entryId,
    ownerUserId,
    sourceRecord?.id || null,
    String(sourceName || "").slice(0, 240),
    String(domain || "短视频运营").slice(0, 120),
    String(title || "").slice(0, 240),
    String(summary || "").slice(0, 5000),
    String(purpose || "").slice(0, 1000),
    String(tag || "").slice(0, 80),
    safeStatus,
    reviewedByUserId ? String(reviewedByUserId).slice(0, 160) : null,
    reviewedAt ? String(reviewedAt).slice(0, 64) : null,
    JSON.stringify(normalizedMetadata),
    now,
    now,
  );
  return getKnowledgeEntry(entryId, ownerUserId);
}

export function updateKnowledgeEntryStatus(id, ownerUserId, status, reviewedByUserId = ownerUserId) {
  if (!["review", "approved", "reconsider", "rejected"].includes(status)) return null;
  const changed = database.prepare(`
    UPDATE knowledge_entries
    SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?, updated_at = ?
    WHERE id = ? AND (? IS NULL OR owner_user_id = ?)
  `).run(status, reviewedByUserId || null, new Date().toISOString(), new Date().toISOString(), id, ownerUserId, ownerUserId);
  return changed.changes ? getKnowledgeEntry(id, ownerUserId) : null;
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

export function listImageRuns(ownerUserId = null, { includeInternal = true, recordVisibility = "all", sourceScope = "all" } = {}) {
  const statement = database.prepare(`
    SELECT id, prompt, model, mode, protocol, owner_user_id AS ownerUserId,
           result_images_json AS resultImagesJson,
           usage_json AS usageJson,
           latency_ms AS latencyMs,
           request_id AS requestId,
           created_at AS createdAt
    FROM image_runs
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'image_run'", "image_runs.id")}
      AND ${historyVisibilityPredicate("'image_run'", "image_runs.id", includeInternal, recordVisibility, sourceScope)}
    ORDER BY created_at DESC
    LIMIT 50
  `);
  return statement.all(ownerUserId, ownerUserId).map((row) => {
    const resultImages = parseJson(row.resultImagesJson, []);
    return {
      id: row.id,
      prompt: row.prompt,
      model: row.model,
      mode: row.mode,
      protocol: row.protocol,
      ownerUserId: row.ownerUserId || null,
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
    SELECT id, prompt, model, mode, protocol, owner_user_id AS ownerUserId,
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
  ownerUserId = null,
}) {
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO image_runs (
      id, prompt, model, mode, protocol, input_images_json, request_json,
      parameters_json, response_json, result_images_json, usage_json,
      latency_ms, request_id, created_at, owner_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    ownerUserId,
  );
  const run = getImageRun(id);
  syncImageAssets(run);
  return run;
}

export function deleteImageRun(id, options = {}) {
  const run = getImageRun(id);
  return run ? recordLifecycle.remove("image_run", id, options).deleted : false;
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

function mapAudioTranscriptionRun(row) {
  if (!row) return null;
  const { requestJson, parametersJson, responseJson, segmentsJson, usageJson, ...run } = row;
  return {
    ...run,
    request: parseJson(requestJson, null),
    parameters: parseJson(parametersJson, {}),
    response: parseJson(responseJson, null),
    segments: parseJson(segmentsJson, []),
    usage: parseJson(usageJson, null),
  };
}

function sanitizeAudioResponse(value, depth = 0) {
  if (depth > 10 || value == null) return value == null ? value : null;
  if (typeof value === "string") {
    // Do not retain inline media or an accidentally echoed credential in an
    // audit response.  The transcription text itself is stored separately.
    if (/^data:/i.test(value)) return "<inline media omitted>";
    return value.slice(0, 120_000);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => sanitizeAudioResponse(item, depth + 1));
  if (typeof value !== "object") return null;
  return Object.fromEntries(Object.entries(value).slice(0, 300).flatMap(([key, item]) => {
    if (/(?:token|cookie|authorization|api.?key|password|secret|session)/i.test(key)) return [];
    if (/(?:url|uri)$/i.test(key) && typeof item === "string") return [[key, "<temporary URL omitted>"]];
    return [[key, sanitizeAudioResponse(item, depth + 1)]];
  }));
}

const AUDIO_TRANSCRIPTION_RUN_COLUMNS = `
  id, owner_user_id AS ownerUserId, provider_key AS providerKey,
  model, mode, task_status AS taskStatus, task_id AS taskId,
  query_endpoint AS queryEndpoint,
  source_name AS sourceName, source_mime_type AS sourceMimeType,
  source_byte_size AS sourceByteSize, source_duration_ms AS sourceDurationMs,
  source_local_file AS sourceLocalFile, request_json AS requestJson,
  parameters_json AS parametersJson, response_json AS responseJson,
  transcript_text AS transcriptText, segments_json AS segmentsJson,
  usage_json AS usageJson, latency_ms AS latencyMs, request_id AS requestId,
  error_code AS errorCode, error_message AS errorMessage,
  created_at AS createdAt, updated_at AS updatedAt
`;

export function listAudioTranscriptionRuns(ownerUserId = null, { includeInternal = true, recordVisibility = "all", sourceScope = "all" } = {}) {
  const statement = database.prepare(`
    SELECT ${AUDIO_TRANSCRIPTION_RUN_COLUMNS}
    FROM audio_transcription_runs
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'audio_transcription_run'", "audio_transcription_runs.id")}
      AND ${historyVisibilityPredicate("'audio_transcription_run'", "audio_transcription_runs.id", includeInternal, recordVisibility, sourceScope)}
    ORDER BY created_at DESC
    LIMIT 50
  `);
  return statement.all(ownerUserId, ownerUserId).map(mapAudioTranscriptionRun);
}

export function getAudioTranscriptionRun(id) {
  return mapAudioTranscriptionRun(database.prepare(`
    SELECT ${AUDIO_TRANSCRIPTION_RUN_COLUMNS}
    FROM audio_transcription_runs
    WHERE id = ?
  `).get(id));
}

export function saveAudioTranscriptionRun({
  id = crypto.randomUUID(),
  ownerUserId = null,
  providerKey,
  model,
  mode,
  taskStatus,
  taskId = null,
  queryEndpoint = null,
  sourceName,
  sourceMimeType = "",
  sourceByteSize = 0,
  sourceDurationMs = null,
  sourceLocalFile = null,
  request = null,
  parameters = {},
  response = null,
  transcriptText = "",
  segments = [],
  usage = null,
  latencyMs = null,
  requestId = null,
  errorCode = null,
  errorMessage = null,
}) {
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO audio_transcription_runs (
      id, owner_user_id, provider_key, model, mode, task_status, task_id, query_endpoint,
      source_name, source_mime_type, source_byte_size, source_duration_ms,
      source_local_file, request_json, parameters_json, response_json,
      transcript_text, segments_json, usage_json, latency_ms, request_id,
      error_code, error_message, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, ownerUserId, providerKey, model, mode, taskStatus, taskId, queryEndpoint,
    sourceName, sourceMimeType, sourceByteSize, sourceDurationMs,
    sourceLocalFile, request ? JSON.stringify(request) : null,
    JSON.stringify(parameters || {}), response ? JSON.stringify(sanitizeAudioResponse(response)) : null,
    transcriptText, JSON.stringify(segments || []), usage ? JSON.stringify(usage) : null,
    latencyMs, requestId, errorCode, errorMessage, now, now,
  );
  return getAudioTranscriptionRun(id);
}

export function updateAudioTranscriptionRun(id, updates = {}) {
  if (recordLifecycle.isDeleted("audio_transcription_run", id)) throw Object.assign(new Error("转写记录已删除"), { statusCode: 410, code: "RECORD_DELETED" });
  const current = getAudioTranscriptionRun(id);
  if (!current) return null;
  const next = { ...current, ...updates, updatedAt: new Date().toISOString() };
  database.prepare(`
    UPDATE audio_transcription_runs SET
      task_status = ?, task_id = ?, query_endpoint = ?, response_json = ?,
      transcript_text = ?, segments_json = ?, usage_json = ?, latency_ms = ?,
      request_id = ?, error_code = ?, error_message = ?, updated_at = ?
    WHERE id = ?
  `).run(
    next.taskStatus, next.taskId || null, next.queryEndpoint || null,
    next.response ? JSON.stringify(sanitizeAudioResponse(next.response)) : null,
    next.transcriptText || "", JSON.stringify(next.segments || []),
    next.usage ? JSON.stringify(next.usage) : null, next.latencyMs || null,
    next.requestId || null, next.errorCode || null, next.errorMessage || null,
    next.updatedAt, id,
  );
  return getAudioTranscriptionRun(id);
}

export function deleteAudioTranscriptionRun(id, options = {}) {
  const run = getAudioTranscriptionRun(id);
  if (!run) return null;
  const result = recordLifecycle.remove("audio_transcription_run", id, options);
  return { ...run, ...result, sourceRemoved: result.localFileRemoved };
}

const VIDEO_RUN_COLUMNS = `
  id, prompt, model, mode, region, owner_user_id AS ownerUserId,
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

export function listVideoRuns(ownerUserId = null, { includeInternal = true, recordVisibility = "all", sourceScope = "all" } = {}) {
  const statement = database.prepare(`
    SELECT ${VIDEO_RUN_COLUMNS}
    FROM video_runs
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'video_run'", "video_runs.id")}
      AND ${historyVisibilityPredicate("'video_run'", "video_runs.id", includeInternal, recordVisibility, sourceScope)}
    ORDER BY created_at DESC
    LIMIT 50
  `);
  return statement.all(ownerUserId, ownerUserId).map(mapVideoRun);
}

export function getVideoRun(id) {
  return mapVideoRun(database.prepare(`
    SELECT ${VIDEO_RUN_COLUMNS}
    FROM video_runs
    WHERE id = ?
  `).get(id));
}

// Only explicit archived links may recover a workflow task. Do not infer a
// relationship from similar prompts, timestamps or the current operator.
export function getDigitalHumanVideoRun(record) {
  if (!record) return null;
  if (record.videoRunId) return getVideoRun(record.videoRunId);
  const matches = database.prepare(`
    SELECT video_runs.id FROM video_runs
    JOIN record_visibility v ON v.record_type = 'video_run' AND v.record_id = video_runs.id
    WHERE v.workflow_type = 'digital-human' AND v.parent_record_id = ?
  `).all(record.id);
  return matches.length === 1 ? getVideoRun(matches[0].id) : null;
}

export function listDigitalHumanImageRuns(parentId) {
  return database.prepare(`
    SELECT image_runs.id FROM image_runs
    JOIN record_visibility v ON v.record_type = 'image_run' AND v.record_id = image_runs.id
    WHERE v.workflow_type = 'digital-human' AND v.parent_record_id = ?
  `).all(parentId).map(row => getImageRun(row.id)).filter(Boolean);
}

export function reserveDigitalHumanVideoSubmission(parentId, submissionId, run, classification = {}) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const parent = getDigitalHumanRecord(parentId);
    if (!parent || recordLifecycle.isDeleted("digital_human_record", parentId)) {
      throw Object.assign(new Error("口播记录已删除或不存在"), { statusCode: 410, code: "RECORD_DELETED" });
    }
    const previous = database.prepare(`
      SELECT id FROM video_runs
      WHERE json_extract(request_json, '$.digitalHumanRecordId') = ?
        AND json_extract(request_json, '$.videoSubmissionId') = ?
      LIMIT 1
    `).get(parentId, submissionId);
    const currentRun = previous ? getVideoRun(previous.id) : getDigitalHumanVideoRun(parent);
    if (previous || (currentRun && !["FAILED", "CANCELED"].includes(currentRun.taskStatus))) {
      database.exec("COMMIT");
      return { acquired: false, run: currentRun, parent };
    }
    if (!currentRun && (parent.videoSubmissionId || parent.videoRunId)
      && parent.videoSubmissionState !== "rejected") {
      database.exec("COMMIT");
      return { acquired: false, run: null, parent };
    }
    const saved = saveVideoRun({
      ...run,
      taskId: "",
      taskStatus: "UNKNOWN",
      request: { ...run.request, digitalHumanRecordId: parentId, videoSubmissionId: submissionId, submissionState: "submitting" },
    });
    // Same SQLite connection as the task and parent; an independent metadata
    // connection cannot participate in this transaction.
    database.prepare(`INSERT OR IGNORE INTO record_visibility
      (record_type, record_id, visibility, workflow_type, parent_record_id, origin_type, source_feature, workflow_stage)
      VALUES ('video_run', ?, ?, 'digital-human', ?, 'workflow', ?, ?)`)
      .run(saved.id, classification.recordVisibility === "internal" ? "internal" : "workspace", parentId,
        classification.sourceFeature || "digital-human", classification.workflowStage || "口播成片");
    const updatedParent = updateDigitalHumanRecord(parentId, {
      ...parent, status: "video-generating", stage: 2,
      videoSubmissionId: submissionId, videoSubmissionState: "submitting",
      videoRunId: saved.id, videoTaskId: "", videoTaskStatus: "UNKNOWN",
      videoUrl: "", error: "", errorStage: "",
    });
    database.exec("COMMIT");
    return { acquired: true, run: saved, parent: updatedParent };
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function completeDigitalHumanVideoSubmission(runId, updates = {}) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = getVideoRun(runId);
    if (!current?.request?.digitalHumanRecordId) throw new Error("口播任务关联不存在");
    const next = { ...current, ...updates, request: { ...current.request, ...updates.request } };
    database.prepare(`UPDATE video_runs SET
      task_id=?, task_status=?, query_endpoint=?, request_json=?, response_json=?,
      input_media_json=?, latency_ms=?, request_id=?, error_code=?, error_message=?, updated_at=?
      WHERE id=?`).run(
        next.taskId || "", next.taskStatus, next.queryEndpoint || "",
        JSON.stringify(next.request), next.response ? JSON.stringify(next.response) : null,
        JSON.stringify(next.inputMedia || []), next.latencyMs, next.requestId,
        next.errorCode, next.errorMessage, new Date().toISOString(), runId,
      );
    const parent = getDigitalHumanRecord(current.request.digitalHumanRecordId);
    // A late response is still diagnostic evidence for the original call,
    // but must never recreate a deleted work or replace a newer attempt.
    if (parent && !recordLifecycle.isDeleted("digital_human_record", parent.id)
      && parent.videoRunId === runId && parent.videoSubmissionId === current.request.videoSubmissionId) {
      const rejected = next.request.submissionState === "rejected";
      updateDigitalHumanRecord(parent.id, {
        ...parent, status: rejected ? "failed" : "video-generating", stage: 2,
        videoSubmissionState: next.request.submissionState,
        videoTaskId: next.taskId || "", videoTaskStatus: next.taskStatus,
        error: next.errorMessage || "", errorStage: rejected ? "video" : "",
      });
    }
    database.exec("COMMIT");
    return getVideoRun(runId);
  } catch (error) {
    try { database.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function saveVideoRun({
  id = crypto.randomUUID(),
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
  ownerUserId = null,
}) {
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO video_runs (
      id, prompt, model, mode, region, task_id, task_status,
      input_media_json, request_json, parameters_json, response_json,
      video_url, usage_json, latency_ms, request_id,
      create_endpoint, query_endpoint, error_code, error_message,
      created_at, updated_at, owner_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    ownerUserId,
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
  if (recordLifecycle.isDeleted("video_run", id)) throw Object.assign(new Error("视频调用记录已删除"), { statusCode: 410, code: "RECORD_DELETED" });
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

export function deleteVideoRun(id, options = {}) {
  const run = getVideoRun(id);
  return run ? recordLifecycle.remove("video_run", id, options).deleted : false;
}

function mapDigitalHumanRecord(row) {
  if (!row) return null;
  const { recordJson, avatarLocalFile, avatarMimeType, avatarByteSize, ...metadata } = row;
  return {
    ...parseJson(recordJson, {}),
    ...metadata,
    avatarLocalFile,
    avatarMimeType,
    avatarByteSize,
  };
}

const DIGITAL_HUMAN_RECORD_COLUMNS = `
  id, owner_user_id AS ownerUserId, record_json AS recordJson,
  avatar_local_file AS avatarLocalFile,
  avatar_mime_type AS avatarMimeType,
  avatar_byte_size AS avatarByteSize,
  created_at AS persistedCreatedAt, updated_at AS persistedUpdatedAt
`;

export function listDigitalHumanRecords(ownerUserId) {
  return database.prepare(`
    SELECT ${DIGITAL_HUMAN_RECORD_COLUMNS}
    FROM digital_human_records
    WHERE (? IS NULL OR owner_user_id = ?)
      AND ${liveRecordPredicate("'digital_human_record'", "digital_human_records.id")}
    ORDER BY updated_at DESC
  `).all(ownerUserId, ownerUserId).map(mapDigitalHumanRecord);
}

export function getDigitalHumanRecord(id) {
  return mapDigitalHumanRecord(database.prepare(`
    SELECT ${DIGITAL_HUMAN_RECORD_COLUMNS}
    FROM digital_human_records
    WHERE id = ?
  `).get(id));
}

export function createDigitalHumanRecord({ id, ownerUserId, record }) {
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO digital_human_records (
      id, owner_user_id, record_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?)
  `).run(id, ownerUserId, JSON.stringify(record || {}), now, now);
  return getDigitalHumanRecord(id);
}

export function updateDigitalHumanRecord(id, record) {
  if (recordLifecycle.isDeleted("digital_human_record", id)) throw Object.assign(new Error("口播记录已删除，请重新创建"), { statusCode: 410, code: "RECORD_DELETED" });
  database.prepare(`
    UPDATE digital_human_records
    SET record_json = ?, updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(record || {}), new Date().toISOString(), id);
  return getDigitalHumanRecord(id);
}

export function setDigitalHumanAvatar(id, { localFile, mimeType, byteSize }) {
  if (recordLifecycle.isDeleted("digital_human_record", id)) throw Object.assign(new Error("口播记录已删除"), { statusCode: 410, code: "RECORD_DELETED" });
  recordLifecycle.remember();
  const current = getDigitalHumanRecord(id);
  if (!current) return null;
  const previousLocalFile = current.avatarLocalFile ? path.basename(current.avatarLocalFile) : "";
  database.prepare(`
    UPDATE digital_human_records
    SET avatar_local_file = ?, avatar_mime_type = ?, avatar_byte_size = ?, updated_at = ?
    WHERE id = ?
  `).run(path.basename(localFile), mimeType || null, Number(byteSize) || null, new Date().toISOString(), id);
  if (previousLocalFile && previousLocalFile !== path.basename(localFile)) {
    // Remove only this record's stale source edge after the new reference is
    // committed. The lifecycle graph then keeps a shared old avatar and
    // cleans an unreferenced one through the same guarded path as other media.
    const relativePath = `digital-human-inputs/${previousLocalFile}`;
    const mediaId = crypto.createHash("sha256").update(relativePath).digest("hex");
    try {
      database.prepare("DELETE FROM managed_media_sources WHERE media_id=? AND record_type='digital_human_record' AND record_id=?").run(mediaId, id);
      recordLifecycle.cleanup(mediaId);
    } catch {
      // A retained or legacy file stays in place; losing a shared avatar is
      // worse than leaving a reclaimable orphan for explicit storage cleanup.
    }
  }
  return getDigitalHumanRecord(id);
}

export function deleteDigitalHumanRecord(id, options = {}) {
  const record = getDigitalHumanRecord(id);
  if (!record) return { deleted: false, avatarRemoved: false, record };
  const result = recordLifecycle.remove("digital_human_record", id, options);
  return { ...result, avatarRemoved: result.localFileRemoved, record };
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
    metadata_json AS metadataJson, owner_user_id AS ownerUserId,
    created_at AS createdAt, updated_at AS updatedAt
  `;
}

function insertAsset({ kind, sourceRunId, sourceIndex = 0, title = "", prompt = "", model = "", mediaUrl, metadata = {}, createdAt, ownerUserId = null }) {
  if (!mediaUrl) return null;
  const archived = getAssetBySource(kind, sourceRunId, sourceIndex);
  if (archived && (recordLifecycle.isDeleted("asset", archived.id) || recordLifecycle.isDeleted(`${kind}_run`, sourceRunId))) return archived;
  const deleted = database.prepare(`
    SELECT 1 FROM deleted_assets
    WHERE kind = ? AND source_run_id = ? AND source_index = ?
  `).get(kind, sourceRunId, sourceIndex);
  if (deleted) return null;
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO assets (
      id, kind, source_run_id, source_index, title, prompt, model,
      media_url, metadata_json, created_at, updated_at, owner_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, source_run_id, source_index) DO UPDATE SET
      title = excluded.title,
      prompt = excluded.prompt,
      model = excluded.model,
      media_url = excluded.media_url,
      metadata_json = excluded.metadata_json,
      owner_user_id = COALESCE(assets.owner_user_id, excluded.owner_user_id),
      updated_at = excluded.updated_at
  `).run(
    crypto.randomUUID(), kind, sourceRunId, sourceIndex, title, prompt, model,
    mediaUrl, JSON.stringify(metadata), createdAt || now, now, ownerUserId,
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
    ownerUserId: run.ownerUserId,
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

export function isVideoOutputDeleted(runId) {
  if (database.prepare("SELECT 1 FROM deleted_assets WHERE kind = 'video' AND source_run_id = ? AND source_index = 0").get(runId)) return true;
  const outputs = listAssetsBySource("video", runId);
  return outputs.length > 0 && outputs.every(asset => recordLifecycle.isDeleted("asset", asset.id));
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
    ownerUserId: run.ownerUserId,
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
    SELECT id, prompt, model, mode, protocol, owner_user_id AS ownerUserId,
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

export function listAssets(kind = "all", ownerUserId = null, {
  q = "",
  createdFrom = null,
  createdTo = null,
  limit = 300,
  includeInternal = true,
  recordVisibility = "all",
  sourceScope = "all",
} = {}) {
  const filtered = kind === "image" || kind === "video";
  const filters = [liveRecordPredicate("'asset'", "assets.id")];
  const values = [];
  if (filtered) {
    filters.push("kind = ?");
    values.push(kind);
  }
  if (ownerUserId) {
    filters.push("owner_user_id = ?");
    values.push(ownerUserId);
  }
  filters.push(historyVisibilityPredicate("assets.kind || '_run'", "assets.source_run_id", includeInternal, recordVisibility, sourceScope));
  const keyword = typeof q === "string" ? q.trim().slice(0, 120) : "";
  if (keyword) {
    filters.push("(title LIKE ? OR prompt LIKE ? OR model LIKE ?)");
    const pattern = `%${keyword}%`;
    values.push(pattern, pattern, pattern);
  }
  if (createdFrom) {
    filters.push("created_at >= ?");
    values.push(createdFrom);
  }
  if (createdTo) {
    filters.push("created_at <= ?");
    values.push(createdTo);
  }
  const normalizedLimit = Math.min(500, Math.max(1, Number(limit) || 300));
  const statement = database.prepare(`
    SELECT ${assetColumns()}
    FROM assets
    ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
    ORDER BY created_at DESC, source_index ASC, id DESC
    LIMIT ?
  `);
  return statement.all(...values, normalizedLimit).map(mapAsset);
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

export function deleteAsset(id, options = {}) {
  const asset = getAsset(id);
  if (!asset) return null;
  return { ...asset, ...recordLifecycle.remove("asset", id, options) };
}

function normalizeLibraryTags(value) {
  const tags = Array.isArray(value) ? value : [];
  return [...new Set(tags
    .map((tag) => typeof tag === "string" ? tag.trim().replace(/\s+/g, " ") : "")
    .filter(Boolean)
    .map((tag) => tag.slice(0, 32)))]
    .slice(0, 20);
}

function normalizeLibraryText(value, maxLength, fallback = "") {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return (text || fallback).slice(0, maxLength);
}

function mapMaterial(row) {
  if (!row) return null;
  const { tagsJson, metadataJson, ...material } = row;
  return {
    ...material,
    tags: parseJson(tagsJson, []),
    metadata: parseJson(metadataJson, {}),
    isLocal: Boolean(material.localFile),
  };
}

const MATERIAL_COLUMNS = `
  id, owner_user_id AS ownerUserId, source_asset_id AS sourceAssetId,
  source_type AS sourceType,
  kind, status, title, description, tags_json AS tagsJson,
  original_name AS originalName, local_file AS localFile,
  mime_type AS mimeType, byte_size AS byteSize,
  metadata_json AS metadataJson,
  created_at AS createdAt, updated_at AS updatedAt
`;

export function getMaterial(id) {
  return mapMaterial(database.prepare(`SELECT ${MATERIAL_COLUMNS} FROM materials WHERE id = ?`).get(id));
}

export function getMaterialBySource(ownerUserId, sourceAssetId) {
  if (!ownerUserId || !sourceAssetId) return null;
  return mapMaterial(database.prepare(`
    SELECT ${MATERIAL_COLUMNS}
    FROM materials
    WHERE owner_user_id = ? AND source_asset_id = ?
  `).get(ownerUserId, sourceAssetId));
}

export function listMaterials({
  kind = "all",
  source = "all",
  sourceScope = "all",
  ownerUserId = null,
  q = "",
  createdFrom = null,
  createdTo = null,
  limit = 300,
} = {}) {
  const filters = [liveRecordPredicate("'material'", "materials.id")];
  const values = [];
  if (kind === "image" || kind === "video") {
    filters.push("kind = ?");
    values.push(kind);
  }
  if (source === "generated" || source === "asset" || source === "upload") {
    filters.push("source_type = ?");
    values.push(source === "asset" ? "generated" : source);
  }
  filters.push(historyVisibilityPredicate("'material'", "materials.id", true, "all", sourceScope));
  if (ownerUserId) {
    filters.push("owner_user_id = ?");
    values.push(ownerUserId);
  }
  const keyword = typeof q === "string" ? q.trim().slice(0, 120) : "";
  if (keyword) {
    filters.push("(title LIKE ? OR description LIKE ? OR tags_json LIKE ? OR original_name LIKE ?)");
    const pattern = `%${keyword}%`;
    values.push(pattern, pattern, pattern, pattern);
  }
  if (createdFrom) {
    filters.push("created_at >= ?");
    values.push(createdFrom);
  }
  if (createdTo) {
    filters.push("created_at <= ?");
    values.push(createdTo);
  }
  const normalizedLimit = Math.min(500, Math.max(1, Number(limit) || 300));
  return database.prepare(`
    SELECT ${MATERIAL_COLUMNS}
    FROM materials
    ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(...values, normalizedLimit).map(mapMaterial);
}

export function createMaterial({
  id = crypto.randomUUID(),
  ownerUserId,
  sourceAssetId = null,
  sourceType = sourceAssetId ? "generated" : "upload",
  kind = "image",
  status = "pending",
  title = "",
  description = "",
  tags = [],
  originalName = "",
  localFile = null,
  mimeType = null,
  byteSize = null,
  metadata = {},
}) {
  const now = new Date().toISOString();
  const normalizedKind = kind === "video" ? "video" : "image";
  const normalizedStatus = ["pending", "ready", "failed"].includes(status) ? status : "pending";
  const result = database.prepare(`
    INSERT INTO materials (
      id, owner_user_id, source_asset_id, source_type, kind, status, title, description,
      tags_json, original_name, local_file, mime_type, byte_size,
      metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, source_asset_id) DO NOTHING
  `).run(
    id,
    ownerUserId,
    sourceAssetId,
    sourceType === "generated" ? "generated" : "upload",
    normalizedKind,
    normalizedStatus,
    normalizeLibraryText(title, 120, originalName || "未命名素材"),
    normalizeLibraryText(description, 2000),
    JSON.stringify(normalizeLibraryTags(tags)),
    normalizeLibraryText(originalName, 240),
    localFile ? path.basename(localFile) : null,
    mimeType || null,
    Number.isFinite(Number(byteSize)) ? Number(byteSize) : null,
    JSON.stringify(metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {}),
    now,
    now,
  );
  const material = result.changes
    ? getMaterial(id)
    : getMaterialBySource(ownerUserId, sourceAssetId);
  return { material, created: Boolean(result.changes) };
}

export function updateMaterial(id, input = {}) {
  const current = getMaterial(id);
  if (!current) return null;
  const title = input.title === undefined ? current.title : normalizeLibraryText(input.title, 120, current.originalName || "未命名素材");
  const description = input.description === undefined ? current.description : normalizeLibraryText(input.description, 2000);
  const tags = input.tags === undefined ? current.tags : normalizeLibraryTags(input.tags);
  database.prepare(`
    UPDATE materials
    SET title = ?, description = ?, tags_json = ?, updated_at = ?
    WHERE id = ?
  `).run(title, description, JSON.stringify(tags), new Date().toISOString(), id);
  return getMaterial(id);
}

export function setMaterialMedia(id, { kind, originalName = "", localFile, mimeType, byteSize, metadata = null }) {
  recordLifecycle.remember();
  const current = getMaterial(id);
  if (!current) return null;
  database.prepare(`
    UPDATE materials
    SET kind = ?, status = 'ready', original_name = COALESCE(NULLIF(original_name, ''), ?),
        local_file = ?, mime_type = ?, byte_size = ?,
        metadata_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    kind === "video" ? "video" : "image",
    normalizeLibraryText(originalName, 240, path.basename(localFile || "")),
    path.basename(localFile || ""),
    mimeType || null,
    Number(byteSize) || null,
    JSON.stringify(metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : current.metadata),
    new Date().toISOString(),
    id,
  );
  return getMaterial(id);
}

export function deleteMaterial(id, options = {}) {
  const material = getMaterial(id);
  if (!material) return null;
  return { ...material, ...recordLifecycle.remove("material", id, options) };
}

function mapCharacter(row) {
  if (!row) return null;
  const { tagsJson, metadataJson, isSystem, ...character } = row;
  return {
    ...character,
    isSystem: Boolean(isSystem),
    tags: parseJson(tagsJson, []),
    metadata: parseJson(metadataJson, {}),
    isLocal: Boolean(character.localFile),
  };
}

const CHARACTER_COLUMNS = `
  id, owner_user_id AS ownerUserId, is_system AS isSystem, status,
  name, category, description, tags_json AS tagsJson,
  builtin_key AS builtinKey, original_name AS originalName,
  local_file AS localFile, mime_type AS mimeType, byte_size AS byteSize,
  metadata_json AS metadataJson,
  created_at AS createdAt, updated_at AS updatedAt
`;

export function getCharacter(id) {
  return mapCharacter(database.prepare(`SELECT ${CHARACTER_COLUMNS} FROM characters WHERE id = ?`).get(id));
}

export function listCharacters({ scope = "all", ownerUserId = null, q = "", category = "", limit = 300, sourceScope = "all" } = {}) {
  const filters = [liveRecordPredicate("'character'", "characters.id")];
  const values = [];
  if (scope === "system") filters.push("is_system = 1");
  filters.push(historyVisibilityPredicate("'character'", "characters.id", true, "all", sourceScope));
  if (scope === "mine") {
    filters.push("is_system = 0 AND owner_user_id = ?");
    values.push(ownerUserId || "");
  } else if (ownerUserId) {
    filters.push("(is_system = 1 OR owner_user_id = ?)");
    values.push(ownerUserId);
  }
  const keyword = typeof q === "string" ? q.trim().slice(0, 120) : "";
  if (keyword) {
    filters.push("(name LIKE ? OR category LIKE ? OR description LIKE ? OR tags_json LIKE ?)");
    const pattern = `%${keyword}%`;
    values.push(pattern, pattern, pattern, pattern);
  }
  const normalizedCategory = typeof category === "string" ? category.trim().slice(0, 80) : "";
  if (normalizedCategory) {
    filters.push("category = ?");
    values.push(normalizedCategory);
  }
  const normalizedLimit = Math.min(500, Math.max(1, Number(limit) || 300));
  return database.prepare(`
    SELECT ${CHARACTER_COLUMNS}
    FROM characters
    ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
    ORDER BY is_system DESC, created_at DESC, id ASC
    LIMIT ?
  `).all(...values, normalizedLimit).map(mapCharacter);
}

export function createCharacter({
  id = crypto.randomUUID(),
  ownerUserId,
  name,
  category = "",
  description = "",
  tags = [],
  status = "pending",
  originalName = "",
  localFile = null,
  mimeType = null,
  byteSize = null,
  metadata = {},
}) {
  const now = new Date().toISOString();
  const normalizedName = normalizeLibraryText(name, 80, originalName || "未命名角色");
  database.prepare(`
    INSERT INTO characters (
      id, owner_user_id, is_system, status, name, category, description,
      tags_json, builtin_key, original_name, local_file, mime_type,
      byte_size, metadata_json, created_at, updated_at
    ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    ownerUserId,
    ["pending", "ready", "failed"].includes(status) ? status : "pending",
    normalizedName,
    normalizeLibraryText(category, 80),
    normalizeLibraryText(description, 2000),
    JSON.stringify(normalizeLibraryTags(tags)),
    normalizeLibraryText(originalName, 240),
    localFile ? path.basename(localFile) : null,
    mimeType || null,
    Number.isFinite(Number(byteSize)) ? Number(byteSize) : null,
    JSON.stringify(metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {}),
    now,
    now,
  );
  return getCharacter(id);
}

export function updateCharacter(id, input = {}) {
  const current = getCharacter(id);
  if (!current) return null;
  if (current.isSystem) return current;
  const name = input.name === undefined ? current.name : normalizeLibraryText(input.name, 80, current.name);
  const category = input.category === undefined ? current.category : normalizeLibraryText(input.category, 80);
  const description = input.description === undefined ? current.description : normalizeLibraryText(input.description, 2000);
  const tags = input.tags === undefined ? current.tags : normalizeLibraryTags(input.tags);
  const status = input.status === undefined
    ? current.status
    : (["pending", "ready", "failed"].includes(input.status) ? input.status : current.status);
  database.prepare(`
    UPDATE characters
    SET name = ?, category = ?, description = ?, tags_json = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(name, category, description, JSON.stringify(tags), status, new Date().toISOString(), id);
  return getCharacter(id);
}

export function setCharacterMedia(id, { originalName = "", localFile, mimeType, byteSize, metadata = null }) {
  recordLifecycle.remember();
  const current = getCharacter(id);
  if (!current || current.isSystem) return current;
  database.prepare(`
    UPDATE characters
    SET status = 'ready', original_name = COALESCE(NULLIF(original_name, ''), ?),
        local_file = ?, mime_type = ?, byte_size = ?, metadata_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    normalizeLibraryText(originalName, 240, path.basename(localFile || "")),
    path.basename(localFile || ""),
    mimeType || null,
    Number(byteSize) || null,
    JSON.stringify(metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : current.metadata),
    new Date().toISOString(),
    id,
  );
  return getCharacter(id);
}

export function deleteCharacter(id, options = {}) {
  const character = getCharacter(id);
  if (!character || character.isSystem) return null;
  return { ...character, ...recordLifecycle.remove("character", id, options) };
}

syncStoredAssets();

export function getDatabaseStats() {
  return {
    users: database.prepare("SELECT COUNT(*) AS count FROM app_users WHERE is_active = 1").get().count,
    authSessions: database.prepare("SELECT COUNT(*) AS count FROM auth_sessions").get().count,
    auditEvents: database.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count,
    conversations: database.prepare("SELECT COUNT(*) AS count FROM conversations").get().count,
    messages: database.prepare("SELECT COUNT(*) AS count FROM messages").get().count,
    modelRuns: database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count,
    imageRuns: database.prepare("SELECT COUNT(*) AS count FROM image_runs").get().count,
    videoRuns: database.prepare("SELECT COUNT(*) AS count FROM video_runs").get().count,
    audioTranscriptionRuns: database.prepare("SELECT COUNT(*) AS count FROM audio_transcription_runs").get().count,
    digitalHumanRecords: database.prepare("SELECT COUNT(*) AS count FROM digital_human_records").get().count,
    longVideoProjects: database.prepare("SELECT COUNT(*) AS count FROM long_video_projects").get().count,
    collectorRecords: database.prepare("SELECT COUNT(*) AS count FROM collector_records").get().count,
    videoBreakdownRecords: database.prepare("SELECT COUNT(*) AS count FROM video_breakdown_records").get().count,
    knowledgeEntries: database.prepare("SELECT COUNT(*) AS count FROM knowledge_entries").get().count,
    assets: database.prepare("SELECT COUNT(*) AS count FROM assets").get().count,
    localAssets: database.prepare("SELECT COUNT(*) AS count FROM assets WHERE local_file IS NOT NULL").get().count,
    materials: database.prepare("SELECT COUNT(*) AS count FROM materials").get().count,
    characters: database.prepare("SELECT COUNT(*) AS count FROM characters").get().count,
    creditAccounts: database.prepare("SELECT COUNT(*) AS count FROM workspace_credit_account").get().count,
    creditLedgerEntries: database.prepare("SELECT COUNT(*) AS count FROM credit_ledger").get().count,
    databaseBytes: fs.statSync(databasePath).size,
  };
}

export const storageInfo = {
  databasePath,
  dataDirectory,
  assetsDirectory,
  referencesDirectory,
  videoInputsDirectory,
  audioInputsDirectory,
  digitalHumanDirectory,
  longVideoDirectory,
  materialsDirectory,
  charactersDirectory,
  host: os.hostname(),
};

const softwareLicenses = createAppLicenseStore(database, softwareLicenseVerifierKey);
export const getSoftwareLicenseStatus = softwareLicenses.status;
export const redeemSoftwareLicense = softwareLicenses.redeem;
export const getSoftwareLicenseDetails = softwareLicenses.details;
export const clearSoftwareLicense = softwareLicenses.clear;
