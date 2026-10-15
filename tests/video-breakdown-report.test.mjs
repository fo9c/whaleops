import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  BREAKDOWN_REPORT_LIMITS,
  assertBreakdownPayloadCapacity,
  normalizePartialBreakdownReport,
  validateBreakdownPlan,
  validateBreakdownReport,
} from "../shared/video-breakdown-report.mjs";
import { buildTranscriptSections, normalizeTranscriptSegments } from "../src/video-breakdown-asr.js";

const isInvalid = (error) => error.code === "BREAKDOWN_REPORT_INVALID" && error.statusCode === 422;

function fixture() {
  const transcriptSegments = [
    { id: "t1", start: 0.2, end: 2, text: "为什么这个问题一直出现？", timeUnit: "s" },
    { id: "t2", start: 6, end: 8, text: "接下来展示完整方法。", timeUnit: "s" },
  ];
  const segments = [
    { id: "s1", start: 0, end: 5, title: "问题铺垫", tag: "钩子", sentenceIds: ["t1"], shotIds: ["f1"], boundarySource: "asr+semantic-model", startSentenceIndex: 1, endSentenceIndex: 1 },
    { id: "s2", start: 5, end: 10, title: "无声演示及方法", tag: "演示", sentenceIds: ["t2"], shotIds: ["f2"], boundarySource: "local-visual+semantic-model", startBoundaryId: "f2:start", endBoundaryId: "video:end" },
  ];
  const report = {
    schemaVersion: 2,
    reportStatus: "complete",
    analysisRunId: "analysis-1",
    overview: {
      coreKernel: "以观众熟悉的重复问题引入，再用演示解答。",
      contentMechanism: ["先提出明确问题，再展开解决路径。"],
      hook: "疑问句直击困惑，促使观众等待后续解释。",
      hookEvidence: [{ quote: "为什么这个问题一直出现？", sentenceIds: ["t1"] }],
      emotionStages: [{ label: "困惑", description: "重复问题引发共鸣。", sectionIds: ["s1"] }, { label: "理解", description: "演示将疑问转向解决。", sectionIds: ["s2"] }],
      conversionStages: [],
      conversionAbsenceReason: "没有观察到购买或其他明确转化引导。",
    },
    narrativeStages: [{ label: "问题", description: "提出观众困惑。", sectionIds: ["s1"] }, { label: "解答", description: "以演示承接问题。", sectionIds: ["s2"] }],
    replication: { mustKeep: ["问题与后续演示的对应关系。"], replaceable: ["具体场景可替换。"], bonus: [], avoid: ["不要补造没有出现的销售数据。"] },
    sectionAnalyses: [
      { sectionId: "s1", summary: "开头提出问题。", purpose: "以观众困惑建立期待，为后续解答创造明确目标。", evidence: { sentenceIds: ["t1"], shotIds: ["f1"] }, transition: { fromPrevious: "视频开场，无前段。", whyNow: "先建立观看目标。", pacing: "开场快速提出疑问。", toNext: "为方法演示留下解释空间。" } },
      { sectionId: "s2", summary: "接着展开方法演示。", purpose: "将前段建立的困惑转化为理解，镜头证据与口播互相补充。", evidence: { sentenceIds: ["t2"], shotIds: ["f2"] }, transition: { fromPrevious: "承接开头提出的困惑。", whyNow: "在观众已理解问题后提供解答。", pacing: "由提问转为具体演示。", toNext: "视频结尾，无后续板块。" } },
    ],
    coverage: { duration: 10, sectionIds: ["s1", "s2"], sentenceIds: ["t1", "t2"], shotIds: ["f1", "f2"] },
  };
  return { report, segments, transcriptSegments };
}

test("v2 报告逐段上下文与长建议完整保留，不套用默认文案", () => {
  const data = fixture();
  const longText = "这是完整的上下文和节奏分析，不能缩短。".repeat(240);
  data.report.sectionAnalyses[1].purpose = longText;
  data.report.replication.mustKeep[0] = longText;
  const result = validateBreakdownReport(data.report, data);
  assert.deepEqual(result, data.report);
  assert.notEqual(result, data.report);
  assert.equal(result.sectionAnalyses[1].purpose.length, longText.length);
  assert.equal(result.replication.mustKeep[0], longText);
});

test("新报告缺省废弃contentMechanism不产生缺项，也不改变其他归档字段", () => {
  const data = fixture();
  delete data.report.overview.contentMechanism;
  const before = structuredClone(data.report);
  const validated = validateBreakdownReport(data.report, data);
  const normalized = normalizePartialBreakdownReport(data.report, data);
  assert.deepEqual(validated, before);
  assert.deepEqual(normalized, before);
  assert.equal(normalized.schemaVersion, 2);
  assert.equal(normalized.reportStatus, "complete");
  assert.equal(Object.hasOwn(normalized.overview, "contentMechanism"), false, "retired field is not replaced with a placeholder list");
  assert.equal(normalized.completeness, undefined, "no missing-field diagnostic can request a repair");
  assert.deepEqual(normalizePartialBreakdownReport(normalized, data), normalized);
  assert.deepEqual(validateBreakdownReport(normalized, data), normalized);
  assert.deepEqual(data.report, before, "validation does not modify the incoming report");
});

test("旧报告合法contentMechanism长文与空数组保持原值，不再要求至少一条", () => {
  for (const original of [[], ["  已归档成立逻辑应完整保留。".repeat(500), "旧版第二条成立原因。"]]) {
    const data = fixture();
    data.report.overview.contentMechanism = original;
    const before = structuredClone(data.report);
    const validated = validateBreakdownReport(data.report, data);
    const normalized = normalizePartialBreakdownReport(data.report, data);
    assert.deepEqual(validated, before);
    assert.deepEqual(normalized, before);
    assert.deepEqual(normalized.overview.contentMechanism, original);
    assert.equal(normalized.reportStatus, "complete");
    assert.deepEqual(data.report, before);
  }
});

test("只退休废弃字段的旧必填诊断，不移除其他真实缺项或批次错误", () => {
  for (const emptyLegacyValue of [undefined, []]) {
    const data = fixture();
    if (emptyLegacyValue === undefined) delete data.report.overview.contentMechanism;
    else data.report.overview.contentMechanism = emptyLegacyValue;
    data.report.reportStatus = "partial";
    data.report.completeness = { status: "partial", issues: [{ path: "report.overview.contentMechanism", code: "MISSING_FIELD", message: "旧版要求至少一条成立逻辑。" }] };
    const normalized = normalizePartialBreakdownReport(data.report, data);
    assert.equal(normalized.reportStatus, "complete");
    assert.deepEqual(normalized.completeness, { status: "complete", issues: [] });
    assert.deepEqual(validateBreakdownReport(normalized, data), normalized);
    assert.deepEqual(normalizePartialBreakdownReport(normalized, data), normalized);
    delete data.report.sectionAnalyses[1].purpose;
    data.report.completeness.issues.push({ path: "context.batch-1", code: "batch_unavailable", message: "真实请求失败，需保留。", httpStatus: 429 });
    const partial = normalizePartialBreakdownReport(data.report, data);
    assert.equal(partial.reportStatus, "partial");
    assert.ok(partial.completeness.issues.some(issue => issue.path === "report.sectionAnalyses[1].purpose"));
    assert.ok(partial.completeness.issues.some(issue => issue.path === "context.batch-1" && issue.httpStatus === 429));
    assert.equal(partial.completeness.issues.some(issue => issue.path === "report.overview.contentMechanism"), false);
  }
});

test("废弃字段可缺省但不能放宽全文阶段的完整关联与旧字段非法值校验", () => {
  for (const change of [
    report => { delete report.narrativeStages; },
    report => { report.narrativeStages = []; },
    report => { report.narrativeStages[1].sectionIds = ["unknown"]; },
    report => { report.narrativeStages[1].sectionIds = ["s1"]; },
    report => { delete report.narrativeStages[0].description; },
  ]) {
    const data = fixture();
    delete data.report.overview.contentMechanism;
    change(data.report);
    assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
    const partial = normalizePartialBreakdownReport(data.report, data);
    assert.equal(partial.reportStatus, "partial");
    assert.ok(partial.completeness.issues.some(issue => issue.path.startsWith("report.narrativeStages")));
    assert.equal(partial.completeness.issues.some(issue => issue.path.includes("contentMechanism")), false);
    assert.deepEqual(validateBreakdownReport(partial, data), partial);
  }
  for (const invalidLegacyValue of [null, "旧字段不能伪装为字符串", [""]]) {
    const data = fixture();
    data.report.overview.contentMechanism = invalidLegacyValue;
    assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
    const partial = normalizePartialBreakdownReport(data.report, data);
    assert.equal(partial.reportStatus, "partial");
    assert.ok(partial.completeness.issues.some(issue => issue.path.startsWith("report.overview.contentMechanism")));
    assert.deepEqual(normalizePartialBreakdownReport(partial, data), partial, "invalid legacy data must not become complete on a second pass");
    assert.deepEqual(validateBreakdownReport(partial, data), partial);
    if (!Array.isArray(invalidLegacyValue)) {
      data.report.reportStatus = "partial";
      data.report.completeness = { status: "partial", issues: [{ path: "report.overview.contentMechanism", code: "MISSING_FIELD", message: "旧字段未返回有效列表。" }] };
      const historicalPartial = normalizePartialBreakdownReport(data.report, data);
      assert.equal(historicalPartial.reportStatus, "partial");
      assert.ok(historicalPartial.completeness.issues.some(issue => issue.code === "INVALID_LEGACY_FIELD"));
      assert.deepEqual(normalizePartialBreakdownReport(historicalPartial, data), historicalPartial);
      assert.deepEqual(validateBreakdownReport(historicalPartial, data), historicalPartial);
    }
  }
});

test("部分分析缺项不再丢弃真实总览、其余板块或长文本", () => {
  const data = fixture();
  const purpose = "完整上下文不因其他字段缺失被删除。".repeat(200);
  data.report.sectionAnalyses[0].purpose = purpose;
  delete data.report.overview.hook;
  delete data.report.sectionAnalyses[1].purpose;
  delete data.report.sectionAnalyses[1].transition.pacing;
  delete data.report.replication.replaceable;
  assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.equal(result.reportStatus, "partial");
  assert.equal(result.completeness.status, "partial");
  assert.equal(result.overview.coreKernel, data.report.overview.coreKernel);
  assert.equal(Object.hasOwn(result.overview, "hook"), false);
  assert.equal(result.sectionAnalyses[0].purpose, purpose);
  assert.equal(Object.hasOwn(result.sectionAnalyses[1], "purpose"), false);
  assert.equal(Object.hasOwn(result.sectionAnalyses[1].transition, "pacing"), false);
  assert.deepEqual(result.replication.replaceable, []);
  assert.ok(result.completeness.issues.some(item => item.path === "report.overview.hook"));
  assert.ok(result.completeness.issues.some(item => item.path === "report.sectionAnalyses[1].purpose"));
  assert.ok(result.completeness.issues.some(item => item.path === "report.replication.replaceable"));
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
  assert.notEqual(result, data.report);
});

test("只隔离错误证据引用，不移除有效原文、其余证据和板块分析", () => {
  const data = fixture();
  data.report.overview.hookEvidence.push({ quote: "这是没有出现的口播", sentenceIds: ["t2"] });
  data.report.overview.hookEvidence.push({ quote: "未知证据", sentenceIds: ["unknown"] });
  data.report.sectionAnalyses[0].evidence.shotIds.push("unknown-frame");
  data.report.sectionAnalyses.push({ ...data.report.sectionAnalyses[0], sectionId: "unknown-section" });
  data.report.visualEvidence = [
    { id: "f1", time: 1, scene: "人物讲解", visualPurpose: "提出问题", actions: [], visibleText: [], uncertainties: [] },
    { id: "unknown-frame", scene: "不能关联的画面" },
  ];
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.equal(result.reportStatus, "partial");
  assert.deepEqual(result.overview.hookEvidence, [data.report.overview.hookEvidence[0]]);
  assert.deepEqual(result.sectionAnalyses[0].evidence.shotIds, ["f1"]);
  assert.equal(result.sectionAnalyses.length, 2);
  assert.equal(result.sectionAnalyses[1].purpose, data.report.sectionAnalyses[1].purpose);
  assert.equal(result.visualEvidence.length, 1);
  assert.equal(result.visualEvidence[0].scene, "人物讲解");
  assert.deepEqual(result.visualEvidence[0].subjects, []);
  assert.ok(result.completeness.issues.some(item => item.path === "report.visualEvidence.f1.subjects"));
  assert.ok(result.completeness.issues.some(item => item.code === "INVALID_REFERENCE"));
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
});

test("本段证据全部失效时隔离未支持的结论，不牵连其他板块", () => {
  const data = fixture();
  data.report.sectionAnalyses[0].evidence = { sentenceIds: ["unknown-sentence"], shotIds: ["unknown-frame"] };
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.equal(result.reportStatus, "partial");
  assert.equal(Object.hasOwn(result.sectionAnalyses[0], "summary"), false);
  assert.equal(Object.hasOwn(result.sectionAnalyses[0], "purpose"), false);
  assert.deepEqual(result.sectionAnalyses[0].transition, {});
  assert.deepEqual(result.sectionAnalyses[0].evidence, { sentenceIds: [], shotIds: [] });
  assert.equal(result.sectionAnalyses[1].summary, data.report.sectionAnalyses[1].summary);
  assert.equal(result.sectionAnalyses[1].purpose, data.report.sectionAnalyses[1].purpose);
  assert.equal(result.overview.coreKernel, data.report.overview.coreKernel);
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
  const missing = fixture();
  delete missing.report.sectionAnalyses[0].evidence;
  const normalized = normalizePartialBreakdownReport(missing.report, missing);
  assert.equal(Object.hasOwn(normalized.sectionAnalyses[0], "summary"), false);
  assert.deepEqual(normalizePartialBreakdownReport(normalized, missing), normalized);
});

test("混入外来证据时隔离对应结论，重复有效引用或单类缺项不牵连正文", () => {
  const data = fixture();
  data.report.sectionAnalyses[0].evidence = { sentenceIds: ["t1"], shotIds: ["unknown-frame"] };
  data.report.sectionAnalyses[0].summary = "不存在的帧展示火箭爆炸。";
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.equal(Object.hasOwn(result.sectionAnalyses[0], "summary"), false);
  assert.equal(Object.hasOwn(result.sectionAnalyses[0], "purpose"), false);
  assert.deepEqual(result.sectionAnalyses[0].transition, {});
  assert.deepEqual(result.sectionAnalyses[0].evidence, { sentenceIds: ["t1"], shotIds: [] });
  assert.equal(result.sectionAnalyses[1].purpose, data.report.sectionAnalyses[1].purpose);
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
  const nonlocal = fixture();
  nonlocal.report.sectionAnalyses[0].evidence.shotIds.push("f2");
  assert.equal(Object.hasOwn(normalizePartialBreakdownReport(nonlocal.report, nonlocal).sectionAnalyses[0], "summary"), false);
  const duplicate = fixture();
  duplicate.report.sectionAnalyses[0].evidence.sentenceIds.push("t1");
  const duplicateResult = normalizePartialBreakdownReport(duplicate.report, duplicate);
  assert.equal(duplicateResult.sectionAnalyses[0].summary, duplicate.report.sectionAnalyses[0].summary);
  assert.deepEqual(duplicateResult.sectionAnalyses[0].evidence.sentenceIds, ["t1"]);
  const missingClass = fixture();
  delete missingClass.report.sectionAnalyses[0].evidence.shotIds;
  const missingResult = normalizePartialBreakdownReport(missingClass.report, missingClass);
  assert.equal(missingResult.sectionAnalyses[0].summary, missingClass.report.sectionAnalyses[0].summary);
  assert.deepEqual(missingResult.sectionAnalyses[0].evidence.sentenceIds, ["t1"]);
});

test("保留独立视觉缺项和批次错误，不伪装完整，也不为回看补造文本", () => {
  const data = fixture();
  const complete = normalizePartialBreakdownReport(data.report, data);
  assert.deepEqual(complete, data.report);
  data.report.completeness = { status: "partial", issues: [{ path: "visual.batch[0]", code: "MODEL_FAILURE", message: "部分画面分析未返回，其余内容已保留。" }] };
  assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
  const partial = normalizePartialBreakdownReport(data.report, data);
  assert.equal(partial.reportStatus, "partial");
  assert.deepEqual(partial.overview, complete.overview);
  assert.deepEqual(validateBreakdownReport(partial, data), partial);
  const forged = structuredClone(partial);
  forged.reportStatus = "complete";
  assert.throws(() => validateBreakdownReport(forged, data), isInvalid);
  const noMetadata = structuredClone(partial);
  delete noMetadata.completeness;
  assert.throws(() => validateBreakdownReport(noMetadata, data), isInvalid);
  const malformedPartial = structuredClone(partial);
  malformedPartial.sectionAnalyses[0].evidence.shotIds.push("unverified");
  assert.throws(() => validateBreakdownReport(malformedPartial, data), isInvalid);
});

test("缺少整段分析保留语义时间轴与其他板块，不生成占位分析对象", () => {
  const data = fixture();
  data.report.sectionAnalyses = [data.report.sectionAnalyses[1]];
  delete data.report.overview;
  delete data.report.replication;
  delete data.report.narrativeStages;
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.equal(result.reportStatus, "partial");
  assert.equal(result.sectionAnalyses.length, 1);
  assert.equal(result.sectionAnalyses[0].sectionId, "s2");
  assert.equal(Object.hasOwn(result.overview, "contentMechanism"), false);
  assert.equal(Object.hasOwn(result.overview, "coreKernel"), false);
  assert.ok(result.completeness.issues.some(item => item.path === "report.sectionAnalyses[0]" && item.code === "MISSING_SECTION"));
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
  const semanticOnly = normalizePartialBreakdownReport({
    schemaVersion: 2, reportStatus: "complete", analysisRunId: "analysis-1", coverage: data.report.coverage,
  }, data);
  assert.equal(semanticOnly.reportStatus, "partial");
  assert.deepEqual(semanticOnly.sectionAnalyses, []);
});

test("部分报告仍拒绝任务身份、容量、测量时间轴与覆盖结构错误", () => {
  for (const change of [
    data => { data.report.schemaVersion = 1; },
    data => { delete data.report.analysisRunId; },
    data => { data.report.coverage.sectionIds = ["s1"]; },
    data => { data.report.coverage.sentenceIds = ["t1"]; },
    data => { data.report.coverage.shotIds = ["f1"]; },
    data => { data.segments[1].start = 6; },
    data => { data.segments[1].end = 9; },
    data => { data.segments[1].id = "s1"; },
    data => { data.segments[1].sentenceIds = ["unknown-sentence"]; },
    data => { data.report.overview.coreKernel = "x".repeat(BREAKDOWN_REPORT_LIMITS.maxTextChars + 1); },
  ]) {
    const data = fixture();
    delete data.report.overview.hook;
    change(data);
    assert.throws(() => normalizePartialBreakdownReport(data.report, data), isInvalid);
  }
  const data = fixture();
  const structuralOnly = { schemaVersion: 2, reportStatus: "complete", analysisRunId: "analysis-1", coverage: data.report.coverage };
  data.segments.forEach(item => { delete item.title; delete item.boundarySource; });
  assert.throws(() => normalizePartialBreakdownReport(structuralOnly, data), isInvalid);
});

test("阶段重排、缺失描述与孤立阶段归一化保持幂等", () => {
  const data = fixture();
  data.report.narrativeStages = [
    { label: "未知板块", description: "不能确认。", sectionIds: ["unknown"] },
    { label: "整片推进", sectionIds: ["s2", "s1"] },
  ];
  const result = normalizePartialBreakdownReport(data.report, data);
  assert.deepEqual(result.narrativeStages.map(item => item.sectionIds), [["s1", "s2"]]);
  assert.deepEqual(normalizePartialBreakdownReport(result, data), result);
  assert.deepEqual(validateBreakdownReport(result, data), result);
});

test("安全证据包络可保存真实转写，但不能伪造剧情解析", () => {
  const data = fixture();
  const segments = [{ id: "evidence-1", start: 0, end: 10, sentenceIds: ["t1", "t2"], shotIds: [], boundarySource: "local-evidence-envelope" }];
  const report = {
    schemaVersion: 2, reportStatus: "complete", analysisRunId: "analysis-1",
    coverage: { duration: 10, sectionIds: ["evidence-1"], sentenceIds: ["t1", "t2"], shotIds: [] },
    completeness: { status: "partial", issues: [{ path: "report.planning", code: "PLANNING_UNAVAILABLE", message: "剧情划分暂未完成，已保留原片转写。" }] },
  };
  const result = normalizePartialBreakdownReport(report, { segments, transcriptSegments: data.transcriptSegments });
  assert.equal(result.reportStatus, "partial");
  assert.deepEqual(result.sectionAnalyses, []);
  assert.deepEqual(result.narrativeStages, []);
  assert.equal(Object.hasOwn(result.overview, "coreKernel"), false);
  assert.deepEqual(validateBreakdownReport(result, { segments, transcriptSegments: data.transcriptSegments }), result);
  delete report.completeness;
  assert.throws(() => normalizePartialBreakdownReport(report, { segments, transcriptSegments: data.transcriptSegments }), isInvalid);
});

test("缺失解析字段、错误覆盖与默认成功标记不能通过完整报告校验", () => {
  for (const change of [
    (report) => { delete report.overview.coreKernel; },
    (report) => { report.reportStatus = "draft"; },
    (report) => { report.coverage.sentenceIds = ["t1"]; },
    (report) => { report.narrativeStages[1].sectionIds = ["s1"]; },
    (report) => { report.sectionAnalyses[1].purpose = ""; },
    (report) => { report.overview.hookEvidence[0].quote = "原视频根本没有说这句话"; },
    (report) => { report.overview.conversionAbsenceReason = ""; },
  ]) {
    const data = fixture();
    change(data.report);
    assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
  }
});

test("无口播或转化证据是明确缺失，不是模型漏字段", () => {
  const data = fixture();
  data.transcriptSegments = [];
  data.segments.forEach((segment) => { segment.sentenceIds = []; });
  data.report.sectionAnalyses.forEach((section) => { section.evidence.sentenceIds = []; });
  data.report.coverage.sentenceIds = [];
  data.report.overview.hookEvidence = [];
  data.report.overview.hookEvidenceAbsenceReason = "未识别到可转写的人声，本次钩子来自视觉展示。";
  assert.deepEqual(validateBreakdownReport(data.report, data), data.report);
  delete data.report.overview.hookEvidenceAbsenceReason;
  assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
});

test("逐段证据对象、显式证据数组和四项上下文不可遗漏", () => {
  for (const [field, change] of [
    ["evidence", (section) => { delete section.evidence; }],
    ["evidence", (section) => { section.evidence = null; }],
    ["evidence", (section) => { section.evidence = []; }],
    ["evidence.sentenceIds", (section) => { delete section.evidence.sentenceIds; }],
    ["evidence.shotIds", (section) => { delete section.evidence.shotIds; }],
    ["evidence.sentenceIds", (section) => { section.evidence.sentenceIds = null; }],
    ["evidence.shotIds", (section) => { section.evidence.shotIds = "f2"; }],
    ["transition", (section) => { delete section.transition; }],
    ["transition", (section) => { section.transition = null; }],
    ["transition", (section) => { section.transition = []; }],
    ...["fromPrevious", "whyNow", "pacing", "toNext"].flatMap((key) => [
      [`transition.${key}`, (section) => { delete section.transition[key]; }],
      [`transition.${key}`, (section) => { section.transition[key] = " "; }],
    ]),
  ]) {
    const data = fixture();
    change(data.report.sectionAnalyses[1]);
    assert.throws(() => validateBreakdownReport(data.report, data), (error) => isInvalid(error) && error.path === `report.sectionAnalyses[1].${field}`);
  }
});

test("双空证据必须是真实无口播并有明确缺画面原因，不能掩盖漏引用", () => {
  const data = fixture();
  data.report.sectionAnalyses[1].evidence = { sentenceIds: [], shotIds: [] };
  assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
  data.segments[1].evidenceUnavailableReason = "未能恢复本段视频画面，不判断具体动作。";
  assert.throws(() => validateBreakdownReport(data.report, data), isInvalid);
  data.transcriptSegments.pop();
  data.segments[1].sentenceIds = [];
  data.segments[1].shotIds = [];
  data.report.coverage.sentenceIds = ["t1"];
  data.report.coverage.shotIds = ["f1"];
  assert.deepEqual(validateBreakdownReport(data.report, data), data.report);
  delete data.segments[1].evidenceUnavailableReason;
  assert.throws(() => validateBreakdownReport(data.report, data), (error) => isInvalid(error) && error.path === "segments[1].evidenceUnavailableReason");
});

test("全局规划覆盖无声开场、中间演示和结尾，只引用测量边界", () => {
  const sentences = [{ id: "t1", start: 2, end: 4, text: "第一段。" }, { id: "t2", start: 9, end: 11, text: "第二段。" }];
  const shots = [
    { id: "intro", start: 0, end: 2, time: 1 }, { id: "first", start: 2, end: 4, time: 3 },
    { id: "silent", start: 4, end: 9, time: 6 }, { id: "second", start: 9, end: 11, time: 10 },
    { id: "closing", start: 11, end: 14, time: 12 },
  ];
  const sections = [
    { id: "intro", title: "无声开场", startBoundaryId: "video:start", endBoundaryId: "intro:end" },
    { id: "first", title: "提出问题", startSentenceIndex: 1, endSentenceIndex: 1 },
    { id: "silent", title: "无声演示", startBoundaryId: "silent:start", endBoundaryId: "silent:end" },
    { id: "second", title: "解释方法", startSentenceIndex: 2, endSentenceIndex: 2 },
    { id: "closing", title: "视觉结尾", startBoundaryId: "closing:start", endBoundaryId: "video:end" },
  ];
  const result = validateBreakdownPlan({ sections }, { sentences, shots, duration: 14 });
  assert.deepEqual(result.map(({ start, end, sentenceIds }) => ({ start, end, sentenceIds })), [
    { start: 0, end: 2, sentenceIds: [] }, { start: 2, end: 4, sentenceIds: ["t1"] },
    { start: 4, end: 9, sentenceIds: [] }, { start: 9, end: 11, sentenceIds: ["t2"] },
    { start: 11, end: 14, sentenceIds: [] },
  ]);
  assert.deepEqual(result[4].shotIds, ["closing"]);
  assert.equal(result[2].boundarySource, "local-visual+semantic-model");
});

test("语音规划吸收真实停顿，支持单侧视觉边界引用及完全无声视频", () => {
  const sentences = [{ id: "t1", start: 2, end: 4, text: "第一段。" }, { id: "t2", start: 9, end: 11, text: "第二段。" }];
  const result = validateBreakdownPlan({ sections: [
    { id: "s1", title: "开场", startBoundaryId: "video:start", endSentenceIndex: 1 },
    { id: "s2", title: "结尾", startSentenceIndex: 2, endBoundaryId: "video:end" },
  ] }, { sentences, duration: 14 });
  assert.deepEqual(result.map(({ start, end }) => ({ start, end })), [{ start: 0, end: 9 }, { start: 9, end: 14 }]);
  assert.deepEqual(result.flatMap((section) => section.sentenceIds), ["t1", "t2"]);
  const silent = validateBreakdownPlan({ sections: [{ title: "无声展示", startBoundaryId: "video:start", endBoundaryId: "video:end" }] }, { duration: 4 });
  assert.equal(silent[0].start, 0);
  assert.equal(silent[0].end, 4);
  assert.deepEqual(silent[0].sentenceIds, []);
});

test("规划拒绝模型编造秒数、未知边界、未覆盖句子和重复分配", () => {
  const sentences = [{ id: "t1", start: 0, end: 1, text: "首句。" }, { id: "t2", start: 2, end: 3, text: "尾句。" }];
  for (const sections of [
    [{ title: "伪造", start: 0, end: 4 }],
    [{ title: "未知", startBoundaryId: "missing:start", endBoundaryId: "video:end" }],
    [{ title: "缺句", startSentenceIndex: 1, endSentenceIndex: 1 }],
    [{ title: "重复1", startSentenceIndex: 1, endSentenceIndex: 2 }, { title: "重复2", startSentenceIndex: 2, endSentenceIndex: 2 }],
  ]) assert.throws(() => validateBreakdownPlan({ sections }, { sentences, duration: 4 }), isInvalid);
});

test("ASR 不再静默裁掉第501句和长板块目的，容量超限明确报错", () => {
  const sentences = Array.from({ length: 601 }, (_, index) => ({ id: `t${index}`, start: index, end: index + 0.5, text: `第${index}句。`, timeUnit: "s" }));
  assert.equal(normalizeTranscriptSegments(sentences, 602).length, 601);
  const longId = "evidence-id-" + "x".repeat(145);
  assert.equal(normalizeTranscriptSegments([{ id: longId, start: 0, end: 1, text: "原始句子。" }], 2)[0].id, longId);
  assert.throws(() => normalizeTranscriptSegments([{ id: "x".repeat(161), start: 0, end: 1, text: "原始句子。" }], 2), isInvalid);
  const longText = "完整的语义上下文分析。".repeat(400);
  const sections = buildTranscriptSections(sentences, [{ startSentenceIndex: 1, endSentenceIndex: 601, title: "整体", summary: longText, purpose: longText }], 602);
  assert.equal(sections[0].purpose, longText);
  assert.equal(sections[0].summary, longText);
  assert.throws(() => normalizeTranscriptSegments(Array.from({ length: BREAKDOWN_REPORT_LIMITS.maxSentences + 1 }, (_, index) => ({ start: index, end: index + 0.5, text: "一句。" })), 3000), isInvalid);
  assert.throws(() => assertBreakdownPayloadCapacity({ summary: "x".repeat(1_000_001) }), isInvalid);
  assert.throws(() => assertBreakdownPayloadCapacity({ value: Infinity }), isInvalid);
});

test("v2 档案在隔离库中完整保存、保留标注、拒绝迟到任务与不完整成功", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-v2-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  let database;
  context.after(() => {
    database?.close();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const store = await import(`../server/store.mjs?report-v2=${Date.now()}`);
  database = new DatabaseSync(store.storageInfo.databasePath);
  const owner = store.createAppUser({ name: "Report fixture" });
  const data = fixture();
  const longText = "上下文、节奏和转折分析需要完整保留。".repeat(240);
  data.segments[0].summary = longText;
  data.segments[0].purpose = longText;
  data.segments[0].labels = { 人工标注: "已人工校准" };
  data.segments[0].reviewNote = "人工备注保留。";
  data.segments[0].representativeFrameTime = 2.4;
  data.segments[0].evidenceFrameTime = 2.4;
  data.segments[1].evidenceUnavailableReason = "关键帧暂未归档，原视频仍可恢复。";
  data.report.sectionAnalyses[0].summary = longText;
  data.report.sectionAnalyses[0].purpose = longText;
  const input = { ownerUserId: owner.id, stableKey: "v2-fixture", facts: { duration: 10, analysisRunId: "analysis-1", analysisStartedAt: "2026-10-09T01:00:00.000Z", breakdownInsights: data.report }, transcript: data.transcriptSegments.map((sentence) => sentence.text).join(""), segments: data.segments, transcriptSegments: data.transcriptSegments, analysisStatus: "ready", analysisStage: "ready" };
  const saved = store.saveVideoBreakdownRecord(input);
  assert.deepEqual(saved.facts.breakdownInsights, data.report);
  const newReport = structuredClone(data.report);
  delete newReport.overview.contentMechanism;
  const newSaved = store.saveVideoBreakdownRecord({ ...input, stableKey: "v2-no-retired-mechanism", facts: { ...input.facts, breakdownInsights: newReport } });
  assert.equal(newSaved.analysisStatus, "ready");
  assert.deepEqual(newSaved.facts.breakdownInsights, newReport);
  assert.deepEqual(store.getVideoBreakdownRecord(newSaved.id, owner.id).facts.breakdownInsights, newReport);
  assert.equal(Object.hasOwn(newSaved.facts.breakdownInsights.overview, "contentMechanism"), false);
  const finalizationToken = "isolated-expired-finalization-token";
  const finalizationRunId = "analysis-expired-finalization";
  const finalizationDraft = store.saveVideoBreakdownRecord({
    ...input,
    id: "expired-finalization-record",
    stableKey: "v2-expired-finalization",
    facts: { duration: 10, analysisRunId: finalizationRunId, analysisStartedAt: "2026-10-09T03:00:00.000Z" },
    segments: [],
    analysisStatus: "draft",
    analysisStage: "analyzing",
  }, { executionToken: finalizationToken });
  database.prepare("UPDATE video_breakdown_execution_leases SET expires_at=1 WHERE record_id=?").run(finalizationDraft.id);
  const finalizationReport = structuredClone(newReport);
  finalizationReport.analysisRunId = finalizationRunId;
  const invalidFinalizationReport = structuredClone(finalizationReport);
  delete invalidFinalizationReport.sectionAnalyses[1].purpose;
  const finalizationPayload = {
    ...input,
    id: finalizationDraft.id,
    stableKey: finalizationDraft.stableKey,
    facts: { duration: 10, analysisRunId: finalizationRunId, analysisStartedAt: "2026-10-09T03:00:00.000Z", breakdownInsights: finalizationReport },
    analysisStatus: "ready",
    analysisStage: "ready",
  };
  assert.throws(() => store.saveVideoBreakdownRecord({
    ...finalizationPayload,
    facts: { ...finalizationPayload.facts, breakdownInsights: invalidFinalizationReport },
  }, { executionToken: finalizationToken }), isInvalid);
  const stillPending = database.prepare("SELECT analysis_status,analysis_stage,analysis_error_code FROM video_breakdown_records WHERE id=?").get(finalizationDraft.id);
  assert.deepEqual({ ...stillPending }, { analysis_status: "draft", analysis_stage: "analyzing", analysis_error_code: null },
    "invalid terminal payload is rejected before expiry reconciliation mutates the archive");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=? AND expires_at>0").get(finalizationDraft.id).count, 1);
  const finalized = store.saveVideoBreakdownRecord(finalizationPayload, { executionToken: finalizationToken });
  assert.equal(finalized.analysisStatus, "ready");
  assert.equal(finalized.analysisStage, "ready");
  assert.equal(finalized.analysisErrorCode, null);
  assert.equal(finalized.analysisErrorMessage, null);
  assert.deepEqual(finalized.facts.breakdownInsights, finalizationReport);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=?").get(finalizationDraft.id).count, 0,
    "successful final archive consumes the expired capability tombstone");
  const partialFinalizationToken = "isolated-expired-partial-finalization-token";
  const partialFinalizationRunId = "analysis-expired-partial-finalization";
  const partialFinalizationDraft = store.saveVideoBreakdownRecord({
    ...input,
    id: "expired-partial-finalization-record",
    stableKey: "v2-expired-partial-finalization",
    facts: { duration: 10, analysisRunId: partialFinalizationRunId, analysisStartedAt: "2026-10-09T04:00:00.000Z" },
    segments: [],
    analysisStatus: "draft",
    analysisStage: "analyzing",
  }, { executionToken: partialFinalizationToken });
  database.prepare("UPDATE video_breakdown_execution_leases SET expires_at=1 WHERE record_id=?").run(partialFinalizationDraft.id);
  const partialFinalizationSource = structuredClone(invalidFinalizationReport);
  partialFinalizationSource.analysisRunId = partialFinalizationRunId;
  const partialFinalizationReport = normalizePartialBreakdownReport(partialFinalizationSource, data);
  assert.equal(partialFinalizationReport.reportStatus, "partial");
  const partialFinalized = store.saveVideoBreakdownRecord({
    ...input,
    id: partialFinalizationDraft.id,
    stableKey: partialFinalizationDraft.stableKey,
    facts: { duration: 10, analysisRunId: partialFinalizationRunId, analysisStartedAt: "2026-10-09T04:00:00.000Z", breakdownInsights: partialFinalizationReport },
    analysisStatus: "ready",
    analysisStage: "ready",
  }, { executionToken: partialFinalizationToken });
  assert.equal(partialFinalized.analysisStatus, "ready");
  assert.equal(partialFinalized.facts.breakdownInsights.reportStatus, "partial");
  assert.deepEqual(partialFinalized.facts.breakdownInsights, partialFinalizationReport,
    "an explicitly normalized partial terminal report is archived without fabricating missing fields");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM video_breakdown_execution_leases WHERE record_id=?").get(partialFinalizationDraft.id).count, 0);
  assert.equal(saved.segments[0].purpose, longText);
  assert.equal(saved.segments[0].summary, longText);
  assert.equal(saved.segments[0].labels.人工标注, "已人工校准");
  assert.equal(saved.segments[0].reviewNote, "人工备注保留。");
  assert.equal(saved.segments[0].representativeFrameTime, 2.4);
  assert.equal(saved.segments[0].evidenceFrameTime, 2.4);
  assert.equal(saved.segments[1].evidenceUnavailableReason, data.segments[1].evidenceUnavailableReason);
  assert.deepEqual(saved.segments[0].sentenceIds, ["t1"]);
  assert.deepEqual(saved.segments[0].shotIds, ["f1"]);
  assert.equal(saved.segments[1].startBoundaryId, "f2:start");
  const invalidReport = structuredClone(data.report);
  delete invalidReport.sectionAnalyses[1].purpose;
  assert.throws(() => store.saveVideoBreakdownRecord({ ...input, facts: { ...input.facts, breakdownInsights: invalidReport } }), isInvalid);
  assert.deepEqual(store.getVideoBreakdownRecord(saved.id, owner.id).facts.breakdownInsights, data.report);
  const partialReport = normalizePartialBreakdownReport(invalidReport, data);
  const partialInput = { ...input, stableKey: "v2-partial", facts: { ...input.facts, breakdownInsights: partialReport } };
  const partialSaved = store.saveVideoBreakdownRecord(partialInput);
  assert.equal(partialSaved.analysisStatus, "ready");
  assert.equal(partialSaved.analysisStage, "ready");
  assert.deepEqual(partialSaved.facts.breakdownInsights, partialReport);
  const partialLoaded = store.getVideoBreakdownRecord(partialSaved.id, owner.id);
  assert.deepEqual(partialLoaded.facts.breakdownInsights, partialReport);
  assert.deepEqual(validateBreakdownReport(partialLoaded.facts.breakdownInsights, partialLoaded), partialReport);
  const forgedPartial = { ...partialReport, reportStatus: "complete" };
  assert.throws(() => store.saveVideoBreakdownRecord({ ...partialInput, facts: { ...input.facts, breakdownInsights: forgedPartial } }), isInvalid);
  assert.deepEqual(store.getVideoBreakdownRecord(partialSaved.id, owner.id).facts.breakdownInsights, partialReport);
  assert.throws(() => store.saveVideoBreakdownRecord({ ...input, analysisStatus: "draft", analysisStage: "analyzing" }), (error) => error.code === "BREAKDOWN_ANALYSIS_STALE");
  store.saveVideoBreakdownRecord({ ...input, facts: { duration: 10, analysisRunId: "analysis-2", analysisStartedAt: "2026-10-09T02:00:00.000Z", breakdownInsights: null }, analysisStatus: "draft", analysisStage: "analyzing" });
  assert.throws(() => store.saveVideoBreakdownRecord(input), (error) => error.code === "BREAKDOWN_ANALYSIS_STALE" && error.statusCode === 409);
  for (const staleFacts of [
    { duration: 10, analysisRunId: "analysis-1", analysisStartedAt: "2026-10-09T01:00:00.000Z" },
    { duration: 10, analysisRunId: "analysis-3" },
    { duration: 10 },
    { duration: 10, analysisRunId: "analysis-3", analysisStartedAt: "not-a-timestamp" },
    { duration: 10, analysisRunId: "analysis-3", analysisStartedAt: "2026-10-09T02:00:00.000Z" },
  ]) assert.throws(() => store.saveVideoBreakdownRecord({ ...input, facts: staleFacts, analysisStatus: "draft", analysisStage: "analyzing" }), (error) => error.code === "BREAKDOWN_ANALYSIS_STALE");
  assert.throws(() => store.saveVideoBreakdownRecord({ ...input, analysisStatus: "failed", analysisStage: "failed" }), (error) => error.code === "BREAKDOWN_ANALYSIS_STALE");
  assert.equal(store.getVideoBreakdownRecord(saved.id, owner.id).facts.analysisRunId, "analysis-2");
  const draftSpeech = Array.from({ length: 601 }, (_, index) => ({ id: `t${index}`, start: index, end: index + 0.5, text: `句子${index}。`, timeUnit: "s" }));
  const draft = store.saveVideoBreakdownRecord({ ownerUserId: owner.id, stableKey: "large-draft", facts: { duration: 602, analysisRunId: "large-run", transcriptSegments: draftSpeech }, transcriptSegments: draftSpeech, transcript: draftSpeech.map((sentence) => sentence.text).join(""), segments: [], analysisStatus: "draft", analysisStage: "analyzing" });
  assert.equal(draft.transcriptSegments.length, 601);
  assert.equal(draft.facts.transcriptSegments.length, 601);
  assert.throws(() => store.saveVideoBreakdownRecord({ ...input, stableKey: "missing-report", facts: { duration: 10, analysisRunId: "analysis-1" } }), isInvalid);
  // v1 records remain readable and use their historic shape without a model
  // call, migration, new chain or fabricated report fields.
  const legacy = store.saveVideoBreakdownRecord({ ownerUserId: owner.id, stableKey: "v1", facts: { duration: 10, breakdownInsights: { coreKernel: "旧分析" } }, segments: [{ id: "legacy", start: 0, end: 10, purpose: "旧结果" }] });
  assert.equal(legacy.facts.breakdownInsights.coreKernel, "旧分析");
  assert.equal(legacy.facts.breakdownInsights.narrativeStages, undefined);
});
