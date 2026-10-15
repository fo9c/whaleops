import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRecordVisibilityStore } from "../server/record-visibility-store.mjs";
import { recordSourceLabel, matchesSourceScope, modelRecordGroup } from "../shared/record-source.mjs";

test("model navigation merges workflow outcomes and intermediates without rewriting legacy origin", () => {
  const cases = [
    [{ originType: "direct" }, "user"],
    [{ originType: "unknown" }, "user"],
    [{}, "user"],
    [{ originType: "workflow", recordVisibility: "workspace" }, "generated_internal"],
    [{ originType: "unknown", workflowType: "digital-human" }, "generated_internal"],
    [{ originType: "direct", recordVisibility: "internal" }, "generated_internal"],
    [{ originType: "unknown", workflowType: " " }, "user"],
  ];
  for (const [record, group] of cases) {
    const before = { ...record };
    assert.equal(modelRecordGroup(record), group);
    assert.equal(matchesSourceScope(record, group), true);
    assert.equal(matchesSourceScope(record, group === "user" ? "generated_internal" : "user"), false);
    assert.equal(matchesSourceScope(record, "all"), true);
    assert.deepEqual(record, before);
  }
});

test("origin is independent of owner and internal stage; unlinked legacy origin stays unknown", context => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-source-unit-"));
  const visibility = createRecordVisibilityStore({ dataDirectory });
  context.after(() => { visibility.close(); fs.rmSync(dataDirectory, { recursive: true, force: true }); });
  visibility.set("video_run", "direct", {});
  visibility.set("video_run", "final", { workflowType: "digital-human", parentRecordId: "work", workflowStage: "口播成片" });
  visibility.set("video_run", "internal", { workflowType: "digital-human", parentRecordId: "work", recordVisibility: "internal" });
  const records = ["direct", "final", "internal", "legacy"].map(id => ({ id, ownerUserId: "admin" }));
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "direct" }).map(r => r.id), ["direct"]);
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "workflow", isAdmin: true }).map(r => r.id), ["final"]);
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "internal" }), []);
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "internal", isAdmin: true }).map(r => r.id), ["internal"]);
  assert.equal(visibility.get("video_run", "legacy").originType, "unknown");
  assert.match(recordSourceLabel(visibility.get("video_run", "final")), /数字人口播.*口播成片/);
  assert.equal(matchesSourceScope(visibility.get("video_run", "internal"), "workflow"), false);
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "user", includeInternal: true }).map(r => r.id), ["direct", "legacy"]);
  assert.deepEqual(visibility.list("video_run", records, { sourceScope: "generated_internal", includeInternal: true }).map(r => r.id), ["final", "internal"]);
  assert.equal(visibility.list("video_run", records, { sourceScope: "all", includeInternal: true }).length, 4);
});

test("source filters apply before limits and library provenance survives deletion of its model log", async context => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-source-store-"));
  const previous = process.env.YINGYAN_DATA_DIR;
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  const store = await import("../server/store.mjs");
  const visibility = createRecordVisibilityStore({ dataDirectory });
  const database = new DatabaseSync(path.join(dataDirectory, "whaleops.db"));
  context.after(() => {
    visibility.close(); database.close();
    if (previous === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previous;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  for (const [id, classification] of [
    ["workflow", { workflowType: "digital-human", parentRecordId: "work", workflowStage: "动作分镜", recordVisibility: "internal" }],
    ["direct", {}], ["final", { workflowType: "digital-human", parentRecordId: "work" }],
  ]) {
    visibility.set("image_run", id, classification);
    store.saveImageRun({ id, prompt: id, model: "test", mode: "text-to-image", protocol: "test", ownerUserId: "admin", resultImages: [`https://example.invalid/${id}.png`] });
  }
  const direct = store.listAssets("image", null, { limit: 1, sourceScope: "direct", includeInternal: false });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].sourceRunId, "direct");
  assert.equal(store.listAssets("image", null, { limit: 1, sourceScope: "workflow" })[0].sourceRunId, "final");
  assert.equal(store.listAssets("image", null, { sourceScope: "internal", includeInternal: false }).length, 0);
  const [asset] = store.listAssetsBySource("image", "workflow");
  const { material } = store.createMaterial({ id: "saved-frame", ownerUserId: "workspace-user", sourceAssetId: asset.id });
  visibility.syncLibraryOrigins();
  assert.equal(visibility.annotateLibrary("material", material).originType, "workflow");
  assert.equal(visibility.get("material", material.id).recordVisibility, "workspace");
  store.recordLifecycle.remove("image_run", "workflow");
  assert.ok(store.getImageRun("workflow"), "archive remains readable by linked ID");
  assert.equal(store.listImageRuns(null).some(r => r.id === "workflow"), false);
  assert.equal(visibility.annotateLibrary("material", material).workflowType, "digital-human");
  assert.equal(store.listMaterials({ sourceScope: "workflow", limit: 1 })[0].id, material.id);
  const { material: uploaded } = store.createMaterial({ id: "upload", ownerUserId: "admin", sourceType: "upload" });
  assert.equal(visibility.annotateLibrary("material", uploaded).originType, "upload");
  assert.equal(visibility.annotateLibrary("character", { id: "builtin", isSystem: true }).originType, "builtin");
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM record_lifecycle").get().n, 1);
});
