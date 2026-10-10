import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyzeVideoBreakdown } from "../src/video-breakdown-analysis.js";
import { breakdownEvidenceBoundaries, scanBreakdownEvidence } from "../src/shot-recognition.js";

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
    if (options.stage === "visual") return JSON.stringify({ frames: options.attachments.map(item => ({ id: item.id, scene: "室内演示画面", subjects: ["人物"], actions: ["人物手持物品的可见姿态"], visibleText: [], visualPurpose: "展示物品", uncertainties: ["静态画面不能证明动作完整过程"] })) });
    if (options.stage === "planning") return JSON.stringify(plan);
    if (options.stage === "context") return JSON.stringify({ ...(count <= 8 ? overall() : {}), sectionAnalyses: sections.slice(options.batchIndex * 8, options.batchIndex * 8 + 8).map(detail) });
    if (options.stage === "synthesis") return JSON.stringify(overall());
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

test("one targeted schema repair is permitted across the whole run, and no second repair follows", async () => {
  const data = fixture(3);
  let repairs = 0;
  const requestModel = async options => {
    if (options.stage === "visual") return "{incomplete";
    if (options.stage === "repair") {
      repairs += 1;
      return data.requestModel({ ...options, stage: options.originalStage });
    }
    if (options.stage === "context") return JSON.stringify({ ...data.overall(), sectionAnalyses: [] });
    return data.requestModel(options);
  };
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel }), /没有完整覆盖/);
  assert.equal(repairs, 1);
});

test("a malformed model plan gets one repair and never succeeds with local/template fallback", async () => {
  const data = fixture(3);
  let repairs = 0;
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async options => {
    if (options.stage === "planning" || options.stage === "repair") {
      if (options.stage === "repair") repairs += 1;
      return JSON.stringify({ sections: [{ id: "invented", title: "不实时间", tag: "内容", start: 0, end: 15 }] });
    }
    return data.requestModel(options);
  } }), /不得提供模型编写的秒数/);
  assert.equal(repairs, 1);
});

test("network failures are not automatically retried or converted into successful reports", async () => {
  const data = fixture(3);
  let calls = 0;
  await assert.rejects(analyzeVideoBreakdown({ ...data.options, requestModel: async () => { calls += 1; throw new Error("network unavailable"); } }), /network unavailable/);
  assert.equal(calls, 1);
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
  assert.ok(fs.existsSync(path.join(directory, "whaleops.db")), "must use explicit isolated data directory");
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
