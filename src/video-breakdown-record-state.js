// The server may append a revision suffix when the original record was
// deleted. A recovered File's lastModified is not a durable record identity.
export function breakdownRecordForSource(records, { activeRecordId, selectedHistoryId, sourceKey, analysisRunId }) {
  const active = records.find(record => record.id === activeRecordId && record.facts?.analysisRunId === analysisRunId);
  if (active) return active;
  return records.find(record => record.id === selectedHistoryId && record.stableKey === sourceKey) || null;
}

export function breakdownHistoryStatus(record) {
  if (record.executionState === "active") return "处理中";
  if (record.analysisErrorCode === "BREAKDOWN_ANALYSIS_INTERRUPTED") return "已中断";
  if (record.analysisStatus === "ready") return "已完成";
  if (record.analysisStatus === "failed") return "未完成";
  return "待核对";
}
