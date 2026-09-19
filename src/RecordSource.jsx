import { ChevronDown, GitBranch, Upload, Sparkles, CircleHelp, Library, ArrowUpRight } from "lucide-react";
import "./record-source.css";

const ORIGINS = {
  direct: { label: "独立生成", icon: Sparkles },
  workflow: { label: "复合功能生成", icon: GitBranch },
  upload: { label: "本地上传", icon: Upload },
  builtin: { label: "系统内置", icon: Library },
  unknown: { label: "历史来源待确认", icon: CircleHelp },
};
const LINKED_WORKFLOWS = new Set(["digital-human", "one-click-remake", "one-click-remake-turbo", "video-replacement", "shot-timeline", "image-decompose", "video-breakdown", "character-reference"]);

export function recordOrigin(record) {
  if (ORIGINS[record?.originType]) return record.originType;
  if (record?.isSystem) return "builtin";
  if (record?.workflowType && record?.parentRecordId) return "workflow";
  return "unknown";
}

export function matchesRecordSource(record, scope) {
  if (scope === "all") return true;
  if (scope === "internal") return record?.recordVisibility === "internal";
  return recordOrigin(record) === scope && record?.recordVisibility !== "internal";
}

export function RecordSourceFilter({ value, onChange, currentUser, library = false, disabled = false }) {
  return <div className="record-source-filter">
    <GitBranch aria-hidden="true"/>
    <select value={value} onChange={(event) => onChange(event.target.value)} aria-label="按生成来源筛选" disabled={disabled}>
      {library && <option value="all">全部来源</option>}
      <option value="direct">{library ? "独立生成" : "本功能生成"}</option>
      <option value="workflow">复合功能生成</option>
      {!library && <option value="all">全部记录</option>}
      {library && <><option value="upload">本地上传</option><option value="builtin">系统内置</option><option value="unknown">历史来源待确认</option></>}
      {currentUser?.role === "admin" && <option value="internal">流程内部</option>}
    </select>
    <ChevronDown aria-hidden="true"/>
  </div>;
}

export function RecordSourceBadge({ record, link = false }) {
  const origin = recordOrigin(record);
  const { label, icon: Icon } = ORIGINS[origin];
  const internal = record?.recordVisibility === "internal";
  const text = `${internal ? "流程内部 · " : ""}${record?.sourceLabel || label}`;
  const canOpen = link && origin === "workflow" && record?.parentRecordId && LINKED_WORKFLOWS.has(record?.workflowType);
  const content = <><Icon aria-hidden="true"/><span>{text}</span>{canOpen && <ArrowUpRight aria-hidden="true"/>}</>;
  return canOpen ? <button type="button" className={`record-source-badge ${origin}`} title={`${text} · 查看所属作品`} onClick={() => window.dispatchEvent(new CustomEvent("workspace:open-record", { detail: { workflowType: record.workflowType, parentRecordId: record.parentRecordId } }))}>{content}</button> : <span className={`record-source-badge ${origin}`} title={text}>{content}</span>;
}
