import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { DATABASE_FILENAME } from './data-paths.mjs';
import { recordSourceLabel, matchesSourceScope } from "../shared/record-source.mjs";

// A history category, not an authorization boundary: workflows may still
// fetch their intermediate outputs by ID. Authentication is always required.
export function initializeRecordVisibility(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS record_visibility (
    record_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    visibility TEXT NOT NULL CHECK (visibility IN ('workspace', 'internal')),
    workflow_type TEXT NOT NULL DEFAULT '',
    parent_record_id TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (record_type, record_id)
  )`);
  const columns = new Set(database.prepare("PRAGMA table_info(record_visibility)").all().map(row => row.name));
  for (const name of ["origin_type", "source_feature", "workflow_stage"]) {
    if (!columns.has(name)) database.exec(`ALTER TABLE record_visibility ADD COLUMN ${name} TEXT NOT NULL DEFAULT '${name === "origin_type" ? "unknown" : ""}'`);
  }
  database.exec("UPDATE record_visibility SET origin_type = 'workflow' WHERE workflow_type != '' AND origin_type = 'unknown'");
}

const label = value => typeof value === "string" ? value.trim().slice(0, 160) : "";
export function recordClassification(input = {}) {
  const workflowType = label(input.workflowType || (input.digitalHumanRecordId ? "digital-human" : ""));
  return {
    recordVisibility: input.recordVisibility === "internal" || input.digitalHumanRecordId ? "internal" : "workspace",
    workflowType,
    parentRecordId: label(input.parentRecordId || input.digitalHumanRecordId),
    originType: workflowType ? "workflow" : ["direct", "upload", "builtin", "unknown"].includes(input.originType) ? input.originType : "direct",
    sourceFeature: label(input.sourceFeature),
    workflowStage: label(input.workflowStage),
  };
}

export function createRecordVisibilityStore({ dataDirectory, databasePath = path.join(dataDirectory, DATABASE_FILENAME) }) {
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA busy_timeout = 5000");
  initializeRecordVisibility(database);
  const read = database.prepare(`SELECT visibility AS recordVisibility,
    workflow_type AS workflowType, parent_record_id AS parentRecordId,
    origin_type AS originType, source_feature AS sourceFeature, workflow_stage AS workflowStage
    FROM record_visibility WHERE record_type = ? AND record_id = ?`);
  const insert = database.prepare(`INSERT OR IGNORE INTO record_visibility
    (record_type, record_id, visibility, workflow_type, parent_record_id, origin_type, source_feature, workflow_stage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const get = (type, id) => read.get(type, id) || { recordVisibility: "workspace", workflowType: "", parentRecordId: "", originType: "unknown", sourceFeature: "", workflowStage: "" };
  const set = (type, id, input) => {
    if (!id) return null;
    const metadata = recordClassification(input);
    // Continuing an existing conversation must never reclassify it and hide
    // other people's work. The first persisted classification wins.
    insert.run(type, id, metadata.recordVisibility, metadata.workflowType, metadata.parentRecordId, metadata.originType, metadata.sourceFeature || ({conversation:"text-chat", image_run:"image-call", video_run:"generate", audio_transcription_run:"audio-transcription"})[type] || "", metadata.workflowStage);
    return get(type, id);
  };
  const annotate = (type, record) => {
    if (!record) return record;
    const result = { ...record, ...get(type === "asset" ? `${record.kind}_run` : type, type === "asset" ? record.sourceRunId : record.id) };
    return { ...result, sourceLabel: recordSourceLabel(result) };
  };

  // Only explicit historical links are migrated; never infer from prompts or
  // image similarity. Unknown legacy records remain visible, not discarded.
  const exists = name => database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const internal = (type, id, workflowType, parentRecordId) => set(type, id, { recordVisibility: "internal", workflowType, parentRecordId });
  // Explicit parent references prove origin even if an older request was
  // initially classified as a standalone invocation. Visibility stays intact.
  const link = (type, id, workflowType, parentRecordId, workflowStage = "") => {
    if (!id) return;
    set(type, id, { workflowType, parentRecordId, workflowStage });
    database.prepare("UPDATE record_visibility SET origin_type='workflow', workflow_type=?, parent_record_id=?, workflow_stage=CASE WHEN workflow_stage='' THEN ? ELSE workflow_stage END WHERE record_type=? AND record_id=?")
      .run(workflowType, parentRecordId, workflowStage, type, id);
  };
  if (exists("digital_human_records")) {
    for (const row of database.prepare("SELECT id, record_json FROM digital_human_records").all()) {
      try {
        const record = JSON.parse(row.record_json);
        link("video_run", record.videoRunId, "digital-human", row.id, "口播成片");
        internal("image_run", record.imageRunId, "digital-human", row.id);
        link("image_run", record.imageRunId, "digital-human", row.id, "动作分镜");
        for (const key of ["analysisConversationId", "actionConversationId", "videoPromptConversationId"]) {
          internal("conversation", record[key], "digital-human", row.id);
          link("conversation", record[key], "digital-human", row.id, ({analysisConversationId:"人物分析",actionConversationId:"动作脚本",videoPromptConversationId:"视频提示词"})[key]);
        }
      } catch { /* Ignore malformed legacy JSON; don't alter its data. */ }
    }
  }
  if (exists("long_video_projects")) {
    for (const row of database.prepare("SELECT id, record_json FROM long_video_projects").all()) {
      try {
        const record = JSON.parse(row.record_json);
        link("video_run", record.videoRunId, "one-click-remake", row.id, "同款成片");
        for (const generation of record.generations || []) link("video_run", generation.runId, "one-click-remake", row.id, "同款成片");
        internal("audio_transcription_run", record.transcriptionRunId, "one-click-remake", row.id);
        for (const frame of record.turbo?.frames || []) { internal("image_run", frame.imageRunId, "one-click-remake", row.id); link("image_run", frame.imageRunId, "one-click-remake", row.id, "目标分镜"); }
      } catch {}
    }
  }
  if (exists("video_runs")) {
    // Saved API mode is explicit provenance; unrelated historical runs remain unknown.
    for (const row of database.prepare("SELECT id, mode FROM video_runs WHERE mode IN ('replacement', 'one-click-remake')").all()) {
      if (row.mode === "replacement") link("video_run", row.id, "video-replacement", row.id, "替换成片");
      else if (!get("video_run", row.id).workflowType) link("video_run", row.id, "one-click-remake", "", "同款成片");
    }
  }
  if (exists("video_breakdown_records")) {
    for (const row of database.prepare("SELECT id, asr_run_id FROM video_breakdown_records WHERE asr_run_id IS NOT NULL").all()) {
      internal("audio_transcription_run", row.asr_run_id, "video-breakdown", row.id);
    }
  }
  if (exists("shot_timeline_records")) {
    for (const row of database.prepare("SELECT id, record_json FROM shot_timeline_records").all()) {
      try { internal("audio_transcription_run", JSON.parse(row.record_json).transcriptionRunId, "shot-timeline", row.id); } catch {}
    }
  }

  function annotateLibrary(type, record) {
    if (!record) return record;
    let origin;
    if (type === "character") {
      origin = record.isSystem ? { originType: "builtin" }
        : record.metadata?.generationType === "ai-reference" ? { originType: "workflow", workflowType: "character-reference", parentRecordId: record.id, workflowStage: "角色参考图" }
        : { originType: record.localFile || record.mediaPath ? "upload" : "unknown" };
    } else if (record.sourceType === "upload") origin = { originType: "upload" };
    else {
      let asset;
      if (record.sourceAssetId && exists("assets")) asset = database.prepare("SELECT kind, source_run_id AS sourceRunId FROM assets WHERE id=?").get(record.sourceAssetId);
      origin = asset ? get(`${asset.kind}_run`, asset.sourceRunId)
        : record.metadata?.sourceRunId ? get(`${record.metadata.sourceAssetKind || record.kind}_run`, record.metadata.sourceRunId)
        : record.metadata?.provenance || { originType: "unknown" };
    }
    // A library entry is a user-facing deliverable even when its source is internal.
    const metadata = { ...origin, recordVisibility: "workspace" };
    set(type, record.id, metadata);
    database.prepare("UPDATE record_visibility SET origin_type=?, workflow_type=?, parent_record_id=?, workflow_stage=? WHERE record_type=? AND record_id=?")
      .run(metadata.originType || "unknown", metadata.workflowType || "", metadata.parentRecordId || "", metadata.workflowStage || "", type, record.id);
    return annotate(type, record);
  }
  function syncLibraryOrigins() {
    for (const type of ["material", "character"]) {
      const table = type === "material" ? "materials" : "characters";
      if (!exists(table)) continue;
      for (const row of database.prepare(`SELECT * FROM ${table}`).all()) {
        let metadata = {}; try { metadata = JSON.parse(row.metadata_json || "{}"); } catch {}
        annotateLibrary(type, { id: row.id, sourceType: row.source_type, sourceAssetId: row.source_asset_id, kind: row.kind, isSystem: Boolean(row.is_system), localFile: row.local_file, metadata });
      }
    }
  }
  syncLibraryOrigins();
  return {
    get, set, annotate, annotateLibrary, syncLibraryOrigins, link,
    list(type, records, { isAdmin = false, includeInternal = isAdmin, visibility = "all", sourceScope = "all" } = {}) {
      return records.map(record => annotate(type, record)).filter(record =>
        (includeInternal || record.recordVisibility !== "internal")
        && (!["workspace", "internal"].includes(visibility) || record.recordVisibility === visibility)
        && matchesSourceScope(record, sourceScope));
    },
    close() { database.close(); },
  };
}
