import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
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

async function createIdentity(baseUrl, name, deviceId) {
  const deviceHeaders = {
    ...DESKTOP_ORIGIN_HEADERS,
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": deviceId,
  };
  const identityResponse = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ name }),
  });
  assert.equal(identityResponse.status, 201);
  const user = (await identityResponse.json()).user;
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ userId: user.id }),
  });
  assert.equal(loginResponse.status, 200);
  const { sessionToken } = await loginResponse.json();
  return { user, headers: { ...deviceHeaders, "x-session-token": sessionToken } };
}

async function jsonRequest(baseUrl, route, headers, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json().catch(() => ({})) };
}

test("digital-human production records and avatar survive backend reload queries", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-digital-human-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  const { handleApi } = await import(`../server/app.mjs?digital-human-test=${Date.now()}`);
  const api = http.createServer(handleApi);
  const baseUrl = `http://127.0.0.1:${await listen(api)}`;
  context.after(async () => {
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const alice = await createIdentity(baseUrl, "Digital Human Alice", "digital-human-alice-device");
  const bob = await createIdentity(baseUrl, "Digital Human Bob", "digital-human-bob-device");
  const recordId = "dh-record-00000001";
  const record = {
    id: recordId,
    title: "数据库恢复测试",
    script: "这是一段需要在重新打开项目后继续显示的口播稿。",
    status: "rules-review",
    settings: { ratio: "9:16", resolution: "720P", storyboardDuration: 15, audio: true },
    rules: { speakerRole: "专业讲解者", motionFrequency: "低", performanceStyle: "专业克制" },
    avatarUrl: "data:image/png;base64,not-saved-in-json",
  };
  const created = await jsonRequest(baseUrl, "/api/digital-human-records", alice.headers, {
    method: "POST",
    body: { id: recordId, record },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.record.id, recordId);
  assert.equal(created.payload.record.avatarUrl, "");

  const avatarBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("digital-human-avatar"),
  ]);
  const avatarResponse = await fetch(`${baseUrl}/api/digital-human-records/${recordId}/avatar`, {
    method: "PUT",
    headers: {
      ...alice.headers,
      "content-type": "image/png",
      "x-upload-name": encodeURIComponent("speaker.png"),
      "x-upload-size": String(avatarBytes.length),
    },
    body: avatarBytes,
  });
  assert.equal(avatarResponse.status, 200);
  const uploaded = await avatarResponse.json();
  assert.equal(uploaded.record.avatarUrl, `/api/digital-human-records/${recordId}/avatar`);

  const updated = await jsonRequest(baseUrl, `/api/digital-human-records/${recordId}`, alice.headers, {
    method: "PUT",
    body: { record: { ...record, status: "storyboard-review", avatarUrl: uploaded.record.avatarUrl } },
  });
  assert.equal(updated.response.status, 200);

  const restored = await jsonRequest(baseUrl, "/api/digital-human-records?ownerUserId=me", alice.headers);
  assert.equal(restored.response.status, 200);
  assert.equal(restored.payload.records.length, 1);
  assert.equal(restored.payload.records[0].status, "storyboard-review");
  assert.equal(restored.payload.records[0].script, record.script);
  assert.equal(restored.payload.records[0].avatarUrl, `/api/digital-human-records/${recordId}/avatar`);

  const media = await fetch(`${baseUrl}${restored.payload.records[0].avatarUrl}`, { headers: alice.headers });
  assert.equal(media.status, 200);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), avatarBytes);

  const bobList = await jsonRequest(baseUrl, "/api/digital-human-records?ownerUserId=me", bob.headers);
  assert.equal(bobList.response.status, 200);
  assert.equal(bobList.payload.records.length, 0);
  const bobUpdate = await jsonRequest(baseUrl, `/api/digital-human-records/${recordId}`, bob.headers, {
    method: "PUT",
    body: { record: { ...record, title: "不能覆盖" } },
  });
  assert.equal(bobUpdate.response.status, 403);
  const bobDelete = await jsonRequest(baseUrl, `/api/digital-human-records/${recordId}`, bob.headers, { method: "DELETE" });
  assert.equal(bobDelete.response.status, 403);

  const stuckId = "dh-record-00000002";
  const storyboardPrompt = "digital human storyboard reconciliation fixture";
  const stuck = await jsonRequest(baseUrl, "/api/digital-human-records", alice.headers, {
    method: "POST",
    body: {
      id: stuckId,
      record: {
        ...record,
        id: stuckId,
        title: "切换栏目后的分镜",
        status: "storyboarding",
        storyboardPrompt,
        storyboardUrl: "",
      },
    },
  });
  assert.equal(stuck.response.status, 201);
  const { saveImageRun } = await import("../server/store.mjs");
  const generated = saveImageRun({
    prompt: storyboardPrompt,
    model: "qwen-image-3.0",
    mode: "edit",
    protocol: "bailian-native",
    parameters: { size: "1536*2688", n: 1 },
    resultImages: ["https://example.invalid/generated-storyboard.png"],
    ownerUserId: alice.user.id,
  });
  const reconciled = await jsonRequest(baseUrl, "/api/digital-human-records?ownerUserId=me", alice.headers);
  const recovered = reconciled.payload.records.find((item) => item.id === stuckId);
  assert.equal(recovered.status, "storyboard-review");
  assert.equal(recovered.imageRunId, generated.id);
  assert.equal(recovered.storyboardUrl, "https://example.invalid/generated-storyboard.png");

  const { storageInfo } = await import("../server/store.mjs");
  assert.equal(fs.readdirSync(storageInfo.digitalHumanDirectory).length, 1);
  const deleted = await jsonRequest(baseUrl, `/api/digital-human-records/${recordId}`, alice.headers, { method: "DELETE" });
  assert.equal(deleted.response.status, 200);
  assert.equal(deleted.payload.avatarRemoved, true);
  assert.equal(fs.readdirSync(storageInfo.digitalHumanDirectory).length, 0);
  const afterDelete = await jsonRequest(baseUrl, "/api/digital-human-records?ownerUserId=me", alice.headers);
  assert.equal(afterDelete.payload.records.some((item) => item.id === recordId), false);
  assert.ok(afterDelete.payload.records.some((item) => item.id === stuckId));
});
