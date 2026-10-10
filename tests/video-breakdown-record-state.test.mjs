import assert from "node:assert/strict";
import test from "node:test";
import { breakdownRecordForSource, breakdownHistoryStatus } from "../src/video-breakdown-record-state.js";
import { breakdownMediaLastModified } from "../src/video-breakdown-media.js";

test("canonical revision identity survives every analysis stage and restored source", () => {
  const record = { id: "canonical", stableKey: "source:100:123:revision:canonical", facts: { analysisRunId: "run-1" } };
  const selected = breakdownRecordForSource([record], { activeRecordId: record.id, selectedHistoryId: null, sourceKey: "source:100:123", analysisRunId: "run-1" });
  assert.equal(selected, record);
  assert.equal(breakdownMediaLastModified(record.stableKey, 999), 123);
  assert.equal(breakdownRecordForSource([record], { activeRecordId: record.id, sourceKey: "other", analysisRunId: "run-2" }), null);
});

test("history distinguishes interrupted, partial completed, and active work", () => {
  assert.equal(breakdownHistoryStatus({ analysisErrorCode: "BREAKDOWN_ANALYSIS_INTERRUPTED", analysisStatus: "failed" }), "已中断");
  assert.equal(breakdownHistoryStatus({ analysisStatus: "ready", facts: { breakdownInsights: { reportStatus: "partial" } } }), "已完成");
  assert.equal(breakdownHistoryStatus({ analysisStage: "analyzing", executionState: "active" }), "处理中");
  assert.equal(breakdownHistoryStatus({ analysisStage: "analyzing" }), "待核对");
});
