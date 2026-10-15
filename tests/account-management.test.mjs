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

function headers(deviceId, sessionToken = "") {
  return {
    ...DESKTOP_ORIGIN_HEADERS,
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

test("fixed admin and workspace accounts use the default password and preserve their permission boundary", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const previousUserPassword = process.env.YINGYAN_USER_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-fixed-accounts-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  delete process.env.YINGYAN_ADMIN_PASSWORD;
  delete process.env.YINGYAN_USER_PASSWORD;

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?fixed-accounts=${Date.now()}`);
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

  const adminLogin = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { admin: true, password: "jingyu123" },
  });
  assert.equal(adminLogin.response.status, 200);
  assert.equal(adminLogin.payload.user.id, "admin");
  assert.equal(adminLogin.payload.user.role, "admin");
  const adminToken = adminLogin.payload.sessionToken;

  const workspaceLogin = await request(baseUrl, "/api/auth/login", {
    deviceId: "workspace-device",
    method: "POST",
    body: { password: "jingyu123" },
  });
  assert.equal(workspaceLogin.response.status, 200);
  assert.equal(workspaceLogin.payload.user.id, "workspace-user");
  assert.equal(workspaceLogin.payload.user.role, "member");
  const workspaceToken = workspaceLogin.payload.sessionToken;

  const accounts = await request(baseUrl, "/api/admin/users", { sessionToken: adminToken });
  assert.deepEqual(accounts.payload.users.map(({ id, username, role, status }) => ({ id, username, role, status })), [
    { id: "admin", username: null, role: "admin", status: "admin" },
    { id: "workspace-user", username: "user", role: "member", status: "approved" },
  ]);

  const memberAdminAccess = await request(baseUrl, "/api/admin/users", {
    deviceId: "workspace-device",
    sessionToken: workspaceToken,
  });
  assert.equal(memberAdminAccess.response.status, 403);

  const registration = await request(baseUrl, "/api/auth/register", {
    deviceId: "new-device",
    method: "POST",
    body: { username: "another", password: "anything" },
  });
  assert.equal(registration.response.status, 403);
  assert.equal(registration.payload.code, "FIXED_ACCOUNT_MODE");

  const createAccount = await request(baseUrl, "/api/admin/users", {
    sessionToken: adminToken,
    method: "POST",
    body: { username: "another", password: "anything" },
  });
  assert.equal(createAccount.response.status, 405);
  assert.equal(createAccount.payload.code, "FIXED_ACCOUNT_MODE");

  const promoteWorkspace = await request(baseUrl, "/api/admin/users/workspace-user", {
    sessionToken: adminToken,
    method: "PATCH",
    body: { role: "admin" },
  });
  assert.equal(promoteWorkspace.response.status, 400);

  const disableWorkspace = await request(baseUrl, "/api/admin/status", {
    sessionToken: adminToken,
    method: "POST",
    body: { id: "workspace-user", status: "disabled" },
  });
  assert.equal(disableWorkspace.response.status, 405);

  const changed = await request(baseUrl, "/api/admin/users/workspace-user", {
    sessionToken: adminToken,
    method: "PATCH",
    body: { name: "客户工作台", password: "!" },
  });
  assert.equal(changed.response.status, 200);
  assert.equal(changed.payload.user.name, "客户工作台");
  assert.equal(changed.payload.user.role, "member");

  const revokedSession = await request(baseUrl, "/api/credits", {
    deviceId: "workspace-device",
    sessionToken: workspaceToken,
  });
  assert.equal(revokedSession.response.status, 401);
  const oldPassword = await request(baseUrl, "/api/auth/login", {
    deviceId: "workspace-device",
    method: "POST",
    body: { password: "jingyu123" },
  });
  assert.equal(oldPassword.response.status, 401);
  const newPassword = await request(baseUrl, "/api/auth/login", {
    deviceId: "workspace-device",
    method: "POST",
    body: { username: "ignored-by-fixed-mode", password: "!" },
  });
  assert.equal(newPassword.response.status, 200);
  assert.equal(newPassword.payload.user.id, "workspace-user");
});
