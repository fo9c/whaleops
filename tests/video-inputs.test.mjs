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

test("video reference inputs are archived, streamed, and removed only with the run", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-video-inputs-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/v1/uploads")) {
      assert.equal(init?.method, undefined);
      return new Response(JSON.stringify({
        data: {
          upload_host: "https://video-input-oss.example.com",
          upload_dir: "test-uploads",
          oss_access_key_id: "test-access-key",
          signature: "test-signature",
          policy: "test-policy",
          x_oss_object_acl: "private",
          x_oss_forbid_overwrite: "true",
          max_file_size_mb: 100,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url === "https://video-input-oss.example.com") {
      assert.equal(init?.method, "POST");
      return new Response("", { status: 200 });
    }
    if (url.endsWith("/api/v1/services/aigc/video-generation/video-synthesis")) {
      assert.equal(init?.method, "POST");
      return new Response(JSON.stringify({
        request_id: "video-input-request",
        output: { task_id: "video-input-task", task_status: "PENDING" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalFetch(input, init);
  };

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?video-input-test=${Date.now()}`);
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
    await closeApiResources();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = {
    ...DESKTOP_ORIGIN_HEADERS,
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": "video-input-test-browser",
  };
  const login = await originalFetch(`http://127.0.0.1:${apiPort}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ admin: true, password: "jingyu123" }),
  });
  const { sessionToken } = await login.json();
  assert.ok(sessionToken);
  const authHeaders = { ...deviceHeaders, "x-session-token": sessionToken };

  async function upload(bytes, { name, type, mediaType }) {
    const response = await originalFetch(`http://127.0.0.1:${apiPort}/api/videos/upload`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "content-type": type,
        "x-upload-model": "wan3.0-video",
        "x-upload-region": "cn-beijing",
        "x-upload-media-type": mediaType,
        "x-upload-name": encodeURIComponent(name),
        "x-upload-size": String(bytes.length),
      },
      body: bytes,
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.match(payload.url, /^oss:\/\//);
    assert.ok(payload.archiveKey);
    return payload;
  }

  const videoBytes = Buffer.from([1, 2, 3, 4, 5]);
  const imageBytes = Buffer.from([11, 22, 33, 44, 55, 66]);
  const sourceUpload = await upload(videoBytes, { name: "source.mp4", type: "video/mp4", mediaType: "reference_video" });
  const imageUpload = await upload(imageBytes, { name: "identity.png", type: "image/png", mediaType: "reference_image" });
  const creation = await originalFetch(`http://127.0.0.1:${apiPort}/api/videos/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders },
    body: JSON.stringify({
      prompt: "Follow the archived reference",
      model: "wan3.0-video",
      mode: "reference",
      region: "cn-beijing",
      media: [
        { type: "reference_video", ...sourceUpload, durationSeconds: 5 },
        { type: "reference_image", ...imageUpload },
      ],
      resolution: "720P",
      ratio: "9:16",
      duration: 5,
    }),
  });
  assert.equal(creation.status, 200);
  const payload = await creation.json();
  assert.equal(payload.run.inputMedia.length, 2);
  assert.ok(payload.run.inputMedia.every((item) => item.archived));
  assert.match(payload.run.inputMedia[0].mediaPath, /\/media\/0$/);
  assert.match(payload.run.inputMedia[1].mediaPath, /\/media\/1$/);
  assert.equal("localFile" in payload.run.inputMedia[0], false);
  assert.equal(fs.readdirSync(storageInfo.videoInputsDirectory).length, 2);

  const archivedVideo = await originalFetch(`http://127.0.0.1:${apiPort}${payload.run.inputMedia[0].mediaPath}`, { headers: authHeaders });
  const archivedImage = await originalFetch(`http://127.0.0.1:${apiPort}${payload.run.inputMedia[1].mediaPath}`, { headers: authHeaders });
  assert.equal(archivedVideo.status, 200);
  assert.equal(archivedImage.status, 200);
  assert.deepEqual(Buffer.from(await archivedVideo.arrayBuffer()), videoBytes);
  assert.deepEqual(Buffer.from(await archivedImage.arrayBuffer()), imageBytes);

  const publicRun = await originalFetch(`http://127.0.0.1:${apiPort}/api/video-runs/${payload.run.id}`, { headers: authHeaders }).then((response) => response.json());
  assert.ok(publicRun.inputMedia.every((item) => item.archived));
  assert.equal("localFile" in publicRun.inputMedia[0], false);
  assert.ok(getVideoRun(payload.run.id).inputMedia[0].localFile);

  const deleted = await originalFetch(`http://127.0.0.1:${apiPort}/api/video-runs/${payload.run.id}`, { method: "DELETE", headers: authHeaders });
  assert.equal(deleted.status, 200);
  assert.equal(fs.readdirSync(storageInfo.videoInputsDirectory).length, 0);
});
