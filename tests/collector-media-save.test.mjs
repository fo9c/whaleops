import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import vm from "node:vm";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const media = require("../electron/collector-media-save.cjs");
const id = "a".repeat(64);
const originToken = "b".repeat(64);
const sessionToken = "c".repeat(64);
const deviceId = "web-fixture-collector";
const localUrl = `/api/collector/media/${id}`;
const options = { localUrl, apiBaseUrl: "http://127.0.0.1:40123", originToken, sessionToken, deviceId };
const videoBytes = Buffer.from("0000ftypmp42-isolated-video-fixture");

function videoResponse(body = videoBytes, headers = {}) {
  return new Response(body, { headers: { "content-type": "video/mp4", "content-length": String(body?.length ?? videoBytes.length), ...headers } });
}

async function temporaryDirectory(t) {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "whaleops-collector-save-"));
  t.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("only strict collector API ids and legacy app-local ids are accepted", () => {
  assert.equal(media.collectorMediaReference(localUrl).mediaPath, localUrl);
  assert.equal(media.collectorMediaReference(`yingyan-media://asset/${id}.mp4`).mediaPath, localUrl);
  for (const invalid of ["/api/assets/other", `${localUrl}?sessionToken=secret`, `${localUrl}/../other`, `https://example.com${localUrl}`, "file:///etc/passwd", `yingyan-media://preview/${"a".repeat(32)}`, `yingyan-media://asset/${id}.mp4?token=secret`, ` ${localUrl}`]) assert.throws(() => media.collectorMediaReference(invalid));
  assert.throws(() => media.collectorMediaReference(`yingyan-media://asset/${id}.mp4`, { allowLegacy: false }));
});

test("request destination and authentication are bound to native loopback instance", async () => {
  let outgoing;
  const result = await media.requestCollectorMedia({ ...options, range: "bytes=0-0", fetchImpl: async (url, init) => {
    outgoing = { url, init };
    return new Response(new Uint8Array([1]), { status: 206, headers: { "content-type": "video/mp4", "content-length": "1", "content-range": "bytes 0-0/25" } });
  } });
  assert.equal(outgoing.url, `${options.apiBaseUrl}${localUrl}`);
  assert.equal(outgoing.init.redirect, "error");
  assert.equal(outgoing.init.headers["X-Desktop-Origin-Token"], originToken);
  assert.equal(outgoing.init.headers["X-Session-Token"], sessionToken);
  assert.equal(outgoing.init.headers["X-Device-ID"], deviceId);
  assert.equal(outgoing.init.headers.Origin, "null");
  assert.equal(outgoing.init.headers.Range, "bytes=0-0");
  assert.equal(outgoing.init.headers.Cookie, undefined);
  assert.equal(result.info.totalBytes, 25);
  await result.response.body.cancel();
});

test("unsafe origins, credentials and header injection fail before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return videoResponse(); };
  for (const apiBaseUrl of ["https://127.0.0.1:40123", "http://localhost:40123", "http://127.0.0.1:40123/path", "http://127.0.0.1:40123?secret=1", "http://user@127.0.0.1:40123", "http://10.0.0.1:40123"]) await assert.rejects(media.requestCollectorMedia({ ...options, apiBaseUrl, fetchImpl }));
  for (const token of ["", "secret\r\nCookie:bad", "a".repeat(1025)]) await assert.rejects(media.requestCollectorMedia({ ...options, sessionToken: token, fetchImpl }));
  for (const invalidDevice of ["", "fixture\r\nCookie:bad", "a".repeat(161), "abc/def"]) await assert.rejects(media.requestCollectorMedia({ ...options, deviceId: invalidDevice, fetchImpl }));
  await assert.rejects(media.requestCollectorMedia({ ...options, originToken: "wrong", fetchImpl }));
  await assert.rejects(media.requestCollectorMedia({ ...options, localUrl: `https://evil.example/${id}`, fetchImpl }));
  assert.equal(calls, 0);
});

test("only one valid byte range is forwarded", () => {
  for (const range of ["bytes=0-0", "bytes=10-", "bytes=-20", undefined]) assert.equal(media.validRange(range), range);
  for (const range of ["bytes=0-10,20-30", "bytes=-", "bytes=-0", "bytes=20-10", "bytes=0-1\r\nX:bad", "bytes=999999999999999999999-", "items=0-1"]) assert.throws(() => media.validRange(range));
});

test("authorization failures, redirects, HTML and malformed ranges are not saved as videos", async () => {
  for (const response of [new Response("not logged in", { status: 401 }), new Response("redirect", { status: 302, headers: { location: "https://evil.example" } }), new Response("html", { headers: { "content-type": "text/html" } }), new Response("x", { status: 206, headers: { "content-type": "video/mp4", "content-length": "1", "content-range": "bytes 2-1/20" } }), videoResponse(videoBytes, { "content-length": String(media.MAX_MEDIA_BYTES + 1) })]) await assert.rejects(media.requestCollectorMedia({ ...options, range: "bytes=0-0", fetchImpl: async () => response }));
  await assert.rejects(media.requestCollectorMedia({ ...options, fetchImpl: async () => new Response("x", { status: 206, headers: { "content-type": "video/mp4", "content-length": "1", "content-range": "bytes 0-0/20" } }) }));
});

test("successful saves verify source stream, temporary file and final path", async t => {
  const directory = await temporaryDirectory(t);
  const destinationPath = path.join(directory, "saved.mp4");
  const result = await media.saveCollectorMediaToPath({ ...options, destinationPath, fetchImpl: async () => videoResponse() });
  assert.deepEqual(result, { ok: true, state: "saved", saved: true, path: destinationPath, bytes: videoBytes.length });
  assert.deepEqual(await fs.promises.readFile(destinationPath), videoBytes);
  assert.deepEqual(await fs.promises.readdir(directory), ["saved.mp4"]);
});

test("incomplete, empty and errored streams retain prior destination and clean owned temporary files", async t => {
  const directory = await temporaryDirectory(t);
  const destinationPath = path.join(directory, "existing.mp4");
  await fs.promises.writeFile(destinationPath, "existing-user-file");
  const brokenStream = () => new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.error(new Error("fixture-disconnected")); } });
  for (const response of [videoResponse(new Uint8Array([1, 2]), { "content-length": "20" }), videoResponse(new Uint8Array()), new Response(brokenStream(), { headers: { "content-type": "video/mp4" } })]) {
    await assert.rejects(media.saveCollectorMediaToPath({ ...options, destinationPath, fetchImpl: async () => response }));
    assert.equal(await fs.promises.readFile(destinationPath, "utf8"), "existing-user-file");
    assert.deepEqual(await fs.promises.readdir(directory), ["existing.mp4"]);
  }
});

test("missing target directory is an error, not a saved result", async t => {
  const directory = await temporaryDirectory(t);
  await assert.rejects(media.saveCollectorMediaToPath({ ...options, destinationPath: path.join(directory, "not-created", "video.mp4"), fetchImpl: async () => videoResponse() }));
  assert.deepEqual(await fs.promises.readdir(directory), []);
});

test("Chinese video titles have byte-safe visible file names with real format", () => {
  const longName = media.collectorMediaFileName("视频".repeat(150), "webm");
  assert.ok(Buffer.byteLength(longName, "utf8") <= 225);
  assert.ok(longName.endsWith(".webm"));
  assert.equal(media.collectorMediaFileName("a:b", "mp4"), "提取视频.mp4");
  assert.equal(media.collectorMediaFileName(".隐藏文件", "mov"), "隐藏文件.mov");
  assert.equal(media.collectorMediaFileName("CON", "mp4"), "提取视频.mp4");
  assert.equal(media.collectorMediaFileName("既有标题.mp4", "mp4"), "既有标题.mp4");
});

const mainSource = fs.readFileSync(new URL("../electron/main.cjs", import.meta.url), "utf8");
function nativeFixture({ destination, directory, apiRequest } = {}) {
  const sender = { id: 7, mainFrame: { processId: 8, routingId: 9 } };
  const renderer = pathToFileURL(path.resolve("electron", "..", "dist/client/index.html")).href;
  const event = { sender, senderFrame: { ...sender.mainFrame, url: renderer } };
  let revealed;
  const context = vm.createContext({ fs, path, URL, Response, Readable, ReadableStream, AbortController, AbortSignal, randomBytes, Date, Map, Set,
    __dirname: path.resolve("electron"), pathToFileURL,
    mainWindow: { isDestroyed: () => false, webContents: sender }, BrowserWindow: { fromWebContents: () => ({ isDestroyed: () => false }) },
    app: { getPath: () => directory }, dialog: { showSaveDialog: async () => destination ? { filePath: destination, canceled: false } : { canceled: true } },
    getCollectorMediaDirectory: () => path.join(directory || os.tmpdir(), "collector-media"),
    shell: { showItemInFolder: value => { revealed = value; } }, localApiUrl: options.apiBaseUrl, localApiOriginToken: originToken,
    collectorMediaReference: media.collectorMediaReference, collectorMediaFileName: media.collectorMediaFileName,
    requestCollectorMedia: apiRequest || (async opts => ({ response: new Response(null), info: { extension: "mp4", mimeType: "video/mp4", totalBytes: videoBytes.length } })),
    saveCollectorMediaToPath: opts => media.saveCollectorMediaToPath({ ...opts, fetchImpl: async () => videoResponse() }),
    collectorPreviewHandles: new Map(), savedCollectorMediaPaths: new Map(), nativeCollectorOperations: new Set(), COLLECTOR_PREVIEW_TTL: 3600000, COLLECTOR_MEDIA_SCHEME: "yingyan-media",
  });
  const start = mainSource.indexOf("async function saveCollectorMedia(event, request)");
  const end = mainSource.indexOf("function withTimeout(", start);
  vm.runInContext(mainSource.slice(start, end), context);
  return { context, event, revealed: () => revealed };
}

test("native save is main-frame-only and reveal accepts only actually saved paths", async t => {
  const directory = await temporaryDirectory(t), destination = path.join(directory, "saved.mp4");
  const fixture = nativeFixture({ directory, destination });
  const { context, event } = fixture;
  for (const senderFrame of [{ ...event.senderFrame, routingId: 10 }, { ...event.senderFrame, url: "https://evil.example" }, { url: event.senderFrame.url }]) await assert.rejects(context.saveCollectorMedia({ ...event, senderFrame }, { localUrl, sessionToken, deviceId }));
  const saved = await context.saveCollectorMedia(event, { localUrl, sessionToken, deviceId, suggestedName: "test" });
  assert.equal(saved.saved, true);
  assert.equal(saved.path, destination);
  await assert.rejects(context.revealSavedCollectorMedia(event, { path: path.join(directory, "other.mp4") }));
  await context.revealSavedCollectorMedia(event, { path: saved.path });
  assert.equal(fixture.revealed(), destination);
  await fs.promises.unlink(destination);
  await assert.rejects(context.revealSavedCollectorMedia(event, { path: saved.path }));
});

test("native preview handles keep credentials private and are released and bounded", async () => {
  const { context, event } = nativeFixture();
  for (let index = 0; index < 35; index++) {
    const prepared = await context.prepareCollectorMedia(event, { localUrl, sessionToken, deviceId });
    assert.match(prepared.localUrl, /^yingyan-media:\/\/preview\/[a-f0-9]{32}$/);
    assert.equal(JSON.stringify(prepared).includes(sessionToken), false);
    assert.ok(context.collectorPreviewHandles.size <= 32);
    if (index === 34) {
      assert.equal(context.releaseCollectorMedia(event, { localUrl: prepared.localUrl }).released, true);
      assert.equal(context.releaseCollectorMedia(event, { localUrl: prepared.localUrl }).released, false);
    }
  }
  await assert.rejects(context.prepareCollectorMedia(event, { localUrl: `yingyan-media://asset/${id}.mp4`, sessionToken, deviceId }));
});

test("native save refuses replacing collector source archives", async t => {
  const directory = await temporaryDirectory(t);
  const archiveDirectory = path.join(directory, "collector-media");
  await fs.promises.mkdir(archiveDirectory);
  const destination = path.join(archiveDirectory, `${id}.mp4`);
  await fs.promises.writeFile(destination, "source-must-survive");
  const { context, event } = nativeFixture({ directory, destination });
  await assert.rejects(context.saveCollectorMedia(event, { localUrl, sessionToken, deviceId }));
  assert.equal(await fs.promises.readFile(destination, "utf8"), "source-must-survive");
});

test("production preview protocol forwards GET/HEAD ranges and rechecks authorization", async () => {
  const calls = [];
  const { context, event } = nativeFixture({ apiRequest: async opts => {
    calls.push(opts);
    if (opts.sessionToken === "revoked") { const error = new Error("revoked"); error.status = 401; throw error; }
    return { response: new Response(opts.method === "HEAD" ? null : new Uint8Array([9]), { status: 206, headers: { "content-type": "video/mp4", "content-length": "1", "content-range": "bytes 0-0/25", "accept-ranges": "bytes" } }), info: { mimeType: "video/mp4", totalBytes: 25 } };
  } });
  let handle;
  context.protocol = { handle: (_scheme, fn) => { handle = fn; } };
  context.resolveCollectorMediaUrl = () => null;
  const start = mainSource.indexOf("function registerCollectorMediaProtocol()");
  const end = mainSource.indexOf("function archivedMediaExtension(", start);
  vm.runInContext(mainSource.slice(start, end), context);
  context.registerCollectorMediaProtocol();
  const prepared = await context.prepareCollectorMedia(event, { localUrl, sessionToken, deviceId });
  const reply = await handle(new Request(prepared.localUrl, { headers: { Range: "bytes=0-0" } }));
  assert.equal(reply.status, 206);
  assert.equal(reply.headers.get("content-range"), "bytes 0-0/25");
  assert.equal(reply.headers.get("content-length"), "1");
  assert.equal(reply.headers.get("content-type"), "video/mp4");
  assert.deepEqual([...new Uint8Array(await reply.arrayBuffer())], [9]);
  assert.equal(calls.at(-1).sessionToken, sessionToken);
  assert.equal(calls.at(-1).deviceId, deviceId);
  const head = await handle(new Request(prepared.localUrl, { method: "HEAD", headers: { Range: "bytes=0-0" } }));
  assert.equal(head.status, 206); assert.equal(head.body, null); assert.equal(calls.at(-1).method, "HEAD");
  context.collectorPreviewHandles.get(prepared.localUrl.split("/").at(-1)).sessionToken = "revoked";
  assert.equal((await handle(new Request(prepared.localUrl))).status, 401);
  context.releaseCollectorMedia(event, { localUrl: prepared.localUrl });
  assert.equal((await handle(new Request(prepared.localUrl))).status, 404);
});

test("preview consumer cancellation, release and expiry terminate tracked API streams", async () => {
  for (const mode of ["consumer", "release", "expiry", "window"]) {
    let canceled = false;
    const { context, event } = nativeFixture();
    const prepared = await context.prepareCollectorMedia(event, { localUrl, sessionToken, deviceId });
    const handleId = prepared.localUrl.split("/").at(-1);
    const entry = context.collectorPreviewHandles.get(handleId);
    const controller = new AbortController();
    entry.activeRequests.add(controller);
    const source = new ReadableStream({ cancel() { canceled = true; } });
    const forwarded = context.collectorPreviewBody(source, controller, entry);
    if (mode === "consumer") await forwarded.cancel();
    else if (mode === "release") context.releaseCollectorMedia(event, { localUrl: prepared.localUrl });
    else if (mode === "expiry") { entry.expiresAt = 0; await context.prepareCollectorMedia(event, { localUrl, sessionToken, deviceId }); }
    else context.clearCollectorNativeMedia();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(canceled, true, mode);
    assert.equal(controller.signal.aborted, true, mode);
    assert.equal(entry.activeRequests.size, 0, mode);
    if (mode !== "consumer") { assert.equal(entry.sessionToken, "", mode); assert.equal(context.collectorPreviewHandles.has(handleId), false, mode); }
    if (mode === "window") assert.equal(context.savedCollectorMediaPaths.size, 0);
  }
});

test("canceling a streamed save closes temporary handles and preserves existing target", async t => {
  const directory = await temporaryDirectory(t);
  const destinationPath = path.join(directory, "prior.mp4");
  await fs.promises.writeFile(destinationPath, "keep-this-existing-target");
  const controller = new AbortController();
  let cancelCalled = false, startTransfer;
  const started = new Promise(resolve => { startTransfer = resolve; });
  const source = new ReadableStream({ pull(sink) { sink.enqueue(new Uint8Array([1, 2])); startTransfer(); return new Promise(() => {}); }, cancel() { cancelCalled = true; } }, { highWaterMark: 0 });
  const saving = media.saveCollectorMediaToPath({ ...options, destinationPath, signal: controller.signal, fetchImpl: async () => new Response(source, { headers: { "content-type": "video/mp4" } }) });
  await started;
  controller.abort(new Error("fixture-window-closed"));
  await assert.rejects(saving);
  assert.equal(cancelCalled, true);
  assert.equal(await fs.promises.readFile(destinationPath, "utf8"), "keep-this-existing-target");
  assert.deepEqual(await fs.promises.readdir(directory), ["prior.mp4"]);
});

test("preview expiry never reuses a revoked or expired handle", async () => {
  const { context, event } = nativeFixture();
  const prepared = await context.prepareCollectorMedia(event, { localUrl, sessionToken, deviceId });
  context.collectorPreviewHandles.get(prepared.localUrl.split("/").at(-1)).expiresAt = Date.now() - 1;
  let handler;
  context.protocol = { handle: (_scheme, fn) => { handler = fn; } };
  const start = mainSource.indexOf("function registerCollectorMediaProtocol()");
  vm.runInContext(mainSource.slice(start, mainSource.indexOf("function archivedMediaExtension(", start)), context);
  context.registerCollectorMediaProtocol();
  assert.equal((await handler(new Request(prepared.localUrl))).status, 404);
  assert.equal(context.collectorPreviewHandles.size, 0);
});

test("preload forwards only expected request fields, never native capability", async () => {
  const source = fs.readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  let bridge;
  const calls = [];
  vm.runInNewContext(source, { require: () => ({ contextBridge: { exposeInMainWorld: (_name, value) => { bridge = value; } }, ipcRenderer: { on() {}, invoke: async (channel, request) => { calls.push({ channel, request }); return {}; } } }), process: { argv: [], env: { YINGYAN_API_URL: options.apiBaseUrl }, platform: "darwin" } });
  await bridge.collector.saveMedia({ localUrl, sessionToken, deviceId, suggestedName: "title", arbitraryPath: "/etc/passwd", nativeToken: originToken });
  assert.deepEqual(Object.keys(calls.at(-1).request).sort(), ["deviceId", "localUrl", "sessionToken", "suggestedName"]);
  assert.equal(calls.at(-1).request.deviceId, deviceId);
  await bridge.collector.revealSavedMedia({ path: "/explicit/saved.mp4", localUrl });
  assert.deepEqual(Object.keys(calls.at(-1).request), ["path"]);
  assert.equal(JSON.stringify(bridge).includes(originToken), false);
});

test("real loopback HTTP HEAD, Range 206 and streamed save use the authenticated path", async t => {
  const directory = await temporaryDirectory(t);
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ method: request.method, range: request.headers.range, url: request.url });
    assert.equal(request.url, localUrl);
    assert.equal(request.headers["x-session-token"], sessionToken);
    assert.equal(request.headers["x-device-id"], deviceId);
    assert.equal(request.headers["x-desktop-origin-token"], originToken);
    response.setHeader("Content-Type", "video/mp4"); response.setHeader("Accept-Ranges", "bytes");
    if (request.headers.range === "bytes=0-0") {
      response.statusCode = 206; response.setHeader("Content-Range", `bytes 0-0/${videoBytes.length}`); response.setHeader("Content-Length", 1); response.end(videoBytes.subarray(0, 1));
    } else {
      response.setHeader("Content-Length", videoBytes.length); response.end(request.method === "HEAD" ? undefined : videoBytes);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;
  const head = await media.requestCollectorMedia({ ...options, apiBaseUrl, method: "HEAD" });
  assert.equal(head.info.bytes, videoBytes.length);
  const preview = await media.requestCollectorMedia({ ...options, apiBaseUrl, range: "bytes=0-0" });
  assert.equal(preview.response.status, 206); assert.equal(preview.info.totalBytes, videoBytes.length);
  await preview.response.body.cancel();
  const destinationPath = path.join(directory, "HTTP-saved.mp4");
  const saved = await media.saveCollectorMediaToPath({ ...options, apiBaseUrl, destinationPath });
  assert.equal(saved.bytes, videoBytes.length);
  assert.deepEqual(await fs.promises.readFile(destinationPath), videoBytes);
  assert.deepEqual(requests.map(request => request.method), ["HEAD", "GET", "GET"]);
});

test("real stalled HTTP video transfer times out, cleans temporary files and retains prior target", async t => {
  const directory = await temporaryDirectory(t);
  const destinationPath = path.join(directory, "existing.mp4");
  await fs.promises.writeFile(destinationPath, "existing-file-before-timeout");
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "video/mp4" });
    response.write(videoBytes);
    response.once("close", () => response.end());
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await assert.rejects(media.saveCollectorMediaToPath({ ...options, apiBaseUrl: `http://127.0.0.1:${server.address().port}`, destinationPath, timeoutMs: 40 }));
  assert.equal(await fs.promises.readFile(destinationPath, "utf8"), "existing-file-before-timeout");
  assert.deepEqual(await fs.promises.readdir(directory), ["existing.mp4"]);
});
