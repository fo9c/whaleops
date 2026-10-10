import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { normalizePartialBreakdownReport, validateBreakdownReport } from "../shared/video-breakdown-report.mjs";
import { extractPromptJson, recoverVideoBreakdownRecord } from "../server/video-breakdown-recovery.mjs";

function fixture() {
  const transcriptSegments = [{ id: "t1", start: .2, end: 4, text: '这个问题中有括号 } ] 和转义 "引号"，都属于真实文案。' }, { id: "t2", start: 5.5, end: 9, text: "接着用可见演示回应问题。" }];
  const sourceShots = Array.from({ length: 4 }, (_, index) => ({ id: `f${index + 1}`, start: index * 2.5, end: (index + 1) * 2.5, time: index * 2.5 + 1.25, boundarySource: "local-measured" }));
  const segments = [{ id: "s1", start: 0, end: 5, title: "真实问题", sentenceIds: ["t1"], shotIds: ["f1", "f2"], boundarySource: "asr+semantic-model" }, { id: "s2", start: 5, end: 10, title: "真实演示", sentenceIds: ["t2"], shotIds: ["f3", "f4"], boundarySource: "asr+semantic-model" }];
  const details = segments.map(section => ({ sectionId: section.id, summary: `可核验的${section.title}摘要`, purpose: `结合全片说明${section.title}作用`, transition: { fromPrevious: "承接真实问题", whyNow: "此时提供具体解释", pacing: "静态帧不能证明连续动作", toNext: "回应下一段或视频结尾" }, evidenceRefs: { sentenceIds: section.sentenceIds, shotIds: section.shotIds } }));
  const overview = { coreKernel: "原归档中有效的内核，不能替换", contentMechanism: ["提问与演示相对应"], hook: "原归档中有效的钩子", hookEvidence: [{ quote: transcriptSegments[0].text, sentenceIds: ["t1"] }], emotionStages: [], emotionAbsenceReason: "没有可核对的明确情绪递进", conversionStages: [], conversionAbsenceReason: "没有明确购买引导" };
  const truth = { schemaVersion: 2, reportStatus: "complete", analysisRunId: "run-current", coverage: { duration: 10, sectionIds: ["s1", "s2"], sentenceIds: ["t1", "t2"], shotIds: sourceShots.map(item => item.id) }, overview,
    narrativeStages: [{ label: "问题与解释", description: "以提问引出演示", sectionIds: ["s1", "s2"] }], replication: { mustKeep: ["原归档中的有效完整建议"], replaceable: [], bonus: [], avoid: [] }, sectionAnalyses: [{ sectionId: "s1" }, { sectionId: "s2" }], visualEvidence: [],
    completeness: { status: "partial", issues: [{ path: "visual.batch-1", code: "batch_unavailable", message: "旧结构未被接收" }, { path: "visual.batch-2", code: "batch_unavailable", message: "旧结构未被接收" }, { path: "context.batch-1", code: "batch_unavailable", message: "旧证据别名未被接收" }] } };
  const report = normalizePartialBreakdownReport(truth, { segments, transcriptSegments });
  const record = { id: "fixture-record", updatedAt: "2026-10-10T08:10:00.000Z", analysisStatus: "ready", analysisStage: "ready", executionState: "inactive", segments, transcriptSegments,
    transcript: transcriptSegments.map(item => item.text).join(""), facts: { duration: 10, analysisRunId: "run-current", analysisStartedAt: "2026-10-10T08:00:00.000Z", breakdownInsights: report } };
  const evidence = { video: { duration: 10, sourceName: "不能用文件名作为证据.mp4" }, sentences: structuredClone(transcriptSegments), shots: structuredClone(sourceShots) };
  const frames = sourceShots.map(item => ({ id: item.id, scene: `第${item.id}处的实际室内画面`, subjects: [{ type: "人物", description: "穿灰衣的人物" }], actions: [], visibleText: [], visualPurpose: "提供可见画面信息", uncertainties: [] }));
  const run = (id, minute, prompt, content) => ({ id, createdAt: `2026-10-10T08:0${minute}:00.000Z`, workflowType: "video-breakdown", parentRecordId: record.id,
    request: { messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] }, response: { choices: [{ message: { content: JSON.stringify(content) } }] } });
  const runs = [run("visual-one", 1, "本批附件ID与位置严格一一对应：" + JSON.stringify(sourceShots.slice(0, 2)), [{ frames: frames.slice(0, 2) }]),
    run("visual-two", 2, "本批附件ID与位置严格一一对应：" + JSON.stringify(sourceShots.slice(2)), frames.slice(2)),
    run("context-one", 3, "本批板块：" + JSON.stringify(segments) + "\n完整证据和前后文：" + JSON.stringify(evidence) + "\n其他文字", { sectionAnalyses: details })];
  return { record, runs, evidence, sourceShots, details, overview, frames, run };
}

const cloneFixtureData = data => structuredClone(Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value !== "function")));

test("balanced evidence extraction preserves quoted brackets and stops at the actual JSON boundary", () => {
  const value = { text: '字符串里有 } ] 和 "转义引号"', nested: [{ x: [1, 2] }] };
  assert.deepEqual(extractPromptJson("之前文字\n完整证据：" + JSON.stringify(value) + "\n不是JSON的后文", "完整证据："), value);
  assert.equal(extractPromptJson("完整证据：{\"broken\":]", "完整证据："), null);
  assert.equal(extractPromptJson("完整证据：没有JSON，稍后是{}", "完整证据："), null);
});

test("free recovery restores array visual batches and evidenceRefs details from this run without touching input or existing text", () => {
  const data = fixture();
  const before = cloneFixtureData(data);
  const result = recoverVideoBreakdownRecord(data);
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "complete");
  assert.equal(result.record.facts.breakdownInsights.visualEvidence.length, 4);
  assert.deepEqual(result.record.facts.breakdownInsights.visualEvidence[0].subjects, ["穿灰衣的人物"]);
  assert.equal(result.record.facts.breakdownInsights.sectionAnalyses[0].summary, data.details[0].summary);
  assert.equal(result.record.segments[1].purpose, data.details[1].purpose);
  assert.equal(result.record.facts.breakdownInsights.overview.coreKernel, data.overview.coreKernel);
  assert.deepEqual(result.sourceShots, data.sourceShots);
  assert.ok(result.recoveredFields >= 8);
  assert.equal(result.pendingOverview, undefined);
  assert.deepEqual(cloneFixtureData(data), before);
  validateBreakdownReport(result.record.facts.breakdownInsights, result.record);
});

test("verified original long text, advice and legitimate empty mechanisms are never replaced by recovered raw text", () => {
  const data = fixture();
  const longSummary = "已经核验并归档的原始长摘要。".repeat(100);
  data.record.facts.breakdownInsights.sectionAnalyses[0].summary = longSummary;
  data.record.facts.breakdownInsights.sectionAnalyses[0].evidence = { sentenceIds: ["t1"], shotIds: ["f1", "f2"] };
  const response = JSON.parse(data.runs[2].response.choices[0].message.content);
  response.overview = { ...data.overview, coreKernel: "不能覆盖原内核", emotionStages: [{ label: "不能替换合法空链路", description: "不能替换合法缺失理由", sectionIds: ["s1"] }] };
  response.replication = { mustKeep: ["不能覆盖原建议"], replaceable: [], bonus: ["不能替换已有效空列表"], avoid: [] };
  data.runs[2].response.choices[0].message.content = JSON.stringify(response);
  const result = recoverVideoBreakdownRecord(data);
  const recovered = result.record.facts.breakdownInsights;
  assert.equal(recovered.sectionAnalyses[0].summary, longSummary);
  assert.equal(recovered.overview.coreKernel, data.overview.coreKernel);
  assert.deepEqual(recovered.overview.emotionStages, []);
  assert.deepEqual(recovered.replication.mustKeep, ["原归档中的有效完整建议"]);
  assert.deepEqual(recovered.replication.bonus, []);
});

test("ten-section archive restores all 48 verified shots across four visual and 8+2 context batches without guessed references", () => {
  const data = fixture();
  const sourceShots = Array.from({ length: 48 }, (_, index) => ({ id: `large-frame-${index + 1}`, start: index * 1.25, end: (index + 1) * 1.25, time: index * 1.25 + .625, boundarySource: "local-measured" }));
  let offset = 0;
  const segments = Array.from({ length: 10 }, (_, index) => {
    const shots = sourceShots.slice(offset, offset + (index < 8 ? 5 : 4));
    offset += shots.length;
    return { id: `large-section-${index + 1}`, title: `实测板块${index + 1}`, start: shots[0].start, end: shots.at(-1).end,
      sentenceIds: [`large-sentence-${index + 1}`], shotIds: shots.map(shot => shot.id), boundarySource: "asr+semantic-model" };
  });
  const transcriptSegments = segments.map((section, index) => ({ id: section.sentenceIds[0], start: section.start + .1, end: section.end - .1, text: `可验证原片口播第${index + 1}条。` }));
  const overview = { ...data.overview, hookEvidence: [{ quote: transcriptSegments[0].text, sentenceIds: [transcriptSegments[0].id] }] };
  const report = { schemaVersion: 2, reportStatus: "complete", analysisRunId: "run-current", coverage: { duration: 60, sectionIds: segments.map(section => section.id), sentenceIds: transcriptSegments.map(sentence => sentence.id), shotIds: sourceShots.map(shot => shot.id) },
    overview, narrativeStages: [{ label: "完整展开", description: "十个可核验板块依次展开", sectionIds: segments.map(section => section.id) }], replication: data.record.facts.breakdownInsights.replication,
    sectionAnalyses: segments.map(section => ({ sectionId: section.id })), visualEvidence: [], completeness: { status: "partial", issues: [
      ...Array.from({ length: 4 }, (_, index) => ({ path: `visual.batch-${index + 1}`, code: "batch_unavailable", message: "旧数组响应不兼容" })),
      ...Array.from({ length: 2 }, (_, index) => ({ path: `context.batch-${index + 1}`, code: "batch_unavailable", message: "旧证据引用别名不兼容" })),
    ] } };
  const record = { ...data.record, segments, transcriptSegments, transcript: transcriptSegments.map(sentence => sentence.text).join(""),
    facts: { ...data.record.facts, duration: 60, breakdownInsights: normalizePartialBreakdownReport(report, { segments, transcriptSegments }) } };
  const evidence = { video: { duration: 60 }, sentences: transcriptSegments, shots: sourceShots };
  const frames = sourceShots.map(shot => ({ id: shot.id, scene: `实测${shot.id}画面`, subjects: [{ description: "真实画面主体" }], actions: [], visibleText: [], visualPurpose: "说明对应原片画面", uncertainties: [] }));
  const details = segments.map(section => ({ sectionId: section.id, summary: `${section.title}实际摘要`, purpose: "说明这一板块在全片中的作用", transition: { fromPrevious: "承接前文", whyNow: "解释当前内容", pacing: "静态帧不能证明连续镜头", toNext: "对应后文或结尾" }, evidenceRefs: { sentenceIds: section.sentenceIds, shotIds: section.shotIds } }));
  const runs = [];
  for (let index = 0; index < 4; index++) {
    const subset = sourceShots.slice(index * 12, (index + 1) * 12);
    runs.push(data.run(`large-visual-${index + 1}`, index + 1, "本批附件ID与位置严格一一对应：" + JSON.stringify(subset), index % 2 ? frames.slice(index * 12, (index + 1) * 12) : [{ frames: frames.slice(index * 12, (index + 1) * 12) }]));
  }
  for (let index = 0; index < 2; index++) {
    const subset = segments.slice(index ? 8 : 0, index ? 10 : 8);
    runs.push(data.run(`large-context-${index + 1}`, index + 5, "本批板块：" + JSON.stringify(subset) + "\n完整证据和前后文：" + JSON.stringify(evidence), { sectionAnalyses: details.filter(detail => subset.some(section => section.id === detail.sectionId)) }));
  }
  const result = recoverVideoBreakdownRecord({ record, runs });
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "complete", JSON.stringify(result.record.facts.breakdownInsights.completeness?.issues));
  assert.equal(result.record.facts.breakdownInsights.visualEvidence.length, 48);
  assert.equal(result.record.facts.breakdownInsights.sectionAnalyses.length, 10);
  assert.deepEqual(result.sourceShots, sourceShots);
  assert.deepEqual(result.record.facts.breakdownInsights.sectionAnalyses.map(detail => detail.evidence.shotIds), segments.map(section => section.shotIds));
  validateBreakdownReport(result.record.facts.breakdownInsights, result.record);
});

test("foreign references remain quarantined while valid other sections and frames recover", () => {
  const data = fixture();
  const response = JSON.parse(data.runs[2].response.choices[0].message.content);
  response.sectionAnalyses[0].evidenceRefs.shotIds.push("foreign-frame");
  response.sectionAnalyses[0].summary = "外来画面不能作为本段事实";
  data.runs[2].response.choices[0].message.content = JSON.stringify(response);
  const result = recoverVideoBreakdownRecord(data);
  const report = result.record.facts.breakdownInsights;
  assert.equal(report.reportStatus, "partial");
  assert.equal(report.sectionAnalyses[0].summary, undefined);
  assert.equal(report.sectionAnalyses[0].purpose, undefined);
  assert.equal(report.sectionAnalyses[1].summary, data.details[1].summary);
  assert.equal(report.visualEvidence.length, 4);
  assert.ok(report.completeness.issues.some(item => item.path === "context.batch-1"));
});

test("absent raw visual lists stay explicitly incomplete rather than becoming verified empty observations", () => {
  const data = fixture();
  const raw = JSON.parse(data.runs[0].response.choices[0].message.content);
  delete raw[0].frames[0].subjects;
  data.runs[0].response.choices[0].message.content = JSON.stringify(raw);
  const result = recoverVideoBreakdownRecord(data);
  const report = result.record.facts.breakdownInsights;
  assert.equal(report.visualEvidence[0].scene, data.frames[0].scene);
  assert.equal(report.reportStatus, "partial");
  assert.ok(report.completeness.issues.some(item => /visualEvidence.*subjects/u.test(item.path)));
});

test("later explicit visual lists resolve only the corresponding earlier list gaps", () => {
  const data = fixture();
  const incomplete = JSON.parse(data.runs[0].response.choices[0].message.content);
  delete incomplete[0].frames[0].subjects;
  delete incomplete[0].frames[1].actions;
  data.runs[0].response.choices[0].message.content = JSON.stringify(incomplete);
  data.runs.push(data.run("visual-list-repair", 4, "本批附件ID与位置严格一一对应：" + JSON.stringify(data.sourceShots.slice(0, 1)), [data.frames[0]]));
  const result = recoverVideoBreakdownRecord(data);
  const report = result.record.facts.breakdownInsights;
  assert.deepEqual(report.visualEvidence[0].subjects, ["穿灰衣的人物"]);
  assert.equal(report.reportStatus, "partial");
  assert.ok(!report.completeness.issues.some(item => /f1.*subjects/u.test(item.path)));
  assert.ok(report.completeness.issues.some(item => /f2.*actions/u.test(item.path)));
  data.runs.push(data.run("visual-list-repair-two", 5, "本批附件ID与位置严格一一对应：" + JSON.stringify(data.sourceShots.slice(1, 2)), [data.frames[1]]));
  const complete = recoverVideoBreakdownRecord(data);
  assert.equal(complete.record.facts.breakdownInsights.reportStatus, "complete");
});

test("empty stage IDs are not guessed and raw overview is only returned as pending model-verification reference", () => {
  const data = fixture();
  delete data.record.facts.breakdownInsights.overview.emotionAbsenceReason;
  const response = JSON.parse(data.runs[2].response.choices[0].message.content);
  response.overview = { ...data.overview, emotionStages: [{ label: "好奇", description: "原返回的情绪说明", sectionIds: [] }], emotionAbsenceReason: "", unknownSecret: "should-not-return" };
  data.runs[2].response.choices[0].message.content = JSON.stringify(response);
  const result = recoverVideoBreakdownRecord(data);
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "partial");
  assert.deepEqual(result.record.facts.breakdownInsights.overview.emotionStages, []);
  assert.deepEqual(result.pendingOverview.emotionStages[0].sectionIds, []);
  assert.equal(result.pendingOverview.unknownSecret, undefined);
  assert.equal(JSON.stringify(result).includes("should-not-return"), false);
});

test("pending overview cannot smuggle arbitrary nested provider data through a recognized scalar or reference field", () => {
  const data = fixture();
  delete data.record.facts.breakdownInsights.overview.emotionAbsenceReason;
  const response = JSON.parse(data.runs[2].response.choices[0].message.content);
  response.overview = { coreKernel: { unknownSecret: "private-nested-value" }, contentMechanism: [{ unknownSecret: "private-list-value" }], hookEvidence: [{ quote: "未核验口播", sentenceIds: [{ unknownSecret: "private-id-value" }] }],
    emotionStages: [{ label: "原返回情绪", description: "尚未有板块引用的说明", sectionIds: [] }, { label: { unknownSecret: "private-label-value" }, description: "非法标量", sectionIds: ["s1"] }] };
  data.runs[2].response.choices[0].message.content = JSON.stringify(response);
  const result = recoverVideoBreakdownRecord(data);
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "partial");
  assert.equal(result.pendingOverview.coreKernel, undefined);
  assert.equal(result.pendingOverview.contentMechanism, undefined);
  assert.deepEqual(result.pendingOverview.hookEvidence, []);
  assert.equal(result.pendingOverview.emotionStages.length, 1);
  assert.deepEqual(result.pendingOverview.emotionStages[0].sectionIds, []);
  assert.equal(JSON.stringify(result).includes("private-"), false);
});

test("time-window, explicit run ID, workflow and parent filters prevent cross-run recovery", () => {
  for (const change of [run => { run.createdAt = "2026-10-10T07:59:59.000Z"; }, run => { run.createdAt = "2026-10-10T08:10:01.000Z"; }, run => { run.analysisRunId = "another-run"; }, run => { run.parentRecordId = "another-record"; }, run => { run.workflowType = "another-workflow"; }]) {
    const data = fixture();
    data.runs.forEach(change);
    const result = recoverVideoBreakdownRecord(data);
    assert.equal(result.recoveredFields, 0);
    assert.deepEqual(result.sourceShots, []);
    assert.ok(result.sourceShotsUnavailableReason);
    assert.equal(result.record, data.record);
  }
});

test("same IDs or filename cannot replace exact ASR text, measured times, duration or complete shot coverage", () => {
  for (const change of [evidence => { evidence.sentences[0].text += "不相同"; }, evidence => { evidence.sentences[0].start += .1; }, evidence => { evidence.video.duration = 11; }, evidence => { evidence.shots.pop(); }, evidence => { evidence.shots[1].id = evidence.shots[0].id; }]) {
    const data = fixture();
    change(data.evidence);
    data.runs[2].request.messages[0].content[0].text = "完整证据：" + JSON.stringify(data.evidence);
    const result = recoverVideoBreakdownRecord(data);
    assert.deepEqual(result.sourceShots, []);
    assert.equal(result.recoveredFields, 0);
  }
});

test("missing source measurements cannot be reconstructed from archive segments or visible frames", () => {
  const data = fixture();
  data.runs = data.runs.slice(0, 2);
  data.record.facts.breakdownInsights.visualEvidence = [{ id: "f1", time: 1.25, scene: "已有画面" }];
  const result = recoverVideoBreakdownRecord(data);
  assert.deepEqual(result.sourceShots, []);
  assert.match(result.sourceShotsUnavailableReason, /不能.*拼造/);
  assert.equal(result.recoveredFields, 0);
});

test("conflicting current-run measurement envelopes fail closed rather than selecting a convenient one", () => {
  const data = fixture();
  const changed = structuredClone(data.evidence);
  changed.shots[0].time += .1;
  data.runs.push(data.run("conflict", 4, "完整证据：" + JSON.stringify(changed), { overview: data.overview }));
  assert.throws(() => recoverVideoBreakdownRecord(data), cause => cause.code === "BREAKDOWN_RECOVERY_EVIDENCE_CONFLICT");
});

test("missing task identity, active execution and unsafe recovery capacity fail explicitly", () => {
  const data = fixture();
  const noRun = cloneFixtureData(data); noRun.record.facts.analysisRunId = "wrong-run";
  assert.throws(() => recoverVideoBreakdownRecord(noRun), cause => cause.code === "BREAKDOWN_RECOVERY_RUN_UNAVAILABLE");
  const active = cloneFixtureData(data); active.record.executionState = "active";
  assert.throws(() => recoverVideoBreakdownRecord(active), cause => cause.code === "BREAKDOWN_RECOVERY_BUSY");
  const excessRuns = { ...data, runs: Array.from({ length: 81 }, () => data.runs[0]) };
  assert.throws(() => recoverVideoBreakdownRecord(excessRuns), cause => cause.code === "BREAKDOWN_RECOVERY_CAPACITY");
  const longPrompt = cloneFixtureData(data); longPrompt.runs[0].request.messages[0].content[0].text = "x".repeat(600001);
  assert.throws(() => recoverVideoBreakdownRecord(longPrompt), cause => cause.code === "BREAKDOWN_RECOVERY_CAPACITY");
});

test("store recovery reads only this parent's current time window and does not persist any recovered result", async context => {
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-recovery-"));
  process.env.YINGYAN_DATA_DIR = directory;
  let database;
  context.after(() => { database?.close(); if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previousDirectory; fs.rmSync(directory, { recursive: true, force: true }); });
  const store = await import(`../server/store.mjs?recovery-fixture=${Date.now()}`);
  const owner = store.createAppUser({ name: "Recovery isolated fixture" });
  const data = fixture();
  const now = Date.now();
  data.record.facts.analysisStartedAt = new Date(now - 10000).toISOString();
  const saved = store.saveVideoBreakdownRecord({ ...data.record, ownerUserId: owner.id, stableKey: "recovery-isolated" });
  database = new DatabaseSync(store.storageInfo.databasePath);
  const insert = (run, index, changes = {}) => {
    const row = { ...run, parentRecordId: saved.id, createdAt: new Date(now - 9000 + index * 1000).toISOString(), ...changes };
    const conversationId = `conversation-${index}`;
    database.prepare("INSERT INTO conversations(id,title,model,created_at,updated_at) VALUES(?,?,?,?,?)").run(conversationId, "隔离模型交换", "mock", row.createdAt, row.createdAt);
    database.prepare("INSERT INTO record_visibility(record_type,record_id,visibility,workflow_type,parent_record_id) VALUES(?,?,?,?,?)").run("conversation", conversationId, "internal", row.workflowType, row.parentRecordId);
    database.prepare("INSERT INTO model_runs(id,conversation_id,model,request_json,parameters_json,response_json,created_at) VALUES(?,?,?,?,?,?,?)").run(`model-${index}`, conversationId, "mock", JSON.stringify(row.request), "{}", JSON.stringify(row.response), row.createdAt);
  };
  data.runs.forEach((run, index) => insert(run, index));
  insert(data.runs[2], 3, { parentRecordId: "another-parent" });
  insert(data.runs[2], 4, { workflowType: "another-workflow" });
  insert(data.runs[2], 5, { createdAt: new Date(now - 20000).toISOString() });
  insert(data.runs[2], 6, { createdAt: new Date(now + 20000).toISOString() });
  const before = database.prepare("SELECT facts_json FROM video_breakdown_records WHERE id=?").get(saved.id).facts_json;
  const result = store.getVideoBreakdownRecovery(saved.id);
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "complete");
  assert.equal(result.record.facts.breakdownInsights.visualEvidence.length, 4);
  assert.deepEqual(result.sourceShots, data.sourceShots);
  assert.equal(database.prepare("SELECT facts_json FROM video_breakdown_records WHERE id=?").get(saved.id).facts_json, before, "recovery is a read-only proposal, not an archive write");
  assert.equal(store.getVideoBreakdownRecovery("missing-record"), null);
});
