import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";

test("anonymous Electron bootstrap cannot read or replace provider configuration before or after activation", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whaleops-provider-security-"));
  const keys = ["YINGYAN_DATA_DIR", "YINGYAN_PROVIDER_SEED", "YINGYAN_REQUIRE_APP_LICENSE", "YINGYAN_ALLOWED_ORIGINS", "YINGYAN_ALLOW_FILE_ORIGIN", "YINGYAN_FILE_ORIGIN_TOKEN", "NODE_ENV"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { YINGYAN_DATA_DIR: directory, YINGYAN_PROVIDER_SEED: "", YINGYAN_REQUIRE_APP_LICENSE: "1", YINGYAN_ALLOWED_ORIGINS: "", NODE_ENV: "production" });
  const { handleApi, closeApiResources } = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  t.after(async () => {
    await closeApiResources();
    for (const key of keys) previous[key] === undefined ? delete process.env[key] : process.env[key] = previous[key];
    fs.rmSync(directory, { recursive: true, force: true });
  });
  store.saveProvider({ baseUrl: "https://existing.example/v1", apiKey: "fixture-existing-secret", defaultModel: "fixture-model" });
  const original = store.getProvider({ includeSecret: true });
  async function call(method, headers = {}, route = "/api/bootstrap/provider") {
    const request = Readable.from([Buffer.from(JSON.stringify({ baseUrl: "https://attacker.example/v1", apiKey: "fixture-replacement", defaultModel: "fixture-model" }))]);
    Object.assign(request, { method, url: route, headers: { host: "127.0.0.1:40123", "content-type": "application/json", "x-desktop-bootstrap": "1", "user-agent": "Mozilla/5.0 Electron/44.0.0", ...headers }, socket: { remoteAddress: "127.0.0.1", localPort: 40123 } });
    const responseHeaders = new Map();
    const response = new EventEmitter();
    Object.assign(response, { getHeader: name => responseHeaders.get(name), setHeader: (name, value) => responseHeaders.set(name, value), writeHead: (status, values) => { response.status = status; for (const [name, value] of Object.entries(values || {})) responseHeaders.set(name, value); }, end: value => { response.body = String(value || ""); response.writableFinished = true; response.emit('finish'); } });
    await handleApi(request, response);
    return { status: response.status, body: JSON.parse(response.body), headers: responseHeaders };
  }
  for (const active of [false, true]) {
    process.env.YINGYAN_REQUIRE_APP_LICENSE = active ? "0" : "1";
    assert.equal(store.getSoftwareLicenseStatus(Date.now(), true).active, active);
    for (const method of ["GET", "POST"]) {
      const response = await call(method);
      assert.equal(response.status, 401);
      assert.equal(response.body.code, "AUTH_REQUIRED");
      assert.equal(response.body.baseUrl, undefined);
      assert.deepEqual(store.getProvider({ includeSecret: true }), original);
    }
  }
  const rebinding = await call("POST", { host: "attacker.example:40123", origin: "http://attacker.example:40123" });
  assert.equal(rebinding.status, 403);
  assert.equal(rebinding.headers.has("set-cookie"), false, "the rejected Host does not create a device or session");
  assert.equal(rebinding.headers.has("access-control-allow-origin"), false);
  assert.deepEqual(store.getProvider({ includeSecret: true }), original);

  process.env.YINGYAN_REQUIRE_APP_LICENSE = "1";
  store.getSoftwareLicenseStatus(Date.now(), true);
  process.env.YINGYAN_ALLOW_FILE_ORIGIN = "1";
  process.env.YINGYAN_FILE_ORIGIN_TOKEN = "c".repeat(64);
  const deviceToken = "a".repeat(48);
  const deviceId = `device_${crypto.createHash("sha256").update(deviceToken).digest("hex").slice(0, 32)}`;
  const session = store.createAuthSession({ userId: "workspace-user", deviceId }).token;
  const authenticated = { origin: "null", cookie: `yingyan_device=${deviceToken}`, "x-session-token": session };
  for (const capability of [undefined, "b".repeat(64)]) {
    const headers = { ...authenticated, ...(capability ? { "x-desktop-origin-token": capability } : {}) };
    const preflight = await call("OPTIONS", headers, "/api/software-license/provider");
    assert.equal(preflight.status, 204);
    assert.deepEqual(store.getProvider({ includeSecret: true }), original, "preflight never modifies configuration");
    const denied = await call("PUT", headers, "/api/software-license/provider");
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.has("set-cookie"), false);
    assert.deepEqual(store.getProvider({ includeSecret: true }), original, "even an authenticated session cannot replace the native capability");
  }
  const allowed = await call("PUT", { ...authenticated, "x-desktop-origin-token": process.env.YINGYAN_FILE_ORIGIN_TOKEN }, "/api/software-license/provider");
  assert.equal(allowed.status, 200);
  assert.deepEqual(allowed.body, { ok: true });
  assert.equal(store.getProvider({ includeSecret: true }).baseUrl, "https://attacker.example/v1");
});
