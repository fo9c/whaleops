import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

let moduleInstance = 0;
const freshApi = () => import(`../src/api.js?desktop-api-readiness=${++moduleInstance}`);

test("desktop requests use the random API URL returned by the readiness handshake", async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const requestedUrls = [];
  const requestOptions = [];
  globalThis.window = {
    location: { protocol: "file:" },
    // Simulate a contextBridge whose exposed apiBaseUrl is still the initial
    // empty value after IPC; waitForApi still returns the actual random port.
    desktopApp: {
      apiBaseUrl: "",
      waitForApi: async () => "http://127.0.0.1:49123",
    },
  };
  globalThis.fetch = async (url, options) => {
    requestedUrls.push(String(url));
    requestOptions.push(options);
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const api = await freshApi();
    const result = await api.apiRequest("/api/auth/session");
    assert.deepEqual(result, { authenticated: false });
    assert.deepEqual(requestedUrls, ["http://127.0.0.1:49123/api/auth/session"]);
    assert.equal(api.apiUrl("/api/health"), "http://127.0.0.1:49123/api/health");
    assert.equal(api.usesHeaderAuthTransport(), true);
    assert.equal(requestOptions[0].headers.get("X-Auth-Transport"), "header");
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});

for (const protocol of ["http:", "https:"]) {
  for (const bridgeReady of [true, false]) {
    test(`${protocol} Electron preview uses the page proxy and cookies with a ${bridgeReady ? "ready" : "pending"} desktop bridge`, async () => {
      const previousWindow = globalThis.window;
      const previousFetch = globalThis.fetch;
      const requests = [];
      let waitCalls = 0;
      const stored = new Map([["whale-ai.desktop-session-token", "old-file-session"]]);
      globalThis.window = {
        location: { protocol },
        desktopApp: {
          apiBaseUrl: bridgeReady ? "http://127.0.0.1:8234" : "",
          waitForApi: () => { waitCalls += 1; throw new Error("HTTP preview must not wait for the file bridge"); },
        },
        localStorage: {
          getItem: key => stored.get(key) || null,
          setItem: (key, value) => stored.set(key, value),
        },
      };
      globalThis.fetch = async (url, options) => {
        requests.push({ url: String(url), options });
        if (String(url).endsWith("/stream")) return new Response('event: complete\ndata: {"ok":true}\n\n');
        if (String(url).endsWith("/media")) return new Response("media-bytes");
        return new Response(JSON.stringify({ authenticated: true, sessionToken: "new-file-session" }), {
          headers: { "content-type": "application/json" },
        });
      };

      try {
        const api = await freshApi();
        await api.apiRequest("/api/auth/session");
        await api.loginWithPassword("test-workspace-password");
        await api.uploadBinary("/api/upload", new Blob(["test-upload"]));
        assert.equal(await (await api.fetchAuthenticatedMedia("/api/media")).text(), "media-bytes");
        const events = [];
        await api.streamApiRequest("/api/stream", { prompt: "test" }, (event, payload) => events.push({ event, payload }));

        assert.deepEqual(requests.map(request => request.url), [
          "/api/auth/session", "/api/auth/login", "/api/upload", "/api/media", "/api/stream",
        ]);
        for (const { options } of requests) {
          assert.equal(options.credentials, "include");
          assert.equal(options.headers.has("X-Auth-Transport"), false);
          assert.equal(options.headers.has("X-Session-Token"), false);
        }
        assert.equal(api.apiUrl("/api/health"), "/api/health");
        assert.equal(api.usesHeaderAuthTransport(), false);
        assert.equal(stored.get("whale-ai.desktop-session-token"), "old-file-session");
        assert.equal(waitCalls, 0);
        assert.deepEqual(events, [{ event: "complete", payload: { ok: true } }]);
      } finally {
        globalThis.window = previousWindow;
        globalThis.fetch = previousFetch;
      }
    });
  }
}

async function runDevelopmentScript({ reuseApi, delayApiReady = false }) {
  const source = fs.readFileSync(new URL("../scripts/start-electron-dev.mjs", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("import.meta.url", JSON.stringify(new URL("../scripts/start-electron-dev.mjs", import.meta.url).href));
  const children = [];
  const urls = [];
  const exitCodes = [];
  let releaseApi;
  let apiWaitStarted;
  const apiReadyGate = new Promise(resolve => { releaseApi = resolve; });
  const waitingForApi = new Promise(resolve => { apiWaitStarted = resolve; });
  const scriptProcess = new EventEmitter();
  scriptProcess.execPath = "/mock/node";
  scriptProcess.env = { YINGYAN_API_PORT: "45678" };
  scriptProcess.exit = code => exitCodes.push(code);
  const spawn = (executable, args, options) => {
    const child = new EventEmitter();
    child.killCalls = 0;
    child.kill = () => { child.killCalls += 1; };
    children.push({ executable, args, options, child });
    return child;
  };
  const context = vm.createContext({
    spawn, electronExecutable: "/mock/electron", fileURLToPath, path,
    process: scriptProcess, console: { log() {}, error() {} }, AbortSignal, setTimeout,
    fetch: async url => {
      urls.push(String(url));
      if (urls.length === 1) return { ok: reuseApi };
      if (delayApiReady && String(url).endsWith("/api/health")) {
        apiWaitStarted();
        await apiReadyGate;
      }
      return { ok: true };
    },
  });
  const execution = new vm.Script(`(async () => {${source}\n})()`, { filename: "start-electron-dev-isolated" }).runInContext(context);
  let childCountWhileWaiting;
  if (delayApiReady) {
    await waitingForApi;
    childCountWhileWaiting = children.length;
    releaseApi();
  }
  await execution;
  return { children, urls, exitCodes, childCountWhileWaiting };
}

test("Electron dev reuses the healthy API, propagates its port and leaves it running on exit", async () => {
  const { children, urls, exitCodes } = await runDevelopmentScript({ reuseApi: true });
  assert.equal(children.length, 2);
  const [vite, electron] = children;
  assert.match(vite.args[0], /vite\/bin\/vite\.js$/);
  assert.equal(vite.options.env.YINGYAN_API_PORT, "45678");
  assert.equal(electron.executable, "/mock/electron");
  assert.equal(electron.options.env.YINGYAN_API_URL, "http://127.0.0.1:45678");
  assert.deepEqual(urls, [
    "http://127.0.0.1:45678/api/health", "http://127.0.0.1:45678/api/health", "http://127.0.0.1:5175",
  ]);
  electron.child.emit("exit", 0);
  assert.equal(vite.child.killCalls, 1);
  assert.deepEqual(exitCodes, [0]);
});

test("Electron dev starts the missing API with the chosen loopback port and stops its own processes", async () => {
  const { children, exitCodes } = await runDevelopmentScript({ reuseApi: false });
  assert.equal(children.length, 3);
  const [api, vite, electron] = children;
  assert.match(api.args[0], /server\/index\.mjs$/);
  assert.equal(api.options.env.YINGYAN_API_HOST, "127.0.0.1");
  assert.equal(api.options.env.YINGYAN_API_PORT, "45678");
  electron.child.emit("exit", 0);
  assert.equal(api.child.killCalls, 1);
  assert.equal(vite.child.killCalls, 1);
  assert.deepEqual(exitCodes, [0]);
});

test("Electron dev keeps the window closed until the API readiness check completes", async () => {
  const { children, childCountWhileWaiting, exitCodes } = await runDevelopmentScript({ reuseApi: true, delayApiReady: true });
  assert.equal(childCountWhileWaiting, 1, "only Vite may run while the API is not ready");
  assert.equal(children.length, 2);
  children[1].child.emit("exit", 0);
  assert.deepEqual(exitCodes, [0]);
});
