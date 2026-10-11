import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyzeVideoBreakdown } from "../src/video-breakdown-analysis.js";
import { breakdownEvidenceBoundaries, scanBreakdownEvidence } from "../src/shot-recognition.js";

const logicalStage = options => options.originalStage || options.stage;

function fixture(count = 3, { silent = false, missing = [] } = {}) {
  const duration = count * 5;
  const frames = Array.from({ length: count }, (_, index) => ({ id: `shot-${index + 1}`, start: index * 5, end: (index + 1) * 5, time: index * 5 + 2.5,
    ...(missing.includes(index) ? {} : { frame: `data:image/jpeg;base64,${Buffer.from(`frame-${index}`).toString("base64")}` }),
  }));
  const sentences = silent ? [] : frames.map((frame, index) => ({ id: `sentence-${index + 1}`, start: frame.start + .1, end: frame.end - .1, text: `原片文案${index + 1}。` }));
  const sections = frames.map((frame, index) => ({ id: `section-${index + 1}`, start: frame.start, end: frame.end, title: `具有完整剧情上下文的板块${index + 1}`, tag: "内容", sentenceIds: silent ? [] : [sentences[index].id], shotIds: [frame.id] }));
  const plan = { sections: frames.map((frame, index) => ({ id: sections[index].id, title: sections[index].title, tag: "内容", startBoundaryId: `${frame.id}:start`, endBoundaryId: `${frame.id}:end` })) };
  const detail = section => ({ sectionId: section.id,
    summary: `画面与口播共同展示${section.title}，这是可以核对的本段事实。`,
    purpose: "该部分承接前文提出的问题，通过新的演示改变叙事方向，并为下一段结论提供具体前提。",
    transition: { fromPrevious: "承接前段的问题；首段则无前段", whyNow: "此时给出具体解释", pacing: "静态关键帧不足以判断连续动作节奏", toNext: "铺垫下一段；尾段则无下一段" },
    evidence: { sentenceIds: section.sentenceIds, shotIds: section.shotIds },
  });
  const overall = () => ({ overview: { coreKernel: "通过具体演示解释原片提出的问题", contentMechanism: ["先提出问题再用可见演示回应"], hook: "开场先提出问题，引导观众等待后续解释", hookEvidence: silent ? [] : [{ quote: sentences[0].text, sentenceIds: [sentences[0].id] }], hookEvidenceAbsenceReason: silent ? "没有可核对的人声转写，钩子来自可见画面" : "", emotionStages: [], emotionAbsenceReason: "没有足够证据成立情绪递进", conversionStages: [], conversionAbsenceReason: "视频未出现明确转化引导" }, narrativeStages: [{ label: "具体解释", description: "从提出问题到展示说明的真实叙事过程", sectionIds: sections.map(item => item.id) }], replication: { mustKeep: ["保留问题与回应之间的对应关系"], replaceable: ["可以替换示例物品，但保留演示机制"], bonus: [], avoid: [] } });
  const calls = [];
  const requestModel = async options => {
    calls.push(options);
    if (logicalStage(options) === "visual") return JSON.stringify({ frames: options.attachments.map(item => ({ id: item.id, scene: "室内演示画面", subjects: ["人物"], actions: ["人物手持物品的可见姿态"], visibleText: [], visualPurpose: "展示物品", uncertainties: ["静态画面不能证明动作完整过程"] })) });
    if (logicalStage(options) === "planning") return JSON.stringify(plan);
    if (logicalStage(options) === "context") return JSON.stringify({ ...(count <= 8 ? overall() : {}), sectionAnalyses: sections.slice(options.batchIndex * 8, options.batchIndex * 8 + 8).map(detail) });
    if (logicalStage(options) === "synthesis") return JSON.stringify(overall());
    throw new Error(`unexpected stage ${options.stage}`);
  };
  return { duration, frames, sentences, sections, plan, detail, overall, calls, requestModel,
    options: { facts: { duration, width: 1920, height: 1080 }, sourceName: "证据视频.mp4", sentences, transcript: sentences.map(item => item.text).join(""), frames, analysisRunId: "run-unique", requestModel } };
}

test("whole-video visual batching includes the final frame, then context batches preserve all 21 sections", async () => {
  const data = fixture(21);
  const progress = [];
  const { segments, report } = await analyzeVideoBreakdown({ ...data.options, onProgress: event => progress.push(event) });
  const visual = data.calls.filter(item => item.stage === "visual");
  assert.deepEqual(visual.map(item => item.attachments.length), [12, 9]);
  assert.equal(visual.at(-1).attachments.at(-1).id, "shot-21");
  assert.deepEqual(data.calls.filter(item => item.stage === "context").map(item => item.batchIndex), [0, 1, 2]);
  assert.equal(data.calls.at(-1).stage, "synthesis");
  assert.equal(segments.length, 21);
  assert.equal(segments.at(-1).end, data.duration);
  assert.equal(report.sectionAnalyses.length, 21);
  assert.deepEqual(report.coverage.shotIds, data.frames.map(item => item.id));
  assert.ok(data.calls.filter(item => item.stage !== "visual").every(item => item.model === "qwen3.8-flash"));
  assert.ok(visual.every(item => item.model === "qwen3-vl-plus"));
  assert.ok(progress.every(item => item.progress <= 90), "must not imply archive completion");
  assert.match(data.calls.find(item => item.stage === "context").prompt, /承接什么/);
});

test("short clips combine detailed analysis and final report without an extra synthesis call", async () => {
  const data = fixture(3);
  const result = await analyzeVideoBreakdown(data.options);
  assert.deepEqual(data.calls.map(item => item.stage), ["visual", "planning", "context"]);
  assert.equal(result.report.schemaVersion, 2);
  assert.equal(result.report.analysisRunId, "run-unique");
  assert.equal(result.report.overview.hookEvidence[0].quote, data.sentences[0].text);
  assert.equal(result.segments[0].summary, data.detail(data.sections[0]).summary);
});

for (const count of [3, 21]) {
  test(`${count <= 8 ? "short" : "long"} true overview gaps are repaired without regenerating or hiding invalid retired fields`, async () => {
    const data = fixture(count);
    const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
      const value = JSON.parse(await data.requestModel(options));
      if (value.overview) {
        value.overview.contentMechanism = options.stage === "repair" ? ["不应新增的旧机制"] : "非法旧字段";
        if (options.stage !== "repair") delete value.overview.emotionAbsenceReason;
      }
      return JSON.stringify(value);
    } });
    assert.equal(data.calls.filter(item => item.stage === "repair").length, 1);
    assert.equal(report.reportStatus, "partial");
    assert.ok(report.completeness.issues.some(item => item.path === "report.overview.contentMechanism" && item.code === "INVALID_LEGACY_FIELD"));
    assert.deepEqual(report.overview.contentMechanism, []);
    assert.equal(report.overview.emotionAbsenceReason, data.overall().overview.emotionAbsenceReason);
  });

  test(`${count <= 8 ? "short" : "long"} malformed retired mechanism is diagnosed but never independently repaired`, async () => {
    const data = fixture(count);
    const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
      const value = JSON.parse(await data.requestModel(options));
      if (value.overview) value.overview.contentMechanism = "非法旧字段";
      return JSON.stringify(value);
    } });
    assert.equal(data.calls.some(item => item.stage === "repair"), false);
    assert.equal(report.reportStatus, "partial", "invalid archived data is not hidden as complete");
    assert.ok(report.completeness.issues.some(item => item.path === "report.overview.contentMechanism" && item.code === "INVALID_LEGACY_FIELD"));
    assert.deepEqual(report.narrativeStages, data.overall().narrativeStages);
  });

  test(`${count <= 8 ? "short" : "long"} full narrative analysis uses the existing synthesis without the retired mechanism or extra calls`, async () => {
    const data = fixture(count);
    const narrative = [{ label: "提出具体问题并逐步验证", description: "开场提出问题，随后在明确比较条件下逐一核对实际演示，结尾回扣问题并说明适用边界。".repeat(60), sectionIds: data.sections.map(item => item.id) }];
    const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
      const value = JSON.parse(await data.requestModel(options));
      if (value.overview) {
        delete value.overview.contentMechanism;
        value.narrativeStages = structuredClone(narrative);
      }
      return JSON.stringify(value);
    } });
    assert.deepEqual(data.calls.map(item => [item.stage, item.model, item.maxTokens]), count <= 8
      ? [["visual", "qwen3-vl-plus", 6500], ["planning", "qwen3.8-flash", 7000], ["context", "qwen3.8-flash", 10000]]
      : [["visual", "qwen3-vl-plus", 6500], ["visual", "qwen3-vl-plus", 6500], ["planning", "qwen3.8-flash", 7000],
        ["context", "qwen3.8-flash", 10000], ["context", "qwen3.8-flash", 10000], ["context", "qwen3.8-flash", 10000], ["synthesis", "qwen3.8-flash", 10000]]);
    const prompt = data.calls.at(-1).prompt;
    assert.match(prompt, /全文完整解析要求：直接使用narrativeStages作为整片剧情推进解析的唯一数据/u);
    assert.match(prompt, /按实际视频从开场、主体推进到结尾顺序组织阶段/u);
    assert.match(prompt, /阶段数由真实内容决定/u);
    assert.match(prompt, /description用完整自然段讲清本阶段讲了什么/u);
    assert.match(prompt, /保留实际论点、人物\/产品\/话题、数字、条件和对比/u);
    assert.match(prompt, /不能只复制时间轴标题/u);
    assert.match(prompt, /真实sectionIds、已核验逐段分析与原片证据/u);
    assert.doesNotMatch(prompt, /contentMechanism/u);
    assert.equal(report.reportStatus, "complete");
    assert.equal(Object.hasOwn(report.overview, "contentMechanism"), false);
    assert.deepEqual(report.narrativeStages, narrative, "the stronger instructions must not shorten validated narrative");
    assert.equal(data.calls.some(item => item.stage === "repair"), false);
  });

  test(`${count <= 8 ? "short" : "long"} new analysis sends concrete detail and four independent advice requirements without changing calls or models`, async () => {
    const data = fixture(count);
    data.sentences[0].text = "原片明确说：这款产品容量为128GB，适合需要离线存储的用户。";
    data.options.transcript = data.sentences.map(item => item.text).join("");
    const { report, segments } = await analyzeVideoBreakdown(data.options);
    const contexts = data.calls.filter(item => item.stage === "context");
    const synthesis = data.calls.filter(item => item.stage === "synthesis");
    assert.deepEqual(data.calls.map(item => [item.stage, item.model]), count <= 8
      ? [["visual", "qwen3-vl-plus"], ["planning", "qwen3.8-flash"], ["context", "qwen3.8-flash"]]
      : [["visual", "qwen3-vl-plus"], ["visual", "qwen3-vl-plus"], ["planning", "qwen3.8-flash"],
        ["context", "qwen3.8-flash"], ["context", "qwen3.8-flash"], ["context", "qwen3.8-flash"], ["synthesis", "qwen3.8-flash"]]);
    assert.equal(contexts.length, count <= 8 ? 1 : 3);
    assert.equal(synthesis.length, count <= 8 ? 0 : 1);
    for (const { prompt } of contexts) {
      assert.match(prompt, /summary必须保留具体文案与产品信息/u);
      assert.match(prompt, /关键原句或信息点/u);
      assert.match(prompt, /产品、参数、数字、对比对象与适用条件/u);
      assert.match(prompt, /非产品视频围绕真实人物、话题或事件分析，不强套带货/u);
      assert.match(prompt, /purpose说明这段具体改变了观众的哪种认识、疑问或观看动机/u);
      assert.match(prompt, /如何服务全片内核/u);
      assert.match(prompt, /不重复summary/u);
      assert.ok(prompt.includes(data.sentences[0].text), "concrete ASR evidence must stay in every context batch");
    }
    const overallPrompt = count <= 8 ? contexts[0].prompt : synthesis[0].prompt;
    assert.match(overallPrompt, /四类建议必须各自成组/u);
    assert.match(overallPrompt, /mustKeep写.*为什么删掉会破坏内容成立/u);
    assert.match(overallPrompt, /replaceable写.*仍须保持的信息或证据关系/u);
    assert.match(overallPrompt, /bonus写.*明确这是改编建议，不冒充原片已有素材/u);
    assert.match(overallPrompt, /avoid写.*为什么会破坏内核或形成不受证据支持的承诺/u);
    assert.match(overallPrompt, /没有有依据的建议时保留空数组/u);
    assert.match(overallPrompt, /不保证复刻会爆款/u);
    assert.ok(overallPrompt.includes(data.sentences[0].text));
    assert.equal(report.reportStatus, "complete");
    assert.deepEqual(report.sectionAnalyses, data.sections.map(data.detail), "quality instructions must not rewrite validated response text");
    assert.deepEqual(report.replication, data.overall().replication);
    assert.equal(segments[0].purpose, data.detail(data.sections[0]).purpose);
  });
}

for (const count of [3, 21]) {
  test(`${count <= 8 ? "short" : "long"} clip lawful out-of-order detail responses normalize by section ID without repairs or lost content`, async () => {
    const data = fixture(count);
    const originalDetails = new Map();
    const requestModel = async options => {
      const value = JSON.parse(await data.requestModel(options));
      if (options.stage === "context") {
        value.sectionAnalyses.forEach(detail => {
          detail.purpose = `${detail.sectionId}：${detail.purpose.repeat(40)}`;
          detail.transition.whyNow = `${detail.sectionId}：${detail.transition.whyNow}`;
          originalDetails.set(detail.sectionId, structuredClone(detail));
        });
        value.sectionAnalyses.reverse();
      }
      return JSON.stringify(value);
    };
    const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel });
    assert.deepEqual(report.sectionAnalyses.map(item => item.sectionId), data.sections.map(item => item.id));
    assert.deepEqual(report.sectionAnalyses, data.sections.map(section => originalDetails.get(section.id)));
    assert.equal(data.calls.some(item => item.stage === "repair"), false, "a valid response order must not consume a paid repair");
    assert.equal(data.calls.filter(item => item.stage === "synthesis").length, count <= 8 ? 0 : 1);
    for (const segment of segments) {
      assert.equal(segment.purpose, originalDetails.get(segment.id).purpose);
      assert.deepEqual(segment.evidence, originalDetails.get(segment.id).evidence);
      assert.deepEqual(segment.transition, originalDetails.get(segment.id).transition);
    }
  });
}

test("silent videos use measured local boundaries and explicit no-speech evidence, not invented transcript", async () => {
  const data = fixture(3, { silent: true });
  const { report, segments } = await analyzeVideoBreakdown(data.options);
  assert.deepEqual(report.coverage.sentenceIds, []);
  assert.deepEqual(report.overview.hookEvidence, []);
  assert.match(report.overview.hookEvidenceAbsenceReason, /没有可核对/);
  assert.equal(segments[0].boundarySource, "local-visual+semantic-model");
});

test("visual and context each receive one targeted schema repair instead of sharing a single exhausted repair", async () => {
  const data = fixture(3);
  let repairs = 0;
  const requestModel = async options => {
    if (options.stage === "visual") return "{incomplete";
    if (options.stage === "repair") {
      repairs += 1;
      return data.requestModel(options);
    }
    if (options.stage === "context") return "{also-incomplete";
    return data.requestModel(options);
  };
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel });
  assert.equal(repairs, 2);
  assert.equal(report.reportStatus, "complete");
  assert.equal(segments.length, 3);
  assert.equal(report.visualEvidence.length, 3);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.equal(report.completeness?.issues?.length || 0, 0, "successful repair must not leave stale missing-field diagnostics");
});

test("targeted repairs are bounded to one per original stage and four across the complete pipeline", async () => {
  const data = fixture(21);
  const attempts = [];
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage !== "repair" && (options.batchIndex || 0) === 0) return "{invalid-json";
    return data.requestModel(options);
  } });
  const repairs = attempts.filter(item => item.stage === "repair");
  assert.deepEqual(repairs.map(item => item.originalStage), ["visual", "planning", "context", "synthesis"]);
  assert.equal(repairs.length, 4);
  assert.equal(report.reportStatus, "complete");
  assert.equal(report.completeness?.issues?.length || 0, 0);
});

test("a later defective batch cannot consume a second repair for the same stage", async () => {
  const data = fixture(21);
  const attempts = [];
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "visual" || options.stage === "context") return "{invalid-json";
    return data.requestModel(options);
  } });
  assert.deepEqual(attempts.filter(item => item.stage === "repair").map(item => item.originalStage), ["visual", "context"]);
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.visualEvidence.length, 12, "first visual batch is recovered, later invalid batch stays absent");
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.equal(segments[8].summary, undefined, "later invalid context is not replaced with a template");
});

test("missing emotion and conversion fields trigger a bounded repair and successful repair removes their old issues", async () => {
  const data = fixture(3);
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") for (const key of ["emotionStages", "emotionAbsenceReason", "conversionStages", "conversionAbsenceReason"]) delete value.overview[key];
    return JSON.stringify(value);
  } });
  assert.equal(data.calls.filter(item => item.stage === "repair" && item.originalStage === "context").length, 1);
  assert.equal(report.reportStatus, "complete");
  assert.equal(report.overview.emotionAbsenceReason, data.overall().overview.emotionAbsenceReason);
  assert.equal(report.overview.conversionAbsenceReason, data.overall().overview.conversionAbsenceReason);
  assert.equal(report.completeness?.issues?.length || 0, 0, "fixed omissions must not leave stale partial metadata");
});

test("genuine absence with an explicit reason does not trigger a paid repair", async () => {
  const data = fixture(3);
  const { report } = await analyzeVideoBreakdown(data.options);
  assert.deepEqual(report.overview.emotionStages, []);
  assert.deepEqual(report.overview.conversionStages, []);
  assert.ok(report.overview.emotionAbsenceReason && report.overview.conversionAbsenceReason);
  assert.equal(report.reportStatus, "complete");
  assert.equal(data.calls.some(item => item.stage === "repair"), false);
});

test("a stage's missing description can be repaired using its existing explicit section references", async () => {
  const data = fixture(3);
  const originalLabel = "原片开头的真实疑问";
  const stage = { label: originalLabel, description: "原片问题引发观众的好奇，随后演示回应疑问。", sectionIds: ["section-1"] };
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "context") {
      value.overview.emotionStages = [structuredClone(stage)];
      value.overview.emotionAbsenceReason = "";
      if (options.stage === "context") delete value.overview.emotionStages[0].description;
      else value.overview.emotionStages[0].label = "repair不应覆盖已有效阶段名称";
    }
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "complete");
  assert.deepEqual(report.overview.emotionStages, [stage]);
  assert.equal(data.calls.filter(item => item.stage === "repair").length, 1);
});

test("repairing another field preserves verified empty mechanisms with absence reasons and valid empty advice lists", async () => {
  const data = fixture(3);
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") delete value.overview.hook;
    else if (options.stage === "repair") {
      value.overview.emotionStages = [{ label: "不能替换原合法空机制", description: "repair不应重写不在缺项中的内容", sectionIds: ["section-1"] }];
      value.overview.conversionStages = [{ label: "不能替换原合法空机制", description: "repair不应重写不在缺项中的内容", sectionIds: ["section-3"] }];
      value.replication.bonus = ["repair不应追加原已完整的空列表"];
    }
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "complete");
  assert.equal(report.overview.hook, data.overall().overview.hook);
  assert.deepEqual(report.overview.emotionStages, []);
  assert.deepEqual(report.overview.conversionStages, []);
  assert.equal(report.overview.emotionAbsenceReason, data.overall().overview.emotionAbsenceReason);
  assert.equal(report.overview.conversionAbsenceReason, data.overall().overview.conversionAbsenceReason);
  assert.deepEqual(report.replication.bonus, []);
});

test("an ineffective repair cannot replace already validated original overview, detailed analysis or long advice", async () => {
  const data = fixture(3);
  const originalSummary = "原始响应中已核验的完整摘要。".repeat(30);
  const originalAdvice = "原始响应中完整保留的复用建议。".repeat(30);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") {
      value.sectionAnalyses[0].summary = originalSummary;
      value.replication.mustKeep = [originalAdvice];
      delete value.overview.emotionStages;
      delete value.overview.emotionAbsenceReason;
    } else if (options.stage === "repair") {
      value.overview.coreKernel = "修复响应试图覆盖原有效内核";
      value.sectionAnalyses[0].summary = "修复响应试图抹去完整摘要";
      value.replication.mustKeep = ["修复响应试图覆盖完整建议"];
      delete value.overview.emotionStages;
      delete value.overview.emotionAbsenceReason;
    }
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.overview.coreKernel, data.overall().overview.coreKernel);
  assert.equal(segments[0].summary, originalSummary);
  assert.deepEqual(report.replication.mustKeep, [originalAdvice]);
  assert.equal(data.calls.filter(item => item.stage === "repair").length, 1);
});

test("visual array wrappers, structured subject descriptions and evidenceRefs adapt without inventing facts or calling repair", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "visual") {
      value.frames.forEach(frame => { frame.subjects = [{ type: "人物", description: "穿灰色上衣的人物" }]; });
      return JSON.stringify([value]);
    }
    if (options.stage === "context") value.sectionAnalyses.forEach(detail => {
      detail.evidenceRefs = detail.evidence;
      delete detail.evidence;
    });
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "complete");
  assert.deepEqual(report.visualEvidence[0].subjects, ["穿灰色上衣的人物"]);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.deepEqual(report.sectionAnalyses[0].evidence, data.detail(data.sections[0]).evidence);
  assert.equal(data.calls.some(item => item.stage === "repair"), false, "deterministic structure compatibility is local and free");
});

test("evidenceRefs aliases cannot legitimize foreign evidence or invent local IDs", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "context") {
      value.sectionAnalyses[0].evidenceRefs = { sentenceIds: ["sentence-1"], shotIds: ["invented-shot"] };
      delete value.sectionAnalyses[0].evidence;
      value.sectionAnalyses[0].summary = "外来画面不能证明本段出现火箭爆炸";
    }
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(segments[0].summary, undefined);
  assert.equal(segments[0].purpose, undefined);
  assert.deepEqual(report.sectionAnalyses[0].evidence.shotIds, []);
  assert.equal(segments[1].summary, data.detail(data.sections[1]).summary);
});

test("429 context transport failure is not retried and retains bounded code and HTTP status without leaking provider text", async () => {
  const data = fixture(3);
  const privateProviderText = "test-only-provider-message-with-secret-sentinel";
  const attempts = [];
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "context") throw Object.assign(new Error(privateProviderText), { code: "RATE_LIMITED", status: 429 });
    return data.requestModel(options);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(attempts.filter(item => item.stage === "context").length, 1);
  assert.equal(attempts.some(item => item.stage === "repair"), false);
  const diagnostic = report.completeness.issues.find(item => item.path === "context.batch-1" && item.code === "batch_unavailable");
  assert.equal(diagnostic.errorCode, "RATE_LIMITED");
  assert.equal(diagnostic.httpStatus, 429);
  assert.equal(JSON.stringify(report).includes(privateProviderText), false);
});

test("an unsafe model plan gets one repair then preserves real evidence without accepting invented seconds or fabricated semantic conclusions", async () => {
  const data = fixture(3);
  let repairs = 0;
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    if (options.stage === "planning" || options.stage === "repair") {
      if (options.stage === "repair") repairs += 1;
      return JSON.stringify({ sections: [{ id: "invented", title: "不实时间", tag: "内容", start: 0, end: 15 }] });
    }
    return data.requestModel(options);
  } });
  assert.equal(repairs, 1);
  assert.equal(report.reportStatus, "partial");
  assert.equal(segments.length, 1);
  assert.equal(segments[0].title, "原片证据");
  assert.equal(segments[0].boundarySource, "local-evidence-envelope");
  assert.deepEqual([segments[0].start, segments[0].end], [0, data.duration]);
  assert.equal(report.visualEvidence.length, 3);
  assert.equal(report.overview?.coreKernel, undefined);
  assert.ok(report.completeness.issues.some(item => item.code === "planning_unavailable"));
  assert.equal(data.calls.some(item => item.stage === "context" || item.stage === "synthesis"), false);
});

test("ASR-only evidence survives unsafe planning when no visual analysis returned, without inventing overview or stage details", async () => {
  const data = fixture(3);
  const attempts = [];
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "visual") throw new Error("visual timeout");
    return JSON.stringify({ sections: [{ id: "invented", title: "invalid", start: 3, end: 15 }] });
  } });
  assert.equal(report.reportStatus, "partial");
  assert.deepEqual(segments[0].sentenceIds, data.sentences.map(item => item.id));
  assert.equal(report.visualEvidence.length, 0);
  assert.equal(report.overview?.hook, undefined);
  assert.deepEqual(attempts.map(item => item.stage), ["visual", "planning", "repair"]);
});

test("total model outage cannot be converted into a successful report and failed requests are not retried", async () => {
  const data = fixture(3);
  let calls = 0;
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async () => { calls += 1; throw new Error("network unavailable"); } }), /network unavailable/);
  assert.equal(calls, 2, "visual failure is isolated, but failed semantic planning still blocks; neither stage is retried");
});

test("a silent video whose entire visual analysis failed stops before a planner can invent semantic titles from metadata", async () => {
  const data = fixture(21, { silent: true });
  const attempts = [];
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "visual" || options.stage === "repair") return "{incomplete";
    return data.requestModel(options);
  } }), error => error.code === "BREAKDOWN_EVIDENCE_UNAVAILABLE");
  assert.deepEqual(attempts.map(item => item.stage), ["visual", "repair", "visual"]);
  assert.equal(attempts.some(item => item.stage === "planning"), false);
});

test("frame presence or a visual-purpose placeholder alone is not usable evidence for a silent video's planner", async () => {
  const data = fixture(3, { silent: true });
  const attempts = [];
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (logicalStage(options) === "visual") return JSON.stringify({ frames: options.attachments.map(item => ({ id: item.id,
      visualPurpose: "观察视频内容", subjects: [], actions: [], visibleText: [], uncertainties: [],
    })) });
    return data.requestModel(options);
  } }), error => error.code === "BREAKDOWN_EVIDENCE_UNAVAILABLE");
  assert.deepEqual(attempts.map(item => item.stage), ["visual"]);
});

test("missing optional subjects preserve scene, overview and all other valid results without a paid repair", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "visual") delete value.frames[0].subjects;
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.completeness.status, "partial");
  assert.equal(report.visualEvidence[0].scene, "室内演示画面");
  assert.deepEqual(report.visualEvidence[0].subjects, []);
  assert.deepEqual(report.visualEvidence[1].subjects, ["人物"]);
  assert.equal(report.overview.coreKernel, data.overall().overview.coreKernel);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.ok(report.completeness.issues.some(item => item.path === "visualEvidence.shot-1.subjects"));
  assert.equal(data.calls.some(item => item.stage === "repair"), false);
});

test("wrong visual list types and individual malformed items preserve all valid scalar text and list items", async () => {
  const data = fixture(1);
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "visual") {
      value.frames[0].subjects = { subject: "invalid object" };
      value.frames[0].actions = [null, "真实的可见姿态", 42];
    }
    return JSON.stringify(value);
  } });
  assert.deepEqual(report.visualEvidence[0].subjects, []);
  assert.deepEqual(report.visualEvidence[0].actions, ["真实的可见姿态"]);
  assert.equal(report.visualEvidence[0].visualPurpose, "展示物品");
  assert.equal(report.reportStatus, "partial");
});

test("one missing context field, missing section and missing overview field cannot hide the remaining real analysis", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "context") {
      delete value.sectionAnalyses[0].purpose;
      delete value.sectionAnalyses[0].transition.pacing;
      value.sectionAnalyses.splice(1, 1);
      delete value.overview.hook;
    }
    return JSON.stringify(value);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.overview.coreKernel, data.overall().overview.coreKernel);
  assert.equal(report.overview.hook, undefined);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.equal(segments[0].purpose, undefined);
  assert.equal(segments[0].transition.whyNow, data.detail(data.sections[0]).transition.whyNow);
  assert.equal(segments[1].summary, undefined);
  assert.equal(segments[2].purpose, data.detail(data.sections[2]).purpose);
  assert.equal(data.calls.filter(item => item.stage === "repair").length, 1);
});

test("a visual batch that remains malformed after the only repair does not discard a later valid batch", async () => {
  const data = fixture(21);
  const attempts = [];
  const { report } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "repair" || options.stage === "visual" && options.batchIndex === 0) return "{invalid-json";
    return data.requestModel(options);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.deepEqual(report.visualEvidence.map(item => item.id), data.frames.slice(12).map(item => item.id));
  assert.equal(report.sectionAnalyses.length, 21);
  assert.equal(report.overview.coreKernel, data.overall().overview.coreKernel);
  assert.equal(attempts.filter(item => item.stage === "repair").length, 1);
  assert.ok(report.completeness.issues.some(item => item.path === "visual.batch-1"));
});

test("one context network failure preserves later context batches and synthesis without retrying the failed batch", async () => {
  const data = fixture(21);
  const attempts = [];
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "context" && options.batchIndex === 0) throw new Error("provider timeout");
    return data.requestModel(options);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(segments[0].summary, undefined);
  assert.equal(segments[8].summary, data.detail(data.sections[8]).summary);
  assert.equal(segments[20].purpose, data.detail(data.sections[20]).purpose);
  assert.equal(report.overview.coreKernel, data.overall().overview.coreKernel);
  assert.deepEqual(attempts.filter(item => item.stage === "context").map(item => item.batchIndex), [0, 1, 2]);
  assert.equal(attempts.some(item => item.stage === "repair"), false, "transport failure is not a schema repair");
});

test("failed synthesis retains completed context details, valid frame evidence and semantic timeline", async () => {
  const data = fixture(21);
  const attempts = [];
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    if (options.stage === "synthesis" || options.stage === "repair") return "{truncated";
    return data.requestModel(options);
  } });
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.overview?.coreKernel, undefined);
  assert.equal(report.visualEvidence.length, 21);
  assert.equal(segments[20].summary, data.detail(data.sections[20]).summary);
  assert.equal(attempts.filter(item => item.stage === "repair").length, 1);
  assert.ok(report.completeness.issues.some(item => item.path === "synthesis"));
});

test("foreign context evidence quarantines that detail only, while harmless duplicates and other sections remain", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (logicalStage(options) === "context") {
      value.sectionAnalyses[0].evidence.shotIds.push("shot-1");
      value.sectionAnalyses[1].evidence.shotIds.push("invented-shot");
      value.sectionAnalyses[1].summary = "不存在的画面展示火箭爆炸。";
    }
    return JSON.stringify(value);
  } });
  assert.deepEqual(report.sectionAnalyses[0].evidence.shotIds, ["shot-1"]);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.equal(segments[1].summary, undefined, "a remaining valid reference must not legitimize a claim attributed to an invented frame");
  assert.equal(segments[1].purpose, undefined);
  assert.deepEqual(segments[1].transition, {}, "quarantined transition has no retained assertions");
  assert.equal(segments[2].purpose, data.detail(data.sections[2]).purpose);
  assert.equal(report.reportStatus, "partial");
  assert.ok(report.completeness.issues.some(item => item.code === "unsupported_detail"));
});

test("a missing optional evidence list does not quarantine detail text when another valid local reference is available", async () => {
  const data = fixture(3);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") delete value.sectionAnalyses[0].evidence.sentenceIds;
    return JSON.stringify(value);
  } });
  assert.deepEqual(report.sectionAnalyses[0].evidence.shotIds, ["shot-1"]);
  assert.equal(segments[0].summary, data.detail(data.sections[0]).summary);
  assert.equal(segments[0].purpose, data.detail(data.sections[0]).purpose);
  assert.equal(report.reportStatus, "complete");
  assert.equal(data.calls.filter(item => item.stage === "repair" && item.originalStage === "context").length, 1);
  assert.equal(report.completeness?.issues?.length || 0, 0, "fixed optional evidence omissions do not retain old partial issues");
});

test("authentication failures remain fatal and do not lead to repair, planning or partial publication", async () => {
  const data = fixture(3);
  let calls = 0;
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async () => {
    calls += 1;
    throw Object.assign(new Error("unauthorized"), { status: 401 });
  } }), error => error.status === 401);
  assert.equal(calls, 1);
});

test("over-capacity model text remains fatal even when other usable evidence could form a partial report", async () => {
  const data = fixture(3);
  const attempts = [];
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    attempts.push(options);
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") value.sectionAnalyses[0].purpose = "长".repeat(64001);
    return JSON.stringify(value);
  } }), error => error.code === "BREAKDOWN_INPUT_TOO_LARGE");
  assert.equal(attempts.some(item => item.stage === "repair"), false);
});

test("late model responses are discarded before another model request or report publication", async () => {
  const data = fixture(3);
  let active = true;
  const requestModel = async options => { const result = await data.requestModel(options); active = false; return result; };
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel, isCurrent: () => active }), error => error.code === "STALE_ANALYSIS");
  assert.equal(data.calls.length, 1);
});

test("only missing measured frames are recaptured, and restored IDs remain mapped to correct sections", async () => {
  const data = fixture(3, { missing: [1] });
  const captures = [];
  const { segments, report } = await analyzeVideoBreakdown({ ...data.options, captureFrames: async shots => {
    captures.push(shots);
    return shots.map(item => ({ ...item, frame: "data:image/jpeg;base64,recovered" }));
  } });
  assert.deepEqual(captures.flat().map(item => item.id), ["shot-2"]);
  assert.equal(segments[1].thumbnail, "data:image/jpeg;base64,recovered");
  assert.equal(report.visualEvidence.find(item => item.id === "shot-2").time, 7.5);
  assert.deepEqual(data.calls.filter(item => item.stage === "visual").map(item => item.attachments.map(frame => frame.id)), [["shot-1", "shot-3"], ["shot-2"]]);
  assert.equal(data.frames[1].frame, undefined, "do not mutate caller evidence");
});

test("missing visual evidence remains explicit when local recovery is unavailable", async () => {
  const data = fixture(3, { missing: [1] });
  const { segments } = await analyzeVideoBreakdown(data.options);
  assert.equal(segments[1].thumbnail, "");
  assert.match(segments[1].evidenceUnavailableReason, /未获得可用画面证据/);
});

test("a semantic turn between sample moments receives its own exact frame, not a neighboring thumbnail", async () => {
  const data = fixture(3);
  data.sentences[0] = { ...data.sentences[0], start: 0, end: 4 };
  data.sentences[1] = { ...data.sentences[1], start: 4, end: 4.2 };
  data.sentences[2] = { ...data.sentences[2], start: 4.2, end: 15 };
  data.plan.sections = data.sections.map((section, index) => ({ id: section.id, title: section.title, tag: "内容", startSentenceIndex: index + 1, endSentenceIndex: index + 1 }));
  data.sections[1].shotIds = ["evidence-section-2"];
  data.sections[2].shotIds = ["shot-2", "shot-3"];
  const captures = [];
  const { segments, report } = await analyzeVideoBreakdown({ ...data.options, captureFrames: async shots => {
    captures.push(...shots);
    return shots.map(item => ({ ...item, frame: "data:image/jpeg;base64,exact" }));
  } });
  assert.equal(captures.length, 1);
  assert.equal(captures[0].time, 4.1);
  assert.equal(captures[0].id, "evidence-section-2");
  assert.equal(segments[1].thumbnail, "data:image/jpeg;base64,exact");
  assert.deepEqual(segments[1].shotIds, ["evidence-section-2"]);
  assert.ok(report.coverage.shotIds.includes("evidence-section-2"));
});

test("local recapture codec failure remains explicit and never substitutes a neighboring frame", async () => {
  const data = fixture(3, { missing: [1] });
  const { segments } = await analyzeVideoBreakdown({ ...data.options, captureFrames: async () => { throw new Error("seek/codec unavailable"); } });
  assert.equal(segments[1].thumbnail, "");
  assert.match(segments[1].evidenceUnavailableReason, /不能确认具体画面动作/);
});

test("one malformed local recovery row cannot discard another correctly restored frame or existing analysis", async () => {
  const data = fixture(3, { missing: [1, 2] });
  const { segments, report } = await analyzeVideoBreakdown({ ...data.options, captureFrames: async () => [
    { id: "wrong-frame-id", frame: "data:image/jpeg;base64,unsupported" },
    { id: "shot-2", frame: "data:image/jpeg;base64,recovered" },
  ] });
  assert.equal(report.reportStatus, "partial");
  assert.equal(segments[1].thumbnail, "data:image/jpeg;base64,recovered");
  assert.equal(segments[2].thumbnail, "");
  assert.equal(segments[2].purpose, data.detail(data.sections[2]).purpose);
  assert.ok(report.completeness.issues.some(item => item.path === "visualRecovery.shot-3"));
  assert.equal(report.visualEvidence.some(item => item.id === "wrong-frame-id"), false);
});

test("long summaries, purposes, and reusable advice survive report validation losslessly", async () => {
  const data = fixture(1);
  const longText = "从整片叙事位置说明真实内容转折。".repeat(200);
  const { report, segments } = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    if (options.stage === "context") {
      const detail = data.detail(data.sections[0]);
      detail.summary = longText;
      detail.purpose = longText;
      const overall = data.overall();
      overall.replication.mustKeep = [longText];
      return JSON.stringify({ ...overall, sectionAnalyses: [detail] });
    }
    return data.requestModel(options);
  } });
  assert.equal(segments[0].purpose, longText);
  assert.equal(report.sectionAnalyses[0].summary, longText);
  assert.equal(report.replication.mustKeep[0], longText);
});

test("oversized evidence fails explicitly before requests instead of slicing away input", async () => {
  const data = fixture(1);
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, transcript: "长".repeat(160001) }), error => error.code === "BREAKDOWN_INPUT_TOO_LARGE");
  assert.equal(data.calls.length, 0);
});

test("serialized complete pipeline output round-trips through the real isolated store without losing long context or evidence", async t => {
  const data = fixture(21);
  const longPurpose = "这一段占整片的作用是承接前段内容，具体转折和后续目的必须完整保留。".repeat(120);
  const result = await analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    const value = JSON.parse(await data.requestModel(options));
    if (options.stage === "context") value.sectionAnalyses.forEach(item => { item.purpose = longPurpose; });
    return JSON.stringify(value);
  } });
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-pipeline-"));
  process.env.YINGYAN_DATA_DIR = directory;
  t.after(() => {
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDirectory;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const store = await import(`../server/store.mjs?breakdown-pipeline=${Date.now()}`);
  const owner = store.createAppUser({ name: "Pipeline roundtrip fixture" });
  const payload = JSON.parse(JSON.stringify({ ownerUserId: owner.id, stableKey: "complete-pipeline-21", sourceName: data.options.sourceName,
    facts: { ...data.options.facts, analysisRunId: data.options.analysisRunId, breakdownInsights: result.report }, segments: result.segments,
    transcript: data.options.transcript, transcriptSegments: data.sentences, analysisStatus: "ready", analysisStage: "ready" }));
  const saved = store.saveVideoBreakdownRecord(payload);
  const readBack = store.getVideoBreakdownRecord(saved.id, owner.id);
  assert.deepEqual(readBack.facts.breakdownInsights, result.report);
  assert.equal(readBack.segments.length, 21);
  assert.equal(readBack.segments[0].purpose, longPurpose);
  assert.deepEqual(readBack.segments[20].shotIds, ["shot-21"]);
  assert.equal(readBack.facts.breakdownInsights.sectionAnalyses[20].transition.toNext, data.detail(data.sections[20]).transition.toNext);
  assert.equal(readBack.facts.breakdownInsights.visualEvidence.at(-1).id, "shot-21");
  assert.equal(store.storageInfo.dataDirectory, directory, "must use explicit isolated data directory");
  assert.ok(fs.existsSync(store.storageInfo.databasePath));
});

test("coverage-first local boundary selection retains middle/end windows when strong cuts cluster near the start", () => {
  const samples = Array.from({ length: 1201 }, (_, index) => ({ time: index / 2, difference: index < 200 ? .9 : 0 }));
  const cuts = [0, ...Array.from({ length: 300 }, (_, index) => index / 3 + .1), 600];
  const boundaries = breakdownEvidenceBoundaries(cuts, samples, 600, 120);
  assert.equal(boundaries.length, 121);
  assert.equal(boundaries[0], 0);
  assert.equal(boundaries.at(-1), 600);
  assert.ok(boundaries.includes(300));
  assert.ok(boundaries.includes(595));
  assert.ok(boundaries.every((time, index) => index === 0 || time > boundaries[index - 1]));
});

test("local scan uses an independent decoder, covers continuous clips, performs no network calls, and releases resources", async t => {
  const saved = { document: globalThis.document, fetch: globalThis.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const decoders = [];
  const revoked = [];
  class Decoder extends EventTarget {
    duration = 16; videoWidth = 1920; videoHeight = 1080; readyState = 0; time = 0;
    get currentTime() { return this.time; }
    set currentTime(value) { this.time = value; queueMicrotask(() => this.dispatchEvent(new Event("seeked"))); }
    load() { if (!this.src) return; queueMicrotask(() => { this.readyState = 2; this.dispatchEvent(new Event("loadedmetadata")); this.dispatchEvent(new Event("loadeddata")); }); }
    pause() { this.paused = true; }
    removeAttribute(name) { if (name === "src") this.src = ""; }
  }
  globalThis.document = { createElement(tag) {
    if (tag === "video") { const video = new Decoder(); decoders.push(video); return video; }
    const canvas = { width: 1, height: 1, toDataURL: () => "data:image/jpeg;base64,measured", getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(canvas.width * canvas.height * 4) }) }) };
    return canvas;
  } };
  globalThis.fetch = () => { throw new Error("local scan must never access a network"); };
  URL.createObjectURL = () => "blob:independent-decoder";
  URL.revokeObjectURL = url => revoked.push(url);
  t.after(() => { for (const [name, value] of [["document", saved.document], ["fetch", saved.fetch]]) { if (value === undefined) delete globalThis[name]; else globalThis[name] = value; } URL.createObjectURL = saved.create; URL.revokeObjectURL = saved.revoke; });
  const events = [];
  const { shots, source } = await scanBreakdownEvidence(new File(["video"], "continuous.mp4", { type: "video/mp4" }), { onProgress: event => events.push(event) });
  assert.equal(decoders.length, 1);
  assert.equal(shots.length, 4, "continuous shot still needs whole-video evidence windows");
  assert.deepEqual(shots.map(item => item.time), [2, 6, 10, 14]);
  assert.equal(source.duration, 16);
  assert.equal(decoders[0].src, "");
  assert.deepEqual(revoked, ["blob:independent-decoder"]);
  assert.equal(events.at(-1).progress, 100);
});
