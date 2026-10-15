import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("record deletion preserves archives and billing, and cleans only unreferenced managed media", async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-record-lifecycle-"));
  const previous = process.env.YINGYAN_DATA_DIR;
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  const store = await import("../server/store.mjs");
  const { handleApi, closeApiResources } = await import("../server/app.mjs");
  const database = new DatabaseSync(path.join(directory, "whaleops.db"));
  const server = http.createServer(handleApi);
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  context.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await closeApiResources();
    database.close();
    if (previous === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const headers = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "lifecycle-test-device", "content-type": "application/json" };
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers, body: JSON.stringify({ password: "jingyu123" }) });
  assert.equal(login.status, 200);
  headers["x-session-token"] = (await login.json()).sessionToken;
  const request = async (route, method = "GET", body) => {
    const response = await fetch(`${baseUrl}${route}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const payload = await response.json();
    return { response, payload };
  };
  store.grantCredits("admin", 50, { referenceId: "lifecycle-test-grant" });
  store.consumeCredits("workspace-user", 3, { referenceId: "archive-run-charge" });
  const ledgerBefore = database.prepare("SELECT * FROM credit_ledger ORDER BY id").all();
  const balanceBefore = store.getCreditAccount("workspace-user").balance;

  await context.test("default removal retains shared avatars, snapshots, and direct source playback", async () => {
    const filePath = path.join(store.storageInfo.digitalHumanDirectory, "shared-avatar.png");
    const bytes = Buffer.from("archived-avatar-test");
    fs.writeFileSync(filePath, bytes);
    for (const id of ["archive-parent-one", "archive-parent-two"]) {
      store.createDigitalHumanRecord({ id, ownerUserId: "admin", record: { title: id, script: "完整口播稿", status: "completed" } });
      store.setDigitalHumanAvatar(id, { localFile: "shared-avatar.png", mimeType: "image/png", byteSize: bytes.length });
    }
    const preview = await request("/api/record-deletion-preview?type=digital_human_record&id=archive-parent-one");
    assert.equal(preview.response.status, 200);
    assert.equal(preview.payload.retainedCount, 1);
    assert.equal(preview.payload.deletableCount, 0);
    const removed = await request("/api/digital-human-records/archive-parent-one", "DELETE");
    assert.equal(removed.response.status, 200);
    assert.equal(removed.payload.deleteLocalFiles, false);
    assert.equal(fs.existsSync(filePath), true);
    assert.equal(store.getDigitalHumanRecord("archive-parent-one").script, "完整口播稿");
    assert.equal(store.listDigitalHumanRecords(null).some(row => row.id === "archive-parent-one"), false);
    const source = await fetch(`${baseUrl}/api/digital-human-records/archive-parent-one/avatar`, { headers });
    assert.equal(source.status, 200);
    assert.deepEqual(Buffer.from(await source.arrayBuffer()), bytes);
    const last = await request("/api/digital-human-records/archive-parent-two", "DELETE", { deleteLocalFiles: true });
    assert.equal(last.response.status, 200);
    assert.equal(last.payload.reclaimedBytes, bytes.length);
    assert.equal(last.payload.removedCount, 1);
    assert.equal(fs.existsSync(filePath), false);
    assert.equal(store.getDigitalHumanRecord("archive-parent-two").script, "完整口播稿");
  });

  await context.test("an active parent protects media reached through deleted model records and asset entries", async () => {
    store.saveImageRun({ id: "archive-image-run", ownerUserId: "admin", prompt: "分镜", model: "test", mode: "test", protocol: "test", resultImages: ["https://example.invalid/storyboard.png"] });
    const asset = store.listAssetsBySource("image", "archive-image-run")[0];
    const filePath = path.join(store.storageInfo.assetsDirectory, `${asset.id}.png`);
    fs.writeFileSync(filePath, "storyboard-snapshot");
    store.markAssetLocal(asset.id, { localFile: `${asset.id}.png`, mimeType: "image/png", byteSize: 19 });
    store.createDigitalHumanRecord({ id: "archive-workflow-parent", ownerUserId: "admin", record: { status: "completed", imageRunId: "archive-image-run", script: "定稿", storyboardUrl: `/api/assets/${asset.id}/media` } });
    const removedRun = await request("/api/image-runs/archive-image-run", "DELETE", { deleteLocalFiles: true });
    assert.equal(removedRun.response.status, 200);
    assert.equal(removedRun.payload.removedCount, 0);
    assert.equal(store.getImageRun("archive-image-run").resultImages[0], "https://example.invalid/storyboard.png");
    const removedAsset = await request(`/api/assets/${asset.id}`, "DELETE", { deleteLocalFiles: true });
    assert.equal(removedAsset.response.status, 200);
    assert.equal(removedAsset.payload.removedCount, 0);
    assert.ok(removedAsset.payload.files[0].retainedBy.some(row => row.id === "archive-workflow-parent"));
    assert.equal(fs.existsSync(filePath), true);
    const activeMedia = removedAsset.payload.files[0];
    const blocked = await request(`/api/managed-media/${activeMedia.id}`, "DELETE");
    assert.equal(blocked.response.status, 409);
    assert.equal(blocked.payload.code, "MEDIA_REFERENCED");
    const parent = await request("/api/digital-human-records/archive-workflow-parent", "DELETE", { deleteLocalFiles: true });
    assert.equal(parent.response.status, 200);
    assert.equal(parent.payload.removedCount, 1);
    assert.equal(fs.existsSync(filePath), false);
  });

  await context.test("text record deletion retains complete exchanges and does not change credit ledger", async () => {
    store.saveExchange({ conversationId: "archive-text", title: "完整文案", model: "test", ownerUserId: "admin", prompt: "输入", answer: "已审核最终文案" });
    const before = store.getConversation("archive-text");
    const removed = await request("/api/conversations/archive-text", "DELETE", { deleteLocalFiles: true });
    assert.equal(removed.response.status, 200);
    assert.deepEqual(store.getConversation("archive-text"), before);
    assert.equal(store.listConversations(null).some(row => row.id === "archive-text"), false);
    assert.throws(() => store.saveExchange({ conversationId: "archive-text", model: "test", prompt: "续写", answer: "不应覆盖" }), error => error.code === "RECORD_DELETED");
    assert.deepEqual(database.prepare("SELECT * FROM credit_ledger ORDER BY id").all(), ledgerBefore);
    assert.equal(store.getCreditAccount("workspace-user").balance, balanceBefore);
    assert.ok(database.prepare("SELECT * FROM audit_events WHERE action='conversation.delete'").all().some(row => row.actor_user_id === "workspace-user"));
  });

  await context.test("retained local media stays discoverable and downloadable until explicit cleanup", async () => {
    const filePath = path.join(store.storageInfo.audioInputsDirectory, "archive-audio.wav");
    const bytes = Buffer.from("RIFF-local-audio-snapshot");
    fs.writeFileSync(filePath, bytes);
    store.saveAudioTranscriptionRun({ id: "archive-audio", ownerUserId: "admin", providerKey: "test", model: "test", mode: "test", taskStatus: "SUCCEEDED", sourceName: "录音.wav", sourceLocalFile: "archive-audio.wav" });
    assert.equal((await request("/api/audio-transcription-runs/archive-audio", "DELETE")).response.status, 200);
    const listing = await request("/api/managed-media?retainedOnly=true");
    const file = listing.payload.files.find(item => item.name === "archive-audio.wav");
    assert.ok(file?.canDelete);
    const download = await fetch(`${baseUrl}${file.mediaPath}`, { headers });
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    const removed = await request(`/api/managed-media/${file.id}`, "DELETE");
    assert.equal(removed.payload.reclaimedBytes, bytes.length);
    assert.equal(fs.existsSync(filePath), false);
    assert.equal(store.getAudioTranscriptionRun("archive-audio").sourceName, "录音.wav");
  });

  await context.test("external files and symlinks cannot be registered or removed; running jobs remain guarded", async () => {
    const outside = path.join(directory, "original-user-file.png");
    fs.writeFileSync(outside, "must remain");
    fs.symlinkSync(outside, path.join(store.storageInfo.digitalHumanDirectory, "symlink.png"));
    for (const [id, localFile] of [["unsafe-absolute", outside], ["unsafe-traversal", "../original-user-file.png"], ["unsafe-symlink", "symlink.png"]]) {
      store.createDigitalHumanRecord({ id, ownerUserId: "admin", record: { status: "completed" } });
      database.prepare("UPDATE digital_human_records SET avatar_local_file=? WHERE id=?").run(localFile, id);
      const removed = await request(`/api/digital-human-records/${id}`, "DELETE", { deleteLocalFiles: true });
      assert.equal(removed.response.status, 200);
      assert.equal(removed.payload.files.length, 0);
    }
    assert.equal(fs.readFileSync(outside, "utf8"), "must remain");
    store.saveVideoRun({ id: "busy-video", ownerUserId: "admin", prompt: "test", model: "test", mode: "test", region: "test", taskId: "busy", taskStatus: "RUNNING", createEndpoint: "test", queryEndpoint: "test" });
    const busy = await request("/api/video-runs/busy-video", "DELETE", { deleteLocalFiles: true });
    assert.equal(busy.response.status, 409);
    assert.equal(store.recordLifecycle.isDeleted("video_run", "busy-video"), false);
  });

  await context.test("shot and image analysis archives keep their original source and results after removal", async () => {
    const { createShotHistoryStore } = await import("../server/shot-history-store.mjs");
    const { createImageDecomposeHistoryStore } = await import("../server/image-decompose-history-store.mjs");
    const shot = createShotHistoryStore(store.storageInfo);
    const image = createImageDecomposeHistoryStore(store.storageInfo);
    try {
      const shotId = crypto.randomUUID();
      fs.writeFileSync(path.join(shot.directory, "archived-source.mp4"), "source-video");
      await shot.archiveSource({ id: shotId, ownerUserId: "admin", source: { name: "原片.mp4", duration: 4, width: 1280, height: 720 }, media: { localFile: "archived-source.mp4", mimeType: "video/mp4", byteSize: 12 } });
      const shotBefore = shot.get(shotId);
      const removed = await request(`/api/shot-timeline/records/${shotId}`, "DELETE");
      assert.equal(removed.response.status, 200);
      assert.deepEqual(shot.get(shotId), shotBefore);
      assert.equal(shot.list().some(row => row.id === shotId), false);
      const imageId = crypto.randomUUID();
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
      image.createCompleted({ id: imageId, ownerUserId: "admin", source: { name: "原图.png", type: "image/png", size: 9, width: 2, height: 2 }, previewDataUrl: `data:image/png;base64,${png.toString("base64")}`, input: { depth: "precise" }, result: { summary: "完整分析结果" } });
      const imageBefore = image.get(imageId);
      assert.equal((await request(`/api/image-decompose/records/${imageId}`, "DELETE")).response.status, 200);
      assert.deepEqual(image.get(imageId), imageBefore);
      assert.equal(image.list().some(row => row.id === imageId), false);
      assert.equal((await fetch(`${baseUrl}/api/image-decompose/records/${imageId}/source`, { headers })).status, 200);
    } finally { shot.close(); image.close(); }
  });

  await context.test("archiveKey uploads and remote output URLs protect references across different generators", async () => {
    fs.writeFileSync(path.join(store.storageInfo.videoInputsDirectory, "shared-upload.png"), "shared-upload");
    for (const id of ["upload-consumer-one", "upload-consumer-two"]) store.saveVideoRun({ id, ownerUserId: "admin", prompt: "test", model: "test", mode: "test", region: "test", taskId: id, taskStatus: "SUCCEEDED", createEndpoint: "test", queryEndpoint: "test", inputMedia: [{ url: "https://example.invalid/upload.png", archiveKey: "shared-upload.png" }] });
    const first = await request("/api/video-runs/upload-consumer-one", "DELETE", { deleteLocalFiles: true });
    assert.equal(first.payload.removedCount, 0);
    assert.ok(first.payload.files[0].retainedBy.some(row => row.id === "upload-consumer-two"));
    const last = await request("/api/video-runs/upload-consumer-two", "DELETE", { deleteLocalFiles: true });
    assert.equal(last.payload.removedCount, 1);

    const mediaUrl = "https://example.invalid/shared-generated.png";
    store.saveImageRun({ id: "url-source", ownerUserId: "admin", prompt: "source", model: "test", mode: "test", protocol: "test", resultImages: [mediaUrl] });
    const asset = store.listAssetsBySource("image", "url-source")[0];
    fs.writeFileSync(path.join(store.storageInfo.assetsDirectory, "url-source.png"), "generated-result");
    store.markAssetLocal(asset.id, { localFile: "url-source.png", mimeType: "image/png", byteSize: 16 });
    store.saveVideoRun({ id: "url-consumer", ownerUserId: "admin", prompt: "test", model: "test", mode: "test", region: "test", taskId: "url-consumer", taskStatus: "SUCCEEDED", createEndpoint: "test", queryEndpoint: "test", inputMedia: [{ url: mediaUrl }] });
    await request("/api/image-runs/url-source", "DELETE");
    const removedAsset = await request(`/api/assets/${asset.id}`, "DELETE", { deleteLocalFiles: true });
    assert.equal(removedAsset.payload.removedCount, 0);
    assert.ok(removedAsset.payload.files[0].retainedBy.some(row => row.id === "url-consumer"));
    assert.equal((await request("/api/video-runs/url-consumer", "DELETE", { deleteLocalFiles: true })).payload.removedCount, 1);
  });

  await context.test("unlinked uploads are inventoried but cannot be mistaken for safe-to-delete orphans", async () => {
    fs.writeFileSync(path.join(store.storageInfo.videoInputsDirectory, "upload-draft.png"), "browser-draft");
    const listing = await request("/api/managed-media");
    const draft = listing.payload.files.find(row => row.name === "upload-draft.png");
    assert.ok(draft?.available);
    assert.equal(draft.canDelete, false);
    assert.equal((await request(`/api/managed-media/${draft.id}`, "DELETE")).response.status, 409);
  });

  await context.test("lowercase asynchronous states and workflow stages reject cross-tab deletion", async () => {
    for (const taskStatus of ["queued", "running", "processing"]) {
      const id = `busy-audio-${taskStatus}`;
      store.saveAudioTranscriptionRun({ id, ownerUserId: "admin", providerKey: "test", model: "test", mode: "test", taskStatus, sourceName: "input.wav" });
      assert.equal((await request(`/api/audio-transcription-runs/${id}`, "DELETE")).response.status, 409);
    }
    store.createDigitalHumanRecord({ id: "busy-storyboard", ownerUserId: "admin", record: { status: "storyboarding" } });
    assert.equal((await request("/api/digital-human-records/busy-storyboard", "DELETE")).response.status, 409);
    store.createLongVideoProject({ id: "busy-remake", ownerUserId: "admin", record: { status: "submitting" } });
    assert.equal((await request("/api/long-video/projects/busy-remake", "DELETE")).response.status, 409);
    store.createLongVideoProject({ id: "paused-remake", ownerUserId: "admin", record: { status: "review", turbo: { frames: [{ id: "queued-after-failure", status: "queued" }] } } });
    assert.equal((await request("/api/long-video/projects/paused-remake", "DELETE")).response.status, 200, "queued retry frames do not lock a paused project indefinitely");
    store.saveVideoBreakdownRecord({ id: "busy-breakdown", ownerUserId: "admin", stableKey: "busy-source", analysisStatus: "draft", analysisStage: "scanning" });
    assert.equal((await request("/api/video-breakdown/records/busy-breakdown", "DELETE")).response.status, 409);
  });

  await context.test("explicit generated-material re-add restores its library entry with a fresh audit event", async () => {
    store.saveImageRun({ id: "material-source", ownerUserId: "admin", prompt: "source", model: "test", mode: "test", protocol: "test", resultImages: ["https://example.invalid/material-source.png"] });
    const asset = store.listAssetsBySource("image", "material-source")[0];
    fs.writeFileSync(path.join(store.storageInfo.assetsDirectory, "material-source.png"), "generated-material");
    store.markAssetLocal(asset.id, { localFile: "material-source.png", mimeType: "image/png", byteSize: 18 });
    const added = await request("/api/materials/from-asset", "POST", { assetId: asset.id });
    assert.equal(added.response.status, 201);
    const id = added.payload.material.id;
    await request(`/api/materials/${id}`, "DELETE", { deleteLocalFiles: true });
    const restored = await request("/api/materials/from-asset", "POST", { assetId: asset.id });
    assert.equal(restored.response.status, 200);
    assert.equal(restored.payload.material.id, id);
    assert.equal(store.recordLifecycle.isDeleted("material", id), false);
    assert.ok(database.prepare("SELECT details_json FROM audit_events WHERE action='material.create.from_asset'").all().some(row => JSON.parse(row.details_json).restored === true));
  });

  await context.test("managed inventory distinguishes generated composite frames from uploaded source files", async () => {
    fs.writeFileSync(path.join(store.storageInfo.longVideoDirectory, "provenance-source.mp4"), "real-upload");
    fs.writeFileSync(path.join(store.storageInfo.longVideoDirectory, "provenance-generated.png"), "generated-frame");
    store.saveImageRun({ id: "provenance-image-run", ownerUserId: "admin", prompt: "frame", model: "test", mode: "test", protocol: "test" });
    store.createLongVideoProject({ id: "provenance-remake", ownerUserId: "admin", record: {
      workflowType: "one-click-remake", status: "completed",
      source: { localFile: "provenance-source.mp4", name: "真正上传的原片.mp4" },
      materials: [{ id: "provenance-frame-material", localFile: "provenance-generated.png", name: "模型生成分镜.png" }],
      turbo: { frames: [{ id: "frame-1", status: "completed", mediaId: "provenance-frame-material", imageRunId: "provenance-image-run" }] },
    } });
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...headers, "x-device-id": "lifecycle-admin-device" }, body: JSON.stringify({ admin: true, password: "jingyu123" }) });
    assert.equal(adminLogin.status, 200);
    const adminHeaders = { ...headers, "x-device-id": "lifecycle-admin-device", "x-session-token": (await adminLogin.json()).sessionToken };
    const adminInventory = await (await fetch(`${baseUrl}/api/managed-media`, { headers: adminHeaders })).json();
    const source = adminInventory.files.find(file => file.name === "provenance-source.mp4");
    const generated = adminInventory.files.find(file => file.name === "provenance-generated.png");
    assert.equal(source.originType, "upload");
    assert.equal(source.recordVisibility, "workspace");
    assert.equal(generated.originType, "workflow");
    assert.equal(generated.recordVisibility, "internal");
    assert.equal(generated.workflowType, "one-click-remake");
    assert.equal(generated.parentRecordId, "provenance-remake");
    const ordinaryInventory = (await request("/api/managed-media")).payload.files;
    assert.equal(ordinaryInventory.some(file => file.id === source.id), true);
    assert.equal(ordinaryInventory.some(file => file.id === generated.id), false);
  });

  await context.test("API labels removed video outputs and archived parents without hiding their complete snapshots", async () => {
    store.saveVideoRun({ id: "deleted-output-run", ownerUserId: "admin", prompt: "成片", model: "test", mode: "test", region: "test", taskId: "deleted-output", taskStatus: "SUCCEEDED", createEndpoint: "test", queryEndpoint: "test", videoUrl: "https://example.invalid/final-output.mp4" });
    const asset = store.listAssetsBySource("video", "deleted-output-run")[0];
    assert.equal((await request("/api/video-runs/deleted-output-run")).payload.outputDeleted, false);
    assert.equal((await request(`/api/assets/${asset.id}`, "DELETE")).response.status, 200);
    const publicRun = (await request("/api/video-runs/deleted-output-run")).payload;
    assert.equal(publicRun.outputDeleted, true);
    assert.equal(publicRun.videoUrl, "https://example.invalid/final-output.mp4");
    const parent = await request("/api/digital-human-records/archive-workflow-parent");
    assert.equal(parent.response.status, 200);
    assert.equal(parent.payload.record.recordDeleted, true);
    assert.equal(parent.payload.record.script, "定稿");
  });
});
