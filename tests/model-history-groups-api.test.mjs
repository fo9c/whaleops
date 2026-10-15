import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRecordVisibilityStore } from "../server/record-visibility-store.mjs";

test("shared model histories use two groups before pagination while asset library includes all workflow outputs", async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-model-history-groups-"));
  const previous = process.env.YINGYAN_DATA_DIR;
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  const app = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  const visibility = createRecordVisibilityStore({ dataDirectory: directory });
  const database = new DatabaseSync(path.join(directory, "whaleops.db"));
  const api = http.createServer(app.handleApi);
  context.after(async () => {
    if (api.listening) await new Promise(resolve => api.close(resolve));
    await app.closeApiResources();
    visibility.close();
    database.close();
    if (previous === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const cases = [
    ["direct", {}],
    ["legacy", null],
    ["workflow-final", { workflowType: "digital-human", parentRecordId: "parent" }],
    ["workflow-stage", { workflowType: "digital-human", parentRecordId: "parent", recordVisibility: "internal" }],
    ["internal-only", { recordVisibility: "internal" }],
    ["legacy-linked", { workflowType: "one-click-remake", parentRecordId: "parent" }],
  ];
  const seed = (id, classification, ownerUserId = "admin") => {
    store.saveExchange({ conversationId: `text-${id}`, title: id, model: "test", prompt: "test", answer: "test", ownerUserId });
    store.saveImageRun({ id: `image-${id}`, prompt: id, model: "test", mode: "test", protocol: "test", ownerUserId, resultImages: [`https://example.invalid/${id}.png`] });
    store.saveVideoRun({ id: `video-${id}`, prompt: id, model: "test", mode: "test", region: "test", taskId: id, taskStatus: "SUCCEEDED", createEndpoint: "test", queryEndpoint: "test", ownerUserId, videoUrl: `https://example.invalid/${id}.mp4` });
    store.saveAudioTranscriptionRun({ id: `audio-${id}`, ownerUserId, providerKey: "test", model: "test", mode: "audio", taskStatus: "completed", sourceName: `${id}.wav`, sourceMimeType: "audio/wav", sourceByteSize: 4, transcriptText: "test" });
    if (classification) for (const [type, prefix] of [["conversation", "text"], ["image_run", "image"], ["video_run", "video"], ["audio_transcription_run", "audio"]]) {
      visibility.set(type, `${prefix}-${id}`, classification);
    }
  };
  cases.forEach(([id, classification], index) => seed(id, classification, index % 2 ? "workspace-user" : "admin"));
  database.exec("UPDATE record_visibility SET origin_type='unknown' WHERE record_id LIKE '%-legacy-linked'");
  const originalMetadata = database.prepare("SELECT * FROM record_visibility ORDER BY record_type, record_id").all();
  await new Promise((resolve, reject) => {
    api.once("error", reject);
    api.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = `http://127.0.0.1:${api.address().port}`;
  const headers = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "model-history-test", "content-type": "application/json" };
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers, body: JSON.stringify({ password: "jingyu123" }) });
  assert.equal(login.status, 200);
  headers["x-session-token"] = (await login.json()).sessionToken;
  const get = async route => {
    const response = await fetch(`${baseUrl}${route}`, { headers });
    assert.equal(response.status, 200, route);
    return response.json();
  };
  const modelLists = [["/api/conversations", "conversations", "text"], ["/api/image-runs", "runs", "image"], ["/api/video-runs", "runs", "video"], ["/api/audio-transcription-runs", "runs", "audio"]];
  for (const [route, field, prefix] of modelLists) {
    const expectedUser = [`${prefix}-direct`, `${prefix}-legacy`].sort();
    assert.deepEqual((await get(route))[field].map(row => row.id).sort(), expectedUser, "default is shared user-created records, not original owner");
    assert.deepEqual((await get(`${route}?sourceScope=user`))[field].map(row => row.id).sort(), expectedUser);
    assert.deepEqual((await get(`${route}?sourceScope=generated_internal`))[field].map(row => row.id).sort(), cases.slice(2).map(([id]) => `${prefix}-${id}`).sort());
    assert.equal((await get(`${route}?sourceScope=all`))[field].length, 6);
    assert.equal((await get(`${route}?sourceScope=internal`))[field].length, 0, "legacy admin-only filter is unchanged");
  }
  for (const kind of ["image", "video"]) {
    const route = `/api/assets?kind=${kind}`;
    assert.equal((await get(route)).assets.length, 6, "asset library includes direct and intermediate outputs for ordinary workspace users");
    assert.equal((await get(`${route}&modelHistory=1`)).assets.length, 2);
    assert.equal((await get(`${route}&modelHistory=1&sourceScope=all`)).assets.length, 6);
    assert.equal((await get(`${route}&modelHistory=1&sourceScope=generated_internal`)).assets.length, 4);
    assert.equal((await get(`${route}&modelHistory=1&sourceScope=user&limit=1`)).assets.length, 1);
  }
  assert.equal((await get("/api/assets?modelHistory=1&sourceScope=all")).assets.length, 12, "unscoped library includes all image and video outputs");
  assert.deepEqual(database.prepare("SELECT * FROM record_visibility ORDER BY record_type, record_id").all(), originalMetadata, "group navigation never rewrites provenance");
  assert.equal((await fetch(`${baseUrl}/api/video-runs?sourceScope=generated_internal`)).status, 401);

  for (let index = 0; index < 53; index++) seed(`new-stage-${index}`, { workflowType: "test-flow", recordVisibility: "internal" });
  for (const table of ["conversations", "image_runs", "video_runs", "assets"]) {
    database.exec(`UPDATE ${table} SET ${table === "conversations" ? "updated_at" : "created_at"} = '2000-01-01T00:00:00.000Z' WHERE ${table === "assets" ? "source_run_id" : "id"} NOT LIKE '%-new-stage-%'`);
  }
  for (const [route, field, prefix] of modelLists) {
    assert.deepEqual((await get(`${route}?sourceScope=user`))[field].map(row => row.id).sort(), [`${prefix}-direct`, `${prefix}-legacy`].sort(), "source grouping must precede the 50-record page limit");
    assert.equal((await get(`${route}?sourceScope=generated_internal`))[field].length, 50);
  }
  for (const kind of ["image", "video"]) {
    const rows = (await get(`/api/assets?kind=${kind}&modelHistory=1&sourceScope=user&limit=1`)).assets;
    assert.equal(rows.length, 1);
    assert.ok([`${kind}-direct`, `${kind}-legacy`].includes(rows[0].sourceRunId));
  }
});
