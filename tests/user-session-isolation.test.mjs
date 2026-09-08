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

function cookiePair(response, name) {
  const lines = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  return lines.find((line) => line.startsWith(`${name}=`))?.split(";", 1)[0] || "";
}

async function jsonRequest(baseUrl, route, { cookie = "", method = "GET", body = null, origin = "" } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { response, payload: await response.json() };
}

test("workspace conversations are isolated by the authenticated user session", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-user-session-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

  const { handleApi } = await import(`../server/app.mjs?user-session=${Date.now()}`);
  const store = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;
  context.after(async () => {
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const bootstrap = await fetch(`${baseUrl}/api/auth/session`);
  const deviceCookie = cookiePair(bootstrap, "yingyan_device");
  assert.ok(deviceCookie);

  const adminLogin = await jsonRequest(baseUrl, "/api/auth/local-admin-shortcut", {
    cookie: deviceCookie,
    method: "POST",
    origin: baseUrl,
  });
  assert.equal(adminLogin.response.status, 200);
  const adminCookie = `${deviceCookie}; ${cookiePair(adminLogin.response, "yingyan_session")}`;

  const aliceCreated = await jsonRequest(baseUrl, "/api/admin/users", {
    cookie: adminCookie,
    method: "POST",
    body: { username: "alice.session", password: "alice-pass-2026" },
  });
  const bobCreated = await jsonRequest(baseUrl, "/api/admin/users", {
    cookie: adminCookie,
    method: "POST",
    body: { username: "bob.session", password: "bob-pass-2026" },
  });
  assert.equal(aliceCreated.response.status, 201);
  assert.equal(bobCreated.response.status, 201);

  const aliceLogin = await jsonRequest(baseUrl, "/api/auth/login", {
    cookie: deviceCookie,
    method: "POST",
    body: { username: "alice.session", password: "alice-pass-2026" },
  });
  const bobLogin = await jsonRequest(baseUrl, "/api/auth/login", {
    cookie: deviceCookie,
    method: "POST",
    body: { username: "bob.session", password: "bob-pass-2026" },
  });
  assert.equal(aliceLogin.response.status, 200);
  assert.equal(bobLogin.response.status, 200);
  const aliceCookie = `${deviceCookie}; ${cookiePair(aliceLogin.response, "yingyan_session")}`;
  const bobCookie = `${deviceCookie}; ${cookiePair(bobLogin.response, "yingyan_session")}`;

  const aliceConversation = store.saveExchange({
    title: "Alice only",
    model: "test-model",
    prompt: "Alice message",
    answer: "Alice answer",
    ownerUserId: aliceCreated.payload.user.id,
  });
  const bobConversation = store.saveExchange({
    title: "Bob only",
    model: "test-model",
    prompt: "Bob message",
    answer: "Bob answer",
    ownerUserId: bobCreated.payload.user.id,
  });

  const aliceList = await jsonRequest(baseUrl, "/api/conversations", { cookie: aliceCookie });
  const bobList = await jsonRequest(baseUrl, "/api/conversations", { cookie: bobCookie });
  assert.deepEqual(aliceList.payload.conversations.map((item) => item.id), [aliceConversation.id]);
  assert.deepEqual(bobList.payload.conversations.map((item) => item.id), [bobConversation.id]);

  const crossList = await jsonRequest(baseUrl, `/api/conversations?ownerUserId=${encodeURIComponent(bobCreated.payload.user.id)}`, { cookie: aliceCookie });
  assert.equal(crossList.response.status, 403);
  assert.equal(crossList.payload.code, "OWNER_REQUIRED");

  const crossRead = await jsonRequest(baseUrl, `/api/conversations/${bobConversation.id}`, { cookie: aliceCookie });
  assert.equal(crossRead.response.status, 403);
  assert.equal(crossRead.payload.code, "OWNER_REQUIRED");

  const crossDelete = await jsonRequest(baseUrl, `/api/conversations/${bobConversation.id}`, { cookie: aliceCookie, method: "DELETE" });
  assert.equal(crossDelete.response.status, 403);
  assert.equal(store.getConversation(bobConversation.id).ownerUserId, bobCreated.payload.user.id);

  assert.throws(() => store.saveExchange({
    conversationId: bobConversation.id,
    title: "attempted overwrite",
    model: "test-model",
    prompt: "must fail",
    answer: "must fail",
    ownerUserId: aliceCreated.payload.user.id,
  }), (error) => error.code === "OWNER_REQUIRED" && error.statusCode === 403);

  const sharedRun = store.saveImageRun({
    id: "alice-shared-image-run",
    prompt: "Alice shared asset",
    model: "test-image-model",
    mode: "generate",
    protocol: "test",
    resultImages: ["https://example.invalid/alice-shared.png"],
    ownerUserId: aliceCreated.payload.user.id,
  });
  const sharedAsset = store.listAssetsBySource("image", sharedRun.id)[0];
  assert.ok(sharedAsset);
  const sharedBytes = Buffer.from("shared-team-image");
  const sharedFile = `${sharedAsset.id}.png`;
  fs.writeFileSync(path.join(dataDirectory, "assets", sharedFile), sharedBytes);
  store.markAssetLocal(sharedAsset.id, {
    localFile: sharedFile,
    mimeType: "image/png",
    byteSize: sharedBytes.length,
  });

  const bobAssetList = await jsonRequest(baseUrl, "/api/assets", { cookie: bobCookie });
  assert.ok(bobAssetList.payload.assets.some((item) => item.id === sharedAsset.id));

  const bobRunList = await jsonRequest(baseUrl, "/api/image-runs", { cookie: bobCookie });
  assert.ok(bobRunList.payload.runs.some((item) => item.id === sharedRun.id));
  const bobRunDetail = await jsonRequest(baseUrl, `/api/image-runs/${sharedRun.id}`, { cookie: bobCookie });
  assert.equal(bobRunDetail.response.status, 200);
  assert.equal(bobRunDetail.payload.id, sharedRun.id);

  const bobDownload = await fetch(`${baseUrl}/api/assets/${sharedAsset.id}/download`, {
    headers: { cookie: bobCookie },
  });
  assert.equal(bobDownload.status, 200);
  assert.deepEqual(Buffer.from(await bobDownload.arrayBuffer()), sharedBytes);

  const bobDeleteSharedAsset = await jsonRequest(baseUrl, `/api/assets/${sharedAsset.id}`, {
    cookie: bobCookie,
    method: "DELETE",
  });
  assert.equal(bobDeleteSharedAsset.response.status, 403);
  assert.equal(bobDeleteSharedAsset.payload.code, "OWNER_REQUIRED");
  assert.equal(store.getAsset(sharedAsset.id)?.ownerUserId, aliceCreated.payload.user.id);
});
