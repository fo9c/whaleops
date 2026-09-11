import test from "node:test";
import assert from "node:assert/strict";
import { enforceNoVisibleTextNegative, enforceNoVisibleTextPrompt, NO_VISIBLE_TEXT_PROMPT } from "../server/shot-timeline-prompt.mjs";

test("removes positive subtitle directions and appends the fixed no-text rule", () => {
  const result = enforceNoVisibleTextPrompt("人物拿起商品。画面叠加字幕“今日特价”。镜头缓慢推进。");
  assert.match(result, /人物拿起商品/);
  assert.match(result, /镜头缓慢推进/);
  assert.doesNotMatch(result, /今日特价/);
  assert.ok(result.endsWith(NO_VISIBLE_TEXT_PROMPT));
});

test("returns a usable fixed rule when the model only asks for visible text", () => {
  assert.equal(enforceNoVisibleTextPrompt("屏幕出现文字“立即购买”。"), NO_VISIBLE_TEXT_PROMPT);
});

test("always includes one canonical no-visible-text negative item", () => {
  const result = enforceNoVisibleTextNegative(["画面抖动", "任何字幕、标题、价格文字、CTA、品牌水印或其他可读字符"]);
  assert.deepEqual(result, ["画面抖动", "任何字幕、标题、价格文字、CTA、品牌水印或其他可读字符"]);
});
