import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { startWindowsService } from "../scripts/windows-service-launcher.mjs";

const launcherSource = await fs.readFile(new URL("../scripts/windows-service-launcher.mjs", import.meta.url), "utf8");
const start = launcherSource.indexOf("function registerUiOrigin(");
const end = launcherSource.indexOf("\nfunction waitForApi(", start);
const registerUiOrigin = vm.runInNewContext(`(${launcherSource.slice(start, end)})`, { setTimeout, clearTimeout, Error });
const origin = "http://127.0.0.1:45000";

function childFixture(send) {
  const child = new EventEmitter();
  child.send = (message, callback) => send(child, message, callback);
  return child;
}

test("parent readiness waits for a successful acknowledgment of the exact registered UI origin", async () => {
  let child;
  child = childFixture((_child, message, callback) => { assert.equal(message.type, "whaleops:register-ui-origin"); assert.equal(message.origin, origin); callback(); });
  let finished = false;
  const pending = registerUiOrigin(child, origin, 1000).then(() => { finished = true; });
  child.emit("message", { type: "whaleops:ui-origin-ready", origin: `${origin}-wrong`, ok: true });
  child.emit("message", { type: "other", origin, ok: true });
  await Promise.resolve();
  assert.equal(finished, false);
  child.emit("message", { type: "whaleops:ui-origin-ready", origin, ok: true });
  await pending;
  assert.equal(finished, true);
  assert.equal(child.listenerCount("message"), 0);
  assert.equal(child.listenerCount("exit"), 0);
});

test("origin registration rejects negative acknowledgment, IPC error, child exit and a missing acknowledgment", async t => {
  for (const [name, action, expected] of [
    ["negative ack", child => child.emit("message", { type: "whaleops:ui-origin-ready", origin, ok: false }), /注册失败/],
    ["IPC error", (_child, _message, callback) => callback(new Error("fixture IPC error")), /fixture IPC error/],
    ["child exit", child => child.emit("exit", 7), /退出/],
    ["missing ack", () => {}, /注册超时/],
  ]) await t.test(name, async () => {
    const child = childFixture(action);
    await assert.rejects(registerUiOrigin(child, origin, 20), expected);
    assert.equal(child.listenerCount("message"), 0);
    assert.equal(child.listenerCount("exit"), 0);
  });
});

const runtimeSource = `
import fs from 'node:fs';
import http from 'node:http';
const server = http.createServer((request, response) => {
  fs.appendFileSync('requests.log', request.url + '\\n');
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ host: request.headers.host, origin: request.headers.origin, apiAuthority: '127.0.0.1:' + server.address().port }));
});
server.listen(0, '127.0.0.1', () => console.log('YINGYAN_API_READY http://127.0.0.1:' + server.address().port));
process.on('message', message => {
  if (message.type === 'whaleops:register-ui-origin') process.send({ type: 'whaleops:ui-origin-ready', origin: message.origin, ok: true });
});
process.on('disconnect', () => { server.closeAllConnections(); server.close(() => process.exit(0)); });
`;

async function serviceFixture(t, runtime = runtimeSource) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "whaleops-origin-bridge-"));
  const packageRoot = path.join(root, "package"), dataRoot = path.join(root, "data");
  await fs.mkdir(path.join(packageRoot, "runtime/server"), { recursive: true });
  await fs.mkdir(path.join(packageRoot, "web"), { recursive: true });
  await fs.writeFile(path.join(packageRoot, "runtime/server/index.mjs"), runtime);
  await fs.writeFile(path.join(packageRoot, "web/index.html"), "<!doctype html><title>Origin fixture</title>");
  const opened = [], ready = [], instances = [];
  const options = { packageRoot, env: { YINGYAN_DATA_DIR: dataRoot, WHALEOPS_OPEN_BROWSER: "0" }, args: [], handleSignals: false,
    startupTimeoutMs: 1000, stopTimeoutMs: 500, log() {}, openBrowser: url => opened.push(url), onReady: url => ready.push(url) };
  const startService = async changes => { const value = await startWindowsService({ ...options, ...changes }); instances.push(value); return value; };
  t.after(async () => { await Promise.all(instances.map(value => value.stop?.())); await fs.rm(root, { recursive: true, force: true }); });
  return { startService, root, packageRoot, dataRoot, opened, ready };
}

function request(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers, agent: false }, response => {
      let body = ""; response.on("data", value => { body += value; }); response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    req.setTimeout(2000, () => req.destroy(new Error("fixture request timeout"))); req.on("error", reject);
  });
}

test("the browser proxy forwards the API authority and rejects an attacker's Host before reaching the child", async t => {
  const fixture = await serviceFixture(t), service = await fixture.startService();
  const result = await request(`${service.url}api/health`, { origin: new URL(service.url).origin });
  assert.equal(result.status, 200);
  const data = JSON.parse(result.body);
  assert.equal(data.host, data.apiAuthority);
  assert.notEqual(data.host, new URL(service.url).host);
  assert.equal(data.origin, new URL(service.url).origin);
  const before = await fs.readFile(path.join(fixture.dataRoot, "requests.log"), "utf8");
  assert.equal((await request(`${service.url}api/health`, { host: "attacker.example:45000", origin: "http://attacker.example:45000" })).status, 403);
  assert.equal(await fs.readFile(path.join(fixture.dataRoot, "requests.log"), "utf8"), before);
});

test("failed UI registration leaves no published browser URL and releases ownership for a retry", async t => {
  const fixture = await serviceFixture(t, runtimeSource.replace("ok: true", "ok: false"));
  await assert.rejects(fixture.startService(), /来源注册失败/);
  assert.equal(fixture.ready.length, 0); assert.equal(fixture.opened.length, 0);
  await fs.writeFile(path.join(fixture.packageRoot, "runtime/server/index.mjs"), runtimeSource);
  const retry = await fixture.startService();
  assert.equal(retry.reused, false); assert.equal((await request(retry.url)).status, 200);
});

test("an acknowledgment arriving while Stop disconnects the child cannot publish or open a dead browser URL", async t => {
  const fixture = await serviceFixture(t);
  let registered;
  const registering = new Promise(resolve => { registered = resolve; });
  const primaryPromise = fixture.startService({ spawnChild(...args) {
    const child = spawn(...args);
    const nativeSend = child.send.bind(child), nativeDisconnect = child.disconnect.bind(child);
    let queued;
    child.send = (message, callback) => {
      if (message.type !== "whaleops:register-ui-origin") return nativeSend(message, callback);
      queued = message; registered(); callback?.(); return true;
    };
    child.disconnect = () => {
      child.emit("message", { type: "whaleops:ui-origin-ready", origin: queued.origin, ok: true });
      nativeDisconnect();
    };
    return child;
  } });
  await registering;
  const stopped = await fixture.startService({ args: ["--stop"] });
  assert.equal(stopped.stopped, true);
  const primary = await primaryPromise;
  assert.equal(primary.stopped, true);
  assert.equal((await primary.done).exitCode, 0);
  assert.equal(fixture.ready.length, 0); assert.equal(fixture.opened.length, 0);
});
