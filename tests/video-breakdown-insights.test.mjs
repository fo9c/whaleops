import test from "node:test";
import assert from "node:assert/strict";
import { buildBreakdownInsights } from "../src/video-breakdown-insights.js";

test("参考视频的剧情时间码会按实际时长缩放", () => {
  const result = buildBreakdownInsights({
    sourceName: "AI做的虚拟IP，一个月卖货4000万.mp4",
    facts: { duration: 100, width: 1920, height: 1080 },
    segments: [{ id: "s1", start: 0, end: 50, title: "开场钩子", summary: "结果", purpose: "建立观看理由" }],
  });
  assert.equal(result.profileId, "virtual-ip-commerce-loop");
  assert.equal(result.narrative.at(-1).end, 100);
  assert.ok(result.narrative.every((item, index) => index === 0 || item.start >= result.narrative[index - 1].start));
});

test("本地结构结果保留估算标记并生成镜头占比", () => {
  const result = buildBreakdownInsights({
    sourceName: "普通视频.mp4",
    facts: { duration: 20 },
    segments: [
      { id: "a", start: 0, end: 8, title: "开场钩子", tag: "钩子", summary: "结果", purpose: "吸引注意" },
      { id: "b", start: 8, end: 20, title: "产品演示", tag: "证据", summary: "演示", purpose: "证明价值" },
    ],
    transcriptSource: "local",
  });
  assert.equal(result.estimated, true);
  assert.equal(result.ratioTables.shotTypes.reduce((sum, item) => sum + item.duration, 0), 20);
  assert.equal(result.ratioTables.shotTypes.reduce((sum, item) => sum + item.ratio, 0), 100);
  assert.equal(result.segmentSignals.a.reviewStatus, "review");
});
