import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

test("视频成果兼容旧删除标记，未知任务不误判为删除", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "video-output-deleted-"));
  process.env.YINGYAN_DATA_DIR = directory;
  const { isVideoOutputDeleted } = await import("../server/store.mjs");
  const db = new DatabaseSync(path.join(directory, "whaleops.db"));
  db.prepare("INSERT INTO deleted_assets (kind, source_run_id, source_index, deleted_at) VALUES (?, ?, ?, ?)").run("video", "old-deleted", 0, new Date().toISOString());
  assert.equal(isVideoOutputDeleted("old-deleted"), true);
  assert.equal(isVideoOutputDeleted("not-deleted"), false);
  db.close();
});
