import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createShotHistoryStore } from "../server/shot-history-store.mjs";

const listen = server => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const close = server => new Promise(resolve => server.close(resolve));
const video = Buffer.from("000000186674797069736F6D0000000069736F6D69736F32", "hex");
const frameBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XrV8AAAAASUVORK5CYII=", "base64");
const frame = `data:image/png;base64,${frameBytes.toString("base64")}`;
const source = { name: "归档原片.mp4", duration: 6, width: 1280, height: 720 };
const evidence = {
  duration: 6, width: 1280, height: 720, model: "qwen3.8-flash", transcript: "这是原话。", warning: "", scanRate: 8,
  transcriptSegments: [{ start: 0, end: 3, text: "这是原话。" }],
  shots: [{ id: "shot-1", start: 0, end: 6, time: 2, transcript: "这是原话。", frame }],
};

test("shot history shares workflow operations, survives restart, and reads archived media without model calls", async context => {
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-shot-history-api-"));
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  const originalFetch = globalThis.fetch;
  const calls = [];
  let failNext = false;
  let blockNext;
  let releaseBlocked;
  globalThis.fetch = async (input, options) => {
    assert.equal(String(input), "https://shot-history.invalid/v1/chat/completions", "No live provider requests are allowed");
    const body = JSON.parse(options.body);
    calls.push(body);
    if (blockNext) { blockNext(); blockNext = null; await new Promise(resolve => { releaseBlocked = resolve; }); }
    if (failNext) {
      failNext = false;
      return new Response(JSON.stringify({ error: { message: "测试故障 https://upstream.invalid/video?token=private-secret api_key=hidden-value" } }), { status: 502 });
    }
    const result = body.attachments?.length || Array.isArray(body.messages?.at(-1)?.content)
      ? { shots: [{ shotId: "shot-1", subject: "原片人物", scene: "白色房间", action: "展示产品", composition: "中景", camera: "固定机位", lighting: "自然光", onScreenText: ["原片字幕"], confidence: .9 }] }
      : { summary: "原片展示产品", sections: [{ title: "展示", shotIds: ["shot-1"], visual: "原片人物在白色房间展示产品", spokenText: "这是原话。", prompt: "中景固定机位，人物展示产品。", onScreenText: ["原片字幕"] }], negativePrompt: [], evidenceWarnings: [] };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  let app = await import(`../server/app.mjs?shot-history-test=${Date.now()}`);
  const store = await import("../server/store.mjs");
  store.saveProvider({ name: "Isolated history test", baseUrl: "https://shot-history.invalid/v1", defaultModel: "qwen3.8-flash", apiKey: "isolated-test-key" });
  store.grantCredits("admin", 100);
  store.grantCredits("workspace-user", 100);
  let server = http.createServer(app.handleApi);
  let baseUrl = `http://127.0.0.1:${await listen(server)}`;
  context.after(async () => {
    releaseBlocked?.();
    await close(server);
    await app.closeApiResources();
    globalThis.fetch = originalFetch;
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previousDirectory;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const login = async admin => {
    const device = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": `shot-history-${admin ? "admin" : "user"}` };
    const response = await originalFetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...device, "content-type": "application/json" }, body: JSON.stringify({ admin, password: "jingyu123" }) });
    assert.equal(response.status, 200);
    return { ...device, "x-session-token": (await response.json()).sessionToken };
  };
  const adminHeaders = await login(true);
  const userHeaders = await login(false);
  const request = async (route, { auth = adminHeaders, body, ...options } = {}) => {
    const response = await originalFetch(`${baseUrl}${route}`, {
      ...options, headers: { ...auth, ...(body && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}), ...options.headers },
      ...(body ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const upload = async (id, options = {}) => request("/api/shot-timeline/records", {
    method: "POST", body: video,
    headers: { "content-type": "video/mp4", "x-record-id": id, "x-video-name": encodeURIComponent(source.name), "x-video-duration": "6", "x-video-width": "1280", "x-video-height": "720" },
    ...options,
  });
  const id = crypto.randomUUID();
  let result = await upload(id);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.record.ownerUserId, "admin");
  assert.equal(result.data.record.status, "pending");
  assert.equal(result.data.record.source.name, source.name);
  assert.equal(calls.length, 0);
  assert.equal((await request("/api/shot-timeline/records", { auth: {} })).status, 401);
  assert.equal((await upload(id)).status, 200, "Identical upload retry reuses the record");
  assert.equal(fs.readdirSync(path.join(directory, "shot-timeline-inputs")).length, 1);
  assert.equal((await upload(id, { body: Buffer.concat([video, Buffer.from("other")]) })).status, 409);
  assert.equal((await upload(id, { auth: userHeaders })).status, 200, "Either account may retry the same shared upload");
  assert.equal(fs.readdirSync(path.join(directory, "shot-timeline-inputs")).length, 1);
  assert.equal((await upload(crypto.randomUUID(), { body: Buffer.from("not video") })).status, 415);

  await context.test("either account can operate a shared record without changing its creator", async () => {
    const memberId = crypto.randomUUID();
    assert.equal((await upload(memberId, { auth: userHeaders })).status, 201);
    for (const [recordId, auth] of [[memberId, adminHeaders], [id, userHeaders]]) {
      assert.equal((await request(`/api/shot-timeline/records/${recordId}`, { auth })).status, 200);
      const failed = await request(`/api/shot-timeline/records/${recordId}/fail`, { method: "POST", auth, body: { errorMessage: "取消" } });
      assert.equal(failed.status, 200);
      assert.equal(failed.data.record.ownerUserId, recordId === memberId ? "workspace-user" : "admin");
    }
    assert.equal(calls.length, 0);
  });

  await context.test("malformed or untrusted frames never reach model calls or filesystem paths", async () => {
    for (const shot of [
      { ...evidence.shots[0], id: "../../outside" },
      { ...evidence.shots[0], frame: "https://untrusted.invalid/frame.png" },
      { ...evidence.shots[0], frame: "data:image/png;base64,YmFkLWltYWdl" },
    ]) {
      assert.equal((await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: id, shots: [shot] } })).status, 400);
    }
    assert.equal(calls.length, 0);
    assert.equal((await request(`/api/shot-timeline/records/${id}`)).data.record.status, "failed");
  });

  const beforeLedger = store.listCreditLedger("admin", 100).length;
  result = await request("/api/shot-timeline/analyze", { method: "POST", auth: userHeaders, body: { ...evidence, recordId: id } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.recordId, id);
  assert.equal(calls.length, 2, "Only existing visual batch and synthesis calls occur");
  const completed = (await request(`/api/shot-timeline/records/${id}`, { auth: userHeaders })).data.record;
  assert.equal(completed.status, "completed");
  assert.equal(completed.viewerReadOnly, false);
  assert.equal(completed.ownerUserId, "admin");
  assert.equal(completed.prompt, result.data.replicaPrompt);
  assert.equal(completed.shots[0].text, "这是原话。");
  assert.equal(completed.shots[0].time, 2);
  assert.deepEqual(completed.transcriptSegments, evidence.transcriptSegments);
  assert.ok(completed.analysis.sections.length);
  assert.doesNotMatch(JSON.stringify(completed), /data:image|localFile|source_hash|isolated-test-key/);
  assert.equal(store.listCreditLedger("admin", 100).length, beforeLedger + 2);
  assert.equal(store.listLongVideoProjects(null).length, 0, "No remake records are created");
  assert.equal(store.listConversations(null, { includeInternal: false }).length, 0, "Workflow calls stay out of ordinary text history");
  const internalHistory = await request("/api/conversations", { auth: adminHeaders });
  assert.equal(internalHistory.data.conversations.length, 2, "Admin may inspect both workflow model calls");
  assert.ok(internalHistory.data.conversations.every(record => record.recordVisibility === "internal" && record.parentRecordId === id));
  assert.equal((await request("/api/conversations", { auth: userHeaders })).data.conversations.length, 0);

  await context.test("history detail, list, and media are shared reads with zero new model calls", async () => {
    const ledger = store.listCreditLedger("admin", 100).length;
    for (const auth of [adminHeaders, userHeaders]) {
      const list = await request("/api/shot-timeline/records", { auth });
      const summary = list.data.records.find(record => record.id === id);
      assert.equal(summary.frameCount, 1);
      assert.ok(summary.thumbnailUrl);
      assert.equal(summary.analysis, undefined);
      assert.equal(summary.shots, undefined);
      assert.equal(summary.prompt, undefined);
      const sourceResponse = await originalFetch(`${baseUrl}${completed.source.url}`, { headers: { ...auth, range: "bytes=4-11" } });
      assert.equal(sourceResponse.status, 206);
      assert.deepEqual(Buffer.from(await sourceResponse.arrayBuffer()), video.subarray(4, 12));
      const frameResponse = await originalFetch(`${baseUrl}${completed.shots[0].frame}`, { headers: auth });
      assert.equal(frameResponse.status, 200);
      assert.deepEqual(Buffer.from(await frameResponse.arrayBuffer()), frameBytes);
      const reread = (await request(`/api/shot-timeline/records/${id}`, { auth })).data.record;
      assert.equal(reread.updatedAt, completed.updatedAt);
    }
    assert.equal((await originalFetch(`${baseUrl}${completed.source.url}`)).status, 401);
    assert.equal((await originalFetch(`${baseUrl}${completed.shots[0].frame}`)).status, 401);
    const duplicate = await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: id } });
    assert.equal(duplicate.data.reusedSavedAnalysis, true);
    assert.equal(duplicate.data.replicaPrompt, completed.prompt);
    const ignoredFailure = await request(`/api/shot-timeline/records/${id}/fail`, { method: "POST", body: { errorMessage: "离开了页面" } });
    assert.equal(ignoredFailure.data.record.status, "completed");
    assert.equal(calls.length, 2);
    assert.equal(store.listCreditLedger("admin", 100).length, ledger);
  });

  await context.test("running duplicate and client cancel cannot overwrite eventual completion", async () => {
    const runningId = crypto.randomUUID();
    await upload(runningId);
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    blockNext = started;
    const pending = request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: runningId } });
    await ready;
    assert.equal((await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: runningId } })).status, 409);
    const canceled = await request(`/api/shot-timeline/records/${runningId}/fail`, { method: "POST", body: { errorMessage: "取消" } });
    assert.equal(canceled.data.record.status, "analyzing");
    releaseBlocked();
    assert.equal((await pending).status, 200);
    assert.equal((await request(`/api/shot-timeline/records/${runningId}`)).data.record.status, "completed");
  });

  await context.test("real provider failures preserve archived evidence with bounded safe errors", async () => {
    const failedId = crypto.randomUUID();
    await upload(failedId);
    failNext = true;
    const failed = await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: failedId } });
    assert.equal(failed.status, 400);
    const saved = (await request(`/api/shot-timeline/records/${failedId}`)).data.record;
    assert.equal(saved.status, "failed");
    assert.equal(saved.shots.length, 1);
    assert.equal(saved.analysis, null);
    assert.doesNotMatch(JSON.stringify(saved), /private-secret|hidden-value|https:\/\/upstream/);
  });

  await context.test("completed paid analysis survives a real SQLite save failure and retries saving for free", async () => {
    const archiveId = crypto.randomUUID();
    await upload(archiveId);
    const database = new DatabaseSync(path.join(directory, "whaleops.db"));
    database.exec("CREATE TRIGGER fail_shot_completion BEFORE UPDATE OF status ON shot_timeline_records WHEN NEW.status = 'completed' BEGIN SELECT RAISE(ABORT, 'isolated full-disk simulation'); END");
    const before = calls.length;
    try {
      const response = await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: archiveId } });
      assert.equal(response.status, 200, JSON.stringify(response.data));
      assert.equal(calls.length, before + 2);
      assert.ok(response.data.replicaPrompt);
      assert.ok(response.data.archiveError);
      const ledger = store.listCreditLedger("admin", 100).length;
      const detail = (await request(`/api/shot-timeline/records/${archiveId}`)).data.record;
      assert.equal(detail.status, "failed");
      assert.equal(detail.analysis.replicaPrompt, response.data.replicaPrompt);
      assert.equal(detail.archiveError, response.data.archiveError);
      assert.equal((await request(`/api/shot-timeline/records/${archiveId}/retry-save`, { method: "POST", auth: userHeaders })).status, 503, "The disk failure applies equally to both accounts, not an owner restriction");
      assert.equal((await request(`/api/shot-timeline/records/${archiveId}/retry-save`, { method: "POST" })).status, 503);
      const replay = await request("/api/shot-timeline/analyze", { method: "POST", body: { ...evidence, recordId: archiveId } });
      assert.equal(replay.status, 200);
      assert.equal(replay.data.reusedSavedAnalysis, true);
      assert.ok(replay.data.archiveError);
      database.exec("DROP TRIGGER fail_shot_completion");
      const saved = await request(`/api/shot-timeline/records/${archiveId}/retry-save`, { method: "POST", auth: userHeaders });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      assert.equal(saved.data.record.status, "completed");
      assert.equal(saved.data.record.prompt, response.data.replicaPrompt);
      assert.equal(saved.data.record.archiveError, undefined);
      assert.equal(calls.length, before + 2);
      assert.equal(store.listCreditLedger("admin", 100).length, ledger);
    } finally {
      database.exec("DROP TRIGGER IF EXISTS fail_shot_completion");
      database.close();
    }
  });

  await context.test("server restart restores completed and failed results and media without paid work", async () => {
    const count = calls.length;
    const ledger = store.listCreditLedger("admin", 100).length;
    await close(server);
    await app.closeApiResources();
    app = await import(`../server/app.mjs?shot-history-restart=${Date.now()}`);
    server = http.createServer(app.handleApi);
    baseUrl = `http://127.0.0.1:${await listen(server)}`;
    const saved = (await request(`/api/shot-timeline/records/${id}`, { auth: userHeaders })).data.record;
    assert.equal(saved.prompt, completed.prompt);
    assert.equal(saved.updatedAt, completed.updatedAt);
    assert.equal((await originalFetch(`${baseUrl}${saved.source.url}`, { headers: userHeaders })).status, 200);
    assert.equal((await originalFetch(`${baseUrl}${saved.shots[0].frame}`, { headers: userHeaders })).status, 200);
    assert.equal(calls.length, count);
    assert.equal(store.listCreditLedger("admin", 100).length, ledger);
  });
});

test("an interrupted persisted analysis becomes an honest failed record after startup", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-shot-history-recovery-"));
  let store;
  try {
    store = createShotHistoryStore({ dataDirectory: directory });
    const id = crypto.randomUUID();
    const localFile = `${id}.mp4`;
    fs.writeFileSync(path.join(store.directory, localFile), video);
    await store.archiveSource({ id, ownerUserId: "workspace-user", source, media: { localFile, mimeType: "video/mp4", byteSize: video.length } });
    store.beginAnalysis(id, "workspace-user", evidence);
    store.close();
    store = createShotHistoryStore({ dataDirectory: directory });
    const restored = store.publicRecord(store.get(id));
    assert.equal(restored.status, "failed");
    assert.match(restored.errorMessage, /重启.*中断.*计费/);
    assert.equal(restored.shots.length, 1);
    assert.equal(restored.analysis, null);
  } finally {
    store?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
