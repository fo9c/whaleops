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

test("saved repair receives concrete detail and four advice quality rules while preserving all original valid content", async () => {
  const f = fixture();
  const originalAdvice = {
    mustKeep: ["保留原问题与解释的对应关系，因为它支持整片结论。"],
    replaceable: ["可以替换演示人物，但不能改变原问题与证据的对应关系。"],
    bonus: ["可在解释处增加原文字幕，作为帮助理解的改编建议。"],
    avoid: ["不能把本片的具体解释替换成无原片证据的结果保证。"],
  };
  f.record.facts.breakdownInsights.replication = structuredClone(originalAdvice);
  const originalReport = structuredClone(f.record.facts.breakdownInsights);
  const calls = [];
  const result = await repairSavedVideoBreakdown({ ...f, analysisRunId: "quality-repair-run", requestModel: async options => {
    calls.push(options);
    if (options.originalStage === "context") return JSON.stringify({ sectionAnalyses: [{ ...f.detail(f.sections[0]),
      summary: "新响应不能覆盖原有效摘要", purpose: "新响应不能覆盖原有效讲解目的" }] });
    return JSON.stringify({ overview: { ...f.overview, coreKernel: "新响应不能覆盖原内核", hook: "新响应不能覆盖原钩子",
      emotionStages: [{ label: "具体情绪", description: "根据第一段的真实内容判断情绪作用", sectionIds: ["section-1"] }],
      conversionStages: [{ label: "具体引导", description: "根据第二段的真实内容判断行动引导", sectionIds: ["section-2"] }],
    }, narrativeStages: originalReport.narrativeStages,
      replication: Object.fromEntries(Object.keys(originalAdvice).map(key => [key, [`新响应不能覆盖${key}原建议`]])) });
  } });
  assert.deepEqual(calls.map(item => [item.stage, item.originalStage, item.model]),
    [["repair", "context", "qwen3.8-flash"], ["repair", "synthesis", "qwen3.8-flash"]]);
  assert.ok(calls.every(item => item.attachments.length === 0 && item.maxTokens === 10000), "repair must not rerun visual analysis or increase the request budget");
  const detailPrompt = calls[0].prompt;
  assert.match(detailPrompt, /summary必须保留具体文案与产品信息/u);
  assert.match(detailPrompt, /关键原句或信息点/u);
  assert.match(detailPrompt, /产品、参数、数字、对比对象与适用条件/u);
  assert.match(detailPrompt, /purpose说明这段具体改变了观众的哪种认识、疑问或观看动机/u);
  assert.match(detailPrompt, /如何服务全片内核/u);
  assert.match(detailPrompt, /不重复summary/u);
  assert.ok(detailPrompt.includes(f.speech[0].text));
  const synthesisPrompt = calls[1].prompt;
  assert.match(synthesisPrompt, /四类建议必须各自成组/u);
  assert.match(synthesisPrompt, /mustKeep写.*为什么删掉会破坏内容成立/u);
  assert.match(synthesisPrompt, /replaceable写.*仍须保持的信息或证据关系/u);
  assert.match(synthesisPrompt, /bonus写.*明确这是改编建议，不冒充原片已有素材/u);
  assert.match(synthesisPrompt, /avoid写.*为什么会破坏内核或形成不受证据支持的承诺/u);
  assert.match(synthesisPrompt, /没有有依据的建议时保留空数组/u);
  assert.ok(synthesisPrompt.includes(f.speech[0].text));
  assert.equal(result.report.reportStatus, "complete", JSON.stringify(result.report.completeness?.issues));
  assert.equal(result.report.overview.coreKernel, originalReport.overview.coreKernel);
  assert.equal(result.report.overview.hook, originalReport.overview.hook);
  assert.deepEqual(result.report.replication, originalAdvice);
  for (const section of originalReport.sectionAnalyses) {
    const repaired = result.report.sectionAnalyses.find(item => item.sectionId === section.sectionId);
    assert.equal(repaired.summary, section.summary);
    assert.equal(repaired.purpose, section.purpose);
    assert.deepEqual(repaired.evidence, section.evidence);
  }
  assert.deepEqual(f.record.facts.breakdownInsights, originalReport, "repair must not mutate the saved original in place");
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
