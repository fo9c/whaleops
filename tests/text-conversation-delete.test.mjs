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
    origin: "null",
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
      origin: "null",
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

test("text conversations expose delete separately from continuation and cascade on delete", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-text-delete-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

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
  assert.equal(adminView.viewerReadOnly, true, "administrator cannot continue another account's conversation");
  assert.equal(adminView.viewerCanDelete, true, "administrator may still delete the selected text record");

  const ownerCannotDeleteAnotherConversation = store.saveExchange({
    title: "Admin text record",
    model: "test-model",
    prompt: "admin",
    answer: "private",
    ownerUserId: admin.user.id,
  });
  const forbidden = await jsonRequest(baseUrl, `/api/conversations/${ownerCannotDeleteAnotherConversation.id}`, workspace, { method: "DELETE" });
  assert.equal(forbidden.response.status, 403);

  const deleted = await jsonRequest(baseUrl, `/api/conversations/${conversation.id}`, admin, { method: "DELETE" });
  assert.equal(deleted.response.status, 200);
  assert.equal(store.getConversation(conversation.id), null);
  const stats = store.getDatabaseStats();
  assert.equal(stats.conversations, 1);
  assert.equal(stats.messages, 2);
  assert.equal(stats.modelRuns, 1);
});
