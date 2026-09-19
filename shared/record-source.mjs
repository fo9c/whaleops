export const WORKFLOW_LABELS = Object.freeze({
  "digital-human": "数字人口播",
  "one-click-remake": "一键做同款",
  "one-click-remake-turbo": "一键做同款",
  "video-replacement": "视频内容替换",
  "shot-timeline": "视频提示词拆解",
  "image-decompose": "图像提示词拆解",
  "video-breakdown": "爆款视频拆解",
  "character-reference": "角色参考图生成",
});

export function recordSourceLabel(record = {}) {
  if (record.originType === "workflow") {
    const workflow = WORKFLOW_LABELS[record.workflowType] || "复合流程";
    const stage = record.workflowStage || (record.recordVisibility === "internal" ? "内部素材" : "最终成果");
    return `复合生成 · ${workflow} · ${stage}`;
  }
  return ({ direct: "独立生成", upload: "用户上传", builtin: "系统预置", unknown: "历史来源待确认" })[record.originType] || "历史来源待确认";
}

// Model-history navigation is intentionally simpler than stored provenance.
// Unclassified legacy calls remain in the user group without rewriting their
// origin; any explicit workflow or internal marker takes precedence.
export function modelRecordGroup(record = {}) {
  return record.originType === "workflow" || Boolean(record.workflowType?.trim()) || record.recordVisibility === "internal"
    ? "generated_internal" : "user";
}

export function isModelHistoryScope(scope) {
  return ["all", "user", "generated_internal"].includes(scope);
}

export function matchesSourceScope(record, scope = "all") {
  if (scope === "user" || scope === "generated_internal") return modelRecordGroup(record) === scope;
  if (scope === "internal") return record.recordVisibility === "internal";
  if (scope === "workflow") return record.originType === "workflow" && record.recordVisibility !== "internal";
  return !["direct", "upload", "builtin", "unknown"].includes(scope) || record.originType === scope;
}
