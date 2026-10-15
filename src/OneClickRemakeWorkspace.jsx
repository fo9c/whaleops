import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Copy, FileText, Film, History, ImagePlus, Layers3, LoaderCircle, Monitor, Plus, RefreshCw, ScanLine, Settings2, Sparkles, Trash2, TriangleAlert, UploadCloud, Video, WandSparkles, X, Zap } from "lucide-react";
import { apiRequest as baseApiRequest, apiUrl, createClientId, fetchAuthenticatedMedia, getLongVideoProjects, getProvider, saveLongVideoProject, updateLongVideoProject, uploadLongVideoProjectMedia } from "./api.js";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";
import { remakePrice } from "../server/remake-pricing.mjs";
import { useMediaUrl } from "./AssetLibrary.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { SourceVideoPreview } from "./SourceVideoPreview.jsx";
import { ReferenceDurationControl } from "./ReferenceDurationControl.jsx";
import { VideoAudioSetting } from "./VideoAudioSetting.jsx";
import { ShotRecognitionProgress } from "./ShotRecognitionProgress.jsx";
import { useShotRecognitionProgress } from "./useShotRecognitionProgress.js";
import { recognitionDisplayStage, SHOT_RECOGNITION_LABELS } from "./shot-recognition-progress.js";
import { RemakeVideoComparison } from "./RemakeVideoComparison.jsx";
import { RemakeInspiration } from "./RemakeInspiration.jsx";
import { ArchivedRemakeImage as ArchivedImage, RemakeSavedInputs, RemakeSavedEvidence } from "./RemakeSavedProcess.jsx";
import { canDeleteRemake, hasSubmittedRemake, isLegacyRemake, remakeCompletedSteps, remakeHistory, remakeResultSource, REMAKE_WORKFLOW_TYPE } from "./remake-saved-process.js";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { inspectSourceVideo, recognizeSourceVideo, recoverSourceFrames } from "./shot-recognition.js";
import { shotAnalysisCallCount } from "./shot-timeline.js";
import { REMAKE_VERSION, hasReplacementChanges, outputRatio, replacementChanges, replacementSignature, revisionForStorage, remakeAnalysisForUse } from "./one-click-remake.js";
import { enforceRemakeNoSubtitles } from "../server/remake-prompt-policy.mjs";
import "./one-click-remake.css";
import { TURBO_IMAGE_NEGATIVE_PROMPT, turboShots, turboSignature, turboSize, turboImagePrompt, turboVideoPrompt, turboReady } from "./remake-turbo.js";
import { TASK_MODELS } from "../shared/task-model-routing.mjs";

const STAGES = ["识别原片", "替换内容", "设置与生成"];
const RATIOS = [
  { id: "adaptive", label: "跟随原片", hint: "保留原视频画幅" },
  { id: "9:16", label: "竖屏短视频", hint: "9:16 · 手机全屏" },
  { id: "16:9", label: "横屏视频", hint: "16:9 · 桌面与大屏" },
  { id: "1:1", label: "方形画面", hint: "1:1 · 商品展示" },
  { id: "4:3", label: "经典横向", hint: "4:3" },
  { id: "3:4", label: "经典竖向", hint: "3:4" },
];
const QUALITIES = [
  { id: "480P", label: "快速预览", hint: "480P · 验证画面" },
  { id: "720P", label: "标准画质", hint: "720P · 日常推荐" },
  { id: "1080P", label: "高清输出", hint: "1080P · 保留细节" },
];
const MODELS = [
  { id: "wan3.0-video", label: "Wan 3.0", hint: "标准版本" },
  { id: "wan3.0-video-prime", label: "Wan 3.0 Prime", hint: "加速生成" },
];

function normalizeProject(value = {}) {
  const modern = value.workflowVersion === REMAKE_VERSION;
  const analysis = modern ? remakeAnalysisForUse(value.analysis) : null;
  const next = {
    ...value, id: value.id || createClientId(), workflowType: value.workflowType === "one-click-remake-turbo" ? value.workflowType : "one-click-remake",
    title: value.title || value.source?.name || "新同款", createdAt: value.createdAt || new Date().toISOString(),
    status: value.status || "draft", stage: modern ? Math.min(3, Math.max(1, Number(value.stage) || 1)) : value.videoRunId ? 3 : 1,
    materials: Array.isArray(value.materials) ? value.materials.filter(item => item && typeof item === "object") : [], keyframeIds: Array.isArray(value.keyframeIds) ? value.keyframeIds.filter(id => typeof id === "string") : [], analysis,
    legacyAnalysis: value.legacyAnalysis || (modern ? null : value.analysis),
    transcript: String(value.transcript || ""), basePrompt: modern ? enforceRemakeNoSubtitles(value.basePrompt || analysis?.replicaPrompt || "") : "",
    finalPrompt: enforceRemakeNoSubtitles(value.finalPrompt), revision: revisionForStorage(value.revision), errorMessage: value.errorMessage || "",
    changes: { product: { enabled: false, description: "", materialId: "", ...value.changes?.product }, copy: { enabled: false, topic: "", productName: "", text: value.transcript || "", ...value.changes?.copy } },
    settings: { ratio: "adaptive", quality: "720P", audio: true, model: "wan3.0-video", durationMode: value.settings ? "fixed" : "reference", duration: Math.min(30, Math.max(2, Math.ceil(value.source?.duration || 10))), ...value.settings },
  };
  // Local policy upgrades do not invalidate an otherwise unchanged paid revision.
  if (value.revisionSignature && value.revisionSignature === replacementSignature(value)) next.revisionSignature = replacementSignature(next);
  return next;
}
function safePayload(project) {
  return JSON.parse(JSON.stringify(project, (key, value) => ["previewUrl", "file", "frame", "dataUrl", "viewerReadOnly", "viewerCanDelete", "ownerDisplayName", "finalSubmission"].includes(key) ? undefined : value));
}
function statusLabel(project) {
  return ({ draft: "待识别", analyzing: "识别中", review: "待修改", ready: "待生成", submitting: "提交待确认", generating: "生成中", completed: "已完成", failed: "未完成" })[project.status] || "待继续";
}
function seconds(time) { return `${Math.round((Number(time) || 0) * 10) / 10} 秒`; }
function dateLabel(time) { return new Date(time).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
async function imageData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("图片读取失败，请重新上传"));
    reader.readAsDataURL(blob);
  });
}
function frameFile(frame) {
  const [header, data] = frame.frame.split(",");
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  return new File([bytes], `${frame.id}.jpg`, { type: header.includes("jpeg") ? "image/jpeg" : "image/png" });
}
function Choice({ label, value, options, onChange, ratio = false, disabled }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const selected = options.find(item => item.id === value) || options[0];
  useEffect(() => {
    if (!open) return;
    const dismiss = event => { if (!root.current?.contains(event.target) || event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", dismiss); };
  }, [open]);
  return <div className="image-popover-field" ref={root}>
    <button className={ratio ? "image-popover-trigger ratio-popover-trigger" : "image-popover-trigger"} type="button" disabled={disabled} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{ratio ? <AspectRatioGlyph ratio={value}/> : <span className="video-quality-glyph"><Monitor/></span>}<span><b>{selected.label}</b><small>{ratio ? value === "adaptive" ? "跟随参考素材" : value : value.toLowerCase()}</small></span><ChevronDown/></button>
    {open && <div className={ratio ? "image-preset-menu ratio-preset-menu" : "image-preset-menu image-quality-menu"} role="menu" aria-label={label}>{options.map(item => <button type="button" role="menuitemradio" className={item.id === value ? "active" : ""} aria-checked={item.id === value} key={item.id} onClick={() => { onChange(item.id); setOpen(false); }}>{ratio && <AspectRatioGlyph ratio={item.id}/>}<span><b>{item.label}</b><small>{item.hint}</small></span>{value === item.id && <Check/>}</button>)}</div>}
  </div>;
}

export function OneClickRemakeWorkspace({ notify, openSettings, openVideoGeneration, active = true, entryVersion = 0, openRecordRequest }) {
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [provider, setProvider] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const recognitionProgress = useShotRecognitionProgress();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [run, setRun] = useState(null);
  const [turboPreview, setTurboPreview] = useState(null);
  const [recordStage, setRecordStage] = useState(3);
  const [resultView, setResultView] = useState("inspiration");
  const [previewFile, setPreviewFile] = useState(null);
  const [localSourceUrl, setLocalSourceUrl] = useState("");
  const current = useRef(null);
  function apiRequest(path, options = {}) {
    const billable = ['/api/one-click-remake/revise', '/api/images/generate', '/api/videos/tasks'].includes(path);
    const internal = ['/api/one-click-remake/revise', '/api/images/generate'].includes(path);
    return baseApiRequest(path, { ...options, headers: { ...options.headers,
      ...(internal ? { 'X-Record-Visibility': 'internal', 'X-Workflow-Type': REMAKE_WORKFLOW_TYPE } : {}),
      ...(billable && current.current?.id ? { 'X-Remake-Project-Id': current.current.id, 'X-Parent-Record-Id': current.current.id } : {}),
    } });
  }
  const files = useRef(new Map());
  const taskLock = useRef(false);
  const alive = useRef(true);
  const sourceInput = useRef(null);
  const productInput = useRef(null);
  const videoRef = useRef(null);
  const inputScrollRef = useRef(null);
  const resultScrollRef = useRef(null);
  const persistChain = useRef(Promise.resolve());
  const historyRef = useRef(null);
  const navigationVersion = useRef(0);
  const deletedIds = useRef(new Set());
  const readOnly = hasSubmittedRemake(project) || isLegacyRemake(project);
  const canDeleteSelected = resultView === "work" && canDeleteRemake(project);
  const deleting = busy === "正在删除记录";

  function setCurrent(next) { current.current = next; setProject(next); }
  function remember(next) {
    setProjects(items => [next, ...items.filter(item => item.id !== next.id)].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)));
  }
  async function persist(next, create = false) {
    if (deletedIds.current.has(next.id)) return next;
    if (next.localDraft && !create) {
      if (current.current?.id === next.id) setCurrent(next);
      return next;
    }
    if (create) {
      const payload = { ...next };
      delete payload.localDraft;
      const request = persistChain.current.catch(() => {}).then(() => saveLongVideoProject(safePayload(payload)));
      persistChain.current = request;
      const response = await request;
      const saved = normalizeProject({ ...payload, ...response.project });
      if (current.current?.id === saved.id) setCurrent(saved);
      remember(saved);
      return saved;
    }
    const snapshot = normalizeProject({ ...next, updatedAt: new Date().toISOString() });
    if (current.current?.id === snapshot.id || create) setCurrent(snapshot);
    remember(snapshot);
    const write = () => create ? saveLongVideoProject(safePayload(snapshot)) : updateLongVideoProject(snapshot.id, safePayload(snapshot));
    const request = persistChain.current.catch(() => {}).then(write);
    persistChain.current = request;
    await request;
    return snapshot;
  }
  function edit(patch) {
    const value = current.current;
    if (!value || taskLock.current || readOnly) return;
    setResultView("work");
    setCurrent(normalizeProject({ ...value, ...patch, errorMessage: "" }));
  }
  function saveDraft() {
    if (current.current && !taskLock.current && !readOnly) void persist(current.current).catch(error => notify?.(`保存失败：${error.message}`));
  }
  function changeSettings(patch) {
    edit({ settings: { ...current.current.settings, ...patch }, promptOverride: null });
    saveDraft();
  }
  function changeReplacement(type, patch) {
    const value = current.current;
    edit({ changes: { ...value.changes, [type]: { ...value.changes[type], ...patch } } });
  }
  async function withTask(label, callback, saveError = true, revealResult = true) {
    if (taskLock.current) return;
    if (revealResult) setResultView("work");
    taskLock.current = true; setBusy(label);
    try { await callback(); }
    catch (error) {
      if (alive.current) {
        const value = current.current;
        if (value && saveError) await persist({ ...value, errorMessage: error.message || "操作未完成，请重试", status: error.creditRefunded && value.status === "ready" ? "ready" : ["submitting", "generating"].includes(value.status) ? value.status : value.analysis ? "review" : "failed" }).catch(() => {});
        notify?.(error.message || "操作未完成，请重试");
      }
    } finally { taskLock.current = false; if (alive.current) setBusy(""); }
  }
  useEffect(() => {
    alive.current = true;
    getLongVideoProjects(100).then(result => {
      if (alive.current) setProjects(remakeHistory(result.projects).map(normalizeProject));
    }).catch(error => notify?.(`读取记录失败：${error.message}`)).finally(() => alive.current && setLoading(false));
    getProvider().then(value => alive.current && setProvider(value)).catch(() => alive.current && setProvider({ hasApiKey: false }));
    return () => { alive.current = false; };
  }, []);
  function openInspiration() {
    ++navigationVersion.current;
    setResultView("inspiration"); setHistoryOpen(false); setConfirmDelete(false); setTurboPreview(null);
    resultScrollRef.current?.scrollTo(0, 0);
  }
  useLayoutEffect(() => { if (active) openInspiration(); }, [active, entryVersion]);
  useLayoutEffect(() => {
    if (!previewFile) { setLocalSourceUrl(""); return; }
    const url = URL.createObjectURL(previewFile); setLocalSourceUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewFile]);
  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = event => { if (!historyRef.current?.contains(event.target) || event.key === "Escape") setHistoryOpen(false); };
    document.addEventListener("pointerdown", dismiss); document.addEventListener("keydown", dismiss);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", dismiss); };
  }, [historyOpen]);

  const archivedSource = useMediaUrl(project?.source?.mediaPath ? apiUrl(project.source.mediaPath) : "", Boolean(project?.source?.mediaPath));
  const sourceUrl = project?.source ? localSourceUrl || archivedSource : "";
  const resultSource = remakeResultSource(project, run);
  const resultUrl = useMediaUrl(resultSource, resultSource.startsWith("/api/"));
  // Reviewing history is transient navigation, never a persisted workflow edit.
  const stage = readOnly ? recordStage : project?.stage || 1;
  const completedSteps = remakeCompletedSteps(project);
  useEffect(() => {
    if (!readOnly) return;
    inputScrollRef.current?.scrollTo(0, 0);
    resultScrollRef.current?.scrollTo(0, 0);
  }, [stage, project?.id, readOnly]);
  useEffect(() => { if (!active) videoRef.current?.pause(); }, [active]);
  // Loaded analysis is already complete; displaying it must not start a timer
  // or rewrite the saved workflow. Live attempts always use their own state.
  const recognitionState = recognitionProgress.state.status === "idle" && project?.analysis
    ? { status: "completed", stage: "synthesizing", percent: 100, sampleCount: 0 }
    : recognitionProgress.state;
  const recognitionLabel = busy === "正在识别原片"
    ? SHOT_RECOGNITION_LABELS[recognitionDisplayStage(recognitionState.stage)] || busy
    : busy;

  async function loadRecord(item, { fromSource = false } = {}) {
    if (taskLock.current) return;
    const version = ++navigationVersion.current;
    await persistChain.current.catch(() => {});
    if (!alive.current || version !== navigationVersion.current || taskLock.current || deletedIds.current.has(item.id)) return;
    // Cached history can predate a permission update or a backend restart.
    // Always obtain the selected record's current server-granted capability.
    try {
      const response = await apiRequest(`/api/long-video/projects/${encodeURIComponent(item.id)}`);
      if (!alive.current || version !== navigationVersion.current || taskLock.current || deletedIds.current.has(item.id)) return;
      if (fromSource) requireNavigableRecord(response);
      if (!response.project) throw new Error("历史生成记录不存在");
      item = normalizeProject(response.project);
      remember(item);
    } catch (error) {
      if (fromSource) throw error;
      if (alive.current && version === navigationVersion.current) notify?.(`读取历史生成记录失败：${error.message}`);
      return;
    }
    setResultView("work");
    setCurrent(normalizeProject({ ...item, promptOverride: item.promptOverride == null ? null : enforceRemakeNoSubtitles(item.promptOverride) })); setPreviewFile(files.current.get(`${item.id}:source`) || null);
    setRun(null); setRecordStage(3); setTurboPreview(null); setHistoryOpen(false); setConfirmDelete(false); recognitionProgress.reset();
  }
  async function startNew() {
    if (taskLock.current) return;
    const version = ++navigationVersion.current;
    await persistChain.current.catch(() => {});
    if (!alive.current || version !== navigationVersion.current || taskLock.current) return;
    setCurrent(null); setRun(null); setRecordStage(3); setTurboPreview(null); setPreviewFile(null); setConfirmDelete(false); setHistoryOpen(false); recognitionProgress.reset();
    openInspiration();
  }
  useRecordNavigation(openRecordRequest, id => loadRecord({ id }, { fromSource: true }), { busy: Boolean(busy) || taskLock.current, ready: active && !loading, notify });
  async function mediaBlob(item, record = current.current) {
    const cached = files.current.get(`${record.id}:${item?.id}`);
    if (cached) return cached;
    if (item?.mediaPath) return fetchAuthenticatedMedia(item.mediaPath);
    throw new Error(`${item?.name || "素材"}的原文件不可用，请重新上传`);
  }
  async function uploadSource(file) {
    if (!file) return;
    if (!file.type.startsWith("video/")) return notify?.("请选择 MP4、MOV 或 WebM 视频");
    if (file.size > 150 * 1024 * 1024) return notify?.("原视频不能超过 150MB");
    await withTask("正在读取原视频", async () => {
      const metadata = await inspectSourceVideo(file);
      if (metadata.duration < 2 || metadata.duration > 30) throw new Error(`原视频为 ${seconds(metadata.duration)}，当前同款生成支持 2–30 秒`);
      const next = normalizeProject({ workflowType: REMAKE_WORKFLOW_TYPE, workflowVersion: REMAKE_VERSION, title: file.name, source: { id: "source", name: file.name, mimeType: file.type, size: file.size, ...metadata } });
      files.current.set(`${next.id}:source`, file); setPreviewFile(file); setRun(null); recognitionProgress.reset();
      setCurrent({ ...next, localDraft: true });
      setConfirmDelete(false);
    }, false, false);
  }
  async function recognize() {
    if (!current.current?.source) return;
    await withTask("正在识别原片", async () => {
      let value = current.current;
      recognitionProgress.start({ duration: value.source.duration, providerCalls: shotAnalysisCallCount(value.keyframeIds?.length || Math.max(1, Math.ceil(value.source.duration / 2))) });
      try {
        const providerValue = await getProvider(); setProvider(providerValue);
        if (!providerValue.hasApiKey) throw new Error("请先在设置中配置模型服务");
        const blob = await mediaBlob(value.source, value);
        const file = new File([blob], value.source.name, { type: value.source.mimeType || blob.type });
        // Upload selection is only a local draft. Explicit recognition creates
        // the record before media archival and any billable model calls.
        if (value.localDraft) value = await persist(value, true);
        if (!value.source.mediaPath) {
          const archive = await uploadLongVideoProjectMedia(value.id, file, { role: "source", mediaId: "source" });
          value = { ...value, source: { ...value.source, ...archive.project.source } };
        }
        await persist({ ...value, status: "analyzing", errorMessage: "" });
        const result = await recognizeSourceVideo({ file, source: value.source, visionModel: TASK_MODELS.visionQuality, textModel: TASK_MODELS.textQuality, workflowType: "one-click-remake", remakeProjectId: value.id, valid: () => alive.current,
          onProgress: (key, percent) => { if (alive.current) recognitionProgress.report(key, percent); },
        });
        if (!alive.current) return;
        if (!result.analysis?.replicaPrompt?.trim() || !result.analysis?.sections?.length) throw new Error("识别未返回完整提示词，请重新识别");
        value = { ...value, workflowVersion: REMAKE_VERSION, status: "review", stage: 1, analysis: result.analysis,
          basePrompt: result.analysis.replicaPrompt, finalPrompt: "", promptOverride: null, revision: null, revisionSignature: "", transcript: result.transcript,
          transcriptSegments: result.transcriptSegments, transcriptionRunId: result.transcriptionRunId,
          warning: result.warning, scanRate: result.scanRate, shots: result.shots.map(({ frame, ...shot }) => shot), keyframeIds: result.shots.map(shot => shot.id),
          changes: { product: { enabled: false, description: "", materialId: "" }, copy: { enabled: false, text: result.transcript, topic: "", productName: "" } }, errorMessage: "",
        };
        for (const frame of result.shots) files.current.set(`${value.id}:${frame.id}`, frameFile(frame));
        value.materials = [...value.materials.filter(item => !item.id.startsWith("shot-")), ...result.shots.map(({ frame, ...item }) => ({ ...item, kind: "keyframe", name: `${item.id}.jpg`, mimeType: "image/jpeg" }))];
        // Save the paid result before archiving, so disk errors never force a new model call.
        await persist(value);
        // Keep the final display stage active until evidence is safely archived.
        // A finished model call alone must not present the whole workflow as 100%.
        recognitionProgress.report("synthesizing", 100); setBusy("正在保存镜头证据");
        for (let i = 0; i < result.shots.length; i += 1) {
          const shot = result.shots[i];
          const uploaded = await uploadLongVideoProjectMedia(value.id, files.current.get(`${value.id}:${shot.id}`), { role: "material", mediaId: shot.id });
          const material = { ...value.materials.find(item => item.id === shot.id), ...uploaded.media };
          value = { ...value, materials: value.materials.map(item => item.id === shot.id ? material : item) };
          await persist(value);
        }
        if (alive.current) {
          recognitionProgress.complete();
          notify?.(`已识别 ${result.shots.length} 个镜头，可继续选择替换内容`);
        }
      } catch (error) {
        if (alive.current) recognitionProgress.fail();
        throw error;
      }
    });
  }
  async function uploadProduct(file) {
    if (!file || !current.current) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return notify?.("请上传 10MB 以内的 JPG、PNG 或 WEBP 图片");
    await withTask("正在保存产品素材", async () => {
      const value = current.current, id = `product-${createClientId()}`;
      const response = await uploadLongVideoProjectMedia(value.id, file, { role: "material", mediaId: id });
      files.current.set(`${value.id}:${id}`, file);
      await persist({ ...value, materials: [...value.materials, response.media], changes: { ...value.changes, product: { ...value.changes.product, enabled: true, materialId: id } } });
    });
  }
  async function advance() {
    const value = current.current;
    if (!value?.analysis || !value.basePrompt.trim()) return notify?.("请先识别并确认原片提示词");
    await withTask("正在保存", async () => {
      if (value.stage === 1) { await persist({ ...value, stage: 2 }); return; }
      const signature = replacementSignature(value);
      if (hasReplacementChanges(value) && signature !== value.revisionSignature) {
        setBusy("正在根据修改更新提示词");
        const changes = replacementChanges(value);
        if (changes.product.enabled) {
          if (!changes.product.description && !changes.product.materialId) throw new Error("请上传目标产品图片或填写产品描述");
          if (changes.product.materialId) {
            const material = value.materials.find(item => item.id === changes.product.materialId);
            changes.product.image = { name: material?.name, dataUrl: await imageData(await mediaBlob(material, value)) };
          }
        }
        const response = await apiRequest("/api/one-click-remake/revise", { method: "POST", timeoutMs: 240_000, body: JSON.stringify({
          visionModel: TASK_MODELS.visionQuality, textModel: TASK_MODELS.textQuality, source: value.source, analysis: value.analysis, prompt: value.basePrompt, transcript: value.transcript, changes,
        }) });
        if (!response.prompt?.trim()) throw new Error("模型未返回修改后的提示词，请重试");
        await persist({ ...value, stage: 3, status: "ready", finalPrompt: response.prompt, promptOverride: null, revision: revisionForStorage(response), revisionSignature: signature, errorMessage: "" });
      } else {
        await persist({ ...value, stage: 3, status: "ready", finalPrompt: hasReplacementChanges(value) ? value.finalPrompt : value.basePrompt,
          revision: hasReplacementChanges(value) ? value.revision : null, revisionSignature: signature, promptOverride: null, errorMessage: "" });
      }
    });
  }
  async function generateTurboFrames(onlyShotId) {
    await withTask("正在编辑目标分镜", async () => {
      let value = current.current;
      if (value.revisionSignature !== replacementSignature(value)) throw new Error("内容已更改，请返回第二步更新提示词");
      const shots = turboShots(value);
      if (!shots.length) throw new Error("没有可用的分镜证据，请重新识别");
      const signature = turboSignature(value);
      const previous = value.turbo?.signature === signature ? value.turbo.frames : [];
      value = await persist({ ...value, errorMessage: "", turbo: { signature, approved: false, frames: shots.map(s => previous?.find(f => f.id === s.id) || { id: s.id, status: "queued" }) } });
      const updateFrame = async (id, patch) => {
        value = await persist({ ...value, turbo: { ...value.turbo, frames: value.turbo.frames.map(f => f.id === id ? { ...f, ...patch } : f) } });
      };
      for (const [index, shot] of shots.entries()) {
        if (onlyShotId && shot.id !== onlyShotId) continue;
        let state = value.turbo.frames.find(f => f.id === shot.id);
        if (state.status === "completed") continue;
        if (["running", "uncertain"].includes(state.status) && !state.assetId) throw new Error("上次图像调用结果待确认，请先在图像生成中核对；本批次已暂停自动重试，避免重复扣费。");
        setBusy(`编辑目标分镜 ${index + 1}/${shots.length}`);
        try {
          if (!state.assetId) {
            if (!shot.frame.mediaPath && !files.current.has(`${value.id}:${shot.id}`)) {
              const recovered = await recoverSourceFrames({ file: await mediaBlob(value.source, value), shots: [shot.frame], valid: () => alive.current });
              if (!recovered[0]) throw new Error("无法恢复原片关键帧");
              files.current.set(`${value.id}:${shot.id}`, frameFile(recovered[0]));
            }
            const inputs = [shot.frame];
            if (value.changes.product.enabled && value.changes.product.materialId) inputs.push(value.materials.find(m => m.id === value.changes.product.materialId));
            const images = await Promise.all(inputs.map(async m => ({ name: m?.name, dataUrl: await imageData(await mediaBlob(m, value)) })));
            await updateFrame(shot.id, { status: "running", error: "" });
            let response;
            try {
              response = await apiRequest("/api/images/generate", { method: "POST", timeoutMs: 600_000, body: JSON.stringify({ model: "qwen-image-3.0", images, prompt: turboImagePrompt(value), negativePrompt: TURBO_IMAGE_NEGATIVE_PROMPT, size: turboSize(value), n: 1, promptExtend: false, watermark: false, protocol: "auto" }) });
            } catch (error) {
              await updateFrame(shot.id, { status: error.status >= 400 && error.status < 500 && error.status !== 408 ? "failed" : "uncertain", error: error.message });
              throw error;
            }
            const asset = response.assets?.[0];
            if (!asset?.id) {
              await updateFrame(shot.id, { status: "uncertain", error: "模型响应缺少资产，请在图像生成中核对" });
              throw new Error("模型响应缺少图像资产，暂停重复调用");
            }
            await updateFrame(shot.id, { status: "archiving", assetId: asset.id, imageRunId: response.run?.id });
            state = value.turbo.frames.find(f => f.id === shot.id);
          }
          // Once an asset exists, retries only archive it; never charge for another image.
          await apiRequest(`/api/assets/${state.assetId}/archive`, { method: "POST" });
          const blob = await fetchAuthenticatedMedia(`/api/assets/${state.assetId}/media`);
          const mediaId = `turbo-${createClientId()}`;
          const file = new File([blob], `目标分镜-${index + 1}.png`, { type: blob.type || "image/png" });
          const uploaded = await uploadLongVideoProjectMedia(value.id, file, { role: "material", mediaId });
          value = { ...value, materials: [...value.materials, uploaded.media] };
          await updateFrame(shot.id, { status: "completed", mediaId, error: "" });
        } catch (error) {
          const latest = value.turbo.frames.find(f => f.id === shot.id);
          if (!["running", "uncertain"].includes(latest.status)) await updateFrame(shot.id, { status: "failed", error: error.message });
          throw error;
        }
      }
      notify?.(onlyShotId ? "当前目标图已重新编辑，其他图片未重新调用" : "目标分镜已生成，请检查产品和字幕后确认");
    });
  }
  async function generate() {
    let value = current.current;
    if (!value?.analysis || !value.finalPrompt || ["submitting", "generating", "completed"].includes(value.status)) return;
    if (value.revisionSignature !== replacementSignature(value)) return notify?.("内容已更改，请返回第二步更新提示词");
    await withTask("正在准备生成素材", async () => {
      if (!turboReady(value)) throw new Error("请先生成并确认全部目标分镜");
      const refs = value.turbo.frames.map(f => value.materials.find(m => m.id === f.mediaId));
      const media = await Promise.all(refs.map(async item => ({ type: "reference_image", name: item.name, size: item.size,
        mimeType: item.mimeType || "image/jpeg", url: await imageData(await mediaBlob(item, value)) })));
      const prompt = turboVideoPrompt(value);
      if (!prompt || prompt.length > 20000) throw new Error("视频提示词需为 1–20000 字，请在右侧精简后重试");
      setBusy("正在创建视频任务");
      // Persist before the billable request: a lost response or reload must not
      // silently re-enable submission and create a second paid video task.
      await persist({ ...value, status: "submitting", submissionStartedAt: new Date().toISOString(), submittedPrompt: prompt, errorMessage: "" });
      let response;
      try {
        response = await apiRequest("/api/videos/tasks", { method: "POST", timeoutMs: 180_000, body: JSON.stringify({
          mode: "one-click-remake", model: value.settings.model, region: "cn-beijing", prompt, media,
          ratio: outputRatio(value), resolution: value.settings.quality, duration: String(remakePrice(value.settings.duration).seconds), smartDuration: false,
          audio: value.settings.audio, promptExtend: false, watermark: false, seed: "", extraParameters: "",
        }) });
      } catch (error) {
        if (error.creditRefunded === true || (error.status >= 400 && error.status < 500 && error.status !== 408)) {
          await persist({ ...value, status: "ready", submissionStartedAt: null, errorMessage: error.message });
          throw error;
        }
        throw new Error("提交结果暂时无法确认，已暂停重复生成。请到视频模型调用核对任务，避免重复扣费。");
      }
      if (!response.run?.id) throw new Error("没有取得视频任务编号，请在视频模型调用中核对任务后再重试");
      if ((response.creditRefunded || response.creditRefundAlreadyApplied) && ["FAILED", "CANCELED"].includes(response.run.taskStatus)) {
        setRun(null);
        await persist({ ...value, status: "ready", submissionStartedAt: null, videoRunId: null, videoTaskId: null, videoUrl: "", errorMessage: "视频任务明确失败，积分已退回，可以重新提交。" });
        notify?.("视频任务明确失败，积分已退回，可以重新提交。");
        return;
      }
      setRun(response.run);
      await persist({ ...value, status: "generating", stage: 3, submittedPrompt: prompt, videoRunId: response.run.id,
        videoTaskId: response.run.taskId, videoUrl: "", errorMessage: "", generations: [...(value.generations || []), { runId: response.run.id, prompt, settings: value.settings, createdAt: new Date().toISOString() }] });
      setResultView("work"); setHistoryOpen(false);
      notify?.("视频任务已创建，可以稍后从历史生成记录继续查看");
    });
  }
  useEffect(() => {
    if (!project?.videoRunId) { setRun(null); return; }
    let disposed = false;
    apiRequest(`/api/video-runs/${encodeURIComponent(project.videoRunId)}`).then(value => { if (!disposed) setRun(value); }).catch(() => {});
    return () => { disposed = true; };
  }, [project?.id, project?.videoRunId]);
  const pendingIds = projects.filter(item => item.status === "generating" && item.videoRunId).map(item => `${item.id}:${item.videoRunId}`).join("|");
  const recordsRef = useRef(projects); recordsRef.current = projects;
  useEffect(() => {
    if (!pendingIds) return;
    let disposed = false, refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        for (const item of recordsRef.current.filter(entry => entry.status === "generating" && entry.videoRunId)) {
          const value = await apiRequest(`/api/video-runs/${encodeURIComponent(item.videoRunId)}/refresh`, { method: "POST", timeoutMs: 20_000 }).catch(() => null);
          if (disposed || !value || deletedIds.current.has(item.id)) continue;
          if (current.current?.id === item.id) setRun(value);
          let patch;
          if (value.taskStatus === "SUCCEEDED" && (value.archivedVideoUrl || value.videoUrl)) patch = { status: "completed", videoUrl: value.archivedVideoUrl || value.videoUrl, errorMessage: "" };
          else if (["FAILED", "CANCELED"].includes(value.taskStatus) && (value.creditRefunded || value.creditRefundAlreadyApplied)) patch = { status: "ready", submissionStartedAt: null, videoRunId: null, videoTaskId: null, videoUrl: "", errorMessage: "视频任务明确失败，积分已退回，可以重新提交。" };
          else if (["FAILED", "CANCELED", "UNKNOWN", "SUBMIT_FAILED"].includes(value.taskStatus)) patch = { status: "failed", errorMessage: value.errorMessage || "视频任务未完成" };
          if (patch) {
            const latest = current.current?.id === item.id ? current.current : recordsRef.current.find(entry => entry.id === item.id);
            if (latest?.videoRunId === item.videoRunId) {
              await persist({ ...latest, ...patch }).catch(() => {});
            }
          }
        }
      } finally { refreshing = false; }
    };
    void refresh(); const timer = window.setInterval(refresh, 15_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [pendingIds]);
  async function remove({ deleteLocalFiles = false } = {}) {
    const value = current.current;
    if (!canDeleteRemake(value) || taskLock.current) return;
    ++navigationVersion.current;
    taskLock.current = true; setBusy("正在删除记录");
    deletedIds.current.add(value.id);
    try {
      await persistChain.current.catch(() => {}); await baseApiRequest(`/api/long-video/projects/${encodeURIComponent(value.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      setProjects(items => items.filter(item => item.id !== value.id));
      for (const key of files.current.keys()) if (key.startsWith(`${value.id}:`)) files.current.delete(key);
      setCurrent(null); setPreviewFile(null); setRun(null); setConfirmDelete(false); recognitionProgress.reset();
      openInspiration();
      notify?.("制作记录已删除，账单与审计保留，不退还积分");
    } catch (error) {
      deletedIds.current.delete(value.id);
      // A failed delete must never rewrite the record or its production status.
      if (alive.current) notify?.(error.message || "删除失败，请重试");
      throw error;
    } finally {
      taskLock.current = false;
      if (alive.current) setBusy("");
    }
  }

  const target = project?.materials.find(item => item.id === project.changes.product.materialId);
  const resultMode = stage === 3 && (readOnly || ["submitting", "generating", "completed"].includes(project?.status) || Boolean(project?.videoRunId && project?.status === "failed"));
  const submitted = ["submitting", "generating", "completed"].includes(project?.status);
  const prompt = readOnly ? (stage === 1 ? project.basePrompt : project.submittedPrompt || project.finalPrompt || "") : stage === 3 && project?.analysis ? turboVideoPrompt(project) : project?.basePrompt;
  const sections = project?.revision && stage === 3 ? project.revision.sections : project?.analysis?.sections;
  const warnings = [...new Set([project?.warning, ...(project?.analysis?.evidenceWarnings || [])].filter(Boolean))];
  const staleTurbo = !readOnly && project?.turbo && project.turbo.signature !== turboSignature(project);
  const selectedTurboShots = !readOnly ? turboShots(project) : [];
  const completedTurboShots = staleTurbo ? 0 : selectedTurboShots.filter(shot => project?.turbo?.frames?.some(f => f.id === shot.id && f.status === "completed" && project.materials.some(m => m.id === f.mediaId && m.mediaPath))).length;
  const turboImagesReady = Boolean(selectedTurboShots.length && completedTurboShots === selectedTurboShots.length);
  const turboBillableImages = selectedTurboShots.filter(shot => staleTurbo || !project?.turbo?.frames?.some(f => f.id === shot.id && (f.status === "completed" || f.assetId))).length;

  return <section className="remake-workspace video-business-workspace" data-readonly={readOnly || undefined} aria-label="一键做同款工作区">
    {turboPreview && <div className="turbo-lightbox" role="dialog" aria-modal="true" aria-label="目标分镜大图" onClick={() => setTurboPreview(null)} onKeyDown={event => { if (event.key === "Escape") setTurboPreview(null); }}><button type="button" autoFocus onClick={() => setTurboPreview(null)} aria-label="关闭大图"><X/></button><ArchivedImage item={turboPreview} alt="目标分镜完整大图"/></div>}
    <aside className="remake-create-column">
      <VideoWorkspaceHeading as="header" intro icon={WandSparkles} title="一键做同款" description={readOnly ? "已保存的制作过程 · 只读查看" : "识别原片，替换内容并生成同款视频"}/>
    <div className="remake-input">
      {stage > 1 && (stage !== 3 || readOnly) && <InputCardHeading className="remake-input-title" icon={stage === 2 ? RefreshCw : Settings2} title={stage === 2 ? readOnly ? "本次替换内容" : "是否需要替换内容？" : "生成参数"} description={readOnly ? "已保存的制作过程 · 只读查看" : stage === 2 ? "两项可以分别选择，也可以全部保留" : "确认提示词和参数后生成"}/>}
      <div className="remake-input-scroll" ref={inputScrollRef}>
        {readOnly ? <RemakeSavedInputs project={project} stage={stage} sourceUrl={sourceUrl} videoRef={videoRef} onPreview={setTurboPreview}/> : <>
        {stage === 1 && <>
          <InputCardHeading icon={Video} title="仿制视频"/>
          <input ref={sourceInput} hidden type="file" accept="video/mp4,video/quicktime,video/webm" onChange={event => { uploadSource(event.target.files?.[0]); event.target.value = ""; }}/>
          {sourceUrl ? <SourceVideoPreview src={sourceUrl} videoRef={videoRef} name={project.source.name} duration={project.source.duration} width={project.source.width} height={project.source.height} disabled={Boolean(busy)} onReupload={() => sourceInput.current?.click()}/> : <button type="button" className="remake-upload" disabled={Boolean(busy)} onClick={() => sourceInput.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy) uploadSource(event.dataTransfer.files?.[0]); }}><UploadCloud/><b>{project?.source ? "重新上传原视频" : "上传需要仿制的视频"}</b><small>MP4、MOV、WebM · 2–30 秒 · 最大 150MB</small></button>}
          <ShotRecognitionProgress state={recognitionState} completedHint="提示词已就绪，确认后可继续选择替换内容"/>
          {project?.legacyAnalysis && !project.analysis && <p className="remake-note">这条记录使用旧版拆解。原素材和生成结果仍保留；重新识别后可进入新的替换流程。</p>}
          {project?.status === "analyzing" && !busy && <p className="remake-note">上次识别未完成，请重新识别。</p>}
          {provider?.hasApiKey === false && <button type="button" className="remake-link" onClick={openSettings}>前往设置配置模型服务</button>}
        </>}
        {stage === 2 && <>
          <section className="remake-replacement"><label className="remake-toggle"><ImagePlus/><span><b>内容 / 产品</b><small>提供目标图片或产品描述</small></span><input type="checkbox" aria-label="替换内容产品" checked={project.changes.product.enabled} disabled={Boolean(busy)} onChange={event => { changeReplacement("product", { enabled: event.target.checked }); saveDraft(); }}/></label>
            {project.changes.product.enabled && <div className="remake-replacement-body"><input ref={productInput} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { uploadProduct(event.target.files?.[0]); event.target.value = ""; }}/><button type="button" className={`remake-upload remake-product ${target ? "has-image" : ""}`} disabled={Boolean(busy)} onClick={() => productInput.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy) uploadProduct(event.dataTransfer.files?.[0]); }}>{target ? <><ArchivedImage item={target} alt="目标产品素材"/><small>点击更换图片</small></> : <><ImagePlus/><b>上传目标产品图片</b><small>JPG、PNG、WEBP · 最大 10MB</small></>}</button>{target && <button type="button" className="remake-link" disabled={Boolean(busy)} onClick={() => { changeReplacement("product", { materialId: "" }); saveDraft(); }}><X/>移除本次图片</button>}<label className="remake-field"><span>产品描述 <small>可选</small></span><textarea aria-label="产品描述" disabled={Boolean(busy)} value={project.changes.product.description} onChange={event => changeReplacement("product", { description: event.target.value })} onBlur={saveDraft} maxLength={2000} placeholder="例如：换成这款银色保温杯，保留原片的使用场景和演示节奏"/></label></div>}
          </section>
          <section className="remake-replacement"><label className="remake-toggle"><FileText/><span><b>视频文案</b><small>更换主题、产品名称或修改原文案</small></span><input type="checkbox" aria-label="替换视频文案" checked={project.changes.copy.enabled} disabled={Boolean(busy)} onChange={event => { changeReplacement("copy", { enabled: event.target.checked }); saveDraft(); }}/></label>
            {project.changes.copy.enabled && <div className="remake-replacement-body"><label className="remake-field"><span>新的主题 <small>可选</small></span><input aria-label="新的主题" disabled={Boolean(busy)} value={project.changes.copy.topic} onChange={event => changeReplacement("copy", { topic: event.target.value })} onBlur={saveDraft} maxLength={500} placeholder="例如：从便携保温改为办公室健康饮水"/></label><label className="remake-field"><span>产品名称 <small>可选</small></span><input aria-label="产品名称" disabled={Boolean(busy)} value={project.changes.copy.productName} onChange={event => changeReplacement("copy", { productName: event.target.value })} onBlur={saveDraft} maxLength={200} placeholder="输入这次使用的产品名称"/></label><label className="remake-field"><span>视频文案 <small>已填入原文案，可直接修改</small></span><textarea className="remake-copy-editor" aria-label="修改视频文案" disabled={Boolean(busy)} value={project.changes.copy.text} onChange={event => changeReplacement("copy", { text: event.target.value })} onBlur={saveDraft} maxLength={12000} placeholder="原片没有识别到口播，可在这里填写新文案"/></label><p className="remake-note">只填写主题或产品名时，AI 会沿用原片节奏改写。直接修改文案时，以你填写的文字为准。</p></div>}
          </section>
          {!hasReplacementChanges(project) && <p className="remake-note">保留原片内容，直接使用第一步确认的提示词。</p>}
        </>}
        {stage === 3 && <>
          {project.analysis ? <><section className="video-output-card video-popover-card remake-generation-parameters"><InputCardHeading icon={Settings2} title="生成参数"/><div className="image-compact-presets video-output-presets"><Choice label="视频画面比例" value={project.settings.ratio} options={RATIOS} ratio disabled={Boolean(busy) || submitted} onChange={ratio => changeSettings({ ratio })}/><Choice label="视频画质" value={project.settings.quality} options={QUALITIES} disabled={Boolean(busy) || submitted} onChange={quality => changeSettings({ quality })}/></div>
          <ReferenceDurationControl compact value={project.settings.duration} smart={project.settings.durationMode === "reference"} referenceDuration={Math.ceil(project.source?.duration || 0)} disabled={Boolean(busy) || submitted} onChange={(duration, smart) => changeSettings({ duration, durationMode: smart ? "reference" : "fixed" })}/>
          <VideoAudioSetting checked={project.settings.audio} disabled={Boolean(busy) || submitted} onChange={audio => changeSettings({ audio })}/></section><div className="remake-checklist"><Check/><span>{`${turboShots(project).length} 张精选分镜先编辑，再生成视频`}</span></div><p className="remake-note">原片用于分析；视频生成仅使用确认后的目标分镜与新提示词。</p></> : <p className="remake-note">这是旧版制作记录，生成结果可继续查看。重新识别原片后可使用新的制作流程。</p>}
          {project.videoRunId && <p className="remake-note">{statusLabel(project)}{project.videoTaskId ? ` · ${project.videoTaskId}` : ""}</p>}
        </>}
        </>}
        {project?.errorMessage && <div className="remake-error" role="alert"><TriangleAlert/><span>{project.errorMessage}</span></div>}
      </div>
      <nav className={`remake-steps${readOnly ? ' is-review' : ''}`} aria-label="同款制作步骤">{STAGES.map((label, index) => <button type="button" key={label} title={readOnly ? `查看已保存的${label}` : undefined} className={[stage === index + 1 ? "active" : "", completedSteps[index] ? "done" : ""].filter(Boolean).join(" ")} aria-current={stage === index + 1 ? "step" : undefined} disabled={Boolean(busy) || (!readOnly && (submitted || index + 1 > stage))} onClick={() => { setResultView("work"); if (readOnly) { setRecordStage(index + 1); setTurboPreview(null); } else if (project) { edit({ stage: index + 1 }); saveDraft(); } }}><i>{completedSteps[index] ? <Check aria-label="已完成"/> : index + 1}</i><span>{label}</span></button>)}</nav>
    </div>
      <footer className="remake-submit video-generation-submit">
        {readOnly ? <button type="button" className="remake-primary video-generation-primary" disabled={Boolean(busy)} onClick={startNew}><RefreshCw/><span><b>重新创作</b></span></button> : <>
        {stage === 1 ? <>{project?.analysis && <button type="button" className="remake-secondary" disabled={Boolean(busy)} onClick={recognize}><RefreshCw/>重新识别</button>}<button type="button" className="remake-primary video-generation-primary" disabled={!project?.source || Boolean(busy)} onClick={project?.analysis ? advance : recognize}>{busy ? <LoaderCircle className="rotating"/> : project?.analysis ? <ArrowRight/> : <Zap/>}<span><b>{busy ? recognitionLabel : project?.analysis ? "下一步：选择替换内容" : "开始生成"}</b></span></button></> : stage === 2 ? <><button type="button" className="remake-secondary" disabled={Boolean(busy)} onClick={() => { edit({ stage: 1 }); saveDraft(); }}><ArrowLeft/>返回</button><button type="button" className="remake-primary video-generation-primary" disabled={Boolean(busy)} onClick={advance}>{busy ? <LoaderCircle className="rotating"/> : <ArrowRight/>}<span><b>{busy || (hasReplacementChanges(project) ? "更新提示词并继续" : "不替换，进入生成设置")}</b></span></button></> : <><button type="button" className="remake-secondary" disabled={Boolean(busy) || ["submitting", "generating"].includes(project?.status)} onClick={() => { edit({ stage: project.analysis ? 2 : 1, status: project.analysis ? "review" : "draft" }); saveDraft(); }}><ArrowLeft/>返回修改</button><button type="button" className="remake-primary video-generation-primary" disabled={Boolean(busy) || submitted || !project?.analysis || !project?.finalPrompt || !turboReady(project)} onClick={generate}>{busy || project?.status === "generating" ? <LoaderCircle className="rotating"/> : <Zap/>}<span><b>{busy || (project?.status === "submitting" ? "提交待确认" : project?.status === "completed" ? "视频已完成" : project?.status === "generating" ? "视频生成中" : "开始生成")}</b></span></button></>}
        </>}
        {!readOnly && <p className="remake-generation-caption video-generation-caption"><i aria-hidden="true"/>鲸鱼AI{!busy && !submitted && (stage === 1 ? Boolean(project?.source) : stage === 3 && Boolean(project?.analysis && project?.finalPrompt && turboReady(project))) ? ` · 预计消耗 ${remakePrice(project.settings.duration).points} 积分` : ""}</p>}
      </footer>
    </aside>
    <article className="remake-output">
      <header className="video-workspace-result-header">
        <VideoWorkspaceHeading className="remake-output-heading" icon={Sparkles} title={resultView === "inspiration" ? "灵感" : resultMode ? "同款视频" : readOnly ? (stage === 1 ? "原片识别过程" : "替换内容与分镜") : stage === 3 ? "最终提示词" : "仿制提示词"} description={resultView === "inspiration" ? "原片与同款效果对比" : project?.analysis ? `${project.keyframeIds.length} 个镜头证据 · ${project.analysis.sections.length} 个主要片段` : readOnly ? "查看这条记录已归档的内容" : "等待原片识别结果"}/>
        <div className="remake-header-actions">
          <div className="remake-history" ref={historyRef}>
            <button type="button" disabled={Boolean(busy)} aria-expanded={historyOpen} onClick={() => { setHistoryOpen(!historyOpen); if (!historyOpen) { setLoading(true); getLongVideoProjects(100).then(result => { if (alive.current) setProjects(remakeHistory(result.projects).map(normalizeProject)); }).catch(error => notify?.(`读取历史生成记录失败：${error.message}`)).finally(() => alive.current && setLoading(false)); } }}><History/>历史生成记录<small>{projects.length >= 100 ? "99+" : projects.length}</small><ChevronDown/></button>
            {historyOpen && <div className="remake-history-menu" role="dialog" aria-label="历史生成记录"><div className="remake-history-menu-head"><b>历史生成记录</b><button type="button" onClick={startNew}><Plus/>重新创作</button></div>{loading ? <p>正在读取记录…</p> : !projects.length ? <p>点击开始生成后，记录会保存在这里。</p> : projects.map(item => <button type="button" key={item.id} className={`remake-history-item${resultView === "work" && project?.id === item.id ? " active" : ""}`} onClick={() => loadRecord(item)}><div className="remake-history-thumbnail"><ArchivedImage item={item.materials.find(media => item.keyframeIds.includes(media.id) && media.mediaPath)} alt="原视频关键画面"/></div><span className="remake-history-copy"><b title={item.title}>{item.title}</b><small>{item.source?.width && item.source?.height ? `${item.source.width} × ${item.source.height}` : "分辨率未记录"} · {item.source?.duration ? seconds(item.source.duration) : "时长未记录"}</small><small>{dateLabel(item.createdAt)} · {item.ownerDisplayName || "创建用户未记录"}</small></span><em className={`remake-history-status ${item.status}`}>{statusLabel(item)}</em></button>)}</div>}
          </div>
          <button type="button" aria-pressed={resultView === "inspiration"} onClick={openInspiration}><Sparkles/>灵感</button>
          <button type="button" className="remake-delete-action" aria-label="删除历史生成记录" aria-expanded={confirmDelete} aria-haspopup="dialog"
            title={resultView === "inspiration" || !project ? "请先选择历史生成记录" : !canDeleteRemake(project) ? "无权删除这条记录" : busy ? "请等待当前操作完成" : "删除这条历史生成记录"}
            disabled={!canDeleteSelected || Boolean(busy)} onClick={() => { setHistoryOpen(false); setConfirmDelete(!confirmDelete); }}>
            {deleting ? <LoaderCircle className="rotating"/> : <Trash2/>}{deleting ? "正在删除" : "删除记录"}
          </button>
        </div>
      </header>
      <RecordDeleteDialog open={confirmDelete && Boolean(project)} type="long_video_project" recordId={project?.id} title={project?.title} onClose={() => setConfirmDelete(false)} onConfirm={remove}/>
      <div className="remake-result-scroll" ref={resultScrollRef}>
        <div hidden={resultView !== "inspiration"}><RemakeInspiration active={active && resultView === "inspiration"}/></div>
        {resultView === "inspiration" ? null : <>
        {readOnly && stage !== 3 && <RemakeSavedEvidence project={project} stage={stage} onPreview={setTurboPreview}/>}
        {!(readOnly && stage !== 3) && <>
        {resultMode ? <section className="remake-result-video">{project.status === "submitting" && !busy ? <div className="remake-empty"><span><TriangleAlert/></span><h3>提交状态待确认</h3><p>为避免重复扣费，已暂停再次提交。请到视频模型调用核对是否已经创建任务。</p><button type="button" className="remake-link" onClick={openVideoGeneration}>查看视频模型调用</button></div> : project.status === "completed" && resultUrl ? <RemakeVideoComparison key={`${project.id}:${project.videoRunId}`} sourceUrl={sourceUrl} resultUrl={resultUrl} active={active}/> : <div className="remake-empty"><span>{project.status === "failed" ? <TriangleAlert/> : !hasSubmittedRemake(project) ? <Film/> : <LoaderCircle className="rotating"/>}</span><h3>{project.status === "failed" ? "视频任务未完成" : !hasSubmittedRemake(project) ? "这条记录尚未生成视频" : "视频正在生成"}</h3><p>{project.status === "failed" ? project.errorMessage : !hasSubmittedRemake(project) ? "可通过左侧卡片底部步骤查看已保存内容；制作新视频请从历史生成记录中选择“制作新同款”。" : "任务已保存，可以离开页面后从历史生成记录继续查看。"}</p></div>}{project.submittedPrompt && <details className="remake-evidence"><summary>本次生成提示词</summary><pre className="prompt-content-surface">{project.submittedPrompt}</pre></details>}</section> : !project?.analysis ? <div className="remake-empty"><span>{busy ? <LoaderCircle className="rotating"/> : <Layers3/>}</span><h3>{busy || "上传视频后开始识别"}</h3><p>先识别原片镜头与文案，再按需替换产品或主题，最后确认提示词并生成视频。</p></div> : <>
          {stage === 2 && <section className="remake-report-card"><header><FileText/><h3>原视频文案</h3></header><p className="remake-transcript">{project.transcript || "未识别到完整口播，可在左侧自行填写新文案。"}</p></section>}
          {stage === 3 && <section className="remake-report-card turbo-review"><header><ImagePlus/><h3>目标分镜确认</h3></header><p>按主要片段选取最多 5 张代表图，低清请求尺寸 {turboSize(project).replace("*", "×")}，每张截图只编辑为一张对应的单幅照片。原始截图仅用于分析和编辑，不传给视频模型。低分辨率不保证更低计费或固定速度。</p>
            {staleTurbo && <p className="remake-note" role="status">以下为旧版或设置变更前的目标图，仅供对照，不能直接确认用于新视频。请按当前单帧规则重新生成；不会自动扣费。</p>}
            <div className="turbo-frames">{turboShots(project).map((shot, index) => { const frame = project.turbo?.frames?.find(f => f.id === shot.id); const edited = project.materials.find(m => m.id === frame?.mediaId); return <figure key={shot.id}><figcaption>{index + 1}. {shot.section.title} · {seconds(shot.section.start)}</figcaption><div className="turbo-comparison"><div><ArchivedImage item={shot.frame} alt="原片分镜"/><small>原片</small></div><div>{edited ? <button type="button" className="turbo-image-button" onClick={() => setTurboPreview(edited)} aria-label={`放大目标分镜 ${index + 1}`}><ArchivedImage item={edited} alt="编辑后的目标分镜"/></button> : <span>{({running:"图像生成中", uncertain:"结果待核对", failed:"未完成", archiving:"正在归档"})[frame?.status] || "等待编辑"}</span>}<small>{staleTurbo ? "旧目标图 · 需重新生成" : "目标图"}</small></div></div>{frame?.error && <p role="alert">{frame.error}</p>}{frame && <button type="button" className="remake-link" disabled={Boolean(busy) || submitted} onClick={async () => { if (!window.confirm("重新编辑此图将再次调用图像模型并计费。若上次结果不确定，请先到图像生成核对。确认继续？")) return; await withTask("重置此分镜", async () => { const value = current.current; await persist({...value, turbo:{...value.turbo, approved:false, frames:value.turbo.frames.map(f => f.id === shot.id ? {id:f.id,status:"queued"} : f)}}); }); await generateTurboFrames(shot.id); }}>重新编辑此图（计费）</button>}</figure>; })}</div>
            <footer className="turbo-review-footer">
              <div className="turbo-review-progress" aria-live="polite"><span className={turboImagesReady ? "is-ready" : ""}>{turboImagesReady ? <Check/> : <ImagePlus/>}</span><div><b>{turboReady(project) ? "目标图已确认" : turboImagesReady ? "目标图已就绪，请检查后确认" : `已完成 ${completedTurboShots} / ${selectedTurboShots.length} 张目标图`}</b><small>{turboReady(project) ? "可在左侧设置参数并生成视频" : "点击目标图放大检查 · 单张不满意可单独重做"}</small></div></div>
              <div className="turbo-actions">
                <button type="button" aria-label="生成目标分镜" className={`turbo-action turbo-generate ${turboImagesReady ? "is-secondary" : "is-primary"}`} disabled={Boolean(busy) || submitted || turboImagesReady} onClick={() => generateTurboFrames()}>{busy ? <LoaderCircle className="rotating"/> : turboImagesReady ? <Check/> : <ImagePlus/>}<span><b>{busy || (turboImagesReady ? "图片已就绪" : completedTurboShots ? "继续生成目标图" : "生成目标图")}</b>{!busy && !turboImagesReady && turboBillableImages > 0 && <small>已包含在基础费中</small>}</span></button>
                <button type="button" className={`turbo-action turbo-approve ${turboImagesReady ? "is-primary" : "is-secondary"}`} disabled={Boolean(busy) || submitted || !turboImagesReady || turboReady(project)} onClick={() => { edit({turbo:{...project.turbo, approved:true}}); saveDraft(); }}><Check/><span><b>{turboReady(project) ? "已确认目标分镜" : "确认产品正确且无字幕"}</b></span></button>
              </div>
              <p className="turbo-review-hint">确认后才会开放视频生成，不会自动提交或扣费。</p>
            </footer></section>}
          {stage === 3 && project.revision?.changeSummary && <section className="remake-report-card remake-summary"><header><Check/><h3>本次修改</h3></header><p>{Array.isArray(project.revision.changeSummary) ? project.revision.changeSummary.join("；") : project.revision.changeSummary}</p></section>}
          <section className="remake-report-card remake-prompt"><header><h3>{stage === 3 ? "确认本次生成提示词" : "完整仿制提示词"}</h3><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(enforceRemakeNoSubtitles(prompt)); notify?.("提示词已复制"); } catch { notify?.("复制失败，请手动选择文字"); } }}><Copy/>复制</button></header><pre className="prompt-content-surface">{prompt}</pre></section>
          <details className="remake-evidence" open={stage === 1 ? true : undefined}><summary><Layers3/>原片结构与镜头证据</summary><p>{project.analysis.summary}</p>{(sections || []).map(section => {
            const frame = project.materials.find(item => section.shotIds?.includes(item.id));
            return <div className="remake-section" key={section.id}><button type="button" disabled={!sourceUrl || stage !== 1} aria-label={`跳转至 ${seconds(section.start)}`} onClick={() => { if (videoRef.current) { videoRef.current.currentTime = section.start; videoRef.current.play().catch(() => {}); } }}>{frame ? <ArchivedImage item={frame} alt={`${section.title}镜头画面`}/> : <Film/>}</button><div><header><b>{section.title}</b><small>{seconds(section.start)}–{seconds(section.end)}</small></header><p>{section.visual || section.prompt}</p>{section.spokenText && <q>{section.spokenText}</q>}</div></div>;
          })}<details className="remake-all-shots"><summary>全部逐镜证据 · {project.keyframeIds.length} 张</summary><div>{project.keyframeIds.map(id => { const item = project.materials.find(media => media.id === id); return <figure key={id}><ArchivedImage item={item} alt={`${id}关键帧`}/><figcaption>{seconds(item?.time)}</figcaption></figure>; })}</div></details></details>
          {warnings.length > 0 && <details className="remake-evidence remake-warning"><summary><TriangleAlert/>识别说明</summary>{warnings.map(warning => <p key={warning}>{warning}</p>)}</details>}
        </>}
        </>}
        </>}
      </div>
    </article>
  </section>;
}
