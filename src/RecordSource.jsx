import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, GitBranch, Upload, Sparkles, CircleHelp, Library, ArrowUpRight } from "lucide-react";
import { modelRecordGroup } from "../shared/record-source.mjs";
import "./record-source.css";

const ORIGINS = {
  direct: { label: "独立生成", icon: Sparkles },
  workflow: { label: "复合功能生成", icon: GitBranch },
  upload: { label: "本地上传", icon: Upload },
  builtin: { label: "系统内置", icon: Library },
  unknown: { label: "历史记录", icon: CircleHelp },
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
  if (["user", "generated_internal"].includes(scope)) return modelRecordGroup(record) === scope;
  if (scope === "internal") return record?.recordVisibility === "internal";
  return recordOrigin(record) === scope && record?.recordVisibility !== "internal";
}

export function RecordSourceFilter({ value, onChange, currentUser, library = false, disabled = false }) {
  const options = library ? [
    ...(library ? [{ value: "all", label: "全部来源" }] : []),
    { value: "direct", label: library ? "独立生成" : "本功能生成" },
    { value: "workflow", label: "复合功能生成" },
    ...(!library ? [{ value: "all", label: "全部记录" }] : ["upload", "builtin"].map((key) => ({ value: key, label: ORIGINS[key].label }))),
    ...(currentUser?.role === "admin" ? [{ value: "internal", label: "流程内部" }] : []),
  ] : [
    { value: "all", label: "全部记录", root: true },
    { value: "user", label: "用户生成记录", child: true },
    { value: "generated_internal", label: "内部生成记录", child: true },
  ];
  return <RecordFilterSelect value={value} onChange={onChange} options={options} disabled={disabled} ariaLabel="按生成来源筛选"/>;
}

export function RecordFilterSelect({ value, onChange, options, disabled = false, ariaLabel, icon: Icon = GitBranch }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({});
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const selectedIndex = Math.max(0, options.findIndex((item) => item.value === value));
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!open || disabled) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(Math.max(rect.width, 170), window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const upwards = below < Math.min(options.length * 34 + 10, 280) && above > below;
      setPosition({ width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), maxHeight: Math.max(40, upwards ? above : below), ...(upwards ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) });
    };
    place();
    menuRef.current?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    const outside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, disabled, options.length]);
  const onMenuKeyDown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); close(true); }
    if (event.key === "Tab") { close(true); return; }
    const buttons = [...menuRef.current.querySelectorAll('[role="option"]')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? (index + 1) % buttons.length : event.key === "ArrowUp" ? (index - 1 + buttons.length) % buttons.length : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); buttons[next].focus(); }
  };
  return <div className="record-source-filter">
    <button ref={triggerRef} type="button" className="record-source-trigger" aria-label={`${ariaLabel}：${options[selectedIndex].label}`} title={options[selectedIndex].label} aria-haspopup="listbox" aria-expanded={open && !disabled} aria-controls={open && !disabled ? menuId : undefined} disabled={disabled} onClick={() => setOpen(!open)} onKeyDown={(event) => { if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); setOpen(true); } }}>
      <Icon aria-hidden="true"/><span>{options[selectedIndex].label}</span><ChevronDown aria-hidden="true"/>
    </button>
    {open && !disabled && createPortal(<div ref={menuRef} id={menuId} className="record-source-menu" role="listbox" aria-label={ariaLabel} style={position} onKeyDown={onMenuKeyDown}>
      {options.map((item) => <button type="button" role="option" tabIndex={-1} className={item.child ? "record-filter-child" : item.root ? "record-filter-root" : undefined} aria-selected={value === item.value} key={item.value} onClick={() => { onChange(item.value); close(true); }}><span>{item.label}</span><span className="record-source-check">{value === item.value && <Check aria-hidden="true"/>}</span></button>)}
    </div>, document.body)}
  </div>;
}

export function RecordSourceBadge({ record, link = false }) {
  const origin = recordOrigin(record);
  // Legacy records may not have an explicit provenance row. Keep the
  // underlying `unknown` value for filtering/audit, but do not expose the
  // internal migration state as a user-facing badge.
  if (origin === "unknown") return null;
  const { label, icon: Icon } = ORIGINS[origin];
  const internal = record?.recordVisibility === "internal";
  const text = `${internal ? "流程内部 · " : ""}${record?.sourceLabel || label}`;
  const canOpen = link && origin === "workflow" && record?.parentRecordId && LINKED_WORKFLOWS.has(record?.workflowType);
  const content = <><Icon aria-hidden="true"/><span>{text}</span>{canOpen && <ArrowUpRight aria-hidden="true"/>}</>;
  return canOpen ? <button type="button" className={`record-source-badge ${origin}`} title={`${text} · 查看所属作品`} onClick={() => window.dispatchEvent(new CustomEvent("workspace:open-record", { detail: { workflowType: record.workflowType, parentRecordId: record.parentRecordId } }))}>{content}</button> : <span className={`record-source-badge ${origin}`} title={text}>{content}</span>;
}
