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

test("fixed accounts reject local and remote registration while password login works remotely", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousTrustProxy = process.env.YINGYAN_TRUST_PROXY;
  const previousAuthPassword = process.env.YINGYAN_AUTH_PASSWORD;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const previousFileOrigin = process.env.YINGYAN_ALLOW_FILE_ORIGIN;
  const previousFileToken = process.env.YINGYAN_FILE_ORIGIN_TOKEN;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-auth-bootstrap-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_TRUST_PROXY = "1";
  process.env.YINGYAN_ALLOW_FILE_ORIGIN = "1";
  process.env.YINGYAN_FILE_ORIGIN_TOKEN = "a".repeat(64);
  delete process.env.YINGYAN_AUTH_PASSWORD;
  delete process.env.YINGYAN_ADMIN_PASSWORD;
  const { handleApi, closeApiResources } = await import("../server/app.mjs?auth-bootstrap=" + Date.now());
  const store = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const baseUrl = "http://127.0.0.1:" + await listen(api);
  context.after(async () => {
    await close(api);
    await closeApiResources();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousTrustProxy === undefined) delete process.env.YINGYAN_TRUST_PROXY;
    else process.env.YINGYAN_TRUST_PROXY = previousTrustProxy;
    if (previousAuthPassword === undefined) delete process.env.YINGYAN_AUTH_PASSWORD;
    else process.env.YINGYAN_AUTH_PASSWORD = previousAuthPassword;
    if (previousAdminPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD;
    else process.env.YINGYAN_ADMIN_PASSWORD = previousAdminPassword;
    if (previousFileOrigin === undefined) delete process.env.YINGYAN_ALLOW_FILE_ORIGIN;
    else process.env.YINGYAN_ALLOW_FILE_ORIGIN = previousFileOrigin;
    if (previousFileToken === undefined) delete process.env.YINGYAN_FILE_ORIGIN_TOKEN;
    else process.env.YINGYAN_FILE_ORIGIN_TOKEN = previousFileToken;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const deviceHeaders = (id, ip) => ({
    "content-type": "application/json", "x-device-id": id, "x-forwarded-for": ip,
    origin: "null", "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header",
    "x-desktop-origin-token": process.env.YINGYAN_FILE_ORIGIN_TOKEN,
  });
  const bootstrapPreflight = await fetch(baseUrl + "/api/bootstrap/provider", {
    method: "OPTIONS",
    headers: {
      origin: "null",
      "user-agent": "Mozilla/5.0 Electron/44.0.0",
      "access-control-request-method": "GET",
      "access-control-request-headers": "x-device-id,x-auth-transport",
    },
  });
  assert.equal(bootstrapPreflight.status, 204);
  assert.equal(bootstrapPreflight.headers.get("access-control-allow-origin"), "null");
  assert.doesNotMatch(bootstrapPreflight.headers.get("access-control-allow-headers") || "", /x-desktop-bootstrap/i);
  const bootstrap = await fetch(baseUrl + "/api/bootstrap/provider", {
    headers: { ...deviceHeaders("bootstrap", "127.0.0.1"), "x-desktop-bootstrap": "1" },
  });
  assert.equal(bootstrap.status, 401);
  assert.equal((await bootstrap.json()).code, "AUTH_REQUIRED");

  for (const [id, ip] of [["remote-first", "203.0.113.24"], ["local", "127.0.0.1"], ["remote-later", "198.51.100.42"]]) {
    for (const route of ["/api/auth/users", "/api/auth/register"]) {
      const response = await fetch(baseUrl + route, { method: "POST", headers: deviceHeaders(id, ip), body: JSON.stringify({ name: id, role: "admin", password: "any" }) });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).code, "FIXED_ACCOUNT_MODE");
    }
  }
  assert.deepEqual(store.accountList().map(user => user.id).sort(), ["admin", "workspace-user"]);
  const login = async (id, admin) => {
    const headers = deviceHeaders(id, "203.0.113.24");
    const response = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers, body: JSON.stringify({ admin, password: "jingyu123" }) });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.user.id, admin ? "admin" : "workspace-user");
    return { ...headers, "x-session-token": payload.sessionToken };
  };
  const remoteAdmin = await login("remote-admin", true);
  const remoteMember = await login("remote-member", false);
  const accounts = await fetch(baseUrl + "/api/admin/users", { headers: remoteAdmin });
  assert.equal(accounts.status, 200);
  assert.deepEqual((await accounts.json()).users.map(user => user.id).sort(), ["admin", "workspace-user"]);
  assert.equal((await fetch(baseUrl + "/api/admin/users", { headers: remoteMember })).status, 403);
  assert.equal((await fetch(baseUrl + "/api/assets", { headers: remoteMember })).status, 200);
  const createByAdmin = await fetch(baseUrl + "/api/admin/users", { method: "POST", headers: remoteAdmin, body: JSON.stringify({ name: "third", password: "any" }) });
  assert.equal(createByAdmin.status, 405);
  assert.equal((await createByAdmin.json()).code, "FIXED_ACCOUNT_MODE");
  const promote = await fetch(baseUrl + "/api/admin/users/workspace-user", { method: "PATCH", headers: remoteAdmin, body: JSON.stringify({ role: "admin" }) });
  assert.equal(promote.status, 400);
  assert.equal(store.getAppUser("workspace-user").role, "member", "the workspace identity cannot acquire administrator access");
});
