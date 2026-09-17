import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) { return new Promise((resolve) => server.close(resolve)); }

function headers(deviceId, sessionToken = "") {
  return {
    origin: "null",
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": deviceId,
    ...(sessionToken ? { "x-session-token": sessionToken } : {}),
  };
}

async function jsonRequest(baseUrl, route, identity = {}, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || "GET",
    headers: {
      ...headers(identity.deviceId || "history-device", identity.sessionToken || ""),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return { response, payload: await response.json().catch(() => ({})) };
}

async function login(baseUrl, { admin = false, deviceId }) {
  const result = await jsonRequest(baseUrl, "/api/auth/login", { deviceId }, {
    method: "POST",
    body: { admin, password: "jingyu123" },
  });
  assert.equal(result.response.status, 200);
  return { deviceId, sessionToken: result.payload.sessionToken, user: result.payload.user };
}

test("video history is shared while non-video records and foreign writes retain their owner boundary", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const previousUserPassword = process.env.YINGYAN_USER_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-shared-video-history-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  delete process.env.YINGYAN_ADMIN_PASSWORD;
  delete process.env.YINGYAN_USER_PASSWORD;

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?shared-video-history=${Date.now()}`);
  const store = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;
  context.after(async () => {
    await close(api);
    await closeApiResources();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousAdminPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD;
    else process.env.YINGYAN_ADMIN_PASSWORD = previousAdminPassword;
    if (previousUserPassword === undefined) delete process.env.YINGYAN_USER_PASSWORD;
    else process.env.YINGYAN_USER_PASSWORD = previousUserPassword;
  });

  const admin = await login(baseUrl, { admin: true, deviceId: "shared-admin-device" });
  const workspace = await login(baseUrl, { deviceId: "shared-workspace-device" });
  assert.equal(admin.user.id, "admin");
  assert.equal(workspace.user.id, "workspace-user");

  const adminConversation = store.saveExchange({
    title: "Admin private text",
    model: "test-model",
    prompt: "admin prompt",
    answer: "admin answer",
    ownerUserId: admin.user.id,
  });
  const workspaceConversation = store.saveExchange({
    title: "Workspace private text",
    model: "test-model",
    prompt: "workspace prompt",
    answer: "workspace answer",
    ownerUserId: workspace.user.id,
  });
  const workspaceConversations = await jsonRequest(baseUrl, "/api/conversations", workspace);
  assert.deepEqual(workspaceConversations.payload.conversations.map((item) => item.id), [workspaceConversation.id]);
  const crossConversation = await jsonRequest(baseUrl, `/api/conversations/${adminConversation.id}`, workspace);
  assert.equal(crossConversation.response.status, 403);

  const bytes = Buffer.from("shared-video-bytes");
  const sourceLocalFile = "admin-source.mp4";
  fs.writeFileSync(path.join(store.storageInfo.longVideoDirectory, sourceLocalFile), bytes);
  const project = store.createLongVideoProject({
    ownerUserId: admin.user.id,
    record: {
      title: "Admin remake",
      workflowType: "one-click-remake-turbo",
      source: { localFile: sourceLocalFile, mimeType: "video/mp4" },
    },
  });
  const breakdown = store.saveVideoBreakdownRecord({
    ownerUserId: admin.user.id,
    stableKey: "admin-source.mp4:18",
    sourceName: "admin-source.mp4",
    transcript: "shared transcript",
  });
  const knowledge = store.saveKnowledgeEntry({
    ownerUserId: admin.user.id,
    sourceRecordId: breakdown.id,
    title: "Shared video insight",
  });
  const avatarLocalFile = "admin-digital-human.png";
  fs.writeFileSync(path.join(store.storageInfo.digitalHumanDirectory, avatarLocalFile), bytes);
  const digital = store.createDigitalHumanRecord({
    id: "shared-digital-human",
    ownerUserId: admin.user.id,
    record: { title: "Admin digital human", status: "completed" },
  });
  store.setDigitalHumanAvatar(digital.id, { localFile: avatarLocalFile, mimeType: "image/png", byteSize: bytes.length });
  const collectorAssetId = "a".repeat(64);
  fs.mkdirSync(path.join(dataDirectory, "collector-media"), { recursive: true });
  fs.writeFileSync(path.join(dataDirectory, "collector-media", `${collectorAssetId}.mp4`), bytes);
  const collector = store.saveCollectorRecord({
    ownerUserId: admin.user.id,
    platform: "douyin",
    contentId: "shared-video",
    sourceUrl: "https://example.invalid/video",
    canonicalUrl: "https://example.invalid/video",
    result: {
      localAsset: {
        id: collectorAssetId,
        localUrl: `/api/collector/media/${collectorAssetId}`,
        fileName: `${collectorAssetId}.mp4`,
        mimeType: "video/mp4",
      },
    },
  });
  const videoRun = store.saveVideoRun({
    ownerUserId: admin.user.id,
    model: "test-video-model",
    mode: "text-to-video",
    region: "cn-beijing",
    taskId: "shared-video-task",
    taskStatus: "SUCCEEDED",
    videoUrl: "https://example.invalid/shared.mp4",
    createEndpoint: "https://example.invalid/tasks",
    queryEndpoint: "https://example.invalid/tasks/shared-video-task",
  });

  const sharedFamilies = [
    ["/api/video-runs", "runs", videoRun.id],
    ["/api/long-video/projects", "projects", project.id],
    ["/api/video-breakdown/records", "records", breakdown.id],
    ["/api/video-breakdown/knowledge", "entries", knowledge.id],
    ["/api/digital-human-records", "records", digital.id],
    ["/api/collector/records", "records", collector.id],
  ];
  for (const [route, field, id] of sharedFamilies) {
    const result = await jsonRequest(baseUrl, route, workspace);
    assert.equal(result.response.status, 200, route);
    const row = result.payload[field].find((item) => item.id === id);
    assert.ok(row, route);
    if (row.ownerUserId) {
      assert.equal(row.ownerUserId, "admin", route);
      if (row.viewerReadOnly !== undefined) assert.equal(row.viewerReadOnly, true, route);
    }
  }

  for (const route of [
    `/api/long-video/projects/${project.id}/media/source`,
    `/api/digital-human-records/${digital.id}/avatar`,
    `/api/collector/media/${collectorAssetId}`,
  ]) {
    const response = await fetch(`${baseUrl}${route}`, { headers: headers(workspace.deviceId, workspace.sessionToken) });
    assert.equal(response.status, 200, route);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes, route);
  }

  const foreignProjectUpdate = await jsonRequest(baseUrl, `/api/long-video/projects/${project.id}`, workspace, {
    method: "PUT",
    body: { title: "must not overwrite" },
  });
  assert.equal(foreignProjectUpdate.response.status, 404);
  const foreignBreakdownDelete = await jsonRequest(baseUrl, `/api/video-breakdown/records/${breakdown.id}`, workspace, { method: "DELETE" });
  assert.equal(foreignBreakdownDelete.response.status, 404);
  const foreignDigitalUpdate = await jsonRequest(baseUrl, `/api/digital-human-records/${digital.id}`, workspace, {
    method: "PUT",
    body: { title: "must not overwrite" },
  });
  assert.equal(foreignDigitalUpdate.response.status, 403);
  assert.equal(store.getLongVideoProject(project.id, admin.user.id).title, "Admin remake");
  assert.ok(store.getVideoBreakdownRecord(breakdown.id, admin.user.id));
  assert.equal(store.getDigitalHumanRecord(digital.id).title, "Admin digital human");
});
