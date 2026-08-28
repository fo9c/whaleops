import test from "node:test";
import assert from "node:assert/strict";
import { buildBreakdownInsights, normalizeBreakdownModelAnalysis } from "../src/video-breakdown-insights.js";

test("参考视频的剧情时间码会按实际时长缩放", () => {
  const result = buildBreakdownInsights({
    sourceName: "AI做的虚拟IP，一个月卖货4000万.mp4",
    facts: { duration: 100, width: 1920, height: 1080 },
    segments: [{ id: "s1", start: 0, end: 50, title: "开场钩子", summary: "结果", purpose: "建立观看理由" }],
  });
  assert.equal(result.profileId, "virtual-ip-commerce-loop");
  assert.equal(result.narrative.at(-1).end, 100);
  assert.ok(result.narrative.every((item, index) => index === 0 || item.start >= result.narrative[index - 1].start));
  assert.deepEqual(result.interfaceModules.map((item) => item.label), ["生产层", "学习层", "样本库", "资产层", "规则", "人工审核"]);
  assert.equal(result.applicationFlow.length, 5);
  assert.equal(result.architecture.modules.length, 6);
  assert.equal(result.knowledgeDraft.overallLogic, "先以结果建立观看理由，再用证据证明方法，最后把拆解与审核回流生产");
  assert.match(result.knowledgeDraft.hookPattern, /高结果数字/);
  assert.ok(result.knowledgeDraft.stylePattern);
  assert.ok(result.knowledgeDraft.contentRoute);
  assert.ok(result.knowledgeDraft.structurePattern);
  assert.ok(result.knowledgeDraft.audience);
  assert.ok(result.knowledgeDraft.reuseConditions);
});

test("本地结构结果保留估算标记并生成镜头占比", () => {
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 20 },
    segments: [
      { id: "a", start: 0, end: 8, title: "开场钩子", tag: "钩子", summary: "结果", purpose: "吸引注意" },
      { id: "b", start: 8, end: 20, title: "产品演示", tag: "证据", summary: "演示", purpose: "证明价值" },
    ],
    transcriptSource: "local",
  });
  assert.equal(result.estimated, true);
  assert.equal(result.ratioTables.shotTypes.reduce((sum, item) => sum + item.duration, 0), 20);
  assert.equal(result.ratioTables.shotTypes.reduce((sum, item) => sum + item.ratio, 0), 100);
  assert.equal(result.segmentSignals.a.reviewStatus, "review");
});

test("参考模板不会因普通文件名或口播关键词误触发", () => {
  const result = buildBreakdownInsights({
    sourceName: "另一个 AI 做的虚拟 IP 方案.mp4",
    transcript: "一个月卖货 4000 万的案例只是口播中的引用。",
    facts: { duration: 30 },
    segments: [{ id: "s1", start: 0, end: 45, title: "开场", summary: "结果", purpose: "吸引注意" }],
  });
  assert.equal(result.profileId, "generic");
  assert.ok(result.narrative.every((item) => item.end <= 30));
});

test("人工镜头信号在重新生成报告时保留", () => {
  const first = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 20 },
    segments: [{ id: "s1", start: 0, end: 10, title: "开场", summary: "结果", purpose: "吸引注意" }],
  });
  const next = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 20 },
    segments: [{ id: "s1", start: 0, end: 10, title: "证据", summary: "更新后的描述", purpose: "证明价值" }],
    previousInsights: {
      ...first,
      segmentSignals: {
        s1: {
          ...first.segmentSignals.s1,
          shotType: "证据/演示",
          keepLevel: "必须保留",
          reviewStatus: "approved",
          reviewNote: "已人工核对",
          labels: { subject: "主持人", product: "样品" },
        },
      },
    },
  });
  assert.equal(next.segmentSignals.s1.shotType, "证据/演示");
  assert.equal(next.segmentSignals.s1.keepLevel, "必须保留");
  assert.equal(next.segmentSignals.s1.reviewStatus, "approved");
  assert.equal(next.segmentSignals.s1.labels.subject, "主持人");
  assert.equal(next.segmentSignals.s1.reviewNote, "已人工核对");
});

test("时间码与比例表在异常输入下仍保持可用范围", () => {
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 10 },
    segments: [
      { id: "a", start: -4, end: 18, title: "开场", summary: "a", purpose: "p" },
      { id: "b", start: 18, end: 40, title: "收口", summary: "b", purpose: "p" },
    ],
  });
  assert.ok(Object.values(result.segmentSignals).every((signal) => signal.range.start >= 0 && signal.range.end <= 10));
  for (const table of [result.ratioTables.sellingPoints, result.ratioTables.shotTypes]) {
    assert.ok(Math.abs(table.reduce((sum, item) => sum + item.ratio, 0) - 100) < 0.01);
    assert.ok(table.every((item) => item.duration >= 0 && item.ratio >= 0 && item.ratio <= 100));
  }
});

test("普通视频也提供诚实的界面模块骨架", () => {
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 12 },
    segments: [{ id: "s1", start: 0, end: 12, title: "镜头", summary: "画面", purpose: "说明" }],
  });
  assert.equal(result.profileId, "generic");
  assert.equal(result.interfaceModules.length, 6);
  assert.ok(result.interfaceModules.some((module) => String(module.application).includes("待人工")));
  assert.deepEqual(result.applicationFlow.map((item) => item.output), ["事实层", "镜头时间线", "学习层", "审核结论", "可复用资产"]);
});

test("参考叙事缩放后不会越过极短视频的真实时长", () => {
  const result = buildBreakdownInsights({
    sourceName: "AI做的虚拟IP，一个月卖货4000万.mp4",
    facts: { duration: 1.2345 },
    segments: [{ id: "s1", start: 0, end: 1.2345, title: "镜头", summary: "画面", purpose: "说明" }],
  });
  assert.ok(result.narrative.every((item) => item.start >= 0 && item.end <= 1.2345 && item.end >= item.start));
  assert.ok(result.narrative.some((item) => item.end > item.start));
});

test("真实口播深度分析会覆盖核心报告字段并保留本地时间占比", () => {
  const model = {
    overview: {
      coreKernel: "结果承诺 → 证据 → 行动",
      contentMechanism: ["先给结果", "再给可验证证据"],
      hook: "你也可以用这套方法？",
      emotionalDriver: "好奇与机会感",
      conversionMechanism: "证据建立信任后引导咨询",
    },
    narrative: [{ segmentIndex: 1, label: "结果钩子", purpose: "建立观看理由" }],
    replication: {
      mustKeep: ["结果承诺"],
      selectionReference: { mustHave: "必须能被画面验证" },
    },
    knowledgeDraft: {
      domain: "电商内容",
      audience: "需要低成本获客的商家",
      overallLogic: "结果先行，再以证据解释方法",
      hookPattern: "先抛结果数字，再制造反差",
      stylePattern: "快节奏访谈 + 屏幕证据",
      contentRoute: "结果 → 证据 → 方法 → 行动",
      structurePattern: "钩子—证明—拆解—收口",
      reuseConditions: "替换业务数字前需重新核验",
      reuseRule: "先证据后方法",
    },
  };
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 20 },
    segments: [
      { id: "s1", start: 0, end: 8, title: "镜头一", summary: "画面" },
      { id: "s2", start: 8, end: 20, title: "镜头二", summary: "画面" },
    ],
    transcript: "真实转写",
    transcriptSource: "asr",
    modelInsights: model,
  });
  assert.equal(result.analysisSource, "asr+text-model");
  assert.equal(result.overview.hook, "你也可以用这套方法？");
  assert.deepEqual(result.overview.contentMechanism, ["先给结果", "再给可验证证据"]);
  assert.equal(result.narrative[0].end, 8);
  assert.equal(result.ratioTables.sellingPoints[0].label, "结果钩子");
  assert.equal(result.replication.selectionReference.mustHave, "必须能被画面验证");
  assert.equal(result.ratioTables.shotTypes.reduce((sum, item) => sum + item.ratio, 0), 100);
  assert.equal(result.knowledgeDraft.reuseRule, "先证据后方法");
  assert.equal(result.knowledgeDraft.overallLogic, "结果先行，再以证据解释方法");
  assert.equal(result.knowledgeDraft.hookPattern, "先抛结果数字，再制造反差");
  assert.equal(result.knowledgeDraft.stylePattern, "快节奏访谈 + 屏幕证据");
  assert.equal(result.knowledgeDraft.contentRoute, "结果 → 证据 → 方法 → 行动");
  assert.equal(result.knowledgeDraft.structurePattern, "钩子—证明—拆解—收口");
  assert.equal(result.knowledgeDraft.audience, "需要低成本获客的商家");
  assert.equal(result.knowledgeDraft.reuseConditions, "替换业务数字前需重新核验");
});

test("模型只返回旧别名时仍归一化为整片方法字段", () => {
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 10 },
    segments: [{ id: "s1", start: 0, end: 10, title: "镜头", summary: "画面" }],
    transcriptSource: "asr",
    modelInsights: {
      overview: { coreKernel: "先证明痛点，再给出完整方案" },
      knowledgeDraft: {
        audience: "新手商家",
        logicPattern: "结果—证据—行动",
        hookUse: "问题开场后立即给结果",
        visualStyle: "口播与产品近景快切",
        route: "痛点 → 方案 → 咨询",
        structure: "三段式",
        reuseRule: "仅在素材授权且数据核验后复用",
      },
    },
  });
  assert.equal(result.knowledgeDraft.overallLogic, "结果—证据—行动");
  assert.equal(result.knowledgeDraft.hookPattern, "问题开场后立即给结果");
  assert.equal(result.knowledgeDraft.stylePattern, "口播与产品近景快切");
  assert.equal(result.knowledgeDraft.contentRoute, "痛点 → 方案 → 咨询");
  assert.equal(result.knowledgeDraft.structurePattern, "三段式");
  assert.equal(result.knowledgeDraft.reuseConditions, "仅在素材授权且数据核验后复用");
  assert.equal(result.knowledgeDraft.applicability, "痛点 → 方案 → 咨询");
});

test("模型返回非对象或未识别字段时不会污染报告", () => {
  assert.equal(normalizeBreakdownModelAnalysis(null, 20), null);
  assert.equal(normalizeBreakdownModelAnalysis({ segments: [{ index: 1 }] }, 20), null);
  const result = normalizeBreakdownModelAnalysis({ overview: { hook: "安全钩子" }, narrative: "错误形状" }, 20, [{ start: 0, end: 4 }]);
  assert.equal(result.overview.hook, "安全钩子");
  assert.equal(result.narrative, undefined);
});
