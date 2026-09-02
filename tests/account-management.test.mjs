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

async function request(baseUrl, route, { deviceId = "account-test-device", sessionToken = "", method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { ...headers(deviceId, sessionToken), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, payload: await response.json().catch(() => ({})) };
}

test("admin is the only built-in account and can update or logically delete members", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-account-management-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  delete process.env.YINGYAN_ADMIN_PASSWORD;

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?account-management=${Date.now()}`);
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
  });

  const adminLogin = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { admin: true, password: "jingyu123" },
  });
  assert.equal(adminLogin.response.status, 200);
  assert.equal(adminLogin.payload.user.id, "admin");
  assert.equal(adminLogin.payload.user.role, "admin");
  const adminToken = adminLogin.payload.sessionToken;

  const initial = await request(baseUrl, "/api/admin/users", { sessionToken: adminToken });
  assert.deepEqual(initial.payload.users.map(({ id, status }) => ({ id, status })), [{ id: "admin", status: "admin" }]);

  const longUsername = `${"长账号".repeat(40)}@/with spaces`;
  const longAccount = await request(baseUrl, "/api/admin/users", {
    sessionToken: adminToken,
    method: "POST",
    body: { username: longUsername, password: "x" },
  });
  assert.equal(longAccount.response.status, 201);
  await request(baseUrl, "/api/admin/status", {
    sessionToken: adminToken,
    method: "POST",
    body: { id: longAccount.payload.user.id, status: "deleted" },
  });

  const created = await request(baseUrl, "/api/admin/users", {
    sessionToken: adminToken,
    method: "POST",
    body: { username: "测试/账号@1", password: "1", name: "旧名称" },
  });
  assert.equal(created.response.status, 201);
  const memberId = created.payload.user.id;

  const changed = await request(baseUrl, `/api/admin/users/${memberId}`, {
    sessionToken: adminToken,
    method: "PATCH",
    body: { name: "新名称", password: "!" },
  });
  assert.equal(changed.response.status, 200);
  assert.equal(changed.payload.user.name, "新名称");
  assert.equal(changed.payload.user.username, "测试/账号@1");

  const oldLogin = await request(baseUrl, "/api/auth/login", {
    deviceId: "member-device",
    method: "POST",
    body: { username: "测试/账号@1", password: "1" },
  });
  assert.equal(oldLogin.response.status, 401);
  const newLogin = await request(baseUrl, "/api/auth/login", {
    deviceId: "member-device",
    method: "POST",
    body: { username: "测试/账号@1", password: "!" },
  });
  assert.equal(newLogin.response.status, 200);
  assert.equal(newLogin.payload.user.name, "新名称");
  const memberProviderUpdate = await request(baseUrl, "/api/settings/provider", {
    deviceId: "member-device",
    sessionToken: newLogin.payload.sessionToken,
    method: "PUT",
    body: {},
  });
  assert.equal(memberProviderUpdate.response.status, 403);
  const memberProviderTest = await request(baseUrl, "/api/settings/provider/test", {
    deviceId: "member-device",
    sessionToken: newLogin.payload.sessionToken,
    method: "POST",
    body: {},
  });
  assert.equal(memberProviderTest.response.status, 403);

  const promoted = await request(baseUrl, `/api/admin/users/${memberId}`, {
    sessionToken: adminToken,
    method: "PATCH",
    body: { role: "admin" },
  });
  assert.equal(promoted.response.status, 200);
  assert.equal(promoted.payload.user.role, "admin");
  const promotedLogin = await request(baseUrl, "/api/auth/login", {
    deviceId: "member-device",
    method: "POST",
    body: { username: "测试/账号@1", password: "!" },
  });
  assert.equal(promotedLogin.response.status, 200);
  const promotedToken = promotedLogin.payload.sessionToken;
  const promotedAccess = await request(baseUrl, "/api/admin/users", { deviceId: "member-device", sessionToken: promotedToken });
  assert.equal(promotedAccess.response.status, 200);

  const demoted = await request(baseUrl, `/api/admin/users/${memberId}`, {
    sessionToken: adminToken,
    method: "PATCH",
    body: { role: "member" },
  });
  assert.equal(demoted.response.status, 200);
  assert.equal(demoted.payload.user.role, "member");
  const staleAdminAccess = await request(baseUrl, "/api/admin/users", { deviceId: "member-device", sessionToken: promotedToken });
  assert.equal(staleAdminAccess.response.status, 403);
  const demotedLogin = await request(baseUrl, "/api/auth/login", {
    deviceId: "member-device",
    method: "POST",
    body: { username: "测试/账号@1", password: "!" },
  });
  assert.equal(demotedLogin.response.status, 200);
  const demotedAccess = await request(baseUrl, "/api/admin/users", { deviceId: "member-device", sessionToken: demotedLogin.payload.sessionToken });
  assert.equal(demotedAccess.response.status, 403);

  const adminDemotion = await request(baseUrl, "/api/admin/users/admin", {
    sessionToken: adminToken,
    method: "PATCH",
    body: { role: "member" },
  });
  assert.equal(adminDemotion.response.status, 400);

  const deleted = await request(baseUrl, "/api/admin/status", {
    sessionToken: adminToken,
    method: "POST",
    body: { id: memberId, status: "deleted" },
  });
  assert.equal(deleted.response.status, 200);
  const afterDelete = await request(baseUrl, "/api/admin/users", { sessionToken: adminToken });
  assert.deepEqual(afterDelete.payload.users.map((user) => user.id), ["admin"]);

  const adminDelete = await request(baseUrl, "/api/admin/status", {
    sessionToken: adminToken,
    method: "POST",
    body: { id: "admin", status: "deleted" },
  });
  assert.equal(adminDelete.response.status, 400);
});
