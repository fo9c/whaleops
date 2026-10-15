import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { collectorMediaPath, startCollectorVideoDownload } from "../src/collector-media.js";

const id = "a".repeat(64), otherId = "b".repeat(64);
const source = `/api/collector/media/${id}`;
const fileLocation = { protocol: "file:", origin: "null", href: "file:///Applications/whaleops.app/Contents/Resources/app.asar/dist/client/index.html" };
const webLocation = { protocol: "http:", origin: "http://127.0.0.1:5174", href: "http://127.0.0.1:5174/" };

test("API media survives the installed file origin and legacy URLs become one API reference", () => {
  assert.equal(collectorMediaPath(source, fileLocation), source);
  for (const extension of ["mp4", "webm", "mov"]) assert.equal(collectorMediaPath(`yingyan-media://asset/${id}.${extension}`, fileLocation), source);
  assert.equal(collectorMediaPath(`${webLocation.origin}${source}`, webLocation), source);
  for (const rejected of [`https://evil.example${source}`, `file://${source}`, `${source}?token=secret`, `${source}#fragment`, `${source}/extra`, `//evil.example${source}`, `/api/collector/media/../secret`, `yingyan-media://asset/${id}.mp4?token=secret`]) {
    assert.equal(collectorMediaPath(rejected, fileLocation), "", rejected);
    assert.equal(collectorMediaPath(rejected, webLocation), "", rejected);
  }
});

test("installed download uses archived highest quality, not player state or preview source", async () => {
  let request;
  const saved = await startCollectorVideoDownload({ title: "采集视频标题", localAsset: { localUrl: `/api/collector/media/${otherId}` }, downloadAsset: { localUrl: source } }, {
    location: fileLocation, desktop: true,
    document: { createElement() { throw new Error("file renderer must not create a browser download anchor"); } },
    saveMedia: async value => { request = value; return { saved: true, state: "saved", path: "/tmp/采集视频标题.mp4", bytes: 100 }; },
  });
  assert.deepEqual(request, { localUrl: source, suggestedName: "采集视频标题" });
  assert.equal(saved.path, "/tmp/采集视频标题.mp4");
});

test("desktop cancellation is not success and an unverified save is rejected", async () => {
  const result = { downloadAsset: { localUrl: source } };
  const common = { location: fileLocation, desktop: true };
  assert.equal((await startCollectorVideoDownload(result, { ...common, saveMedia: async () => ({ state: "cancelled", saved: false }) })).state, "cancelled");
  for (const response of [{ saved: true }, { saved: true, path: "/tmp/test.mp4", bytes: 0 }, { state: "not_found" }]) {
    await assert.rejects(startCollectorVideoDownload(result, { ...common, saveMedia: async () => response }), /未能确认/);
  }
  await assert.rejects(startCollectorVideoDownload(result, { ...common, saveMedia: async () => { throw new Error("无写入权限"); } }), /无写入权限/);
});

test("HTTP Electron previews retain same-origin web downloads and never claim saved", async () => {
  let clickedUrl = "";
  const document = { body: { appendChild() {} }, createElement() { return { click() { clickedUrl = this.href; }, remove() {} }; } };
  const response = await startCollectorVideoDownload({ title: "原视频标题", downloadAsset: { localUrl: source } }, {
    location: webLocation, desktop: false, document,
    saveMedia() { throw new Error("HTTP mode must not invoke native save"); },
  });
  assert.equal(new URL(clickedUrl).origin, webLocation.origin);
  assert.equal(new URL(clickedUrl).pathname, source);
  assert.equal(new URL(clickedUrl).searchParams.get("filename"), "原视频标题");
  assert.deepEqual(response, { state: "started", saved: false });
});

test("desktop API forwards its workspace session privately and fails closed without a session", async () => {
  const api = fs.readFileSync(new URL("../src/api.js", import.meta.url), "utf8");
  const start = api.indexOf("async function collectorDesktopRequest(");
  const end = api.indexOf("export async function streamApiRequest(", start);
  const code = api.slice(start, end).replaceAll("export ", "");
  let observed;
  const context = { ensureApiReady: async () => {}, usesDesktopApiBridge: () => true, getFallbackSessionToken: () => "isolated-session", getDeviceId: () => "isolated-device", window: { desktopApp: { collector: { saveMedia: async value => { observed = value; return { saved: true }; }, prepareMedia: async value => value } } } };
  vm.createContext(context);
  vm.runInContext(code, context);
  await vm.runInContext(`saveCollectedMedia({localUrl:${JSON.stringify(source)},suggestedName:"视频"})`, context);
  assert.equal(observed.localUrl, source);
  assert.equal(observed.sessionToken, "isolated-session");
  assert.equal(observed.deviceId, "isolated-device");
  context.window.desktopApp.collector.prepareMedia = async () => {
    throw new Error("Error invoking remote method 'collector:prepareMedia': Error: 采集视频文件不存在，请重新采集");
  };
  await assert.rejects(vm.runInContext(`prepareCollectorMediaPreview(${JSON.stringify(source)})`, context),
    error => error.message === "采集视频文件不存在，请重新采集");
  context.window.desktopApp.collector.saveMedia = async () => { throw new Error("无写入权限，请另选保存位置"); };
  await assert.rejects(vm.runInContext(`saveCollectedMedia({localUrl:${JSON.stringify(source)}})`, context),
    error => error.message === "无写入权限，请另选保存位置");
  context.getFallbackSessionToken = () => "";
  await assert.rejects(vm.runInContext(`prepareCollectorMediaPreview(${JSON.stringify(source)})`, context), /登录已失效/);
});
