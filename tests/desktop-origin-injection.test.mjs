import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const mainSource = fs.readFileSync(new URL("../electron/main.cjs", import.meta.url), "utf8");
const rendererUrl = pathToFileURL(path.resolve("dist/client/index.html")).href;
const capability = "a".repeat(64);
const require = createRequire(import.meta.url);
const { runtimeEnvironment } = require("../electron/local-api.cjs");

function loadInjection(windowOverride) {
  const start = mainSource.indexOf("electronSession.defaultSession.webRequest.onBeforeSendHeaders");
  const end = mainSource.indexOf("\n  }\n  registerCollectorMediaProtocol();", start);
  assert.ok(start >= 0 && end > start, "the production native injection callback must be installed before the renderer");
  let callback, filter;
  const mainWindow = windowOverride || { isDestroyed: () => false, webContents: { id: 9, mainFrame: { processId: 7, routingId: 15 } } };
  const context = {
    URL, mainWindow, rendererUrl, localApiUrl: "http://127.0.0.1:40123", localApiOriginToken: capability,
    electronSession: { defaultSession: { webRequest: { onBeforeSendHeaders: (value, handler) => { filter = value; callback = handler; } } } },
  };
  // Execute the callback actually installed by main.cjs; do not reimplement its
  // trust rules in the test, or run the app/collector startup path.
  vm.runInNewContext(mainSource.slice(start, end), context, { filename: "desktop-origin-injection" });
  const inject = changes => {
    const details = { url: "http://127.0.0.1:40123/api/auth/session", webContentsId: 9,
      frame: { processId: 7, routingId: 15, url: rendererUrl }, requestHeaders: { Origin: "null" }, ...changes };
    let result;
    callback(details, value => { result = value.requestHeaders; });
    assert.ok(result, "every request must release the native network callback");
    return result;
  };
  return { inject, filter };
}

test("native capability is injected for the actual main file frame with HTTP, media, WebSocket and omitted Origin", () => {
  const { inject, filter } = loadInjection();
  assert.deepEqual(Array.from(filter.urls), ["http://127.0.0.1:*/*", "ws://127.0.0.1:*/*"]);
  for (const changes of [
    {},
    { frame: { processId: 7, routingId: 15, url: `${rendererUrl}#workspace` } },
    { requestHeaders: { Range: "bytes=0-10" }, resourceType: "media" },
    { url: "ws://127.0.0.1:40123/api/audio/realtime", resourceType: "webSocket" },
  ]) {
    assert.equal(inject(changes)["X-Desktop-Origin-Token"], capability);
  }
});

test("child frames, other windows, other local services and remote media never receive the native capability", () => {
  const { inject } = loadInjection();
  for (const changes of [
    { frame: { processId: 7, routingId: 16, url: rendererUrl } },
    { frame: { processId: 8, routingId: 15, url: rendererUrl } },
    { frame: { processId: 7, routingId: 15, url: "about:blank" } },
    { frame: { processId: 7, routingId: 15, url: rendererUrl.replace("index.html", "other.html") } },
    { frame: undefined },
    { webContentsId: 10 },
    { url: "http://127.0.0.1:40124/api/auth/session" },
    { url: "http://localhost:40123/api/auth/session" },
    { url: "https://remote.example/media.mp4" },
    { url: "https://127.0.0.1:40123/api/auth/session" },
  ]) {
    const headers = inject({ ...changes, requestHeaders: { "x-desktop-origin-token": "renderer-supplied", "X-Desktop-Origin-Token": "also-untrusted", Origin: "null" } });
    assert.equal(Object.keys(headers).some(name => name.toLowerCase() === "x-desktop-origin-token"), false);
  }
});

test("missing frame identity fails closed even when both sides have undefined IDs", () => {
  const { inject } = loadInjection({ isDestroyed: () => false, webContents: { id: 9, mainFrame: {} } });
  const headers = inject({ frame: { url: rendererUrl } });
  assert.equal(headers["X-Desktop-Origin-Token"], undefined);
});

test("closing a window cannot strand the native request callback", () => {
  const closing = { isDestroyed: () => true, get webContents() { throw new Error("destroyed webContents"); } };
  const { inject } = loadInjection(closing);
  assert.doesNotThrow(() => {
    const headers = inject({ requestHeaders: { "x-desktop-origin-token": "untrusted" } });
    assert.equal(headers["x-desktop-origin-token"], undefined);
  });
});

test("runtime capability comes only from the main process argument and is cleared when absent", () => {
  const keys = ["YINGYAN_FILE_ORIGIN_TOKEN", "YINGYAN_ALLOW_FILE_ORIGIN", "YINGYAN_ALLOWED_ORIGINS"];
  const previous = keys.map(key => process.env[key]);
  Object.assign(process.env, { YINGYAN_FILE_ORIGIN_TOKEN: "b".repeat(64), YINGYAN_ALLOW_FILE_ORIGIN: "1", YINGYAN_ALLOWED_ORIGINS: "http://attacker.example" });
  try {
    for (const packaged of [false, true]) {
      const none = runtimeEnvironment({ packaged, dataDirectory: "/tmp/fixture-only" });
      assert.equal(none.YINGYAN_ALLOW_FILE_ORIGIN, "0");
      assert.equal(none.YINGYAN_FILE_ORIGIN_TOKEN, undefined);
      const trusted = runtimeEnvironment({ packaged, dataDirectory: "/tmp/fixture-only", fileOriginToken: capability });
      assert.equal(trusted.YINGYAN_ALLOW_FILE_ORIGIN, "1");
      assert.equal(trusted.YINGYAN_FILE_ORIGIN_TOKEN, capability);
      if (packaged) assert.equal(trusted.YINGYAN_ALLOWED_ORIGINS, undefined);
    }
  } finally {
    keys.forEach((key, index) => previous[index] === undefined ? delete process.env[key] : process.env[key] = previous[index]);
  }
});

test("the API readiness IPC and preload bridge expose the address but never the native capability", async () => {
  const start = mainSource.indexOf('ipcMain.handle("desktop:get-api-state"');
  assert.ok(start >= 0);
  const statement = mainSource.slice(start, mainSource.indexOf("\n", start));
  let handler;
  vm.runInNewContext(statement, { ipcMain: { handle: (_channel, fn) => { handler = fn; } }, localApiUrl: "http://127.0.0.1:40123", localApiError: "", localApiOriginToken: capability });
  const state = handler();
  assert.deepEqual(Object.keys(state).sort(), ["apiBaseUrl", "error"]);
  assert.equal(JSON.stringify(state).includes(capability), false);

  const preload = fs.readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  let bridge;
  const ipc = { on() {}, invoke: async channel => channel === "desktop:get-api-state" ? { ...state, fileOriginToken: capability } : {} };
  vm.runInNewContext(preload, { require: name => {
    assert.equal(name, "electron");
    return { contextBridge: { exposeInMainWorld: (_name, value) => { bridge = value; } }, ipcRenderer: ipc };
  }, process: { argv: [], env: {}, platform: "test" } });
  assert.equal(await bridge.waitForApi(), "http://127.0.0.1:40123");
  assert.equal(JSON.stringify(bridge).includes(capability), false);
  assert.equal(Object.keys(bridge).some(key => /token|capability/i.test(key)), false);
});
