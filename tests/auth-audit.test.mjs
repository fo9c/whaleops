import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function setCookieLines(response) {
  return typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
}

function cookiePair(lines, name) {
  const line = lines.find((value) => value.startsWith(`${name}=`));
  return line?.split(";", 1)[0] || null;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function seedLegacyAdminSession(dataDirectory, deviceToken, sessionToken, olderSessionToken) {
  const database = new DatabaseSync(path.join(dataDirectory, "whaleops.db"));
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE app_users (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      avatar_color TEXT NOT NULL DEFAULT '#4D6BFE',
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_by_user_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES app_users(id),
      device_id TEXT,
      client_instance_id TEXT,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
  `);
  const now = new Date();
  const createdAt = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const deviceId = `device_${sha256(deviceToken).slice(0, 32)}`;
  database.prepare(`
    INSERT INTO app_users (
      id, display_name, role, avatar_color, is_active, created_by_user_id, created_at
    ) VALUES ('admin', 'Admin', 'admin', '#4D6BFE', 1, NULL, ?)
  `).run(createdAt);
  database.prepare(`
    INSERT INTO app_users (
      id, display_name, role, avatar_color, is_active, created_by_user_id, created_at
    ) VALUES ('xiao-chen', '小陈', 'member', '#2F7DE1', 1, NULL, ?)
  `).run(new Date(now.getTime() - 30 * 60 * 1000).toISOString());
  database.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, user_id, device_id, client_instance_id, ip_address, user_agent,
      created_at, expires_at, revoked_at
    ) VALUES ('older-member-session', ?, 'xiao-chen', ?, 'legacy-browser', '127.0.0.1',
              'legacy-test-agent', ?, ?, NULL)
  `).run(
    sha256(olderSessionToken),
    deviceId,
    new Date(now.getTime() - 20 * 60 * 1000).toISOString(),
    expiresAt,
  );
  database.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, user_id, device_id, client_instance_id, ip_address, user_agent,
      created_at, expires_at, revoked_at
    ) VALUES ('legacy-admin-session', ?, 'admin', ?, 'legacy-browser', '127.0.0.1',
              'legacy-test-agent', ?, ?, NULL)
  `).run(sha256(sessionToken), deviceId, createdAt, expiresAt);
  database.close();
  return deviceId;
}

test("fixed password accounts preserve device sessions, shared business access and append-only redacted audit", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousFileOrigin = process.env.YINGYAN_ALLOW_FILE_ORIGIN;
  const previousFileToken = process.env.YINGYAN_FILE_ORIGIN_TOKEN;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-auth-audit-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_ALLOW_FILE_ORIGIN = "1";
  process.env.YINGYAN_FILE_ORIGIN_TOKEN = "b".repeat(64);
  const legacyDeviceToken = crypto.randomBytes(32).toString("base64url");
  const legacySessionToken = crypto.randomBytes(32).toString("base64url");
  const olderLegacySessionToken = crypto.randomBytes(32).toString("base64url");
  seedLegacyAdminSession(dataDirectory, legacyDeviceToken, legacySessionToken, olderLegacySessionToken);

  const outputBytes = Buffer.from([9, 8, 7, 6]);
  let upstreamCalls = 0;
  const upstream = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* consume */ }
    upstreamCalls++;
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "image-request-1" });
    response.end(JSON.stringify({ data: [{ b64_json: outputBytes.toString("base64") }], usage: { images: 1 } }));
  });
  const upstreamPort = await listen(upstream);
  const { handleApi, closeApiResources } = await import("../server/app.mjs?auth-audit-test=" + Date.now());
  const store = await import("../server/store.mjs");
  store.saveProvider({ name: "Audit test", baseUrl: "http://127.0.0.1:" + upstreamPort, workspaceId: "", defaultModel: "test-image-model", apiKey: "super-secret-test-key" });
  store.grantCredits("admin", 20);
  const api = http.createServer(handleApi);
  const baseUrl = "http://127.0.0.1:" + await listen(api);
  context.after(async () => {
    await Promise.all([close(api), close(upstream)]);
    await closeApiResources();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousFileOrigin === undefined) delete process.env.YINGYAN_ALLOW_FILE_ORIGIN;
    else process.env.YINGYAN_ALLOW_FILE_ORIGIN = previousFileOrigin;
    if (previousFileToken === undefined) delete process.env.YINGYAN_FILE_ORIGIN_TOKEN;
    else process.env.YINGYAN_FILE_ORIGIN_TOKEN = previousFileToken;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const session = headers => fetch(baseUrl + "/api/auth/session", { headers }).then(r => r.json());
  const post = (route, headers, body) => fetch(baseUrl + route, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });

  for (const token of [legacySessionToken, olderLegacySessionToken]) {
    assert.equal((await session({ cookie: "yingyan_device=" + legacyDeviceToken + "; yingyan_session=" + token, "x-device-id": "legacy-browser" })).authenticated, false, "old passwordless sessions are revoked on migration");
  }
  assert.deepEqual(store.accountList().map(user => user.id).sort(), ["admin", "workspace-user"]);
  assert.equal(store.getAppUser("xiao-chen"), null, "retired identities cannot authenticate");

  const bootstrap = await fetch(baseUrl + "/api/auth/session", { headers: { "x-device-id": "browser-a" } });
  const bootstrapBody = await bootstrap.json();
  assert.equal(bootstrapBody.authenticated, false);
  assert.equal(bootstrapBody.canCreateIdentity, false);
  assert.equal(bootstrapBody.ip, "127.0.0.1");
  assert.equal(bootstrapBody.device.source, "server-http-only-cookie");
  const deviceCookie = cookiePair(setCookieLines(bootstrap), "yingyan_device");
  assert.ok(deviceCookie);
  assert.match(setCookieLines(bootstrap).join("\n"), /HttpOnly/i);
  assert.match(setCookieLines(bootstrap).join("\n"), /SameSite=Lax/i);
  const browserHeaders = { cookie: deviceCookie, "x-device-id": "browser-a" };
  assert.equal((await fetch(baseUrl + "/api/assets", { headers: browserHeaders })).status, 401);
  for (const route of ["/api/auth/users", "/api/auth/register"]) {
    const forbidden = await post(route, browserHeaders, { name: "third account", role: "admin", password: "never-audit-this" });
    assert.equal(forbidden.status, 403);
    assert.equal((await forbidden.json()).code, "FIXED_ACCOUNT_MODE");
  }
  assert.equal((await post("/api/auth/login", browserHeaders, { userId: "admin" })).status, 401, "user id alone is not a credential");
  assert.equal((await post("/api/auth/login", browserHeaders, { password: "wrong-password-never-log" })).status, 401);

  const login = await post("/api/auth/login", browserHeaders, { password: "jingyu123" });
  const loginBody = await login.json();
  assert.equal(login.status, 200);
  assert.equal(loginBody.user.id, "workspace-user");
  assert.equal("sessionToken" in loginBody, false);
  const sessionCookie = cookiePair(setCookieLines(login), "yingyan_session");
  const cookieHeader = setCookieLines(login).find(value => value.startsWith("yingyan_session="));
  assert.match(cookieHeader, /Max-Age=2592000/i);
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /SameSite=Lax/i);
  const userHeaders = { ...browserHeaders, cookie: deviceCookie + "; " + sessionCookie };
  assert.equal((await session(userHeaders)).user.id, "workspace-user");

  const otherBootstrap = await fetch(baseUrl + "/api/auth/session", { headers: { "x-device-id": "browser-b" } });
  const otherDeviceCookie = cookiePair(setCookieLines(otherBootstrap), "yingyan_device");
  const copiedHeaders = { cookie: otherDeviceCookie + "; " + sessionCookie, "x-device-id": "browser-b" };
  const copied = await session(copiedHeaders);
  assert.equal(copied.authenticated, false);
  assert.equal(copied.sessionRejection, "SESSION_DEVICE_MISMATCH");
  assert.equal(copied.canCreateIdentity, false);
  await post("/api/auth/logout", copiedHeaders, {});
  assert.equal((await session(userHeaders)).authenticated, true, "a rejected copied session cannot log the legitimate session out");

  const adminHeaders = { origin: "null", "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "admin-installation", "x-desktop-origin-token": process.env.YINGYAN_FILE_ORIGIN_TOKEN };
  const adminLogin = await post("/api/auth/login", adminHeaders, { admin: true, password: "jingyu123" });
  const adminPayload = await adminLogin.json();
  assert.equal(adminPayload.user.id, "admin");
  adminHeaders["x-session-token"] = adminPayload.sessionToken;
  const accounts = await fetch(baseUrl + "/api/admin/users", { headers: adminHeaders }).then(r => r.json());
  assert.deepEqual(accounts.users.map(user => user.id).sort(), ["admin", "workspace-user"]);

  const referenceBytes = Buffer.from([1, 2, 3, 4]);
  const generation = await post("/api/images/generate", userHeaders, {
    prompt: "保留参考图构图", model: "test-image-model", protocol: "openai-compatible", size: "1024*1024",
    extraParameters: JSON.stringify({ apiKey: "must-not-appear", nested: { token: "also-secret" } }),
    images: [{ name: "reference.png", type: "image/png", size: referenceBytes.length, dataUrl: "data:image/png;base64," + referenceBytes.toString("base64") }],
  });
  assert.equal(generation.status, 200);
  const generated = await generation.json();
  assert.equal(generated.run.ownerUserId, "workspace-user");
  assert.ok(generated.assets.length > 0);
  assert.ok(generated.assets.every(asset => asset.ownerUserId === "workspace-user"));
  const sharedAssets = await fetch(baseUrl + "/api/assets", { headers: adminHeaders }).then(r => r.json());
  assert.ok(sharedAssets.assets.some(asset => asset.id === generated.assets[0].id));
  const invalid = await post("/api/images/generate", userHeaders, { model: "test-image-model", protocol: "openai-compatible" });
  assert.equal(invalid.status, 400);
  assert.equal(upstreamCalls, 1, "validation failure does not reach the provider");

  assert.equal((await fetch(baseUrl + "/api/audit-events", { headers: userHeaders })).status, 403);
  assert.equal((await fetch(baseUrl + "/api/admin/users", { headers: userHeaders })).status, 403);
  const auditResponse = await fetch(baseUrl + "/api/audit-events?limit=200", { headers: adminHeaders });
  assert.equal(auditResponse.status, 200);
  const events = (await auditResponse.json()).events;
  const imageEvents = events.filter(event => event.action === "model.image.generate" && event.actorUserId === "workspace-user" && event.details.prompt === "保留参考图构图");
  assert.equal(imageEvents.length, 2);
  assert.deepEqual(new Set(imageEvents.map(event => event.details.phase)), new Set(["started", "finished"]));
  assert.equal(new Set(imageEvents.map(event => event.details.operationId)).size, 1);
  assert.ok(imageEvents.every(event => event.details.providerCallAttempted === true && event.details.billableCall === true));
  const failure = events.find(event => event.action === "model.image.generate" && event.outcome === "failure");
  assert.equal(failure.details.providerCallAttempted, false);
  assert.equal(failure.details.billableCall, false);
  assert.ok(events.some(event => event.action === "auth.login.denied"));
  assert.ok(events.some(event => event.action === "auth.login" && event.actorUserId === "workspace-user"));
  assert.ok(events.some(event => event.action === "auth.session.denied" && event.details.denialCode === "SESSION_DEVICE_MISMATCH"));
  const serializedAudit = JSON.stringify(events);
  assert.doesNotMatch(serializedAudit, /must-not-appear|also-secret|super-secret-test-key|never-audit-this|wrong-password-never-log|jingyu123|data:image\/png;base64/);
  assert.match(serializedAudit, /<redacted>/);
  assert.deepEqual(imageEvents[0].details.references.map(({ name, type, size }) => ({ name, type, size })), [{ name: "reference.png", type: "image/png", size: referenceBytes.length }]);

  store.recordAuditEvent({ action: "test.parameter-redaction", outcome: "success", details: { maxTokens: 2048, thinkingTokens: 512, sessionToken: "must-be-redacted" } });
  const parameterAudit = store.listAuditEvents({ action: "test.parameter-redaction", limit: 1 })[0];
  assert.equal(parameterAudit.details.maxTokens, 2048);
  assert.equal(parameterAudit.details.thinkingTokens, 512);
  assert.equal(parameterAudit.details.sessionToken, "<redacted>");
  const database = new DatabaseSync(path.join(dataDirectory, "whaleops.db"));
  try {
    const rawSession = database.prepare("SELECT token_hash AS tokenHash FROM auth_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get("workspace-user");
    assert.notEqual(rawSession.tokenHash, sessionCookie.split("=")[1]);
    assert.match(rawSession.tokenHash, /^[a-f0-9]{64}$/);
    const credentials = database.prepare("SELECT password_hash AS passwordHash FROM account_credentials WHERE user_id = ?").get("workspace-user");
    assert.notEqual(credentials.passwordHash, "jingyu123");
    assert.throws(() => database.prepare("UPDATE audit_events SET action='tampered' WHERE id=?").run(events[0].id), /append-only/);
    assert.throws(() => database.prepare("DELETE FROM audit_events WHERE id=?").run(events[0].id), /append-only/);
  } finally { database.close(); }

  assert.equal((await fetch(baseUrl + "/api/auth/session", { headers: { origin: "http://evil.example" } })).status, 403);
  assert.equal((await fetch(baseUrl + "/api/auth/session", { headers: { origin: "http://127.0.0.1:65530" } })).status, 403);
  const sameOrigin = await fetch(baseUrl + "/api/auth/session", { headers: { origin: baseUrl } });
  assert.equal(sameOrigin.status, 200);
  assert.equal(sameOrigin.headers.get("access-control-allow-origin"), baseUrl);
  const staleCookie = await session({ ...adminHeaders, cookie: "yingyan_session=stale-cookie-must-not-shadow-header" });
  assert.equal(staleCookie.authenticated, true);
  assert.equal(staleCookie.user.id, "admin");
  const copiedElectron = await session({ ...adminHeaders, "x-device-id": "different-installation" });
  assert.equal(copiedElectron.authenticated, false);
  assert.equal(copiedElectron.sessionRejection, "SESSION_DEVICE_MISMATCH");

  const { origin: _fileOrigin, ...originlessDesktop } = adminHeaders;
  const originlessSession = await session(originlessDesktop);
  assert.equal(originlessSession.authenticated, true, "Electron file fetch may omit Origin");
  const noisyCookie = await session({ ...originlessDesktop, cookie: `yingyan_device=${crypto.randomBytes(32).toString("base64url")}` });
  assert.equal(noisyCookie.authenticated, true, "desktop header transport uses its stable installation ID");
  const copiedOriginless = await session({ ...originlessDesktop, "x-device-id": "other-desktop-installation" });
  assert.equal(copiedOriginless.sessionRejection, "SESSION_DEVICE_MISMATCH");
  const ordinaryClient = await session({ ...originlessDesktop, "user-agent": "ordinary-web-client" });
  assert.equal(ordinaryClient.authenticated, false, "normal clients do not gain desktop device fallback");

  const previousTrustProxy = process.env.YINGYAN_TRUST_PROXY;
  const previousOrigins = process.env.YINGYAN_ALLOWED_ORIGINS;
  try {
    process.env.YINGYAN_TRUST_PROXY = "1";
    const lanOrigin = "http://192.168.1.108:5174";
    process.env.YINGYAN_ALLOWED_ORIGINS = lanOrigin;
    const proxyHeaders = { host: "api:8787", "x-forwarded-host": "192.168.1.108:5174", "x-forwarded-proto": "http" };
    const proxiedOrigin = await fetch(baseUrl + "/api/auth/session", { headers: { ...proxyHeaders, origin: lanOrigin } });
    assert.equal(proxiedOrigin.status, 200);
    assert.equal(proxiedOrigin.headers.get("access-control-allow-origin"), lanOrigin);
    assert.equal((await fetch(baseUrl + "/api/auth/session", { headers: { ...proxyHeaders, origin: "http://evil.example" } })).status, 403);
    const proxied = await session({ "x-forwarded-for": "203.0.113.9, 198.51.100.2" });
    assert.equal(proxied.ip, "198.51.100.2");
    assert.equal(proxied.ipSource, "x-forwarded-for:last-hop");
  } finally {
    if (previousTrustProxy === undefined) delete process.env.YINGYAN_TRUST_PROXY;
    else process.env.YINGYAN_TRUST_PROXY = previousTrustProxy;
    if (previousOrigins === undefined) delete process.env.YINGYAN_ALLOWED_ORIGINS;
    else process.env.YINGYAN_ALLOWED_ORIGINS = previousOrigins;
  }
});
