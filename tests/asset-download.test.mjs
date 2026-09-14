import assert from "node:assert/strict";
import test from "node:test";

import {
  DOWNLOAD_OBJECT_URL_LIFETIME_MS,
  startAssetDownload,
  triggerBrowserDownload,
} from "../src/asset-download.js";

function fakeDocument() {
  const events = [];
  const body = {
    appendChild(link) {
      events.push(["append", link]);
    },
  };
  return {
    body,
    events,
    createElement(tagName) {
      assert.equal(tagName, "a");
      return {
        style: {},
        click() {
          events.push(["click", this]);
        },
        remove() {
          events.push(["remove", this]);
        },
      };
    },
  };
}

test("web 下载使用 attachment 链接而不是导航当前页", async () => {
  const documentRef = fakeDocument();
  const started = await startAssetDownload({
    id: "asset / 1",
    kind: "video",
    prompt: "商品展示",
    createdAt: "2026-09-12T00:00:00.000Z",
  }, {
    document: documentRef,
    headerAuth: false,
    apiUrl: (path) => `http://127.0.0.1:5174${path}`,
  });

  assert.equal(started, true);
  assert.deepEqual(documentRef.events.map(([type]) => type), ["append", "click", "remove"]);
  const link = documentRef.events[1][1];
  assert.equal(link.href, "http://127.0.0.1:5174/api/assets/asset%20%2F%201/download");
  assert.match(link.download, /^jingyu-20260912-商品展示\.mp4$/);
  assert.equal(link.style.display, "none");
  assert.equal(link.rel, "noopener");
});

test("临时下载链接始终挂载后点击并移除", () => {
  const documentRef = fakeDocument();
  assert.equal(triggerBrowserDownload(documentRef, "/file.mp4", "video.mp4"), true);
  assert.deepEqual(documentRef.events.map(([type]) => type), ["append", "click", "remove"]);
});

test("header 鉴权下载使用 Blob URL 并延迟回收", async () => {
  const documentRef = fakeDocument();
  const calls = [];
  const blob = { type: "video/mp4" };
  const started = await startAssetDownload({ id: "video-1", kind: "video", prompt: "演示" }, {
    document: documentRef,
    headerAuth: true,
    apiUrl: (path) => path,
    fetchMedia: async (href) => {
      calls.push(["fetch", href]);
      return blob;
    },
    createObjectUrl: (value) => {
      assert.equal(value, blob);
      return "blob:video-1";
    },
    revokeObjectUrl: (href) => calls.push(["revoke", href]),
    schedule: (callback, delay) => {
      calls.push(["schedule", delay]);
      callback();
    },
  });

  assert.equal(started, true);
  assert.equal(documentRef.events[1][1].href, "blob:video-1");
  assert.equal(documentRef.events[1][1].download.endsWith(".mp4"), true);
  assert.deepEqual(calls, [
    ["fetch", "/api/assets/video-1/download"],
    ["schedule", DOWNLOAD_OBJECT_URL_LIFETIME_MS],
    ["revoke", "blob:video-1"],
  ]);
});

test("无资产 id 时不触发下载", async () => {
  assert.equal(await startAssetDownload({}, { document: fakeDocument(), headerAuth: false }), false);
});
