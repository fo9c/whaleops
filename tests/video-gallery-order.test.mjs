import assert from "node:assert/strict";
import test from "node:test";

import { newestFirst, visibleVideoTasks } from "../src/video-gallery-order.js";

test("未完成视频任务始终置于已完成资产之前，并按创建时间倒序", () => {
  const assets = newestFirst([
    { id: "asset-old", sourceRunId: "done-old", createdAt: "2026-09-01T01:00:00.000Z" },
    { id: "asset-new", sourceRunId: "done-new", createdAt: "2026-09-01T03:00:00.000Z" },
  ]);
  const tasks = visibleVideoTasks({
    pendingSubmission: null,
    lastRun: null,
    assetRunIds: new Set(assets.map((asset) => asset.sourceRunId)),
    runs: [
      { id: "running-old", taskStatus: "RUNNING", createdAt: "2026-09-01T00:00:00.000Z" },
      { id: "failed-new", taskStatus: "FAILED", createdAt: "2026-09-01T04:00:00.000Z" },
      { id: "done-new", taskStatus: "SUCCEEDED", createdAt: "2026-09-01T03:00:00.000Z" },
    ],
  });

  assert.deepEqual(tasks.map((item) => item.id), ["failed-new", "running-old"]);
  assert.deepEqual(assets.map((item) => item.id), ["asset-new", "asset-old"]);
  assert.deepEqual([...tasks, ...assets].map((item) => item.id), ["failed-new", "running-old", "asset-new", "asset-old"]);
});

test("页面重新进入后会去重同一任务并保留更新时间较新的状态", () => {
  const tasks = visibleVideoTasks({
    pendingSubmission: { id: "local-1", local: true, taskStatus: "SUBMITTING", createdAt: "2026-09-01T05:00:00.000Z" },
    lastRun: { id: "run-1", taskStatus: "RUNNING", createdAt: "2026-09-01T04:00:00.000Z", updatedAt: "2026-09-01T04:02:00.000Z" },
    runs: [
      { id: "run-1", taskStatus: "PENDING", createdAt: "2026-09-01T04:00:00.000Z", updatedAt: "2026-09-01T04:01:00.000Z" },
      { id: "run-2", taskStatus: "FAILED", createdAt: "2026-09-01T03:00:00.000Z" },
    ],
    assetRunIds: new Set(),
  });

  assert.deepEqual(tasks.map((item) => item.id), ["local-1", "run-1", "run-2"]);
  assert.equal(tasks.find((item) => item.id === "run-1")?.taskStatus, "RUNNING");
});

test("已删除成果不会恢复为成功占位卡，仍在运行的任务保留", () => {
  const tasks = visibleVideoTasks({
    lastRun: { id: "deleted", taskStatus: "SUCCEEDED", updatedAt: "2026-09-01T04:02:00.000Z" },
    runs: [
      { id: "deleted", taskStatus: "SUCCEEDED", outputDeleted: true, updatedAt: "2026-09-01T04:01:00.000Z" },
      { id: "running", taskStatus: "RUNNING", outputDeleted: true, createdAt: "2026-09-01T03:00:00.000Z" },
      { id: "archiving", taskStatus: "SUCCEEDED", outputDeleted: false, createdAt: "2026-09-01T02:00:00.000Z" },
    ],
    assetRunIds: new Set(),
  });
  assert.deepEqual(tasks.map((item) => item.id), ["running", "archiving"]);
});
