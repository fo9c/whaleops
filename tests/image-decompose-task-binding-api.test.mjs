import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";

const listen = server => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const close = server => new Promise(resolve => server.close(resolve));

test("image task identity and source are archived together without trusting client IDs as record IDs", async context => {
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "whale-image-task-binding-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  let api;
  const upstream = http.createServer(async (request, response) => {
    for await (const _ of request) { /* drain isolated request */ }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: "Fixture image", analysis: {}, prompt: "Fixture prompt" }) } }] }));
  });
  context.after(async () => {
    if (api) await close(api);
    await close(upstream);
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const upstreamPort = await listen(upstream);
  const { handleApi } = await import(`../server/app.mjs?image-task-binding=${Date.now()}`);
  const { saveProvider } = await import("../server/store.mjs");
  saveProvider({ name: "Isolated image binding", baseUrl: `http://127.0.0.1:${upstreamPort}`, defaultModel: "test-vision", apiKey: "isolated-test-key" });
  api = http.createServer(handleApi);
  const port = await listen(api);
  const base = `http://127.0.0.1:${port}`;
  const transport = { ...DESKTOP_ORIGIN_HEADERS, "x-auth-transport": "header", "x-device-id": "isolated-image-binding", "content-type": "application/json" };
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: transport, body: JSON.stringify({ password: "jingyu123" }) });
  assert.equal(login.status, 200);
  const { sessionToken } = await login.json();
  const headers = { ...transport, "x-session-token": sessionToken };
  const clientTaskId = "image-decompose-fixture-A";
  const create = async name => {
    const response = await fetch(`${base}/api/images/decompose`, { method: "POST", headers, body: JSON.stringify({
      clientTaskId, visionModel: "test-vision", textModel: "test-text", analysisType: "auto", depth: "precise",
      image: { name, type: "image/jpeg", size: 3, width: 1, height: 1, dataUrl: "data:image/jpeg;base64,/9j/" }, slices: [],
    }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await create("A.jpg");
  assert.ok(first.record?.id);
  assert.equal(first.record.id, first.operationId);
  assert.notEqual(first.record.id, clientTaskId);
  assert.equal(first.record.input.clientTaskId, clientTaskId);
  assert.equal(first.record.source.name, "A.jpg");
  const detail = await fetch(`${base}/api/image-decompose/records/${first.record.id}`, { headers });
  assert.equal(detail.status, 200);
  const archived = (await detail.json()).record;
  assert.equal(archived.input.clientTaskId, clientTaskId);
  assert.equal(archived.source.name, "A.jpg");
  assert.equal(archived.result.prompt, "Fixture prompt");
  const media = await fetch(`${base}${archived.source.url}`, { headers });
  assert.equal(media.status, 200);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), Buffer.from([255, 216, 255]));
  // Correlation metadata cannot overwrite an earlier task's server archive.
  const second = await create("B.jpg");
  assert.notEqual(second.operationId, first.operationId);
  assert.equal(second.record.source.name, "B.jpg");
  const retained = await fetch(`${base}/api/image-decompose/records/${first.record.id}`, { headers });
  assert.equal((await retained.json()).record.source.name, "A.jpg");
});
