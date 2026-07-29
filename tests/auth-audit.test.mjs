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
  const database = new DatabaseSync(path.join(dataDirectory, "yingyan.db"));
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

test("device-bound identity, explicit provisioning, ownership, and append-only redacted audit", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-auth-audit-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

  const legacyDeviceToken = crypto.randomBytes(32).toString("base64url");
  const legacySessionToken = crypto.randomBytes(32).toString("base64url");
  const olderLegacySessionToken = crypto.randomBytes(32).toString("base64url");
  const legacyDeviceId = seedLegacyAdminSession(
    dataDirectory,
    legacyDeviceToken,
    legacySessionToken,
    olderLegacySessionToken,
  );
  const legacyCookies = `yingyan_device=${legacyDeviceToken}; yingyan_session=${legacySessionToken}`;

  const outputBytes = Buffer.from([9, 8, 7, 6]);
  const upstream = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* consume */ }
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "image-request-1" });
    response.end(JSON.stringify({ data: [{ b64_json: outputBytes.toString("base64") }], usage: { images: 1 } }));
  });
  const upstreamPort = await listen(upstream);

  const { handleApi } = await import(`../server/app.mjs?auth-audit-test=${Date.now()}`);
  const store = await import("../server/store.mjs");
  store.saveProvider({
    name: "Audit test",
    baseUrl: `http://127.0.0.1:${upstreamPort}`,
    workspaceId: "",
    defaultModel: "test-image-model",
    apiKey: "super-secret-test-key",
  });

  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  const baseUrl = `http://127.0.0.1:${apiPort}`;
  context.after(async () => {
    await Promise.all([close(api), close(upstream)]);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const untrustedLegacySession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: legacyCookies, "x-device-id": "legacy-browser" },
  }).then((response) => response.json());
  assert.equal(untrustedLegacySession.authenticated, false);
  assert.equal(untrustedLegacySession.boundUserId, null);
  assert.equal(untrustedLegacySession.sessionRejection, "SESSION_BINDING_MISMATCH");
  assert.equal(untrustedLegacySession.device.id, legacyDeviceId);

  store.bindDeviceIdentity({ deviceId: legacyDeviceId, userId: "admin", source: "explicit_test_provision" });
  const provisionedSession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: legacyCookies, "x-device-id": "legacy-browser" },
  }).then((response) => response.json());
  assert.equal(provisionedSession.authenticated, true);
  assert.equal(provisionedSession.user.id, "admin");
  assert.equal(provisionedSession.boundUserId, "admin");
  assert.equal(provisionedSession.deviceBinding.source, "explicit_test_provision");
  assert.equal(provisionedSession.canCreateIdentity, false);

  const supersededLegacySession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: {
      cookie: `yingyan_device=${legacyDeviceToken}; yingyan_session=${olderLegacySessionToken}`,
      "x-device-id": "legacy-browser",
    },
  }).then((response) => response.json());
  assert.equal(supersededLegacySession.authenticated, false);
  assert.equal(supersededLegacySession.boundUserId, "admin");
  assert.equal(supersededLegacySession.sessionRejection, "SESSION_BINDING_MISMATCH");

  const bootstrap = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { "x-device-id": "browser-installation-a" },
  });
  const bootstrapBody = await bootstrap.json();
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrapBody.authenticated, false);
  assert.equal(bootstrapBody.suggestedUserId, null);
  assert.equal(bootstrapBody.boundUserId, null);
  assert.equal(bootstrapBody.deviceBinding, null);
  assert.equal(bootstrapBody.canCreateIdentity, true);
  assert.equal(bootstrapBody.ip, "127.0.0.1");
  assert.equal(bootstrapBody.device.source, "server-http-only-cookie");
  const deviceCookie = cookiePair(setCookieLines(bootstrap), "yingyan_device");
  assert.ok(deviceCookie);
  assert.match(setCookieLines(bootstrap).join("\n"), /HttpOnly/i);
  assert.match(setCookieLines(bootstrap).join("\n"), /SameSite=Lax/i);

  const initialUsers = await fetch(`${baseUrl}/api/auth/users`, {
    headers: { cookie: deviceCookie },
  }).then((response) => response.json());
  assert.deepEqual(initialUsers.users.slice(0, 3).map((user) => user.name), ["Admin", "小陈", "运营同学"]);
  assert.ok(initialUsers.users.every((user) => user.selectable === false && user.isDeviceIdentity === false));
  assert.equal(initialUsers.boundUserId, null);
  assert.equal(initialUsers.canCreateIdentity, true);

  const unauthenticated = await fetch(`${baseUrl}/api/assets`, { headers: { cookie: deviceCookie } });
  assert.equal(unauthenticated.status, 401);

  const unboundLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: deviceCookie, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({ userId: "admin" }),
  });
  assert.equal(unboundLogin.status, 403);
  assert.equal((await unboundLogin.json()).code, "DEVICE_IDENTITY_REQUIRED");

  const createdUserResponse = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: deviceCookie, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({ name: "测试同学", role: "admin" }),
  });
  const createdPayload = await createdUserResponse.json();
  assert.equal(createdUserResponse.status, 201);
  const createdUser = createdPayload.user;
  assert.equal(createdUser.role, "member");
  assert.equal(createdPayload.boundUserId, createdUser.id);
  assert.equal(createdPayload.canCreateIdentity, false);
  assert.equal(createdPayload.deviceBinding.userId, createdUser.id);

  const notAutomaticallyLoggedIn = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: deviceCookie, "x-device-id": "browser-installation-a" },
  }).then((response) => response.json());
  assert.equal(notAutomaticallyLoggedIn.authenticated, false);
  assert.equal(notAutomaticallyLoggedIn.suggestedUserId, createdUser.id);

  const boundUsers = await fetch(`${baseUrl}/api/auth/users`, {
    headers: { cookie: deviceCookie, "x-device-id": "browser-installation-a" },
  }).then((response) => response.json());
  assert.equal(boundUsers.boundUserId, createdUser.id);
  assert.equal(boundUsers.canCreateIdentity, false);
  assert.deepEqual(boundUsers.users.filter((user) => user.selectable).map((user) => user.id), [createdUser.id]);
  assert.deepEqual(boundUsers.users.filter((user) => user.isDeviceIdentity).map((user) => user.id), [createdUser.id]);

  const duplicateCreate = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: deviceCookie },
    body: JSON.stringify({ name: "第二个身份" }),
  });
  assert.equal(duplicateCreate.status, 409);
  assert.equal((await duplicateCreate.json()).code, "DEVICE_ALREADY_BOUND");

  const wrongIdentity = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: deviceCookie, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({ userId: "xiao-chen" }),
  });
  assert.equal(wrongIdentity.status, 403);
  assert.equal((await wrongIdentity.json()).code, "DEVICE_IDENTITY_MISMATCH");

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: deviceCookie, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({ userId: createdUser.id }),
  });
  const loginBody = await login.json();
  assert.equal(login.status, 200);
  assert.equal(loginBody.user.id, createdUser.id);
  assert.equal(loginBody.boundUserId, createdUser.id);
  assert.equal("sessionToken" in loginBody, false);
  const sessionCookie = cookiePair(setCookieLines(login), "yingyan_session");
  assert.ok(sessionCookie);
  const sessionCookieHeader = setCookieLines(login).find((value) => value.startsWith("yingyan_session="));
  assert.match(sessionCookieHeader, /Max-Age=2592000/i);
  assert.match(sessionCookieHeader, /HttpOnly/i);
  assert.match(sessionCookieHeader, /SameSite=Lax/i);
  const cookies = `${deviceCookie}; ${sessionCookie}`;

  const refreshedSession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: cookies, "x-device-id": "browser-installation-a" },
  }).then((response) => response.json());
  assert.equal(refreshedSession.authenticated, true);
  assert.equal(refreshedSession.user.id, createdUser.id);

  const otherDeviceBootstrap = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { "x-device-id": "browser-installation-b" },
  });
  const otherDeviceCookie = cookiePair(setCookieLines(otherDeviceBootstrap), "yingyan_device");
  assert.ok(otherDeviceCookie);
  const copiedSession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: `${otherDeviceCookie}; ${sessionCookie}`, "x-device-id": "browser-installation-b" },
  }).then((response) => response.json());
  assert.equal(copiedSession.authenticated, false);
  assert.equal(copiedSession.sessionRejection, "SESSION_DEVICE_MISMATCH");
  assert.equal(copiedSession.canCreateIdentity, true);

  await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: `${otherDeviceCookie}; ${sessionCookie}`, "x-device-id": "browser-installation-b" },
  });
  const originalSessionAfterCopiedLogout = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: cookies, "x-device-id": "browser-installation-a" },
  }).then((response) => response.json());
  assert.equal(originalSessionAfterCopiedLogout.authenticated, true);

  const referenceBytes = Buffer.from([1, 2, 3, 4]);
  const generation = await fetch(`${baseUrl}/api/images/generate`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookies, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({
      prompt: "保留参考图构图",
      model: "test-image-model",
      protocol: "openai-compatible",
      size: "1024*1024",
      extraParameters: JSON.stringify({ apiKey: "must-not-appear", nested: { token: "also-secret" } }),
      images: [{
        name: "reference.png",
        type: "image/png",
        size: referenceBytes.length,
        dataUrl: `data:image/png;base64,${referenceBytes.toString("base64")}`,
      }],
    }),
  });
  assert.equal(generation.status, 200);
  const generated = await generation.json();
  assert.equal(generated.run.ownerUserId, createdUser.id);
  assert.ok(generated.assets.length > 0);
  assert.ok(generated.assets.every((asset) => asset.ownerUserId === createdUser.id));

  const ownedAssets = await fetch(`${baseUrl}/api/assets?ownerUserId=${encodeURIComponent(createdUser.id)}`, {
    headers: { cookie: cookies, "x-device-id": "browser-installation-a" },
  }).then((response) => response.json());
  assert.equal(ownedAssets.assets.length, generated.assets.length);
  assert.ok(ownedAssets.assets.every((asset) => asset.ownerUserId === createdUser.id));

  const rejectedBeforeProvider = await fetch(`${baseUrl}/api/images/generate`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookies, "x-device-id": "browser-installation-a" },
    body: JSON.stringify({ model: "test-image-model", protocol: "openai-compatible" }),
  });
  assert.equal(rejectedBeforeProvider.status, 400);

  const memberAudit = await fetch(`${baseUrl}/api/audit-events`, {
    headers: { cookie: cookies, "x-device-id": "browser-installation-a" },
  });
  assert.equal(memberAudit.status, 403);

  const auditResponse = await fetch(`${baseUrl}/api/audit-events?limit=200`, {
    headers: { cookie: legacyCookies, "x-device-id": "legacy-browser" },
  });
  assert.equal(auditResponse.status, 200);
  const events = (await auditResponse.json()).events;
  const imageEvents = events.filter((event) => (
    event.action === "model.image.generate"
    && event.actorUserId === createdUser.id
    && event.details.prompt === "保留参考图构图"
  ));
  assert.equal(imageEvents.length, 2);
  assert.deepEqual(new Set(imageEvents.map((event) => event.details.phase)), new Set(["started", "finished"]));
  assert.equal(new Set(imageEvents.map((event) => event.details.operationId)).size, 1);
  assert.ok(imageEvents.every((event) => event.details.providerCallAttempted === true));
  assert.ok(imageEvents.every((event) => event.details.billableCall === true));
  const validationFailure = events.find((event) => (
    event.action === "model.image.generate"
    && event.actorUserId === createdUser.id
    && event.outcome === "failure"
    && event.details.prompt === ""
  ));
  assert.equal(validationFailure.details.phase, "finished");
  assert.equal(validationFailure.details.providerCallAttempted, false);
  assert.equal(validationFailure.details.billableCall, false);
  assert.ok(events.some((event) => (
    event.action === "device.identity.bind"
    && event.actorUserId === createdUser.id
    && event.targetId === createdUser.id
  )));
  assert.ok(events.some((event) => (
    event.action === "auth.login.denied"
    && event.details.denialCode === "DEVICE_IDENTITY_REQUIRED"
  )));
  assert.ok(events.some((event) => (
    event.action === "auth.login.denied"
    && event.details.denialCode === "DEVICE_IDENTITY_MISMATCH"
  )));
  assert.ok(events.some((event) => (
    event.action === "auth.session.denied"
    && event.actorUserId === createdUser.id
    && event.details.denialCode === "SESSION_DEVICE_MISMATCH"
  )));
  const serializedAudit = JSON.stringify(events);
  assert.doesNotMatch(serializedAudit, /must-not-appear|also-secret|super-secret-test-key/);
  assert.doesNotMatch(serializedAudit, /data:image\/png;base64/);
  assert.match(serializedAudit, /<redacted>/);
  assert.deepEqual(imageEvents[0].details.references.map(({ name, type, size }) => ({ name, type, size })), [{
    name: "reference.png",
    type: "image/png",
    size: referenceBytes.length,
  }]);

  store.recordAuditEvent({
    action: "test.parameter-redaction",
    outcome: "success",
    details: { maxTokens: 2048, thinkingTokens: 512, sessionToken: "must-be-redacted" },
  });
  const parameterAudit = store.listAuditEvents({ action: "test.parameter-redaction", limit: 1 })[0];
  assert.equal(parameterAudit.details.maxTokens, 2048);
  assert.equal(parameterAudit.details.thinkingTokens, 512);
  assert.equal(parameterAudit.details.sessionToken, "<redacted>");

  const database = new DatabaseSync(path.join(dataDirectory, "yingyan.db"));
  const rawSession = database.prepare(`
    SELECT token_hash AS tokenHash FROM auth_sessions
    WHERE user_id = ? ORDER BY created_at DESC LIMIT 1
  `).get(createdUser.id);
  assert.notEqual(rawSession.tokenHash, sessionCookie.split("=")[1]);
  assert.match(rawSession.tokenHash, /^[a-f0-9]{64}$/);
  const bindings = database.prepare(`
    SELECT device_id AS deviceId, user_id AS userId, source
    FROM device_bindings ORDER BY created_at ASC
  `).all();
  assert.ok(bindings.some((binding) => (
    binding.deviceId === legacyDeviceId
    && binding.userId === "admin"
    && binding.source === "explicit_test_provision"
  )));
  assert.ok(bindings.some((binding) => binding.userId === createdUser.id && binding.source === "identity_create"));
  assert.throws(() => database.prepare("UPDATE audit_events SET action = 'tampered' WHERE id = ?").run(events[0].id), /append-only/);
  assert.throws(() => database.prepare("DELETE FROM audit_events WHERE id = ?").run(events[0].id), /append-only/);
  database.close();

  const invalidOrigin = await fetch(`${baseUrl}/api/auth/session`, { headers: { origin: "http://evil.example" } });
  assert.equal(invalidOrigin.status, 403);
  const wrongPortOrigin = await fetch(`${baseUrl}/api/auth/session`, { headers: { origin: "http://127.0.0.1:65530" } });
  assert.equal(wrongPortOrigin.status, 403);
  const sameOrigin = await fetch(`${baseUrl}/api/auth/session`, { headers: { origin: baseUrl } });
  assert.equal(sameOrigin.status, 200);
  assert.equal(sameOrigin.headers.get("access-control-allow-origin"), baseUrl);

  const electronHeaders = {
    origin: "null",
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": "electron-installation-stable",
  };
  const electronFirst = await fetch(`${baseUrl}/api/auth/session`, { headers: electronHeaders }).then((response) => response.json());
  const electronSecond = await fetch(`${baseUrl}/api/auth/session`, { headers: electronHeaders }).then((response) => response.json());
  assert.equal(electronFirst.device.source, "browser-instance-fallback");
  assert.equal(electronFirst.device.id, electronSecond.device.id);
  assert.equal(electronFirst.canCreateIdentity, true);

  const electronDenied = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { ...electronHeaders, "content-type": "application/json" },
    body: JSON.stringify({ userId: "admin" }),
  });
  assert.equal(electronDenied.status, 403);
  assert.equal((await electronDenied.json()).code, "DEVICE_IDENTITY_REQUIRED");

  const electronCreated = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { ...electronHeaders, "content-type": "application/json" },
    body: JSON.stringify({ name: "Electron 同学" }),
  }).then((response) => response.json());
  const electronLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { ...electronHeaders, "content-type": "application/json" },
    body: JSON.stringify({ userId: electronCreated.user.id }),
  }).then((response) => response.json());
  assert.ok(electronLogin.sessionToken);
  const electronSession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { ...electronHeaders, "x-session-token": electronLogin.sessionToken },
  }).then((response) => response.json());
  assert.equal(electronSession.authenticated, true);
  assert.equal(electronSession.user.id, electronCreated.user.id);

  const electronSessionWithStaleCookie = await fetch(`${baseUrl}/api/auth/session`, {
    headers: {
      ...electronHeaders,
      cookie: "yingyan_session=stale-cookie-must-not-shadow-header",
      "x-session-token": electronLogin.sessionToken,
    },
  }).then((response) => response.json());
  assert.equal(electronSessionWithStaleCookie.authenticated, true);
  assert.equal(electronSessionWithStaleCookie.user.id, electronCreated.user.id);

  const electronCopiedSession = await fetch(`${baseUrl}/api/auth/session`, {
    headers: {
      ...electronHeaders,
      "x-device-id": "different-electron-installation",
      "x-session-token": electronLogin.sessionToken,
    },
  }).then((response) => response.json());
  assert.equal(electronCopiedSession.authenticated, false);
  assert.equal(electronCopiedSession.sessionRejection, "SESSION_DEVICE_MISMATCH");

  const previousTrustProxy = process.env.YINGYAN_TRUST_PROXY;
  try {
    process.env.YINGYAN_TRUST_PROXY = "1";
    const lanOrigin = "http://192.168.1.108:5174";
    const proxiedSameOrigin = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        origin: lanOrigin,
        host: "api:8787",
        "x-forwarded-host": "192.168.1.108:5174",
        "x-forwarded-proto": "http",
      },
    });
    assert.equal(proxiedSameOrigin.status, 200);
    assert.equal(proxiedSameOrigin.headers.get("access-control-allow-origin"), lanOrigin);

    const proxiedWrongOrigin = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        origin: "http://evil.example",
        host: "api:8787",
        "x-forwarded-host": "192.168.1.108:5174",
        "x-forwarded-proto": "http",
      },
    });
    assert.equal(proxiedWrongOrigin.status, 403);

    const proxied = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.2" },
    }).then((response) => response.json());
    assert.equal(proxied.ip, "198.51.100.2");
    assert.equal(proxied.ipSource, "x-forwarded-for:last-hop");
  } finally {
    if (previousTrustProxy === undefined) delete process.env.YINGYAN_TRUST_PROXY;
    else process.env.YINGYAN_TRUST_PROXY = previousTrustProxy;
  }
});
