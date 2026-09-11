import test from "node:test";
import assert from "node:assert/strict";
import { aspectRatioLabel, buildTimedReplicaPrompt, enforceNoVisibleTextNegative, enforceNoVisibleTextPrompt, normalizeChineseVisualPrompt, NO_VISIBLE_TEXT_PROMPT } from "../server/shot-timeline-prompt.mjs";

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

test("translates common visual terminology and removes remaining English", () => {
  const result = normalizeChineseVisualPrompt("cinematic close-up，slow motion，人物拿起商品，soft light");
  assert.match(result, /电影感特写/);
  assert.match(result, /慢动作/);
  assert.match(result, /人物拿起商品/);
  assert.match(result, /柔光/);
  assert.doesNotMatch(result, /[A-Za-z]/);
});

test("builds a complete time-ranged replica template with original speech and no subtitle direction", () => {
  const result = buildTimedReplicaPrompt({
    duration: 8.4,
    width: 576,
    height: 1024,
    sections: [
      { start: 0, end: 3.2, title: "开场", prompt: "人物拿起商品。画面出现字幕“新品”。", spokenText: "这是今天的新品" },
      { start: 3.2, end: 8.4, title: "演示", prompt: "wide shot，人物按下开关，产品开始工作，soft light。", spokenText: "打开就能使用" },
    ],
  });
  assert.match(result, /总时长 8\.4秒、画幅比例 9:16/);
  assert.match(result, /【0秒–3\.2秒】开场/);
  assert.match(result, /【3\.2秒–8\.4秒】演示/);
  assert.match(result, /口播文案.*这是今天的新品/);
  assert.match(result, /人物按下开关/);
  assert.doesNotMatch(result, /画面出现字幕“新品”/);
  assert.equal(result.split(NO_VISIBLE_TEXT_PROMPT).length - 1, 1);
  assert.doesNotMatch(result, /仅作为声音，不在画面显示/);
  const visualLines = result.split("\n").filter((line) => line.startsWith("画面与动作："));
  assert.equal(visualLines.length, 2);
  visualLines.forEach((line) => assert.doesNotMatch(line, /[A-Za-z]/));
});

test("formats source dimensions as a reduced aspect ratio", () => {
  assert.equal(aspectRatioLabel(576, 1024), "9:16");
  assert.equal(aspectRatioLabel(1920, 1080), "16:9");
  assert.equal(aspectRatioLabel(0, 0), "自适应比例");
});
