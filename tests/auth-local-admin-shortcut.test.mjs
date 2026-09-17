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

function authCookies(response) {
  const lines = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  return lines
    .filter((value) => /^(yingyan_device|yingyan_session)=/.test(value))
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

test("local admin shortcut is limited to a non-production loopback browser", async (context) => {
  const previous = {
    data: process.env.YINGYAN_DATA_DIR,
    nodeEnv: process.env.NODE_ENV,
    origins: process.env.YINGYAN_ALLOWED_ORIGINS,
    trustProxy: process.env.YINGYAN_TRUST_PROXY,
  };
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-local-admin-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  delete process.env.NODE_ENV;
  process.env.YINGYAN_TRUST_PROXY = "1";
  process.env.YINGYAN_ALLOWED_ORIGINS = "http://127.0.0.1:5174,http://192.168.0.102:5174";

  const { handleApi } = await import(`../server/app.mjs?local-admin-shortcut=${Date.now()}`);
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;

  context.after(async () => {
    await close(api);
    for (const [key, value] of Object.entries(previous)) {
      const name = key === "data" ? "YINGYAN_DATA_DIR" : key === "nodeEnv" ? "NODE_ENV" : key === "origins" ? "YINGYAN_ALLOWED_ORIGINS" : "YINGYAN_TRUST_PROXY";
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const remote = await fetch(`${baseUrl}/api/auth/local-admin-shortcut`, {
    method: "POST",
    headers: { origin: "http://192.168.0.102:5174", "x-forwarded-for": "192.168.0.55" },
  });
  assert.equal(remote.status, 403);

  const local = await fetch(`${baseUrl}/api/auth/local-admin-shortcut`, {
    method: "POST",
    headers: { origin: "http://127.0.0.1:5174" },
  });
  const payload = await local.json();
  assert.equal(local.status, 200);
  assert.equal(payload.authenticated, true);
  assert.equal(payload.user.id, "admin");
  const cookies = authCookies(local);
  assert.match(cookies, /yingyan_device=/);
  assert.match(cookies, /yingyan_session=/);

  const adminUsers = await fetch(`${baseUrl}/api/admin/users`, {
    headers: { cookie: cookies },
  });
  assert.equal(adminUsers.status, 200);
  const accounts = await adminUsers.json();
  assert.deepEqual(accounts.users.map((user) => user.id), ["admin", "workspace-user"]);

  process.env.NODE_ENV = "production";
  const production = await fetch(`${baseUrl}/api/auth/local-admin-shortcut`, {
    method: "POST",
    headers: { origin: "http://127.0.0.1:5174" },
  });
  assert.equal(production.status, 403);
});
