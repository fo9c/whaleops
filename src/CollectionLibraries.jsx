import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  CircleCheck,
  ChevronDown,
  Download,
  Film,
  HardDrive,
  Image as ImageIcon,
  Layers3,
  LoaderCircle,
  PencilLine,
  Plus,
  Save,
  Search,
  Tag,
  Trash2,
  TriangleAlert,
  Upload,
  UserPlus,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { apiRequest, apiUrl, fetchAuthenticatedMedia } from "./api.js";
import { useMediaUrl } from "./AssetLibrary.jsx";
import "./character-library-surface.css";
import { RecordFilterSelect, RecordSourceBadge, RecordSourceFilter, matchesRecordSource } from "./RecordSource.jsx";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";

const MATERIAL_ACCEPT = "image/*,video/*";
const CHARACTER_ACCEPT = "image/*";
const MATERIAL_MAX_BYTES = 250 * 1024 * 1024;
const CHARACTER_MAX_BYTES = 20 * 1024 * 1024;
const CHARACTER_TYPES = ["真人模特", "品牌数字人", "电商模特", "品牌代言", "其他"].map((label) => ({ value: label, label }));
export const STANDARD_CHARACTER_CATALOG = [
  ["catalog-character-presenter-f", "林澜", "电商专业女讲解", "清晰利落的电商讲解者，适合商品卖点、参数和使用方式演示。", ["女讲解", "电商", "专业"], "catalog-presenter-f", "专业女讲解"],
  ["catalog-character-geo-m", "周屿", "GEO / AI 严肃男讲解", "理性克制的 AI 与 GEO 讲解者，适合技术方案、数据与案例拆解。", ["GEO", "AI", "严肃"], "catalog-geo-m", "AI 严肃男讲解"],
  ["catalog-character-warm-f", "许晴禾", "和蔼口播女性", "语气温和、亲切可信，适合母婴、家居、服务和日常好物。", ["和蔼", "口播", "亲切"], "catalog-warm-f", "和蔼口播女性"],
  ["catalog-character-casual-f", "苏晚", "轻松随意口播女性", "自然松弛的生活方式表达，适合种草、开箱和短视频口播。", ["轻松", "随意", "生活方式"], "catalog-casual-f", "轻松随意口播女性"],
  ["catalog-character-brand-m", "顾衡", "正式品牌商务角色", "稳重正式的品牌商务人物，适合金融、科技、汽车和高客单产品。", ["品牌", "商务", "正式"], "catalog-brand-m", "正式品牌商务"],
  ["catalog-character-lifestyle-f", "乔知夏", "生活方式 / 产品展示", "镜头表现自然，适合产品展示、场景体验和生活方式内容。", ["产品展示", "体验", "生活方式"], "catalog-lifestyle-f", "生活方式产品展示"],
  ["catalog-character-sport-m", "陆澄", "运动活力男模", "阳光自然的运动型人物，适合运动装备、户外用品和健康生活方式展示。", ["运动", "活力", "户外"], "catalog-sport-m", "运动活力男模"],
  ["catalog-character-craftsman-m", "陈牧", "成熟匠人男讲解", "亲切稳重的成熟讲解者，适合工厂介绍、工艺讲解和家居工具演示。", ["工厂", "匠人", "成熟"], "catalog-craftsman-m", "成熟匠人男讲解"],
].map(([id, name, category, description, tags, builtinKey, direction], index) => ({
  id, name, category, description, tags, builtinKey, isSystem: true, status: "ready", originType: "builtin",
  ownerUserId: null, originalName: "", localFile: null, mediaPath: null, mimeType: null, byteSize: null,
  direction,
  metadata: { catalog: "studio-directions", fullBody: true, visualIndex: index + 1 },
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
}));
const DIALOG_FOCUSABLE = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([tabindex='-1'])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function formatTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatBytes(value) {
  if (!Number(value)) return "—";
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

function withoutExtension(value = "") {
  return value.replace(/\.[^.]+$/, "").trim() || "未命名素材";
}

function parseTags(value) {
  return [...new Set(String(value || "").split(/[,，\n]/).map((item) => item.trim()).filter(Boolean))].slice(0, 12);
}

function TypeSelect({ value, onChange, options, placeholder = "请选择", disabled = false, ariaLabel = "选择类型" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const selected = options.find((item) => item.value === value) || (value ? { value, label: value } : null);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  if (ariaLabel === "筛选角色类型") return <RecordFilterSelect value={value} onChange={onChange} options={options} disabled={disabled} ariaLabel={ariaLabel} icon={Tag}/>;
  }, [open]);

  return <div className={`type-select ${open ? "is-open" : ""}`} ref={rootRef}>
    <button type="button" className="type-select-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled} onClick={() => setOpen((current) => !current)}>
      <span className={selected ? "" : "placeholder"}>{selected?.label || placeholder}</span><ChevronDown/>
    </button>
    {open && <div className="type-select-menu" role="listbox" aria-label={ariaLabel}>{options.map((item) => <button type="button" role="option" aria-selected={item.value === value} key={item.value} className={item.value === value ? "selected" : ""} onClick={() => { onChange(item.value); setOpen(false); }}>{item.label}{item.value === value && <Check/>}</button>)}</div>}
  </div>;
}

function normalizeEntity(payload, key) {
  return payload?.[key] || payload;
}

function listPath(pathname, values) {
  const search = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value != null && String(value).trim() && value !== "all") search.set(key, String(value).trim());
  });
  const suffix = search.toString();
  return `${pathname}${suffix ? `?${suffix}` : ""}`;
}

function validateMaterialFile(file, notify) {
  if (!file) return null;
  const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "";
  if (!kind) {
    notify("素材库当前支持图像和视频");
    return null;
  }
  if (file.size > MATERIAL_MAX_BYTES) {
    notify("素材文件不能超过 250MB");
    return null;
  }
  return kind;
}

function validateCharacterFile(file, notify) {
  if (!file) return false;
  if (!file.type.startsWith("image/")) {
    notify("角色主参考必须是图像");
    return false;
  }
  if (file.size > CHARACTER_MAX_BYTES) {
    notify("角色参考图不能超过 20MB");
    return false;
  }
  return true;
}

function useDialogA11y(onClose, busy) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  closeRef.current = onClose;
  busyRef.current = busy;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const previousFocus = document.activeElement;
    const focusFrame = window.requestAnimationFrame(() => {
      const target = dialog.querySelector("[data-dialog-initial]") || dialog.querySelector(DIALOG_FOCUSABLE) || dialog;
      target.focus({ preventScroll: true });
    });
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        if (!busyRef.current) {
          event.preventDefault();
          closeRef.current?.();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...dialog.querySelectorAll(DIALOG_FOCUSABLE)].filter((element) => !element.hidden && element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    dialog.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      dialog.removeEventListener("keydown", handleKeyDown);
      const restoreTarget = previousFocus instanceof HTMLElement && previousFocus.isConnected
        ? previousFocus
        : document.querySelector("[data-dialog-fallback]");
      if (restoreTarget instanceof HTMLElement) restoreTarget.focus({ preventScroll: true });
    };
  }, []);

  return {
    dialogRef,
    requestClose: () => {
      if (!busyRef.current) closeRef.current?.();
    },
  };
}

const BUILT_IN_CHARACTER_SOURCES = Object.freeze({
  "catalog-presenter-f": "/assets/characters/lin-lan-ecommerce-presenter.png",
  "catalog-geo-m": "/assets/characters/zhou-yu-geo-ai-presenter.png",
  "catalog-warm-f": "/assets/characters/xu-qinghe-warm-narrator.png",
  "catalog-casual-f": "/assets/characters/su-wan-casual-presenter.png",
  "catalog-brand-m": "/assets/characters/gu-heng-brand-business.png",
  "catalog-lifestyle-f": "/assets/characters/qiao-zhixia-lifestyle-demo.png",
  "catalog-sport-m": "/assets/characters/lu-cheng-sport-presenter.png",
  "catalog-craftsman-m": "/assets/characters/chen-mu-craftsman-presenter.png",
});

export function getStandardCharacterSource(character) {
  const relativePath = BUILT_IN_CHARACTER_SOURCES[character?.builtinKey];
  return relativePath ? `${import.meta.env.BASE_URL}${relativePath.replace(/^\//, "")}` : "";
}

function builtInCharacterSource(character) {
  return getStandardCharacterSource(character);
}

function mergeStandardCharacters(items = [], includeSystem = true) {
  if (!includeSystem) return items;
  // The API keeps its three legacy seed rows for backwards compatibility with
  // existing records. They are deliberately hidden from this redesigned
  // catalogue and replaced by the eight focused studio directions below.
  const legacyIds = new Set(["system-character-urban", "system-character-sport", "system-character-digital"]);
  const userItems = items.filter((item) => !legacyIds.has(item.id));
  const byId = new Map(userItems.map((item) => [item.id, item]));
  return STANDARD_CHARACTER_CATALOG.map((standard) => {
    const existing = byId.get(standard.id);
    return {
      ...standard,
      ...existing,
      metadata: { ...standard.metadata, ...(existing?.metadata || {}) },
      isSystem: true,
      status: "ready",
      builtinKey: standard.builtinKey,
    };
  })
    .concat(userItems.filter((item) => !STANDARD_CHARACTER_CATALOG.some((standard) => standard.id === item.id)));
}

function useLibraryMedia(item, type) {
  const builtInSource = type === "character" ? builtInCharacterSource(item) : "";
  const localSource = item?.mediaPath ? apiUrl(item.mediaPath) : "";
  return useMediaUrl(localSource || builtInSource, Boolean(localSource));
}

function MaterialMediaView({ material, detail = false, source }) {
  if (!source) return <div className="collection-media-placeholder"><LoaderCircle className={material.status === "pending" ? "rotating" : ""}/><span>{material.status === "failed" ? "文件上传未完成" : "正在准备素材"}</span></div>;
  if (material.kind === "video") return <video className={detail ? "detail" : ""} src={source} controls={detail} muted={!detail} preload="metadata"/>;
  return <img src={source} alt={material.title || "素材预览"}/>;
}

function MaterialMedia({ material, detail = false }) {
  const source = useLibraryMedia(material, "material");
  return <MaterialMediaView material={material} detail={detail} source={source}/>;
}

function CharacterMediaView({ character, detail = false, source }) {
  if (source) return <img className={detail ? "detail" : ""} src={source} alt={character.name || "角色预览"}/>;
  if (character?.isSystem) return <div className={`character-studio-placeholder ${detail ? "detail" : ""}`} aria-label={`${character.direction || character.name || "标准人物"}全身浅灰棚拍参考图`}><span><UserRound/></span><b>{character.direction || character.name || "标准人物"}</b><small>全身 · 浅灰棚拍参考图</small></div>;
  if (character?.metadata?.generationType === "ai-reference" && character.status === "pending") return <div className="character-generation-placeholder"><LoaderCircle className="rotating"/><b>正在生成参考图</b><small>完成后会自动更新此角色</small></div>;
  if (character?.metadata?.generationType === "ai-reference" && character.status === "failed") return <div className="character-generation-placeholder failed"><TriangleAlert/><b>参考图生成失败</b><small>可进入详情重新上传</small></div>;
  const initials = (character?.name || "角色").slice(0, 2);
  return <div className="character-fallback" aria-label={`${character?.name || "角色"}暂无参考图`}><Users/><b>{initials}</b><small>暂无参考图</small></div>;
}

function CharacterMedia({ character, detail = false }) {
  const source = useLibraryMedia(character, "character");
  return <CharacterMediaView character={character} detail={detail} source={source}/>;
}

function StatusBadge({ status }) {
  const ready = status === "ready";
  return <span className={`collection-status ${ready ? "ready" : status || "pending"}`}>{ready ? <CircleCheck/> : <LoaderCircle className={status === "pending" ? "rotating" : ""}/>} {ready ? "可使用" : status === "failed" ? "需重试" : "处理中"}</span>;
}

function MaterialCard({ material, onOpen }) {
  return <button type="button" className="collection-card material-card" onClick={() => onOpen(material)}>
    <div className="collection-card-preview"><MaterialMedia material={material}/><StatusBadge status={material.status}/><span className="collection-kind-mark">{material.kind === "video" ? <Film/> : <ImageIcon/>}{material.kind === "video" ? "视频" : "图像"}</span></div>
    <div className="collection-card-copy"><b>{material.title || material.originalName || "未命名素材"}</b><RecordSourceBadge record={material}/><span>{material.description || "可复用的图像与视频素材"}</span><footer><small>{material.kind === "video" ? "视频素材" : "图像素材"}</small><time>{formatTime(material.createdAt)}</time></footer></div>
  </button>;
}

function CharacterCard({ character, onOpen }) {
  return <button type="button" className="collection-card character-card" onClick={() => onOpen(character)}>
    <div className="collection-card-preview"><CharacterMedia character={character}/><span className={`character-scope ${character.isSystem ? "system" : "mine"}`}>{character.isSystem ? "默认角色" : "共享角色"}</span></div>
    <div className="collection-card-copy"><div className="character-card-title"><b>{character.name || "未命名角色"}</b><span title={character.category || "未分类"}>{character.category || "未分类"}</span></div><span>{character.description || "尚未填写角色设定"}</span>{!character.isSystem && <RecordSourceBadge record={character}/>}</div>
  </button>;
}

function MaterialDetail({ material, editable, onClose, onSaved, onDeleted, notify }) {
  const [title, setTitle] = useState(material.title || "");
  const [description, setDescription] = useState([material.description, (material.tags || []).join("，")].filter(Boolean).join("\n"));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const retryInput = useRef(null);
  const source = useLibraryMedia(material, "material");
  const busy = saving || deleting || uploadingMedia;
  const { dialogRef, requestClose } = useDialogA11y(onClose, busy);

  async function save() {
    if (!editable) return;
    setSaving(true);
    try {
      const payload = await apiRequest(`/api/materials/${encodeURIComponent(material.id)}`, {
        method: "PUT",
        body: JSON.stringify({ title: title.trim(), description: description.trim(), tags: [] }),
      });
      onSaved(normalizeEntity(payload, "material"));
      notify("素材信息已保存");
    } catch (error) { notify(error.message); } finally { setSaving(false); }
  }

  async function remove({ deleteLocalFiles }) {
    setDeleting(true);
    try {
      await apiRequest(`/api/materials/${encodeURIComponent(material.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      onDeleted(material);
      notify("素材记录已删除，账单与审计保留，不自动退款");
    } finally { setDeleting(false); }
  }

  async function retryMedia(file) {
    if (!editable || !validateMaterialFile(file, notify) || uploadingMedia) return;
    setUploadingMedia(true);
    try {
      const payload = await apiRequest(`/api/materials/${encodeURIComponent(material.id)}/media`, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream", "X-Upload-Name": encodeURIComponent(file.name), "X-Upload-Size": String(file.size) },
        body: file,
      });
      onSaved(normalizeEntity(payload, "material"));
      notify("素材文件已重新上传");
    } catch (error) {
      notify(`素材文件上传失败：${error.message}`);
    } finally {
      setUploadingMedia(false);
      if (retryInput.current) retryInput.current.value = "";
    }
  }

  const needsMediaRetry = editable && (material.status !== "ready" || !material.mediaPath);
  return <><div className="collection-detail-backdrop" onMouseDown={requestClose}><section ref={dialogRef} className="collection-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="material-detail-title" tabIndex="-1" onMouseDown={(event) => event.stopPropagation()}>
    <div className="collection-detail-media material-detail-media"><div><MaterialMediaView material={material} detail source={source}/>{source && !needsMediaRetry && <a href={source} download={material.originalName || `${material.title || "material"}.${material.kind === "video" ? "mp4" : "png"}`} aria-label="下载素材" title="下载原始文件"><Download/></a>}{needsMediaRetry && <><button type="button" className="collection-media-retry" onClick={() => retryInput.current?.click()} disabled={busy}>{uploadingMedia ? <LoaderCircle className="rotating"/> : <Upload/>}{uploadingMedia ? "正在重传" : "重新选择文件"}</button><input ref={retryInput} className="sr-only" type="file" accept={MATERIAL_ACCEPT} aria-label="选择需要重新上传的素材文件" tabIndex="-1" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; retryMedia(file); }}/></>}</div></div>
    <aside className="collection-detail-info"><header><div><h2 id="material-detail-title">素材详情</h2><p>{material.kind === "video" ? "视频素材" : "图像素材"}</p><RecordSourceBadge record={material} link/></div><button type="button" aria-label="关闭素材详情" onClick={requestClose} disabled={busy}><X/></button></header>
      <div className={`collection-editor ${editable ? "" : "readonly"}`}><label><span>素材名称</span><input data-dialog-initial value={title} maxLength="120" readOnly={!editable} disabled={busy} onChange={(event) => setTitle(event.target.value)}/></label><label><span>素材描述</span><textarea value={description} maxLength="800" placeholder="记录用途、视觉特征、适用场景或使用限制" readOnly={!editable} disabled={busy} onChange={(event) => setDescription(event.target.value)}/></label></div>
      <dl className="collection-facts"><div><dt>文件大小</dt><dd>{formatBytes(material.byteSize)}</dd></div><div><dt>建立时间</dt><dd>{formatTime(material.createdAt)}</dd></div><div><dt>存储状态</dt><dd>{material.status === "ready" ? "本地原文件" : "待完成"}</dd></div><div><dt>来源</dt><dd>{material.sourceLabel || "历史来源待确认"}</dd></div></dl>
      {editable ? <div className="collection-detail-primary"><button type="button" className="save" onClick={save} disabled={busy || !title.trim()}>{saving ? <LoaderCircle className="rotating"/> : <Save/>}{saving ? "正在保存" : "保存素材信息"}</button><button type="button" className="delete" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2/>删除素材</button></div> : <div className="system-character-note"><Check/>工作台素材共享使用。</div>}
    </aside>
  </section></div><RecordDeleteDialog open={confirmDelete} type="material" recordId={material.id} title={material.title || material.originalName || "当前素材"} onClose={() => setConfirmDelete(false)} onConfirm={remove}/></>;
}

function CharacterDetail({ character, onClose, onSaved, onDeleted, notify }) {
  const editable = !character.isSystem;
  const [name, setName] = useState(character.name || "");
  const [category, setCategory] = useState(character.category || "其他");
  const [description, setDescription] = useState([character.description, (character.tags || []).join("，")].filter(Boolean).join("\n"));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const retryInput = useRef(null);
  const source = useLibraryMedia(character, "character");
  const busy = saving || deleting || uploadingMedia;
  const { dialogRef, requestClose } = useDialogA11y(onClose, busy);

  async function save() {
    if (!editable) return;
    setSaving(true);
    try {
      const payload = await apiRequest(`/api/characters/${encodeURIComponent(character.id)}`, {
        method: "PUT",
        body: JSON.stringify({ name: name.trim(), category, description: description.trim(), tags: [] }),
      });
      onSaved(normalizeEntity(payload, "character"));
      notify("角色设定已保存");
    } catch (error) { notify(error.message); } finally { setSaving(false); }
  }

  async function remove({ deleteLocalFiles }) {
    setDeleting(true);
    try {
      await apiRequest(`/api/characters/${encodeURIComponent(character.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      onDeleted(character);
      notify("自建角色记录已删除，账单与审计保留，不自动退款");
    } finally { setDeleting(false); }
  }

  async function retryMedia(file) {
    if (!validateCharacterFile(file, notify) || uploadingMedia || !editable) return;
    setUploadingMedia(true);
    try {
      const payload = await apiRequest(`/api/characters/${encodeURIComponent(character.id)}/media`, {
        method: "PUT",
        headers: { "Content-Type": file.type || "image/png", "X-Upload-Name": encodeURIComponent(file.name), "X-Upload-Size": String(file.size) },
        body: file,
      });
      onSaved(normalizeEntity(payload, "character"));
      notify("角色参考图已重新上传");
    } catch (error) {
      notify(`角色参考图上传失败：${error.message}`);
    } finally {
      setUploadingMedia(false);
      if (retryInput.current) retryInput.current.value = "";
    }
  }

  const isGeneratingReference = character.metadata?.generationType === "ai-reference";
  const needsMediaRetry = editable
    && (!isGeneratingReference || character.status === "failed")
    && (character.status !== "ready" || !character.mediaPath);
  return <><div className="collection-detail-backdrop" onMouseDown={requestClose}><section ref={dialogRef} className="collection-detail-dialog character-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="character-detail-title" tabIndex="-1" onMouseDown={(event) => event.stopPropagation()}>
    <div className="collection-detail-media character-detail-media"><div><CharacterMediaView character={character} detail source={source}/>{needsMediaRetry && <><button type="button" className="collection-media-retry" onClick={() => retryInput.current?.click()} disabled={busy}>{uploadingMedia ? <LoaderCircle className="rotating"/> : <Upload/>}{uploadingMedia ? "正在重传" : "重新选择参考图"}</button><input ref={retryInput} className="sr-only" type="file" accept={CHARACTER_ACCEPT} aria-label="选择需要重新上传的角色参考图" tabIndex="-1" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; retryMedia(file); }}/></>}</div></div>
    <aside className="collection-detail-info"><header><div><h2 id="character-detail-title">角色详情</h2><p>{character.isSystem ? "默认角色 · 可直接使用" : "共享角色 · 可编辑"}</p><RecordSourceBadge record={character} link/></div><button type="button" aria-label="关闭角色详情" onClick={requestClose} disabled={busy}><X/></button></header>
      <div className={`collection-editor ${editable ? "" : "readonly"}`}><label><span>角色名称</span><input data-dialog-initial value={name} readOnly={!editable} disabled={busy} maxLength="80" onChange={(event) => setName(event.target.value)}/></label><label><span>角色类型</span><TypeSelect value={category} onChange={setCategory} options={CHARACTER_TYPES} disabled={!editable || busy} ariaLabel="角色类型"/></label><label><span>角色设定</span><textarea value={description} readOnly={!editable} disabled={busy} maxLength="1200" placeholder="描述外观、气质、服装、镜头风格和适用场景" onChange={(event) => setDescription(event.target.value)}/></label></div>
      <dl className="collection-facts"><div><dt>角色范围</dt><dd>{character.isSystem ? "系统默认" : "工作台共享"}</dd></div><div><dt>参考图</dt><dd>{character.isSystem || builtInCharacterSource(character) || character.mediaPath ? "1 张" : "暂无"}</dd></div><div><dt>创建时间</dt><dd>{character.isSystem ? "系统预置" : formatTime(character.createdAt)}</dd></div><div><dt>编辑权限</dt><dd>{editable ? "可编辑" : "系统预设"}</dd></div></dl>
      {editable ? <div className="collection-detail-primary"><button type="button" className="save" onClick={save} disabled={busy || !name.trim()}>{saving ? <LoaderCircle className="rotating"/> : <Save/>}{saving ? "正在保存" : "保存角色设定"}</button><button type="button" className="delete" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2/>删除角色</button></div> : <div className="system-character-note"><Check/>{character.isSystem ? "默认角色会保持统一设定，需要自定义时可上传新角色。" : "工作台自建角色共享使用。"}</div>}
    </aside>
  </section></div><RecordDeleteDialog open={confirmDelete} type="character" recordId={character.id} title={character.name || "当前角色"} onClose={() => setConfirmDelete(false)} onConfirm={remove}/></>;
}

function LibraryCreateDialog({ initialFile = null, character = false, onClose, onCreated, notify }) {
  const [file, setFile] = useState(initialFile);
  const [name, setName] = useState(initialFile ? withoutExtension(initialFile.name) : "");
  const [category, setCategory] = useState("真人模特");
  const [description, setDescription] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRecord = useRef(null);
  const input = useRef(null);
  const { dialogRef, requestClose } = useDialogA11y(onClose, busy);
  const noun = character ? "角色" : "素材";
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  function chooseFile(nextFile) {
    if (!(character ? validateCharacterFile(nextFile, notify) : validateMaterialFile(nextFile, notify))) return;
    setFile(nextFile);
    if (!name.trim()) setName(withoutExtension(nextFile.name));
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || !file || !name.trim()) return;
    setBusy(true);
    const endpoint = character ? "/api/characters" : "/api/materials";
    const entity = character ? "character" : "material";
    const details = { ...(character ? { name: name.trim(), category } : { title: name.trim(), kind: file.type.startsWith("video/") ? "video" : "image" }), description: description.trim(), tags: [], originalName: file.name };
    try {
      const existing = pendingRecord.current;
      const payload = await apiRequest(existing ? `${endpoint}/${encodeURIComponent(existing.id)}` : endpoint, { method: existing ? "PUT" : "POST", body: JSON.stringify(details) });
      const created = normalizeEntity(payload, entity);
      pendingRecord.current = created;
      const uploaded = await apiRequest(`${endpoint}/${encodeURIComponent(created.id)}/media`, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream", "X-Upload-Name": encodeURIComponent(file.name), "X-Upload-Size": String(file.size) }, body: file });
      onCreated(normalizeEntity(uploaded, entity));
      notify(`${noun}已保存`);
    } catch (error) { notify(`保存失败：${error.message}。可点击保存重试。`); }
    finally { setBusy(false); }
  }
  return <div className="collection-detail-backdrop" onMouseDown={requestClose}>
    <form ref={dialogRef} className="collection-detail-dialog library-create-dialog" role="dialog" aria-modal="true" aria-labelledby="library-create-title" tabIndex="-1" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
      <div className="library-draft-media">
        {preview ? <>{file.type.startsWith("video/") ? <video src={preview} controls/> : <img src={preview} alt={`待保存${noun}预览`}/>}<button type="button" className="library-replace-file" disabled={busy} onClick={() => input.current?.click()}><Upload/>更换文件</button></> : <button type="button" data-dialog-initial className="library-draft-upload" disabled={busy} onClick={() => input.current?.click()}><Upload/><b>上传{character ? "角色参考图" : "素材"}</b><span>{character ? "JPG、PNG 或 WebP · 最大 20MB" : "图像或视频 · 最大 250MB"}</span></button>}
        <input ref={input} className="sr-only" type="file" accept={character ? CHARACTER_ACCEPT : MATERIAL_ACCEPT} aria-label={`选择${noun}文件`} disabled={busy} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; chooseFile(next); }}/>
      </div>
      <aside className="collection-detail-info">
        <header><div><h2 id="library-create-title">{file ? `${noun}详情` : `新建${noun}`}</h2><p>{file ? file.name : "选择文件后完善信息"}</p></div><button type="button" aria-label="关闭创建窗口" onClick={requestClose} disabled={busy}><X/></button></header>
        <div className="collection-editor">
          <label><span>{noun}名称</span><input value={name} maxLength={character ? 80 : 120} disabled={busy} placeholder={`填写${noun}名称`} onChange={(event) => setName(event.target.value)}/></label>
          {character && <label><span>角色类型</span><TypeSelect value={category} onChange={setCategory} options={CHARACTER_TYPES} disabled={busy} ariaLabel="角色类型"/></label>}
          <label><span>{character ? "角色设定" : "素材描述"}</span><textarea value={description} maxLength={character ? 1200 : 800} disabled={busy} placeholder={character ? "描述外观、气质、服装、人物特征及适用场景" : "描述内容、视觉特征、用途及适用场景"} onChange={(event) => setDescription(event.target.value)}/></label>
        </div>
        <div className="library-draft-actions"><button type="button" onClick={requestClose} disabled={busy}>取消</button><button type="submit" className="save" disabled={busy || !file || !name.trim()}>{busy ? <LoaderCircle className="rotating"/> : <Save/>}{busy ? "正在保存" : `保存${noun}信息`}</button></div>
      </aside>
    </form>
  </div>;
function CharacterCreateDialog(props) {
  return <LibraryCreateDialog {...props} character/>;
}

}
  const [draftFile, setDraftFile] = useState(null);

export function MaterialLibrary({ currentUser, notify }) {
  const [materials, setMaterials] = useState([]);
  const [materialFacets, setMaterialFacets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState("all");
  const [sourceScope, setSourceScope] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [uploading, setUploading] = useState(false);
  const input = useRef(null);
  const requestSequence = useRef(0);

  async function refresh(sequence = requestSequence.current + 1) {
    requestSequence.current = sequence;
    const filteredPath = listPath("/api/materials", { kind, sourceScope, q: query, limit: 500 });
    const facetPath = listPath("/api/materials", { limit: 500 });
    try {
      const filteredRequest = apiRequest(filteredPath);
      const facetRequest = filteredPath === facetPath ? filteredRequest : apiRequest(facetPath);
      const [payload, facets] = await Promise.all([filteredRequest, facetRequest]);
      if (requestSequence.current !== sequence) return;
      setMaterials(payload.materials || []);
      setMaterialFacets(facets.materials || []);
    } catch (error) {
      if (requestSequence.current === sequence) notify(error.message);
    } finally {
      if (requestSequence.current === sequence) setLoading(false);
    }
  }
  useEffect(() => {
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    setLoading(true);
    const timer = window.setTimeout(() => refresh(sequence), query.trim() ? 260 : 0);
    return () => {
      window.clearTimeout(timer);
      if (requestSequence.current === sequence) requestSequence.current += 1;
    };
  }, [kind, sourceScope, query]);

  const visible = useMemo(() => materials.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (!matchesRecordSource(item, sourceScope)) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${item.title} ${item.description} ${(item.tags || []).join(" ")} ${item.originalName}`.toLowerCase().includes(needle);
  }), [materials, kind, sourceScope, query]);

  function upload(file) {
    if (!validateMaterialFile(file, notify)) return;
    setDraftFile(file);
  }

  function updateMaterial(updated) {
    requestSequence.current += 1;
    setMaterials((items) => items.map((item) => item.id === updated.id ? updated : item));
    setMaterialFacets((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
    setSelected(updated);
    setLoading(false);
  function finishMaterial(created) {
    requestSequence.current += 1;
    setMaterials((items) => [created, ...items.filter((item) => item.id !== created.id)]);
    setMaterialFacets((items) => [created, ...items.filter((item) => item.id !== created.id)]);
    setQuery(""); setKind("all"); setSourceScope("all"); setLoading(false); setDraftFile(null);
  }

  }
    {draftFile && <LibraryCreateDialog initialFile={draftFile} onClose={() => setDraftFile(null)} onCreated={finishMaterial} notify={notify}/>}

  return <section className="collection-library-shell">
    <header className="collection-library-toolbar"><div><span><Layers3/></span><div><h2>可复用素材</h2><p>收藏生成作品或上传本地图像、视频，用于后续生产任务。</p></div></div><div className="collection-toolbar-actions"><label><Search/><input data-dialog-fallback value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称、描述或标签" aria-label="搜索素材名称、描述或标签"/></label><button type="button" className="primary" onClick={() => input.current?.click()} disabled={uploading}>{uploading ? <LoaderCircle className="rotating"/> : <Upload/>}{uploading ? "正在上传" : "上传素材"}</button><input ref={input} className="sr-only" type="file" accept={MATERIAL_ACCEPT} aria-label="选择需要上传的素材文件" tabIndex="-1" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; upload(file); }}/></div></header>
    <div className="collection-filterbar"><nav aria-label="素材类型筛选">{[["all", "全部"], ["image", "图像"], ["video", "视频"]].map(([value, label]) => <button type="button" key={value} className={kind === value ? "active" : ""} onClick={() => setKind(value)}>{label}<span>{value === "all" ? materialFacets.length : materialFacets.filter((item) => item.kind === value).length}</span></button>)}</nav><RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser} library/></div>
    <div className="collection-library-content">{loading ? <div className="collection-empty"><LoaderCircle className="rotating"/><h3>正在读取素材库</h3></div> : visible.length ? <div className="collection-grid">{visible.map((material) => <MaterialCard key={material.id} material={material} onOpen={setSelected}/>)}</div> : <div className="collection-empty"><Layers3/><h3>这里还没有匹配的素材</h3><p>可以从图像生成作品一键加入，也可直接上传本地图像或视频。</p><button type="button" onClick={() => input.current?.click()} disabled={uploading}><Upload/>上传第一个素材</button></div>}</div>
    <footer className="collection-library-footer"><span><HardDrive/>统一管理媒体文件与作品来源</span><b>{visible.filter((item) => item.status === "ready").length}/{visible.length} 可使用</b></footer>
    {selected && <MaterialDetail key={selected.id} material={selected} editable notify={notify} onClose={() => setSelected(null)} onSaved={updateMaterial} onDeleted={(removed) => { requestSequence.current += 1; setMaterials((items) => items.filter((item) => item.id !== removed.id)); setMaterialFacets((items) => items.filter((item) => item.id !== removed.id)); setSelected(null); setLoading(false); }}/>}
  </section>;
}

export function CharacterLibrary({ currentUser, notify, openRecordRequest }) {
  const [characters, setCharacters] = useState([]);
  const [characterFacets, setCharacterFacets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState("all");
  const [sourceScope, setSourceScope] = useState("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const requestSequence = useRef(0);

  useRecordNavigation(openRecordRequest, async (id, { signal, isCurrent }) => {
    const payload = await apiRequest(`/api/characters/${encodeURIComponent(id)}`, { signal });
    requireNavigableRecord(payload.character || payload);
    if (isCurrent()) setSelected(normalizeEntity(payload, "character"));
  }, { busy: creating, notify });

  async function refresh(sequence = requestSequence.current + 1) {
    requestSequence.current = sequence;
    // Fetch the complete team-visible catalog once, then apply scope/category/search
    // locally so the built-in standard catalog can participate in the same filters.
    const catalogPath = listPath("/api/characters", { scope: "all", sourceScope, limit: 500 });
    try {
      const payload = await apiRequest(catalogPath);
      if (requestSequence.current !== sequence) return;
      const merged = mergeStandardCharacters(payload.characters || [], ["all", "builtin"].includes(sourceScope));
      setCharacters(merged);
      setCharacterFacets(merged);
    } catch (error) {
      if (requestSequence.current === sequence) notify(error.message);
    } finally {
      if (requestSequence.current === sequence) setLoading(false);
    }
  }
  useEffect(() => {
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    setLoading(true);
    const timer = window.setTimeout(() => refresh(sequence), query.trim() ? 260 : 0);
    return () => {
      window.clearTimeout(timer);
      if (requestSequence.current === sequence) requestSequence.current += 1;
    };
  }, [scope, category, query, sourceScope]);

  const categories = useMemo(() => [...new Set(characterFacets.map((item) => item.category).filter(Boolean))], [characterFacets]);
  const visible = useMemo(() => characters.filter((item) => {
    if (!matchesRecordSource(item, sourceScope)) return false;
    if (scope === "system" && !item.isSystem) return false;
    if (scope === "custom" && item.isSystem) return false;
    if (category !== "all" && item.category !== category) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${item.name} ${item.description} ${(item.tags || []).join(" ")} ${item.category}`.toLowerCase().includes(needle);
  }), [characters, scope, category, query, sourceScope]);

  function updateCharacter(updated) {
    requestSequence.current += 1;
    setCharacters((items) => items.map((item) => item.id === updated.id ? updated : item));
    setCharacterFacets((items) => [updated, ...items.filter((item) => item.id !== updated.id)]);
    setSelected(updated);
    setLoading(false);
  }

  return <section className="collection-library-shell character-library-shell">
    <header className="collection-library-toolbar"><div><span><Users/></span><div><h2>角色资料</h2><p>管理默认角色和自建人物，留存参考图、设定和稳定特征。</p></div></div><div className="collection-toolbar-actions"><label><Search/><input data-dialog-fallback value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索角色、设定或标签" aria-label="搜索角色、设定或标签"/></label><button type="button" className="primary" onClick={() => setCreating(true)}><UserPlus/>新建角色</button></div></header>
    <div className="collection-filterbar"><nav aria-label="角色范围筛选">{[["all", "全部角色"], ["system", "默认角色"], ["custom", "自建角色"]].map(([value, label]) => <button type="button" key={value} className={scope === value ? "active" : ""} onClick={() => setScope(value)}>{label}<span>{value === "all" ? characterFacets.length : characterFacets.filter((item) => value === "system" ? item.isSystem : !item.isSystem).length}</span></button>)}</nav><div className="record-library-filters"><RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser} library/><div className="collection-type-filter"><Tag/><span>类型</span><TypeSelect value={category} onChange={setCategory} options={[{ value: "all", label: "全部类型" }, ...categories.map((item) => ({ value: item, label: item }))]} ariaLabel="筛选角色类型"/></div></div></div>
    <div className="collection-library-content">{loading ? <div className="collection-empty"><LoaderCircle className="rotating"/><h3>正在读取角色库</h3></div> : visible.length ? <div className="collection-grid character-grid">{visible.map((character) => <CharacterCard key={character.id} character={character} currentUser={currentUser} onOpen={setSelected}/>)}</div> : <div className="collection-empty"><Users/><h3>这里还没有匹配的角色</h3><p>上传一张主参考图，补充人物设定后即可用于后续生成。</p><button type="button" onClick={() => setCreating(true)}><UserPlus/>创建我的角色</button></div>}</div>
    <footer className="collection-library-footer"><span><CalendarDays/>默认角色只读，自建角色可编辑与删除</span><b>{characterFacets.filter((item) => !item.isSystem).length} 个自建角色</b></footer>
    {selected && <CharacterDetail key={selected.id} character={selected} currentUser={currentUser} notify={notify} onClose={() => setSelected(null)} onSaved={updateCharacter} onDeleted={(removed) => { requestSequence.current += 1; setCharacters((items) => items.filter((item) => item.id !== removed.id)); setCharacterFacets((items) => items.filter((item) => item.id !== removed.id)); setSelected(null); setLoading(false); }}/>}
    {creating && <CharacterCreateDialog notify={notify} onClose={() => setCreating(false)} onCreated={(created) => { requestSequence.current += 1; setCharacters((items) => [created, ...items.filter((item) => item.id !== created.id)]); setCharacterFacets((items) => [created, ...items.filter((item) => item.id !== created.id)]); setScope("custom"); setSourceScope("all"); setCategory(created.category || "all"); setQuery(""); setCreating(false); setSelected(created); setLoading(false); }}/>}
  </section>;
}
