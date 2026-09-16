import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Code2,
  Database,
  Download,
  FileImage,
  FolderArchive,
  FolderOpen,
  FolderPlus,
  Grid2X2,
  Image as ImageIcon,
  Images,
  List,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  UserRound,
  UploadCloud,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { apiRequest, apiUrl, createClientId, fetchAuthenticatedMedia, getProvider } from "./api.js";
import { AssetDetail, assetDownloadProps, useAssetMediaUrl, useMediaUrl } from "./AssetLibrary.jsx";
import { getStandardCharacterSource, STANDARD_CHARACTER_CATALOG } from "./CollectionLibraries.jsx";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { CreditCost } from "./credit-preview.jsx";
import { PromptEditor } from "./PromptEditor.jsx";

const GENERATED_IMAGE_DRAG_TYPE = "application/x-yingyan-generated-image";
const IMAGE_PENDING_STORAGE_KEY = "yingyan.image.pending-generations";
const LEGACY_IMAGE_PENDING_STORAGE_KEY = "yingyan.image.pending-generation";
const IMAGE_PENDING_MAX_AGE = 30 * 60 * 1000;

function readPendingGenerations() {
  if (typeof window === "undefined") return [];
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(IMAGE_PENDING_STORAGE_KEY) || "null");
    const legacy = JSON.parse(window.sessionStorage.getItem(LEGACY_IMAGE_PENDING_STORAGE_KEY) || "null");
    const values = Array.isArray(stored) ? stored : stored?.id ? [stored] : legacy?.id ? [legacy] : [];
    const current = values.filter((value) => value?.id
      && ["running", "finishing", "failed"].includes(value.status)
      && Number.isFinite(value.startedAt)
      && Date.now() - value.startedAt <= IMAGE_PENDING_MAX_AGE);
    window.sessionStorage.removeItem(LEGACY_IMAGE_PENDING_STORAGE_KEY);
    if (current.length !== values.length) {
      if (current.length) window.sessionStorage.setItem(IMAGE_PENDING_STORAGE_KEY, JSON.stringify(current));
      else window.sessionStorage.removeItem(IMAGE_PENDING_STORAGE_KEY);
    }
    return current;
  } catch {
    return [];
  }
}

function storePendingGenerations(values) {
  if (typeof window === "undefined") return;
  if (!values?.length) window.sessionStorage.removeItem(IMAGE_PENDING_STORAGE_KEY);
  else window.sessionStorage.setItem(IMAGE_PENDING_STORAGE_KEY, JSON.stringify(values));
}

function ImageGalleryAsset({ asset, onOpen, onAddToMaterials, materialState = "idle" }) {
  const source = useAssetMediaUrl(asset);
  function startReferenceDrag(event) {
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(GENERATED_IMAGE_DRAG_TYPE, JSON.stringify({
      id: asset.id,
      name: `生成作品-${asset.id}.png`,
      mimeType: asset.mimeType || "image/png",
      byteSize: asset.byteSize || 0,
      source: `/api/assets/${encodeURIComponent(asset.id)}/media`,
      isLocal: Boolean(asset.isLocal),
    }));
    event.currentTarget.classList.add("dragging-reference");
  }
  return <article className="image-gallery-card">
    <div className="image-gallery-preview"><button type="button" className="image-gallery-open" draggable={Boolean(source)} aria-label="查看图像详情，可拖到左侧作为参考图" title="点击查看详情，或拖到左侧作为参考图" onDragStart={startReferenceDrag} onDragEnd={(event) => event.currentTarget.classList.remove("dragging-reference")} onClick={() => onOpen(asset)}><img src={source || undefined} alt={asset.prompt || "模型生成图像"}/></button><span className="completed"><CircleCheck/>已完成</span><div className="image-gallery-actions"><a className="image-gallery-action image-gallery-download" {...assetDownloadProps(asset)} href={source || undefined} aria-disabled={!source} aria-label="下载原始图像" title="下载原始图像"><Download/></a><button type="button" className={`image-gallery-action image-gallery-material ${materialState === "added" ? "added" : ""}`} disabled={!onAddToMaterials || materialState === "adding" || materialState === "added"} aria-label={materialState === "added" ? "已添加到素材库" : "添加到素材库"} title={materialState === "added" ? "已添加到素材库" : "添加到素材库"} onClick={() => onAddToMaterials?.(asset)}>{materialState === "adding" ? <LoaderCircle className="rotating"/> : materialState === "added" ? <Check/> : <FolderPlus/>}</button></div></div>
    <footer><div><b>{asset.prompt || asset.title || "未命名图像"}</b><small>{asset.model} · {formatTime(asset.createdAt)}</small></div><button type="button" aria-label="查看详情" onClick={() => onOpen(asset)}><ChevronRight/></button></footer>
  </article>;
}

function LibraryReferencePreview({ item, kind }) {
  const builtInSource = kind === "character" ? getStandardCharacterSource(item) : "";
  const rawSource = item.mediaPath ? apiUrl(item.mediaPath) : builtInSource;
  const source = useMediaUrl(rawSource, Boolean(item.mediaPath));
  const FallbackIcon = kind === "character" ? UserRound : ImageIcon;
  return <span className={`image-library-picker-thumb ${kind}`}>
    {source ? <img src={source} alt="" loading="lazy"/> : rawSource ? <LoaderCircle className="rotating"/> : <FallbackIcon/>}
  </span>;
}

const STABLE_IMAGE_MODELS = [
  { id: "qwen-image-3.0", name: "Qwen Image 3.0", badge: "性价比", description: "生成与编辑兼备，1K / 2K 输出同价", group: "recommended" },
  { id: "qwen-image-3.0-pro", name: "Qwen Image 3.0 Pro", badge: "高质量", description: "复杂版面、小字和多语言渲染更强", group: "recommended" },
  { id: "wan2.7-image", name: "Wan 2.7 Image", badge: "均衡", description: "支持生成与编辑，最高 2K", group: "recommended" },
  { id: "wan2.7-image-pro", name: "Wan 2.7 Image Pro", badge: "4K", description: "品牌色与多图一致性，文生图最高 4K", group: "recommended" },
  { id: "z-image-turbo", name: "Z-Image Turbo", badge: "最低价", description: "快速低成本写实生成，仅支持文生图", group: "recommended" },
  { id: "qwen-image-2.0", name: "Qwen Image 2.0", badge: "兼容", description: "上一代通用生成与编辑模型", group: "compatibility" },
  { id: "qwen-image-2.0-pro", name: "Qwen Image 2.0 Pro", badge: "兼容", description: "上一代高质量生成与编辑模型", group: "compatibility" },
  { id: "qwen-image-edit-plus", name: "Qwen Image Edit Plus", badge: "仅编辑", description: "面向常规参考图编辑", group: "compatibility" },
  { id: "qwen-image-edit-max", name: "Qwen Image Edit Max", badge: "仅编辑", description: "面向高质量参考图编辑", group: "compatibility" },
  { id: "qwen-image-max", name: "Qwen Image Max", badge: "仅生成", description: "经典高质量文生图模型", group: "compatibility" },
];

const IMAGE_MODEL_META = new Map(STABLE_IMAGE_MODELS.map((item, index) => [item.id, { ...item, order: index }]));
const IMAGE_MODEL_SNAPSHOT_PATTERN = /-(\d{4}-\d{2}-\d{2})$/;

function isImageCatalogModel(item) {
  const id = item?.id?.toLowerCase?.() || "";
  if (!id || /(video|embedding|tts|speech|asr|ocr)/.test(id)) return false;
  return /((^|[\/-])image($|[-._])|dall-e|imagen|stable-diffusion|sdxl|flux|ideogram)/.test(id);
}

function describeImageModel(item) {
  const id = item.id;
  const known = IMAGE_MODEL_META.get(id);
  return {
    ...item,
    name: known?.name || id,
    badge: known?.badge || "目录",
    description: known?.description || "服务商目录返回的图像模型",
    group: known?.group || "compatibility",
    order: known?.order ?? 999,
  };
}

function getImageModels(models) {
  return models.filter((item) => isImageCatalogModel(item) && !IMAGE_MODEL_SNAPSHOT_PATTERN.test(item.id)).map(describeImageModel).sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

const ASPECT_PRESETS = [
  { id: "auto", label: "自动", name: "智能构图" },
  { id: "1:1", label: "1:1", name: "方形" },
  { id: "4:3", label: "4:3", name: "横图" },
  { id: "3:4", label: "3:4", name: "竖图" },
  { id: "16:9", label: "16:9", name: "宽屏" },
  { id: "9:16", label: "9:16", name: "竖屏" },
];

const RESOLUTION_PRESETS = [
  { id: "fast", label: "快速预览", hint: "更快验证构图" },
  { id: "standard", label: "标准成图", hint: "日常生成推荐" },
  { id: "fine", label: "精细输出", hint: "更高像素细节" },
];

const SIZE_PRESET_MATRIX = {
  fast: {
    "1:1": "1024*1024",
    "4:3": "1024*768",
    "3:4": "768*1024",
    "16:9": "1344*768",
    "9:16": "768*1344",
  },
  standard: {
    "1:1": "1536*1536",
    "4:3": "1536*1152",
    "3:4": "1152*1536",
    "16:9": "1792*1024",
    "9:16": "1024*1792",
  },
  fine: {
    "1:1": "2048*2048",
    "4:3": "2368*1728",
    "3:4": "1728*2368",
    "16:9": "2688*1536",
    "9:16": "1536*2688",
  },
};

const QUICK_PROMPT = "一张极简白底电商主图：磨砂银色保温杯置于浅灰石材台面，柔和棚拍光，产品居中，保留充足留白，真实材质，高级商业摄影。";

const GENERATION_PHASES = [
  { afterMs: 0, label: "正在提交生成请求", progress: 16 },
  { afterMs: 1200, label: "模型正在解析画面", progress: 38 },
  { afterMs: 4500, label: "正在生成并完善细节", progress: 66 },
  { afterMs: 12000, label: "等待结果并准备归档", progress: 88 },
];

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`${file.name} 读取失败`));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("历史参考图读取失败"));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}

function formatBytes(value) {
  if (!value) return "0 KB";
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

function formatTime(value) {
  if (!value) return "刚刚";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function isBailianBaseUrl(baseUrl = "") {
  try {
    const host = new URL(baseUrl).hostname;
    return /(^|\.)aliyuncs\.com$/i.test(host) || /dashscope/i.test(host);
  } catch { return false; }
}

function resolveProtocol(protocol, baseUrl) {
  if (protocol !== "auto") return protocol;
  return isBailianBaseUrl(baseUrl) ? "bailian-native" : "openai-compatible";
}

function parseExtra(value) {
  if (!value.trim()) return {};
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("extra_parameters 必须是 JSON 对象");
  return parsed;
}

function normalizeSize(value) {
  const match = String(value).trim().match(/^(\d+)\s*[x*×]\s*(\d+)$/i);
  return match ? `${match[1]}*${match[2]}` : "";
}

function matchSizePreset(value) {
  if (String(value).trim().toLowerCase() === "auto") return { aspect: "auto", resolution: "custom" };
  const normalized = normalizeSize(value);
  if (!normalized) return { aspect: "custom", resolution: "custom" };
  for (const resolution of RESOLUTION_PRESETS) {
    for (const aspect of ASPECT_PRESETS) {
      if (SIZE_PRESET_MATRIX[resolution.id][aspect.id] === normalized) {
        return { aspect: aspect.id, resolution: resolution.id };
      }
    }
  }
  const [width, height] = normalized.split("*").map(Number);
  const matchedAspect = ASPECT_PRESETS.find((preset) => {
    const [ratioWidth, ratioHeight] = preset.id.split(":").map(Number);
    return Math.abs(width / height - ratioWidth / ratioHeight) < 0.015;
  });
  return { aspect: matchedAspect?.id || "custom", resolution: "custom" };
}

function NumberParameter({ label, value, onChange, min, max, hint, placeholder = "不发送" }) {
  return <label className="developer-parameter">
    <span><code>{label}</code><small>{hint}</small></span>
    <input type="number" value={value} min={min} max={max} step="1" placeholder={placeholder} onChange={(event) => onChange(event.target.value)}/>
  </label>;
}

function ToggleParameter({ label, checked, onChange, hint }) {
  return <label className="image-toggle-parameter">
    <span><code>{label}</code><small>{hint}</small></span>
    <button type="button" className={checked ? "active" : ""} role="switch" aria-checked={checked} onClick={() => onChange(!checked)}><i/></button>
  </label>;
}

function GenerationPlaceholder({ generation, index }) {
  const failed = generation.status === "failed";
  const outputLabel = generation.count > 1 ? ` · 输出 ${index + 1}` : "";
  return <article className={`image-gallery-card image-pending-card ${failed ? "failed" : ""}`}>
    <div className="image-gallery-preview image-pending-preview" aria-live="polite" aria-label={failed ? "图像生成未完成" : "图像正在制作"}>
      <span className={failed ? "failed" : "pending"}>{failed ? <CircleHelp/> : <LoaderCircle className="rotating"/>}{failed ? "未完成" : "制作中"}</span>
      <div className="image-pending-visual">
        {failed ? <CircleHelp/> : <ImageIcon/>}
        <b>{failed ? "本次生成没有完成" : "图像正在制作"}</b>
        <small>{failed ? generation.error : generation.stage}</small>
      </div>
      {!failed && <div className="image-pending-progress" role="progressbar" aria-label="生成阶段进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow={generation.progress}><i style={{ width: `${generation.progress}%` }}/></div>}
    </div>
    <footer><div><b>{generation.prompt}{outputLabel}</b><small>{generation.model} · {generation.size.replace("*", " × ")}</small></div><em>{failed ? "调用失败" : `阶段 ${Math.min(generation.phaseIndex + 1, 4)}/4`}</em></footer>
  </article>;
}

export function ImageWorkspace({ notify, openSettings, openAssets }) {
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [references, setReferences] = useState([]);
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [libraryPickerTab, setLibraryPickerTab] = useState("materials");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryAddingId, setLibraryAddingId] = useState("");
  const [libraryMaterials, setLibraryMaterials] = useState([]);
  const [libraryCharacters, setLibraryCharacters] = useState([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [mask, setMask] = useState(null);
  const [model, setModel] = useState("qwen-image-3.0");
  const [size, setSize] = useState("auto");
  const [n, setN] = useState("1");
  const [aspectPreset, setAspectPreset] = useState("auto");
  const [resolutionPreset, setResolutionPreset] = useState("custom");
  const [promptExtend, setPromptExtend] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [seed, setSeed] = useState("");
  const [protocol, setProtocol] = useState("auto");
  const [quality, setQuality] = useState("");
  const [background, setBackground] = useState("");
  const [outputFormat, setOutputFormat] = useState("");
  const [responseFormat, setResponseFormat] = useState("");
  const [moderation, setModeration] = useState("");
  const [inputFidelity, setInputFidelity] = useState("");
  const [outputCompression, setOutputCompression] = useState("");
  const [user, setUser] = useState("");
  const [extraParameters, setExtraParameters] = useState("");
  const [inputStage, setInputStage] = useState("basic");
  const [provider, setProvider] = useState(null);
  const [models, setModels] = useState(STABLE_IMAGE_MODELS);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelGroupView, setModelGroupView] = useState("recommended");
  const [runs, setRuns] = useState([]);
  const [assets, setAssets] = useState([]);
  const [galleryView, setGalleryView] = useState("grid");
  const [presetMenu, setPresetMenu] = useState(null);
  const [detailAsset, setDetailAsset] = useState(null);
  const [detailRun, setDetailRun] = useState(null);
  const [materialStates, setMaterialStates] = useState({});
  const [pendingGenerations, setPendingGenerations] = useState(readPendingGenerations);
  const [submitting, setSubmitting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const referenceInput = useRef(null);
  const maskInput = useRef(null);
  const inputScroll = useRef(null);
  const presetMenuRoot = useRef(null);
  const modelMenuRoot = useRef(null);
  const activeSubmissionIds = useRef(new Set());
  const submitUnlockTimer = useRef(null);

  const effectiveProtocol = resolveProtocol(protocol, provider?.baseUrl);
  const supportsAutoImageSize = protocol !== "openai-compatible" && /^qwen-image-3\.0(?:-pro)?$/.test(model);
  const visibleAspectPresets = ASPECT_PRESETS.filter((preset) => preset.id !== "auto" || supportsAutoImageSize);
  const autoImageSize = size.trim().toLowerCase() === "auto" && (supportsAutoImageSize || effectiveProtocol === "openai-compatible");
  const normalizedSize = normalizeSize(size);
  const selectedAspect = ASPECT_PRESETS.find((preset) => preset.id === aspectPreset);
  const selectedResolution = RESOLUTION_PRESETS.find((preset) => preset.id === resolutionPreset);
  const normalizedLibraryQuery = libraryQuery.trim().toLocaleLowerCase("zh-CN");
  const visibleLibraryMaterials = normalizedLibraryQuery ? libraryMaterials.filter((item) => `${item.title || ""} ${item.originalName || ""}`.toLocaleLowerCase("zh-CN").includes(normalizedLibraryQuery)) : libraryMaterials;
  const visibleLibraryCharacters = normalizedLibraryQuery ? libraryCharacters.filter((item) => `${item.name || ""} ${item.category || ""} ${item.description || ""}`.toLocaleLowerCase("zh-CN").includes(normalizedLibraryQuery)) : libraryCharacters;
  const localAssetCount = assets.filter((asset) => asset.isLocal).length;
  const imageModels = getImageModels(models);
  const modelGroups = [
    { id: "recommended", label: "推荐与通用", items: imageModels.filter((item) => item.group === "recommended") },
    { id: "compatibility", label: "专项与兼容", items: imageModels.filter((item) => item.group !== "recommended") },
  ].filter((group) => group.items.length);
  const visibleModels = modelGroups.find((group) => group.id === modelGroupView)?.items || modelGroups[0]?.items || [];
  const selectedModel = imageModels.find((item) => item.id === model) || {
    id: model,
    name: "自定义模型",
    badge: "自定义",
    description: "手动填写的模型 ID",
  };

  function applySizePreset(nextAspect = aspectPreset, nextResolution = resolutionPreset) {
    if (nextAspect === "auto" && supportsAutoImageSize) {
      setAspectPreset("auto");
      setResolutionPreset("custom");
      setSize("auto");
      return;
    }
    const resolvedAspect = nextAspect === "custom" ? "1:1" : nextAspect;
    const resolvedResolution = nextResolution === "custom" ? "fast" : nextResolution;
    setAspectPreset(resolvedAspect);
    setResolutionPreset(resolvedResolution);
    setSize(SIZE_PRESET_MATRIX[resolvedResolution][resolvedAspect]);
  }

  function updateManualSize(value) {
    setSize(value);
    const matched = matchSizePreset(value);
    setAspectPreset(matched.aspect);
    setResolutionPreset(matched.resolution);
  }

  function selectImageModel(nextModel) {
    setModel(nextModel);
    if (nextModel === "qwen-image-3.0") applySizePreset(aspectPreset === "auto" ? "1:1" : aspectPreset, "fine");
    else if (aspectPreset === "auto" && nextModel !== "qwen-image-3.0-pro") applySizePreset("1:1", "fast");
    setModelMenuOpen(false);
  }

  useEffect(() => {
    refreshImageModels(false);
    Promise.all([
      getProvider(),
      apiRequest("/api/image-runs").catch(() => ({ runs: [] })),
      apiRequest("/api/assets?kind=image").catch(() => ({ assets: [] })),
    ]).then(([providerData, history, assetHistory]) => {
      setProvider(providerData);
      setRuns(history.runs || []);
      setAssets(assetHistory.assets || []);
    }).catch(() => setProvider({ hasApiKey: false, baseUrl: "", name: "服务商" }));
  }, []);

  useEffect(() => {
    let active = true;
    setLibraryLoading(true);
    Promise.all([
      apiRequest("/api/materials?kind=image&limit=120").catch(() => ({ materials: [] })),
      apiRequest("/api/characters?scope=all&limit=120").catch(() => ({ characters: [] })),
    ]).then(([materialPayload, characterPayload]) => {
      if (!active) return;
      setLibraryMaterials((materialPayload.materials || []).filter((item) => item.status === "ready" && item.mediaPath));
      const legacyIds = new Set(["system-character-urban", "system-character-sport", "system-character-digital"]);
      const userCharacters = (characterPayload.characters || []).filter((item) => item.status === "ready" && !legacyIds.has(item.id) && !item.isSystem);
      setLibraryCharacters([...STANDARD_CHARACTER_CATALOG, ...userCharacters]);
    }).finally(() => { if (active) setLibraryLoading(false); });
    return () => { active = false; };
  }, []);

  const runningGenerations = pendingGenerations.filter((item) => ["running", "finishing"].includes(item.status));

  function replacePendingGeneration(id, update) {
    const next = readPendingGenerations().map((item) => item.id === id
      ? (typeof update === "function" ? update(item) : update)
      : item).filter(Boolean);
    storePendingGenerations(next);
    setPendingGenerations(next);
  }

  function removePendingGeneration(id) {
    const next = readPendingGenerations().filter((item) => item.id !== id);
    storePendingGenerations(next);
    setPendingGenerations(next);
  }

  useEffect(() => {
    const restorable = pendingGenerations.filter((item) => item.status === "running" && !activeSubmissionIds.current.has(item.id));
    if (!restorable.length) return undefined;
    let disposed = false;
    async function reconcilePendingGenerations() {
      try {
        const [history, assetHistory] = await Promise.all([
          apiRequest("/api/image-runs"),
          apiRequest("/api/assets?kind=image"),
        ]);
        if (disposed) return;
        const historyRuns = history.runs || [];
        setRuns(historyRuns);
        setAssets(assetHistory.assets || []);
        const unusedRuns = [...historyRuns].sort((left, right) => new Date(left.createdAt) - new Date(right.createdAt));
        const completedIds = new Set();
        [...restorable].sort((left, right) => left.startedAt - right.startedAt).forEach((pending) => {
          const matchIndex = unusedRuns.findIndex((run) => run.model === pending.model
            && run.prompt === pending.prompt
            && new Date(run.createdAt).getTime() >= pending.startedAt - 2000);
          if (matchIndex >= 0) {
            completedIds.add(pending.id);
            unusedRuns.splice(matchIndex, 1);
          }
        });
        if (completedIds.size) {
          const next = readPendingGenerations().filter((item) => !completedIds.has(item.id));
          storePendingGenerations(next);
          setPendingGenerations(next);
        }
      } catch {}
    }
    reconcilePendingGenerations();
    const timer = window.setInterval(reconcilePendingGenerations, 2500);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [pendingGenerations.map((item) => `${item.id}:${item.status}`).join("|")]);

  useEffect(() => {
    if (!runningGenerations.length) return undefined;
    const timer = window.setInterval(() => {
      setPendingGenerations((current) => current.map((item) => {
        if (item.status !== "running") return item;
        const elapsed = Date.now() - item.startedAt;
        let phaseIndex = 0;
        for (let index = 1; index < GENERATION_PHASES.length; index += 1) {
          if (elapsed >= GENERATION_PHASES[index].afterMs) phaseIndex = index;
        }
        const phase = GENERATION_PHASES[phaseIndex];
        return item.phaseIndex === phaseIndex ? item : { ...item, phaseIndex, stage: phase.label, progress: phase.progress };
      }));
    }, 500);
    return () => window.clearInterval(timer);
  }, [runningGenerations.map((item) => item.id).join("|")]);

  useEffect(() => () => window.clearTimeout(submitUnlockTimer.current), []);

  useEffect(() => {
    inputScroll.current?.scrollTo({ top: 0, behavior: "auto" });
    setPresetMenu(null);
    setModelMenuOpen(false);
    setLibraryPickerOpen(false);
  }, [inputStage]);

  useEffect(() => {
    function closePresetMenu(event) {
      if (!presetMenuRoot.current?.contains(event.target)) setPresetMenu(null);
      if (!modelMenuRoot.current?.contains(event.target)) setModelMenuOpen(false);
    }
    function closePresetMenuWithKeyboard(event) {
      if (event.key === "Escape") {
        setPresetMenu(null);
        setModelMenuOpen(false);
        setLibraryPickerOpen(false);
      }
    }
    document.addEventListener("pointerdown", closePresetMenu);
    document.addEventListener("keydown", closePresetMenuWithKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closePresetMenu);
      document.removeEventListener("keydown", closePresetMenuWithKeyboard);
    };
  }, []);

  async function refreshImageModels(showNotice = true) {
    setModelsLoading(true);
    try {
      const result = await apiRequest("/api/models");
      const nextModels = result.models?.length ? result.models : STABLE_IMAGE_MODELS;
      const nextImageModels = getImageModels(nextModels);
      setModels(nextImageModels.length ? nextModels : STABLE_IMAGE_MODELS);
      if (showNotice) notify(`已同步 ${nextImageModels.length} 个稳定图像模型，日期快照已隐藏`);
    } catch (error) {
      if (showNotice) notify(error.message);
    } finally {
      setModelsLoading(false);
    }
  }

  async function addReferences(fileList) {
    const available = Math.max(0, 3 - references.length);
    if (!available) {
      notify("参考图最多 3 张，请先移除一张");
      return;
    }
    const incoming = [...fileList].slice(0, available);
    const next = [];
    for (const file of incoming) {
      if (!file.type.startsWith("image/")) {
        notify(`${file.name} 不是可用图像`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        notify(`${file.name} 超过 10MB，已跳过`);
        continue;
      }
      next.push({ id: createClientId(), name: file.name, type: file.type, size: file.size, dataUrl: await readImage(file) });
    }
    setReferences((items) => [...items, ...next]);
    if (next.length) notify(`已加入 ${next.length} 张参考图，调用将切换为图像编辑`);
  }

  // Images copied from screenshots, design tools, or the browser arrive as
  // clipboard File/Blob items rather than normal text. Convert them into the
  // same local reference-file shape used by click and drag uploads.
  function handleReferencePaste(event) {
    const clipboardItems = [...(event.clipboardData?.items || [])];
    const imageItem = clipboardItems.find((item) => item.kind === "file" && item.type?.startsWith("image/"));
    const imageFile = [...(event.clipboardData?.files || [])].find((file) => file.type?.startsWith("image/"));
    if (!imageItem && !imageFile) return;
    event.preventDefault();
    if (references.length >= 3) {
      notify("参考图最多 3 张，请先移除一张");
      return;
    }
    const blob = imageItem?.getAsFile?.() || imageFile;
    if (!blob) {
      notify("无法读取剪贴板中的图像");
      return;
    }
    const mimeType = blob.type || imageItem?.type || "image/png";
    const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
    const file = new File([blob], `剪贴板图片-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`, {
      type: mimeType,
      lastModified: Date.now(),
    });
    addReferences([file]);
  }

  async function addGeneratedReference(payload) {
    if (!payload?.id || !payload.source) return;
    if (references.some((item) => item.sourceAssetId === payload.id)) {
      notify("这张生成作品已经在参考图中");
      return;
    }
    if (references.length >= 3) {
      notify("参考图最多 3 张，请先移除一张");
      return;
    }
    try {
      if (!payload.isLocal) {
        await apiRequest(`/api/assets/${encodeURIComponent(payload.id)}/archive`, { method: "POST" });
      }
      const blob = await fetchAuthenticatedMedia(payload.source);
      if (!blob.type.startsWith("image/")) throw new Error("拖入的作品不是可用图像");
      if (blob.size > 10 * 1024 * 1024) throw new Error("这张作品超过 10MB，不能作为参考图");
      const reference = {
        id: createClientId(),
        sourceAssetId: payload.id,
        name: payload.name || "历史生成作品.png",
        type: blob.type || payload.mimeType || "image/png",
        size: blob.size || payload.byteSize || 0,
        dataUrl: await blobToDataUrl(blob),
      };
      setReferences((items) => [...items, reference]);
      notify("已将右侧生成作品添加为参考图");
    } catch (error) {
      notify(`无法添加这张生成作品：${error.message}`);
    }
  }

  async function toggleLibraryReference(item, kind = "material") {
    if (!item) {
      notify("无法读取该参考图");
      return;
    }
    const selected = references.some((entry) => entry.libraryId === item.id && entry.libraryKind === kind);
    if (selected) {
      setReferences((current) => current.filter((entry) => entry.libraryId !== item.id || entry.libraryKind !== kind));
      notify(`已从本次参考图移除${kind === "character" ? "角色" : "素材"}`);
      return;
    }
    if (references.length >= 3) {
      notify("参考图最多 3 张，请先移除一张");
      return;
    }
    const builtInSource = kind === "character" ? getStandardCharacterSource(item) : "";
    const sourcePath = item.mediaPath || builtInSource;
    if (!sourcePath) {
      notify(`${item.name || item.title || "该角色"} 暂无可用的主参考图，请先上传图像`);
      return;
    }
    const addingId = `${kind}:${item.id}`;
    setLibraryAddingId(addingId);
    try {
      const blob = item.mediaPath
        ? await fetchAuthenticatedMedia(sourcePath)
        : await fetch(builtInSource, { credentials: "same-origin" }).then((response) => {
          if (!response.ok) throw new Error(`内置参考图读取失败（${response.status}）`);
          return response.blob();
        });
      if (!blob.type.startsWith("image/")) throw new Error("素材库中只有图像可以作为图像参考");
      if (blob.size > 10 * 1024 * 1024) throw new Error("该参考图超过 10MB，不能加入当前调用");
      const dataUrl = await blobToDataUrl(blob);
      const name = item.name || item.title || (kind === "character" ? "角色参考图" : "图像素材");
      setReferences((current) => [...current, {
        id: createClientId(), libraryId: item.id, libraryKind: kind, name, type: blob.type || "image/png", size: blob.size, dataUrl,
      }]);
      notify(`已从${kind === "character" ? "角色库" : "素材库"}加入参考图`);
    } catch (error) {
      notify(`无法读取${kind === "character" ? "角色" : "素材"}参考图：${error.message}`);
    } finally {
      setLibraryAddingId("");
    }
  }

  function handleReferenceDrop(event) {
    event.preventDefault();
    setDragging(false);
    const generatedPayload = event.dataTransfer.getData(GENERATED_IMAGE_DRAG_TYPE);
    if (generatedPayload) {
      try {
        addGeneratedReference(JSON.parse(generatedPayload));
      } catch {
        notify("无法识别拖入的生成作品");
      }
      return;
    }
    addReferences(event.dataTransfer.files);
  }

  async function addMask(file) {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
      notify("蒙版必须是 10MB 以内的图像文件");
      return;
    }
    setMask({ name: file.name, type: file.type, size: file.size, dataUrl: await readImage(file) });
  }

  async function refreshRuns() {
    const [history, assetHistory] = await Promise.all([
      apiRequest("/api/image-runs"),
      apiRequest("/api/assets?kind=image"),
    ]);
    setRuns(history.runs || []);
    setAssets(assetHistory.assets || []);
  }

  function submit() {
    if (!prompt.trim() || !model.trim() || submitting) return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }
    try { parseExtra(extraParameters); } catch (parseError) {
      notify(parseError.message);
      setInputStage("advanced");
      return;
    }
    const requestSize = autoImageSize ? "auto" : normalizeSize(size);
    if (!requestSize) {
      notify("size 应使用宽*高格式，例如 768*1344");
      setInputStage("advanced");
      return;
    }
    const requestedCount = Math.max(1, Math.min(effectiveProtocol === "bailian-native" ? 6 : 10, Number.parseInt(n, 10) || 1));
    const phase = GENERATION_PHASES[0];
    const pending = {
      id: createClientId(),
      status: "running",
      startedAt: Date.now(),
      phaseIndex: 0,
      stage: phase.label,
      progress: phase.progress,
      prompt: prompt.trim(),
      model: model.trim(),
      size: requestSize,
      count: requestedCount,
    };
    const requestBody = {
      prompt,
      negativePrompt,
      images: references,
      mask,
      model,
      size: requestSize,
      n,
      promptExtend,
      watermark,
      seed,
      protocol,
      quality,
      background,
      outputFormat,
      responseFormat,
      moderation,
      inputFidelity,
      outputCompression,
      user,
      extraParameters,
    };
    const queued = [pending, ...readPendingGenerations()];
    storePendingGenerations(queued);
    setPendingGenerations(queued);
    activeSubmissionIds.current.add(pending.id);
    setSubmitting(true);
    window.clearTimeout(submitUnlockTimer.current);
    submitUnlockTimer.current = window.setTimeout(() => setSubmitting(false), 500);
    notify(runningGenerations.length ? `已加入第 ${runningGenerations.length + 1} 个并行图像任务` : "图像任务已提交，可以继续创建下一次调用");
    void runGeneration(pending, requestBody);
  }

  async function runGeneration(pending, requestBody) {
    try {
      const result = await apiRequest("/api/images/generate", {
        method: "POST",
        body: JSON.stringify(requestBody),
      });
      replacePendingGeneration(pending.id, (current) => ({ ...current, status: "finishing", phaseIndex: 3, stage: "作品已生成，正在写入资产库", progress: 100 }));
      await refreshRuns();
      removePendingGeneration(pending.id);
      notify(`图像调用完成，返回 ${result.run.resultImages.length} 张图并写入 SQLite`);
    } catch (requestError) {
      const failed = { ...pending, status: "failed", error: requestError.message };
      replacePendingGeneration(pending.id, failed);
      notify(requestError.message);
    } finally {
      activeSubmissionIds.current.delete(pending.id);
    }
  }

  async function openAsset(asset) {
    setDetailAsset(asset);
    setDetailRun(null);
    try {
      const run = await apiRequest(`/api/image-runs/${encodeURIComponent(asset.sourceRunId)}`);
      setDetailRun(run);
    } catch (requestError) {
      notify(`作品仍可查看，但原调用详情不可用：${requestError.message}`);
    }
  }

  async function deleteDetailAsset(asset) {
    await apiRequest(`/api/assets/${encodeURIComponent(asset.id)}`, { method: "DELETE" });
    setAssets((items) => items.filter((item) => item.id !== asset.id));
    setDetailAsset(null);
    setDetailRun(null);
    notify("图像作品已删除，模型调用审计记录已保留");
  }

  async function recreateImage(asset, loadedRun = detailRun) {
    const run = loadedRun || await apiRequest(`/api/image-runs/${encodeURIComponent(asset.sourceRunId)}`);
    const parameters = run.parameters || {};
    const restoredSize = parameters.size ? String(parameters.size).replace("x", "*") : "auto";
    const matched = matchSizePreset(restoredSize);
    const knownKeys = new Set([
      "model", "prompt", "n", "size", "negative_prompt", "prompt_extend", "watermark", "seed",
      "quality", "background", "output_format", "response_format", "moderation", "input_fidelity",
      "output_compression", "user",
    ]);
    const extra = Object.fromEntries(Object.entries(parameters).filter(([key]) => !knownKeys.has(key)));

    setPrompt(run.prompt || "");
    setModel(run.model || "qwen-image-3.0");
    setProtocol(run.protocol || "auto");
    setSize(restoredSize);
    setAspectPreset(matched.aspect);
    setResolutionPreset(matched.resolution);
    setN(String(parameters.n ?? 1));
    setNegativePrompt(parameters.negative_prompt || "");
    setPromptExtend(parameters.prompt_extend ?? true);
    setWatermark(parameters.watermark ?? false);
    setSeed(parameters.seed == null ? "" : String(parameters.seed));
    setQuality(parameters.quality || "");
    setBackground(parameters.background || "");
    setOutputFormat(parameters.output_format || "");
    setResponseFormat(parameters.response_format || "");
    setModeration(parameters.moderation || "");
    setInputFidelity(parameters.input_fidelity || "");
    setOutputCompression(parameters.output_compression == null ? "" : String(parameters.output_compression));
    setUser(parameters.user || "");
    setExtraParameters(Object.keys(extra).length ? JSON.stringify(extra, null, 2) : "");
    setMask(null);
    setReferences([]);
    setInputStage("basic");
    setDetailAsset(null);
    setDetailRun(null);
    inputScroll.current?.scrollTo({ top: 0, behavior: "smooth" });

    const archivedReferences = (run.inputImages || []).filter((item) => item.mediaPath);
    const unavailableCount = (run.inputImages || []).length - archivedReferences.length;
    if (archivedReferences.length) {
      const restored = (await Promise.all(archivedReferences.map(async (item) => {
        try {
          const blob = await fetchAuthenticatedMedia(item.mediaPath);
          return {
            id: createClientId(),
            name: item.name || "历史参考图",
            type: item.type || blob.type || "image/png",
            size: item.byteSize || item.size || blob.size,
            dataUrl: await blobToDataUrl(blob),
          };
        } catch {
          return null;
        }
      }))).filter(Boolean);
      setReferences(restored);
      const failedCount = archivedReferences.length - restored.length;
      notify(failedCount || unavailableCount
        ? `参数已恢复，${restored.length} 张参考图可用，${failedCount + unavailableCount} 张需要重新上传`
        : `参数和 ${restored.length} 张参考图已恢复`);
    } else {
      notify(unavailableCount ? `参数已恢复；${unavailableCount} 张旧参考图未归档，需要重新上传` : "图像参数已恢复，可以继续修改");
    }
  }

  async function addToMaterials(asset) {
    if (!asset?.id || ["adding", "added"].includes(materialStates[asset.id])) return;
    setMaterialStates((states) => ({ ...states, [asset.id]: "adding" }));
    try {
      const result = await apiRequest("/api/materials/from-asset", {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });
      setMaterialStates((states) => ({ ...states, [asset.id]: "added" }));
      notify(result.created === false ? "该作品已在素材库中" : "已添加到素材库");
    } catch (error) {
      setMaterialStates((states) => ({ ...states, [asset.id]: "idle" }));
      notify(error.message);
    }
  }

  return <div className="text-tool-layout developer-playground image-playground">
    <aside className="text-input-panel">
      <nav className="text-input-stage-tabs" aria-label="图像调用配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => setInputStage("basic")}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => setInputStage("advanced")}><span>2</span>高级参数</button>
      </nav>
      <div className="text-input-scroll" ref={inputScroll}>
        {inputStage === "basic" && <div className="text-stage-content" key="image-basic">
          <section className="text-input-card image-quick-settings-card" ref={presetMenuRoot}>
            <div className="text-card-title"><span><Settings2/></span><div><b>常用输出</b></div></div>
            <div className="image-compact-presets">
              <div className="image-popover-field">
                <button type="button" className="image-popover-trigger ratio-popover-trigger" aria-haspopup="menu" aria-expanded={presetMenu === "aspect"} onClick={() => setPresetMenu((current) => current === "aspect" ? null : "aspect")}><AspectRatioGlyph ratio={selectedAspect?.id || "custom"}/><span><i>图像比例</i><b>{selectedAspect ? `${selectedAspect.label} · ${selectedAspect.name}` : "自定义比例"}</b><small>{autoImageSize ? "根据提示词自动决定" : normalizedSize ? normalizedSize.replace("*", " × ") : "检查 size"}</small></span><ChevronDown/></button>
                {presetMenu === "aspect" && <div className="image-preset-menu ratio-preset-menu" role="menu" aria-label="选择图像比例">{visibleAspectPresets.map((preset) => {
                  const previewResolution = resolutionPreset === "custom" ? "fast" : resolutionPreset;
                  const sizeHint = preset.id === "auto" ? "根据提示词自动决定" : SIZE_PRESET_MATRIX[previewResolution][preset.id].replace("*", " × ");
                  return <button type="button" role="menuitemradio" aria-checked={aspectPreset === preset.id} className={aspectPreset === preset.id ? "active" : ""} key={preset.id} onClick={() => { applySizePreset(preset.id, resolutionPreset); setPresetMenu(null); }}><AspectRatioGlyph ratio={preset.id}/><span><b>{preset.label} · {preset.name}</b><small>{sizeHint}</small></span>{aspectPreset === preset.id && <Check/>}</button>;
                })}</div>}
              </div>

              <div className="image-popover-field">
                <button type="button" className="image-popover-trigger" disabled={aspectPreset === "auto"} aria-haspopup="menu" aria-expanded={presetMenu === "resolution"} onClick={() => setPresetMenu((current) => current === "resolution" ? null : "resolution")}><span><i>图像质量</i><b>{aspectPreset === "auto" ? "由模型决定" : selectedResolution?.label || "自定义尺寸"}</b><small>{aspectPreset === "auto" ? "智能构图不发送固定 size" : normalizedSize ? `${normalizedSize.replace("*", " × ")} px` : "检查 size"}</small></span><ChevronDown/></button>
                {presetMenu === "resolution" && <div className="image-preset-menu image-quality-menu" role="menu" aria-label="选择图像质量">{RESOLUTION_PRESETS.map((preset) => {
                  const previewAspect = aspectPreset === "custom" ? "1:1" : aspectPreset;
                  const previewSize = SIZE_PRESET_MATRIX[preset.id][previewAspect] || SIZE_PRESET_MATRIX[preset.id]["1:1"];
                  return <button type="button" role="menuitemradio" aria-checked={resolutionPreset === preset.id} className={resolutionPreset === preset.id ? "active" : ""} key={preset.id} onClick={() => { applySizePreset(aspectPreset, preset.id); setPresetMenu(null); }}><span><b>{preset.label}</b><small>{preset.hint} · {previewSize.replace("*", " × ")}</small></span>{resolutionPreset === preset.id && <Check/>}</button>;
                })}</div>}
              </div>
            </div>
          </section>

          <section className="text-input-card image-reference-card">
            <div className="text-card-title"><span><Images/></span><div><b>参考图像</b></div></div>
            <div className="image-reference-source-tabs" role="group" aria-label="参考图来源">
              <button type="button" onClick={() => referenceInput.current?.click()}><UploadCloud/>本地上传</button>
              <button type="button" className={libraryPickerOpen ? "active" : ""} aria-haspopup="dialog" aria-expanded={libraryPickerOpen} onClick={() => setLibraryPickerOpen(true)}><FolderOpen/>从素材库选择<ChevronRight/></button>
            </div>
            <button type="button" className={`text-dropzone image-dropzone ${dragging ? "dragging" : ""}`} disabled={references.length >= 3} onClick={() => referenceInput.current?.click()} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={handleReferenceDrop}>
              <UploadCloud/><b>{references.length >= 3 ? "已达到 3 张上限" : "拖入参考图、右侧作品或点击选择"}</b><small>支持 1–3 张 · 单张不超过 10MB</small>
            </button>
            <input ref={referenceInput} className="sr-only" type="file" multiple accept="image/*" onChange={(event) => { addReferences(event.target.files); event.target.value = ""; }}/>
            {references.length > 0 && <div className="image-reference-grid">{references.map((item, index) => <article key={item.id}><img src={item.dataUrl} alt={`参考图 ${index + 1}`}/><span>{index + 1}</span><button type="button" aria-label={`移除 ${item.name}`} onClick={() => setReferences((items) => items.filter((entry) => entry.id !== item.id))}><X/></button><footer><b>{item.name}</b><small>{formatBytes(item.size)}</small></footer></article>)}</div>}
            <div className={`image-mode-note ${references.length ? "editing" : ""}`}><FileImage/><span><b>{references.length ? `图像编辑 · ${references.length} 张参考图` : "文生图 · 无参考图"}</b><small>上传参考图后自动切换为图像编辑模式</small></span></div>
          </section>

          <section className="text-input-card prompt-card image-prompt-card">
            <div className="text-card-title"><span><WandSparkles/></span><div><b>图像提示词</b></div></div>
            <PromptEditor label="图像提示词" value={prompt} onChange={(event) => setPrompt(event.target.value)} onPaste={handleReferencePaste} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(); }} placeholder="描述希望生成的画面；也可以直接粘贴图片，自动加入参考图…" minHeight={164} hint="⌘ / Ctrl + Enter 调用 · 直接粘贴图片可加入参考图"/>
            <div className="quick-prompt-row"><button type="button" onClick={() => setPrompt(QUICK_PROMPT)}>填入基础商品图测试提示词</button></div>
          </section>
        </div>}

        {inputStage === "advanced" && <div className="text-stage-content" key="image-advanced">
          <section className="text-input-card options-card developer-options image-options-card image-model-card" ref={modelMenuRoot}>
            <div className="text-card-title"><span><Settings2/></span><div><b>模型与输出参数</b></div><button className="model-refresh-button" type="button" onClick={() => refreshImageModels()} aria-label="刷新图像模型目录">{modelsLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}</button></div>
            <div className="image-popover-field image-model-selector">
              <span className="image-model-field-label"><b>图像模型</b><small>{imageModels.length} 个稳定型号</small></span>
              <button type="button" className="text-model-popover-trigger image-model-trigger" aria-haspopup="menu" aria-expanded={modelMenuOpen} onClick={() => setModelMenuOpen((open) => { if (!open) setModelGroupView(selectedModel.group === "compatibility" ? "compatibility" : "recommended"); return !open; })}><span><b>{selectedModel.name}<em>{selectedModel.badge}</em></b><small>{model}</small></span><ChevronDown/></button>
              {modelMenuOpen && <div className="image-preset-menu image-model-menu" role="menu" aria-label="选择图像模型">
                <div className="image-model-category-tabs" role="tablist" aria-label="稳定模型分类">{modelGroups.map((group) => <button type="button" role="tab" aria-selected={modelGroupView === group.id} className={modelGroupView === group.id ? "active" : ""} key={group.id} onClick={() => setModelGroupView(group.id)}>{group.label}<small>{group.items.length}</small></button>)}</div>
                <div className="image-model-menu-list">
                  {visibleModels.map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => selectImageModel(item.id)}><span><b>{item.name}<em>{item.badge}</em></b><small>{item.description}</small><code>{item.id}</code></span>{model === item.id && <Check/>}</button>)}
                  {!imageModels.length && <p>{modelsLoading ? "正在同步模型目录…" : "当前目录没有稳定图像模型"}</p>}
                </div>
              </div>}
            </div>
            <label className="model-field image-model-field image-custom-model-field"><span><code>model</code><small>测试其他服务商或新模型时可直接编辑</small></span><div><input value={model} onChange={(event) => setModel(event.target.value)} placeholder="qwen-image-3.0-pro"/></div></label>
            <div className="model-capability-row"><span className="supported"><Check/>目录实时同步</span><span><Images/>{imageModels.length} 个稳定模型</span><span><Sparkles/>默认性价比模型</span></div>
            <div className="developer-parameter-grid image-main-parameters">
              <label className="developer-parameter image-size-field"><span><code>size</code><small>宽*高</small></span><input value={size} onChange={(event) => updateManualSize(event.target.value)} list="image-sizes" placeholder="1024*1024"/></label>
              <NumberParameter label="n" value={n} onChange={setN} min="1" max={effectiveProtocol === "bailian-native" ? "6" : "10"} hint={effectiveProtocol === "bailian-native" ? "1–6 张" : "1–10 张"}/>
            </div>
            <datalist id="image-sizes">{Object.values(SIZE_PRESET_MATRIX).flatMap((values) => Object.values(values)).map((presetSize) => <option key={presetSize} value={presetSize}/>)}</datalist>
            <div className={`image-final-size ${normalizedSize || autoImageSize ? "valid" : "invalid"}`}><ImageIcon/><span><b>最终发送</b><code>{autoImageSize ? "不发送 size" : normalizedSize || size || "尚未填写"}</code></span><small>{autoImageSize ? "模型自动推荐分辨率" : normalizedSize ? `${normalizedSize.split("*").join(" × ")} px` : "请输入例如 1024*1024"}</small></div>
          </section>

          <section className="text-input-card options-card developer-options image-options-card">
            <div className="text-card-title"><span><Settings2/></span><div><b>生成控制</b></div></div>
            <label className="image-negative-field"><span><code>negative_prompt</code><small>可选 · 留空不发送</small></span><textarea value={negativePrompt} onChange={(event) => setNegativePrompt(event.target.value)} placeholder="不希望出现的画面内容"/></label>
            <div className="developer-parameter-grid image-main-parameters">
              <NumberParameter label="seed" value={seed} onChange={setSeed} min="0" max="2147483647" hint="可复现随机种子"/>
            </div>
            <div className="image-toggle-grid"><ToggleParameter label="prompt_extend" checked={promptExtend} onChange={setPromptExtend} hint="提示词智能扩写"/><ToggleParameter label="watermark" checked={watermark} onChange={setWatermark} hint="输出水印"/></div>
          </section>

          <section className="text-input-card options-card developer-options image-options-card">
            <div className="text-card-title"><span><Code2/></span><div><b>高级兼容参数</b></div></div>
            <div className="developer-parameter-grid">
              <label className="developer-parameter"><span><code>protocol</code><small>端点策略</small></span><select value={protocol} onChange={(event) => setProtocol(event.target.value)}><option value="auto">auto · 自动判断</option><option value="bailian-native">bailian-native</option><option value="openai-compatible">openai-compatible</option></select></label>
            </div>
            {effectiveProtocol === "openai-compatible" && <>
              <div className="developer-parameter-grid image-openai-grid">
                <label className="developer-parameter"><span><code>quality</code><small>GPT Image</small></span><select value={quality} onChange={(event) => setQuality(event.target.value)}><option value="">不发送</option><option value="auto">auto</option><option value="high">high</option><option value="medium">medium</option><option value="low">low</option><option value="hd">hd</option><option value="standard">standard</option></select></label>
                <label className="developer-parameter"><span><code>background</code><small>GPT Image</small></span><select value={background} onChange={(event) => setBackground(event.target.value)}><option value="">不发送</option><option value="auto">auto</option><option value="opaque">opaque</option><option value="transparent">transparent</option></select></label>
                <label className="developer-parameter"><span><code>output_format</code><small>GPT Image</small></span><select value={outputFormat} onChange={(event) => setOutputFormat(event.target.value)}><option value="">不发送</option><option value="png">png</option><option value="jpeg">jpeg</option><option value="webp">webp</option></select></label>
                <label className="developer-parameter"><span><code>response_format</code><small>兼容模型</small></span><select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value)}><option value="">不发送</option><option value="url">url</option><option value="b64_json">b64_json</option></select></label>
                <label className="developer-parameter"><span><code>moderation</code><small>GPT Image</small></span><select value={moderation} onChange={(event) => setModeration(event.target.value)}><option value="">不发送</option><option value="auto">auto</option><option value="low">low</option></select></label>
                <label className="developer-parameter"><span><code>input_fidelity</code><small>编辑模式</small></span><select value={inputFidelity} onChange={(event) => setInputFidelity(event.target.value)} disabled={!references.length}><option value="">不发送</option><option value="high">high</option><option value="low">low</option></select></label>
                <NumberParameter label="output_compression" value={outputCompression} onChange={setOutputCompression} min="0" max="100" hint="0–100"/>
                <label className="developer-parameter"><span><code>user</code><small>终端用户 ID</small></span><input value={user} onChange={(event) => setUser(event.target.value)} placeholder="不发送"/></label>
              </div>
              {references.length > 0 && <div className="image-mask-row"><button type="button" onClick={() => maskInput.current?.click()}><UploadCloud/>{mask ? "更换 mask" : "上传可选 mask"}</button>{mask && <span><b>{mask.name}</b><small>{formatBytes(mask.size)}</small><button type="button" aria-label="移除 mask" onClick={() => setMask(null)}><X/></button></span>}<input ref={maskInput} className="sr-only" type="file" accept="image/*" onChange={(event) => { addMask(event.target.files?.[0]); event.target.value = ""; }}/></div>}
            </>}
            <label className="image-extra-field"><span><code>extra_parameters</code><small>JSON 对象 · 后端透传</small></span><textarea value={extraParameters} onChange={(event) => setExtraParameters(event.target.value)} placeholder={'{\n  "provider_specific_field": true\n}'}/></label>
            <div className="parameter-reference"><p><code>Qwen native</code><span>常用参数写入 parameters。</span></p><p><code>OpenAI Images</code><span>编辑使用 /images/edits，生成使用 /images/generations。</span></p><p><code>extra_parameters</code><span>适配新模型或服务商扩展字段。</span></p></div>
            <div className="parameter-compatibility-note"><CircleHelp/><span>文字与图像复用设置页 API Key。百炼 Qwen-Image 自动使用 Workspace 原生多模态端点。</span></div>
          </section>
        </div>}
      </div>
      <footer className="text-submit-footer image-submit-footer">
        <button type="button" disabled={!prompt.trim() || !model.trim() || submitting} onClick={submit}>{submitting ? <LoaderCircle className="rotating"/> : <Zap/>}<span className="submit-credit-label"><b>{submitting ? "正在提交" : runningGenerations.length ? `继续调用 · ${runningGenerations.length} 项制作中` : references.length ? "调用图像编辑模型" : "调用图像生成模型"}</b><CreditCost action="model.image.generate" details={{ model, n, size: autoImageSize ? "" : normalizedSize || size }}/></span><ArrowUp/></button>
        <small><i className={provider?.hasApiKey ? "connected" : ""}/>{provider?.hasApiKey ? `${provider.name} · ${effectiveProtocol}` : "服务商尚未配置"}</small>
      </footer>
    </aside>

    <section className="text-conversation-panel image-result-panel">
      <header className="text-conversation-head developer-head image-history-head">
        <div className="developer-head-main image-history-heading"><h2>历史生成作品</h2><small>{assets.length} 张图像 · {runs.length} 次调用{runningGenerations.length ? ` · ${runningGenerations.length} 项制作中` : ""}</small></div>
        <div className="developer-head-actions image-history-actions"><div className="image-view-switcher" role="group" aria-label="作品查看方式"><button type="button" className={galleryView === "grid" ? "active" : ""} aria-pressed={galleryView === "grid"} onClick={() => setGalleryView("grid")}><Grid2X2/>四宫格</button><button type="button" className={galleryView === "list" ? "active" : ""} aria-pressed={galleryView === "list"} onClick={() => setGalleryView("list")}><List/>列表</button></div><button type="button" className="asset-library-link" onClick={openAssets}><FolderArchive/>资产库</button></div>
      </header>

      <div className="image-preview-surface">
        {(pendingGenerations.length || assets.length) ? <div className={`image-gallery-grid ${galleryView === "list" ? "list-view" : "grid-view"}`}>
          {pendingGenerations.flatMap((generation) => Array.from({ length: generation.count }, (_, index) => <GenerationPlaceholder generation={generation} index={index} key={`${generation.id}-${index}`}/>))}
          {assets.map((asset) => <ImageGalleryAsset asset={asset} onOpen={openAsset} onAddToMaterials={addToMaterials} materialState={materialStates[asset.id]} key={asset.id}/>)}</div> : <div className="image-empty-state"><div className="image-empty-heading"><span><ImageIcon/></span><div><h3>尚无图像作品</h3><p>完成文生图或上传参考图进行图像编辑后，真实结果会出现在这里。点击作品可查看大图与完整参数。</p></div></div></div>}
      </div>
      <footer className="text-workspace-footer developer-footer image-workspace-footer"><span><Database/>历史索引保存在 SQLite，原图会自动尝试本地归档</span><b>{localAssetCount}/{assets.length} 已本地保存</b></footer>
    </section>
    {libraryPickerOpen && <div className="image-library-picker-backdrop" onMouseDown={() => setLibraryPickerOpen(false)}>
      <section className="image-library-picker-dialog" role="dialog" aria-modal="true" aria-label="选择参考图像" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span><FolderOpen/></span><div><h2>选择参考图像</h2><p>从素材库或角色库直接加入本次图像调用</p></div></div><button type="button" aria-label="关闭素材选择" onClick={() => setLibraryPickerOpen(false)}><X/></button></header>
        <div className="image-library-picker-toolbar">
          <div role="tablist" aria-label="参考图分类"><button type="button" role="tab" aria-selected={libraryPickerTab === "materials"} className={libraryPickerTab === "materials" ? "active" : ""} onClick={() => setLibraryPickerTab("materials")}><Images/>图像素材<small>{libraryMaterials.length}</small></button><button type="button" role="tab" aria-selected={libraryPickerTab === "characters"} className={libraryPickerTab === "characters" ? "active" : ""} onClick={() => setLibraryPickerTab("characters")}><UserRound/>人物角色<small>{libraryCharacters.length}</small></button></div>
          <label><Search/><input value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} placeholder={libraryPickerTab === "materials" ? "搜索素材名称" : "搜索人物或分类"}/>{libraryQuery && <button type="button" aria-label="清空搜索" onClick={() => setLibraryQuery("")}><X/></button>}</label>
        </div>
        <div className="image-library-picker-status"><span>已选 <b>{references.length}</b> / 3 张</span><small>{references.length >= 3 ? "已达到参考图上限，请先移除已有图片" : "点击卡片即可加入，可连续选择"}</small></div>
        <div className="image-library-picker-content">
          {libraryLoading ? <div className="image-library-picker-empty"><LoaderCircle className="rotating"/><b>正在读取素材库与角色库</b></div> : <div className="image-library-picker-grid">
            {(libraryPickerTab === "materials" ? visibleLibraryMaterials : visibleLibraryCharacters).map((item) => {
              const kind = libraryPickerTab === "materials" ? "material" : "character";
              const selected = references.some((entry) => entry.libraryId === item.id && entry.libraryKind === kind);
              const available = kind === "material" ? Boolean(item.mediaPath) : Boolean(item.mediaPath || getStandardCharacterSource(item));
              const adding = libraryAddingId === `${kind}:${item.id}`;
              const name = kind === "material" ? item.title || item.originalName || "未命名图像" : item.name || "未命名角色";
              const meta = kind === "material" ? "素材库图像" : item.category || "角色库人物";
              return <button type="button" className={selected ? "selected" : ""} disabled={Boolean(libraryAddingId) || (!selected && references.length >= 3) || !available} aria-pressed={selected} onClick={() => toggleLibraryReference(item, kind)} key={`${kind}-${item.id}`}>
                <LibraryReferencePreview item={item} kind={kind}/><span className="image-library-picker-item-copy"><b title={name}>{name}</b><small>{available ? meta : "暂无可用参考图"}</small></span><i className={selected ? "selected" : adding ? "adding" : ""}>{adding ? <LoaderCircle className="rotating"/> : selected ? <X/> : <FolderPlus/>}{adding ? "正在加入" : selected ? "再次点击移除" : "加入参考图"}</i>
              </button>;
            })}
            {!(libraryPickerTab === "materials" ? visibleLibraryMaterials : visibleLibraryCharacters).length && <div className="image-library-picker-empty"><Search/><b>{libraryQuery ? "没有匹配结果" : libraryPickerTab === "materials" ? "还没有可用图像素材" : "还没有可用人物角色"}</b><small>{libraryQuery ? "换个关键词再试试" : "可先前往对应资料库添加内容"}</small></div>}
          </div>}
        </div>
        <footer><span><CircleHelp/>加入后会作为图像编辑参考，不会移动或删除资料库原文件</span><button type="button" onClick={() => setLibraryPickerOpen(false)}>完成</button></footer>
      </section>
    </div>}
    <AssetDetail asset={detailAsset} run={detailRun} notify={notify} onDelete={deleteDetailAsset} onRecreate={recreateImage} onAddToMaterials={addToMaterials} materialState={detailAsset ? materialStates[detailAsset.id] : "idle"} onClose={() => setDetailAsset(null)}/>
  </div>;
}
