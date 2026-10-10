import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TYPES = {
  conversation: ["conversations", "references", "文字记录"],
  image_run: ["image_runs", "references", "图像生成"],
  video_run: ["video_runs", "video-inputs", "视频生成"],
  audio_transcription_run: ["audio_transcription_runs", "audio-inputs", "音频转文字"],
  digital_human_record: ["digital_human_records", "digital-human-inputs", "数字人口播"],
  long_video_project: ["long_video_projects", "long-video-inputs", "一键做同款"],
  video_prompt_record: ["shot_timeline_records", "shot-timeline-inputs", "视频提示词拆解"],
  image_prompt_record: ["image_decompose_records", "image-decompose-inputs", "图像提示词拆解"],
  video_breakdown_record: ["video_breakdown_records", "audio-inputs", "爆款视频拆解"],
  collector_record: ["collector_records", "collector-media", "视频采集"],
  asset: ["assets", "assets", "资产库"],
  material: ["materials", "materials", "素材库"],
  character: ["characters", "characters", "角色库"],
  knowledge_entry: ["knowledge_entries", "audio-inputs", "知识记录"],
};
const keyFor = (type, id) => `${type}:${id}`;
const normalizeType = type => ({ shot_timeline_record: "video_prompt_record", image_decompose_record: "image_prompt_record" }[type] || type);
const fail = (message, statusCode = 400, code = "RECORD_LIFECYCLE_INVALID") => Object.assign(new Error(message), { statusCode, code });
const parse = value => { try { return JSON.parse(value); } catch { return null; } };
const provenanceKeys = /^(?:owner_?user_?id|parent_?record_?id|workflow_?record_?id|source_?run_?id|created_?by_?user_?id)$/i;

export function initializeRecordLifecycle(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS record_lifecycle (
      record_type TEXT NOT NULL, record_id TEXT NOT NULL, deleted_at TEXT NOT NULL,
      actor_user_id TEXT, PRIMARY KEY(record_type, record_id)
    );
    CREATE TABLE IF NOT EXISTS managed_media (
      id TEXT PRIMARY KEY, relative_path TEXT UNIQUE NOT NULL, mime_type TEXT,
      byte_size INTEGER NOT NULL DEFAULT 0, registered_at TEXT NOT NULL, removed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS managed_media_sources (
      media_id TEXT NOT NULL, record_type TEXT NOT NULL, record_id TEXT NOT NULL, title TEXT NOT NULL,
      PRIMARY KEY(media_id, record_type, record_id)
    );
  `);
}

export function liveRecordPredicate(typeSql, idSql) {
  return `NOT EXISTS (SELECT 1 FROM record_lifecycle l WHERE l.record_type = ${typeSql} AND l.record_id = ${idSql})`;
}

/** Index existing media in place. Records are immutable deletion snapshots; the
 * separate tombstone removes a history entry without breaking parent ID links. */
export function createRecordLifecycleStore({ database, dataDirectory, beforePreview }) {
  initializeRecordLifecycle(database);
  const root = path.resolve(dataDirectory);
  const directories = new Set(Object.values(TYPES).map(item => item[1]));
  const existsTable = name => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  const deleted = (type, id) => Boolean(database.prepare("SELECT 1 FROM record_lifecycle WHERE record_type=? AND record_id=?").get(type, id));

  // Never follow symlinks or accept arbitrary filesystem paths from records.
  function managedPath(relativePath) {
    if (typeof relativePath !== "string" || path.isAbsolute(relativePath)) return null;
    const pieces = relativePath.split(/[\\/]/);
    if (!directories.has(pieces[0]) || pieces.some(item => !item || item === "." || item === "..")) return null;
    let current = root;
    for (const piece of pieces) {
      current = path.join(current, piece);
      try { if (fs.lstatSync(current).isSymbolicLink()) return null; }
      catch (error) { if (error.code !== "ENOENT") return null; }
    }
    return current;
  }

  function index() {
    const nodes = new Map();
    const ids = new Map();
    const media = new Map();
    for (const [type, [table, directory, label]] of Object.entries(TYPES)) {
      if (!existsTable(table)) continue;
      for (const row of database.prepare(`SELECT * FROM ${table}`).all()) {
        const content = row.record_json ? parse(row.record_json) || {} : {};
        const node = { type, id: row.id, key: keyFor(type, row.id), row, content, directory,
          title: content.title || row.title || content.source?.name || row.source_name || row.name || label,
          live: row.status !== "deleted" && !deleted(type, row.id), edges: new Set(), files: new Set() };
        nodes.set(node.key, node);
        if (!ids.has(row.id)) ids.set(row.id, []);
        ids.get(row.id).push(node.key);
      }
    }
    const addFile = (node, relativePath, mimeType = "") => {
      const absolute = managedPath(relativePath);
      if (!absolute) return;
      let stat;
      try { stat = fs.statSync(absolute); } catch { return; }
      if (!stat.isFile()) return;
      const id = crypto.createHash("sha256").update(relativePath).digest("hex");
      node.files.add(id);
      media.set(id, { id, relativePath, absolute, byteSize: stat.size, mimeType });
      database.prepare(`INSERT INTO managed_media (id, relative_path, mime_type, byte_size, registered_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET byte_size=excluded.byte_size,
        mime_type=COALESCE(NULLIF(excluded.mime_type,''),managed_media.mime_type), removed_at=NULL`)
        .run(id, relativePath, mimeType, stat.size, new Date().toISOString());
      database.prepare(`INSERT INTO managed_media_sources (media_id, record_type, record_id, title) VALUES (?, ?, ?, ?)
        ON CONFLICT(media_id,record_type,record_id) DO UPDATE SET title=excluded.title`)
        .run(id, node.type, node.id, String(node.title).slice(0, 240));
    };
    const mediaUrls = new Map();
    for (const node of nodes.values()) {
      if (node.type === "asset") {
        if (node.row.media_url) mediaUrls.set(node.row.media_url, node.key);
        nodes.get(keyFor(`${node.row.kind}_run`, node.row.source_run_id))?.edges.add(node.key);
      }
    }
    const walk = (node, value, field = "") => {
      if (value == null || provenanceKeys.test(field)) return;
      if (Array.isArray(value)) { for (const item of value) walk(node, item, field); return; }
      if (typeof value === "object") {
        for (const [name, item] of Object.entries(value)) walk(node, item, name);
        return;
      }
      if (typeof value !== "string" || value.startsWith("data:")) return;
      if (field.endsWith("_json")) { walk(node, parse(value)); return; }
      if (/^(?:local_?file|source_?local_?file|avatar_?local_?file|archive_?key)$/i.test(field) && value === path.basename(value)) {
        addFile(node, `${/^archive_?key$/i.test(field) ? "video-inputs" : node.directory}/${value}`, node.row.mime_type || node.row.source_mime_type || "");
      }
      if (field !== "id") for (const target of ids.get(value) || []) if (target !== node.key) node.edges.add(target);
      if (mediaUrls.has(value) && mediaUrls.get(value) !== node.key) node.edges.add(mediaUrls.get(value));
      // Local API URLs are explicit record references, including nested media routes.
      for (const match of value.matchAll(/\/api\/(?:assets|materials|characters|conversations|image-runs|video-runs|audio-transcription-runs|digital-human-records|long-video\/projects|shot-timeline\/records|image-decompose\/records|video-breakdown\/records)\/([^/?#\s"<>]+)/g)) {
        let id; try { id = decodeURIComponent(match[1]); } catch { continue; }
        for (const target of ids.get(id) || []) if (target !== node.key) node.edges.add(target);
      }
      if (node.type === "collector_record") {
        const matches = value.match(/(?:^|\/)([a-f0-9]{64})(?:\.(?:mp4|webm|mov))?$/i);
        if (matches) {
          const collectorRoot = path.join(root, "collector-media");
          const subdirs = fs.existsSync(collectorRoot) ? fs.readdirSync(collectorRoot, { withFileTypes: true }).filter(item => item.isDirectory() && !item.isSymbolicLink()).map(item => item.name) : [];
          for (const subdir of ["", ...subdirs]) for (const ext of ["mp4", "webm", "mov"]) {
            addFile(node, ["collector-media", subdir, `${matches[1]}.${ext}`].filter(Boolean).join("/"), ext === "mov" ? "video/quicktime" : `video/${ext}`);
          }
        }
      }
    };
    for (const node of nodes.values()) {
      walk(node, node.row);
      if (node.type === "conversation") {
        for (const table of ["messages", "model_runs"]) if (existsTable(table)) {
          for (const row of database.prepare(`SELECT * FROM ${table} WHERE conversation_id=?`).all(node.id)) walk(node, row);
        }
      }
    }
    // Include abandoned uploads and files retained by older versions. An
    // unlinked upload may belong to an active browser draft, so discovery alone
    // never authorizes cleanup; only explicit archived provenance does.
    for (const directory of directories) {
      const folder = path.join(root, directory);
      if (!fs.existsSync(folder) || fs.lstatSync(folder).isSymbolicLink()) continue;
      const pending = [{ folder, relative: directory, depth: 0 }];
      while (pending.length) {
        const current = pending.pop();
        for (const entry of fs.readdirSync(current.folder, { withFileTypes: true })) {
          if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
          const relativePath = `${current.relative}/${entry.name}`;
          if (entry.isDirectory() && directory === "collector-media" && current.depth === 0) {
            pending.push({ folder: path.join(current.folder, entry.name), relative: relativePath, depth: 1 });
          } else if (entry.isFile() && /\.(?:png|jpe?g|webp|gif|avif|mp4|webm|mov|mkv|wav|mp3|m4a|aac|ogg|flac|bin)$/i.test(entry.name)) {
            const absolute = managedPath(relativePath);
            if (!absolute) continue;
            const id = crypto.createHash("sha256").update(relativePath).digest("hex");
            if (media.has(id)) continue;
            const byteSize = fs.statSync(absolute).size;
            database.prepare(`INSERT INTO managed_media (id,relative_path,byte_size,registered_at) VALUES (?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET byte_size=excluded.byte_size,removed_at=NULL`)
              .run(id, relativePath, byteSize, new Date().toISOString());
            media.set(id, { id, relativePath, absolute, byteSize, mimeType: "" });
          }
        }
      }
    }
    // Explicit internal-child links also preserve full workflow archives when
    // a parent only stored the workflow ID rather than every individual run ID.
    if (existsTable("record_visibility")) for (const row of database.prepare("SELECT * FROM record_visibility WHERE parent_record_id IS NOT NULL AND parent_record_id != ''").all()) {
      const child = nodes.get(keyFor(row.record_type, row.record_id));
      if (!child) continue;
      for (const parent of ids.get(row.parent_record_id) || []) nodes.get(parent)?.edges.add(child.key);
    }
    const reachable = start => {
      const files = new Set();
      const visited = new Set();
      const pending = [start];
      while (pending.length) {
        const key = pending.pop();
        if (visited.has(key)) continue;
        visited.add(key);
        const node = nodes.get(key);
        if (!node) continue;
        for (const id of node.files) files.add(id);
        pending.push(...node.edges);
      }
      return files;
    };
    const references = new Map();
    for (const node of nodes.values()) if (node.live) for (const id of reachable(node.key)) {
      if (!references.has(id)) references.set(id, []);
      references.get(id).push({ type: node.type, id: node.id, title: node.title });
    }
    return { nodes, media, reachable, references };
  }

  function publicFile(row, graph, excludeKey = "") {
    const retainedBy = (graph.references.get(row.id) || []).filter(item => keyFor(item.type, item.id) !== excludeKey);
    const sources = database.prepare("SELECT record_type AS type, record_id AS id, title FROM managed_media_sources WHERE media_id=?").all(row.id);
    if (!sources.length) retainedBy.push({ type: "unlinked_upload", id: row.id, title: "未关联的上传素材，可能仍用于草稿" });
    const absolute = managedPath(row.relative_path);
    const available = Boolean(absolute && fs.existsSync(absolute) && !row.removed_at);
    return { id: row.id, name: path.basename(row.relative_path), byteSize: row.byte_size,
      mimeType: row.mime_type || "application/octet-stream", available, removedAt: row.removed_at,
      canDelete: available && retainedBy.length === 0, retainedBy,
      sources,
      mediaPath: available ? `/api/managed-media/${row.id}/media` : null };
  }

  function requireNode(type, id, graph) {
    if (!TYPES[type] || type === "knowledge_entry") throw fail("不支持的记录类型");
    const node = graph.nodes.get(keyFor(type, id));
    if (!node) throw fail("记录不存在", 404, "NOT_FOUND");
    if (type === "character" && node.row.is_system) throw fail("系统默认角色为只读", 403, "SYSTEM_CHARACTER_READ_ONLY");
    const status = String(node.row.task_status || node.row.status || node.content.status || "").toLowerCase();
    const activeStatuses = new Set(["running", "queued", "processing", "analyzing", "recognizing", "transcribing", "submitting", "submitted", "storyboarding", "rendering", "uploading"]);
    const activeStage = String(node.row.analysis_stage || "").toLowerCase();
    const busyStage = ["scanning", "queued", "uploading", "transcribing", "analyzing", "extracting", "asr", "visual", "synthesizing", "saving"].includes(activeStage);
    const frames = Array.isArray(node.content.turbo?.frames) ? node.content.turbo.frames : [];
    const busyFrames = frames.some(frame => ["running", "archiving"].includes(String(frame.status).toLowerCase()));
    if (activeStatuses.has(status) || /(?:^|-)generating$/.test(status)
      || (status === "pending" && ["video_run", "audio_transcription_run"].includes(type)) || busyStage || busyFrames) {
      throw fail("任务处理中，暂不能删除记录", 409, "RECORD_BUSY");
    }
    return node;
  }

  function preview(type, id) {
    type = normalizeType(type);
    beforePreview?.(type, id);
    const graph = index();
    const node = requireNode(type, id, graph);
    const files = [...graph.reachable(node.key)].map(mediaId => publicFile(database.prepare("SELECT * FROM managed_media WHERE id=?").get(mediaId), graph, node.key));
    return { type, id, ownerUserId: node.row.owner_user_id || null, deleted: !node.live, files, deletableCount: files.filter(file => file.canDelete).length,
      retainedCount: files.filter(file => file.retainedBy.length).length,
      reclaimableBytes: files.reduce((total, file) => total + (file.canDelete ? file.byteSize : 0), 0),
      billingRetained: true, refunded: false };
  }

  function cleanup(mediaId) {
    // Rebuild immediately before each unlink; do not trust a stale UI preview.
    const graph = index();
    const row = database.prepare("SELECT * FROM managed_media WHERE id=?").get(mediaId);
    if (!row) throw fail("本地文件不存在", 404, "NOT_FOUND");
    const file = publicFile(row, graph);
    if (!file.canDelete) return { ...file, removed: false, reclaimedBytes: 0 };
    const absolute = managedPath(row.relative_path);
    const stat = absolute && fs.lstatSync(absolute);
    if (!stat?.isFile() || stat.isSymbolicLink()) throw fail("文件路径不允许清理", 409, "UNSAFE_MEDIA_PATH");
    fs.unlinkSync(absolute);
    database.prepare("UPDATE managed_media SET removed_at=? WHERE id=?").run(new Date().toISOString(), mediaId);
    return { ...file, available: false, canDelete: false, removed: true, reclaimedBytes: stat.size };
  }

  return {
    isDeleted: deleted,
    remember() { index(); },
    restoreMaterial(id) {
      // Explicit add-to-library only; never restore during refresh or sync.
      return database.prepare("DELETE FROM record_lifecycle WHERE record_type='material' AND record_id=?").run(id).changes > 0;
    },
    preview,
    remove(type, id, { deleteLocalFiles = false, actorUserId = null } = {}) {
      type = normalizeType(type);
      const before = preview(type, id);
      database.prepare("INSERT OR IGNORE INTO record_lifecycle (record_type, record_id, deleted_at, actor_user_id) VALUES (?, ?, ?, ?)")
        .run(type, id, new Date().toISOString(), actorUserId);
      const files = before.files.map(file => {
        if (!deleteLocalFiles) return { ...file, removed: false, reclaimedBytes: 0 };
        try { return cleanup(file.id); }
        catch (error) { return { ...file, removed: false, reclaimedBytes: 0, error: error.message }; }
      });
      return { deleted: true, type, id, ownerUserId: before.ownerUserId, deleteLocalFiles, files, removedCount: files.filter(file => file.removed).length,
        retainedCount: files.filter(file => !file.removed && file.available).length,
        reclaimedBytes: files.reduce((total, file) => total + file.reclaimedBytes, 0),
        localFileRemoved: files.some(file => file.removed), billingRetained: true, refunded: false };
    },
    list({ retainedOnly = false } = {}) {
      const graph = index();
      return database.prepare("SELECT * FROM managed_media WHERE removed_at IS NULL ORDER BY registered_at DESC, id").all()
        .map(row => publicFile(row, graph)).filter(file => file.available && (!retainedOnly || file.canDelete));
    },
    media(id) {
      const row = database.prepare("SELECT * FROM managed_media WHERE id=? AND removed_at IS NULL").get(id);
      const filePath = row && managedPath(row.relative_path);
      return filePath && fs.existsSync(filePath) ? { filePath, mimeType: row.mime_type || "application/octet-stream", name: path.basename(filePath) } : null;
    },
    cleanup,
  };
}
