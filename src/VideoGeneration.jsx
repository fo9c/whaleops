import { useEffect, useRef, useState } from "react";
import { videoRecreationMode } from "./video-recreation-mode.js";
import {
  ArrowUp, Archive, Check, ChevronDown, CircleCheck, CircleHelp, Clock3, Code2, Copy, Database, FileAudio, FileImage,
  FileText, Film, FolderArchive, HardDrive, LoaderCircle, Maximize2,
  Play, RefreshCw, Settings2, Sparkles, UploadCloud, Video,
  Trash2, TriangleAlert, WandSparkles, X, Zap,
} from "lucide-react";
import { apiRequest, createClientId, fetchAuthenticatedMedia, getProvider } from "./api.js";
import { newestFirst, visibleVideoTasks } from "./video-gallery-order.js";
import { AssetDetail, useAssetMediaUrl } from "./AssetLibrary.jsx";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { CreditCost } from "./credit-preview.jsx";
import { PromptEditor } from "./PromptEditor.jsx";
import { ModelResultHeader } from "./ModelResultHeader.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";

function VideoAssetPreview({ asset, onOpen }) {
  const source = useAssetMediaUrl(asset);
  return <button type="button" className="video-asset-preview" onClick={() => onOpen(asset)}>
    <video src={source || undefined} muted preload="metadata"/>
    <span className="video-asset-status"><CircleCheck/>已完成</span>
    <span className={`video-asset-storage ${asset.isLocal ? "local" : "temporary"}`}>{asset.isLocal ? <HardDrive/> : <Clock3/>}{asset.isLocal ? "已保存" : "临时链接"}</span>
    <i><Play/>播放与详情</i>
  </button>;
}

const MODEL_OPTIONS = [
  { id: "wan3.0-video", label: "Wan 3.0 Video", badge: "标准", hint: "标准版本 · 最长生成 30 秒", maxDuration: 30, maxReferenceDuration: 15 },
  { id: "wan3.0-video-prime", label: "Wan 3.0 Video Prime", badge: "加速", hint: "能力相同 · 生成速度更快", maxDuration: 30, maxReferenceDuration: 15 },
];
const RATIO_OPTIONS = [
  { id: "adaptive", label: "自适应画幅", hint: "跟随参考素材" },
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
const DURATION_MARKERS = [0, 5, 10, 15, 20, 25, 30];
const DURATION_ADJUST_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
const REGIONS = [
  ["cn-beijing", "北京"],
  ["ap-southeast-1", "新加坡"],
  ["ap-northeast-1", "东京"],
  ["eu-central-1", "法兰克福"],
  ["us-east-1", "弗吉尼亚"],
];
const MODES = [
  { id: "reference", label: "全模态参考", short: "参考图片、视频或音频", icon: WandSparkles },
  { id: "text", label: "文生视频", short: "只输入文字描述", icon: Sparkles },
  { id: "first", label: "首帧生视频", short: "让一张首帧图动起来", icon: FileImage },
  { id: "first-last", label: "首尾帧", short: "指定开始与结束画面", icon: Film },
  { id: "edit", label: "视频编辑", short: "按提示修改已有视频", icon: Video },
  { id: "extend", label: "视频延长", short: "自然延续已有视频", icon: RefreshCw },
  { id: "document", label: "内容文件", short: "上传文档后生成视频", icon: FileText },
];
const MEDIA_TYPES = {
  first_frame: { label: "首帧图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  last_frame: { label: "尾帧图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  reference_image: { label: "参考图像", accept: "image/jpeg,image/png,image/bmp,image/webp", icon: FileImage, maxMb: 20 },
  reference_video: { label: "参考视频", accept: "video/mp4,video/quicktime", icon: Video, maxMb: 100 },
  reference_audio: { label: "参考音频", accept: "audio/wav,audio/mpeg", icon: FileAudio, maxMb: 15 },
  file: { label: "内容文件", accept: ".docx,.doc,.xlsx,.xls,.pptx,.ppt,.pdf,.txt,.key,.pages,.numbers,.md", icon: FileText, maxMb: 100 },
};
const IMAGE_MEDIA = new Set(["first_frame", "last_frame", "reference_image"]);
const REFERENCE_LABEL_PREFIX = { reference_image: "图", reference_video: "视频", reference_audio: "音频" };
const QUICK_PROMPT = "一只青绿色保温杯置于清晨的健身房窗边，镜头缓慢推进并环绕半周，柔和自然光突出杯身金属质感与便携吸管设计，产品广告风格，画面稳定。";
const RUNNING_STATUSES = new Set(["PENDING", "RUNNING"]);
const PROBLEM_STATUSES = new Set(["FAILED", "CANCELED", "UNKNOWN", "SUBMIT_FAILED"]);

function modelLimits(modelId) {
  return MODEL_OPTIONS.find((item) => item.id === modelId) || { maxDuration: 30, maxReferenceDuration: 15 };
}

function makeMedia(type) {
  return { id: createClientId(), type, url: "", name: "", size: 0, durationSeconds: null, uploadedModel: "", uploadError: "", validationError: "" };
}

function initialMedia(mode) {
  if (mode === "first") return [makeMedia("first_frame")];
  if (mode === "first-last") return [makeMedia("first_frame"), makeMedia("last_frame")];
  if (mode === "reference") return [makeMedia("reference_image")];
  if (mode === "edit" || mode === "extend") return [makeMedia("reference_video")];
  if (mode === "document") return [makeMedia("file")];
  return [];
}

function referenceLabel(items, item) {
  const prefix = REFERENCE_LABEL_PREFIX[item.type];
  if (!prefix) return "";
  const ordinal = items.filter((entry) => entry.type === item.type).findIndex((entry) => entry.id === item.id) + 1;
  return `${prefix}${Math.max(1, ordinal)}`;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function readVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const source = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const timeout = window.setTimeout(() => finish(new Error("读取视频时长超时")), 8000);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(source);
      if (error) reject(error);
      else resolve(value);
    }
    video.preload = "metadata";
    video.onloadedmetadata = () => Number.isFinite(video.duration) && video.duration > 0
      ? finish(null, video.duration)
      : finish(new Error("无法识别视频时长"));
    video.onerror = () => finish(new Error("无法读取视频时长，请换用标准 MP4 文件"));
    video.src = source;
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

function DirectMediaTile({ item, index, canRemove, uploading, onRemove, onSelectFile, referenceName, inputRef, currentModel }) {
  const previewDialog = useRef(null);
  const config = MEDIA_TYPES[item.type] || MEDIA_TYPES.file;
  const Icon = config.icon;
  const hasValue = typeof item.url === "string" && Boolean(item.url.trim());
  const showImage = IMAGE_MEDIA.has(item.type) && hasValue;
  const boundModelError = item.url?.startsWith("oss://") && item.uploadedModel && item.uploadedModel !== currentModel
    ? `素材绑定于 ${item.uploadedModel}，请按当前模型重新上传`
    : "";
  const itemError = item.validationError || boundModelError || item.uploadError;
  const durationLabel = Number.isFinite(item.durationSeconds) ? `${item.durationSeconds.toFixed(1)}s` : "";
  return <article className={`video-direct-media-tile ${hasValue ? "has-value" : "empty"} ${itemError ? "has-error" : ""}`}>
    <button type="button" disabled={uploading} onClick={() => showImage ? previewDialog.current?.showModal() : onSelectFile()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); onSelectFile(event.dataTransfer.files?.[0]); }} aria-label={showImage ? `放大预览${config.label} ${index + 1}` : item.url ? `更换${config.label} ${index + 1}` : `上传${config.label} ${index + 1}`}>
      {showImage ? <img src={item.url} alt={`${config.label} ${index + 1}`}/> : <span>{uploading ? <LoaderCircle className="rotating"/> : <Icon/>}<b>{uploading ? "正在读取并上传" : item.validationError || boundModelError ? "素材不符合当前模型" : item.uploadError ? "上传失败，点击重试" : config.label}</b><small title={itemError || item.name || "拖入文件或点击选择"}>{itemError || item.name || "拖入文件或点击选择"}</small></span>}
      {hasValue && <i>{showImage ? "点击放大预览" : "点击更换"}</i>}
    </button>
    <em>{referenceName || index + 1}</em>
    {canRemove && <button type="button" className="video-direct-media-remove" aria-label={`移除${config.label} ${index + 1}`} onClick={onRemove}><X/></button>}
    {item.name && <footer><b title={item.name}>{item.name}</b><small>{[durationLabel, formatBytes(item.size)].filter(Boolean).join(" · ")}</small></footer>}
    {showImage && <button type="button" className="video-reference-replace" disabled={uploading} onClick={() => onSelectFile()} aria-label={`更换${config.label} ${index + 1}`}><UploadCloud/>更换</button>}
    {showImage && <dialog ref={previewDialog} className="video-reference-lightbox" aria-label="参考图片放大预览" onClick={event => { if (event.target === event.currentTarget) previewDialog.current.close(); }}>
      <header><b>{item.name || "参考图片"}</b><button type="button" aria-label="关闭图片预览" onClick={() => previewDialog.current.close()}><X/></button></header>
      <img src={item.url} alt={item.name || "参考图片完整预览"}/>
    </dialog>}
    <input ref={inputRef} className="sr-only" type="file" accept={config.accept} onChange={(event) => { onSelectFile(event.target.files?.[0]); event.target.value = ""; }}/>
  </article>;
}

function VideoTaskPlaceholder({ run, refreshing, onRefresh, onEdit, onViewDetails }) {
  const taskStatus = run.taskStatus || "SUBMITTING";
  const failed = PROBLEM_STATUSES.has(taskStatus);
  const taskDuration = run.parameters?.duration ?? run.duration;
  const taskRatio = run.parameters?.ratio || run.ratio || "adaptive";
  const taskResolution = run.parameters?.resolution || run.resolution || "720P";
  const stage = {
    SUBMITTING: "正在创建异步视频任务",
    PENDING: "任务已进入队列，等待模型处理",
    RUNNING: "模型正在生成视频画面",
    SUCCEEDED: "视频已生成，正在写入作品列表",
    FAILED: "上游模型未返回视频，可在详情中查看完整错误",
    CANCELED: "本次任务已取消，可在详情中查看调用记录",
    UNKNOWN: "任务状态无法确认，可在详情中查看上游响应",
    SUBMIT_FAILED: "任务未成功创建，可在详情中查看具体原因",
  }[taskStatus] || "正在准备视频结果";
  const badge = failed ? "未完成" : taskStatus === "SUBMITTING" ? "创建中" : taskStatus === "PENDING" ? "排队中" : taskStatus === "SUCCEEDED" ? "整理中" : "生成中";
  return <article className={`video-asset-card video-pending-card ${failed ? "failed" : ""}`}>
    <div className="video-asset-preview video-pending-preview" aria-live="polite" aria-label={failed ? "视频生成未完成" : "视频正在生成"}>
      <span className={`video-asset-status ${failed ? "failed" : "pending"}`}>{failed ? <CircleHelp/> : <LoaderCircle className="rotating"/>}{badge}</span>
      <div className="video-pending-visual">
        <div className="video-pending-poster" aria-hidden="true"><Film/><i/><i/><i/></div>
        <b>{failed ? "本次视频没有生成" : "视频正在生成"}</b>
        <small>{stage}</small>
      </div>
      {!failed && <div className="video-pending-progress" aria-hidden="true"><i/></div>}
    </div>
    <div className="video-asset-meta"><span>{taskDuration === -1 || run.smartDuration ? "智能时长" : `${taskDuration || 5}s`}</span><span>{taskRatio}</span><span>{taskResolution}</span></div>
    <footer><div><b>{run.prompt || "未填写视频提示词"}</b><small>{run.model} · {modeLabel(run.mode)} · {formatTime(run.createdAt)}</small></div>
      {!run.local && !run.viewerReadOnly && !failed && <button type="button" className="video-card-refresh-action" disabled={refreshing} onClick={() => onRefresh(run.id)}><RefreshCw className={refreshing ? "rotating" : ""}/>刷新</button>}
      <button type="button" onClick={() => onEdit(run)}><RefreshCw/>再次创作</button><button type="button" className="video-card-icon-action" aria-label="查看视频详情" title="查看详情" onClick={() => onViewDetails(run)}><Maximize2/></button>
      {run.local && !failed && <em>正在提交</em>}
    </footer>
  </article>;
}

function VideoFailureDetail({ run, onClose, onDelete, notify }) {
  const [copied, setCopied] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  if (!run) return null;
  const errorText = String(run.errorMessage || run.response?.message || "上游服务未返回具体错误信息");
  const responseText = run.response ? JSON.stringify(run.response, null, 2) : "";
  const copyText = [
    run.errorCode ? `Error code: ${run.errorCode}` : "",
    errorText,
    responseText ? `\nUpstream response:\n${responseText}` : "",
  ].filter(Boolean).join("\n");

  async function copyFailure() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      notify?.("已复制完整错误信息");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify?.("复制失败，请手动选择错误内容");
    }
  }

  return <div className="video-failure-backdrop" onMouseDown={onClose}>
    <section className="video-failure-dialog" role="dialog" aria-modal="true" aria-label="视频任务详情" onMouseDown={(event) => event.stopPropagation()}>
      <div className="video-failure-media">
        <div className="video-failure-poster"><span><TriangleAlert/></span><b>本次视频没有生成</b><small>调用记录已保留，不会影响其他历史作品</small></div>
      </div>
      <aside className="video-failure-info">
        <header><div><h2>视频任务详情</h2><p>{run.model || "未知模型"} · {formatTime(run.createdAt)}</p></div><button type="button" aria-label="关闭详情" onClick={onClose}><X/></button></header>
        <section className="video-failure-error">
          <header><span><TriangleAlert/>完整错误</span><button type="button" className={copied ? "copied" : ""} onClick={copyFailure}>{copied ? <Check/> : <Copy/>}{copied ? "已复制" : "复制错误"}</button></header>
          {run.errorCode && <code>{run.errorCode}</code>}
          <pre>{errorText}</pre>
        </section>
        <dl className="video-failure-facts">
          <div><dt>任务状态</dt><dd>{statusLabel(run.taskStatus)}</dd></div>
          <div><dt>任务 ID</dt><dd>{run.taskId || "未创建"}</dd></div>
          <div><dt>调用模式</dt><dd>{modeLabel(run.mode)}</dd></div>
          <div><dt>地域</dt><dd>{run.region || "—"}</dd></div>
          <div><dt>模型</dt><dd>{run.model || "—"}</dd></div>
          <div><dt>请求 ID</dt><dd>{run.requestId || "—"}</dd></div>
        </dl>
        <section className="video-failure-parameters"><header>本次参数</header><pre>{JSON.stringify(run.parameters || {}, null, 2)}</pre></section>
        {responseText && <section className="video-failure-parameters"><header>上游响应</header><pre>{responseText}</pre></section>}
        {!run.viewerReadOnly && <div className="video-failure-delete">
          {!confirmingDelete ? <button type="button" onClick={() => setConfirmingDelete(true)}><Trash2/>删除本条记录</button> : <div className="video-failure-delete-confirm"><span><TriangleAlert/><span><b>确认删除这条视频任务记录？</b><small>将移除本次视频调用记录及其已归档输入素材；后台审计事件仍会保留。删除不会撤回已提交的上游任务。</small></span></span><div><button type="button" disabled={deleting} onClick={() => setConfirmingDelete(false)}>取消</button><button type="button" className="danger" disabled={deleting} onClick={async () => { setDeleting(true); try { await onDelete(run); } finally { setDeleting(false); } }}>{deleting ? <LoaderCircle className="rotating"/> : <Trash2/>}{deleting ? "正在删除" : "确认删除"}</button></div></div>}
        </div>}
      </aside>
    </section>
  </div>;
}

export function VideoGeneration({ currentUser, notify, openAssets }) {
  const [provider, setProvider] = useState(null);
  const [runs, setRuns] = useState([]);
  const [assets, setAssets] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [lastRun, setLastRun] = useState(null);
  const [detailAsset, setDetailAsset] = useState(null);
  const [detailRun, setDetailRun] = useState(null);
  const [failureDetailRun, setFailureDetailRun] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [restoringMedia, setRestoringMedia] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadingIds, setUploadingIds] = useState(new Set());
  const [inputStage, setInputStage] = useState("basic");
  const [mode, setMode] = useState("reference");
  const [model, setModel] = useState("wan3.0-video");
  const [region, setRegion] = useState("cn-beijing");
  const [prompt, setPrompt] = useState(QUICK_PROMPT);
  const [media, setMedia] = useState(() => initialMedia("reference"));
  const [resolution, setResolution] = useState("720P");
  const [ratio, setRatio] = useState("adaptive");
  const [duration, setDuration] = useState("5");
  const [smartDuration, setSmartDuration] = useState(false);
  const [durationAdjusting, setDurationAdjusting] = useState(false);
  const [audio, setAudio] = useState(true);
  const [promptExtend, setPromptExtend] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [seed, setSeed] = useState("");
  const [extraParameters, setExtraParameters] = useState("");
  const [draggingReference, setDraggingReference] = useState(false);
  const fileInputs = useRef({});
  const referenceInput = useRef(null);
  const inputScroll = useRef(null);
  const popoverRoots = useRef({});
  const backgroundRefreshActive = useRef(false);
  const [openMenu, setOpenMenu] = useState(null);

  const selectedMode = MODES.find((item) => item.id === mode) || MODES[0];
  const SelectedModeIcon = selectedMode.icon;
  const selectedModel = MODEL_OPTIONS.find((item) => item.id === model) || {
    id: model,
    label: "自定义模型",
    badge: "自定义",
    hint: "使用下方填写的模型 ID",
    maxDuration: 30,
    maxReferenceDuration: 15,
  };
  const selectedRatio = RATIO_OPTIONS.find((item) => item.id === (mode === "extend" ? "adaptive" : ratio)) || RATIO_OPTIONS[0];
  const selectedResolution = RESOLUTION_OPTIONS.find((item) => item.id === resolution) || RESOLUTION_OPTIONS[1];
  const maxDuration = selectedModel.maxDuration || 30;
  const maxReferenceDuration = selectedModel.maxReferenceDuration || 15;
  const referenceVideoDuration = media.reduce((total, item) => item.type === "reference_video" && Number.isFinite(item.durationSeconds)
    ? total + item.durationSeconds
    : total, 0);
  const displayedReferenceDuration = referenceVideoDuration > 0 ? Math.ceil(referenceVideoDuration) : 0;
  const availableOutputDuration = referenceVideoDuration > 0
    ? Math.max(2, Math.min(maxDuration, Math.floor(30 - referenceVideoDuration)))
    : maxDuration;
  const parsedDuration = Number(duration);
  const durationIsValid = smartDuration || (Number.isInteger(parsedDuration) && parsedDuration >= 2 && parsedDuration <= availableOutputDuration);
  const durationValue = Math.min(availableOutputDuration, Math.max(2, Number.parseInt(duration, 10) || 5));
  const durationProgress = (durationValue / maxDuration) * 100;
  const availableDurationProgress = (availableOutputDuration / maxDuration) * 100;
  const durationMarkers = DURATION_MARKERS.filter((marker) => marker <= maxDuration);

  useEffect(() => {
    setDurationAdjusting(false);
  }, [smartDuration, inputStage, mode, model]);

  useEffect(() => {
    if (!durationAdjusting) return undefined;
    const stopAdjusting = () => setDurationAdjusting(false);
    window.addEventListener("blur", stopAdjusting);
    return () => window.removeEventListener("blur", stopAdjusting);
  }, [durationAdjusting]);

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
    const limits = modelLimits(model);
    setDuration((current) => Number(current) > 30 ? "30" : current);
    setMedia((items) => items.map((item) => {
      if (item.type !== "reference_video") return item;
      let validationError = "";
      if (Number.isFinite(item.durationSeconds) && item.durationSeconds > limits.maxReferenceDuration) {
        validationError = `参考视频时长 ${item.durationSeconds.toFixed(1)} 秒，超过官方 ${limits.maxReferenceDuration} 秒上限`;
      } else if (referenceVideoDuration > limits.maxReferenceDuration) {
        validationError = `参考视频合计 ${referenceVideoDuration.toFixed(1)} 秒，超过官方 ${limits.maxReferenceDuration} 秒上限`;
      } else if (item.url?.startsWith("oss://") && item.uploadedModel && item.uploadedModel !== model) {
        validationError = `素材绑定于 ${item.uploadedModel}，切换模型后需重新上传`;
      }
      return item.validationError === validationError ? item : { ...item, validationError };
    }));
  }, [model, referenceVideoDuration]);

  useEffect(() => {
    if (!smartDuration && Number(duration) > availableOutputDuration) {
      setDuration(String(availableOutputDuration));
      notify(`参考视频约占 ${displayedReferenceDuration} 秒，输出时长已调整为最多 ${availableOutputDuration} 秒`);
    }
  }, [availableOutputDuration, displayedReferenceDuration, smartDuration]);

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

  const validMedia = media.filter((item) => typeof item?.url === "string" && item.url.trim() && !item.validationError && (!item.url.startsWith("oss://") || !item.uploadedModel || item.uploadedModel === model));

  async function handleFile(item, file, overrides = {}) {
    if (!file) {
      fileInputs.current[item.id]?.click();
      return;
    }
    const config = MEDIA_TYPES[item.type] || MEDIA_TYPES.file;
    if (file.size > config.maxMb * 1024 * 1024) return notify(`${config.label}不能超过 ${config.maxMb}MB`);
    const modelAtUpload = overrides.model || model;
    const regionAtUpload = overrides.region || region;
    const limitsAtUpload = modelLimits(modelAtUpload);
    setUploadingIds((ids) => new Set(ids).add(item.id));
    setMedia((items) => items.map((entry) => entry.id === item.id
      ? { ...entry, url: "", name: file.name, size: file.size, durationSeconds: null, uploadedModel: "", uploadError: "", validationError: "" }
      : entry));
    try {
      if (IMAGE_MEDIA.has(item.type)) {
        const dataUrl = await fileToDataUrl(file);
        setMedia((items) => items.map((entry) => entry.id === item.id ? { ...entry, url: dataUrl, name: file.name, size: file.size, uploadedModel: "", uploadError: "", validationError: "" } : entry));
        notify(`${file.name} 已添加`);
        return;
      }

      let durationSeconds = null;
      if (item.type === "reference_video") {
        try {
          durationSeconds = await readVideoDuration(file);
        } catch (durationError) {
          durationError.validationFailure = true;
          throw durationError;
        }
        const otherReferenceDuration = media.reduce((total, mediaItem) => mediaItem.id !== item.id && mediaItem.type === "reference_video" && Number.isFinite(mediaItem.durationSeconds)
          ? total + mediaItem.durationSeconds
          : total, 0);
        if (durationSeconds > limitsAtUpload.maxReferenceDuration || otherReferenceDuration + durationSeconds > limitsAtUpload.maxReferenceDuration) {
          const durationError = new Error(`参考视频合计 ${(otherReferenceDuration + durationSeconds).toFixed(1)} 秒，超过官方 ${limitsAtUpload.maxReferenceDuration} 秒上限`);
          durationError.validationFailure = true;
          durationError.durationSeconds = durationSeconds;
          throw durationError;
        }
      }

      const uploaded = await apiRequest("/api/videos/upload", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "X-Upload-Model": modelAtUpload,
          "X-Upload-Region": regionAtUpload,
          "X-Upload-Media-Type": item.type,
          "X-Upload-Name": encodeURIComponent(file.name),
          "X-Upload-Size": String(file.size),
        },
        body: file,
      });
      if (typeof uploaded?.url !== "string" || !uploaded.url.trim()) throw new Error("素材上传完成，但服务未返回有效地址");
      setMedia((items) => items.map((entry) => entry.id === item.id ? {
        ...entry,
        url: uploaded.url,
        name: typeof uploaded.name === "string" ? uploaded.name : file.name,
        size: Number(uploaded.size) || file.size,
        durationSeconds,
        uploadedModel: typeof uploaded.uploadedModel === "string" ? uploaded.uploadedModel : modelAtUpload,
        mimeType: typeof uploaded.mimeType === "string" ? uploaded.mimeType : file.type,
        expiresAt: uploaded.expiresAt || "",
        archiveKey: uploaded.archiveKey || "",
        uploadError: "",
        validationError: model === modelAtUpload ? "" : "上传期间模型已切换，请按当前模型重新上传",
      } : entry));
      notify(`${file.name} 已上传`);
    } catch (uploadError) {
      const rawMessage = uploadError instanceof Error ? uploadError.message : "素材上传失败";
      const message = /failed to fetch|load failed|networkerror/i.test(rawMessage)
        ? "上传服务暂时不可用，请稍后重试"
        : rawMessage;
      setMedia((items) => items.map((entry) => entry.id === item.id ? {
        ...entry,
        url: "",
        durationSeconds: Number.isFinite(uploadError.durationSeconds) ? uploadError.durationSeconds : entry.durationSeconds,
        uploadError: uploadError.validationFailure ? "" : message,
        validationError: uploadError.validationFailure ? message : "",
      } : entry));
      notify(message);
    } finally {
      setUploadingIds((ids) => { const next = new Set(ids); next.delete(item.id); return next; });
    }
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setMedia(initialMedia(nextMode));
    if (nextMode === "extend") setRatio("adaptive");
    setOpenMenu(null);
  }

  function updateDurationFromSlider(value) {
    setSmartDuration(false);
    // The visible scale starts at zero; selectable and submitted durations do not.
    setDuration(String(Math.max(2, Math.min(Number(value), availableOutputDuration))));
  }

  function selectModel(nextModel) {
    setModel(nextModel);
    setOpenMenu(null);
  }

  function snapDurationToMarker(value) {
    const numericValue = Number(value);
    if (numericValue === availableOutputDuration) return;
    const nearestMarker = Math.round(numericValue / 5) * 5;
    if (nearestMarker >= 5 && nearestMarker <= availableOutputDuration && Math.abs(numericValue - nearestMarker) <= 1) setDuration(String(nearestMarker));
  }

  async function addReferenceFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const limits = { reference_image: 10, reference_video: 5, reference_audio: 5 };
    const currentCounts = Object.fromEntries(Object.keys(limits).map((type) => [type, media.filter((item) => item.type === type && (item.url || item.name)).length]));
    let totalCount = Object.values(currentCounts).reduce((sum, count) => sum + count, 0);
    const additions = [];
    for (const file of files) {
      const type = file.type.startsWith("image/") ? "reference_image" : file.type.startsWith("video/") ? "reference_video" : file.type.startsWith("audio/") ? "reference_audio" : null;
      if (!type) {
        notify(`${file.name} 不是支持的图片、视频或音频`);
        continue;
      }
      if (currentCounts[type] >= limits[type] || totalCount >= 20) {
        notify(`${MEDIA_TYPES[type].label}已达到当前数量上限`);
        continue;
      }
      if (file.size > MEDIA_TYPES[type].maxMb * 1024 * 1024) {
        notify(`${file.name} 超过 ${MEDIA_TYPES[type].maxMb}MB`);
        continue;
      }
      currentCounts[type] += 1;
      totalCount += 1;
      additions.push({ item: { ...makeMedia(type), name: file.name, size: file.size }, file });
    }
    if (!additions.length) return;
    setMedia((items) => [...items.filter((item) => item.url || item.name), ...additions.map(({ item }) => item)]);
    await Promise.all(additions.map(({ item, file }) => handleFile(item, file)));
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
    const draftRun = {
      id: createClientId("local-"),
      local: true,
      taskStatus: "SUBMITTING",
      createdAt: new Date().toISOString(),
      prompt: prompt.trim(),
      model: model.trim(),
      mode,
      smartDuration,
      parameters: {
        duration: smartDuration ? -1 : Number(duration),
        ratio: mode === "extend" ? "adaptive" : ratio,
        resolution,
      },
    };
    setPendingSubmission(draftRun);
    setSubmitting(true);
    try {
      const result = await apiRequest("/api/videos/tasks", {
        method: "POST",
        body: JSON.stringify({
          mode, model, region, prompt,
          media: validMedia.map(({ type, url, name, size, durationSeconds, uploadedModel, mimeType, expiresAt, archiveKey }) => ({ type, url, name, size, durationSeconds, uploadedModel, mimeType, expiresAt, archiveKey })),
          resolution, ratio: mode === "extend" ? "adaptive" : ratio, duration, smartDuration,
          audio, promptExtend, watermark, seed, extraParameters,
        }),
      });
      setLastRun(result.run);
      setSelectedRunId(result.run.id);
      setPendingSubmission(null);
      await refreshRuns().catch(() => {});
      notify(`异步视频任务已创建 · ${result.run.taskId}`);
    } catch (requestError) {
      setPendingSubmission({ ...draftRun, taskStatus: "SUBMIT_FAILED", errorMessage: requestError.message });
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

  const runningRunKey = [...new Set([lastRun, ...runs]
    .filter((run) => run?.id && !run.viewerReadOnly && RUNNING_STATUSES.has(run.taskStatus))
    .map((run) => run.id))].join("|");

  useEffect(() => {
    const ids = runningRunKey ? runningRunKey.split("|") : [];
    if (!ids.length) return undefined;
    let disposed = false;
    async function refreshRunningRuns() {
      if (backgroundRefreshActive.current) return;
      backgroundRefreshActive.current = true;
      try {
        const refreshed = await Promise.allSettled(ids.map((id) => apiRequest(`/api/video-runs/${encodeURIComponent(id)}/refresh`, { method: "POST" })));
        if (disposed) return;
        const current = refreshed.find((result) => result.status === "fulfilled" && result.value?.id === lastRun?.id);
        if (current?.status === "fulfilled") setLastRun(current.value);
        await refreshRuns();
      } finally {
        backgroundRefreshActive.current = false;
      }
    }
    refreshRunningRuns();
    const timer = window.setInterval(refreshRunningRuns, 15000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [runningRunKey]);

  async function openRun(id, { closeDetail = false } = {}) {
    try {
      const run = await apiRequest(`/api/video-runs/${encodeURIComponent(id)}`);
      const restoredMode = videoRecreationMode(run);
      setLastRun(run); setSelectedRunId(run.id); setMode(restoredMode); setModel(run.model);
      setRegion(run.region); setPrompt(run.prompt || "");
      const restored = (run.inputMedia || []).map((item) => ({
        ...makeMedia(item.type),
        ...item,
        url: "",
        validationError: item.mediaPath ? "" : "历史原文件未归档，请重新上传",
      }));
      setMedia(restored.length ? restored : initialMedia(restoredMode));
      setResolution(run.parameters?.resolution || "720P"); setRatio(run.parameters?.ratio || "adaptive");
      setSmartDuration(run.parameters?.duration === -1); setDuration(run.parameters?.duration === -1 ? "5" : String(run.parameters?.duration || 5));
      setAudio(run.parameters?.audio ?? true); setPromptExtend(run.parameters?.prompt_extend ?? true);
      setWatermark(run.parameters?.watermark ?? false); setSeed(run.parameters?.seed?.toString() || "");
      const { resolution: _r, ratio: _a, duration: _d, audio: _au, prompt_extend: _p, watermark: _w, seed: _s, ...extra } = run.parameters || {};
      setExtraParameters(Object.keys(extra).length ? JSON.stringify(extra, null, 2) : "");
      setInputStage("basic");
      if (closeDetail) {
        setDetailAsset(null);
        setDetailRun(null);
      }
      inputScroll.current?.scrollTo({ top: 0, behavior: "smooth" });

      const archived = restored.filter((item) => item.mediaPath);
      const unavailableCount = restored.length - archived.length;
      if (!archived.length) {
        notify(unavailableCount ? `参数已恢复；${unavailableCount} 项旧参考素材需要重新上传` : "视频参数已恢复，可以继续修改");
        return run;
      }
      setRestoringMedia(true);
      notify(`参数已恢复，正在恢复 ${archived.length} 项参考素材…`);
      let restoredCount = 0;
      await Promise.all(archived.map(async (item) => {
        try {
          const blob = await fetchAuthenticatedMedia(item.mediaPath);
          const file = new File([blob], item.name || `历史参考素材-${restoredCount + 1}`, { type: item.mimeType || blob.type || "application/octet-stream" });
          await handleFile(item, file, { model: run.model, region: run.region });
          restoredCount += 1;
        } catch (error) {
          setMedia((items) => items.map((entry) => entry.id === item.id ? { ...entry, validationError: "本地参考素材恢复失败，请重新上传" } : entry));
        }
      }));
      notify(restoredCount === archived.length && !unavailableCount
        ? `参数和 ${restoredCount} 项参考素材已恢复`
        : `参数已恢复，${restoredCount} 项素材可用，${archived.length - restoredCount + unavailableCount} 项需要重新上传`);
      return run;
    } catch (requestError) { notify(requestError.message); }
    finally { setRestoringMedia(false); }
  }

  function recreateRun(run) {
    setFailureDetailRun(null);
    if (run.local) {
      setInputStage("basic");
      return;
    }
    openRun(run.id);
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

  async function openFailureDetails(run) {
    setFailureDetailRun(run);
    if (run.local) return;
    try {
      setFailureDetailRun(await apiRequest(`/api/video-runs/${encodeURIComponent(run.id)}`));
    } catch (requestError) {
      notify(requestError.message);
    }
  }

  async function deleteDetailAsset(asset) {
    await apiRequest(`/api/assets/${encodeURIComponent(asset.id)}`, { method: "DELETE" });
    setAssets((items) => items.filter((item) => item.id !== asset.id));
    setLastRun((current) => current?.id === asset.sourceRunId ? null : current);
    setDetailAsset(null);
    setDetailRun(null);
    notify("视频作品已删除，模型调用审计记录已保留");
  }

  async function deleteFailureRun(run) {
    await apiRequest(`/api/video-runs/${encodeURIComponent(run.id)}`, { method: "DELETE" });
    setRuns((items) => items.filter((item) => item.id !== run.id));
    setLastRun((current) => current?.id === run.id ? null : current);
    setSelectedRunId((current) => current === run.id ? null : current);
    setFailureDetailRun(null);
    notify("未完成的视频记录已删除，后台审计记录仍保留");
  }

  const missingMedia = mode !== "text" && (!media.length || media.some((item) => typeof item?.url !== "string" || !item.url.trim() || item.validationError || (item.url.startsWith("oss://") && item.uploadedModel && item.uploadedModel !== model)));
  const canSubmit = model.trim() && durationIsValid && (prompt.trim() || validMedia.length) && !missingMedia && !uploadingIds.size && !submitting && !restoringMedia;
  const referenceMedia = mode === "reference" ? media.filter((item) => item.url || item.name) : [];
  const assetRunIds = new Set(assets.map((asset) => asset.sourceRunId).filter(Boolean));
  const taskEntries = visibleVideoTasks({ pendingSubmission, lastRun, runs, assetRunIds });
  const orderedAssets = newestFirst(assets);
  const activeTaskCount = taskEntries.filter((run) => !PROBLEM_STATUSES.has(run.taskStatus)).length;

  return <div className="text-tool-layout developer-playground video-playground model-tool-workspace">
    <aside className="text-input-panel">
      <nav className="text-input-stage-tabs" aria-label="视频调用配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => { setInputStage("basic"); setOpenMenu(null); }}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => { setInputStage("advanced"); setOpenMenu(null); }}><span>2</span>高级参数</button>
      </nav>
      <div className="text-input-scroll" ref={inputScroll}>
        {inputStage === "basic" && <div className="text-stage-content" key="video-basic">
          <section className="text-input-card video-mode-card video-popover-card" ref={(node) => { popoverRoots.current.mode = node; }}>
            <InputCardHeading icon={WandSparkles} title="调用模式"/>
            <div className="image-popover-field video-call-mode-field">
              <button type="button" className="image-popover-trigger video-mode-trigger" aria-haspopup="menu" aria-expanded={openMenu === "mode"} onClick={() => setOpenMenu((current) => current === "mode" ? null : "mode")}><i><SelectedModeIcon/></i><span><b>{selectedMode.label}</b><small>{selectedMode.short}</small></span><ChevronDown/></button>
              {openMenu === "mode" && <div className="image-preset-menu video-mode-menu" role="menu" aria-label="选择视频调用模式">{MODES.map((item) => { const Icon = item.icon; return <button type="button" role="menuitemradio" aria-checked={mode === item.id} className={mode === item.id ? "active" : ""} key={item.id} onClick={() => switchMode(item.id)}><i><Icon/></i><span><b>{item.label}</b><small>{item.short}</small></span>{mode === item.id && <Check/>}</button>; })}</div>}
            </div>
          </section>

          {mode !== "text" && <section className="text-input-card video-media-card">
            <InputCardHeading icon={UploadCloud} title="参考素材"/>
            {mode === "reference" ? <>
              <button type="button" className={`text-dropzone image-dropzone video-reference-dropzone ${draggingReference ? "dragging" : ""}`} onClick={() => referenceInput.current?.click()} onDragOver={(event) => { event.preventDefault(); setDraggingReference(true); }} onDragLeave={() => setDraggingReference(false)} onDrop={(event) => { event.preventDefault(); setDraggingReference(false); addReferenceFiles(event.dataTransfer.files); }}><UploadCloud/><b>拖入参考素材或点击选择</b><small>支持多选图片、视频和音频</small></button>
              <input ref={referenceInput} className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/bmp,image/webp,video/mp4,video/quicktime,audio/wav,audio/mpeg" onChange={(event) => { addReferenceFiles(event.target.files); event.target.value = ""; }}/>
              {referenceMedia.length > 0 && <div className="video-direct-media-grid reference-grid">{referenceMedia.map((item, index) => <DirectMediaTile key={item.id} item={item} index={index} canRemove uploading={uploadingIds.has(item.id)} currentModel={model} referenceName={referenceLabel(referenceMedia, item)} inputRef={(node) => { fileInputs.current[item.id] = node; }} onRemove={() => setMedia((items) => items.filter((entry) => entry.id !== item.id))} onSelectFile={(file) => handleFile(item, file)}/>)}</div>}
            </> : <div className={`video-direct-media-grid ${media.length === 2 ? "two-slots" : "single-slot"}`}>{media.map((item, index) => <DirectMediaTile key={item.id} item={item} index={index} canRemove={false} uploading={uploadingIds.has(item.id)} currentModel={model} inputRef={(node) => { fileInputs.current[item.id] = node; }} onRemove={() => {}} onSelectFile={(file) => handleFile(item, file)}/>)}</div>}
          </section>}

          <section className="text-input-card prompt-card video-prompt-card">
            <InputCardHeading icon={Video} title="视频提示词"/>
            <PromptEditor label="视频提示词" value={prompt} minHeight={154} maxLength={20000} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(); }} placeholder="描述主体、动作、镜头、光线、声音或编辑 / 延长意图；可按“图1 / 视频1 / 音频1”引用素材…"/>
          </section>

          <section className="text-input-card video-output-card video-popover-card" ref={(node) => { popoverRoots.current.output = node; }}>
            <InputCardHeading icon={Film} title="常用输出"/>
            <div className="image-compact-presets video-output-presets">
              <div className="image-popover-field">
                <button type="button" className="image-popover-trigger ratio-popover-trigger" disabled={mode === "extend"} aria-label="视频比例" aria-haspopup="menu" aria-expanded={openMenu === "ratio"} onClick={() => setOpenMenu((current) => current === "ratio" ? null : "ratio")}><AspectRatioGlyph ratio={selectedRatio.id}/><span><b>{selectedRatio.label}</b><small>{mode === "extend" ? "延长模式固定自适应画幅" : selectedRatio.hint}</small></span><ChevronDown/></button>
                {openMenu === "ratio" && <div className="image-preset-menu ratio-preset-menu" role="menu" aria-label="选择视频画面比例">{RATIO_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={ratio === item.id} className={ratio === item.id ? "active" : ""} key={item.id} onClick={() => { setRatio(item.id); setOpenMenu(null); }}><AspectRatioGlyph ratio={item.id}/><span><b>{item.id === "adaptive" ? item.label : item.id}</b><small>{item.id === "adaptive" ? item.hint : item.label}</small></span>{ratio === item.id && <Check/>}</button>)}</div>}
              </div>
              <div className="image-popover-field">
                <button type="button" className="image-popover-trigger" aria-label="视频画质" aria-haspopup="menu" aria-expanded={openMenu === "resolution"} onClick={() => setOpenMenu((current) => current === "resolution" ? null : "resolution")}><span><b>{selectedResolution.label}</b><small>{selectedResolution.hint}</small></span><ChevronDown/></button>
                {openMenu === "resolution" && <div className="image-preset-menu image-quality-menu" role="menu" aria-label="选择视频画质">{RESOLUTION_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={resolution === item.id} className={resolution === item.id ? "active" : ""} key={item.id} onClick={() => { setResolution(item.id); setOpenMenu(null); }}><span><b>{item.label}</b><small>{item.hint}</small></span>{resolution === item.id && <Check/>}</button>)}</div>}
              </div>
            </div>
            <div className={`video-duration-control video-duration-compact ${smartDuration ? "smart" : "fixed"}${durationAdjusting && !smartDuration ? " adjusting" : ""}`}>
              <header><span><b>视频时长</b><span className="video-duration-readout">{smartDuration ? "自动" : `${durationValue} 秒`}</span></span><div className="video-duration-mode-switch" role="group" aria-label="视频时长方式"><button type="button" className={smartDuration ? "active" : ""} aria-pressed={smartDuration} onClick={() => setSmartDuration(true)}><Sparkles/>智能</button><button type="button" className={!smartDuration ? "active" : ""} aria-pressed={!smartDuration} onClick={() => setSmartDuration(false)}><Clock3/>固定</button></div></header>
              <div className="video-duration-axis" style={{ "--video-duration-available": `${availableDurationProgress}%` }}>
                {!smartDuration && <output className="video-duration-value" style={{ left: `calc(${durationProgress}% + ${17 - durationProgress * .34}px)` }} aria-hidden="true">{durationValue} 秒</output>}
                <input type="range" min="0" max={maxDuration} step="1" value={durationValue} disabled={smartDuration} style={{ "--video-duration-progress": `${durationProgress}%` }} aria-label={`固定视频时长，当前最长 ${availableOutputDuration} 秒`} aria-valuemin={2} aria-valuemax={availableOutputDuration} aria-valuetext={`${durationValue} 秒`}
                  onInput={(event) => updateDurationFromSlider(event.target.value)}
                  onChange={(event) => updateDurationFromSlider(event.target.value)}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || smartDuration) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDurationAdjusting(true);
                  }}
                  onPointerUp={(event) => { if (event.button === 0) snapDurationToMarker(event.currentTarget.value); setDurationAdjusting(false); }}
                  onPointerCancel={() => setDurationAdjusting(false)}
                  onLostPointerCapture={() => setDurationAdjusting(false)}
                  onKeyDown={(event) => { if (DURATION_ADJUST_KEYS.has(event.key)) setDurationAdjusting(true); }}
                  onKeyUp={(event) => { if (DURATION_ADJUST_KEYS.has(event.key)) setDurationAdjusting(false); }}
                  onBlur={() => setDurationAdjusting(false)}/>
                {referenceVideoDuration > 0 && availableOutputDuration < maxDuration && <div className="video-duration-limit-mask" style={{ left: `calc(${availableDurationProgress}% + ${17 - (availableDurationProgress * 0.34)}px)` }} data-reason={`参考视频约占 ${displayedReferenceDuration} 秒；参考视频与输出视频合计不能超过 30 秒，因此当前最多生成 ${availableOutputDuration} 秒。`} aria-label="不可选时长：参考视频与输出视频合计不能超过 30 秒"/>}
                <div className="video-duration-markers" aria-hidden="true">{durationMarkers.map((marker) => <i key={marker} style={{ left: `${(marker / maxDuration) * 100}%` }}><em/><small>{marker}s</small></i>)}</div>
              </div>
            </div>
            <div className={`video-basic-audio${audio ? " enabled" : ""}`}><ToggleParameter label="生成声音" checked={audio} onChange={setAudio} hint="开启生成声音，关闭生成无声视频"/></div>
          </section>
        </div>}

        {inputStage === "advanced" && <div className="text-stage-content" key="video-advanced">
          <section className="text-input-card options-card developer-options video-options-card video-popover-card" ref={(node) => { popoverRoots.current.model = node; }}>
            <InputCardHeading icon={Settings2} title="模型版本"/>
            <div className="image-popover-field video-model-selector">
              <span><b>推荐视频模型</b><small>可反复切换</small></span>
              <button type="button" className="text-model-popover-trigger video-model-trigger" aria-haspopup="menu" aria-expanded={openMenu === "model"} onClick={() => setOpenMenu((current) => current === "model" ? null : "model")}><span><b>{selectedModel.label}<em>{selectedModel.badge}</em></b><small>{model}</small></span><ChevronDown/></button>
              {openMenu === "model" && <div className="image-preset-menu video-model-menu" role="menu" aria-label="选择视频模型">{MODEL_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => selectModel(item.id)}><span><b>{item.label}<em>{item.badge}</em></b><small>{item.hint}</small><code>{item.id}</code></span>{model === item.id && <Check/>}</button>)}</div>}
            </div>
            <label className="model-field video-custom-model-field"><span><code>model</code><small>需要测试其他版本时填写模型 ID</small></span><div><input value={model} onChange={(event) => setModel(event.target.value)} placeholder="wan3.0-video"/></div></label>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>model</code> 两个版本都支持最长 30 秒输出；Prime 的功能相同但生成更快。参考视频单段及合计最多 15 秒，有视频输入时，参考视频与输出视频合计不能超过 30 秒。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <InputCardHeading icon={Settings2} title="地域与服务"/>
            <label className="developer-parameter video-region-field"><span><code>region</code><small>模型、Workspace 与 API Key 同地域</small></span><select value={region} onChange={(event) => setRegion(event.target.value)}>{REGIONS.map(([value, label]) => <option value={value} key={value}>{value} · {label}</option>)}</select></label>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>region</code> 选择百炼服务所在地域，必须与 Workspace 和 API Key 的开通地域一致。它只决定请求端点，不会写进模型生成参数。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <InputCardHeading icon={Zap} title="生成优化"/>
            <div className="image-toggle-grid video-toggle-grid video-generation-toggle-grid">
              <ToggleParameter label="prompt_extend" checked={promptExtend} onChange={setPromptExtend} hint="自动补全提示词细节"/>
              <ToggleParameter label="watermark" checked={watermark} onChange={setWatermark} hint="在结果中添加平台水印"/>
            </div>
            <div className="parameter-compatibility-note"><CircleHelp/><span><code>prompt_extend</code> 会让模型补充镜头、动作和画面细节；需要严格执行原提示词时可关闭。<code>watermark</code> 控制服务商水印，默认关闭。</span></div>
          </section>

          <section className="text-input-card options-card developer-options video-options-card">
            <InputCardHeading icon={Code2} title="高级兼容参数"/>
            <NumberParameter label="seed" value={seed} onChange={setSeed} min="0" max="2147483647" hint="可选 · 留空不发送"/>
            <label className="image-extra-field"><span><code>extra_parameters</code><small>JSON 对象 · 后端透传</small></span><textarea value={extraParameters} onChange={(event) => setExtraParameters(event.target.value)} placeholder={'{\n  "provider_specific_field": true\n}'}/></label>
            <div className="parameter-reference">
              <p><code>seed</code><span>固定随机种子便于复现相近结果；留空时由模型随机生成。不同模型不保证完全一致。</span></p>
              <p><code>extra_parameters</code><span>用于试验服务商新增字段；只接受 JSON 对象，填写内容会原样合并到模型参数中。</span></p>
              <p><code>异步任务</code><span>创建后约每 15 秒查询一次；任务 ID 与上游结果 URL 通常只保证 24 小时有效，成功结果会自动尝试归档。</span></p>
            </div>
          </section>
        </div>}
      </div>
      <footer className="text-submit-footer video-submit-footer">
        <button type="button" disabled={!canSubmit} onClick={submit}>{submitting ? <LoaderCircle className="rotating"/> : <Zap/>}<span className="submit-credit-label"><b>{submitting ? "正在创建异步任务" : "调用视频生成模型"}</b><CreditCost action="model.video.generate" details={{ model, duration: smartDuration ? -1 : Number(duration), smartDuration, resolution }}/></span><ArrowUp/></button>
        <small><i className={provider?.hasApiKey ? "connected" : ""}/>{provider?.hasApiKey ? `${provider.name} · 同一 API Key · ${modeLabel(mode)}` : "服务商尚未配置"}</small>
      </footer>
    </aside>

    <section className="text-conversation-panel video-result-panel">
      <ModelResultHeader title="视频记录" summary={`${assets.length} 个视频 · ${runs.length} 次调用${activeTaskCount ? ` · ${activeTaskCount} 个生成中` : ""}`}>
        <button type="button" className="asset-library-link" aria-label="资产库" title="资产库" onClick={openAssets}><FolderArchive/><span className="model-action-label">资产库</span></button>
      </ModelResultHeader>
      <div className="video-assets-surface">
        {(taskEntries.length || assets.length) ? <div className="video-assets-grid">
          {taskEntries.map((run) => <VideoTaskPlaceholder run={run} refreshing={refreshing} onRefresh={refreshRun} onEdit={recreateRun} onViewDetails={openFailureDetails} key={run.id}/>)}
          {orderedAssets.map((asset) => {
          const assetRatio = asset.metadata?.usage?.ratio || asset.metadata?.parameters?.ratio || "adaptive";
          const assetDuration = asset.metadata?.usage?.duration ?? asset.metadata?.parameters?.duration;
          return <article className="video-asset-card" key={asset.id}>
            <VideoAssetPreview asset={asset} onOpen={openAsset}/>
            <div className="video-asset-meta"><span>{assetDuration === -1 || assetDuration == null ? "智能时长" : `${assetDuration}s`}</span><span>{assetRatio}</span></div>
            <footer><div><b>{asset.prompt || asset.title || "未命名视频"}</b><small>{asset.model} · {formatTime(asset.createdAt)}</small></div><button type="button" onClick={() => openRun(asset.sourceRunId)}><RefreshCw/>再次创作</button><button type="button" className="video-card-icon-action" aria-label="查看视频详情" onClick={() => openAsset(asset)}><Maximize2/></button></footer>
          </article>;
        })}</div> : <div className="video-assets-empty"><span><Film/></span><h3>最近生成的视频会出现在这里</h3><p>点击生成后会先显示任务卡片与生成中画面，视频完成后原位替换为真实作品。</p><button type="button" onClick={openAssets}><Archive/>查看全局资产库</button></div>}
      </div>
      <footer className="text-workspace-footer developer-footer video-workspace-footer"><span><Database/>SQLite 已持久化 · video_runs / assets</span><b>{assets.filter((asset) => asset.isLocal).length}/{assets.length} 已保存原始视频</b></footer>
    </section>
    <AssetDetail asset={detailAsset} run={detailRun} notify={notify} onDelete={detailAsset?.ownerUserId === currentUser?.id ? deleteDetailAsset : null} onRecreate={(asset) => openRun(asset.sourceRunId, { closeDetail: true })} onClose={() => setDetailAsset(null)}/>
    <VideoFailureDetail run={failureDetailRun} notify={notify} onDelete={deleteFailureRun} onClose={() => setFailureDetailRun(null)}/>
  </div>;
}
