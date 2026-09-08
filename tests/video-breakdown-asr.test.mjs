import assert from "node:assert/strict";
import test from "node:test";
import { buildTranscriptSections, mergeAnalyzedSegments, normalizeTranscriptSegments } from "../src/video-breakdown-asr.js";

test("Filetrans 毫秒时间码在长视频只有首句时仍转换为秒", () => {
  const result = normalizeTranscriptSegments([
    { id: "a", begin_time: 0, end_time: 1000, text: "第一句" },
    { id: "b", begin_time: 2500, end_time: 4200, text: "第二句" },
  ], 7200);
  assert.deepEqual(result.map(({ id, start, end }) => ({ id, start, end })), [
    { id: "a", start: 0, end: 1 },
    { id: "b", start: 2.5, end: 4.2 },
  ]);
});

test("显式标记的通用毫秒时间码在超长视频只返回首句时也能识别单位", () => {
  const result = normalizeTranscriptSegments([
    { start: 0, end: 1000, timeUnit: "ms", text: "首句" },
  ], 7200);
  assert.equal(result[0].end, 1);
});

test("合法的长视频秒制首句不会被误判为毫秒", () => {
  const result = normalizeTranscriptSegments([
    { start: 0, end: 1, text: "首句" },
  ], 7200);
  assert.equal(result[0].end, 1);
});

test("已是秒的时间码不会被二次缩小，并会限制在媒体时长内", () => {
  const result = normalizeTranscriptSegments([
    { id: "a", start: 0, end: 1.25, text: "一句" },
    { id: "b", start: 9.9, end: 20, text: "超出" },
  ], 10);
  assert.deepEqual(result.map(({ start, end }) => ({ start, end })), [
    { start: 0, end: 1.25 },
    { start: 9.9, end: 10 },
  ]);
});

test("秒制时间轴重复归一化保持幂等", () => {
  const once = normalizeTranscriptSegments([{ start: 0, end: 100, text: "长句" }], 7200);
  const twice = normalizeTranscriptSegments(once, 7200);
  assert.equal(once[0].end, 100);
  assert.equal(twice[0].end, 100);
});

test("通用 start/end 的毫秒值可由短视频时长推断，保留子秒精度", () => {
  const result = normalizeTranscriptSegments([
    { start: 0, end: 800, text: "短片" },
  ], 0.8);
  assert.equal(result[0].end, 0.8);
});

test("无效或零长度片段不会进入时间轴", () => {
  const result = normalizeTranscriptSegments([
    { start: 1, end: 1, text: "空" },
    { start: -1, end: 0.5, text: "有效" },
    { start: 2, end: 1, text: "反向" },
  ], 3);
  assert.deepEqual(result.map((item) => item.text), ["有效"]);
  assert.ok(result.every((item) => item.start >= 0 && item.end <= 3 && item.end > item.start));
});

test("异常顺序会按开始时间排序，并且四舍五入后仍不越过媒体时长", () => {
  const result = normalizeTranscriptSegments([
    { id: "late", start: 1.1, end: 9, text: "后一句" },
    { id: "early", start: 0, end: 0.4, text: "前一句" },
  ], 1.2345);
  assert.deepEqual(result.map(({ id, start, end }) => ({ id, start, end })), [
    { id: "early", start: 0, end: 0.4 },
    { id: "late", start: 1.1, end: 1.2345 },
  ]);
  assert.ok(result.every((item) => item.start >= 0 && item.end <= 1.2345 && item.end > item.start));
});

test("0.1 秒短片的有效口播片段不会因最小阈值被清空", () => {
  const result = normalizeTranscriptSegments([
    { start: 0, end: 100, timeUnit: "ms", text: "短片口播" },
  ], 0.1);
  assert.deepEqual(result.map(({ start, end }) => ({ start, end })), [{ start: 0, end: 0.1 }]);
});

test("延迟分析结果不会覆盖员工在等待期间的字段编辑", () => {
  const baseline = [{ id: "s1", title: "开场", tag: "钩子", summary: "原摘要", purpose: "吸引注意" }];
  const current = [{ ...baseline[0], title: "人工标题", summary: "人工摘要" }];
  const analyzed = [{ id: "s1", title: "模型标题", tag: "模型标签", summary: "模型摘要", purpose: "模型目的" }];
  const merged = mergeAnalyzedSegments(current, baseline, analyzed);
  assert.equal(merged[0].title, "人工标题");
  assert.equal(merged[0].summary, "人工摘要");
  assert.equal(merged[0].tag, "模型标签");
  assert.equal(merged[0].purpose, "模型目的");
});

test("语义板块使用首末 ASR 句子的真实时间边界", () => {
  const speech = [
    { id: "s1", start: 0, end: 1.2, text: "先说问题。" },
    { id: "s2", start: 1.4, end: 3.1, text: "再补充问题的后果。" },
    { id: "s3", start: 3.5, end: 5.4, text: "接下来演示产品。" },
    { id: "s4", start: 5.7, end: 8.25, text: "展示使用结果。" },
  ];
  const result = buildTranscriptSections(speech, [
    { startSentenceIndex: 1, endSentenceIndex: 2, title: "问题铺垫", tag: "场景" },
    { startSentenceIndex: 3, endSentenceIndex: 4, title: "产品演示", tag: "卖点" },
  ], 9);
  assert.deepEqual(result.map(({ start, end, startSentenceIndex, endSentenceIndex }) => ({ start, end, startSentenceIndex, endSentenceIndex })), [
    { start: 0, end: 3.1, startSentenceIndex: 1, endSentenceIndex: 2 },
    { start: 3.5, end: 8.25, startSentenceIndex: 3, endSentenceIndex: 4 },
  ]);
  assert.equal(result[0].summary, "先说问题。再补充问题的后果。");
  assert.equal(result[1].boundarySource, "asr+semantic-model");
});

test("重叠、倒序或未覆盖全部句子的模型分组会被丢弃", () => {
  const speech = [
    { start: 0, end: 1, text: "第一句。" },
    { start: 1.1, end: 2.1, text: "第二句。" },
    { start: 2.2, end: 3.2, text: "第三句。" },
  ];
  const result = buildTranscriptSections(speech, [
    { startSentenceIndex: 1, endSentenceIndex: 2, title: "前半" },
    { startSentenceIndex: 2, endSentenceIndex: 3, title: "重叠" },
  ], 4);
  assert.equal(result.some((item) => item.title === "重叠"), false);
  assert.equal(result.every((item) => item.boundarySource === "asr+semantic-fallback"), true);
  assert.equal(result[0].start, 0);
  assert.equal(result.at(-1).end, 3.2);
});

test("无模型板块时依据长停顿和语义转折合并句子，不按固定秒数切分", () => {
  const speech = [
    { start: 0, end: 1, text: "这是问题。" },
    { start: 1.1, end: 3, text: "它会带来两个后果。" },
    { start: 3.1, end: 5.5, text: "我们先看第一个。" },
    { start: 8, end: 9.4, text: "接下来演示方法。" },
    { start: 9.6, end: 12.7, text: "这个步骤完成了。" },
  ];
  const result = buildTranscriptSections(speech, [], 13);
  assert.deepEqual(result.map(({ startSentenceIndex, endSentenceIndex }) => ({ startSentenceIndex, endSentenceIndex })), [
    { startSentenceIndex: 1, endSentenceIndex: 3 },
    { startSentenceIndex: 4, endSentenceIndex: 5 },
  ]);
  assert.notEqual(result[0].end - result[0].start, 5);
});

test("单句口播只形成一个合法内容板块", () => {
  const result = buildTranscriptSections([{ start: 0.35, end: 2.75, text: "只有一句。" }], [], 3);
  assert.equal(result.length, 1);
  assert.deepEqual({ start: result[0].start, end: result[0].end }, { start: 0.35, end: 2.75 });
});
