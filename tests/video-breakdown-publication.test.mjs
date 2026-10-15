import test from "node:test";
import assert from "node:assert/strict";
import { restoreCanonicalBreakdownArchive, saveCanonicalBreakdownReport } from "../src/video-breakdown-publication.js";
import { normalizePartialBreakdownReport } from "../shared/video-breakdown-report.mjs";

function fixture() {
  const report = {
    schemaVersion: 2, reportStatus: "complete", analysisRunId: "run-1",
    overview: { coreKernel: "展示问题与具体演示之间的关系", contentMechanism: ["以演示解释实际问题"], hook: "开场提出明确问题形成观看目标", hookEvidence: [{ quote: "为什么出现这个问题？", sentenceIds: ["sentence-1"] }], emotionStages: [], emotionAbsenceReason: "没有明确情绪递进证据", conversionStages: [], conversionAbsenceReason: "没有观察到转化引导" },
    narrativeStages: [{ label: "问题到解释", description: "提出问题后展示对应解释", sectionIds: ["section-1"] }],
    replication: { mustKeep: ["保留问题和解释的对应关系"], replaceable: [], bonus: [], avoid: [] },
    sectionAnalyses: [{ sectionId: "section-1", summary: "画面提出问题并展开演示", purpose: "通过问题引出演示，回应观众的观看目标", evidence: { sentenceIds: ["sentence-1"], shotIds: ["shot-1"] }, transition: { fromPrevious: "视频开场，无前段。", whyNow: "先建立问题再展开解释。", pacing: "从提问转入具体演示。", toNext: "视频结尾，无后续板块。" } }],
    coverage: { duration: 5, sectionIds: ["section-1"], sentenceIds: ["sentence-1"], shotIds: ["shot-1"] },
  };
  return { id: "archive-1", analysisStatus: "ready", analysisStage: "ready", sourceUrl: "/api/archive/original-video", facts: { duration: 5, analysisRunId: "run-1", breakdownInsights: report },
    segments: [{ id: "section-1", start: 0, end: 5, title: "问题解释", summary: report.sectionAnalyses[0].summary, purpose: report.sectionAnalyses[0].purpose, sentenceIds: ["sentence-1"], shotIds: ["shot-1"] }],
    transcriptSegments: [{ id: "sentence-1", start: .1, end: 4.9, text: "为什么出现这个问题？" }],
    keyframes: [{ segmentId: "section-1", mediaUrl: "/api/archive/frame-1" }],
  };
}

test("completion returns exactly the canonical archive snapshot, without mixing local or default media", async () => {
  const record = fixture();
  record.sourceUrl = "blob:local-temporary-video";
  const archive = { ...fixture(), createdAt: "2026-10-09T18:00:00Z" };
  const calls = [];
  const result = await saveCanonicalBreakdownReport({ record, saveRecord: async value => { calls.push(["save", value]); return { record: { id: "archive-1" } }; }, readRecord: async id => { calls.push(["read", id]); return { record: archive }; } });
  assert.equal(result, archive);
  assert.deepEqual(calls.map(item => item[0]), ["save", "read"]);
  assert.equal(result.sourceUrl, "/api/archive/original-video");
  assert.deepEqual(result.facts.breakdownInsights, record.facts.breakdownInsights);
});

test("a validated partial report crosses the same save/read barrier without discarding valid fields", async () => {
  const record = fixture();
  delete record.facts.breakdownInsights.sectionAnalyses[0].purpose;
  record.facts.breakdownInsights = normalizePartialBreakdownReport(record.facts.breakdownInsights, record);
  assert.equal(record.facts.breakdownInsights.reportStatus, "partial");
  const canonical = structuredClone(record);
  const calls = [];
  const saved = await saveCanonicalBreakdownReport({ record,
    saveRecord: async value => { calls.push("save"); assert.equal(value.facts.breakdownInsights.reportStatus, "partial"); return { id: value.id }; },
    readRecord: async () => { calls.push("read"); return canonical; },
  });
  assert.equal(saved, canonical);
  assert.deepEqual(calls, ["save", "read"]);
  assert.equal(saved.facts.breakdownInsights.overview.hook, fixture().facts.breakdownInsights.overview.hook);
  assert.equal(saved.facts.breakdownInsights.sectionAnalyses[0].purpose, undefined);
});

test("an incomplete analysis cannot be saved or published", async () => {
  const record = fixture();
  delete record.facts.breakdownInsights.overview.coreKernel;
  let saved = false;
  await assert.rejects(saveCanonicalBreakdownReport({ record, saveRecord: async () => { saved = true; }, readRecord: async () => record }), error => error.code === "BREAKDOWN_REPORT_INVALID");
  assert.equal(saved, false);
});

test("missing section evidence or context blocks persistence and canonical publication", async () => {
  for (const mutate of [
    section => { delete section.evidence; },
    section => { delete section.evidence.sentenceIds; },
    section => { delete section.evidence.shotIds; },
    section => { delete section.transition; },
    ...["fromPrevious", "whyNow", "pacing", "toNext"].map(key => section => { delete section.transition[key]; }),
  ]) {
    const record = fixture();
    mutate(record.facts.breakdownInsights.sectionAnalyses[0]);
    let touched = false;
    await assert.rejects(saveCanonicalBreakdownReport({ record, saveRecord: async () => { touched = true; }, readRecord: async () => { touched = true; } }), error => error.code === "BREAKDOWN_REPORT_INVALID");
    assert.equal(touched, false);
  }
});

test("save failure keeps publication blocked and retry only performs save/read, never analysis", async () => {
  const record = fixture();
  let attempts = 0;
  let reads = 0;
  const saveRecord = async () => { attempts += 1; if (attempts === 1) throw new Error("disk unavailable"); return { id: record.id }; };
  const readRecord = async () => { reads += 1; return record; };
  await assert.rejects(saveCanonicalBreakdownReport({ record, saveRecord, readRecord }), error => error.publicationStage === "save" && /disk unavailable/.test(error.message));
  assert.equal(reads, 0);
  const saved = await saveCanonicalBreakdownReport({ record, saveRecord, readRecord });
  assert.equal(saved, record);
  assert.equal(attempts, 2);
  assert.equal(reads, 1);
});

test("read-back failure remains retryable with the saved ID and no temporary report publication", async () => {
  const record = fixture();
  let writes = 0;
  let reads = 0;
  const saveRecord = async () => { writes += 1; return { id: record.id }; };
  const readRecord = async () => { reads += 1; if (reads === 1) throw new Error("archive temporarily unavailable"); return record; };
  await assert.rejects(saveCanonicalBreakdownReport({ record, saveRecord, readRecord }), error => error.publicationStage === "read" && error.savedRecordId === record.id);
  assert.equal(await saveCanonicalBreakdownReport({ record, saveRecord, readRecord }), record);
  assert.equal(writes, 2);
  assert.equal(reads, 2);
});

test("a late source switch after save prevents reading or publishing that record", async () => {
  const record = fixture();
  let active = true;
  let reads = 0;
  await assert.rejects(saveCanonicalBreakdownReport({ record, isCurrent: () => active, saveRecord: async () => { active = false; return { id: record.id }; }, readRecord: async () => { reads += 1; return record; } }), error => error.code === "STALE_ANALYSIS");
  assert.equal(reads, 0);
});

test("deletion or source switch while reading discards the canonical response", async () => {
  const record = fixture();
  let active = true;
  await assert.rejects(saveCanonicalBreakdownReport({ record, isCurrent: () => active, saveRecord: async () => ({ id: record.id }), readRecord: async () => { active = false; return record; } }), error => error.code === "STALE_ANALYSIS");
});

test("a wrong-run or incomplete archive is never considered a completed report", async () => {
  for (const mutate of [value => { value.facts.analysisRunId = "other-run"; }, value => { value.analysisStatus = "draft"; }, value => { value.facts.breakdownInsights.overview.hook = ""; }, value => { value.id = "another-id"; }]) {
    const record = fixture();
    const archive = fixture();
    mutate(archive);
    await assert.rejects(saveCanonicalBreakdownReport({ record, saveRecord: async () => ({ id: record.id }), readRecord: async () => archive }), error => ["BREAKDOWN_ANALYSIS_STALE", "BREAKDOWN_ARCHIVE_INCOMPLETE", "BREAKDOWN_REPORT_INVALID"].includes(error.code));
  }
});

test("an already stale or deleted task performs no writes and no reads", async () => {
  let touched = false;
  await assert.rejects(saveCanonicalBreakdownReport({ record: fixture(), isCurrent: () => false, saveRecord: async () => { touched = true; }, readRecord: async () => { touched = true; } }), error => error.code === "STALE_ANALYSIS");
  assert.equal(touched, false);
});

test("interrupted archive restoration sends identities only and publishes the verified same-run read-back", async () => {
  const archive = fixture();
  const calls = [];
  const restored = await restoreCanonicalBreakdownArchive({ recordId: archive.id, analysisRunId: "run-1",
    restoreArchive: async value => { calls.push(["restore", value]); return { record: archive }; },
    readRecord: async id => { calls.push(["read", id]); return { record: archive }; },
  });
  assert.equal(restored, archive);
  assert.deepEqual(calls, [["restore", { recordId: archive.id, analysisRunId: "run-1" }], ["read", archive.id]]);
});

test("an unsuccessful restore preserves the real API error and never publishes or reads a proposal", async () => {
  let read = false;
  const cause = Object.assign(new Error("原始画面证据不完整，不能恢复归档"), { code: "BREAKDOWN_ARCHIVE_RESTORE_EVIDENCE_UNAVAILABLE" });
  await assert.rejects(restoreCanonicalBreakdownArchive({ recordId: "archive-1", analysisRunId: "run-1",
    restoreArchive: async () => { throw cause; }, readRecord: async () => { read = true; },
  }), error => error === cause && error.publicationStage === "restore");
  assert.equal(read, false);
});

test("wrong, incomplete and partial restored reports cannot be published", async () => {
  for (const mutate of [
    record => { record.id = "other-record"; },
    record => { record.facts.analysisRunId = "other-run"; },
    record => { record.analysisStatus = "failed"; },
    record => { record.facts.duration = 6; },
    record => { record.facts.breakdownInsights.overview.hook = ""; },
    record => {
      delete record.facts.breakdownInsights.sectionAnalyses[0].purpose;
      record.facts.breakdownInsights = normalizePartialBreakdownReport(record.facts.breakdownInsights, record);
    },
  ]) {
    const archive = fixture();
    mutate(archive);
    let read = false;
    await assert.rejects(restoreCanonicalBreakdownArchive({ recordId: "archive-1", analysisRunId: "run-1",
      restoreArchive: async () => ({ record: archive }), readRecord: async () => { read = true; },
    }), error => ["BREAKDOWN_ARCHIVE_INCOMPLETE", "BREAKDOWN_ANALYSIS_STALE", "BREAKDOWN_REPORT_INVALID"].includes(error.code));
    assert.equal(read, false);
  }
});

test("failed restore read-back can be retried without restarting analysis", async () => {
  const archive = fixture();
  let writes = 0, reads = 0;
  const options = { recordId: archive.id, analysisRunId: "run-1",
    restoreArchive: async () => { writes += 1; return { record: archive }; },
    readRecord: async () => { reads += 1; if (reads === 1) throw new Error("读取暂时失败"); return { record: archive }; },
  };
  await assert.rejects(restoreCanonicalBreakdownArchive(options), error => error.publicationStage === "read" && error.savedRecordId === archive.id);
  assert.equal(await restoreCanonicalBreakdownArchive(options), archive);
  assert.equal(writes, 2);
  assert.equal(reads, 2);
});

test("source switches before, during restore or during read-back never publish a stale restored report", async () => {
  for (const staleAt of ["before", "restore", "read"]) {
    const archive = fixture();
    let active = staleAt !== "before", writes = 0, reads = 0;
    await assert.rejects(restoreCanonicalBreakdownArchive({ recordId: archive.id, analysisRunId: "run-1", isCurrent: () => active,
      restoreArchive: async () => { writes += 1; if (staleAt === "restore") active = false; return { record: archive }; },
      readRecord: async () => { reads += 1; if (staleAt === "read") active = false; return { record: archive }; },
    }), error => error.code === "STALE_ANALYSIS");
    assert.equal(writes, staleAt === "before" ? 0 : 1);
    assert.equal(reads, staleAt === "read" ? 1 : 0);
  }
});
