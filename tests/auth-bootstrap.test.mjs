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

test("only a loopback device can bootstrap the first audit administrator", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousTrustProxy = process.env.YINGYAN_TRUST_PROXY;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-auth-bootstrap-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_TRUST_PROXY = "1";

  const { handleApi } = await import(`../server/app.mjs?auth-bootstrap=${Date.now()}`);
  const store = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;

  context.after(async () => {
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousTrustProxy === undefined) delete process.env.YINGYAN_TRUST_PROXY;
    else process.env.YINGYAN_TRUST_PROXY = previousTrustProxy;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const remoteCreate = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-id": "remote-first-device",
      "x-forwarded-for": "203.0.113.24",
    },
    body: JSON.stringify({ name: "远程首位使用者", role: "admin" }),
  });
  assert.equal(remoteCreate.status, 201);
  assert.equal((await remoteCreate.json()).user.role, "member");
  assert.equal(store.hasBoundAdminIdentity(), false);

  const localCreate = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-device-id": "local-owner-device" },
    body: JSON.stringify({ name: "本机管理员" }),
  });
  assert.equal(localCreate.status, 201);
  assert.equal((await localCreate.json()).user.role, "admin");
  assert.equal(store.hasBoundAdminIdentity(), true);

  const laterRemoteCreate = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-device-id": "remote-later-device",
      "x-forwarded-for": "198.51.100.42",
    },
    body: JSON.stringify({ name: "后续远程使用者", role: "admin" }),
  });
  assert.equal(laterRemoteCreate.status, 201);
  assert.equal((await laterRemoteCreate.json()).user.role, "member");
});
