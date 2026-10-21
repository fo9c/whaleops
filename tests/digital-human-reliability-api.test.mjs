import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("digital-human tasks preserve archived playback and durable submission identity", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-dh-reliability-"));
  const environment = {
    YINGYAN_DATA_DIR: directory,
    YINGYAN_REQUIRE_APP_LICENSE: "0",
    YINGYAN_ADMIN_PASSWORD: "isolated-dh-test",
    YINGYAN_PROVIDER_SEED: "",
  };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  const realFetch = globalThis.fetch;
  let mode = "success";
  let calls = 0;
  let release = null;
  let called = null;
  let queryStatus = "RUNNING";
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/video-synthesis")) {
      calls++;
      assert.equal(options.method, "POST");
      if (mode === "transport") throw new Error("isolated connection loss");
      if (mode === "malformed") return Response.json({ output: {} });
      if (mode === "rejected") return Response.json({ message: "isolated explicit rejection" }, { status: 400 });
      if (mode === "hold") {
        called?.();
        await new Promise(resolve => { release = resolve; });
      }
      return Response.json({ request_id: crypto.randomUUID(), output: { task_id: crypto.randomUUID(), task_status: "PENDING" } });
    }
    if (url.pathname.includes("/api/v1/tasks/")) return Response.json({ output: { task_status: queryStatus } });
    if (url.pathname.endsWith("/images/generations")) {
      if (mode === "image-hold") {
        called?.();
        await new Promise(resolve => { release = resolve; });
      }
      return Response.json({ data: [{ b64_json: "iVBORw0KGgo=" }] });
    }
    throw new Error(`External requests forbidden in isolated fixture: ${url.origin}${url.pathname}`);
  };
  const store = await import("../server/store.mjs");
  const app = await import("../server/app.mjs");
  const server = http.createServer(app.handleApi);
  t.after(async () => {
    release?.();
    await new Promise(resolve => server.close(resolve));
    await app.closeApiResources();
    globalThis.fetch = realFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  store.saveProvider({ name: "Isolated provider", apiKey: "isolated-fixture", baseUrl: "https://isolated.invalid/v1", workspaceId: "isolated-dh" });
  store.grantCredits("admin", 2000, { description: "Isolated fixture budget" });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async body => {
    const response = await realFetch(base + "/api/auth/login", {
      method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return { origin: base, "content-type": "application/json", cookie: response.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ") };
  };
  const member = await login({ password: "jingyu123" });
  const admin = await login({ admin: true, password: "isolated-dh-test" });
  const request = async (route, { method = "GET", body, headers = member } = {}) => {
    const response = await realFetch(base + route, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, payload: await response.json() };
  };
  const parent = extras => store.createDigitalHumanRecord({
    id: crypto.randomUUID(), ownerUserId: "workspace-user",
    record: { title: "isolated test", script: "isolated test", status: "storyboard-review", rules: { tone: "natural" }, ...extras },
  });
  const submit = (record, videoSubmissionId = crypto.randomUUID(), headers = member) => request("/api/videos/tasks", {
    method: "POST", headers, body: {
      model: "wan3.0-video", mode: "reference", region: "cn-beijing", prompt: "isolated test",
      duration: 2, ratio: "9:16", resolution: "720P", audio: true, promptExtend: false, watermark: false,
      media: [{ type: "reference_image", url: "https://fixture.invalid/avatar.png" }],
      workflowType: "digital-human", parentRecordId: record.id, videoSubmissionId,
    },
  });
  const detail = async record => (await request(`/api/digital-human-records/${record.id}`)).payload.record;
  const balance = () => store.getCreditAccount("workspace-user").balance;

  await t.test("concurrent accounts reserve one call; stale save cannot erase its binding", async () => {
    const record = parent();
    const id = crypto.randomUUID();
    mode = "hold";
    const arrival = new Promise(resolve => { called = resolve; });
    const beforeCalls = calls, beforeBalance = balance();
    const first = submit(record, id, admin);
    await arrival;
    const reserved = await detail(record);
    assert.equal(reserved.videoSubmissionState, "submitting");
    assert.ok(reserved.videoRunId);
    const other = await submit(record);
    assert.equal(other.status, 409);
    assert.equal(other.payload.code, "DIGITAL_HUMAN_SUBMISSION_UNCERTAIN");
    const stale = await request(`/api/digital-human-records/${record.id}`, {
      method: "PUT", body: { record: { ...record, status: "storyboard-review", videoRunId: "", videoSubmissionState: "", rules: { tone: "edited" } } },
    });
    assert.equal(stale.payload.record.videoRunId, reserved.videoRunId);
    assert.equal(stale.payload.record.status, "video-generating");
    assert.equal(stale.payload.record.ownerUserId, "workspace-user");
    release();
    const completed = await first;
    assert.equal(completed.status, 200, JSON.stringify(completed.payload));
    assert.equal(completed.payload.run.id, reserved.videoRunId);
    assert.equal(completed.payload.run.ownerUserId, "admin", "call records use actual operator");
    assert.equal(calls, beforeCalls + 1);
    assert.equal(balance(), beforeBalance - 20);
    mode = "success"; called = release = null;
    const replay = await submit(record, id);
    assert.equal(replay.status, 200);
    assert.equal(replay.payload.reusedSubmission, true);
    assert.equal(replay.payload.run.id, reserved.videoRunId);
    assert.equal((await submit(record)).payload.run.id, reserved.videoRunId);
    assert.equal(calls, beforeCalls + 1);
    assert.equal(balance(), beforeBalance - 20);
    assert.equal((await detail(record)).rules.tone, "edited");
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `import assert from 'node:assert/strict'; const s=await import('./server/store.mjs'); const p=s.getDigitalHumanRecord(${JSON.stringify(record.id)}); assert.equal(p.videoRunId,${JSON.stringify(reserved.videoRunId)}); assert.ok(s.getVideoRun(p.videoRunId).taskId);`],
    { cwd: path.resolve(import.meta.dirname, ".."), env: process.env, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
  });

  for (const failure of ["transport", "malformed"]) await t.test(`${failure} remains uncertain without automatic paid retry`, async () => {
    const record = parent(), id = crypto.randomUUID();
    mode = failure;
    const count = calls, before = balance();
    assert.equal((await submit(record, id)).payload.code, "DIGITAL_HUMAN_SUBMISSION_UNCERTAIN");
    const saved = await detail(record);
    assert.equal(saved.videoSubmissionState, "uncertain");
    assert.equal(saved.status, "video-generating");
    assert.equal(saved.videoTaskStatus, "UNKNOWN");
    mode = "success";
    assert.equal((await submit(record, id)).status, 409);
    assert.equal((await submit(record)).status, 409);
    assert.equal((await request(`/api/video-runs/${saved.videoRunId}/refresh`, { method: "POST" })).status, 409);
    assert.equal(calls, count + 1);
    assert.equal(balance(), before - 20);
  });

  await t.test("explicit failure permits one fresh attempt; old submission never resubmits", async () => {
    const record = parent(), id = crypto.randomUUID();
    mode = "rejected";
    const before = balance();
    const refusal = await submit(record, id);
    assert.equal(refusal.status, 502);
    assert.equal(balance(), before);
    assert.equal((await detail(record)).videoSubmissionState, "rejected");
    mode = "success";
    assert.equal((await submit(record, id)).payload.reusedSubmission, true);
    const second = await submit(record);
    assert.equal(second.status, 200);
    const callsBefore = calls;
    assert.equal((await submit(record, id)).payload.run.taskStatus, "FAILED");
    assert.equal(calls, callsBefore);
    queryStatus = "FAILED";
    assert.equal((await request(`/api/video-runs/${second.payload.run.id}/refresh`, { method: "POST" })).status, 200);
    assert.equal((await detail(record)).status, "failed");
    assert.equal(balance(), before, "only definite failed attempts are refunded");
    assert.equal((await submit(record)).status, 200);
  });

  await t.test("local archived file wins over expired upstream URL; read does not call provider", async () => {
    const record = parent();
    const result = await submit(record);
    const run = store.getVideoRun(result.payload.run.id);
    store.updateVideoRun(run.id, { ...run, taskStatus: "SUCCEEDED", videoUrl: "https://expired.invalid/result.mp4?Signature=expired" });
    const asset = store.listAssetsBySource("video", run.id)[0];
    const localFile = `${asset.id}.mp4`, bytes = Buffer.from("isolated video bytes");
    fs.writeFileSync(path.join(store.storageInfo.assetsDirectory, localFile), bytes);
    store.markAssetLocal(asset.id, { localFile, mimeType: "video/mp4", byteSize: bytes.length });
    const count = calls;
    const view = await detail(record);
    assert.equal(view.status, "completed");
    assert.equal(view.videoUrl, `/api/assets/${asset.id}/media`);
    assert.equal(view.archivedVideoUrl, view.videoUrl);
    const downloaded = await realFetch(base + view.videoUrl, { headers: member });
    assert.equal(downloaded.status, 200);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
    const listing = await request("/api/digital-human-records");
    assert.equal(listing.payload.records.find(item => item.id === record.id).videoUrl, view.videoUrl);
    assert.equal(calls, count);
    fs.unlinkSync(path.join(store.storageInfo.assetsDirectory, localFile));
    assert.equal((await detail(record)).videoUrl, run.videoUrl || "https://expired.invalid/result.mp4?Signature=expired", "missing local archive falls back to saved upstream address");
    store.updateVideoRun(run.id, { ...run, taskStatus: "SUCCEEDED", videoUrl: null });
    const missing = await detail(record);
    assert.equal(missing.status, "completed");
    assert.equal(missing.videoMediaMissing, true);
  });

  await t.test("explicit unique lineage recovers old links, ambiguity is left untouched", async () => {
    const record = parent();
    const result = await submit(record);
    store.updateDigitalHumanRecord(record.id, { ...record, status: "video-generating", videoUrl: "https://expired.invalid/old.mp4" });
    assert.equal((await detail(record)).videoRunId, result.payload.run.id);
    const { createRecordVisibilityStore } = await import("../server/record-visibility-store.mjs");
    const visibility = createRecordVisibilityStore(store.storageInfo);
    const other = store.saveVideoRun({ model: "wan3.0-video", mode: "reference", region: "cn-beijing", taskId: "another", taskStatus: "PENDING", createEndpoint: "fixture", queryEndpoint: "fixture", ownerUserId: "admin" });
    visibility.set("video_run", other.id, { workflowType: "digital-human", parentRecordId: record.id });
    visibility.close();
    assert.equal((await detail(record)).videoRunId, undefined, "multiple unbound candidates must not be guessed");
  });

  await t.test("returning to rules is preserved; a matching current storyboard can recover", async () => {
    const marker = new Date().toISOString();
    const record = parent({ status: "storyboarding", storyboardPrompt: "same-prompt", storyboardStartedAt: marker });
    const { createRecordVisibilityStore } = await import("../server/record-visibility-store.mjs");
    const visibility = createRecordVisibilityStore(store.storageInfo);
    const imageRun = store.saveImageRun({
      prompt: "same-prompt", model: "qwen-image-3.0", mode: "generate", protocol: "openai-compatible",
      ownerUserId: "admin", resultImages: ["https://fixture.invalid/storyboard.png"],
      request: { digitalHumanStoryboardStartedAt: marker },
    });
    visibility.set("image_run", imageRun.id, { recordVisibility: "internal", workflowType: "digital-human", parentRecordId: record.id });
    visibility.close();
    const recovered = await detail(record);
    assert.equal(recovered.status, "storyboard-review");
    assert.equal(recovered.imageRunId, imageRun.id);
    const returned = await request(`/api/digital-human-records/${record.id}`, { method: "PUT", body: { record: { ...recovered, status: "rules-review" } } });
    assert.equal(returned.payload.record.status, "rules-review");
    assert.equal((await detail(record)).status, "rules-review");
    const stale = await request(`/api/digital-human-records/${record.id}`, { method: "PUT", body: { record: recovered } });
    assert.equal(stale.payload.record.status, "rules-review", "a late completed snapshot cannot undo explicit rule editing");
    const restarted = { ...recovered, status: "storyboarding", imageRunId: "", storyboardUrl: "", storyboardStartedAt: new Date(Date.parse(marker) + 1).toISOString() };
    store.updateDigitalHumanRecord(record.id, restarted);
    assert.equal((await detail(record)).status, "storyboarding", "a repeated prompt cannot recover the previous attempt");
  });

  await t.test("a late storyboard response and its client snapshot cannot replace a new attempt", async () => {
    const marker = new Date().toISOString();
    const record = parent({ status: "storyboarding", storyboardPrompt: "same-prompt", storyboardStartedAt: marker });
    mode = "image-hold";
    const arrival = new Promise(resolve => { called = resolve; });
    const pending = request("/api/images/generate", { method: "POST", body: {
      digitalHumanRecordId: record.id, digitalHumanStoryboardStartedAt: marker,
      workflowType: "digital-human", parentRecordId: record.id, workflowStage: "动作分镜",
      model: "qwen-image-3.0", prompt: "same-prompt", protocol: "openai-compatible", n: 1, size: "1024*1024",
    } });
    await arrival;
    const newerMarker = new Date(Date.parse(marker) + 1).toISOString();
    store.updateDigitalHumanRecord(record.id, { ...record, storyboardStartedAt: newerMarker });
    release();
    const image = await pending;
    assert.equal(image.status, 200, JSON.stringify(image.payload));
    assert.equal((await detail(record)).status, "storyboarding");
    assert.equal((await detail(record)).imageRunId, undefined);
    const stale = await request(`/api/digital-human-records/${record.id}`, { method: "PUT", body: { record: {
      ...record, status: "storyboard-review", imageRunId: image.payload.run.id, storyboardUrl: image.payload.assets[0].mediaUrl,
    } } });
    assert.equal(stale.payload.record.status, "storyboarding");
    assert.equal(stale.payload.record.storyboardStartedAt, newerMarker);
    mode = "success"; called = release = null;
  });

  await t.test("deleting parent during submission cannot resurrect it on late response", async () => {
    const record = parent();
    mode = "hold";
    const arrival = new Promise(resolve => { called = resolve; });
    const pending = submit(record);
    await arrival;
    const linkedRunId = store.getDigitalHumanRecord(record.id).videoRunId;
    assert.throws(() => store.recordLifecycle.remove("digital_human_record", record.id), error => error.code === "RECORD_BUSY");
    // Model a legacy/externally completed deletion race only in this disposable
    // database; the normal API correctly protects active tasks.
    const fixtureDatabase = new DatabaseSync(store.storageInfo.databasePath);
    fixtureDatabase.prepare("INSERT INTO record_lifecycle (record_type,record_id,deleted_at,actor_user_id) VALUES ('digital_human_record',?,?,?)")
      .run(record.id, new Date().toISOString(), "admin");
    fixtureDatabase.close();
    release();
    assert.equal((await pending).status, 200);
    assert.ok(store.getVideoRun(linkedRunId).taskId, "the provider result remains diagnostic evidence");
    assert.equal(store.recordLifecycle.isDeleted("digital_human_record", record.id), true);
    assert.equal((await request("/api/digital-human-records")).payload.records.some(item => item.id === record.id), false);
    assert.equal((await submit(record)).status, 410);
    mode = "success"; called = release = null;
  });
});
