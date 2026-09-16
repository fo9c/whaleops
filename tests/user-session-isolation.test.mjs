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

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function cookiePair(response, name) {
  const lines = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  return lines.find((line) => line.startsWith(`${name}=`))?.split(";", 1)[0] || "";
}

async function jsonRequest(baseUrl, route, { cookie = "", method = "GET", body = null, origin = "" } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { response, payload: await response.json() };
}

test("workspace conversations are isolated by the authenticated user session", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-user-session-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

  const { handleApi } = await import(`../server/app.mjs?user-session=${Date.now()}`);
  const store = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;
  context.after(async () => {
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const bootstrap = await fetch(`${baseUrl}/api/auth/session`);
  const deviceCookie = cookiePair(bootstrap, "yingyan_device");
  assert.ok(deviceCookie);

  const adminLogin = await jsonRequest(baseUrl, "/api/auth/local-admin-shortcut", {
    cookie: deviceCookie,
    method: "POST",
    origin: baseUrl,
  });
  assert.equal(adminLogin.response.status, 200);
  const adminCookie = `${deviceCookie}; ${cookiePair(adminLogin.response, "yingyan_session")}`;

  const aliceCreated = await jsonRequest(baseUrl, "/api/admin/users", {
    cookie: adminCookie,
    method: "POST",
    body: { username: "alice.session", password: "alice-pass-2026" },
  });
  const bobCreated = await jsonRequest(baseUrl, "/api/admin/users", {
    cookie: adminCookie,
    method: "POST",
    body: { username: "bob.session", password: "bob-pass-2026" },
  });
  assert.equal(aliceCreated.response.status, 201);
  assert.equal(bobCreated.response.status, 201);

  const aliceLogin = await jsonRequest(baseUrl, "/api/auth/login", {
    cookie: deviceCookie,
    method: "POST",
    body: { username: "alice.session", password: "alice-pass-2026" },
  });
  const bobLogin = await jsonRequest(baseUrl, "/api/auth/login", {
    cookie: deviceCookie,
    method: "POST",
    body: { username: "bob.session", password: "bob-pass-2026" },
  });
  assert.equal(aliceLogin.response.status, 200);
  assert.equal(bobLogin.response.status, 200);
  const aliceCookie = `${deviceCookie}; ${cookiePair(aliceLogin.response, "yingyan_session")}`;
  const bobCookie = `${deviceCookie}; ${cookiePair(bobLogin.response, "yingyan_session")}`;

  const aliceConversation = store.saveExchange({
    title: "Alice only",
    model: "test-model",
    prompt: "Alice message",
    answer: "Alice answer",
    ownerUserId: aliceCreated.payload.user.id,
  });
  const bobConversation = store.saveExchange({
    title: "Bob only",
    model: "test-model",
    prompt: "Bob message",
    answer: "Bob answer",
    ownerUserId: bobCreated.payload.user.id,
  });

  const aliceList = await jsonRequest(baseUrl, "/api/conversations", { cookie: aliceCookie });
  const bobList = await jsonRequest(baseUrl, "/api/conversations", { cookie: bobCookie });
  assert.deepEqual(aliceList.payload.conversations.map((item) => item.id), [aliceConversation.id]);
  assert.deepEqual(bobList.payload.conversations.map((item) => item.id), [bobConversation.id]);

  const crossList = await jsonRequest(baseUrl, `/api/conversations?ownerUserId=${encodeURIComponent(bobCreated.payload.user.id)}`, { cookie: aliceCookie });
  assert.equal(crossList.response.status, 403);
  assert.equal(crossList.payload.code, "OWNER_REQUIRED");

  const crossRead = await jsonRequest(baseUrl, `/api/conversations/${bobConversation.id}`, { cookie: aliceCookie });
  assert.equal(crossRead.response.status, 403);
  assert.equal(crossRead.payload.code, "OWNER_REQUIRED");

  const crossDelete = await jsonRequest(baseUrl, `/api/conversations/${bobConversation.id}`, { cookie: aliceCookie, method: "DELETE" });
  assert.equal(crossDelete.response.status, 403);
  assert.equal(store.getConversation(bobConversation.id).ownerUserId, bobCreated.payload.user.id);

  assert.throws(() => store.saveExchange({
    conversationId: bobConversation.id,
    title: "attempted overwrite",
    model: "test-model",
    prompt: "must fail",
    answer: "must fail",
    ownerUserId: aliceCreated.payload.user.id,
  }), (error) => error.code === "OWNER_REQUIRED" && error.statusCode === 403);

  const sharedRun = store.saveImageRun({
    id: "alice-shared-image-run",
    prompt: "Alice shared asset",
    model: "test-image-model",
    mode: "generate",
    protocol: "test",
    resultImages: ["https://example.invalid/alice-shared.png"],
    ownerUserId: aliceCreated.payload.user.id,
  });
  const sharedAsset = store.listAssetsBySource("image", sharedRun.id)[0];
  assert.ok(sharedAsset);
  const sharedBytes = Buffer.from("shared-team-image");
  const sharedFile = `${sharedAsset.id}.png`;
  fs.writeFileSync(path.join(dataDirectory, "assets", sharedFile), sharedBytes);
  store.markAssetLocal(sharedAsset.id, {
    localFile: sharedFile,
    mimeType: "image/png",
    byteSize: sharedBytes.length,
  });

  const bobAssetList = await jsonRequest(baseUrl, "/api/assets", { cookie: bobCookie });
  assert.ok(bobAssetList.payload.assets.some((item) => item.id === sharedAsset.id));

  const bobRunList = await jsonRequest(baseUrl, "/api/image-runs", { cookie: bobCookie });
  assert.ok(bobRunList.payload.runs.some((item) => item.id === sharedRun.id));
  const bobRunDetail = await jsonRequest(baseUrl, `/api/image-runs/${sharedRun.id}`, { cookie: bobCookie });
  assert.equal(bobRunDetail.response.status, 200);
  assert.equal(bobRunDetail.payload.id, sharedRun.id);

  const bobDownload = await fetch(`${baseUrl}/api/assets/${sharedAsset.id}/download`, {
    headers: { cookie: bobCookie },
  });
  assert.equal(bobDownload.status, 200);
  assert.deepEqual(Buffer.from(await bobDownload.arrayBuffer()), sharedBytes);

  const bobDeleteSharedAsset = await jsonRequest(baseUrl, `/api/assets/${sharedAsset.id}`, {
    cookie: bobCookie,
    method: "DELETE",
  });
  assert.equal(bobDeleteSharedAsset.response.status, 403);
  assert.equal(bobDeleteSharedAsset.payload.code, "OWNER_REQUIRED");
  assert.equal(store.getAsset(sharedAsset.id)?.ownerUserId, aliceCreated.payload.user.id);

  // Default administrator history is cross-account; member privacy and the
  // original owner of every row survive. All fixtures use this temporary DB.
  const owners = ["admin", aliceCreated.payload.user.id, bobCreated.payload.user.id];
  const fixtures = owners.map((ownerUserId, index) => {
    const sourceLocalFile = `admin-history-${index}.mp4`;
    fs.writeFileSync(path.join(store.storageInfo.longVideoDirectory, sourceLocalFile), sharedBytes);
    fs.writeFileSync(path.join(store.storageInfo.audioInputsDirectory, sourceLocalFile), sharedBytes);
    fs.writeFileSync(path.join(store.storageInfo.digitalHumanDirectory, `${index}.png`), sharedBytes);
    const audio = store.saveAudioTranscriptionRun({ ownerUserId, providerKey: "test", model: "test", mode: "file", taskStatus: "completed", sourceName: sourceLocalFile, sourceLocalFile, sourceMimeType: "video/mp4", transcriptText: `owner ${index}` });
    const project = store.createLongVideoProject({ ownerUserId, record: { title: `owner ${index}`, workflowType: "one-click-remake-turbo", source: { localFile: sourceLocalFile, mimeType: "video/mp4" }, materials: [{ id: "frame", localFile: sourceLocalFile, mimeType: "video/mp4" }] } });
    const breakdown = store.saveVideoBreakdownRecord({ ownerUserId, stableKey: "same-video.mp4:123:456", sourceName: "same-video.mp4", transcript: `owner ${index}`, asrRunId: audio.id });
    const knowledge = store.saveKnowledgeEntry({ ownerUserId, title: `owner ${index}`, sourceRecordId: breakdown.id });
    const digital = store.createDigitalHumanRecord({ id: `digital-history-${index}`, ownerUserId, record: { title: `owner ${index}`, status: "storyboarding", storyboardPrompt: "identical prompt across users" } });
    store.setDigitalHumanAvatar(digital.id, { localFile: `${index}.png`, mimeType: "image/png", byteSize: sharedBytes.length });
    const assetId = String(index + 1).repeat(64);
    fs.mkdirSync(path.join(dataDirectory, "collector-media"), { recursive: true });
    fs.writeFileSync(path.join(dataDirectory, "collector-media", `${assetId}.mp4`), sharedBytes);
    const collector = store.saveCollectorRecord({ ownerUserId, platform: "douyin", contentId: `video-${index}`, sourceUrl: "https://example.invalid/video", canonicalUrl: "https://example.invalid/video", result: { localAsset: { id: assetId, localUrl: `/api/collector/media/${assetId}`, mimeType: "video/mp4" } } });
    return { ownerUserId, project, audio, breakdown, knowledge, digital, collector, assetId };
  });
  store.saveImageRun({ id: "admin-only-storyboard", ownerUserId: "admin", model: "test", prompt: "identical prompt across users", mode: "generate", protocol: "test", resultImages: ["https://example.invalid/storyboard.png"] });
  const families = [
    ["/api/conversations", "conversations"],
    ["/api/long-video/projects", "projects"],
    ["/api/video-breakdown/records", "records"],
    ["/api/video-breakdown/knowledge", "entries"],
    ["/api/digital-human-records", "records"],
    ["/api/audio-transcription-runs", "runs"],
    ["/api/collector/records", "records"],
  ];
  for (const [route, field] of families) {
    const all = await jsonRequest(baseUrl, route, { cookie: adminCookie });
    assert.equal(all.response.status, 200, route);
    assert.ok(all.payload[field].some(item => item.ownerUserId === owners[1]), route);
    assert.ok(all.payload[field].some(item => item.ownerUserId === owners[2]), route);
    for (const item of all.payload[field]) {
      assert.equal(item.viewerReadOnly, item.ownerUserId !== "admin", route);
      assert.ok(item.ownerDisplayName, route);
      if (field === "projects") assert.equal(item.viewerCanDelete, true, "admin may explicitly delete remake history without enabling editing");
    }
    const aliceOnly = await jsonRequest(baseUrl, route, { cookie: aliceCookie });
    assert.equal(aliceOnly.response.status, 200, route);
    assert.ok(aliceOnly.payload[field].length, route);
    assert.ok(aliceOnly.payload[field].every(item => item.ownerUserId === owners[1] && !item.viewerReadOnly), route);
    if (field === "projects") assert.ok(aliceOnly.payload[field].every(item => item.viewerCanDelete), "members may delete their own projects");
    const bypass = await jsonRequest(baseUrl, `${route}?ownerUserId=all`, { cookie: aliceCookie });
    assert.equal(bypass.response.status, 403, route);
    const adminMe = await jsonRequest(baseUrl, `${route}?ownerUserId=me`, { cookie: adminCookie });
    assert.ok(adminMe.payload[field].every(item => item.ownerUserId === "admin"), route);
    const anonymous = await jsonRequest(baseUrl, route);
    assert.equal(anonymous.response.status, 401, route);
  }
  // Same prompt must never reconcile a member's storyboard with admin's image.
  assert.equal(store.getDigitalHumanRecord(fixtures[1].digital.id).status, "storyboarding");
  const foreign = fixtures[2];
  for (const route of [
    `/api/long-video/projects/${foreign.project.id}/media/source`,
    `/api/long-video/projects/${foreign.project.id}/media/frame`,
    `/api/audio-transcription-runs/${foreign.audio.id}/media`,
    `/api/digital-human-records/${foreign.digital.id}/avatar`,
    `/api/collector/media/${foreign.assetId}`,
  ]) {
    const adminMedia = await fetch(`${baseUrl}${route}`, { headers: { cookie: adminCookie } });
    assert.equal(adminMedia.status, 200, route);
    assert.deepEqual(Buffer.from(await adminMedia.arrayBuffer()), sharedBytes);
    const memberMedia = await fetch(`${baseUrl}${route}`, { headers: { cookie: aliceCookie } });
    assert.ok([403, 404].includes(memberMedia.status), route);
    await memberMedia.arrayBuffer();
  }
  const originalProject = store.getLongVideoProject(foreign.project.id, foreign.ownerUserId);
  const deniedProjectEdit = await jsonRequest(baseUrl, `/api/long-video/projects/${foreign.project.id}`, { cookie: adminCookie, method: "PUT", body: { title: "must not overwrite" } });
  assert.equal(deniedProjectEdit.response.status, 404);
  const deniedProjectUpload = await jsonRequest(baseUrl, `/api/long-video/projects/${foreign.project.id}/upload`, { cookie: adminCookie, method: "POST" });
  assert.equal(deniedProjectUpload.response.status, 404, "delete permission cannot replace another user's inputs");
  for (const suffix of ["", `?ownerUserId=${foreign.ownerUserId}`, "?ownerUserId=all&role=admin"]) {
    const denied = await jsonRequest(baseUrl, `/api/long-video/projects/${foreign.project.id}${suffix}`, { cookie: aliceCookie, method: "DELETE" });
    assert.equal(denied.response.status, 404, "members cannot delete another user's remake or impersonate admin");
  }
  assert.deepEqual(store.getLongVideoProject(foreign.project.id, foreign.ownerUserId), originalProject);

  // The older remake and Turbo share deletion, while unrelated production
  // records remain owner-only. Viewer capabilities are response-only metadata.
  const retainedRun = store.saveVideoRun({ ownerUserId: foreign.ownerUserId, model: "test-video", mode: "one-click-remake", region: "cn-beijing", taskId: "retained-remake-task", taskStatus: "SUCCEEDED", videoUrl: "https://example.invalid/retained-remake.mp4", createEndpoint: "https://example.invalid/tasks", queryEndpoint: "https://example.invalid/tasks/retained-remake-task" });
  const retainedAssets = store.listAssetsBySource("video", retainedRun.id);
  const legacyCreated = await jsonRequest(baseUrl, "/api/long-video/projects", { cookie: bobCookie, method: "POST", body: { id: "legacy-remake-delete", title: "Legacy remake", workflowType: "one-click-remake", videoRunId: retainedRun.id, viewerCanDelete: false, viewerReadOnly: true, ownerDisplayName: "forged owner" } });
  assert.equal(legacyCreated.response.status, 201);
  assert.equal(legacyCreated.payload.project.viewerCanDelete, true);
  assert.equal(legacyCreated.payload.project.viewerReadOnly, false);
  const legacyStored = store.getLongVideoProject(legacyCreated.payload.project.id, foreign.ownerUserId);
  for (const key of ["viewerCanDelete", "viewerReadOnly", "ownerDisplayName"]) assert.ok(!(key in legacyStored), `${key} is not persisted`);
  const unrelated = store.createLongVideoProject({ ownerUserId: foreign.ownerUserId, record: { workflowType: "long-video", title: "Other production" } });
  const unknownType = store.createLongVideoProject({ ownerUserId: foreign.ownerUserId, record: { title: "Untyped production" } });
  const projectViews = (await jsonRequest(baseUrl, "/api/long-video/projects", { cookie: adminCookie })).payload.projects;
  for (const project of [unrelated, unknownType]) {
    assert.equal(projectViews.find(item => item.id === project.id).viewerCanDelete, false);
    assert.equal((await jsonRequest(baseUrl, `/api/long-video/projects/${project.id}`, { cookie: adminCookie, method: "DELETE" })).response.status, 404);
    assert.deepEqual(store.getLongVideoProject(project.id, foreign.ownerUserId), project);
  }
  for (const project of [foreign.project, legacyCreated.payload.project]) {
    const route = `/api/long-video/projects/${project.id}`;
    assert.equal((await jsonRequest(baseUrl, route, { method: "DELETE" })).response.status, 401);
    assert.equal((await jsonRequest(baseUrl, route, { cookie: adminCookie, method: "DELETE" })).response.status, 200);
    assert.equal(store.getLongVideoProject(project.id, foreign.ownerUserId), null);
    assert.equal((await jsonRequest(baseUrl, route, { cookie: adminCookie, method: "DELETE" })).response.status, 404, "repeat deletion is harmless");
    const deleteEvent = store.listAuditEvents({ action: "long_video.project.delete", outcome: "success" }).find(item => item.targetId === project.id);
    assert.equal(deleteEvent.actorUserId, "admin");
    assert.equal(deleteEvent.details.ownerUserId, foreign.ownerUserId);
    assert.equal(deleteEvent.details.administratorDelete, true);
    assert.equal(deleteEvent.details.billableCall, false);
  }
  assert.equal(fs.existsSync(path.join(store.storageInfo.longVideoDirectory, originalProject.source.localFile)), false, "deleted record's archived inputs are cleaned up");
  assert.ok(store.getLongVideoProject(fixtures[1].project.id, owners[1]), "other owners' records survive");
  assert.deepEqual(fs.readFileSync(path.join(store.storageInfo.longVideoDirectory, fixtures[1].project.source.localFile)), sharedBytes, "other owners' inputs survive");
  assert.deepEqual(store.getVideoRun(retainedRun.id), retainedRun, "generation task and audit lineage survive");
  assert.deepEqual(store.listAssetsBySource("video", retainedRun.id), retainedAssets, "generated assets survive");
  const ownProjectDelete = await jsonRequest(baseUrl, `/api/long-video/projects/${fixtures[1].project.id}`, { cookie: aliceCookie, method: "DELETE" });
  assert.equal(ownProjectDelete.response.status, 200, "members may still delete their own remake");
  const adminConversation = await jsonRequest(baseUrl, `/api/conversations/${bobConversation.id}`, { cookie: adminCookie });
  assert.equal(adminConversation.response.status, 200);
  assert.equal(adminConversation.payload.viewerReadOnly, true);
  const continueOther = await jsonRequest(baseUrl, "/api/chat/stream", { cookie: adminCookie, method: "POST", body: { conversationId: bobConversation.id, prompt: "must not reach a model" } });
  assert.equal(continueOther.response.status, 403);
  assert.equal(continueOther.payload.code, "OWNER_REQUIRED");
  assert.equal(store.getConversation(bobConversation.id).messages.length, 2);

  // Breakdown deletion is also an explicit cross-account mutation permitted
  // to administrators. Other history writes above remain owner-only.
  const breakdownRoute = `/api/video-breakdown/records/${foreign.breakdown.id}`;
  const originalBreakdown = store.getVideoBreakdownRecord(foreign.breakdown.id, foreign.ownerUserId);
  const originalAudio = store.getAudioTranscriptionRun(foreign.audio.id);
  const originalAssets = store.listAssetsBySource('image', 'alice-shared-image-run');
  const anonymousDelete = await jsonRequest(baseUrl, breakdownRoute, { method: 'DELETE' });
  assert.equal(anonymousDelete.response.status, 401);
  for (const suffix of ['', `?ownerUserId=${foreign.ownerUserId}`, '?ownerUserId=all&role=admin']) {
    const denied = await jsonRequest(baseUrl, `${breakdownRoute}${suffix}`, { cookie: aliceCookie, method: 'DELETE' });
    assert.equal(denied.response.status, 404, 'members cannot impersonate the target owner or admin');
  }
  assert.deepEqual(store.getVideoBreakdownRecord(foreign.breakdown.id, foreign.ownerUserId), originalBreakdown);
  const adminEdit = await jsonRequest(baseUrl, breakdownRoute, { cookie: adminCookie, method: 'PUT', body: { ...originalBreakdown, transcript: 'must not overwrite' } });
  assert.equal(adminEdit.response.status, 404, 'delete permission does not enable editing another account');
  const deleted = await jsonRequest(baseUrl, breakdownRoute, { cookie: adminCookie, method: 'DELETE' });
  assert.equal(deleted.response.status, 200);
  assert.equal(store.getVideoBreakdownRecord(foreign.breakdown.id, foreign.ownerUserId), null);
  assert.ok(store.getVideoBreakdownRecord(fixtures[1].breakdown.id, owners[1]), 'same source key in another account survives');
  assert.deepEqual(store.getAudioTranscriptionRun(foreign.audio.id), originalAudio);
  assert.deepEqual(fs.readFileSync(path.join(store.storageInfo.audioInputsDirectory, originalAudio.sourceLocalFile)), sharedBytes, 'server source archive survives');
  assert.deepEqual(store.listAssetsBySource('image', 'alice-shared-image-run'), originalAssets);
  const event = store.listAuditEvents({ action: 'data_collection.breakdown.record.delete', outcome: 'success' }).find(item => item.targetId === foreign.breakdown.id);
  assert.equal(event.actorUserId, 'admin');
  assert.equal(event.details.ownerUserId, foreign.ownerUserId);
  assert.equal(event.details.administratorDelete, true);
  assert.equal(event.details.billableCall, false);
  const bobAfterDelete = await jsonRequest(baseUrl, '/api/video-breakdown/records', { cookie: bobCookie });
  assert.ok(bobAfterDelete.payload.deletedRecordIds.includes(foreign.breakdown.id));
  assert.ok(!bobAfterDelete.payload.records.some(record => record.id === foreign.breakdown.id));
  const staleSave = await jsonRequest(baseUrl, '/api/video-breakdown/records', { cookie: bobCookie, method: 'POST', body: originalBreakdown });
  assert.equal(staleSave.response.status, 410, 'old browser cache or late model completion cannot restore a deleted record');
  assert.equal(staleSave.payload.code, 'BREAKDOWN_RECORD_DELETED');
  const freshSave = await jsonRequest(baseUrl, '/api/video-breakdown/records', { cookie: bobCookie, method: 'POST', body: { ...originalBreakdown, id: 'new-explicit-analysis' } });
  assert.equal(freshSave.response.status, 201, 'new explicit analysis may reuse the source');
  const ownDelete = await jsonRequest(baseUrl, `/api/video-breakdown/records/${fixtures[1].breakdown.id}`, { cookie: aliceCookie, method: 'DELETE' });
  assert.equal(ownDelete.response.status, 200, 'members can still delete their own records');
  assert.equal((await jsonRequest(baseUrl, breakdownRoute, { cookie: adminCookie, method: 'DELETE' })).response.status, 404, 'repeat deletion is harmless');
});
