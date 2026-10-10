import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BREAKDOWN_REPORT_LIMITS,
  assertBreakdownPayloadCapacity,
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
  context.after(() => {
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const store = await import(`../server/store.mjs?report-v2=${Date.now()}`);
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
