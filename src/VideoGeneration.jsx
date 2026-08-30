import { useEffect, useRef, useState } from "react";
import {
  ArrowUp, Archive, Check, ChevronDown, CircleHelp, Clock3, Code2, Database, FileAudio, FileImage,
  FileText, Film, FolderArchive, HardDrive, Link2, LoaderCircle, Maximize2,
  Play, Plus, RefreshCw, Settings2, Sparkles, UploadCloud, Video,
  WandSparkles, X, Zap,
} from "lucide-react";
import { apiRequest, getProvider } from "./api.js";
import { AssetDetail, mediaSource } from "./AssetLibrary.jsx";

const MODEL_OPTIONS = [
  { id: "wan3.0-video", label: "Wan 3.0 Video", badge: "标准", hint: "全能视频生成，支持文字、首尾帧与多模态参考" },
  { id: "wan3.0-video-prime", label: "Wan 3.0 Video Prime", badge: "增强", hint: "更高质量版本，是否可用取决于当前百炼账号权限" },
];
const RATIO_OPTIONS = [
  { id: "adaptive", label: "自动匹配素材", hint: "按参考图或视频的画幅自动生成" },
  { id: "9:16", label: "竖屏短视频", hint: "9:16 · 手机全屏" },
  { id: "16:9", label: "横屏视频", hint: "16:9 · 电脑与大屏" },
  { id: "1:1", label: "方形画面", hint: "1:1 · 商品与信息流" },
  { id: "4:3", label: "经典横向", hint: "4:3 · 横向内容" },
  { id: "3:4", label: "经典竖向", hint: "3:4 · 竖向内容" },
];
const RESOLUTION_OPTIONS = [
  { id: "480P", label: "快速预览", hint: "480p · 更快验证画面" },
  { id: "720P", label: "标准画质", hint: "720p · 日常生成推荐" },
  { id: "1080P", label: "高清输出", hint: "1080p · 优先保留细节" },
];
const REGIONS = [
  ["cn-beijing", "北京"],
  ["ap-southeast-1", "新加坡"],
  ["ap-northeast-1", "东京"],
  ["eu-central-1", "法兰克福"],
  ["us-east-1", "弗吉尼亚"],
];
const MODES = [
  { id: "text", label: "文生视频", short: "只输入文字描述", icon: Sparkles },
  { id: "first", label: "首帧生视频", short: "让一张首帧图动起来", icon: FileImage },
  { id: "first-last", label: "首尾帧", short: "指定开始与结束画面", icon: Film },
  { id: "reference", label: "全模态参考", short: "参考图片、视频或音频", icon: WandSparkles },
  { id: "edit", label: "视频编辑", short: "按提示修改已有视频", icon: Video },
  { id: "extend", label: "视频延长", short: "自然延续已有视频", icon: RefreshCw },
  { id: "document", label: "文件 / 网页", short: "理解内容后生成视频", icon: FileText },
];
const MEDIA_TYPES = {
  first_frame: { label: "首帧图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  last_frame: { label: "尾帧图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  reference_image: { label: "参考图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  reference_video: { label: "参考视频", accept: "video/mp4,video/quicktime", icon: Video, maxMb: 100 },
  reference_audio: { label: "参考音频", accept: "audio/wav,audio/mpeg", icon: FileAudio, maxMb: 15 },
  file: { label: "内容文件", accept: ".docx,.doc,.xlsx,.xls,.pptx,.ppt,.pdf,.txt,.key,.pages,.numbers,.md", icon: FileText, maxMb: 100 },
  link: { label: "公开网页", accept: "", icon: Link2, maxMb: 0 },
};
const IMAGE_MEDIA = new Set(["first_frame", "last_frame", "reference_image"]);
const QUICK_PROMPT = "一只青绿色保温杯置于清晨的健身房窗边，镜头缓慢推进并环绕半周，柔和自然光突出杯身金属质感与便携吸管设计，产品广告风格，画面稳定。";
const RUNNING_STATUSES = new Set(["PENDING", "RUNNING"]);

function makeMedia(type) {
  return { id: crypto.randomUUID(), type, url: "", name: "", size: 0, uploadedModel: "" };
}

function initialMedia(mode) {
  if (mode === "first") return [makeMedia("first_frame")];
  if (mode === "first-last") return [makeMedia("first_frame"), makeMedia("last_frame")];
  if (mode === "reference") return [makeMedia("reference_image")];
  if (mode === "edit" || mode === "extend") return [makeMedia("reference_video")];
  if (mode === "document") return [makeMedia("file")];
  return [];
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
}

function modeLabel(mode) {
  return MODES.find((item) => item.id === mode)?.label || mode;
}

function statusLabel(status) {
  return {
    PENDING: "排队中", RUNNING: "处理中", SUCCEEDED: "已完成", FAILED: "失败",
    CANCELED: "已取消", UNKNOWN: "已过期 / 未知",
  }[status] || status || "未提交";
}

function NumberParameter({ label, value, onChange, min, max, hint }) {
  return <label className="developer-parameter"><span><code>{label}</code><small>{hint}</small></span><input type="number" min={min} max={max} value={value} onChange={(event) => onChange(event.target.value)} placeholder="不发送"/></label>;
}

function ToggleParameter({ label, checked, onChange, hint }) {
  return <button className="image-toggle-parameter" type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}><span><code>{label}</code><small>{hint}</small></span><i className={checked ? "on" : ""}><em/></i></button>;
}

function MediaItem({ item, mode, index, uploading, onChange, onRemove, onSelectFile, inputRef }) {
  const config = MEDIA_TYPES[item.type];
  const Icon = config.icon;
  const canChangeType = mode === "reference" || mode === "document";
  const typeOptions = mode === "reference" ? ["reference_image", "reference_video", "reference_audio"] : ["file", "link"];
  const canRemove = mode === "reference" && index > 0;
  return <article className={`video-media-item ${item.url ? "has-value" : ""}`}>
    <header>
      <span><Icon/><b>{config.label}</b><small>{index + 1}</small></span>
      {canChangeType && <label><select value={item.type} onChange={(event) => onChange({ type: event.target.value, url: "", name: "", size: 0, uploadedModel: "" })}>{typeOptions.map((type) => <option value={type} key={type}>{MEDIA_TYPES[type].label}</option>)}</select></label>}
      {canRemove && <button type="button" aria-label="移除素材" onClick={onRemove}><X/></button>}
    </header>
    {IMAGE_MEDIA.has(item.type) && item.url.startsWith("data:") && <div className="video-media-preview"><img src={item.url} alt="本地参考图预览"/><span><b>{item.name}</b><small>{formatBytes(item.size)} · Base64 直传</small></span></div>}
    <label className="video-media-url"><Link2/><input value={item.url.startsWith("data:") ? "" : item.url} disabled={uploading} onChange={(event) => onChange({ url: event.target.value, name: "", size: 0, uploadedModel: "" })} placeholder={item.type === "link" ? "粘贴无需登录的公开网页 URL" : "粘贴公网 URL 或 oss:// 临时 URL"}/></label>
    {item.type !== "link" && <div className="video-media-actions">
      <button type="button" disabled={uploading} onClick={() => onSelectFile()}>{uploading ? <LoaderCircle className="rotating"/> : <UploadCloud/>}{uploading ? "正在上传临时文件" : "选择本地文件"}</button>
      <small>{item.name && !IMAGE_MEDIA.has(item.type) ? `${item.name} · ${formatBytes(item.size)} · 临时 URL 48h` : `单个 ≤ ${config.maxMb}MB${IMAGE_MEDIA.has(item.type) ? " · 图片直接 Base64" : " · 自动上传百炼临时存储"}`}</small>
      <input ref={inputRef} className="sr-only" type="file" accept={config.accept} onChange={(event) => { onSelectFile(event.target.files?.[0]); event.target.value = ""; }}/>
    </div>}
  </article>;
}

export function VideoGeneration({ notify, openAssets }) {
  const [provider, setProvider] = useState(null);
  const [runs, setRuns] = useState([]);
  const [assets, setAssets] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [lastRun, setLastRun] = useState(null);
  const [detailAsset, setDetailAsset] = useState(null);
  const [detailRun, setDetailRun] = useState(null);
  const [archiving, setArchiving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadingIds, setUploadingIds] = useState(new Set());
  const [error, setError] = useState("");
  const [inputStage, setInputStage] = useState("basic");
  const [mode, setMode] = useState("text");
  const [model, setModel] = useState("wan3.0-video");
  const [region, setRegion] = useState("cn-beijing");
  const [prompt, setPrompt] = useState(QUICK_PROMPT);
  const [media, setMedia] = useState([]);
  const [resolution, setResolution] = useState("1080P");
  const [ratio, setRatio] = useState("adaptive");
  const [duration, setDuration] = useState("5");
  const [smartDuration, setSmartDuration] = useState(false);
  const [audio, setAudio] = useState(true);
  const [promptExtend, setPromptExtend] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [seed, setSeed] = useState("");
  const [extraParameters, setExtraParameters] = useState("");
  const fileInputs = useRef({});
  const popoverRoots = useRef({});
  const [openMenu, setOpenMenu] = useState(null);

  const selectedMode = MODES.find((item) => item.id === mode) || MODES[0];
  const SelectedModeIcon = selectedMode.icon;
  const selectedModel = MODEL_OPTIONS.find((item) => item.id === model) || {
    id: model,
    label: "自定义模型",
    badge: "自定义",
    hint: "使用下方填写的模型 ID",
  };
  const selectedRatio = RATIO_OPTIONS.find((item) => item.id === (mode === "extend" ? "adaptive" : ratio)) || RATIO_OPTIONS[0];
  const selectedResolution = RESOLUTION_OPTIONS.find((item) => item.id === resolution) || RESOLUTION_OPTIONS[2];
  const durationValue = Math.min(30, Math.max(2, Number.parseInt(duration, 10) || 5));
  const durationProgress = ((durationValue - 2) / 28) * 100;

  async function refreshRuns() {
    const [history, assetHistory] = await Promise.all([
      apiRequest("/api/video-runs"),
      apiRequest("/api/assets?kind=video"),
    ]);
    setRuns(history.runs || []);
    setAssets(assetHistory.assets || []);
  }

  useEffect(() => {
    getProvider().then(setProvider).catch(() => {});
    refreshRuns().catch(() => {});
  }, []);

  useEffect(() => {
    if (!openMenu) return undefined;
    function closePopover(event) {
      if (event.key === "Escape") {
        setOpenMenu(null);
        return;
      }
      if (event.type === "mousedown" && !Object.values(popoverRoots.current).some((node) => node?.contains(event.target))) setOpenMenu(null);
    }
    document.addEventListener("mousedown", closePopover);
    document.addEventListener("keydown", closePopover);
    return () => {
      document.removeEventListener("mousedown", closePopover);
      document.removeEventListener("keydown", closePopover);
    };
  }, [openMenu]);

  const validMedia = media.filter((item) => item.url.trim());

  async function handleFile(item, file) {
    if (!file) {
      fileInputs.current[item.id]?.click();
      return;
    }
    const config = MEDIA_TYPES[item.type];
    if (file.size > config.maxMb * 1024 * 1024) return notify(`${config.label}不能超过 ${config.maxMb}MB`);
    try {
      const dataUrl = await fileToDataUrl(file);
      if (IMAGE_MEDIA.has(item.type)) {
        setMedia((items) => items.map((entry) => entry.id === item.id ? { ...entry, url: dataUrl, name: file.name, size: file.size, uploadedModel: "" } : entry));
        notify(`${file.name} 已载入，将以 Base64 直接发送`);
        return;
      }
      setUploadingIds((ids) => new Set(ids).add(item.id));
      const uploaded = await apiRequest("/api/videos/upload", {
        method: "POST",
        body: JSON.stringify({ model, region, mediaType: item.type, name: file.name, type: file.type, size: file.size, dataUrl }),
      });
      setMedia((items) => items.map((entry) => entry.id === item.id ? { ...entry, ...uploaded } : entry));
      notify(`${file.name} 已上传到百炼临时存储，有效期 48 小时`);
    } catch (uploadError) {
      notify(uploadError.message);
    } finally {
      setUploadingIds((ids) => { const next = new Set(ids); next.delete(item.id); return next; });
    }
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setMedia(initialMedia(nextMode));
    if (nextMode === "extend") setRatio("adaptive");
    setOpenMenu(null);
    setError("");
  }

  function setExactDuration(value) {
    if (value === "-1") {
      setSmartDuration(true);
      return;
    }
    setSmartDuration(false);
    setDuration(value);
  }

  function addReference() {
    if (media.length >= 20) return notify("参考素材已达到当前界面上限");
    setMedia((items) => [...items, makeMedia("reference_image")]);
  }

  async function submit() {
    if (extraParameters.trim()) {
      try {
        const extra = JSON.parse(extraParameters);
        if (!extra || typeof extra !== "object" || Array.isArray(extra)) throw new Error();
      } catch {
        setInputStage("advanced");
        notify("extra_parameters 必须是有效的 JSON 对象");
        return;
      }
    }
    setSubmitting(true);
    setError("");
    try {
      const result = await apiRequest("/api/videos/tasks", {
        method: "POST",
        body: JSON.stringify({
          mode, model, region, prompt,
          media: validMedia.map(({ type, url, name, size, uploadedModel }) => ({ type, url, name, size, uploadedModel })),
          resolution, ratio: mode === "extend" ? "adaptive" : ratio, duration, smartDuration,
          audio, promptExtend, watermark, seed, extraParameters,
        }),
      });
      setLastRun(result.run);
      setSelectedRunId(result.run.id);
      await refreshRuns();
      notify(`异步视频任务已创建 · ${result.run.taskId}`);
    } catch (requestError) {
      setError(requestError.message);
      notify(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function refreshRun(id = selectedRunId, silent = false) {
    if (!id || refreshing) return;
    setRefreshing(true);
    try {
      const run = await apiRequest(`/api/video-runs/${encodeURIComponent(id)}/refresh`, { method: "POST" });
      if (id === selectedRunId) setLastRun(run);
      await refreshRuns();
      if (!silent || !RUNNING_STATUSES.has(run.taskStatus)) notify(`任务状态：${statusLabel(run.taskStatus)}`);
      return run;
    } catch (requestError) {
      if (!silent) notify(requestError.message);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (!lastRun?.id || !RUNNING_STATUSES.has(lastRun.taskStatus)) return undefined;
    const timer = window.setTimeout(() => refreshRun(lastRun.id, true), 15000);
    return () => window.clearTimeout(timer);
  }, [lastRun?.id, lastRun?.taskStatus]);

  async function openRun(id) {
    try {
      const run = await apiRequest(`/api/video-runs/${encodeURIComponent(id)}`);
      setLastRun(run); setSelectedRunId(run.id); setMode(run.mode); setModel(run.model);
      setRegion(run.region); setPrompt(run.prompt || "");
      const restored = (run.inputMedia || []).map((item) => ({ ...makeMedia(item.type), ...item, url: item.url?.startsWith("<base64") ? "" : item.url || "" }));
      setMedia(restored.length ? restored : initialMedia(run.mode));
      setResolution(run.parameters?.resolution || "1080P"); setRatio(run.parameters?.ratio || "adaptive");
      setSmartDuration(run.parameters?.duration === -1); setDuration(run.parameters?.duration === -1 ? "5" : String(run.parameters?.duration || 5));
      setAudio(run.parameters?.audio ?? true); setPromptExtend(run.parameters?.prompt_extend ?? true);
      setWatermark(run.parameters?.watermark ?? false); setSeed(run.parameters?.seed?.toString() || "");
      const { resolution: _r, ratio: _a, duration: _d, audio: _au, prompt_extend: _p, watermark: _w, seed: _s, ...extra } = run.parameters || {};
      setExtraParameters(Object.keys(extra).length ? JSON.stringify(extra, null, 2) : "");
      setError(""); setInputStage("basic");
    } catch (requestError) { notify(requestError.message); }
  }

  async function openAsset(asset) {
    setDetailAsset(asset);
    setDetailRun(null);
    try {
      setDetailRun(await apiRequest(`/api/video-runs/${encodeURIComponent(asset.sourceRunId)}`));
    } catch {
      setDetailRun(null);
    }
  }

  async function archiveDetailAsset() {
    if (!detailAsset || detailAsset.isLocal || archiving) return;
    setArchiving(true);
    try {
      const saved = await apiRequest(`/api/assets/${encodeURIComponent(detailAsset.id)}/archive`, { method: "POST" });
      setDetailAsset(saved);
      setAssets((items) => items.map((item) => item.id === saved.id ? saved : item));
      notify("视频原始文件已保存到本地资产库");
    } catch (archiveError) {
      notify(archiveError.message);
    } finally {
      setArchiving(false);
    }
  }

  const missingMedia = mode !== "text" && media.some((item) => !item.url.trim());
  const canSubmit = model.trim() && (prompt.trim() || validMedia.length) && !missingMedia && !uploadingIds.size && !submitting;

  return <div className="text-tool-layout developer-playground video-playground">
    <aside className="text-input-panel">
      <nav className="text-input-stage-tabs" aria-label="视频调用配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => { setInputStage("basic"); setOpenMenu(null); }}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => { setInputStage("advanced"); setOpenMenu(null); }}><span>2</span>高级参数</button>
      </nav>
      <div className="text-input-scroll">
        {inputStage === "basic" && <div className="text-stage-content" key="video-basic">
          <section className="text-input-card video-mode-card video-popover-card" ref={(node) => { popoverRoots.current.mode = node; }}>
            <div className="text-card-title"><span><WandSparkles/></span><div><b>调用模式</b></div></div>
            <div className="image-popover-field video-call-mode-field">
              <span><b>生成方式</b><small>按素材类型选择</small></span>
              <button type="button" className="image-popover-trigger video-mode-trigger" aria-haspopup="menu" aria-expanded={openMenu === "mode"} onClick={() => setOpenMenu((current) => current === "mode" ? null : "mode")}><i><SelectedModeIcon/></i><span><b>{selectedMode.label}</b><small>{selectedMode.short}</small></span><ChevronDown/></button>
              {openMenu === "mode" && <div className="image-preset-menu video-mode-menu" role="menu" aria-label="选择视频调用模式">{MODES.map((item) => { const Icon = item.icon; return <button type="button" role="menuitemradio" aria-checked={mode === item.id} className={mode === item.id ? "active" : ""} key={item.id} onClick={() => switchMode(item.id)}><i><Icon/></i><span><b>{item.label}</b><small>{item.short}</small></span>{mode === item.id && <Check/>}</button>; })}</div>}
            </div>
          </section>

          {mode !== "text" && <section className="text-input-card video-media-card">
            <div className="text-card-title"><span><UploadCloud/></span><div><b>参考素材</b></div></div>
            <div className="video-media-list">{media.map((item, index) => <MediaItem key={item.id} item={item} mode={mode} index={index} uploading={uploadingIds.has(item.id)} inputRef={(node) => { fileInputs.current[item.id] = node; }} onChange={(patch) => setMedia((items) => items.map((entry) => entry.id === item.id ? { ...entry, ...patch } : entry))} onRemove={() => setMedia((items) => items.filter((entry) => entry.id !== item.id))} onSelectFile={(file) => handleFile(item, file)}/>)}</div>
            {mode === "reference" && <button className="video-add-media" type="button" onClick={addReference}><Plus/>继续添加参考素材<span>图 ≤10 · 视频 ≤5 · 音频 ≤5</span></button>}
            <div className="parameter-compatibility-note"><CircleHelp/><span>图片直接以 Base64 发送；视频、音频和文件会上传至百炼临时存储。首尾帧不能与其他参考类型混用。</span></div>
          </section>}

          <section className="text-input-card prompt-card video-prompt-card">
            <div className="text-card-title"><span><Video/></span><div><b>视频提示词</b></div></div>
            <textarea value={prompt} maxLength={20000} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(); }} placeholder="描述主体、动作、镜头、光线、声音或编辑 / 延长意图；可按“图1 / 视频1 / 音频1”引用素材…"/>
            <div className="text-count"><span>⌘ / Ctrl + Enter 创建任务</span><b>{prompt.length} / 20000</b></div>
            <div className="quick-prompt-row"><button type="button" onClick={() => setPrompt(QUICK_PROMPT)}>填入基础商品视频测试提示词</button></div>
          </section>

          <section className="text-input-card video-output-card video-popover-card" ref={(node) => { popoverRoots.current.output = node; }}>
            <div className="text-card-title"><span><Film/></span><div><b>输出设置</b></div></div>
            <div className="image-compact-presets video-output-presets">
              <div className="image-popover-field">
                <span><b>画面比例</b><small>画幅方向</small></span>
                <button type="button" className="image-popover-trigger" disabled={mode === "extend"} aria-haspopup="menu" aria-expanded={openMenu === "ratio"} onClick={() => setOpenMenu((current) => current === "ratio" ? null : "ratio")}><span><b>{selectedRatio.label}</b><small>{mode === "extend" ? "延长模式固定自动匹配" : selectedRatio.hint}</small></span><ChevronDown/></button>
                {openMenu === "ratio" && <div className="image-preset-menu" role="menu" aria-label="选择视频画面比例">{RATIO_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={ratio === item.id} className={ratio === item.id ? "active" : ""} key={item.id} onClick={() => { setRatio(item.id); setOpenMenu(null); }}><span><b>{item.label}</b><small>{item.hint}</small></span>{ratio === item.id && <Check/>}</button>)}</div>}
              </div>
              <div className="image-popover-field">
                <span><b>视频画质</b><small>清晰度档位</small></span>
                <button type="button" className="image-popover-trigger" aria-haspopup="menu" aria-expanded={openMenu === "resolution"} onClick={() => setOpenMenu((current) => current === "resolution" ? null : "resolution")}><span><b>{selectedResolution.label}</b><small>{selectedResolution.hint}</small></span><ChevronDown/></button>
                {openMenu === "resolution" && <div className="image-preset-menu image-quality-menu" role="menu" aria-label="选择视频画质">{RESOLUTION_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={resolution === item.id} className={resolution === item.id ? "active" : ""} key={item.id} onClick={() => { setResolution(item.id); setOpenMenu(null); }}><span><b>{item.label}</b><small>{item.hint}</small></span>{resolution === item.id && <Check/>}</button>)}</div>}
              </div>
            </div>
            <div className={`video-duration-control ${smartDuration ? "smart" : "fixed"}`}>
              <header><span><b>视频时长</b><small>选择智能，或按秒精确控制</small></span><output aria-live="polite">{smartDuration ? "智能时长" : `${durationValue} 秒`}</output></header>
              <div className="video-duration-bar">
                <button type="button" className={smartDuration ? "active" : ""} aria-pressed={smartDuration} onClick={() => setSmartDuration(true)}><Sparkles/>智能</button>
                <button type="button" className={!smartDuration ? "active" : ""} aria-pressed={!smartDuration} onClick={() => setSmartDuration(false)}><Clock3/>固定</button>
                <div><input type="range" min="2" max="30" step="1" value={durationValue} style={{ "--video-duration-progress": `${durationProgress}%` }} aria-label="固定视频时长" onInput={(event) => { setSmartDuration(false); setDuration(event.target.value); }} onChange={(event) => { setSmartDuration(false); setDuration(event.target.value); }}/><span><small>2 秒</small><small>30 秒</small></span></div>
              </div>
              <p>{smartDuration ? "模型会结合提示词与素材自动决定输出时长。" : `固定输出 ${durationValue} 秒；有参考视频时，输入与输出总时长不能超过 30 秒。`}</p>
            </div>
            <div className="video-basic-audio"><ToggleParameter label="audio" checked={audio} onChange={setAudio} hint="生成同步音频"/><p>Wan 3.0 帧率固定为 30 fps；当前接口不提供独立帧率或批量生成数量参数。</p></div>
          </section>
        </div>}

        {inputStage === "advanced" && <div className="text-stage-content" key="video-advanced">
          <section className="text-input-card options-card developer-options video-options-card video-popover-card" ref={(node) => { popoverRoots.current.model = node; }}>
            <div className="text-card-title"><span><Settings2/></span><div><b>模型版本</b></div></div>
            <div className="image-popover-field video-model-selector">
              <span><b>推荐视频模型</b><small>可反复切换</small></span>
              <button type="button" className="text-model-popover-trigger video-model-trigger" aria-haspopup="menu" aria-expanded={openMenu === "model"} onClick={() => setOpenMenu((current) => current === "model" ? null : "model")}><span><b>{selectedModel.label}<em>{selectedModel.badge}</em></b><small>{model}</small></span><ChevronDown/></button>
              {openMenu === "model" && <div className="image-preset-menu video-model-menu" role="menu" aria-label="选择视频模型">{MODEL_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => { setModel(item.id); setOpenMenu(null); }}><span><b>{item.label}<em>{item.badge}</em></b><small>{item.hint}</small><code>{item.id}</code></span>{model === item.id && <Check/>}</button>)}</div>}
            </div>
            <label className="model-field video-custom-model-field"><span><code>model</code><small>需要测试其他版本时填写模型 ID</small></span><div><input value={model} onChange={(event) => setModel(event.target.value)} placeholder="wan3.0-video"/></div></label>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>model</code> 决定可用的调用模式和素材类型。切换模型后，本地视频、音频或文档需要按新模型重新上传临时存储；图片仍会直接发送 Base64。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <div className="text-card-title"><span><Settings2/></span><div><b>地域与服务</b></div></div>
            <label className="developer-parameter video-region-field"><span><code>region</code><small>模型、Workspace 与 API Key 同地域</small></span><select value={region} onChange={(event) => setRegion(event.target.value)}>{REGIONS.map(([value, label]) => <option value={value} key={value}>{value} · {label}</option>)}</select></label>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>region</code> 选择百炼服务所在地域，必须与 Workspace 和 API Key 的开通地域一致。它只决定请求端点，不会写进模型生成参数。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <div className="text-card-title"><span><Clock3/></span><div><b>精确时长</b></div></div>
            <label className="video-exact-duration video-advanced-duration"><span><code>duration</code><small>2–30 为固定秒数，-1 为智能时长</small></span><input type="number" min="-1" max="30" step="1" value={smartDuration ? "-1" : duration} onChange={(event) => setExactDuration(event.target.value)}/></label>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>duration</code> 是最终发送给模型的时长值。基础页选择“智能”时发送 <code>-1</code>；选择固定时长时发送 2–30 的整数。参考视频与输出视频总时长不能超过 30 秒。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <div className="text-card-title"><span><Zap/></span><div><b>生成优化</b></div></div>
            <div className="image-toggle-grid video-toggle-grid video-generation-toggle-grid">
              <ToggleParameter label="prompt_extend" checked={promptExtend} onChange={setPromptExtend} hint="自动补全提示词细节"/>
              <ToggleParameter label="watermark" checked={watermark} onChange={setWatermark} hint="在结果中添加平台水印"/>
            </div>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>prompt_extend</code> 会让模型补充镜头、动作和画面细节；需要严格执行原提示词时可关闭。<code>watermark</code> 控制服务商水印，默认关闭。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <div className="text-card-title"><span><Code2/></span><div><b>高级兼容参数</b></div></div>
            <NumberParameter label="seed" value={seed} onChange={setSeed} min="0" max="2147483647" hint="可选 · 留空不发送"/>
            <label className="image-extra-field"><span><code>extra_parameters</code><small>JSON 对象 · 后端透传</small></span><textarea value={extraParameters} onChange={(event) => setExtraParameters(event.target.value)} placeholder={'{\n  "provider_specific_field": true\n}'}/></label>
            <div className="parameter-reference">
              <p><code>seed</code><span>固定随机种子便于复现相近结果；留空时由模型随机生成。不同模型不保证完全一致。</span></p>
              <p><code>extra_parameters</code><span>用于试验服务商新增字段；只接受 JSON 对象，填写内容会原样合并到模型参数中。</span></p>
              <p><code>media</code><span>图片支持 URL、oss:// 或 Base64；视频、音频和文件仅支持公网 URL 或百炼临时 oss:// URL。</span></p>
              <p><code>异步任务</code><span>创建后约每 15 秒查询一次；任务 ID 与上游结果 URL 通常只保证 24 小时有效，成功结果会自动尝试归档。</span></p>
            </div>
          </section>
        </div>}
      </div>
      <footer className="text-submit-footer video-submit-footer">
        <button type="button" disabled={!canSubmit} onClick={submit}>{submitting ? <LoaderCircle className="rotating"/> : <Zap/>}<span>{submitting ? "正在创建异步任务" : "调用视频生成模型"}</span><ArrowUp/></button>
        <small><i className={provider?.hasApiKey ? "connected" : ""}/>{provider?.hasApiKey ? `${provider.name} · 同一 API Key · ${modeLabel(mode)}` : "服务商尚未配置"}</small>
      </footer>
    </aside>

    <section className="text-conversation-panel video-result-panel">
      <header className="video-assets-toolbar">
        <div><h2>最近生成</h2><p>{assets.length} 个视频资产 · {runs.length} 次历史调用</p></div>
        <button type="button" onClick={openAssets}><FolderArchive/>全部资产</button>
      </header>
      <div className="video-assets-surface">
        {submitting && <div className="video-task-banner processing"><LoaderCircle className="rotating"/><span><b>正在创建异步视频任务</b><small>任务创建后会自动进入轮询，生成结果将加入下方资产区。</small></span></div>}
        {!submitting && lastRun && RUNNING_STATUSES.has(lastRun.taskStatus) && <div className="video-task-banner processing"><LoaderCircle className="rotating"/><span><b>{statusLabel(lastRun.taskStatus)} · 正在生成视频</b><small>{lastRun.model} · {modeLabel(lastRun.mode)} · {formatTime(lastRun.createdAt)}</small></span><button type="button" disabled={refreshing} onClick={() => refreshRun()}><RefreshCw className={refreshing ? "rotating" : ""}/>刷新状态</button></div>}
        {error && <div className="video-task-banner failed"><CircleHelp/><span><b>任务未创建</b><small>{error}</small></span></div>}
        {!error && lastRun && ["FAILED", "CANCELED", "UNKNOWN"].includes(lastRun.taskStatus) && <div className="video-task-banner failed"><CircleHelp/><span><b>任务{statusLabel(lastRun.taskStatus)}</b><small>{lastRun.errorMessage || "上游任务没有返回可播放的视频。"}</small></span><button type="button" onClick={() => openRun(lastRun.id)}><RefreshCw/>再次编辑</button></div>}

        {assets.length ? <div className="video-assets-grid">{assets.map((asset) => {
          const assetRatio = asset.metadata?.usage?.ratio || asset.metadata?.parameters?.ratio || "adaptive";
          const assetDuration = asset.metadata?.usage?.duration ?? asset.metadata?.parameters?.duration;
          return <article className="video-asset-card" key={asset.id}>
            <button type="button" className="video-asset-preview" onClick={() => openAsset(asset)}>
              <video src={mediaSource(asset)} muted preload="metadata"/>
              <span className="video-asset-status"><Check/>已完成</span>
              <span className={`video-asset-storage ${asset.isLocal ? "local" : "temporary"}`}>{asset.isLocal ? <HardDrive/> : <Clock3/>}{asset.isLocal ? "已保存" : "临时链接"}</span>
              <i><Play/>播放与详情</i>
            </button>
            <div className="video-asset-meta"><span>{assetDuration === -1 || assetDuration == null ? "智能时长" : `${assetDuration}s`}</span><span>{assetRatio}</span></div>
            <footer><div><b>{asset.prompt || asset.title || "未命名视频"}</b><small>{asset.model} · {formatTime(asset.createdAt)}</small></div><button type="button" onClick={() => openRun(asset.sourceRunId)}><RefreshCw/>再次创作</button><button type="button" aria-label="查看视频详情" onClick={() => openAsset(asset)}><Maximize2/></button></footer>
          </article>;
        })}</div> : !submitting && <div className="video-assets-empty"><span><Film/></span><h3>最近生成的视频会出现在这里</h3><p>右侧只展示真实视频资产。完成第一次模型调用后，可直接播放、再次创作或进入资产详情。</p><button type="button" onClick={openAssets}><Archive/>查看全局资产库</button></div>}
      </div>
      <footer className="text-workspace-footer developer-footer video-workspace-footer"><span><Database/>SQLite 已持久化 · video_runs / assets</span><b>{assets.filter((asset) => asset.isLocal).length}/{assets.length} 已保存原始视频</b></footer>
    </section>
    <AssetDetail asset={detailAsset} run={detailRun} archiving={archiving} onArchive={archiveDetailAsset} onClose={() => setDetailAsset(null)}/>
  </div>;
}
