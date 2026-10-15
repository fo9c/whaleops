import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  BREAKDOWN_ARCHIVE_RESTORE_CODES,
  rebuildInterruptedVideoBreakdownArchive,
} from "../server/video-breakdown-recovery.mjs";
import { validateBreakdownReport } from "../shared/video-breakdown-report.mjs";

const INTERRUPTED = "BREAKDOWN_ANALYSIS_INTERRUPTED";

function archiveFixture({
  id = "archive-record",
  runId = "archive-run",
  startedAt = "2026-10-10T08:00:00.000Z",
  updatedAt = "2026-10-10T08:10:00.000Z",
} = {}) {
  const transcriptSegments = [{
    id: "sentence-1",
    start: 0.2,
    end: 3.8,
    text: "这是当前原片中可以逐字核验的真实口播。",
  }];
  const shots = [{
    id: "shot-1",
    start: 0,
    end: 4,
    time: 2,
    boundarySource: "local-measured",
    hasFrame: true,
  }];
  const visualEvidence = [{
    id: "shot-1",
    time: 2,
    scene: "人物在明亮室内正对镜头讲解",
    subjects: ["穿深色上衣的人物"],
    actions: ["面向镜头讲解"],
    visibleText: ["画面字幕与口播一致"],
    visualPurpose: "为开场口播提供可核验画面信息",
    uncertainties: ["单帧不能证明连续动作"],
  }];
  const evidence = {
    video: { duration: 4, width: 1080, height: 1920 },
    sentences: transcriptSegments,
    shots,
    visualEvidence,
    analysisIssues: [],
  };
  const planResponse = {
    sections: [{
      id: "section-1",
      title: "真实开场说明",
      tag: "钩子",
      startBoundaryId: "video:start",
      endBoundaryId: "video:end",
    }],
  };
  const segments = [{
    id: "section-1",
    start: 0,
    end: 4,
    title: "真实开场说明",
    tag: "钩子",
    sentenceIds: ["sentence-1"],
    shotIds: ["shot-1"],
    startBoundaryId: "video:start",
    endBoundaryId: "video:end",
    boundarySource: "local-visual+semantic-model",
    representativeFrameTime: 2,
    evidenceUnavailableReason: "",
  }];
  const contextResponse = {
    overview: {
      coreKernel: "用可核验的真实问题直接建立观看目标。",
      hook: "开场口播直接告诉观众接下来会看到什么。",
      hookEvidence: [{ quote: "这是当前原片中可以逐字核验的真实口播。", sentenceIds: ["sentence-1"] }],
      emotionStages: [],
      emotionAbsenceReason: "没有观察到可验证的情绪递进。",
      conversionStages: [],
      conversionAbsenceReason: "没有观察到购买、关注或其他明确转化引导。",
    },
    narrativeStages: [{
      label: "开场说明",
      description: "用真实口播和对应画面完成单段说明。",
      sectionIds: ["section-1"],
    }],
    replication: {
      mustKeep: ["保留口播与原片画面的可核验对应关系。"],
      replaceable: ["可替换人物和室内布景。"],
      bonus: [],
      avoid: ["不要补造原片中没有的数据或连续动作。"],
    },
    sectionAnalyses: [{
      sectionId: "section-1",
      summary: "开场由人物直接讲出一句可核验的说明。",
      purpose: "让观众立即理解本段内容的信息重心。",
      transition: {
        fromPrevious: "视频开场，没有前一段。",
        whyNow: "需要首先建立明确的观看目标。",
        pacing: "单段信息集中，节奏直接。",
        toNext: "视频在完成说明后结束。",
      },
      evidence: { sentenceIds: ["sentence-1"], shotIds: ["shot-1"] },
    }],
  };
  const record = {
    id,
    ownerUserId: "admin",
    stableKey: id,
    sourceName: "fixture.mp4",
    sourceMimeType: "video/mp4",
    sourceByteSize: 1024,
    facts: {
      duration: 4,
      width: 1080,
      height: 1920,
      analysisRunId: runId,
      analysisStartedAt: startedAt,
      breakdownInsights: null,
    },
    transcript: transcriptSegments.map((item) => item.text).join(""),
    transcriptSegments,
    segments: [],
    analysisStatus: "failed",
    analysisStage: "failed",
    analysisErrorCode: INTERRUPTED,
    analysisErrorMessage: "隔离测试中断",
    executionState: "interrupted",
    updatedAt,
  };
  const run = (suffix, minute, prompt, response) => ({
    id: `${id}-${suffix}`,
    createdAt: `2026-10-10T08:0${minute}:00.000Z`,
    workflowType: "video-breakdown",
    parentRecordId: id,
    analysisRunId: runId,
    request: { messages: [{ role: "user", content: prompt }] },
    response: { choices: [{ message: { content: JSON.stringify(response) } }] },
  });
  const runs = [
    run("visual", 1, "本批附件ID与位置严格一一对应：" + JSON.stringify(shots), [{ frames: visualEvidence }]),
    run("plan", 2, "完整证据：" + JSON.stringify(evidence), planResponse),
    run("context", 3, "完整结构：" + JSON.stringify(segments) + "\n完整证据和前后文：" + JSON.stringify(evidence), contextResponse),
  ];
  return { record, runs, evidence, shots, visualEvidence, planResponse, segments, contextResponse };
}

const clone = (value) => structuredClone(value);
const throwsCode = (code) => (cause) => cause?.code === code;

test("archive restore rebuilds one complete report only from exact archived evidence", () => {
  const fixture = archiveFixture();
  const before = clone(fixture);
  const result = rebuildInterruptedVideoBreakdownArchive({
    record: fixture.record,
    runs: fixture.runs,
    analysisRunId: fixture.record.facts.analysisRunId,
  });
  assert.equal(result.record.analysisStatus, "ready");
  assert.equal(result.record.analysisStage, "ready");
  assert.equal(result.record.facts.breakdownInsights.reportStatus, "complete");
  assert.equal(result.record.facts.breakdownInsights.completeness, undefined);
  assert.deepEqual(result.record.facts.breakdownInsights.coverage, {
    duration: 4,
    sectionIds: ["section-1"],
    sentenceIds: ["sentence-1"],
    shotIds: ["shot-1"],
  });
  const { sectionId: _sectionId, ...restoredDetail } = fixture.contextResponse.sectionAnalyses[0];
  assert.deepEqual(result.record.segments, fixture.segments.map((segment) => ({
    ...segment,
    ...restoredDetail,
  })));
  assert.equal(result.exchangeCount, 3);
  assert.ok(result.recoveredFields > 0);
  validateBreakdownReport(result.record.facts.breakdownInsights, result.record);
  assert.deepEqual(fixture, before, "pure recovery must not mutate archived input");
});

test("archive restore rejects wrong ASR, conflicting shots or plans, and missing evidence", () => {
  {
    const fixture = archiveFixture();
    fixture.record.transcriptSegments[0].text = "与归档不同的口播";
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: fixture.runs, analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable));
  }
  {
    const fixture = archiveFixture();
    const conflicting = clone(fixture.runs[0]);
    conflicting.id += "-conflict";
    conflicting.createdAt = "2026-10-10T08:01:30.000Z";
    const metadata = clone(fixture.shots);
    metadata[0].time = 1.5;
    conflicting.request.messages[0].content = "本批附件ID与位置严格一一对应：" + JSON.stringify(metadata);
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: [...fixture.runs, conflicting], analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict));
  }
  {
    const fixture = archiveFixture();
    const conflicting = clone(fixture.runs[1]);
    conflicting.id += "-conflict";
    conflicting.createdAt = "2026-10-10T08:02:30.000Z";
    conflicting.response.choices[0].message.content = JSON.stringify({
      sections: [{ ...fixture.planResponse.sections[0], title: "冲突的规划标题" }],
    });
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: [...fixture.runs, conflicting], analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict));
  }
  {
    const fixture = archiveFixture();
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: fixture.runs.filter((run) => !run.id.endsWith("-visual")), analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable));
  }
  {
    const fixture = archiveFixture();
    const incomplete = clone(fixture.runs);
    incomplete[2].response.choices[0].message.content = JSON.stringify({ sectionAnalyses: fixture.contextResponse.sectionAnalyses });
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: incomplete, analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.incomplete));
  }
});

test("archive restore quarantines foreign parent, time and explicit run evidence", () => {
  const changes = [
    (run) => { run.parentRecordId = "foreign-parent"; },
    (run) => { run.createdAt = "2026-10-10T07:59:59.000Z"; },
    (run) => { run.createdAt = "2026-10-10T08:10:01.000Z"; },
    (run) => { run.analysisRunId = "foreign-run"; },
  ];
  for (const change of changes) {
    const fixture = archiveFixture();
    fixture.runs.forEach(change);
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: fixture.runs, analysisRunId: fixture.record.facts.analysisRunId }),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable));
  }
});

test("archive restore never replaces a nonempty report or an existing segment archive", () => {
  for (const occupied of ["report", "segments"]) {
    const fixture = archiveFixture();
    if (occupied === "report") fixture.record.facts.breakdownInsights = { manualReview: "人工已留存的结果" };
    else fixture.record.segments = [{ id: "manual-section", start: 0, end: 4, title: "人工已留存的分段" }];
    const before = clone(fixture.record);
    assert.throws(() => rebuildInterruptedVideoBreakdownArchive({ record: fixture.record, runs: fixture.runs, analysisRunId: fixture.record.facts.analysisRunId }),
      (cause) => Boolean(cause?.code), `${occupied} must make restore fail closed`);
    assert.deepEqual(fixture.record, before);
  }
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function plainRows(rows) {
  return rows.map((row) => ({ ...row }));
}

test("store and HTTP archive restore are isolated, transactional, authenticated, idempotent and free", { timeout: 30_000 }, async (context) => {
  const environmentKeys = [
    "YINGYAN_DATA_DIR",
    "YINGYAN_PROVIDER_SEED",
    "YINGYAN_REQUIRE_APP_LICENSE",
    "YINGYAN_ADMIN_PASSWORD",
  ];
  const previousEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-breakdown-archive-restore-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_PROVIDER_SEED = "";
  process.env.YINGYAN_REQUIRE_APP_LICENSE = "0";
  const password = crypto.randomBytes(24).toString("hex");
  process.env.YINGYAN_ADMIN_PASSWORD = password;

  const app = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  const database = new DatabaseSync(store.storageInfo.databasePath);
  const api = http.createServer(app.handleApi);
  context.after(async () => {
    if (api.listening) await new Promise((resolve) => api.close(resolve));
    await app.closeApiResources();
    database.close();
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const createInterrupted = (suffix, options = {}) => {
    const now = Date.now();
    const id = `restore-${suffix}`;
    const runId = `run-${suffix}`;
    const fixture = archiveFixture({
      id,
      runId,
      startedAt: new Date(now - 10_000).toISOString(),
      updatedAt: new Date(now).toISOString(),
    });
    if (options.breakdownInsights !== undefined) fixture.record.facts.breakdownInsights = options.breakdownInsights;
    if (options.segments !== undefined) fixture.record.segments = options.segments;
    const saved = store.saveVideoBreakdownRecord({
      ...fixture.record,
      id,
      ownerUserId: "admin",
      stableKey: id,
      facts: fixture.record.facts,
      segments: fixture.record.segments,
      analysisStatus: "draft",
      analysisStage: "analyzing",
      analysisErrorCode: null,
      analysisErrorMessage: null,
    });
    if (!options.leavePending) {
      database.prepare(`UPDATE video_breakdown_records
        SET analysis_status='failed',analysis_stage='failed',analysis_error_code=?,analysis_error_message=?
        WHERE id=?`).run(INTERRUPTED, "隔离测试中断", id);
    }
    const updatedAt = database.prepare("SELECT updated_at AS updatedAt FROM video_breakdown_records WHERE id=?").get(id).updatedAt;
    fixture.record.updatedAt = updatedAt;
    const started = Date.parse(fixture.record.facts.analysisStartedAt);
    const ended = Date.parse(updatedAt);
    assert.ok(ended > started);
    fixture.runs.forEach((run, index) => {
      const createdAt = new Date(started + Math.floor((ended - started) * ((index + 1) / 4))).toISOString();
      const conversationId = `conversation-${suffix}-${index}`;
      database.prepare("INSERT INTO conversations(id,title,model,created_at,updated_at) VALUES(?,?,?,?,?)")
        .run(conversationId, "隔离归档恢复交换", "mock", createdAt, createdAt);
      database.prepare("INSERT INTO record_visibility(record_type,record_id,visibility,workflow_type,parent_record_id) VALUES(?,?,?,?,?)")
        .run("conversation", conversationId, "internal", "video-breakdown", id);
      database.prepare("INSERT INTO model_runs(id,conversation_id,model,request_json,parameters_json,response_json,created_at) VALUES(?,?,?,?,?,?,?)")
        .run(`model-${suffix}-${index}`, conversationId, "mock", JSON.stringify(run.request), "{}", JSON.stringify(run.response), createdAt);
    });
    return { ...fixture, saved, id, runId };
  };

  await context.test("store succeeds once and the second restore is an idempotent read", () => {
    const fixture = createInterrupted("success");
    const before = database.prepare("SELECT owner_user_id AS ownerUserId,source_name AS sourceName,transcript_text AS transcript,transcript_segments_json AS transcriptSegments,created_at AS createdAt FROM video_breakdown_records WHERE id=?").get(fixture.id);
    const restored = store.restoreVideoBreakdownArchive(fixture.id, fixture.runId);
    assert.equal(restored.analysisStatus, "ready");
    assert.equal(restored.analysisStage, "ready");
    assert.equal(restored.facts.analysisRunId, fixture.runId);
    assert.equal(restored.facts.breakdownInsights.reportStatus, "complete");
    assert.deepEqual(restored.facts.breakdownInsights.completeness?.issues || [], []);
    assert.deepEqual(database.prepare("SELECT owner_user_id AS ownerUserId,source_name AS sourceName,transcript_text AS transcript,transcript_segments_json AS transcriptSegments,created_at AS createdAt FROM video_breakdown_records WHERE id=?").get(fixture.id), before);
    const rowAfterFirst = database.prepare("SELECT facts_json AS factsJson,segments_json AS segmentsJson,analysis_status AS analysisStatus,analysis_stage AS analysisStage,updated_at AS updatedAt FROM video_breakdown_records WHERE id=?").get(fixture.id);
    const again = store.restoreVideoBreakdownArchive(fixture.id, fixture.runId);
    assert.equal(again.facts.breakdownInsights.reportStatus, "complete");
    assert.deepEqual(database.prepare("SELECT facts_json AS factsJson,segments_json AS segmentsJson,analysis_status AS analysisStatus,analysis_stage AS analysisStage,updated_at AS updatedAt FROM video_breakdown_records WHERE id=?").get(fixture.id), rowAfterFirst);
  });

  await context.test("store refuses live/released leases, a new run, deleted records and CAS loss", () => {
    const active = createInterrupted("active");
    database.prepare("INSERT INTO video_breakdown_execution_leases(record_id,analysis_run_id,token_hash,expires_at) VALUES(?,?,?,?)")
      .run(active.id, active.runId, "a".repeat(64), Date.now() + 60_000);
    assert.throws(() => store.restoreVideoBreakdownArchive(active.id, active.runId), throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.busy));

    const released = createInterrupted("released");
    database.prepare("INSERT INTO video_breakdown_execution_leases(record_id,analysis_run_id,token_hash,expires_at) VALUES(?,?,?,0)")
      .run(released.id, released.runId, "b".repeat(64));
    assert.throws(() => store.restoreVideoBreakdownArchive(released.id, released.runId), throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.released));

    const newRun = createInterrupted("new-run");
    assert.throws(() => store.restoreVideoBreakdownArchive(newRun.id, "different-run"), throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.runMismatch));

    const deleted = createInterrupted("deleted");
    store.deleteVideoBreakdownRecord(deleted.id, "admin");
    assert.throws(() => store.restoreVideoBreakdownArchive(deleted.id, deleted.runId), throwsCode("BREAKDOWN_RECORD_DELETED"));

    const cas = createInterrupted("cas");
    database.exec(`CREATE TRIGGER archive_restore_cas_ignore BEFORE UPDATE OF facts_json ON video_breakdown_records
      WHEN OLD.id='${cas.id}' BEGIN SELECT RAISE(IGNORE); END`);
    try {
      assert.throws(() => store.restoreVideoBreakdownArchive(cas.id, cas.runId), throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.runMismatch));
    } finally {
      database.exec("DROP TRIGGER archive_restore_cas_ignore");
    }
  });

  await context.test("an explicit release tombstone survives history reconciliation and still blocks archive restore", () => {
    const fixture = createInterrupted("released-reconciled", { leavePending: true });
    const token = crypto.randomBytes(24).toString("hex");
    assert.equal(fixture.saved.analysisStatus, "draft");
    assert.equal(fixture.saved.analysisStage, "analyzing");

    assert.equal(store.breakdownExecution.register(fixture.saved, token).state, "active");
    assert.equal(store.breakdownExecution.release(fixture.id, fixture.runId, token).state, "interrupted");

    const reconciled = store.getVideoBreakdownRecord(fixture.id, null);
    assert.equal(reconciled.analysisStatus, "failed");
    assert.equal(reconciled.analysisStage, "failed");
    assert.equal(reconciled.analysisErrorCode, INTERRUPTED);
    assert.equal(reconciled.executionState, "interrupted");
    assert.deepEqual(
      { ...database.prepare("SELECT analysis_run_id AS analysisRunId,expires_at AS expiresAt FROM video_breakdown_execution_leases WHERE record_id=?").get(fixture.id) },
      { analysisRunId: fixture.runId, expiresAt: 0 },
    );
    assert.throws(
      () => store.restoreVideoBreakdownArchive(fixture.id, fixture.runId),
      throwsCode(BREAKDOWN_ARCHIVE_RESTORE_CODES.released),
    );
  });

  await context.test("store does not overwrite pre-existing report or segment content", () => {
    for (const occupied of ["report", "segments"]) {
      const options = occupied === "report"
        ? { breakdownInsights: { manualReview: "人工已归档结果" } }
        : { segments: [{ id: "manual-section", start: 0, end: 4, title: "人工已归档分段" }] };
      const fixture = createInterrupted(`occupied-${occupied}`, options);
      const before = database.prepare("SELECT facts_json AS factsJson,segments_json AS segmentsJson,analysis_status AS analysisStatus,analysis_stage AS analysisStage,analysis_error_code AS analysisErrorCode,updated_at AS updatedAt FROM video_breakdown_records WHERE id=?").get(fixture.id);
      assert.throws(() => store.restoreVideoBreakdownArchive(fixture.id, fixture.runId), (cause) => Boolean(cause?.code));
      assert.deepEqual(database.prepare("SELECT facts_json AS factsJson,segments_json AS segmentsJson,analysis_status AS analysisStatus,analysis_stage AS analysisStage,analysis_error_code AS analysisErrorCode,updated_at AS updatedAt FROM video_breakdown_records WHERE id=?").get(fixture.id), before);
    }
  });

  const origin = await listen(api);
  const httpFixture = createInterrupted("http");
  const route = `/api/video-breakdown/records/${encodeURIComponent(httpFixture.id)}/restore-archive`;
  const unauthenticated = await fetch(origin + route, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ analysisRunId: httpFixture.runId }),
  });
  assert.equal(unauthenticated.status, 401);

  const login = await fetch(origin + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ admin: true, password }),
  });
  assert.equal(login.status, 200);
  const cookies = login.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  const headers = { "content-type": "application/json", origin, cookie: cookies };

  const extraBody = await fetch(origin + route, {
    method: "POST",
    headers,
    body: JSON.stringify({ analysisRunId: httpFixture.runId, report: { forged: true } }),
  });
  assert.equal(extraBody.status, 400);
  assert.equal((await extraBody.json()).code, BREAKDOWN_ARCHIVE_RESTORE_CODES.invalidRequest);

  const modelRunsBefore = database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count;
  const ledgerBefore = plainRows(database.prepare("SELECT * FROM credit_ledger ORDER BY id").all());
  const walletBefore = plainRows(database.prepare("SELECT * FROM workspace_credit_account ORDER BY rowid").all());
  const response = await fetch(origin + route, {
    method: "POST",
    headers,
    body: JSON.stringify({ analysisRunId: httpFixture.runId }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const payload = await response.json();
  assert.equal(payload.record.id, httpFixture.id);
  assert.equal(payload.record.facts.breakdownInsights.reportStatus, "complete");
  assert.equal(payload.record.analysisStatus, "ready");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count, modelRunsBefore);
  assert.deepEqual(plainRows(database.prepare("SELECT * FROM credit_ledger ORDER BY id").all()), ledgerBefore);
  assert.deepEqual(plainRows(database.prepare("SELECT * FROM workspace_credit_account ORDER BY rowid").all()), walletBefore);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action IN ('model.audio.transcribe','model.text.generate')").get().count, 0);
  const audit = database.prepare("SELECT actor_user_id AS actorUserId,details_json AS detailsJson FROM audit_events WHERE action='data_collection.breakdown.archive.restore' AND target_id=? ORDER BY created_at DESC LIMIT 1").get(httpFixture.id);
  assert.equal(audit.actorUserId, "admin");
  const auditDetails = JSON.parse(audit.detailsJson);
  assert.equal(auditDetails.analysisRunId, httpFixture.runId);
  assert.equal(auditDetails.source, "archived-model-exchanges");
  assert.equal(auditDetails.billableCall, false);
  assert.equal(JSON.stringify(auditDetails).includes(httpFixture.contextResponse.overview.coreKernel), false,
    "audit keeps provenance but never stores recovered report text");

  let upstreamCalls = 0;
  const upstream = http.createServer((request, response) => {
    request.resume();
    upstreamCalls += 1;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({
      choices: [{ message: { content: "isolated archive provenance response" } }],
      usage: { prompt_tokens: 8, completion_tokens: 4 },
    }));
  });
  const upstreamOrigin = await listen(upstream);
  try {
    store.saveProvider({
      name: "Archive provenance test",
      baseUrl: `${upstreamOrigin}/v1`,
      apiKey: "archive-provenance-test-key",
      defaultModel: "test-model",
    });
    store.grantCredits("admin", 10);

    const ordinaryResponse = await fetch(origin + "/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: "ordinary chat provenance",
        model: "test-model",
        history: [],
        analysisRunId: "forged-body-run",
        workflowAnalysisRunId: "forged-body-metadata",
      }),
    });
    const ordinaryPayload = await ordinaryResponse.json();
    assert.equal(ordinaryResponse.status, 200, JSON.stringify(ordinaryPayload));
    assert.equal(upstreamCalls, 1);
    const ordinaryRun = database.prepare("SELECT analysis_run_id AS analysisRunId FROM model_runs WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1")
      .get(ordinaryPayload.conversation.id);
    assert.equal(ordinaryRun.analysisRunId, null, "ordinary chat and body metadata cannot assign an analysis run");

    const tracked = createInterrupted("chat-provenance", { leavePending: true });
    const trackedToken = crypto.randomBytes(24).toString("hex");
    assert.equal(store.breakdownExecution.register(tracked.saved, trackedToken).state, "active");
    const trackedHeaders = {
      ...headers,
      "x-breakdown-analysis-id": tracked.runId,
      "x-breakdown-execution-token": trackedToken,
    };
    const trackedBody = {
      prompt: "tracked breakdown provenance",
      model: "test-model",
      history: [],
      recordVisibility: "internal",
      workflowType: "video-breakdown",
      parentRecordId: tracked.id,
      analysisRunId: "forged-body-run",
      workflowAnalysisRunId: "forged-body-metadata",
    };
    const trackedResponse = await fetch(origin + "/api/chat", {
      method: "POST",
      headers: trackedHeaders,
      body: JSON.stringify(trackedBody),
    });
    const trackedPayload = await trackedResponse.json();
    assert.equal(trackedResponse.status, 200, JSON.stringify(trackedPayload));
    assert.equal(upstreamCalls, 2);
    const trackedRun = database.prepare("SELECT analysis_run_id AS analysisRunId FROM model_runs WHERE conversation_id=? ORDER BY rowid DESC LIMIT 1")
      .get(trackedPayload.conversation.id);
    assert.equal(trackedRun.analysisRunId, tracked.runId, "only the execution identity validated by track is archived");
    assert.notEqual(trackedRun.analysisRunId, trackedBody.analysisRunId);
    assert.notEqual(trackedRun.analysisRunId, trackedBody.workflowAnalysisRunId);

    const runCountBeforeRejected = database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count;
    const rejectedResponse = await fetch(origin + "/api/chat", {
      method: "POST",
      headers: { ...trackedHeaders, "x-breakdown-execution-token": "wrong-capability-token" },
      body: JSON.stringify(trackedBody),
    });
    assert.equal(rejectedResponse.status, 409);
    assert.equal(upstreamCalls, 2, "an unverified execution header never reaches the provider");
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM model_runs").get().count, runCountBeforeRejected,
      "an unverified execution header never creates an archive row");
  } finally {
    await new Promise((resolve) => upstream.close(resolve));
  }
});
