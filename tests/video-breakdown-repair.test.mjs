import test from "node:test";
import assert from "node:assert/strict";
import { repairSavedVideoBreakdown } from "../src/video-breakdown-analysis.js";
import { normalizePartialBreakdownReport } from "../shared/video-breakdown-report.mjs";

function fixture(count = 2) {
  const sourceShots = Array.from({ length: count }, (_, index) => ({ id: `shot-${index + 1}`, start: index * 5, end: (index + 1) * 5, time: index * 5 + 2.5 }));
  const speech = sourceShots.map((shot, index) => ({ id: `transcript-${index + 1}`, start: shot.start, end: shot.end, text: `真实口播第${index + 1}段。` }));
  const sections = sourceShots.map((shot, index) => ({ id: `section-${index + 1}`, title: `真实内容${index + 1}`, tag: "内容", start: shot.start, end: shot.end, sentenceIds: [speech[index].id], shotIds: [shot.id], boundarySource: "asr+semantic-model" }));
  const detail = section => ({ sectionId: section.id, summary: `${section.id}原有效摘要`, purpose: `${section.id}原有效作用`, evidence: { sentenceIds: section.sentenceIds, shotIds: section.shotIds }, transition: { fromPrevious: "承接前文", whyNow: "解释当前问题", pacing: "静态帧不能确定节奏", toNext: "铺垫后续" } });
  const overview = { coreKernel: "已有有效内核", hook: "已有有效钩子", contentMechanism: ["真实的内容对应关系"], hookEvidence: [{ quote: speech[0].text, sentenceIds: [speech[0].id] }], hookEvidenceAbsenceReason: "", emotionStages: [], emotionAbsenceReason: "", conversionStages: [], conversionAbsenceReason: "" };
  const report = { schemaVersion: 2, reportStatus: "complete", analysisRunId: "original-run", coverage: { duration: count * 5, sectionIds: sections.map(s => s.id), sentenceIds: speech.map(s => s.id), shotIds: sourceShots.map(s => s.id) }, overview,
    narrativeStages: [{ label: "真实展开", description: "依次解释问题", sectionIds: sections.map(s => s.id) }], replication: { mustKeep: ["原来有效的完整建议"], replaceable: [], bonus: [], avoid: [] }, sectionAnalyses: sections.map(detail), visualEvidence: [] };
  report.sectionAnalyses[0].transition = {};
  const record = { id: "record", facts: { duration: count * 5, breakdownInsights: normalizePartialBreakdownReport(report, { segments: sections, transcriptSegments: speech }) }, transcriptSegments: speech, segments: sections };
  return { record, sourceShots, sections, speech, detail, overview };
}

test("saved-report repair reuses archived evidence, preserves valid text and fills references without any ASR or visual request", async () => {
  const f = fixture();
  const calls = [];
  const result = await repairSavedVideoBreakdown({ ...f, analysisRunId: "repair-run", requestModel: async options => {
    calls.push(options);
    if (options.originalStage === "context") return JSON.stringify({ sectionAnalyses: [{ ...f.detail(f.sections[0]), summary: "不应覆盖已有摘要" }] });
    return JSON.stringify({ overview: { ...f.overview,
      emotionStages: [{ label: "具体情绪", description: "根据第一段实际文案说明情绪作用", sectionIds: ["section-1"] }],
      conversionStages: [{ label: "具体引导", description: "根据第二段实际文案核对转化机制", sectionIds: ["section-2"] }],
    }, narrativeStages: f.record.facts.breakdownInsights.narrativeStages, replication: f.record.facts.breakdownInsights.replication });
  } });
  assert.deepEqual(calls.map(c => c.originalStage), ["context", "synthesis"]);
  assert.ok(calls.every(c => c.model === "qwen3.8-flash" && c.attachments.length === 0));
  assert.equal(result.report.reportStatus, "complete", JSON.stringify(result.report.completeness?.issues));
  assert.equal(result.report.analysisRunId, "repair-run");
  assert.equal(result.segments[0].summary, "section-1原有效摘要");
  assert.equal(result.report.overview.coreKernel, "已有有效内核");
  assert.equal(result.report.overview.emotionStages.length, 1);
  assert.equal(result.report.overview.conversionStages.length, 1);
  assert.equal(f.record.facts.breakdownInsights.analysisRunId, "original-run");
});

test("saved-report repair rejects missing or foreign measured evidence before a paid request", async () => {
  const f = fixture();
  let calls = 0;
  for (const sourceShots of [[], [{ ...f.sourceShots[0], id: "invented" }, f.sourceShots[1]]]) {
    await assert.rejects(repairSavedVideoBreakdown({ ...f, sourceShots, analysisRunId: "new-run", requestModel: async () => { calls++; } }), e => e.code === "BREAKDOWN_RECOVERY_EVIDENCE_UNAVAILABLE");
  }
  assert.equal(calls, 0);
});

test("saved-report repair transport failures finish as partial and keep the original valid conclusions", async () => {
  const f = fixture();
  let calls = 0;
  const result = await repairSavedVideoBreakdown({ ...f, analysisRunId: "new-run", requestModel: async () => {
    calls++;
    throw Object.assign(new Error("private provider detail"), { status: 429, code: "RATE_LIMITED" });
  } });
  assert.equal(calls, 2);
  assert.equal(result.report.reportStatus, "partial");
  assert.equal(result.report.overview.coreKernel, "已有有效内核");
  assert.equal(result.segments[0].summary, "section-1原有效摘要");
  assert.ok(result.report.completeness.issues.some(i => i.httpStatus === 429 && i.errorCode === "RATE_LIMITED"));
  assert.ok(!JSON.stringify(result.report).includes("private provider detail"));
});

test("stale saved-report responses cannot apply or start the next paid call", async () => {
  const f = fixture();
  let current = true, calls = 0;
  await assert.rejects(repairSavedVideoBreakdown({ ...f, analysisRunId: "new-run", isCurrent: () => current, requestModel: async () => {
    calls++; current = false; return "{}";
  } }), e => e.code === "STALE_ANALYSIS");
  assert.equal(calls, 1);
});
