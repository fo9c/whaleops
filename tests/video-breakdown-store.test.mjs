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
    sourceMimeType: "video/mp4",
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
  assert.equal(duplicate.sourceName, "clip.mp4");
  assert.equal(duplicate.sourceMimeType, "video/mp4");
  assert.equal(duplicate.sourceByteSize, 123);

  // An id-only partial update must address the existing row rather than
  // creating a synthetic `:0` stable key.
  const idOnly = store.saveVideoBreakdownRecord({ ownerUserId: alice.id, id: first.id, analysisStatus: "draft" });
  assert.equal(idOnly.id, first.id);
  assert.equal(idOnly.sourceName, "clip.mp4");
  assert.equal(store.listVideoBreakdownRecords(alice.id).length, 1);

  // Explicit nulls are lifecycle clears, while omitted fields remain a
  // partial-update no-op.  This is what lets a completed ASR run remove its
  // stale error/run id without erasing transcript timing on older clients.
  const pending = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "clip.mp4:123",
    analysisStatus: "draft",
    analysisStage: "transcribing",
    analysisErrorCode: "TEMP_FAILURE",
    analysisErrorMessage: "暂时失败",
    asrRunId: "asr-123",
    transcriptSegments: [{ id: "t1", start: 0, end: 1, text: "一句话" }],
  });
  assert.equal(pending.analysisStage, "transcribing");

  // A metadata-only write must keep an unfinished ASR run alive.  Older
  // renderer updates omit lifecycle fields while saving a thumbnail or an
  // edited segment; treating omission as null would make a refresh unable to
  // resume the task.
  const pendingPreserved = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "clip.mp4:123",
    facts: { duration: 12, width: 1920 },
    segments: [{ id: "s1", start: 0, end: 4, title: "更新后的钩子" }],
  });
  assert.equal(pendingPreserved.analysisStage, "transcribing");
  assert.equal(pendingPreserved.analysisErrorCode, "TEMP_FAILURE");
  assert.equal(pendingPreserved.asrRunId, "asr-123");
  const cleared = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "clip.mp4:123",
    analysisStatus: "ready",
    analysisStage: "ready",
    analysisErrorCode: null,
    analysisErrorMessage: null,
    asrRunId: null,
  });
  assert.equal(cleared.analysisErrorCode, null);
  assert.equal(cleared.analysisErrorMessage, null);
  assert.equal(cleared.asrRunId, null);
  assert.equal(cleared.transcriptSegments.length, 1);

  // Raw Filetrans payloads can reach the store through an import or an older
  // client.  Persist their millisecond timestamps as bounded seconds so a
  // 1000ms sentence does not become a 1000-second timeline row.
  const normalizedMilliseconds = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "clip-ms.mp4:456",
    sourceName: "clip-ms.mp4",
    facts: { duration: 3 },
    transcriptSegments: [
      { id: "ms-1", begin_time: 0, end_time: 1000, text: "第一句" },
      { id: "ms-2", start: 1500, end: 3500, timeUnit: "ms", text: "第二句" },
      { id: "ms-3", start: 2.5, end: 9, timeUnit: "s", text: "越界但应截断" },
    ],
  });
  assert.deepEqual(normalizedMilliseconds.transcriptSegments.map(({ id, start, end, timeUnit }) => ({ id, start, end, timeUnit })), [
    { id: "ms-1", start: 0, end: 1, timeUnit: "s" },
    { id: "ms-2", start: 1.5, end: 3, timeUnit: "s" },
    { id: "ms-3", start: 2.5, end: 3, timeUnit: "s" },
  ]);

  // Legacy records may have kept the transcript timeline inside facts_json
  // before the dedicated column existed. A later partial save must migrate it
  // instead of dropping the timing data.
  const legacyFacts = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "legacy.mp4:789",
    sourceName: "legacy.mp4",
    facts: { duration: 4, transcriptSegments: [{ id: "legacy-1", begin_time: 0, end_time: 1200, text: "旧记录" }] },
  });
  const legacyUpdated = store.saveVideoBreakdownRecord({
    ownerUserId: alice.id,
    stableKey: "legacy.mp4:789",
    sourceName: "legacy.mp4",
    facts: { duration: 4 },
  });
  assert.equal(legacyFacts.transcriptSegments.length, 1);
  assert.equal(legacyUpdated.transcriptSegments[0].end, 1.2);

  const clampedKnowledge = store.saveKnowledgeEntry({
    ownerUserId: alice.id,
    sourceRecordId: first.id,
    title: "越界来源",
    summary: "应裁切到实际视频时长",
    metadata: {
      sourceStart: 18,
      sourceEnd: 40,
      sourceDuration: 99,
    },
  });
  assert.deepEqual(
    {
      sourceStart: clampedKnowledge.metadata.sourceStart,
      sourceEnd: clampedKnowledge.metadata.sourceEnd,
      sourceDuration: clampedKnowledge.metadata.sourceDuration,
    },
    {
      sourceStart: 12,
      sourceEnd: 12,
      sourceDuration: 12,
    },
  );

  const entry = store.saveKnowledgeEntry({ ownerUserId: alice.id, sourceRecordId: first.id, title: "问题钩子", summary: "复用开场结构", tag: "钩子" });
  assert.equal(store.listKnowledgeEntries(alice.id).length, 2);
  assert.equal(store.listKnowledgeEntries(bob.id).length, 0);
  assert.equal(entry.status, "review");
  const approved = store.updateKnowledgeEntryStatus(entry.id, alice.id, "approved", alice.id);
  assert.equal(approved.status, "approved");
  assert.equal(approved.reviewedByUserId, alice.id);
  assert.equal(store.updateKnowledgeEntryStatus(entry.id, bob.id, "rejected"), null);

  assert.equal(store.deleteVideoBreakdownRecord(first.id, bob.id), null);
  const deletedBreakdown = store.deleteVideoBreakdownRecord(first.id, alice.id);
  assert.equal(deletedBreakdown.deleted, true);
  assert.equal(deletedBreakdown.record.id, first.id);
  assert.equal(store.getVideoBreakdownRecord(first.id, alice.id), null);
  assert.equal(store.getKnowledgeEntry(entry.id, alice.id).sourceRecordId, null);

  // Offline status edits are synced through the same idempotent save path.
  const syncedEntry = store.saveKnowledgeEntry({
    ownerUserId: alice.id,
    id: entry.id,
    sourceRecordId: first.id,
    title: "问题钩子（修订）",
    summary: "复用开场结构（已复核）",
    status: "reconsider",
    reviewedByUserId: alice.id,
    reviewedAt: new Date().toISOString(),
  });
  assert.equal(syncedEntry.status, "reconsider");
  assert.equal(syncedEntry.title, "问题钩子（修订）");

  // A client must not be able to reuse another owner's primary key to update
  // that owner's knowledge entry. The store allocates a fresh ID instead.
  const bobEntry = store.saveKnowledgeEntry({ ownerUserId: bob.id, id: entry.id, title: "Bob 的条目", summary: "隔离" });
  assert.notEqual(bobEntry.id, entry.id);
  assert.equal(store.getKnowledgeEntry(entry.id, alice.id).title, "问题钩子（修订）");

  const privateMetadata = store.saveKnowledgeEntry({
    ownerUserId: alice.id,
    title: "隐私边界",
    summary: "不应持久化平台凭据或内联媒体",
    metadata: {
      sourceUrl: "https://cdn.example.test/video.mp4?token=secret",
      loginToken: "do-not-store",
      authorization: "Bearer do-not-store",
      frame: "data:image/png;base64,AAAA",
      note: "可保留的审核说明",
    },
  });
  assert.equal(privateMetadata.metadata.loginToken, undefined);
  assert.equal(privateMetadata.metadata.authorization, undefined);
  assert.equal(privateMetadata.metadata.sourceUrl, "<url omitted>");
  assert.equal(privateMetadata.metadata.frame, "<inline media omitted>");
  assert.equal(privateMetadata.metadata.note, "可保留的审核说明");
});
