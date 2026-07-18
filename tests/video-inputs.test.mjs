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

test("video reference inputs are archived, streamed, and removed only with the run", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-video-inputs-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://video-test.cn-beijing.maas.aliyuncs.com/")) {
      assert.equal(init?.method, "POST");
      return new Response(JSON.stringify({
        request_id: "video-input-request",
        output: { task_id: "video-input-task", task_status: "PENDING" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalFetch(input, init);
  };

  const { handleApi } = await import(`../server/app.mjs?video-input-test=${Date.now()}`);
  const { getVideoRun, saveProvider, storageInfo } = await import("../server/store.mjs");
  saveProvider({
    name: "Video input test",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    workspaceId: "video-test",
    defaultModel: "wan3.0-video",
    apiKey: "test-key",
  });

  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  context.after(async () => {
    globalThis.fetch = originalFetch;
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = {
    origin: "null",
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": "video-input-test-browser",
  };
  const identity = await originalFetch(`http://127.0.0.1:${apiPort}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ name: "Video Input Tester" }),
  });
  const createdUser = (await identity.json()).user;
  const login = await originalFetch(`http://127.0.0.1:${apiPort}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ userId: createdUser.id }),
  });
  const { sessionToken } = await login.json();
  const authHeaders = { ...deviceHeaders, "x-session-token": sessionToken };

  const referenceBytes = Buffer.from([11, 22, 33, 44, 55, 66]);
  const creation = await originalFetch(`http://127.0.0.1:${apiPort}/api/videos/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders },
    body: JSON.stringify({
      prompt: "Follow the archived reference",
      model: "wan3.0-video",
      mode: "reference",
      region: "cn-beijing",
      media: [{
        type: "reference_image",
        role: "identity",
        name: "identity.png",
        size: referenceBytes.length,
        mimeType: "image/png",
        url: `data:image/png;base64,${referenceBytes.toString("base64")}`,
      }],
      resolution: "720P",
      ratio: "9:16",
      duration: 5,
    }),
  });
  assert.equal(creation.status, 200);
  const payload = await creation.json();
  assert.equal(payload.run.inputMedia[0].archived, true);
  assert.match(payload.run.inputMedia[0].mediaPath, /\/media\/0$/);
  assert.equal("localFile" in payload.run.inputMedia[0], false);
  assert.equal(fs.readdirSync(storageInfo.videoInputsDirectory).length, 1);

  const media = await originalFetch(`http://127.0.0.1:${apiPort}${payload.run.inputMedia[0].mediaPath}`, { headers: authHeaders });
  assert.equal(media.status, 200);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), referenceBytes);

  const publicRun = await originalFetch(`http://127.0.0.1:${apiPort}/api/video-runs/${payload.run.id}`, { headers: authHeaders }).then((response) => response.json());
  assert.equal(publicRun.inputMedia[0].archived, true);
  assert.equal("localFile" in publicRun.inputMedia[0], false);
  assert.ok(getVideoRun(payload.run.id).inputMedia[0].localFile);

  const deleted = await originalFetch(`http://127.0.0.1:${apiPort}/api/video-runs/${payload.run.id}`, { method: "DELETE", headers: authHeaders });
  assert.equal(deleted.status, 200);
  assert.equal(fs.readdirSync(storageInfo.videoInputsDirectory).length, 0);
});
