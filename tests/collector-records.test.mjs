import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("collector records are owner-isolated, deduplicated, and ordered by the latest resolution", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-collector-records-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  context.after(() => {
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const store = await import(`../server/store.mjs?collector-records=${Date.now()}`);
  const firstOwner = store.createAppUser({ name: "Collector One" });
  const secondOwner = store.createAppUser({ name: "Collector Two" });
  const baseRecord = {
    platform: "douyin",
    sourceUrl: "https://www.douyin.com/jingxuan?modal_id=7679096768084069641",
    canonicalUrl: "https://www.douyin.com/video/7679096768084069641",
    result: {
      code: "VIDEO_ARCHIVED",
      metadata: { id: "7679096768084069641", title: "First title" },
    },
  };

  const first = store.saveCollectorRecord({
    ...baseRecord,
    ownerUserId: firstOwner.id,
    contentId: "7679096768084069641",
  });
  store.saveCollectorRecord({
    ...baseRecord,
    ownerUserId: firstOwner.id,
    contentId: "7674078805254158073",
    sourceUrl: "https://www.douyin.com/video/7674078805254158073",
    canonicalUrl: "https://www.douyin.com/video/7674078805254158073",
    result: { code: "VIDEO_ARCHIVED", metadata: { id: "7674078805254158073", title: "Second video" } },
  });
  await new Promise(resolve => setTimeout(resolve, 5));
  const updated = store.saveCollectorRecord({
    ...baseRecord,
    ownerUserId: firstOwner.id,
    contentId: "7679096768084069641",
    result: { code: "VIDEO_ARCHIVED", metadata: { id: "7679096768084069641", title: "Updated title" } },
  });
  store.saveCollectorRecord({
    ...baseRecord,
    ownerUserId: secondOwner.id,
    contentId: "7679096768084069641",
  });

  assert.equal(updated.id, first.id);
  assert.equal(updated.createdAt, first.createdAt);
  const firstOwnerRecords = store.listCollectorRecords(firstOwner.id);
  assert.equal(firstOwnerRecords.length, 2);
  assert.equal(firstOwnerRecords[0].id, first.id);
  assert.equal(firstOwnerRecords[0].result.metadata.title, "Updated title");
  assert.equal(store.listCollectorRecords(secondOwner.id).length, 1);
  assert.equal(store.getCollectorRecord(first.id, secondOwner.id), null);
  assert.equal(store.getDatabaseStats().collectorRecords, 3);

  assert.equal(store.deleteCollectorRecord(first.id, secondOwner.id).deleted, false);
  assert.equal(store.getCollectorRecord(first.id, firstOwner.id)?.id, first.id);
  assert.equal(store.deleteCollectorRecord(first.id, firstOwner.id).deleted, true);
  assert.equal(store.getCollectorRecord(first.id, firstOwner.id), null);
  assert.equal(store.listCollectorRecords(firstOwner.id).length, 1);
  assert.equal(store.listCollectorRecords(secondOwner.id).length, 1);
  assert.equal(store.getDatabaseStats().collectorRecords, 2);
});
