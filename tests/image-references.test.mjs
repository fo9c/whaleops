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

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test("image edit references are archived, exposed, and removed with the run", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-references-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);

  const outputBytes = Buffer.from([5, 6, 7, 8]);
  const upstream = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* consume multipart input */ }
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/images/edits");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: [{ b64_json: outputBytes.toString("base64") }] }));
  });
  const upstreamPort = await listen(upstream);

  const { handleApi } = await import(`../server/app.mjs?reference-test=${Date.now()}`);
  const { saveProvider, storageInfo } = await import("../server/store.mjs");
  saveProvider({
    name: "Reference test",
    baseUrl: `http://127.0.0.1:${upstreamPort}`,
    workspaceId: "",
    defaultModel: "test-image-model",
    apiKey: "test-key",
  });

  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  context.after(async () => {
    await Promise.all([close(api), close(upstream)]);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = {
    ...DESKTOP_ORIGIN_HEADERS,
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": "reference-test-browser",
  };
  const identity = await fetch(`http://127.0.0.1:${apiPort}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ name: "Reference Tester" }),
  });
  assert.equal(identity.status, 201);
  const createdUser = (await identity.json()).user;

  const login = await fetch(`http://127.0.0.1:${apiPort}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...deviceHeaders,
    },
    body: JSON.stringify({ userId: createdUser.id }),
  });
  assert.equal(login.status, 200);
  const { sessionToken } = await login.json();
  assert.ok(sessionToken);
  const authHeaders = { ...deviceHeaders, "x-session-token": sessionToken };

  const referenceBytes = Buffer.from([1, 2, 3, 4]);
  const generation = await fetch(`http://127.0.0.1:${apiPort}/api/images/generate`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders },
    body: JSON.stringify({
      prompt: "Use the reference composition",
      model: "test-image-model",
      protocol: "openai-compatible",
      size: "1024*1024",
      n: 1,
      images: [{
        name: "reference.png",
        type: "image/png",
        size: referenceBytes.length,
        dataUrl: `data:image/png;base64,${referenceBytes.toString("base64")}`,
      }],
    }),
  });
  assert.equal(generation.status, 200);
  const payload = await generation.json();
  assert.equal(payload.run.mode, "edit");
  assert.equal(payload.run.inputImages.length, 1);
  assert.equal(payload.run.inputImages[0].archived, true);
  assert.match(payload.run.inputImages[0].mediaPath, /\/references\/0$/);
  assert.equal(fs.readdirSync(storageInfo.referencesDirectory).length, 1);

  const reference = await fetch(`http://127.0.0.1:${apiPort}${payload.run.inputImages[0].mediaPath}`, { headers: authHeaders });
  assert.equal(reference.status, 200);
  assert.deepEqual(Buffer.from(await reference.arrayBuffer()), referenceBytes);

  const storedRun = await fetch(`http://127.0.0.1:${apiPort}/api/image-runs/${payload.run.id}`, { headers: authHeaders }).then((response) => response.json());
  assert.equal(storedRun.inputImages[0].archived, true);
  assert.equal("localFile" in storedRun.inputImages[0], false);

  const deleted = await fetch(`http://127.0.0.1:${apiPort}/api/image-runs/${payload.run.id}`, { method: "DELETE", headers: authHeaders });
  assert.equal(deleted.status, 200);
  assert.equal(fs.readdirSync(storageInfo.referencesDirectory).length, 0);
});
