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
  assert.deepEqual(history.records.map((record) => record.stableKey).sort(), ["http-video-fixture", "legacy-http"]);
  // The isolated service never has a provider key and these routes cannot
  // invoke a model or debit the shared wallet.
  const store = await import("../server/store.mjs");
  assert.equal(store.listAuditEvents({ action: "model.text.generate" }).length, 0);
  assert.equal(store.listAuditEvents({ action: "model.audio.transcribe" }).length, 0);
});
