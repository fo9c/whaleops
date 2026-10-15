import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

test("v2 实际 HTTP 存储允许120k以上文案且完整检查深层及第501项隐私字段", { timeout: 15_000 }, async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-http-"));
  const previous = Object.fromEntries(["YINGYAN_DATA_DIR", "YINGYAN_REQUIRE_APP_LICENSE", "YINGYAN_ADMIN_PASSWORD"].map((key) => [key, process.env[key]]));
  const password = crypto.randomBytes(24).toString("hex");
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_REQUIRE_APP_LICENSE = "0";
  process.env.YINGYAN_ADMIN_PASSWORD = password;
  const { handleApi, closeApiResources } = await import(`../server/app.mjs?breakdown-http=${Date.now()}`);
  const api = http.createServer(handleApi);
  context.after(async () => {
    await new Promise((resolve) => api.close(resolve));
    await closeApiResources();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const origin = await listen(api);
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ admin: true, password }) });
  assert.equal(login.status, 200);
  const cookies = login.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  const headers = { "content-type": "application/json", origin, cookie: cookies };
  const post = async (body) => {
    const response = await fetch(origin + "/api/video-breakdown/records", { method: "POST", headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const transcriptSegments = Array.from({ length: 3 }, (_, index) => ({ id: `sentence-${index}`, start: index * 10, end: index * 10 + 5, timeUnit: "s", text: "真实原片句子，保留完整内容。".repeat(3000) }));
  const transcript = transcriptSegments.map((sentence) => sentence.text).join("");
  assert.ok(transcript.length > 120_000 && transcript.length <= 160_000);
  const draft = {
    id: "http-draft", stableKey: "http-video-fixture", sourceName: "fixture.mp4", sourceMimeType: "video/mp4", sourceByteSize: 100,
    analysisStatus: "draft", analysisStage: "analyzing", facts: { duration: 30, analysisRunId: "http-run-1", breakdownInsights: null },
    transcript, transcriptSegments, segments: [],
  };
  const saved = await post(draft);
  assert.equal(saved.status, 201, saved.body.error);
  assert.equal(saved.body.record.transcript, transcript);
  assert.deepEqual(saved.body.record.transcriptSegments, transcriptSegments);
  const reloaded = await fetch(origin + "/api/video-breakdown/records/http-draft", { headers }).then((response) => response.json());
  assert.equal(reloaded.record.transcript, transcript);
  const readyTranscriptSegments = [
    { id: "speech-1", start: 0.2, end: 2, timeUnit: "s", text: "为什么这个问题一直出现？" },
    { id: "speech-2", start: 6, end: 8, timeUnit: "s", text: "接下来展示完整方法。" },
  ];
  const readySegments = [
    { id: "section-1", start: 0, end: 5, title: "问题铺垫", tag: "钩子", sentenceIds: ["speech-1"], shotIds: ["shot-1"], boundarySource: "asr+semantic-model", startSentenceIndex: 1, endSentenceIndex: 1 },
    { id: "section-2", start: 5, end: 10, title: "方法演示", tag: "演示", sentenceIds: ["speech-2"], shotIds: ["shot-2"], boundarySource: "local-visual+semantic-model", startBoundaryId: "shot-2:start", endBoundaryId: "video:end" },
  ];
  const readyReport = {
    schemaVersion: 2,
    reportStatus: "complete",
    analysisRunId: "http-ready-run",
    overview: {
      coreKernel: "以观众熟悉的重复问题引入，再用演示解答。",
      hook: "疑问句直击困惑，促使观众等待后续解释。",
      hookEvidence: [{ quote: "为什么这个问题一直出现？", sentenceIds: ["speech-1"] }],
      emotionStages: [
        { label: "困惑", description: "重复问题引发共鸣。", sectionIds: ["section-1"] },
        { label: "理解", description: "演示将疑问转向解决。", sectionIds: ["section-2"] },
      ],
      conversionStages: [],
      conversionAbsenceReason: "没有观察到购买或其他明确转化引导。",
    },
    narrativeStages: [
      { label: "问题", description: "提出观众困惑。", sectionIds: ["section-1"] },
      { label: "解答", description: "以演示承接问题。", sectionIds: ["section-2"] },
    ],
    replication: {
      mustKeep: ["问题与后续演示的对应关系。"],
      replaceable: ["具体场景可替换。"],
      bonus: [],
      avoid: ["不要补造没有出现的销售数据。"],
    },
    sectionAnalyses: [
      { sectionId: "section-1", summary: "开头提出问题。", purpose: "以观众困惑建立期待，为后续解答创造明确目标。", evidence: { sentenceIds: ["speech-1"], shotIds: ["shot-1"] }, transition: { fromPrevious: "视频开场，无前段。", whyNow: "先建立观看目标。", pacing: "开场快速提出疑问。", toNext: "为方法演示留下解释空间。" } },
      { sectionId: "section-2", summary: "接着展开方法演示。", purpose: "将前段建立的困惑转化为理解，镜头证据与口播互相补充。", evidence: { sentenceIds: ["speech-2"], shotIds: ["shot-2"] }, transition: { fromPrevious: "承接开头提出的困惑。", whyNow: "在观众已理解问题后提供解答。", pacing: "由提问转为具体演示。", toNext: "视频结尾，无后续板块。" } },
    ],
    coverage: { duration: 10, sectionIds: ["section-1", "section-2"], sentenceIds: ["speech-1", "speech-2"], shotIds: ["shot-1", "shot-2"] },
  };
  assert.equal(Object.hasOwn(readyReport.overview, "contentMechanism"), false);
  const ready = await post({
    id: "http-ready-no-content-mechanism",
    stableKey: "http-ready-no-content-mechanism",
    sourceName: "ready.mp4",
    sourceMimeType: "video/mp4",
    sourceByteSize: 200,
    analysisStatus: "ready",
    analysisStage: "ready",
    facts: { duration: 10, analysisRunId: "http-ready-run", breakdownInsights: readyReport },
    transcript: readyTranscriptSegments.map((sentence) => sentence.text).join(""),
    transcriptSegments: readyTranscriptSegments,
    segments: readySegments,
  });
  assert.equal(ready.status, 201, ready.body.error);
  assert.equal(ready.body.record.id, "http-ready-no-content-mechanism");
  assert.deepEqual(ready.body.record.facts.breakdownInsights, readyReport);
  const readyReloadedResponse = await fetch(origin + `/api/video-breakdown/records/${encodeURIComponent(ready.body.record.id)}`, { headers });
  assert.equal(readyReloadedResponse.status, 200);
  const readyReloaded = await readyReloadedResponse.json();
  assert.equal(readyReloaded.record.id, ready.body.record.id);
  assert.equal(Object.hasOwn(readyReloaded.record.facts.breakdownInsights.overview, "contentMechanism"), false);
  assert.deepEqual(readyReloaded.record.facts.breakdownInsights, readyReport);
  const beyondFormerSlice = Array.from({ length: 601 }, (_, index) => index === 500 ? { apiKey: "not-a-real-key" } : { detail: "普通证据" });
  const privateArray = await post({ ...draft, id: "private-array", stableKey: "private-array", facts: { ...draft.facts, additionalEvidence: beyondFormerSlice } });
  assert.equal(privateArray.status, 422);
  assert.equal(privateArray.body.code, "BREAKDOWN_PAYLOAD_PRIVATE");
  const deepSecret = Array.from({ length: 10 }).reduce((nested) => ({ nested }), { authorization: "not-a-real-authorization" });
  const privateDeep = await post({ ...draft, id: "private-deep", stableKey: "private-deep", facts: { ...draft.facts, additionalEvidence: deepSecret } });
  assert.equal(privateDeep.status, 422);
  assert.equal(privateDeep.body.code, "BREAKDOWN_PAYLOAD_PRIVATE");
  const inline = await post({ ...draft, id: "inline", stableKey: "inline", facts: { ...draft.facts, additionalEvidence: [{ thumbnail: "data:image/jpeg;base64,not-real-media" }] } });
  assert.equal(inline.status, 422);
  const legacy = await post({ stableKey: "legacy-http", sourceName: "legacy.mp4", facts: { duration: 2 }, transcript: "旧版结果", segments: [] });
  assert.equal(legacy.status, 201);
  const history = await fetch(origin + "/api/video-breakdown/records", { headers }).then((response) => response.json());
  assert.deepEqual(history.records.map((record) => record.stableKey).sort(), ["http-ready-no-content-mechanism", "http-video-fixture", "legacy-http"]);
  // The isolated service never has a provider key and these routes cannot
  // invoke a model or debit the shared wallet.
  const store = await import("../server/store.mjs");
  assert.equal(store.listAuditEvents({ action: "model.text.generate" }).length, 0);
  assert.equal(store.listAuditEvents({ action: "model.audio.transcribe" }).length, 0);
});
