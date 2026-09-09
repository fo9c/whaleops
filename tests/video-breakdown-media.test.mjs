import assert from "node:assert/strict";
import test from "node:test";
import { breakdownMediaKeyCandidates, breakdownMediaLastModified, scopedBreakdownMediaKey } from "../src/video-breakdown-media.js";

test("旧版拆解视频缓存键会在当前账号键之后参与恢复", () => {
  const stableKey = "sample.mp4:1024:123";
  assert.deepEqual(breakdownMediaKeyCandidates(stableKey, "user-a"), [
    "user-a:sample.mp4:1024:123",
    "sample.mp4:1024:123",
    "unbound:sample.mp4:1024:123",
  ]);
});

test("未绑定账号时缓存候选键保持去重", () => {
  const stableKey = "sample.mp4:1024:123";
  assert.deepEqual(breakdownMediaKeyCandidates(stableKey, null), [
    "unbound:sample.mp4:1024:123",
    "sample.mp4:1024:123",
  ]);
  assert.equal(scopedBreakdownMediaKey(stableKey, null), "unbound:sample.mp4:1024:123");
});

test("服务端归档恢复后沿用记录原始修改时间，避免生成重复稳定键", () => {
  assert.equal(breakdownMediaLastModified("带冒号:样例.mp4:1024:1720000000000"), 1720000000000);
  assert.equal(breakdownMediaLastModified("legacy-key", 456), 456);
});
