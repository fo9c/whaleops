import { DatabaseSync } from "node:sqlite";
import path from "node:path";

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
}

const label = value => typeof value === "string" ? value.trim().slice(0, 160) : "";
export function recordClassification(input = {}) {
  const workflowType = label(input.workflowType || (input.digitalHumanRecordId ? "digital-human" : ""));
  return {
    recordVisibility: input.recordVisibility === "internal" || input.digitalHumanRecordId ? "internal" : "workspace",
    workflowType,
    parentRecordId: label(input.parentRecordId || input.digitalHumanRecordId),
  };
}

export function createRecordVisibilityStore({ dataDirectory, databasePath = path.join(dataDirectory, "yingyan.db") }) {
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA busy_timeout = 5000");
  initializeRecordVisibility(database);
  const read = database.prepare(`SELECT visibility AS recordVisibility,
    workflow_type AS workflowType, parent_record_id AS parentRecordId
    FROM record_visibility WHERE record_type = ? AND record_id = ?`);
  const insert = database.prepare(`INSERT OR IGNORE INTO record_visibility
    (record_type, record_id, visibility, workflow_type, parent_record_id) VALUES (?, ?, ?, ?, ?)`);
  const get = (type, id) => read.get(type, id) || { recordVisibility: "workspace", workflowType: "", parentRecordId: "" };
  const set = (type, id, input) => {
    if (!id) return null;
    const metadata = recordClassification(input);
    // Continuing an existing conversation must never reclassify it and hide
    // other people's work. The first persisted classification wins.
    insert.run(type, id, metadata.recordVisibility, metadata.workflowType, metadata.parentRecordId);
    return get(type, id);
  };
  const annotate = (type, record) => record ? {
    ...record,
    ...get(type === "asset" ? `${record.kind}_run` : type, type === "asset" ? record.sourceRunId : record.id),
  } : record;

  // Only explicit historical links are migrated; never infer from prompts or
  // image similarity. Unknown legacy records remain visible, not discarded.
  const exists = name => database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const internal = (type, id, workflowType, parentRecordId) => set(type, id, { recordVisibility: "internal", workflowType, parentRecordId });
  if (exists("digital_human_records")) {
    for (const row of database.prepare("SELECT id, record_json FROM digital_human_records").all()) {
      try {
        const record = JSON.parse(row.record_json);
        internal("image_run", record.imageRunId, "digital-human", row.id);
        for (const key of ["analysisConversationId", "actionConversationId", "videoPromptConversationId"]) {
          internal("conversation", record[key], "digital-human", row.id);
        }
      } catch { /* Ignore malformed legacy JSON; don't alter its data. */ }
    }
  }
  if (exists("long_video_projects")) {
    for (const row of database.prepare("SELECT id, record_json FROM long_video_projects").all()) {
      try {
        const record = JSON.parse(row.record_json);
        internal("audio_transcription_run", record.transcriptionRunId, "one-click-remake", row.id);
        for (const frame of record.turbo?.frames || []) internal("image_run", frame.imageRunId, "one-click-remake", row.id);
      } catch {}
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

  return {
    get, set, annotate,
    list(type, records, { isAdmin = false, visibility = "all" } = {}) {
      return records.map(record => annotate(type, record)).filter(record =>
        (isAdmin || record.recordVisibility !== "internal")
        && (!["workspace", "internal"].includes(visibility) || record.recordVisibility === visibility));
    },
    close() { database.close(); },
  };
}
