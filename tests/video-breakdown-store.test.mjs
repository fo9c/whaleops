import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("video breakdown history and knowledge entries are owner-isolated", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-breakdown-store-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  context.after(() => {
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const store = await import(`../server/store.mjs?breakdown-store=${Date.now()}`);
  const alice = store.createAppUser({ name: "Breakdown Alice" });
  const bob = store.createAppUser({ name: "Breakdown Bob" });
  const first = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "clip.mp4:123",
    sourceName: "clip.mp4",
    sourceByteSize: 123,
    facts: { duration: 12, width: 1920 },
    transcript: "开头钩子",
    segments: [{ id: "s1", start: 0, end: 4, title: "钩子", summary: "先抛出问题", thumbnail: "data:image/png;base64,not-stored" }],
  });
  assert.equal(first.segments[0].thumbnail, undefined);
  assert.equal(store.getVideoBreakdownRecord(first.id, bob.id), null);
  const duplicate = store.saveVideoBreakdownRecord({ ownerUserId: alice.id, stableKey: "clip.mp4:123", sourceName: "clip.mp4", transcript: "更新" });
  assert.equal(duplicate.id, first.id);
  assert.equal(duplicate.transcript, "更新");

  const entry = store.saveKnowledgeEntry({ ownerUserId: alice.id, sourceRecordId: first.id, title: "问题钩子", summary: "复用开场结构", tag: "钩子" });
  assert.equal(store.listKnowledgeEntries(alice.id).length, 1);
  assert.equal(store.listKnowledgeEntries(bob.id).length, 0);
  assert.equal(entry.status, "review");
  const approved = store.updateKnowledgeEntryStatus(entry.id, alice.id, "approved", alice.id);
  assert.equal(approved.status, "approved");
  assert.equal(approved.reviewedByUserId, alice.id);
  assert.equal(store.updateKnowledgeEntryStatus(entry.id, bob.id, "rejected"), null);

  // A client must not be able to reuse another owner's primary key to update
  // that owner's knowledge entry. The store allocates a fresh ID instead.
  const bobEntry = store.saveKnowledgeEntry({ ownerUserId: bob.id, id: entry.id, title: "Bob 的条目", summary: "隔离" });
  assert.notEqual(bobEntry.id, entry.id);
  assert.equal(store.getKnowledgeEntry(entry.id, alice.id).title, "问题钩子");
});
