import test from "node:test";
import assert from "node:assert/strict";
import { enforceRemakeNoSubtitles, sanitizeRemakeVisualText, REMAKE_NO_SUBTITLES_PROMPT } from "../server/remake-prompt-policy.mjs";

test("removes Chinese subtitle instructions and verbless overlay descriptions while keeping surrounding visual actions", () => {
  const prompt = '人物拿起白色产品，底部白色中文字幕“点下方小黄车直接带走”，镜头缓慢推进。保留原视频的字幕；手部展示产品细节。同步口播字幕。';
  const result = sanitizeRemakeVisualText(prompt);
  assert.match(result, /人物拿起白色产品/);
  assert.match(result, /镜头缓慢推进/);
  assert.match(result, /手部展示产品细节/);
  assert.doesNotMatch(result, /字幕|小黄车/);
});

test("keeps quoted spoken copy byte-for-byte even when the speaker names subtitle software", () => {
  const lines = ['口播文案："点下方小黄车直接带走"', '口播文案："这个字幕软件很好用"', '旁白：“支持字幕、标题、水印编辑，不用重复操作。”'];
  const result = enforceRemakeNoSubtitles(`${lines.join("\n")}\n画面底部同步字幕，镜头聚焦产品。`);
  for (const line of lines) assert.ok(result.includes(line));
  assert.match(result, /镜头聚焦产品/);
  assert.doesNotMatch(result, /画面底部同步字幕/);
});

test("preserves a structured unquoted speech line and filters the following visual line", () => {
  const speech = "口播文案：这款字幕软件支持水印处理。今天给大家演示。";
  const result = sanitizeRemakeVisualText(`${speech}\n画面与动作：添加字幕，人物点击产品界面。`);
  assert.ok(result.includes(speech));
  assert.match(result, /人物点击产品界面/);
  assert.doesNotMatch(result, /添加字幕/);
});

test("mixed hand-edited clauses do not delete spoken copy when removing a subtitle direction", () => {
  const result = sanitizeRemakeVisualText('口播文案："点下方小黄车直接带走"同时添加底部字幕，人物展示产品。');
  assert.ok(result.includes('口播文案："点下方小黄车直接带走"'));
  assert.match(result, /人物展示产品/);
  assert.doesNotMatch(result, /添加底部字幕/);
});

test("quoted visual text containing punctuation is discarded as one clause", () => {
  const result = sanitizeRemakeVisualText('人物挥手，屏幕标题：“今天，让我们试试。只要九元！”，然后转身展示商品。');
  assert.match(result, /人物挥手/);
  assert.match(result, /转身展示商品/);
  assert.doesNotMatch(result, /今天|九元|标题/);
});

test("single-quoted overlay copy does not leave orphan text while English periods and decimal times survive", () => {
  const result = sanitizeRemakeVisualText("人物挥手，字幕：'今天，直接带走'，镜头推进到1.5秒。 Add captions. The product's label stays visible.");
  assert.match(result, /人物挥手/);
  assert.match(result, /镜头推进到1\.5秒/);
  assert.match(result, /The product's label stays visible/);
  assert.doesNotMatch(result, /今天|带走|captions/);
});

test("removes common English captions and text overlays without removing English dialogue", () => {
  const result = sanitizeRemakeVisualText('Show the product, add subtitles and captions, use an on-screen title, watermark in the corner.\nVoiceover: "This subtitle software is useful."\nCamera moves closer.');
  assert.match(result, /Show the product/);
  assert.match(result, /Voiceover: "This subtitle software is useful\."/);
  assert.match(result, /Camera moves closer/);
  assert.doesNotMatch(result, /add subtitles|on-screen title|watermark in the corner/);
});

test("retains real product printing, trademarks, packaging and subtitle-software product actions", () => {
  const result = sanitizeRemakeVisualText("产品包装印有品牌商标，瓶身保留原有Logo与真实印刷标识。人物演示字幕软件界面。右下角品牌水印，中央价格文案9.9元。");
  assert.match(result, /产品包装印有品牌商标/);
  assert.match(result, /瓶身保留原有Logo与真实印刷标识/);
  assert.match(result, /人物演示字幕软件界面/);
  assert.doesNotMatch(result, /品牌水印|价格文案|9\.9/);
});

test("replaces the legacy broad visible-text ban with exactly one packaging-safe policy", () => {
  const legacy = "全片统一约定：口播只通过声音呈现，画面禁止生成字幕、标题、价格文字、CTA、品牌水印或其他可读字符。";
  const result = enforceRemakeNoSubtitles(`人物展示产品。\n${legacy}\n${legacy}`);
  assert.equal(result.split(REMAKE_NO_SUBTITLES_PROMPT).length - 1, 1);
  assert.doesNotMatch(result, /其他可读字符|全片统一约定/);
  assert.match(result, /商品本体真实印刷的品牌、商标与包装标识可以保留/);
  assert.match(result, /不要复制或继承原视频关键帧及参考图片上的字幕/);
});

test("policy is idempotent for generated prompts, historical prompts and user edited prompts", () => {
  for (const prompt of ["人物出镜。", "添加底部字幕，手动加上屏幕标题。", '口播文案：“这个字幕软件很好用”\n不添加字幕。', REMAKE_NO_SUBTITLES_PROMPT]) {
    const once = enforceRemakeNoSubtitles(prompt);
    assert.equal(enforceRemakeNoSubtitles(once), once);
    assert.equal(once.split(REMAKE_NO_SUBTITLES_PROMPT).length - 1, 1);
  }
});

test("keeps explicit per-image exclusions and the final policy remains idempotent", () => {
  const prompt = "图1是目标产品参考，不复制图片上的字幕、贴字和宣传文字层。\n图2是原片画面，忽略画面上的字幕、贴字、标题和水印，不得复制到新视频。\n全片禁止生成字幕。";
  const result = enforceRemakeNoSubtitles(prompt);
  assert.ok(result.includes(prompt));
  assert.equal(enforceRemakeNoSubtitles(result), result);
  assert.equal(result.split(REMAKE_NO_SUBTITLES_PROMPT).length - 1, 1);
});

test("does not mistake preserving subtitles or contradictory directions for an exclusion", () => {
  const result = sanitizeRemakeVisualText("人物抬手。不要删除字幕；不要忽略字幕；不得不生成字幕；不能不生成字幕；不复制字幕但保留屏幕标题；禁止生成字幕同时添加价格文案。镜头推进。");
  assert.match(result, /人物抬手/);
  assert.match(result, /镜头推进/);
  assert.doesNotMatch(result, /字幕|标题|价格文案/);
});

test("empty input remains empty so policy text cannot bypass required-prompt validation", () => {
  for (const input of [undefined, null, "", " \n\t "]) {
    assert.equal(sanitizeRemakeVisualText(input), "");
    assert.equal(enforceRemakeNoSubtitles(input), "");
  }
});
