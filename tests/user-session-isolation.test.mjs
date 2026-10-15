import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) { return new Promise((resolve) => server.close(resolve)); }

function headers(deviceId, sessionToken = "") {
  return {
    ...DESKTOP_ORIGIN_HEADERS,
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

test("the two fixed accounts share business histories, media and mutations while retaining creator and actor attribution", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const previousUserPassword = process.env.YINGYAN_USER_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-shared-video-history-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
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
  const accounts = await jsonRequest(baseUrl, "/api/admin/users", admin);
  assert.deepEqual(accounts.payload.users.map(item => item.id).sort(), ["admin", "workspace-user"]);
  assert.equal((await jsonRequest(baseUrl, "/api/admin/users", workspace)).response.status, 403);
  assert.equal((await jsonRequest(baseUrl, "/api/admin/audit", workspace)).response.status, 403);
  assert.equal((await jsonRequest(baseUrl, "/api/admin/users", admin, { method: "POST", body: { name: "third" } })).response.status, 405);

  const adminConversation = store.saveExchange({
    title: "Admin shared text",
    model: "test-model",
    prompt: "admin prompt",
    answer: "admin answer",
    ownerUserId: admin.user.id,
  });
  const workspaceConversation = store.saveExchange({
    title: "Workspace shared text",
    model: "test-model",
    prompt: "workspace prompt",
    answer: "workspace answer",
    ownerUserId: workspace.user.id,
  });
  const workspaceConversations = await jsonRequest(baseUrl, "/api/conversations", workspace);
  assert.deepEqual(workspaceConversations.payload.conversations.map((item) => item.id).sort(), [adminConversation.id, workspaceConversation.id].sort());
  const crossConversation = await jsonRequest(baseUrl, `/api/conversations/${adminConversation.id}`, workspace);
  assert.equal(crossConversation.response.status, 200);
  assert.equal(crossConversation.payload.viewerReadOnly, false);
  assert.equal(crossConversation.payload.viewerCanDelete, true);
  assert.equal(crossConversation.payload.ownerUserId, admin.user.id);
  const continued = store.saveExchange({
    conversationId: adminConversation.id,
    title: "Shared continuation",
    model: "test-model",
    prompt: "workspace continuation",
    answer: "shared answer",
    ownerUserId: workspace.user.id,
  });
  assert.equal(continued.id, adminConversation.id);
  assert.equal(store.getConversation(adminConversation.id).ownerUserId, admin.user.id, "continuing preserves the original creator");
  assert.equal(store.getConversation(adminConversation.id).messages.length, 4);
  let modelCalls = 0;
  const upstream = http.createServer((request, response) => {
    request.resume();
    modelCalls += 1;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: "shared API continuation" } }], usage: { prompt_tokens: 8, completion_tokens: 4 } }));
  });
  const upstreamPort = await listen(upstream);
  context.after(() => close(upstream));
  store.saveProvider({ name: "Isolated shared history test", baseUrl: `http://127.0.0.1:${upstreamPort}/v1`, apiKey: "test-key", defaultModel: "test-model" });
  store.grantCredits(admin.user.id, 10);
  const apiContinuation = await jsonRequest(baseUrl, "/api/chat", admin, {
    method: "POST", body: { conversationId: workspaceConversation.id, prompt: "admin continues workspace conversation", model: "test-model", history: [] },
  });
  assert.equal(apiContinuation.response.status, 200, JSON.stringify(apiContinuation.payload));
  assert.equal(modelCalls, 1);
  const continuedByAdmin = store.getConversation(workspaceConversation.id);
  assert.equal(continuedByAdmin.ownerUserId, workspace.user.id);
  assert.equal(continuedByAdmin.messages.length, 4);
  const attributionDb = new DatabaseSync(path.join(dataDirectory, "whaleops.db"), { readOnly: true });
  try {
    const lastCall = attributionDb.prepare("SELECT owner_user_id AS ownerUserId FROM model_runs WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1").get(workspaceConversation.id);
    assert.equal(lastCall.ownerUserId, admin.user.id, "model call records its actual operator independently of the conversation creator");
  } finally { attributionDb.close(); }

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
  const audioLocalFile = "admin-audio.wav";
  fs.writeFileSync(path.join(store.storageInfo.audioInputsDirectory, audioLocalFile), bytes);
  const audioRun = store.saveAudioTranscriptionRun({
    ownerUserId: admin.user.id, providerKey: "test", model: "test-asr", mode: "file",
    taskStatus: "completed", sourceName: audioLocalFile, sourceLocalFile: audioLocalFile,
    sourceMimeType: "audio/wav", transcriptText: "Shared audio transcript",
  });
  const imageRun = store.saveImageRun({
    ownerUserId: admin.user.id, prompt: "shared image", model: "test-image", mode: "text-to-image",
    protocol: "openai", resultImages: ["https://example.invalid/shared.png"],
  });
  const imageAsset = store.listAssetsBySource("image", imageRun.id)[0];
  assert.ok(imageAsset);
  const imageLocalFile = "admin-image.png";
  fs.writeFileSync(path.join(store.storageInfo.assetsDirectory, imageLocalFile), bytes);
  store.markAssetLocal(imageAsset.id, { localFile: imageLocalFile, mimeType: "image/png", byteSize: bytes.length });
  const { material } = store.createMaterial({ ownerUserId: admin.user.id, kind: "image", title: "Shared material" });
  const character = store.createCharacter({ ownerUserId: admin.user.id, name: "Shared character" });
  const { createImageDecomposeHistoryStore } = await import("../server/image-decompose-history-store.mjs");
  const decomposeStore = createImageDecomposeHistoryStore({ dataDirectory });
  const decomposeId = "11111111-2222-4333-8444-555555555555";
  const imageBytes = Buffer.from("iVBORw0KGgo=", "base64");
  try {
    decomposeStore.createCompleted({
      id: decomposeId, ownerUserId: admin.user.id,
      source: { name: "shared.png", type: "image/png", size: imageBytes.length, width: 100, height: 100 },
      previewDataUrl: `data:image/png;base64,${imageBytes.toString("base64")}`,
      input: { analysisType: "auto", depth: "precise" },
      result: { summary: "Shared decomposition", prompt: "shared prompt" },
    });
  } finally { decomposeStore.close(); }

  const sharedFamilies = [
    ["/api/image-runs", "runs", imageRun.id],
    ["/api/audio-transcription-runs", "runs", audioRun.id],
    ["/api/assets", "assets", imageAsset.id],
    ["/api/materials", "materials", material.id],
    ["/api/characters", "characters", character.id],
    ["/api/image-decompose/records", "records", decomposeId],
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
      if (row.viewerReadOnly !== undefined) assert.equal(row.viewerReadOnly, false, route);
    }
  }
  const imageDetail = await jsonRequest(baseUrl, `/api/image-decompose/records/${decomposeId}`, workspace);
  assert.equal(imageDetail.response.status, 200);
  assert.equal(imageDetail.payload.record.ownerUserId, admin.user.id);
  const sourceResponse = await fetch(`${baseUrl}/api/image-decompose/records/${decomposeId}/source`, { headers: headers(workspace.deviceId, workspace.sessionToken) });
  assert.equal(sourceResponse.status, 200);
  assert.deepEqual(Buffer.from(await sourceResponse.arrayBuffer()), imageBytes);

  const { createRecordVisibilityStore } = await import("../server/record-visibility-store.mjs");
  const visibility = createRecordVisibilityStore({ dataDirectory });
  try {
    for (const [type, id] of [
      ["conversation", adminConversation.id], ["image_run", imageRun.id],
      ["video_run", videoRun.id], ["audio_transcription_run", audioRun.id],
    ]) visibility.set(type, id, { recordVisibility: "internal", workflowType: "test-workflow", parentRecordId: project.id });
  } finally { visibility.close(); }
  for (const [route, field, id] of [
    ["/api/conversations", "conversations", adminConversation.id],
    ["/api/image-runs", "runs", imageRun.id],
    ["/api/video-runs", "runs", videoRun.id],
    ["/api/audio-transcription-runs", "runs", audioRun.id],
    ["/api/assets", "assets", imageAsset.id],
  ]) {
    for (const suffix of ["", "?recordVisibility=internal"]) {
      const memberHistory = await jsonRequest(baseUrl, `${route}${suffix}`, workspace);
      assert.equal(memberHistory.response.status, 200);
      assert.equal(memberHistory.payload[field].some(item => item.id === id), false, `${route}: workflow artifacts stay out of member history`);
    }
    const adminHistory = await jsonRequest(baseUrl, `${route}?recordVisibility=internal`, admin);
    assert.equal(adminHistory.response.status, 200);
    const row = adminHistory.payload[field].find(item => item.id === id);
    assert.ok(row, `${route}: admin retains access to internal artifacts`);
    assert.equal(row.recordVisibility, "internal");
    assert.equal(row.parentRecordId, project.id);
  }
  for (const route of [
    `/api/conversations/${adminConversation.id}`, `/api/image-runs/${imageRun.id}`,
    `/api/video-runs/${videoRun.id}`, `/api/audio-transcription-runs/${audioRun.id}`,
  ]) {
    assert.equal((await jsonRequest(baseUrl, route, workspace)).response.status, 200, `${route}: the parent workflow can still read its intermediate output`);
  }

  for (const route of [
    `/api/long-video/projects/${project.id}/media/source`,
    `/api/digital-human-records/${digital.id}/avatar`,
    `/api/collector/media/${collectorAssetId}`,
    `/api/audio-transcription-runs/${audioRun.id}/media`,
    `/api/assets/${imageAsset.id}/media`,
    `/api/assets/${imageAsset.id}/download`,
  ]) {
    const response = await fetch(`${baseUrl}${route}`, { headers: headers(workspace.deviceId, workspace.sessionToken) });
    assert.equal(response.status, 200, route);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes, route);
  }

  const foreignProjectUpdate = await jsonRequest(baseUrl, `/api/long-video/projects/${project.id}`, workspace, {
    method: "PUT",
    body: { title: "Workspace updated remake" },
  });
  assert.equal(foreignProjectUpdate.response.status, 200, JSON.stringify(foreignProjectUpdate.payload));
  const foreignDigitalUpdate = await jsonRequest(baseUrl, `/api/digital-human-records/${digital.id}`, workspace, {
    method: "PUT",
    body: { title: "Workspace updated digital human" },
  });
  assert.equal(foreignDigitalUpdate.response.status, 200, JSON.stringify(foreignDigitalUpdate.payload));
  assert.equal(store.getLongVideoProject(project.id, admin.user.id).title, "Workspace updated remake");
  assert.equal(store.getDigitalHumanRecord(digital.id).title, "Workspace updated digital human");
  for (const [route, body] of [
    [`/api/materials/${material.id}`, { title: "Workspace updated material" }],
    [`/api/characters/${character.id}`, { name: "Workspace updated character" }],
  ]) {
    const changed = await jsonRequest(baseUrl, route, workspace, { method: "PUT", body });
    assert.equal(changed.response.status, 200, `${route}: ${JSON.stringify(changed.payload)}`);
  }
  assert.equal(store.getMaterial(material.id).ownerUserId, admin.user.id);
  assert.equal(store.getCharacter(character.id).ownerUserId, admin.user.id);
  const knowledgeReview = await jsonRequest(baseUrl, `/api/video-breakdown/knowledge/${knowledge.id}/status`, workspace, {
    method: "PATCH", body: { status: "approved" },
  });
  assert.equal(knowledgeReview.response.status, 200, JSON.stringify(knowledgeReview.payload));
  assert.equal(knowledgeReview.payload.entry.ownerUserId, admin.user.id);
  assert.equal(knowledgeReview.payload.entry.reviewedByUserId, workspace.user.id);
  const breakdownUpdate = await jsonRequest(baseUrl, `/api/video-breakdown/records/${breakdown.id}`, workspace, {
    method: "PUT", body: { ...breakdown, transcript: "Shared update" },
  });
  assert.equal(breakdownUpdate.response.status, 200, JSON.stringify(breakdownUpdate.payload));
  assert.equal(breakdownUpdate.payload.record.ownerUserId, admin.user.id);
  assert.equal(breakdownUpdate.payload.record.id, breakdown.id);

  for (const route of [
    `/api/conversations/${adminConversation.id}`,
    `/api/image-runs/${imageRun.id}`,
    `/api/audio-transcription-runs/${audioRun.id}`,
    `/api/assets/${imageAsset.id}`,
    `/api/materials/${material.id}`,
    `/api/characters/${character.id}`,
    `/api/image-decompose/records/${decomposeId}`,
    `/api/long-video/projects/${project.id}`,
    `/api/video-breakdown/records/${breakdown.id}`,
    `/api/digital-human-records/${digital.id}`,
    `/api/collector/records/${collector.id}`,
    `/api/video-runs/${videoRun.id}`,
  ]) {
    const deleted = await jsonRequest(baseUrl, route, workspace, { method: "DELETE" });
    assert.equal(deleted.response.status, 200, `${route}: ${JSON.stringify(deleted.payload)}`);
  }
  assert.equal(store.getConversation(adminConversation.id), null);
  const audit = await jsonRequest(baseUrl, "/api/admin/audit", admin);
  const deletionAudit = audit.payload.events.find(event => event.action === "conversation.delete" && event.targetId === adminConversation.id);
  assert.ok(deletionAudit, "shared deletion remains auditable");
  assert.equal(deletionAudit.actorUserId, workspace.user.id);
  assert.equal(deletionAudit.details.ownerUserId, admin.user.id);
});
