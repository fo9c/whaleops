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

function close(server) { return new Promise((resolve) => server.close(resolve)); }

function authHeaders(identity) {
  return {
    ...DESKTOP_ORIGIN_HEADERS,
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": identity.deviceId,
    "x-session-token": identity.sessionToken,
  };
}

async function jsonRequest(baseUrl, route, identity, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || "GET",
    headers: {
      ...authHeaders(identity),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return { response, payload: await response.json().catch(() => ({})) };
}

async function login(baseUrl, { admin = false, deviceId }) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      ...DESKTOP_ORIGIN_HEADERS,
      "user-agent": "Mozilla/5.0 Electron/44.0.0",
      "x-auth-transport": "header",
      "x-device-id": deviceId,
      "content-type": "application/json",
    },
    body: JSON.stringify({ admin, password: "jingyu123" }),
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  return { deviceId, sessionToken: payload.sessionToken, user: payload.user };
}

test("text conversations allow both fixed accounts to continue or delete while retaining complete archives", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-text-delete-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?text-delete=${Date.now()}`);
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
  });

  const admin = await login(baseUrl, { admin: true, deviceId: "text-delete-admin" });
  const workspace = await login(baseUrl, { deviceId: "text-delete-workspace" });
  const conversation = store.saveExchange({
    title: "Workspace text record",
    model: "test-model",
    prompt: "hello",
    answer: "world",
    ownerUserId: workspace.user.id,
  });
  assert.deepEqual(store.getDatabaseStats(), {
    ...store.getDatabaseStats(),
    conversations: 1,
    messages: 2,
    modelRuns: 1,
  });

  const ownerList = await jsonRequest(baseUrl, "/api/conversations", workspace);
  assert.equal(ownerList.payload.conversations[0].viewerReadOnly, false);
  assert.equal(ownerList.payload.conversations[0].viewerCanDelete, true);

  const adminList = await jsonRequest(baseUrl, "/api/conversations", admin);
  const adminView = adminList.payload.conversations.find((item) => item.id === conversation.id);
  assert.equal(adminView.viewerReadOnly, false, "administrator may continue the shared conversation");
  assert.equal(adminView.viewerCanDelete, true, "administrator may still delete the selected text record");

  const adminConversation = store.saveExchange({
    title: "Admin text record",
    model: "test-model",
    prompt: "admin",
    answer: "shared",
    ownerUserId: admin.user.id,
  });
  const memberDelete = await jsonRequest(baseUrl, `/api/conversations/${adminConversation.id}`, workspace, { method: "DELETE" });
  assert.equal(memberDelete.response.status, 200);

  const deleted = await jsonRequest(baseUrl, `/api/conversations/${conversation.id}`, admin, { method: "DELETE" });
  assert.equal(deleted.response.status, 200);
  assert.equal(store.getConversation(conversation.id).messages.length, 2);
  assert.equal(store.getConversation(conversation.id).runs.length, 1);
  assert.equal(store.listConversations(null).length, 0);
  const stats = store.getDatabaseStats();
  assert.equal(stats.conversations, 2);
  assert.equal(stats.messages, 4);
  assert.equal(stats.modelRuns, 2);
  const ledgerBefore = store.listCreditLedger("admin");
  for (const route of ["/api/chat", "/api/chat/stream"]) {
    const resumed = await jsonRequest(baseUrl, route, workspace, { method: "POST", body: { conversationId: conversation.id, prompt: "不应调用模型" } });
    assert.equal(resumed.response.status, 410, "deleted conversation fails before provider lookup or model call");
    assert.equal(resumed.payload.code, "RECORD_DELETED");
  }
  const parentId = "deleted-workflow-preflight";
  store.createDigitalHumanRecord({ id: parentId, ownerUserId: "admin", record: { title: "旧标签页", status: "rules-review" } });
  store.recordLifecycle.remove("digital_human_record", parentId);
  const orphan = await jsonRequest(baseUrl, "/api/chat", workspace, { method: "POST", body: { prompt: "不应生成孤儿任务", workflowType: "digital-human", parentRecordId: parentId } });
  assert.equal(orphan.response.status, 410);
  assert.deepEqual(store.listCreditLedger("admin"), ledgerBefore);
});
