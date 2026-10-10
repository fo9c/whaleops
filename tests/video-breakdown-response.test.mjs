import assert from "node:assert/strict";
import test from "node:test";
import { fillBreakdownResponseGaps, normalizeBreakdownModelResponse } from "../shared/video-breakdown-response.mjs";

test("a missing absence reason permits verified mechanism repair but a valid absence stays unchanged", () => {
  for (const [key, reason] of [["hookEvidence", "hookEvidenceAbsenceReason"], ["emotionStages", "emotionAbsenceReason"], ["conversionStages", "conversionAbsenceReason"]]) {
    const original = { overview: { [key]: [] } };
    const repaired = { overview: { [key]: [{ label: "verified", sectionIds: ["real-section"] }] } };
    assert.deepEqual(fillBreakdownResponseGaps(original, repaired, { missingPaths: [`report.overview.${reason}`] }).overview[key], repaired.overview[key]);
    original.overview[reason] = "原片证据不足，已明确说明原因";
    assert.deepEqual(fillBreakdownResponseGaps(original, repaired, { missingPaths: ["report.overview.coreKernel"] }).overview[key], []);
    assert.equal(original.overview[key].length, 0);
  }
});

test("repairing another overview field cannot append new conclusions to an already valid nonempty mechanism", () => {
  const original = { overview: {
    emotionStages: [{ label: "原有完整情绪判断", description: "原已核验并归档的解释", sectionIds: ["real-section-1"] }],
    conversionStages: [],
  } };
  const repaired = { overview: {
    emotionStages: [{ label: "本次不同的情绪判断", description: "不得追加到有效原判断", sectionIds: ["real-section-2"] }],
    conversionStages: [{ label: "本次核验转化", description: "补齐实际缺失的转化链路", sectionIds: ["real-section-2"] }],
  } };
  const result = fillBreakdownResponseGaps(original, repaired, { missingPaths: ["report.overview.conversionAbsenceReason"] });
  assert.deepEqual(result.overview.emotionStages, original.overview.emotionStages);
  assert.deepEqual(result.overview.conversionStages, repaired.overview.conversionStages);
});

const frame = (id = "actual-shot-7") => ({ id, scene: "室内的桌面与人物", subjects: ["人物"], actions: [], visibleText: [], visualPurpose: "展示桌面", uncertainties: [] });

test("visual responses accept a top-level frame list without replacing genuine frame IDs", () => {
  const input = [frame(), frame("actual-shot-11")];
  const before = structuredClone(input);
  const normalized = normalizeBreakdownModelResponse(input, "visual");
  assert.deepEqual(normalized.frames, before);
  assert.deepEqual(input, before, "compatibility normalization does not mutate the input response");
});

test("visual responses unwrap frame envelopes without dropping later frames", () => {
  const input = [{ frames: [frame()] }, { frames: [frame("actual-shot-11")] }];
  const before = structuredClone(input);
  const normalized = normalizeBreakdownModelResponse(input, "visual");
  assert.deepEqual(normalized.frames.map(item => item.id), ["actual-shot-7", "actual-shot-11"]);
  assert.deepEqual(normalized.frames.map(item => item.scene), [before[0].frames[0].scene, before[1].frames[0].scene]);
  assert.deepEqual(input, before);
});

test("structured visual subjects use only the supplied description and do not infer facts from type or unknown objects", () => {
  const input = { frames: [{ ...frame(), subjects: [{ type: "人物", description: "穿灰色上衣的人物" }, "已有的文字主体", { type: "商品" }, { arbitrary: "没有可用描述" }] }] };
  const before = structuredClone(input);
  const normalized = normalizeBreakdownModelResponse(input, "visual");
  assert.ok(normalized.frames[0].subjects.includes("穿灰色上衣的人物"));
  assert.ok(normalized.frames[0].subjects.includes("已有的文字主体"));
  assert.equal(normalized.frames[0].subjects.includes("人物"), false, "type labels do not invent a second observed subject");
  assert.equal(normalized.frames[0].subjects.includes("商品"), false, "a type-only object is not a verified description");
  assert.equal(normalized.frames[0].subjects.some(item => typeof item === "string" && item.includes("没有可用描述")), false);
  assert.deepEqual(input, before);
});

test("context evidenceRefs becomes evidence without rewriting, guessing or accepting its IDs", () => {
  const input = { sectionAnalyses: [{ sectionId: "actual-section-7", summary: "完整真实摘要", purpose: "完整真实目的", evidenceRefs: { sentenceIds: ["actual-sentence-8"], shotIds: ["foreign-id-kept-for-validation"] } }] };
  const before = structuredClone(input);
  const normalized = normalizeBreakdownModelResponse(input, "context");
  assert.deepEqual(normalized.sectionAnalyses[0].evidence, before.sectionAnalyses[0].evidenceRefs);
  assert.equal(normalized.sectionAnalyses[0].sectionId, "actual-section-7");
  assert.equal(normalized.sectionAnalyses[0].summary, before.sectionAnalyses[0].summary);
  assert.equal(normalized.sectionAnalyses[0].purpose, before.sectionAnalyses[0].purpose);
  assert.deepEqual(input, before);
});

test("explicit canonical evidence is not overwritten by an alias with different references", () => {
  const evidence = { sentenceIds: ["canonical-sentence"], shotIds: ["canonical-shot"] };
  const input = { sectionAnalyses: [{ sectionId: "section-1", evidence, evidenceRefs: { sentenceIds: ["different-sentence"], shotIds: ["different-shot"] } }] };
  const normalized = normalizeBreakdownModelResponse(input, "context");
  assert.deepEqual(normalized.sectionAnalyses[0].evidence, evidence);
});

test("compatibility never generates a missing video, section, frame or evidence ID", () => {
  const visual = normalizeBreakdownModelResponse([{ scene: "只有场景，没有画面标识", subjects: [{ description: "可见桌面" }] }], "visual");
  assert.equal(visual.frames[0].id, undefined);
  const context = normalizeBreakdownModelResponse({ sectionAnalyses: [{ summary: "缺少关联标识的文字", evidenceRefs: {} }] }, "context");
  assert.equal(context.sectionAnalyses[0].sectionId, undefined);
  assert.equal(context.sectionAnalyses[0].evidence.sentenceIds, undefined);
  assert.equal(context.sectionAnalyses[0].evidence.shotIds, undefined);
});

test("planning and synthesis values keep their original structure and full text", () => {
  const planning = { sections: [{ id: "s7", startSentenceIndex: 4, endSentenceIndex: 8, title: "具体的实际语义板块" }] };
  const synthesis = { overview: { coreKernel: "完整内核".repeat(40), emotionStages: [], emotionAbsenceReason: "没有足够证据", conversionStages: [], conversionAbsenceReason: "没有转化引导" } };
  assert.deepEqual(normalizeBreakdownModelResponse(planning, "planning"), planning);
  assert.deepEqual(normalizeBreakdownModelResponse(synthesis, "synthesis"), synthesis);
});
