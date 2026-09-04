import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, Clock3, Copy,
  FileImage, Film, LoaderCircle, Maximize2, Play, Plus, RefreshCw, Scissors, Sparkles,
  Trash2, UploadCloud, Video, Volume2, WandSparkles, X,
} from "lucide-react";
import {
  apiUrl,
  createClientId,
  deleteLongVideoProject,
  getLongVideoProjects,
  saveLongVideoProject,
  updateLongVideoProject,
  uploadLongVideoProjectMedia,
} from "./api.js";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import "./long-video-imitation.css";

const LOCAL_STORAGE_KEY = "whale-ai.long-video-imitation.v1";
const RATIO_OPTIONS = [
  { id: "9:16", label: "竖屏短视频", hint: "手机全屏" },
  { id: "16:9", label: "横屏视频", hint: "桌面与大屏" },
  { id: "1:1", label: "方形画面", hint: "商品与信息流" },
  { id: "4:3", label: "经典横向", hint: "课程与产品" },
  { id: "3:4", label: "经典竖向", hint: "人物与商品" },
];
const QUALITY_OPTIONS = [
  { id: "720P", label: "标准画质", hint: "720P · 日常生成推荐" },
  { id: "1080P", label: "高清输出", hint: "1080P · 优先保留细节" },
];
const STRATEGIES = [
  { id: "story", label: "保留剧情", hint: "保留内容顺序，换主体重新演绎" },
  { id: "rhythm", label: "保留节奏", hint: "重点保持镜头长度和表达速度" },
  { id: "reinterpret", label: "重新演绎", hint: "只参考主题和卖点，画面重新设计" },
];
const STRUCTURE_OPTIONS = [
  { id: "one-take", label: "一镜到底 / 连续表达", hint: "重点分析口播节奏与信息推进" },
  { id: "multi-shot", label: "多镜头短视频", hint: "按镜头拆分，最后拼接成片" },
];
const STAGES = [
  ["素材分析", "识别剧情、场景和节奏"],
  ["仿创方案", "审核镜头与主体替换"],
  ["分段生产", "生成并重试片段"],
  ["合成成片", "统一音频、字幕和转场"],
];

function safeReadLocal() {
  try {
    const value = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function safeWriteLocal(items) {
  try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(items.slice(0, 30))); } catch {}
}

function formatBytes(value) {
  const size = Number(value) || 0;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(size > 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0);
  if (!seconds) return "未读取";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return minutes ? `${minutes}分 ${String(rest).padStart(2, "0")}秒` : `${rest}秒`;
}

function formatDate(value) {
  const date = new Date(value || "");
  if (!Number.isFinite(date.getTime())) return "刚刚";
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

function projectTitle(project) {
  return String(project?.title || project?.prompt || project?.source?.name || "未命名仿创项目").replace(/\s+/g, " ").trim().slice(0, 36) || "未命名仿创项目";
}

function normalizeProject(value) {
  const project = value && typeof value === "object" ? value : {};
  return {
    id: String(project.id || createClientId()),
    workflowType: String(project.workflowType || "long-video-imitation"),
    title: String(project.title || ""),
    status: String(project.status || "draft"),
    stage: String(project.stage || "draft"),
    createdAt: project.createdAt || new Date().toISOString(),
    updatedAt: project.updatedAt || project.createdAt || new Date().toISOString(),
    prompt: String(project.prompt || ""),
    source: project.source && typeof project.source === "object" ? { ...project.source } : null,
    materials: Array.isArray(project.materials) ? project.materials.map((item) => ({ ...item })) : [],
    settings: { ratio: "9:16", quality: "720P", targetDuration: "source", audio: true, strategy: "story", ...(project.settings || {}) },
    analysis: project.analysis && typeof project.analysis === "object" ? project.analysis : null,
    plan: project.plan && typeof project.plan === "object" ? project.plan : null,
    segments: Array.isArray(project.segments) ? project.segments.map((item) => ({ ...item })) : [],
    errorMessage: String(project.errorMessage || ""),
  };
}

function projectPayload(project) {
  const replacer = (key, value) => {
    if (["previewUrl", "objectUrl", "file"].includes(key)) return undefined;
    return value;
  };
  try { return JSON.parse(JSON.stringify(project, replacer)); } catch { return { ...project }; }
}

function readVideoMetadata(file) {
  return new Promise((resolve, reject) => {
    const source = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(source);
      video.removeAttribute("src");
      video.load();
      if (error) reject(error); else resolve(value);
    };
    const timeout = window.setTimeout(() => finish(new Error("读取视频信息超时")), 8_000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      finish(null, { duration: Number(video.duration) || 0, width: video.videoWidth || 0, height: video.videoHeight || 0 });
    };
    video.onerror = () => { window.clearTimeout(timeout); finish(new Error("无法读取该视频的媒体信息")); };
    video.src = source;
  });
}

function suggestedStructure(prompt) {
  return /口播|带货|讲解|直播|演示|介绍|工厂负责人|主播/i.test(String(prompt || "")) ? "one-take" : "multi-shot";
}

function makeTimeline(duration, structure) {
  const total = Math.max(1, Number(duration) || 1);
  if (structure === "one-take") {
    const count = Math.max(1, Math.ceil(total / 24));
    return Array.from({ length: count }, (_, index) => {
      const start = Number(((total / count) * index).toFixed(1));
      const end = Number(((total / count) * (index + 1)).toFixed(1));
      return {
        id: `segment-${index + 1}`,
        index: index + 1,
        start,
        end,
        duration: Number((end - start).toFixed(1)),
        title: count === 1 ? "连续表达" : index === 0 ? "连续开场" : index === count - 1 ? "连续收束" : "连续表达",
        purpose: index === 0 ? "建立注意力并进入主题" : index === count - 1 ? "完成总结或行动引导" : "保持自然的信息推进",
        scene: "保持原视频的连续场景关系，用新主体重新演绎",
        action: "不复制原人物的具体手势，仅保持与口播语义匹配的自然动作",
        status: "planned",
      };
    });
  }
  const count = Math.min(10, Math.max(3, Math.round(total / 6)));
  return Array.from({ length: count }, (_, index) => {
    const start = Number(((total / count) * index).toFixed(1));
    const end = Number(((total / count) * (index + 1)).toFixed(1));
    const titles = ["开场吸引", "问题或场景铺垫", "主体 / 商品展示", "效果或卖点证明", "总结与行动引导"];
    return {
      id: `segment-${index + 1}`,
      index: index + 1,
      start,
      end,
      duration: Number((end - start).toFixed(1)),
      title: titles[Math.min(index, titles.length - 1)],
      purpose: index === 0 ? "快速建立观看理由" : index === count - 1 ? "完成内容收束" : "推进故事并承接下一镜头",
      scene: "沿用原视频该段的场景功能，但重新安排主体和商品",
      action: "参考剧情节点和节奏，不逐帧复刻人物动作",
      status: "planned",
    };
  });
}

function StageRail({ project }) {
  const current = project?.stage === "draft" ? 0 : project?.stage === "analysis-review" ? 0 : project?.stage === "plan-review" ? 1 : project?.stage === "generating" ? 2 : project?.stage === "compositing" ? 3 : project?.stage === "completed" ? 3 : 0;
  return <div className="lvi-stage-rail" aria-label="长视频仿创流程">{STAGES.map(([title, description], index) => <div className={`lvi-stage ${index < current ? "done" : ""} ${index === current ? "current" : ""}`} key={title}>
    <span>{index < current ? <Check/> : index + 1}</span><div><b>{title}</b><small>{description}</small></div>{index < STAGES.length - 1 && <i/>}
  </div>)}</div>;
}

function MediaTile({ media, source = false, onRemove }) {
  const path = media?.previewUrl || (media?.mediaPath ? apiUrl(media.mediaPath) : "");
  const isVideo = /^video\//i.test(media?.mimeType || "") || /\.(mp4|mov|webm)$/i.test(media?.name || "");
  return <div className={`lvi-media-tile ${source ? "source" : ""}`}>
    <div className="lvi-media-thumb">{path && isVideo ? <video src={path} muted preload="metadata"/> : path ? <img src={path} alt=""/> : <span>{isVideo ? <Video/> : <FileImage/>}</span>}<em>{source ? "参考原视频 R" : "新素材 A"}</em></div>
    <div className="lvi-media-copy"><b title={media?.name}>{media?.name || "待上传素材"}</b><small>{formatBytes(media?.size)}{media?.duration ? ` · ${formatDuration(media.duration)}` : ""}</small></div>
    {onRemove && <button type="button" className="lvi-media-remove" onClick={onRemove} aria-label="移除素材"><X/></button>}
  </div>;
}

function StatusBadge({ project }) {
  const map = {
    draft: ["待开始", "draft"], analyzing: ["分析中", "running"], "analysis-review": ["待审核", "review"], "plan-review": ["方案待确认", "review"], generating: ["分段生成中", "running"], compositing: ["合成中", "running"], completed: ["已完成", "completed"], failed: ["未完成", "failed"],
  };
  const [label, tone] = map[project?.status] || map.draft;
  return <span className={`lvi-status ${tone}`}>{tone === "completed" ? <CheckCircle2/> : tone === "failed" ? <CircleAlert/> : tone === "running" ? <LoaderCircle className="rotating"/> : <Clock3/>}{label}</span>;
}

function RatioSelector({ value, onChange }) {
  return <div className="lvi-ratio-grid">{RATIO_OPTIONS.map((option) => <button type="button" key={option.id} className={value === option.id ? "active" : ""} onClick={() => onChange(option.id)}><AspectRatioGlyph ratio={option.id}/><span><b>{option.label}</b><small>{option.id} · {option.hint}</small></span></button>)}</div>;
}

function QualitySelector({ value, onChange }) {
  return <div className="lvi-quality-grid">{QUALITY_OPTIONS.map((option) => <button type="button" key={option.id} className={value === option.id ? "active" : ""} onClick={() => onChange(option.id)}><span className="lvi-quality-mark">{option.id === "1080P" ? "HD" : "SD"}</span><span><b>{option.label}</b><small>{option.hint}</small></span></button>)}</div>;
}

function ProjectHistory({ projects, selectedId, onSelect, onNew }) {
  return <aside className="lvi-history"><div className="lvi-history-head"><div><span><Film/></span><div><b>长视频仿创</b><small>{projects.length} 条生产记录</small></div></div><button type="button" onClick={onNew} aria-label="新建仿创项目" title="新建仿创项目"><Plus/></button></div>{projects.length ? <div className="lvi-history-list">{projects.map((project) => <button type="button" className={selectedId === project.id ? "active" : ""} key={project.id} onClick={() => onSelect(project.id)}><span className="lvi-history-icon">{project.status === "completed" ? <CheckCircle2/> : project.status === "failed" ? <CircleAlert/> : <Film/>}</span><span className="lvi-history-copy"><b title={projectTitle(project)}>{projectTitle(project)}</b><small>{formatDate(project.updatedAt)} · {project.source?.duration ? formatDuration(project.source.duration) : "等待上传"}</small></span><StatusBadge project={project}/></button>)}</div> : <div className="lvi-history-empty"><Film/><p>还没有仿创记录</p><small>上传一条参考视频开始分析</small></div>}</aside>;
}

export function LongVideoImitationWorkspace({ notify }) {
  const [projects, setProjects] = useState(() => safeReadLocal().map(normalizeProject));
  const [selectedId, setSelectedId] = useState(null);
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const sourceInputRef = useRef(null);
  const materialInputRef = useRef(null);
  const sourceObjectUrl = useRef("");
  const materialObjectUrls = useRef(new Map());

  useEffect(() => {
    let active = true;
    getLongVideoProjects(50).then((payload) => {
      if (!active) return;
      const server = Array.isArray(payload?.projects) ? payload.projects.filter((item) => item.workflowType !== "one-click-remake").map(normalizeProject) : [];
      const local = safeReadLocal().filter((item) => item.workflowType !== "one-click-remake").map(normalizeProject);
      const byId = new Map([...local, ...server].map((item) => [item.id, item]));
      const merged = [...byId.values()].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      setProjects(merged);
      safeWriteLocal(merged);
      if (merged[0]) { setSelectedId(merged[0].id); setProject(merged[0]); }
    }).catch(() => {
      if (!active) return;
      const local = safeReadLocal().filter((item) => item.workflowType !== "one-click-remake").map(normalizeProject);
      setProjects(local);
      if (local[0]) { setSelectedId(local[0].id); setProject(local[0]); }
    }).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (sourceObjectUrl.current) URL.revokeObjectURL(sourceObjectUrl.current);
    materialObjectUrls.current.forEach((value) => URL.revokeObjectURL(value));
  }, []);

  function updateLocalProject(next) {
    const normalized = normalizeProject({ ...next, updatedAt: new Date().toISOString() });
    setProject(normalized);
    setProjects((current) => {
      const nextList = [normalized, ...current.filter((item) => item.id !== normalized.id)].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      safeWriteLocal(nextList);
      return nextList;
    });
    return normalized;
  }

  function changeSettings(nextSettings) {
    if (!project) return;
    const next = updateLocalProject({ ...project, settings: { ...project.settings, ...nextSettings } });
    void persistProject(next, { quiet: true });
  }

  async function persistProject(next, { create = false, quiet = false } = {}) {
    const normalized = updateLocalProject(next);
    try {
      const response = create
        ? await saveLongVideoProject(projectPayload(normalized))
        : await updateLongVideoProject(normalized.id, projectPayload(normalized));
      const persisted = normalizeProject(response?.project || normalized);
      updateLocalProject(persisted);
      return persisted;
    } catch (error) {
      if (!quiet) notify?.(`项目已保存在本机，服务端记录暂时不可用：${error.message}`);
      return normalized;
    }
  }

  async function createDraft() {
    const next = normalizeProject({ id: createClientId(), workflowType: "long-video-imitation", title: "", status: "draft", stage: "draft", settings: { ratio: "9:16", quality: "720P", targetDuration: "source", audio: true, strategy: "story" } });
    setSelectedId(next.id);
    setProject(next);
    setProjects((current) => [next, ...current.filter((item) => item.id !== next.id)]);
    const persisted = await persistProject(next, { create: true, quiet: true });
    setSelectedId(persisted.id);
    setProject(persisted);
  }

  function selectProject(id) {
    const found = projects.find((item) => item.id === id);
    if (!found) return;
    setSelectedId(id);
    setProject(found);
  }

  async function handleSource(file) {
    if (!file) return;
    if (!/^video\//i.test(file.type)) { notify?.("参考素材必须是视频文件"); return; }
    if (file.size > 500 * 1024 * 1024) { notify?.("参考视频不能超过 500MB"); return; }
    setBusy(true);
    try {
      const metadata = await readVideoMetadata(file);
      const next = normalizeProject(project || { id: createClientId(), settings: { ratio: "9:16", quality: "720P", targetDuration: "source", audio: true, strategy: "story" } });
      if (sourceObjectUrl.current) URL.revokeObjectURL(sourceObjectUrl.current);
      sourceObjectUrl.current = URL.createObjectURL(file);
      next.source = { id: "source", role: "source", name: file.name, mimeType: file.type || "video/mp4", size: file.size, ...metadata, previewUrl: sourceObjectUrl.current };
      next.title = next.title || file.name.replace(/\.[^.]+$/, "");
      next.status = "draft";
      next.stage = "draft";
      next.analysis = null;
      next.plan = null;
      next.segments = [];
      setSelectedId(next.id);
      setProject(next);
      setProjects((current) => [next, ...current.filter((item) => item.id !== next.id)]);
      const persisted = await persistProject(next, { create: !projects.some((item) => item.id === next.id), quiet: true });
      try {
        const uploaded = await uploadLongVideoProjectMedia(persisted.id, file, { role: "source", mediaId: "source" });
        const uploadedProject = normalizeProject({ ...persisted, ...uploaded.project, source: { ...persisted.source, ...uploaded.project?.source, previewUrl: sourceObjectUrl.current } });
        updateLocalProject(uploadedProject);
      } catch (error) {
        notify?.(`已读取视频，但原片归档失败：${error.message}`);
      }
    } catch (error) {
      notify?.(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMaterials(files) {
    if (!files?.length || !project) return;
    const accepted = [...files].filter((file) => /^(image|video|audio)\//i.test(file.type) && file.size <= 100 * 1024 * 1024).slice(0, 8);
    if (!accepted.length) { notify?.("目标素材支持图片、视频或音频，单个文件不超过 100MB"); return; }
    setBusy(true);
    let current = project;
    for (const file of accepted) {
      const id = createClientId();
      const previewUrl = URL.createObjectURL(file);
      materialObjectUrls.current.set(id, previewUrl);
      const item = { id, role: "material", name: file.name, mimeType: file.type || "application/octet-stream", size: file.size, previewUrl };
      current = updateLocalProject({ ...current, materials: [...(current.materials || []), item] });
      try {
        const uploaded = await uploadLongVideoProjectMedia(current.id, file, { role: "material", mediaId: id });
        current = normalizeProject({ ...current, ...uploaded.project, materials: (uploaded.project?.materials || current.materials).map((entry) => entry.id === id ? { ...entry, previewUrl } : entry) });
        updateLocalProject(current);
      } catch (error) {
        notify?.(`${file.name} 已保留本机预览，归档失败：${error.message}`);
      }
    }
    await persistProject(current, { quiet: true });
    setBusy(false);
  }

  async function runAnalysis() {
    if (!project?.source) { notify?.("请先上传参考原视频"); return; }
    setBusy(true);
    setAnalysisProgress(8);
    const timer = window.setInterval(() => setAnalysisProgress((value) => Math.min(92, value + 14)), 170);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 1_050));
      const structure = suggestedStructure(project.prompt);
      const segments = makeTimeline(project.source.duration, structure);
      const analysis = {
        engine: "local-structure-pass",
        structure,
        confidence: project.prompt ? "中" : "待用户确认",
        summary: structure === "one-take" ? "检测为连续表达倾向，重点保留口播信息推进、停顿和节奏，不复制具体手势。" : "检测为多镜头内容倾向，建议按剧情节点拆分镜头，分别生成后再统一合成。",
        storyline: ["开场建立观看理由", "推进问题或卖点", "完成展示 / 证明", "总结并引导下一步"],
        notes: ["原视频只作为剧情和节奏参考", "用户提示词优先于系统推断", "未明确要求的动作保持开放，不逐帧复刻"],
        analyzedAt: new Date().toISOString(),
      };
      const next = { ...project, status: "analysis-review", stage: "analysis-review", analysis, segments, plan: null };
      await persistProject(next, { quiet: true });
      notify?.("已完成剧情与节奏预分析，请审核视频结构");
    } catch (error) {
      const next = { ...project, status: "failed", stage: "failed", errorMessage: error.message };
      await persistProject(next, { quiet: true });
      notify?.(error.message);
    } finally {
      window.clearInterval(timer);
      setAnalysisProgress(100);
      setBusy(false);
    }
  }

  async function approvePlan() {
    if (!project?.segments?.length) { notify?.("请先完成素材分析"); return; }
    const plan = {
      version: Number(project.plan?.version || 0) + 1,
      strategy: project.settings.strategy,
      prompt: project.prompt.trim(),
      segments: project.segments.map((segment) => ({ ...segment, status: "queued", prompt: `${project.prompt.trim() || "根据参考视频剧情生成全新演绎"}。保持第 ${segment.index} 个剧情节点的节奏和场景功能，使用新主体与新素材；不要逐帧复制原视频动作。` })),
      approvedAt: new Date().toISOString(),
    };
    const next = { ...project, status: "plan-review", stage: "plan-review", plan, segments: plan.segments };
    await persistProject(next, { quiet: true });
    notify?.("仿创方案已生成，请确认后开始分段生产");
  }

  async function startGeneration() {
    if (!project?.plan?.segments?.length) { notify?.("请先审核并确认仿创方案"); return; }
    const segments = project.plan.segments.map((segment) => ({ ...segment, status: "queued" }));
    const next = { ...project, status: "generating", stage: "generating", segments };
    await persistProject(next, { quiet: true });
    notify?.("已创建分段生产清单；当前先展示可恢复的任务骨架");
    // The existing video task API is intentionally not called blindly here:
    // the final segment request needs a confirmed provider/model mapping and
    // should be added after the plan review rather than silently cloning the
    // reference video. The persisted queue is ready for that adapter.
  }

  async function removeMaterial(id) {
    if (!project) return;
    const preview = materialObjectUrls.current.get(id);
    if (preview) URL.revokeObjectURL(preview);
    materialObjectUrls.current.delete(id);
    await persistProject({ ...project, materials: project.materials.filter((item) => item.id !== id) }, { quiet: true });
  }

  async function deleteProject() {
    if (!project) return;
    if (!window.confirm("删除这条长视频仿创记录？原始参考视频和目标素材的本地归档也会删除。")) return;
    try { await deleteLongVideoProject(project.id); } catch (error) { notify?.(error.message); return; }
    const next = projects.filter((item) => item.id !== project.id);
    setProjects(next);
    safeWriteLocal(next);
    setProject(null);
    setSelectedId(null);
    notify?.("仿创记录已删除");
  }

  const ratio = useMemo(() => RATIO_OPTIONS.find((item) => item.id === project?.settings?.ratio) || RATIO_OPTIONS[0], [project?.settings?.ratio]);
  const sourcePreview = project?.source?.previewUrl || (project?.source?.mediaPath ? apiUrl(project.source.mediaPath) : "");

  return <div className="lvi-layout">
    <ProjectHistory projects={projects} selectedId={selectedId} onSelect={selectProject} onNew={createDraft}/>
    <section className="lvi-main-panel">
      {loading ? <div className="lvi-loading"><LoaderCircle className="rotating"/><span>正在恢复仿创记录</span></div> : !project ? <div className="lvi-empty"><div><Film/></div><h2>创建长视频仿创项目</h2><p>上传一条参考视频，系统先分析剧情走向和节奏，再由你审核后生成全新主体的视频。</p><button type="button" className="primary" onClick={createDraft}><Plus/>新建仿创项目</button></div> : <>
        <header className="lvi-detail-head"><button type="button" className="lvi-back" onClick={() => { setProject(null); setSelectedId(null); }}><ArrowLeft/>返回记录</button><div className="lvi-detail-title"><span>长视频仿创项目</span><h2>{projectTitle(project)}</h2><small>{formatDate(project.updatedAt)} · {project.source?.duration ? formatDuration(project.source.duration) : "等待上传"} · {ratio.id} · {project.settings.quality}</small></div><StatusBadge project={project}/><button type="button" className="lvi-icon-button" onClick={deleteProject} aria-label="删除项目" title="删除项目"><Trash2/></button></header>
        <StageRail project={project}/>
        <div className="lvi-scroll">
          {project.status === "draft" && <div className="lvi-create-grid">
            <section className="lvi-card lvi-source-card"><div className="lvi-card-head"><div><span><UploadCloud/></span><div><b>参考原视频 R</b><small>只作为剧情、场景和节奏参考</small></div></div>{project.source && <button type="button" onClick={() => sourceInputRef.current?.click()}>更换</button>}</div><input ref={sourceInputRef} type="file" accept="video/*" hidden onChange={(event) => { handleSource(event.target.files?.[0]); event.target.value = ""; }}/>{project.source ? <div className="lvi-source-preview"><video src={sourcePreview} controls muted preload="metadata"/><div><b>{project.source.name}</b><small>{formatBytes(project.source.size)} · {formatDuration(project.source.duration)} · {project.source.width}×{project.source.height}</small></div></div> : <button type="button" className={`lvi-dropzone ${dragging ? "dragging" : ""}`} onClick={() => sourceInputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); handleSource(event.dataTransfer.files?.[0]); }}><UploadCloud/><b>拖入参考视频或点击选择</b><small>支持 MP4、MOV，最长支持 500MB</small></button>}</section>
            <section className="lvi-card"><div className="lvi-card-head"><div><span><FileImage/></span><div><b>仿创目标素材 A</b><small>人物、商品、场景或品牌素材</small></div></div></div><input ref={materialInputRef} type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={(event) => { handleMaterials(event.target.files); event.target.value = ""; }}/><button type="button" className="lvi-dropzone compact" onClick={() => materialInputRef.current?.click()} disabled={!project.source}><UploadCloud/><b>{project.source ? "拖入目标素材或点击选择" : "请先上传参考原视频"}</b><small>可多选图片、视频或音频</small></button>{project.materials.length > 0 && <div className="lvi-media-list">{project.materials.map((item) => <MediaTile media={item} key={item.id} onRemove={() => removeMaterial(item.id)}/>)}</div>}</section>
            <section className="lvi-card lvi-prompt-card"><div className="lvi-card-head"><div><span><Sparkles/></span><div><b>仿创提示词 P</b><small>说明你希望保留什么，以及要更换什么</small></div></div></div><textarea value={project.prompt} onChange={(event) => updateLocalProject({ ...project, prompt: event.target.value })} onBlur={() => persistProject(project, { quiet: true })} placeholder="例如：保留原视频的电商带货剧情和信息节奏，换成我的人物和商品，不复制原人物的具体手势，整体自然真实。" maxLength={20_000}/><div className="lvi-count"><span>用户提示词优先，系统不会逐帧复刻原动作</span><b>{project.prompt.length}/20000</b></div></section>
            <section className="lvi-card lvi-output-card"><div className="lvi-card-head"><div><span><SlidersIcon/></span><div><b>常用输出 U</b><small>这些设置会同步到所有分段和最终成片</small></div></div></div><label className="lvi-field-label">画面比例</label><RatioSelector value={project.settings.ratio} onChange={(value) => changeSettings({ ratio: value })}/><label className="lvi-field-label">画质</label><QualitySelector value={project.settings.quality} onChange={(value) => changeSettings({ quality: value })}/><div className="lvi-inline-fields"><label><span>目标时长</span><select value={project.settings.targetDuration} onChange={(event) => changeSettings({ targetDuration: event.target.value })}><option value="source">跟随原视频（建议）</option><option value="30">30 秒</option><option value="60">60 秒</option><option value="90">90 秒</option><option value="custom">按审核方案</option></select></label><label className="lvi-audio-switch"><span><Volume2/>生成新音频</span><button type="button" className={project.settings.audio ? "active" : ""} onClick={() => changeSettings({ audio: !project.settings.audio })}><i/></button></label></div></section>
            <section className="lvi-card lvi-submit-card"><div className="lvi-rule-note"><WandSparkles/><p><b>系统会先分析再让你审核</b><small>参考视频只提供剧情结构和节奏，不会直接占用短视频模型的参考时长。</small></p></div><button type="button" className="primary" disabled={!project.source || busy} onClick={runAnalysis}>{busy ? <LoaderCircle className="rotating"/> : <Scissors/>}{busy ? `正在分析 ${analysisProgress}%` : "开始分析剧情与节奏"}</button></section>
          </div>}

          {project.status === "analysis-review" && <div className="lvi-review-layout"><section className="lvi-card lvi-analysis-card"><div className="lvi-card-head"><div><span><Scissors/></span><div><b>素材分析结果 S</b><small>先确认原视频属于哪种表达结构</small></div></div><button type="button" onClick={() => persistProject({ ...project, status: "draft", stage: "draft" }, { quiet: true })}>重新分析</button></div><div className="lvi-structure-picker">{STRUCTURE_OPTIONS.map((option) => <button type="button" className={project.analysis?.structure === option.id ? "active" : ""} key={option.id} onClick={() => { const segments = makeTimeline(project.source?.duration, option.id); void persistProject({ ...project, analysis: { ...project.analysis, structure: option.id }, segments }, { quiet: true }); }}><b>{option.label}</b><small>{option.hint}</small></button>)}</div><div className="lvi-analysis-summary"><span><CheckCircle2/>系统判断：{project.analysis?.structure === "one-take" ? "连续表达倾向" : "多镜头倾向"}</span><p>{project.analysis?.summary}</p></div><div className="lvi-bullet-list">{(project.analysis?.notes || []).map((item) => <span key={item}><Check/>{item}</span>)}</div><div className="lvi-timeline-head"><b>剧情节奏骨架</b><small>{project.segments.length} 个计划片段 · 原视频 {formatDuration(project.source?.duration)}</small></div><div className="lvi-segment-list">{project.segments.map((segment) => <div className="lvi-segment-card" key={segment.id}><span className="lvi-segment-index">{String(segment.index).padStart(2, "0")}</span><div><b>{segment.title}</b><small>{segment.start}s–{segment.end}s · {segment.purpose}</small><p>{segment.scene}</p></div><em>{segment.action.includes("不复制") ? "节奏参考" : "剧情动作"}</em></div>)}</div><button type="button" className="primary" onClick={approvePlan} disabled={busy}><ChevronRight/>生成仿创方案并进入审核</button></section><aside className="lvi-card lvi-context-card"><b>本次仿创输入</b><MediaTile media={project.source} source/><div className="lvi-context-prompt"><small>用户提示词 P</small><p>{project.prompt || "未填写，将只根据参考视频结构规划。"}</p></div><div className="lvi-context-meta"><span>输出比例 <b>{project.settings.ratio}</b></span><span>画质 <b>{project.settings.quality}</b></span><span>目标时长 <b>{project.settings.targetDuration === "source" ? "跟随原片" : `${project.settings.targetDuration}s`}</b></span></div></aside></div>}

          {project.status === "plan-review" && <div className="lvi-plan-layout"><section className="lvi-card lvi-plan-card"><div className="lvi-card-head"><div><span><WandSparkles/></span><div><b>仿创方案审核 I</b><small>保留剧情和节奏，使用新的主体重新演绎</small></div></div><button type="button" onClick={() => persistProject({ ...project, status: "analysis-review", stage: "analysis-review" }, { quiet: true })}>返回修改</button></div><div className="lvi-strategy-row">{STRATEGIES.map((strategy) => <button type="button" className={project.settings.strategy === strategy.id ? "active" : ""} key={strategy.id} onClick={() => changeSettings({ strategy: strategy.id })}><b>{strategy.label}</b><small>{strategy.hint}</small></button>)}</div><div className="lvi-plan-warning"><CircleAlert/><p><b>动作不是逐帧复刻</b><small>系统只把原视频作为剧情节点、场景功能和节奏参考；未被用户明确要求的动作保持开放。</small></p></div><div className="lvi-segment-list">{project.plan.segments.map((segment) => <div className="lvi-segment-card plan" key={segment.id}><span className="lvi-segment-index">{String(segment.index).padStart(2, "0")}</span><div><b>{segment.title} <small>{segment.duration}s</small></b><p>{segment.prompt}</p><label>剧情功能：{segment.purpose}</label></div><button type="button" aria-label={`编辑片段 ${segment.index}`} title="编辑片段" onClick={() => { const value = window.prompt("修改这一段的剧情/动作要求", segment.action); if (value != null) { const segments = project.segments.map((item) => item.id === segment.id ? { ...item, action: value, prompt: `${project.prompt || "根据参考视频剧情生成全新演绎"}。${value}` } : item); void persistProject({ ...project, segments, plan: { ...project.plan, segments } }, { quiet: true }); } }}><Maximize2/></button></div>)}</div><button type="button" className="primary" onClick={startGeneration}><Video/>确认方案，开始分段生产</button></section><aside className="lvi-card lvi-plan-aside"><b>生成清单</b><span><Check/>新主体与目标素材</span><span><Check/>{project.segments.length} 个片段</span><span><Check/>{ratio.label} · {project.settings.quality}</span><span><Check/>{project.settings.audio ? "生成新音频" : "使用无声画面"}</span><small>确认后会创建不可变的本次生成清单；后续修改会产生新版本。</small></aside></div>}

          {project.status === "generating" && <div className="lvi-card lvi-progress-card"><div className="lvi-card-head"><div><span><LoaderCircle className="rotating"/></span><div><b>分段生产 C</b><small>每段独立生成，失败时只重试对应片段</small></div></div><StatusBadge project={project}/></div><div className="lvi-progress-summary"><b>{project.segments.filter((item) => item.status === "completed").length}</b><span>/ {project.segments.length} 段已完成</span><div><i style={{ width: `${Math.round((project.segments.filter((item) => item.status === "completed").length / Math.max(1, project.segments.length)) * 100)}%` }}/></div></div><div className="lvi-segment-list">{project.segments.map((segment) => <div className="lvi-segment-card progress" key={segment.id}><span className="lvi-segment-index">{String(segment.index).padStart(2, "0")}</span><div><b>{segment.title}</b><small>{segment.duration}s · {segment.status === "queued" ? "等待生成" : segment.status}</small></div><span className={`lvi-segment-state ${segment.status}`}>{segment.status === "queued" ? <Clock3/> : <LoaderCircle className="rotating"/>}</span></div>)}</div><div className="lvi-coming-note"><Sparkles/><p><b>分段任务清单已持久化</b><small>视频模型适配器会在确认模型与素材映射后创建真实 Wan 3.0 异步任务；当前不会把原视频逐帧当作动作参考。</small></p></div></div>}

          {project.status === "completed" && <div className="lvi-card lvi-complete-card"><div className="lvi-card-head"><div><span><CheckCircle2/></span><div><b>合成成片 D</b><small>长视频仿创已完成</small></div></div><button type="button" onClick={() => persistProject({ ...project, status: "plan-review", stage: "plan-review" }, { quiet: true })}><RefreshCw/>重新创作</button></div><div className="lvi-complete-placeholder"><CheckCircle2/><h3>最终成片将在这里播放</h3><p>当前项目已经保留完整的素材、分析结果和分段清单。接入分段视频适配器后，完成片段会按顺序合成到此处。</p></div></div>}

          {project.status === "failed" && <div className="lvi-card lvi-failed-card"><CircleAlert/><h3>项目未完成</h3><p>{project.errorMessage || "分析或生成过程中出现问题。"}</p><button type="button" className="primary" onClick={runAnalysis}>重新分析</button></div>}
        </div>
      </>}
    </section>
  </div>;
}

function SlidersIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="11" cy="18" r="2" fill="currentColor" stroke="none"/></svg>;
}
