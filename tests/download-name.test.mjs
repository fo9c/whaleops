import assert from "node:assert/strict";
import test from "node:test";

import { assetDownloadName, attachmentDisposition, safePromptFilePart } from "../server/download-name.mjs";

test("下载名使用品牌、上海日期、清理后的提示词和正确扩展名", () => {
  assert.equal(assetDownloadName({
    createdAt: "2026-08-31T16:30:00.000Z",
    prompt: "鲸鱼：夏日/海报？ *蓝色* | 4K",
    mimeType: "image/jpeg",
  }), "jingyu-20260901-鲸鱼-夏日-海报-蓝色-4K.jpg");
});

test("提示词超过 32 个字符时追加三个点", () => {
  const prompt = "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十";
  const part = safePromptFilePart(prompt);
  assert.equal(Array.from(part.slice(0, -3)).length, 32);
  assert.ok(part.endsWith("..."));
});

test("无可用提示词时生成稳定的安全名称", () => {
  assert.equal(safePromptFilePart("<>:\"/\\|?* 😀"), "未命名作品");
  assert.equal(assetDownloadName({ createdAt: "invalid", kind: "video", prompt: "" }).endsWith("-未命名作品.mp4"), true);
});

test("Content-Disposition 同时提供兼容名称和 UTF-8 名称", () => {
  const value = attachmentDisposition("jingyu-20260901-蓝色海报.png");
  assert.match(value, /^attachment; filename="jingyu-20260901-____\.png";/);
  assert.match(value, /filename\*=UTF-8''jingyu-20260901-%E8%93%9D%E8%89%B2%E6%B5%B7%E6%8A%A5\.png$/);
  assert.doesNotMatch(value, /[\r\n]/);
});
