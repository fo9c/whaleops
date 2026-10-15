import { useEffect, useMemo, useRef, useState } from "react";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";
import {
  AlertTriangle,
  ChevronDown,
  CircleAlert,
  Clipboard,
  FileImage,
  History,
  Image as ImageIcon,
  Images,
  LoaderCircle,
  Plus,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from "lucide-react";
import { apiRequest, apiUrl, createClientId } from "./api.js";
import { useMediaUrl } from "./AssetLibrary.jsx";
import { CreditCost } from "./credit-preview.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { imageDecomposeModels } from "../shared/task-model-routing.mjs";

const DEFAULT_ANALYSIS_TYPE = "auto";
const DEFAULT_DEPTH = "precise";

const SECTION_LABELS = {
  subjects: "主体与商品",
  composition: "构图与镜头",
  lighting: "光线与色彩",
  materials: "材质、细节与风格",
  textContent: "画面文字",
  sellingPoints: "商品卖点",
};

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取这张图片"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("图片格式无法解析"));
      image.onload = () => resolve({ dataUrl: String(reader.result), image, width: image.naturalWidth, height: image.naturalHeight });
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function canvasDataUrl(image, sx, sy, sourceWidth, sourceHeight, targetWidth, targetHeight, quality = 0.9) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(targetWidth));
  canvas.height = Math.max(1, Math.round(targetHeight));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, sx, sy, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

function prepareVisualInputs(source, precise) {
  const { image, width, height } = source;
  const ratio = height / width;
  const isLong = ratio >= 3 || height >= 5000;
  const overviewScale = Math.min(1, 1100 / width, (isLong ? 5600 : 2400) / height);
  const overview = canvasDataUrl(image, 0, 0, width, height, width * overviewScale, height * overviewScale, 0.86);
  if (!isLong) return { isLong, overview, slices: [] };

  const targetSliceHeight = precise ? 2000 : 2600;
  const overlap = Math.round(targetSliceHeight * 0.12);
  const stride = targetSliceHeight - overlap;
  const estimated = Math.max(1, Math.ceil((height - overlap) / stride));
  const maxSlices = precise ? 24 : 10;
  const sliceHeight = estimated > maxSlices
    ? Math.ceil((height + overlap * (maxSlices - 1)) / maxSlices)
    : targetSliceHeight;
  const actualStride = Math.max(1, sliceHeight - Math.round(sliceHeight * 0.12));
  const starts = [];
  for (let y = 0; y < height && starts.length < maxSlices; y += actualStride) {
    const start = Math.min(y, Math.max(0, height - sliceHeight));
    if (starts.at(-1) !== start) starts.push(start);
    if (start + sliceHeight >= height) break;
  }
  const renderWidth = Math.min(width, precise ? 1536 : 1280);
  return {
    isLong,
    overview,
    slices: starts.map((y, index) => {
      const cropHeight = Math.min(sliceHeight, height - y);
      return {
        index: index + 1,
        startY: y,
        endY: y + cropHeight,
        dataUrl: canvasDataUrl(image, 0, y, width, cropHeight, renderWidth, cropHeight * (renderWidth / width), precise ? 0.9 : 0.84),
      };
    }),
  };
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

const dateLabel = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未记录" : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};

function SavedImage({ source, alt }) {
  const resolved = useMediaUrl(source ? apiUrl(source) : "", Boolean(source));
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  return resolved && !failed
    ? <img src={resolved} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)}/>
    : <span className="shot-frame-placeholder" aria-label="暂无归档图像"><ImageIcon/></span>;
}

function ArchivedSourceStage({ source }) {
  const resolved = useMediaUrl(source?.url ? apiUrl(source.url) : "", Boolean(source?.url));
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source?.url]);
  if (!resolved || failed) return <span className="shot-frame-placeholder decompose-source-placeholder" aria-label="暂无归档原图"><ImageIcon/></span>;
  return <div className="decompose-media-stage">
    <img className="decompose-media-backdrop" src={resolved} alt="" aria-hidden="true"/>
    <img className="decompose-media-foreground" src={resolved} alt={`${source?.name || "归档原图"}预览`} onError={() => setFailed(true)}/>
  </div>;
}

function CopyButton({ value, notify, label = "复制" }) {
  const copy = async () => {
    await navigator.clipboard.writeText(value || "");
    notify("内容已复制");
  };
  return <button type="button" className="decompose-copy" onClick={copy} disabled={!value}><Clipboard/>{label}</button>;
}

function EmptyResult({ hasHistory }) {
  return <div className="decompose-empty">
    <span><Images/></span>
    <h2>上传图片后开始拆解</h2>
    <p>{hasHistory ? "右上角“历史生成记录”可查看已保存的原图与拆解提示词，也可上传新图片开始拆解。" : "结果将包含画面结论、主体与构图、光线材质，以及可直接复制的完整提示词。"}</p>
  </div>;
}

function LoadingResult({ stage, progress, isLong, sliceCount }) {
  return <div className="decompose-loading" role="status" aria-live="polite">
    <span><LoaderCircle/></span><h2>{stage}</h2>
    <p>{isLong ? `正在结合整图和 ${sliceCount} 个长图片段，保留上下文与阅读顺序。` : "正在识别主体、文字、构图和视觉风格。"}</p>
    <div className="decompose-progress"><i style={{ width: `${progress}%` }}/></div>
    <small>这是按处理阶段显示的进度，不是模型服务商返回的实时百分比。</small>
  </div>;
}

function AnalysisResult({ result, notify }) {
  const sections = Object.entries(SECTION_LABELS).map(([key, title]) => {
    const values = key === "materials" ? [result.analysis?.materials, result.analysis?.style] : [result.analysis?.[key]];
    const content = values.map((value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).join("；") : typeof value === "string" ? value : "").trim()).filter(Boolean).join("\n\n");
    return { key, title, content };
  });
  return <div className="decompose-report">
    <section className="decompose-report-summary">
      <div><span><Sparkles/></span><p><small>画面结论</small><b>{result.summary || "图像提示词拆解完成"}</b></p></div>
      <em>{result.meta?.isLong ? "长图分段分析" : "整图分析"}</em>
    </section>
    {result.longImageStructure?.length > 0 && <section className="decompose-report-card">
      <header><h3>长图结构</h3><small>{result.meta?.sliceCount || result.longImageStructure.length} 个分析片段</small></header>
      <div className="decompose-structure-list">{result.longImageStructure.map((item, index) => <div key={`${item.title}-${index}`}><i>{String(index + 1).padStart(2, "0")}</i><p><b>{item.title}</b><span>{item.purpose || item.description}</span></p></div>)}</div>
    </section>}
    <div className="decompose-report-grid">{sections.map(({ key, title, content }) => <section className="decompose-report-card" key={key}><header><h3>{title}</h3></header><p className={`decompose-card-content${content ? "" : " is-empty"}`} tabIndex={content ? 0 : undefined} role={content ? "region" : undefined} aria-label={content ? title : undefined}>{content || "未识别到相关内容"}</p></section>)}</div>
    <section className="decompose-prompt-card">
      <header><div><ImageIcon/><span><small>可用于生成</small><h3>完整提示词</h3></span></div><CopyButton value={result.prompt} notify={notify}/></header>
      <p className="prompt-content-surface">{result.prompt}</p>
    </section>
    {result.negativePrompt && <section className="decompose-report-card decompose-negative"><header><h3>负面提示词</h3><CopyButton value={result.negativePrompt} notify={notify}/></header><p className="prompt-content-surface">{result.negativePrompt}</p></section>}
    <section className="decompose-evidence">
      <b>信息可信度说明</b>
      <span><i className="verified"/> 文件尺寸、格式和分段位置来自本地读取</span>
      <span><i/> 主体、文字、卖点和风格为视觉模型分析</span>
      <span><i className="unknown"/> 原始模型、Seed 等无法从像素可靠反推，不作为真实参数展示</span>
    </section>
  </div>;
}

export function ImageDecomposer({ notify, openRecordRequest }) {
  const inputRef = useRef(null);
  const historyRef = useRef(null);
  const historyToggleRef = useRef(null);
  const deleteButtonRef = useRef(null);
  const detailReadToken = useRef(0);
  const activeTaskRef = useRef(null);
  const selectedTaskIdRef = useRef("");
  const historyReadToken = useRef(0);
  const completedRecordsRef = useRef(new Map());
  const deletedRecordIdsRef = useRef(new Set());
  const [source, setSource] = useState(null);
  const [busy, setBusy] = useState(false);
  const [taskSessions, setTaskSessions] = useState([]);
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState("读取图片结构");
  const [progress, setProgress] = useState(10);
  const [records, setRecords] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyRecord, setHistoryRecord] = useState(null);
  const [currentRecord, setCurrentRecord] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailId, setDetailId] = useState("");
  const [deletingRecord, setDeletingRecord] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const prepared = useMemo(() => source ? prepareVisualInputs(source, true) : null, [source]);
  const providerCallCount = prepared?.isLong
    ? 2 + Math.ceil(prepared.slices.length / 4)
    : 1;
  const viewBusy = busy && selectedTaskId === activeTaskRef.current?.id;
  const localTasks = taskSessions.filter(task => !task.record);
  const selectedRecord = historyRecord || currentRecord;
  const selectedSource = selectedRecord?.source || (source ? { name: source.file.name, width: source.width, height: source.height } : null);
  const archivedSource = selectedRecord?.source?.url ? selectedRecord.source : null;
  const canDeleteRecord = Boolean(selectedRecord?.id && !viewBusy && !detailLoading && !deletingRecord);

  const selectTaskId = id => {
    selectedTaskIdRef.current = id;
    setSelectedTaskId(id);
  };
  const updateTask = (id, updates) => {
    setTaskSessions(current => current.map(task => task.id === id ? { ...task, ...updates } : task));
  };
  const closeHistory = () => {
    setHistoryOpen(false);
    if (historyOpen) requestAnimationFrame(() => historyToggleRef.current?.focus?.({ preventScroll: true }));
  };

  const refreshHistory = async () => {
    const token = ++historyReadToken.current;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const data = await apiRequest("/api/image-decompose/records");
      if (token !== historyReadToken.current) return;
      const saved = new Map((Array.isArray(data.records) ? data.records : []).map(record => [record.id, record]));
      // A history request may have started before a task finished or was deleted.
      completedRecordsRef.current.forEach((record, id) => saved.set(id, record));
      setRecords([...saved.values()].filter(record => !deletedRecordIdsRef.current.has(record.id)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    } catch (nextError) {
      if (token === historyReadToken.current) setHistoryError(nextError.message || "历史生成记录读取失败");
    } finally {
      if (token === historyReadToken.current) setHistoryLoading(false);
    }
  };

  useEffect(() => { refreshHistory(); }, []);

  useEffect(() => {
    if (!historyOpen) return undefined;
    const closeFromOutside = event => {
      if (!historyRef.current?.contains(event.target)) setHistoryOpen(false);
    };
    const closeFromKeyboard = event => {
      if (event.key === "Escape") closeHistory();
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [historyOpen]);

  const startNew = () => {
    if (deletingRecord) return;
    detailReadToken.current += 1;
    selectTaskId("");
    setDetailLoading(false);
    closeHistory();
    setHistoryRecord(null);
    setCurrentRecord(null);
    setSource(null);
    setResult(null);
    setError("");
    setDetailError("");
    setDetailId("");
    setDeleteDialog(null);
  };

  const readHistoryRecord = async (id, { signal, fromSource = false } = {}) => {
    if (!id || deletingRecord) return;
    const token = ++detailReadToken.current;
    selectTaskId("");
    closeHistory();
    setSource(null);
    setResult(null);
    setHistoryRecord(null);
    setCurrentRecord(null);
    setError("");
    setDetailId(id);
    setDetailLoading(true);
    setDetailError("");
    try {
      const data = await apiRequest(`/api/image-decompose/records/${encodeURIComponent(id)}`, { signal });
      if (signal?.aborted || token !== detailReadToken.current) return;
      if (fromSource) requireNavigableRecord(data);
      if (!data.record?.result) throw new Error("这条记录没有完整的拆解结果");
      setHistoryRecord(data.record);
      setCurrentRecord(null);
      setResult(data.record.result);
      setError("");
    } catch (nextError) {
      if (signal?.aborted || token !== detailReadToken.current) return;
      if (fromSource) throw nextError;
      if (!signal?.aborted && token === detailReadToken.current) setDetailError(nextError.message || "拆解详情读取失败");
    } finally {
      if (token === detailReadToken.current) setDetailLoading(false);
    }
  };
  useRecordNavigation(openRecordRequest, (id, options) => readHistoryRecord(id, { ...options, fromSource: true }), { busy: deletingRecord, notify });

  const readTaskSession = task => {
    if (deletingRecord) return;
    detailReadToken.current += 1;
    selectTaskId(task.id);
    closeHistory();
    setDetailLoading(false);
    setDetailError("");
    setDetailId("");
    setHistoryRecord(null);
    setCurrentRecord(task.record || null);
    setSource(task.source);
    setResult(task.result || null);
    setError(task.error || "");
    setStage(task.stage);
    setProgress(task.progress);
  };

  const openDeleteDialog = () => {
    if (!canDeleteRecord) return;
    setHistoryOpen(false);
    setDeleteDialog({
      id: selectedRecord.id,
      name: selectedRecord.source?.name || `记录 ${selectedRecord.id.slice(-8)}`,
      createdAt: selectedRecord.createdAt,
    });
  };

  const closeDeleteDialog = () => {
    if (deletingRecord) return;
    setDeleteDialog(null);
    requestAnimationFrame(() => deleteButtonRef.current?.focus({ preventScroll: true }));
  };

  const deleteRecord = async ({ deleteLocalFiles = false } = {}) => {
    if (!deleteDialog || deletingRecord) return;
    const target = deleteDialog;
    setDeletingRecord(true);
    try {
      await apiRequest(`/api/image-decompose/records/${encodeURIComponent(target.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      deletedRecordIdsRef.current.add(target.id);
      completedRecordsRef.current.delete(target.id);
      setRecords(current => current.filter(record => record.id !== target.id));
      setTaskSessions(current => current.filter(task => task.record?.id !== target.id));
      if (historyRecord?.id === target.id) setHistoryRecord(null);
      if (currentRecord?.id === target.id) setCurrentRecord(null);
      setResult(null);
      setDeleteDialog(null);
      notify?.("图像拆解记录已删除");
    } finally {
      setDeletingRecord(false);
    }
  };

  const acceptFile = async file => {
    if (deletingRecord) return;
    if (!file?.type?.startsWith("image/")) return setError("请选择 JPG、PNG、WebP 等图片文件");
    if (file.size > 20 * 1024 * 1024) return setError("图片不能超过 20MB");
    const token = ++detailReadToken.current;
    selectTaskId("");
    setDetailLoading(false);
    setHistoryOpen(false);
    setSource(null);
    setResult(null);
    setHistoryRecord(null);
    setCurrentRecord(null);
    setDetailError("");
    setDetailId("");
    setError("");
    try {
      const next = await readImage(file);
      if (token !== detailReadToken.current) return;
      setSource({ ...next, file });
    } catch (nextError) {
      if (token === detailReadToken.current) setError(nextError.message);
    }
  };

  const analyze = async () => {
    if (!source || !prepared || activeTaskRef.current) return;
    // A task owns its input and result. Selecting a different draft or history
    // record changes only the visible view, never this submitted snapshot.
    const task = {
      id: createClientId("image-decompose-"), source, prepared,
      status: "running", stage: "读取图片结构", progress: 12,
      createdAt: new Date().toISOString(), result: null, record: null, error: "",
    };
    activeTaskRef.current = task;
    detailReadToken.current += 1;
    selectTaskId(task.id);
    setDetailLoading(false);
    setDetailError("");
    setDetailId("");
    setHistoryRecord(null);
    setCurrentRecord(null);
    setTaskSessions(current => [task, ...current]);
    setBusy(true); setError(""); setResult(null); setStage("读取图片结构"); setProgress(12);
    const advance = (nextStage, nextProgress) => {
      updateTask(task.id, { stage: nextStage, progress: nextProgress });
      if (selectedTaskIdRef.current === task.id) { setStage(nextStage); setProgress(nextProgress); }
    };
    const timers = [
      setTimeout(() => advance(task.prepared.isLong ? "分析长图页面结构" : "识别画面内容", 34), 450),
      setTimeout(() => advance(task.prepared.isLong ? "逐段提取文字与卖点" : "拆解构图、光线与风格", 62), 1500),
      setTimeout(() => advance("合并结果并生成提示词", 82), 3600),
    ];
    try {
      const selectedModels = imageDecomposeModels(DEFAULT_DEPTH);
      const payload = await apiRequest("/api/images/decompose", {
        method: "POST",
        body: JSON.stringify({
          clientTaskId: task.id,
          ...selectedModels, analysisType: DEFAULT_ANALYSIS_TYPE, depth: DEFAULT_DEPTH,
          image: { name: task.source.file.name, type: task.source.file.type, size: task.source.file.size, width: task.source.width, height: task.source.height, dataUrl: task.prepared.overview },
          slices: task.prepared.slices,
        }),
      });
      updateTask(task.id, {
        status: "completed", progress: 100, stage: "拆解完成", result: payload.result, record: payload.record || null,
        // Once archived, use the saved source and release the decoded image.
        ...(payload.record ? { source: null, prepared: null } : {}),
      });
      if (selectedTaskIdRef.current === task.id) {
        setProgress(100); setStage("拆解完成"); setResult(payload.result); setHistoryRecord(null); setCurrentRecord(payload.record || null);
        if (payload.record) setSource(null);
      }
      if (payload.record) {
        completedRecordsRef.current.set(payload.record.id, payload.record);
        setRecords(current => [payload.record, ...current.filter(record => record.id !== payload.record.id)]);
      }
      notify(payload.archiveError || `“${task.source.file.name}”拆解完成，已保存到历史生成记录`);
    } catch (nextError) {
      const message = nextError.message || "图像提示词拆解失败";
      updateTask(task.id, { status: "failed", error: message });
      if (selectedTaskIdRef.current === task.id) setError(message);
      else notify?.(`“${task.source.file.name}”拆解失败，可在历史生成记录中查看`);
    } finally {
      timers.forEach(clearTimeout);
      if (activeTaskRef.current?.id === task.id) activeTaskRef.current = null;
      setBusy(false);
    }
  };

  return <section className="decompose-workspace video-business-workspace">
    <aside className="decompose-input-panel shot-test-create-column">
      <VideoWorkspaceHeading as="header" intro icon={ScanSearch} title="图像提示词拆解" description="分析普通图片与电商详情长图，整理为可复用的生成提示词"/>
      <article className="shot-test-input decompose-input-card">
        <div className="shot-input-scroll decompose-input-scroll">
        <section className="decompose-input-section decompose-upload-section">
          <InputCardHeading icon={ImageIcon} title="分析图片"/>
          {!source && !archivedSource ? <button className={`shot-upload decompose-dropzone ${dragging ? "is-dragging" : ""}`} type="button" onClick={() => inputRef.current?.click()} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); acceptFile(event.dataTransfer.files?.[0]); }}>
            <UploadCloud/><b>上传需要拆解的图片</b><small>JPG、PNG、WebP · 最大 20MB</small>
          </button> : <>
            <div className="decompose-image-card">
              {archivedSource ? <ArchivedSourceStage source={archivedSource} key={archivedSource.url}/> : <div className="decompose-media-stage">
                <img className="decompose-media-backdrop" src={source.dataUrl} alt="" aria-hidden="true"/>
                <img className="decompose-media-foreground" src={source.dataUrl} alt="待拆解原图"/>
              </div>}
              <div className="decompose-image-info">
                <div className="decompose-source-meta"><b title={archivedSource?.name || source.file.name}>{archivedSource?.name || source.file.name}</b><span>{archivedSource ? `${archivedSource.width} × ${archivedSource.height} · ${formatBytes(archivedSource.size)}` : `${source.width} × ${source.height} · ${formatBytes(source.file.size)}`}</span></div>
                {!archivedSource && <button className="shot-video-reupload" type="button" onClick={() => inputRef.current?.click()}><UploadCloud aria-hidden="true"/><span>重新上传</span></button>}
              </div>
            </div>
          </>}
          <input ref={inputRef} className="sr-only" type="file" name="decomposition-image" aria-label="选择需要拆解的图片" accept="image/*" disabled={deletingRecord} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; acceptFile(file); }}/>
        </section>
        {(source || archivedSource) && <section className="decompose-input-section decompose-file-facts">
          <InputCardHeading icon={FileImage} title="图片信息"/>
          <dl><div><dt>原始尺寸</dt><dd>{archivedSource?.width || source.width} × {archivedSource?.height || source.height}</dd></div><div><dt>文件格式</dt><dd>{(archivedSource?.type || source.file.type).replace("image/", "").toUpperCase()}</dd></div></dl>
        </section>}
        </div>
      </article>
      <footer className="shot-submit-area decompose-submit">
        {selectedRecord ? <button type="button" className="shot-recognize" disabled={detailLoading || deletingRecord} onClick={startNew}><RefreshCw aria-hidden="true"/><span>重新创作</span></button> : <button type="button" className={`shot-recognize ${viewBusy ? "is-busy" : ""}`} disabled={!source || busy || detailLoading || deletingRecord} onClick={analyze}>{viewBusy ? <LoaderCircle aria-hidden="true"/> : <Zap aria-hidden="true"/>}<span>{viewBusy ? "正在拆解…" : busy ? "等待上一张拆解" : "开始拆解"}</span></button>}
        {!selectedRecord && <p className="shot-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{source && !busy && <><span aria-hidden="true">·</span><CreditCost action="model.image.decompose" details={{ model: imageDecomposeModels(DEFAULT_DEPTH).visionModel, width: source.width, height: source.height }}/></>}</p>}
        {busy && !viewBusy && <p className="decompose-pending-note" role="status">“{activeTaskRef.current?.source.file.name}”正在拆解，可从历史生成记录查看。</p>}
      </footer>
    </aside>
    <section className="decompose-result-panel">
      <header className="video-workspace-result-header">
        <VideoWorkspaceHeading className="decompose-result-title" icon={Sparkles} title="拆解结果" description={result && selectedSource ? `${selectedSource.width} × ${selectedSource.height} · ${result.meta?.isLong ? "详情长图" : "完整拆解结果"}` : viewBusy ? "正在分析图像内容" : "等待完整拆解结果"}/>
        <div className="shot-result-actions decompose-result-actions">
          <div className="shot-history decompose-history" ref={historyRef}>
            <button ref={historyToggleRef} type="button" className="shot-history-toggle" aria-label="历史生成记录" aria-haspopup="dialog" aria-expanded={historyOpen} disabled={deletingRecord} onClick={() => { setHistoryOpen(current => !current); if (!historyOpen) refreshHistory(); }}><History aria-hidden="true"/><span>历史生成记录</span><small>{records.length + localTasks.length >= 100 ? "99+" : records.length + localTasks.length}</small><ChevronDown aria-hidden="true"/></button>
            {historyOpen && <div className="shot-history-menu decompose-history-menu" role="dialog" aria-label="历史生成记录">
              <div className="shot-history-menu-head"><b>历史生成记录</b><button type="button" disabled={deletingRecord} onClick={startNew}><Plus aria-hidden="true"/>重新创作</button></div>
              {historyError && <div className="shot-history-error"><p>{historyError}</p><button type="button" onClick={refreshHistory}>重试读取</button></div>}
              {historyLoading && <p className="shot-history-message">正在读取记录…</p>}
              {!historyLoading && !historyError && !records.length && !localTasks.length && <p className="shot-history-message">拆解后，原图与完整提示词会保存在这里。</p>}
              <div className="shot-history-list">{localTasks.map(task => <button type="button" aria-pressed={selectedTaskId === task.id} className={`shot-history-item${selectedTaskId === task.id ? " active" : ""}`} key={task.id} onClick={() => readTaskSession(task)}>
                <img src={task.source.dataUrl} alt={`${task.source.file.name}预览`} width="64" height="64" loading="lazy" decoding="async"/>
                <span className="shot-history-copy"><b title={task.source.file.name}>{task.source.file.name}</b><small>{task.source.width} × {task.source.height} · 精细拆解</small><small>{task.status === "running" ? "正在拆解，可切回查看进度" : task.status === "failed" ? "本次拆解失败，可查看并重试" : "当前结果未归档，关闭应用后无法恢复"}</small></span>
                <span className={`shot-history-status ${task.status === "completed" ? "completed" : ""}`}>{task.status === "running" ? "处理中" : task.status === "failed" ? "失败" : "未归档"}</span>
              </button>)}{records.map(record => <button type="button" aria-pressed={selectedRecord?.id === record.id} className={`shot-history-item${selectedRecord?.id === record.id ? " active" : ""}`} key={record.id} onClick={() => readHistoryRecord(record.id)}>
                <SavedImage source={record.source?.url} alt={`${record.source?.name || "原图"}预览`}/>
                <span className="shot-history-copy"><b title={record.source?.name}>{record.source?.name || "未命名图片"}</b><small>{record.source?.width && record.source?.height ? `${record.source.width} × ${record.source.height}` : "尺寸未记录"} · {record.input?.depth === "precise" ? "精细拆解" : "快速分析"}</small><small>{dateLabel(record.createdAt)}</small></span>
                <span className="shot-history-status completed">已完成</span>
              </button>)}</div>
            </div>}
          </div>
          <button ref={deleteButtonRef} type="button" className="shot-delete-record" aria-haspopup="dialog" aria-expanded={Boolean(deleteDialog)} disabled={!canDeleteRecord} onClick={openDeleteDialog}><Trash2/><span>{deletingRecord ? "正在删除" : "删除记录"}</span></button>
        </div>
      </header>
      <div className="decompose-result-body">
        <main>{detailLoading ? <LoadingResult stage="正在读取已保存记录" progress={70} isLong={false} sliceCount={0}/> : detailError ? <div className="decompose-error" role="alert"><AlertTriangle aria-hidden="true"/><h2>历史记录读取失败</h2><p>{detailError}</p><button type="button" onClick={() => readHistoryRecord(detailId)} disabled={!detailId}>重试读取</button></div> : viewBusy ? <LoadingResult stage={stage} progress={progress} isLong={prepared?.isLong} sliceCount={prepared?.slices.length || 0}/> : result ? <AnalysisResult result={result} notify={notify}/> : error ? <div className="decompose-error" role="alert"><X aria-hidden="true"/><h2>暂时无法完成拆解</h2><p>{error}</p><button type="button" onClick={analyze} disabled={!source || busy || deletingRecord}>重新尝试</button></div> : <EmptyResult hasHistory={records.length + localTasks.length > 0}/>}</main>
      </div>
    </section>
    <RecordDeleteDialog open={Boolean(deleteDialog)} type="image_prompt_record" recordId={deleteDialog?.id} title={deleteDialog?.name} onClose={closeDeleteDialog} onConfirm={deleteRecord}/>
  </section>;
}
