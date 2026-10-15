import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer, loadConfigFromFile, preview as createBuildPreview } from "vite";

const project = fileURLToPath(new URL("..", import.meta.url));
const configFile = path.join(project, "vite.config.mjs");
const { launchLocalApi } = createRequire(import.meta.url)("../electron/local-api.cjs");

function request(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request(url, { method, headers, agent: false }, response => {
      let text = "";
      response.on("data", chunk => { text += chunk; });
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error("isolated preview request timed out")));
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

function replacePort(context, port) {
  const original = process.env.YINGYAN_API_PORT;
  if (port === undefined) delete process.env.YINGYAN_API_PORT;
  else process.env.YINGYAN_API_PORT = String(port);
  context.after(() => {
    if (original === undefined) delete process.env.YINGYAN_API_PORT;
    else process.env.YINGYAN_API_PORT = original;
  });
}

async function unusedPort() {
  // Vite treats server.port=0 as its default port. Reserve an OS-assigned
  // port briefly, then require that exact port instead of touching 5174.
  const portProbe = http.createServer();
  await new Promise((resolve, reject) => {
    portProbe.once("error", reject);
    portProbe.listen(0, "127.0.0.1", resolve);
  });
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));
  return port;
}

async function startPreview(context) {
  const port = await unusedPort();
  const vite = await createServer({
    root: project,
    configFile,
    logLevel: "silent",
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false, warmup: { clientFiles: [] } },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  context.after(() => vite.close());
  await vite.listen();
  return { vite, origin: `http://127.0.0.1:${vite.httpServer.address().port}` };
}

test("local preview defaults to the documented API port without customer configuration", async context => {
  replacePort(context, undefined);
  const loaded = await loadConfigFromFile({ command: "serve", mode: "development" }, configFile, project, "silent");
  assert.equal(loaded.config.server.proxy["/api"].target, "http://127.0.0.1:8234");
});

test("built Vite preview uses the configured API and rejects foreign origins before contacting it", { timeout: 15000 }, async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "whale-build-preview-"));
  const web = path.join(root, "web");
  await fs.mkdir(web);
  await fs.writeFile(path.join(web, "index.html"), "<!doctype html><title>Isolated built preview</title>");
  let backend;
  let vite;
  context.after(async () => {
    if (vite) await new Promise(resolve => vite.httpServer.close(resolve));
    if (backend) await new Promise(resolve => backend.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  let calls = 0;
  backend = http.createServer((incoming, response) => {
    calls += 1;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ marker: "built-preview-backend", origin: incoming.headers.origin }));
  });
  await new Promise((resolve, reject) => {
    backend.once("error", reject);
    backend.listen(0, "127.0.0.1", resolve);
  });
  const target = `http://127.0.0.1:${backend.address().port}`;
  replacePort(context, backend.address().port);
  vite = await createBuildPreview({
    root: project,
    configFile,
    logLevel: "silent",
    build: { outDir: web },
    preview: { host: "127.0.0.1", port: await unusedPort(), strictPort: true, open: false },
  });
  assert.equal(vite.config.preview.proxy["/api"].target, target);
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  assert.equal((await request(`${origin}/`)).status, 200);
  const successful = await request(`${origin}/api/health`, { headers: { Origin: origin } });
  assert.equal(successful.status, 200);
  assert.deepEqual(JSON.parse(successful.text), { marker: "built-preview-backend", origin: target });
  assert.equal(calls, 1);

  for (const foreignOrigin of ["https://evil.example", "null"]) {
    assert.equal((await request(`${origin}/api/health`, { headers: { Origin: foreignOrigin } })).status, 403);
  }
  const maliciousAuthority = `evil.example:${new URL(origin).port}`;
  assert.equal((await request(`${origin}/api/health`, {
    headers: { Host: maliciousAuthority, Origin: `http://${maliciousAuthority}` },
  })).status, 403);
  assert.equal(calls, 1, "rejected requests must never reach even an unrestricted test backend");
});

test("same-origin Vite preview logs into an isolated production API without weakening Electron or remote-origin checks", { timeout: 30000 }, async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "whale-preview-api-"));
  let runtime;
  context.after(async () => {
    await runtime?.stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  const capability = "a".repeat(64);
  runtime = await launchLocalApi({
    executable: process.execPath,
    serverPath: path.join(project, "server/index.mjs"),
    dataDirectory: path.join(root, "data"),
    packaged: true,
    fileOriginToken: capability,
  });
  replacePort(context, new URL(runtime.url).port);
  const { vite, origin } = await startPreview(context);
  assert.equal(vite.config.server.proxy["/api"].target, runtime.url);

  // The browser sees a single website origin. Vite forwards only that local
  // same-origin request to the API authority, even when the reused API is
  // running in production mode and on a different port.
  const login = await request(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "X-Device-ID": "isolated-preview" },
    body: JSON.stringify({ password: "jingyu123" }),
  });
  assert.equal(login.status, 200, login.text);
  assert.equal(JSON.parse(login.text).user.id, "workspace-user");
  const cookies = login.headers["set-cookie"].map(value => value.split(";")[0]).join("; ");
  const session = await request(`${origin}/api/auth/session`, {
    headers: { Origin: origin, Cookie: cookies, "X-Device-ID": "isolated-preview" },
  });
  assert.equal(session.status, 200, session.text);
  assert.equal(JSON.parse(session.text).authenticated, true);
  assert.equal(JSON.parse(session.text).user.id, "workspace-user");
  assert.equal((await request(`${origin}/api/health`)).status, 200);
  const previewPort = new URL(origin).port;
  for (const authority of [`localhost:${previewPort}`, `[::1]:${previewPort}`, `192.168.1.10:${previewPort}`, `terminal.local:${previewPort}`]) {
    assert.equal((await request(`${origin}/api/health`, {
      headers: { Host: authority, Origin: `http://${authority}` },
    })).status, 200);
  }

  // A webpage cannot turn its hostile Origin into a trusted one merely by
  // using the preview as a relay. The packaged API also remains protected.
  for (const endpoint of [origin, runtime.url]) {
    for (const foreignOrigin of ["https://evil.example", "http://127.0.0.1:1"]) {
      const rejected = await request(`${endpoint}/api/health`, { headers: { Origin: foreignOrigin } });
      assert.equal(rejected.status, 403, `${endpoint} accepted ${foreignOrigin}`);
    }
  }
  assert.equal((await request(`${runtime.url}/api/health`, {
    headers: { Host: "evil.example", Origin: "http://evil.example" },
  })).status, 403);
  assert.equal((await request(`${origin}/api/health`, {
    headers: { Host: `evil.example:${previewPort}`, Origin: `http://evil.example:${previewPort}` },
  })).status, 403);
  const wrongAuthority = `127.0.0.1:${Number(previewPort) === 65535 ? 65534 : Number(previewPort) + 1}`;
  assert.equal((await request(`${origin}/api/health`, {
    headers: { Host: wrongAuthority, Origin: `http://${wrongAuthority}` },
  })).status, 403);
  assert.equal((await request(`${origin}/api/health`, {
    headers: { Origin: "https://evil.example", "X-Forwarded-Host": new URL(origin).host, "X-Forwarded-Proto": "http" },
  })).status, 403);
  assert.equal((await request(`${origin}/api/health`, { headers: { Origin: "null" } })).status, 403);
  assert.equal((await request(`${runtime.url}/api/health`, { headers: { Origin: "null" } })).status, 403);
  assert.equal((await request(`${runtime.url}/api/health`, {
    headers: { Origin: "null", "X-Desktop-Origin-Token": "b".repeat(64) },
  })).status, 403);
  assert.equal((await request(`${runtime.url}/api/health`, {
    headers: { Origin: "null", "X-Desktop-Origin-Token": capability },
  })).status, 200);
});

test("preview targets a second configured backend port instead of the fixed 8234 service", { timeout: 15000 }, async context => {
  const marker = "independent-preview-backend";
  const backend = http.createServer((incoming, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ marker, headers: incoming.headers }));
  });
  context.after(() => new Promise(resolve => backend.close(resolve)));
  await new Promise((resolve, reject) => {
    backend.once("error", reject);
    backend.listen(0, "127.0.0.1", resolve);
  });
  replacePort(context, backend.address().port);
  const { vite, origin } = await startPreview(context);
  assert.equal(vite.config.server.proxy["/api"].target, `http://127.0.0.1:${backend.address().port}`);
  const response = await request(`${origin}/api/health`, { headers: {
    Origin: origin,
    Forwarded: "host=evil.example;proto=https",
    "X-Forwarded-Host": "evil.example",
    "X-Forwarded-Proto": "https",
    "X-Forwarded-For": "203.0.113.4",
    "X-Desktop-Origin-Token": "a".repeat(64),
  } });
  assert.equal(response.status, 200);
  const payload = JSON.parse(response.text);
  assert.equal(payload.marker, marker);
  assert.equal(payload.headers.host, `127.0.0.1:${backend.address().port}`);
  assert.equal(payload.headers.origin, `http://127.0.0.1:${backend.address().port}`);
  for (const header of ["forwarded", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-for", "x-desktop-origin-token"]) {
    assert.equal(payload.headers[header], undefined);
  }
});
