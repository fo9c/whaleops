import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { normalizePartialBreakdownReport } from "../shared/video-breakdown-report.mjs";

test("authenticated recovery API returns a shared read-only proposal without models, credits or archive writes, and rejects active/deleted records", async context => {
  const environmentKeys = ["YINGYAN_DATA_DIR", "YINGYAN_PROVIDER_SEED", "YINGYAN_REQUIRE_APP_LICENSE", "YINGYAN_ALLOW_FILE_ORIGIN", "YINGYAN_FILE_ORIGIN_TOKEN"];
  const previousEnvironment = environmentKeys.map(key => process.env[key]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-recovery-api-"));
  process.env.YINGYAN_DATA_DIR = directory;
  process.env.YINGYAN_PROVIDER_SEED = "";
  process.env.YINGYAN_REQUIRE_APP_LICENSE = "0";
  // Synthetic desktop credentials apply only to this isolated temporary API.
  const fixtureToken = "d".repeat(64);
  process.env.YINGYAN_ALLOW_FILE_ORIGIN = "1";
  process.env.YINGYAN_FILE_ORIGIN_TOKEN = fixtureToken;
  const app = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  const database = new DatabaseSync(store.storageInfo.databasePath);
  const api = http.createServer(app.handleApi);
  context.after(async () => {
    if (api.listening) await new Promise(resolve => api.close(resolve));
    await app.closeApiResources();
    database.close();
    environmentKeys.forEach((key, index) => {
      if (previousEnvironment[index] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[index];
    });
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const now = Date.now();
  const segments = [{ id: "section-1", title: "真实内容", start: 0, end: 4, sentenceIds: ["speech-1"], shotIds: ["frame-1"], boundarySource: "asr+semantic-model" }];
  const transcriptSegments = [{ id: "speech-1", text: "这是当前原片可核验的口播。", start: .1, end: 3.9 }];
  const sourceShots = [{ id: "frame-1", start: 0, end: 4, time: 2, boundarySource: "local-measured" }];
  const report = normalizePartialBreakdownReport({ schemaVersion: 2, reportStatus: "complete", analysisRunId: "api-current-run", coverage: { duration: 4, sectionIds: ["section-1"], sentenceIds: ["speech-1"], shotIds: ["frame-1"] },
    overview: { coreKernel: "已有可核验内核", hook: "已有可核验脚本钩子", contentMechanism: ["口播对应当前画面"], hookEvidence: [{ quote: transcriptSegments[0].text, sentenceIds: ["speech-1"] }], emotionStages: [], emotionAbsenceReason: "没有明确的可核验情绪递进", conversionStages: [], conversionAbsenceReason: "没有可核验的购买或关注引导" },
    narrativeStages: [{ label: "完整说明", description: "当前内容依次说明", sectionIds: ["section-1"] }], replication: { mustKeep: ["保留口播与画面的对应关系"], replaceable: [], bonus: [], avoid: [] },
    sectionAnalyses: [{ sectionId: "section-1" }], visualEvidence: [] }, { segments, transcriptSegments });
  const saved = store.saveVideoBreakdownRecord({ id: "api-recover-archive", ownerUserId: "admin", stableKey: "api-recover-archive", analysisStatus: "ready", analysisStage: "ready", segments, transcriptSegments,
    facts: { duration: 4, analysisRunId: "api-current-run", analysisStartedAt: new Date(now - 8000).toISOString(), breakdownInsights: report } });
  const insertRun = (id, milliseconds, prompt, raw) => {
    const createdAt = new Date(now - milliseconds).toISOString();
    const conversationId = `conversation-${id}`;
    database.prepare("INSERT INTO conversations(id,title,model,created_at,updated_at) VALUES(?,?,?,?,?)").run(conversationId, "隔离恢复交换", "mock", createdAt, createdAt);
    database.prepare("INSERT INTO record_visibility(record_type,record_id,visibility,workflow_type,parent_record_id) VALUES(?,?,?,?,?)").run("conversation", conversationId, "internal", "video-breakdown", saved.id);
    database.prepare("INSERT INTO model_runs(id,conversation_id,model,request_json,parameters_json,response_json,created_at) VALUES(?,?,?,?,?,?,?)").run(id, conversationId, "mock", JSON.stringify({ messages: [{ role: "user", content: prompt }] }), "{}", JSON.stringify({ choices: [{ message: { content: JSON.stringify(raw) } }] }), createdAt);
  };
  insertRun("visual", 6000, "本批附件ID与位置严格一一对应：" + JSON.stringify(sourceShots), [{ frames: [{ id: "frame-1", scene: "当前原片可核验的室内画面", subjects: [{ description: "画面中的真实人物" }], actions: [], visibleText: [], visualPurpose: "与当前原片口播对应", uncertainties: [] }] }]);
  insertRun("context", 4000, "本批板块：" + JSON.stringify(segments) + "\n完整证据：" + JSON.stringify({ video: { duration: 4 }, sentences: transcriptSegments, shots: sourceShots }), {
    sectionAnalyses: [{ sectionId: "section-1", summary: "当前板块实际摘要", purpose: "说明当前内容在全片中的作用", transition: { fromPrevious: "从视频开头进入", whyNow: "解释当前可见画面", pacing: "静态帧不能证明连续动作", toNext: "收束至结尾" }, evidenceRefs: { sentenceIds: ["speech-1"], shotIds: ["frame-1"] } }],
  });
  await new Promise((resolve, reject) => { api.once("error", reject); api.listen(0, "127.0.0.1", resolve); });
  const base = `http://127.0.0.1:${api.address().port}`;
  const deviceHeaders = { origin: "null", "x-desktop-origin-token": fixtureToken, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "breakdown-recovery-isolated", "content-type": "application/json" };
  const login = await fetch(base + "/api/auth/login", { method: "POST", headers: deviceHeaders, body: JSON.stringify({ password: "jingyu123" }) });
  assert.equal(login.status, 200);
  const headers = { ...deviceHeaders, "x-session-token": (await login.json()).sessionToken };
  const route = `/api/video-breakdown/records/${saved.id}/recovery`;
  assert.equal((await fetch(base + route)).status, 401);
  const before = database.prepare("SELECT facts_json, segments_json, transcript_segments_json, updated_at FROM video_breakdown_records WHERE id=?").get(saved.id);
  const beforeRuns = database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count;
  const beforeLedger = database.prepare("SELECT * FROM credit_ledger ORDER BY id").all();
  const beforeWallet = database.prepare("SELECT * FROM workspace_credit_account").all();
  const response = await fetch(base + route, { headers });
  assert.equal(response.status, 200, await response.clone().text());
  const recovered = await response.json();
  assert.equal(recovered.record.ownerUserId, "admin", "workspace user reads the shared administrator archive without changing provenance");
  assert.equal(recovered.record.viewerCanDelete, true);
  assert.equal(recovered.record.facts.breakdownInsights.reportStatus, "complete");
  assert.equal(recovered.record.facts.breakdownInsights.visualEvidence.length, 1);
  assert.deepEqual(recovered.sourceShots, sourceShots);
  assert.ok(recovered.recoveredFields > 0);
  assert.deepEqual(database.prepare("SELECT facts_json, segments_json, transcript_segments_json, updated_at FROM video_breakdown_records WHERE id=?").get(saved.id), before);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count, beforeRuns, "reading recovery never initiates or logs a new model call");
  assert.deepEqual(database.prepare("SELECT * FROM credit_ledger ORDER BY id").all(), beforeLedger, "free deterministic recovery leaves billing untouched");
  assert.deepEqual(database.prepare("SELECT * FROM workspace_credit_account").all(), beforeWallet);
  assert.equal((await fetch(base + "/api/video-breakdown/records/missing/recovery", { headers })).status, 404);
  const active = store.saveVideoBreakdownRecord({ id: "active-archive", ownerUserId: "admin", stableKey: "active-archive", analysisStatus: "draft", analysisStage: "analyzing", segments, transcriptSegments,
    facts: { duration: 4, analysisRunId: "active-run", analysisStartedAt: new Date(now - 1000).toISOString(), breakdownInsights: { ...report, analysisRunId: "active-run" } } }, { executionToken: "recovery-isolated-active-token" });
  const busy = await fetch(base + `/api/video-breakdown/records/${active.id}/recovery`, { headers });
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, "BREAKDOWN_RECOVERY_BUSY");
  const abandoned = store.saveVideoBreakdownRecord({ id: "abandoned-archive", ownerUserId: "admin", stableKey: "abandoned-archive", analysisStatus: "draft", analysisStage: "analyzing", segments, transcriptSegments,
    facts: { duration: 4, analysisRunId: "abandoned-run", analysisStartedAt: new Date(now - 600000).toISOString(), breakdownInsights: { ...report, analysisRunId: "abandoned-run" } } });
  database.prepare("UPDATE video_breakdown_records SET updated_at=? WHERE id=?").run(new Date(now - 480000).toISOString(), abandoned.id);
  const beforeAbandoned = database.prepare("SELECT * FROM video_breakdown_records WHERE id=?").get(abandoned.id);
  const abandonedResponse = await fetch(base + `/api/video-breakdown/records/${abandoned.id}/recovery`, { headers });
  assert.equal(abandonedResponse.status, 200);
  assert.ok((await abandonedResponse.json()).sourceShotsUnavailableReason);
  assert.deepEqual(database.prepare("SELECT * FROM video_breakdown_records WHERE id=?").get(abandoned.id), beforeAbandoned,
    "read-only recovery must not reconcile an expired draft, update its time window or rewrite lifecycle state");
  store.deleteVideoBreakdownRecord(saved.id, "admin");
  const deleted = await fetch(base + route, { headers });
  assert.equal(deleted.status, 410);
  assert.equal((await deleted.json()).code, "RECORD_DELETED");
});
