import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, AudioLines, ChevronDown, CircleAlert, Clipboard, Eye, History, Images, Layers3, LoaderCircle, Plus, RefreshCw, ScanSearch, ScanLine, Sparkles, Trash2, Upload, UploadCloud, Video, X, Zap } from "lucide-react";
import { apiRequest, apiUrl, createClientId, getProvider } from "./api.js";
import { estimateCreditCost, useCreditPricing } from "./credit-preview.jsx";
import { formatTimelineTime, selectTimelineAsrModel, shotAnalysisCallCount } from "./shot-timeline.js";
import { recognizeSourceVideo } from "./shot-recognition.js";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { readableShotWarning } from "./shot-warning.js";
import { PromptEditor } from "./PromptEditor.jsx";
import { ExpandableCard } from "./ExpandableCard.jsx";
import { useMediaUrl } from "./AssetLibrary.jsx";
import { ShotRecognitionProgress } from "./ShotRecognitionProgress.jsx";
import { useShotRecognitionProgress } from "./useShotRecognitionProgress.js";
import { recognitionDisplayStage, SHOT_RECOGNITION_LABELS } from "./shot-recognition-progress.js";
import { TASK_MODELS } from "../shared/task-model-routing.mjs";
import "./shot-timeline.css";

const MAX_BYTES = 150 * 1024 * 1024;
const HISTORY_PAGE_SIZE = 200;
const recordStatus = status => ({ pending: "原片已保存", analyzing: "识别处理中", completed: "已完成", failed: "未完成" }[status] || "状态待确认");
const mediaUrl = value => !value || /^(?:https?:|blob:|data:|yingyan-media:)/i.test(value) ? value || "" : apiUrl(value);
const dateLabel = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未记录" : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};

function SavedFrame({ source, alt, className = "" }) {
  const resolved = useMediaUrl(mediaUrl(source), Boolean(source && !/^(?:blob:|data:)/i.test(source)));
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  return resolved && !failed ? <img className={className} src={resolved} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)}/> : <span className={`shot-frame-placeholder ${className}`} aria-label={source ? "画面暂不可用" : "暂无归档画面"}><Video/></span>;
}

function SourceVideo({ source, archived, videoRef, onMetadata, onError }) {
  const resolved = useMediaUrl(mediaUrl(source.url), archived && Boolean(source.url));
  const [backdrop, setBackdrop] = useState("");
  useEffect(() => setBackdrop(""), [resolved]);
  const captureBackdrop = event => {
    try {
      const video = event.currentTarget;
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = Math.max(1, Math.round(240 * video.videoHeight / video.videoWidth));
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      setBackdrop(canvas.toDataURL("image/jpeg", .6));
    } catch { /* A restricted source keeps the neutral background. */ }
  };
  return resolved ? <div className="shot-source-stage">
    {backdrop && <img className="shot-source-backdrop" src={backdrop} alt="" aria-hidden="true"/>}
    <video ref={videoRef} src={resolved} controls disablePictureInPicture preload="auto" onLoadedData={captureBackdrop} onLoadedMetadata={onMetadata} onError={onError}/>
  </div> : <div className="shot-source-unavailable"><Video/><span>{source.url ? "归档原视频暂未加载，可重新加载重试" : "这条记录没有可用的归档原视频"}</span></div>;
}

export function ShotTimelineWorkspace({ notify, openSettings, active = true }) {
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const runToken = useRef(0);
  const runController = useRef(null);
  const archiveId = useRef("");
  const listController = useRef(null);
  const detailController = useRef(null);
  const historyRef = useRef(null);
  const deleteButtonRef = useRef(null);
  const deleteCancelRef = useRef(null);
  const pricing = useCreditPricing();
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [provider, setProvider] = useState(null);
  const [asrModel, setAsrModel] = useState("qwen-audio-3.0-asr-flash-filetrans");
  const [status, setStatus] = useState("idle");
  const recognitionProgress = useShotRecognitionProgress();
  const [shots, setShots] = useState([]);
  const [fullTranscript, setFullTranscript] = useState("");
  const [scanRate, setScanRate] = useState(0);
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState(null);
  const [prompt, setPrompt] = useState("");
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [transcriptSegments, setTranscriptSegments] = useState([]);
  const [activeRecordId, setActiveRecordId] = useState("");
  const [records, setRecords] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyNextOffset, setHistoryNextOffset] = useState(0);
  const [historyRecord, setHistoryRecord] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailId, setDetailId] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [sourceVersion, setSourceVersion] = useState(0);
  const [archiveError, setArchiveError] = useState("");
  const [savingRecord, setSavingRecord] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const deleteTarget = historyRecord || records.find(record => record.id === activeRecordId);
  const canDeleteRecord = Boolean(deleteTarget && deleteTarget.status !== "analyzing" && !deletingRecord && !savingRecord && !detailLoading);
  const busy = !["idle", "completed", "failed"].includes(status);

  const refreshHistory = useCallback(async (offset = 0) => {
    // Click handlers may pass an event. Only an explicit positive integer
    // requests another page; every regular refresh returns to the first page.
    const pageOffset = Number.isInteger(offset) && offset > 0 ? offset : 0;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const path = pageOffset ? `/api/shot-timeline/records?limit=${HISTORY_PAGE_SIZE}&offset=${pageOffset}` : "/api/shot-timeline/records";
      const data = await apiRequest(path, { signal: controller.signal });
      if (!controller.signal.aborted) {
        const page = Array.isArray(data.records) ? data.records : [];
        setRecords(current => [...new Map([...(pageOffset ? current : []), ...page].map(record => [record.id, record])).values()]);
        setHistoryHasMore(page.length >= HISTORY_PAGE_SIZE);
        setHistoryNextOffset(pageOffset + page.length);
      }
    } catch (error) {
      if (!controller.signal.aborted) setHistoryError(error.message || "历史生成记录读取失败");
    } finally {
      if (!controller.signal.aborted) setHistoryLoading(false);
    }
  }, []);

  const readHistoryRecord = async id => {
    if (busy || savingRecord || deletingRecord || !id) return;
    setDeleteDialog(null);
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setDetailId(id);
    setDetailLoading(true);
    setDetailError("");
    setHistoryOpen(false);
    try {
      const data = await apiRequest(`/api/shot-timeline/records/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!data.record) throw new Error("未找到这条历史生成记录");
      videoRef.current?.pause();
      setHistoryRecord(data.record);
      setSourceVersion(value => value + 1);
      setSourceError("");
      setEvidenceOpen(false);
    } catch (error) {
      if (!controller.signal.aborted) setDetailError(error.message || "拆解详情读取失败");
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  };

  const leaveHistory = () => {
    detailController.current?.abort();
    videoRef.current?.pause();
    setHistoryRecord(null);
    setDetailLoading(false);
    setDetailError("");
    setSourceError("");
    setEvidenceOpen(false);
    setDeleteDialog(null);
    setDeleteError("");
  };

  const openDeleteDialog = () => {
    if (!canDeleteRecord || busy) return;
    const target = deleteTarget;
    setHistoryOpen(false);
    setDeleteError("");
    setDeleteDialog({
      id: target.id,
      name: target.source?.name || `记录 ${target.id.slice(-8)}`,
      owner: target.ownerDisplayName || "当前用户",
      createdAt: target.createdAt,
    });
  };

  const closeDeleteDialog = () => {
    if (deletingRecord) return;
    setDeleteDialog(null);
    setDeleteError("");
    requestAnimationFrame(() => deleteButtonRef.current?.focus({ preventScroll: true }));
  };

  const deleteRecord = async () => {
    if (!deleteDialog || busy || deletingRecord || savingRecord || detailLoading) return;
    const target = deleteDialog;
    setDeletingRecord(true);
    try {
      await apiRequest(`/api/shot-timeline/records/${encodeURIComponent(target.id)}`, { method: "DELETE" });
      setDeleteDialog(null);
      leaveHistory();
      setHistoryOpen(false);
      if (activeRecordId === target.id) {
        setActiveRecordId(""); archiveId.current = "";
        setResult(null); setPrompt(""); setShots([]); setStatus("idle");
      }
      setRecords(current => current.filter(record => record.id !== target.id));
      await refreshHistory();
    } catch (error) {
      setDeleteError(error.message || "删除失败，请重试");
    } finally { setDeletingRecord(false); }
  };

  const retrySave = async id => {
    if (!id || busy || savingRecord) return;
    const controller = new AbortController();
    runController.current = controller;
    setSavingRecord(true);
    try {
      const data = await apiRequest(`/api/shot-timeline/records/${encodeURIComponent(id)}/retry-save`, { method: "POST", signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!data.record || data.record.archiveError || data.record.status !== "completed") throw new Error(data.record?.archiveError || "结果尚未成功保存，请稍后重试");
      setHistoryRecord(data.record);
      setDetailId(id);
      setEvidenceOpen(false);
      if (activeRecordId === id) {
        setArchiveError("");
        setStatus("completed");
        recognitionProgress.reset();
        archiveId.current = "";
      }
      refreshHistory();
      notify?.("识别结果已保存，本次未再次调用模型");
    } catch (error) {
      if (!controller.signal.aborted) {
        if (historyRecord?.id === id) setHistoryRecord(current => current?.id === id ? { ...current, archiveError: error.message || "结果保存失败" } : current);
        else setArchiveError(error.message || "结果保存失败");
      }
    } finally {
      if (!controller.signal.aborted) setSavingRecord(false);
      if (runController.current === controller) runController.current = null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([getProvider(), apiRequest("/api/tool-templates/audio-transcription")]).then(([providerData, template]) => {
      if (cancelled) return;
      setProvider(providerData);
      const models = template?.tool?.modelGroups?.flatMap(group => group.models || []) || [];
      const model = selectTimelineAsrModel(models);
      if (model?.id) setAsrModel(model.id);
    }).catch(() => { if (!cancelled) setProvider({ hasApiKey: false }); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { refreshHistory(); return () => { listController.current?.abort(); detailController.current?.abort(); }; }, [refreshHistory]);
  useEffect(() => () => { runToken.current += 1; runController.current?.abort(); }, []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { if (!active) { videoRef.current?.pause(); setHistoryOpen(false); } }, [active]);
  useEffect(() => {
    if (!historyOpen) return;
    const dismiss = event => { if (event.key === "Escape" || (event.type === "pointerdown" && !historyRef.current?.contains(event.target))) setHistoryOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", dismiss); };
  }, [historyOpen]);
  useEffect(() => {
    if (!deleteDialog) return;
    deleteCancelRef.current?.focus({ preventScroll: true });
    const dismiss = event => { if (event.key === "Escape" && !deletingRecord) closeDeleteDialog(); };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [deleteDialog, deletingRecord]);
  useEffect(() => {
    if (!active && !deletingRecord) setDeleteDialog(null);
  }, [active, deletingRecord]);

  const expectedCalls = shotAnalysisCallCount(shots.length || Math.max(1, Math.ceil(duration / 2)));
  const estimatedPoints = duration > 0
    ? estimateCreditCost(pricing, "workflow.video.prompt.decompose", { duration }).points
    : null;
  const viewResult = historyRecord ? historyRecord.analysis : result;
  const viewShots = historyRecord ? historyRecord.shots || [] : shots;
  const viewPrompt = historyRecord ? historyRecord.prompt || historyRecord.analysis?.replicaPrompt || "" : prompt;
  const viewTranscript = historyRecord ? historyRecord.transcript || "" : fullTranscript;
  const viewTranscriptSegments = historyRecord ? historyRecord.transcriptSegments || [] : transcriptSegments;
  const viewWarning = historyRecord ? historyRecord.warning || "" : warning;
  const viewArchiveError = historyRecord ? historyRecord.archiveError || "" : archiveError;
  const showCompletedEvidence = Boolean(viewResult && !busy && (historyRecord ? historyRecord.status === "completed" : status === "completed"));
  const viewSource = historyRecord ? historyRecord.source : file ? { name: file.name, url, duration, ...dimensions } : null;
  const evidenceShots = useMemo(() => {
    const byId = new Map(viewShots.map(shot => [shot.id, shot]));
    const items = viewResult?.analyzedShots?.length ? viewResult.analyzedShots : viewShots;
    return items.map(item => ({ ...item, frame: byId.get(item.id)?.frame || "", transcript: item.transcript || item.text || "" }));
  }, [viewResult, viewShots]);

  const startNewUpload = () => {
    if (busy || savingRecord || deletingRecord) return;
    runToken.current += 1;
    runController.current?.abort();
    leaveHistory();
    archiveId.current = "";
    setActiveRecordId("");
    setDetailId("");
    setHistoryOpen(false);
    setArchiveError("");
    setFile(null);
    setUrl("");
    setDuration(0);
    setDimensions({ width: 0, height: 0 });
    setShots([]);
    setFullTranscript("");
    setTranscriptSegments([]);
    setScanRate(0);
    recognitionProgress.reset();
    setStatus("idle");
    setWarning("");
    setResult(null);
    setPrompt("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const selectFile = next => {
    if (!next || busy || savingRecord) return;
    if (!next.type.startsWith("video/")) return notify?.("请上传视频文件");
    if (next.size > MAX_BYTES) return notify?.("测试版单文件上限为 150MB");
    runToken.current += 1;
    runController.current?.abort();
    leaveHistory();
    archiveId.current = "";
    setActiveRecordId("");
    setArchiveError("");
    setFile(next);
    setUrl(URL.createObjectURL(next));
    setDuration(0);
    setDimensions({ width: 0, height: 0 });
    setShots([]);
    setFullTranscript("");
    setTranscriptSegments([]);
    setScanRate(0);
    recognitionProgress.reset();
    setStatus("idle");
    setWarning("");
    setResult(null);
    setPrompt("");
  };

  const recognize = async () => {
    if (historyRecord || busy || savingRecord || detailLoading || !file || !duration || !videoRef.current || !provider?.hasApiKey) return;
    const token = runToken.current + 1;
    runToken.current = token;
    runController.current?.abort();
    const controller = new AbortController();
    runController.current = controller;
    const valid = () => runToken.current === token;
    setStatus("archiving");
    setHistoryOpen(false);
    recognitionProgress.start({ duration, providerCalls: expectedCalls });
    setShots([]);
    setFullTranscript("");
    setTranscriptSegments([]);
    setWarning("");
    setResult(null);
    setPrompt("");
    setArchiveError("");
    setActiveRecordId("");

    let savedRecordId = "";
    let analysisStarted = false;
    try {
      archiveId.current ||= createClientId();
      const archived = await apiRequest("/api/shot-timeline/records", {
        method: "POST", body: file, signal: controller.signal,
        headers: { "Content-Type": file.type || "application/octet-stream", "X-Record-Id": archiveId.current, "X-Video-Name": encodeURIComponent(file.name), "X-Video-Duration": String(duration), "X-Video-Width": String(dimensions.width), "X-Video-Height": String(dimensions.height) },
      });
      if (!valid()) return;
      if (!archived.record?.id) throw new Error("原视频归档失败，尚未开始模型识别");
      savedRecordId = archived.record.id;
      setActiveRecordId(savedRecordId);
      refreshHistory();
      if (archived.record.status !== "pending") {
        setHistoryRecord(archived.record);
        archiveId.current = "";
        setStatus("idle");
        recognitionProgress.reset();
        return;
      }
      setStatus("scanning");
      const recognized = await recognizeSourceVideo({
        recordId: savedRecordId,
        file,
        source: { duration, ...dimensions },
        visionModel: TASK_MODELS.visionQuality,
        textModel: TASK_MODELS.textQuality,
        asrModel,
        valid,
        signal: controller.signal,
        onProgress: (stage, value) => { if (stage === "analyzing") analysisStarted = true; if (valid()) { setStatus(stage); recognitionProgress.report(stage, value); } },
        onEvidence: evidence => {
          if (!valid()) return;
          setShots(evidence.shots);
          setScanRate(evidence.scanRate);
          if (evidence.transcript !== undefined) setFullTranscript(evidence.transcript);
          if (evidence.transcriptSegments !== undefined) setTranscriptSegments(evidence.transcriptSegments);
          if (evidence.warning !== undefined) setWarning(evidence.warning);
        },
      });
      if (!valid()) return;
      const { analysis, shots: aligned } = recognized;
      setResult(analysis);
      setPrompt(analysis.replicaPrompt || "");
      if (analysis.archiveError) {
        setArchiveError(analysis.archiveError);
        setStatus("failed");
        recognitionProgress.fail();
        refreshHistory();
        notify?.("识别结果已返回，但尚未保存，可重试保存结果而无需再次识别");
        return;
      }
      // Use the exact persisted detail payload, just like opening history.
      // Never synthesize missing history fields from transient recognition data.
      const saved = await apiRequest(`/api/shot-timeline/records/${encodeURIComponent(savedRecordId)}`, { signal: controller.signal });
      if (!valid()) return;
      if (!saved.record) throw new Error("识别已结束，但未读取到保存记录，请从历史生成记录重新查看；无需再次生成");
      videoRef.current?.pause();
      setHistoryRecord(saved.record);
      setDetailId(savedRecordId);
      setSourceVersion(value => value + 1);
      setSourceError("");
      setEvidenceOpen(false);
      setStatus("completed");
      recognitionProgress.complete();
      archiveId.current = "";
      refreshHistory();
      notify?.(`已识别 ${aligned.length} 个镜头，并合并为 ${analysis.sections?.length || 0} 个大片段`);
    } catch (error) {
      if (!valid()) return;
      setStatus("failed");
      recognitionProgress.fail();
      setWarning(error.message || "视频提示词识别失败");
      if (savedRecordId && !analysisStarted) {
        try { await apiRequest(`/api/shot-timeline/records/${encodeURIComponent(savedRecordId)}/fail`, { method: "POST", body: JSON.stringify({ errorMessage: error.message || "识别未完成" }), signal: controller.signal }); } catch { /* Read recovery remains available; never retry a model request here. */ }
      }
      if (valid()) refreshHistory();
    } finally {
      if (runController.current === controller) runController.current = null;
    }
  };

  const copyPrompt = async () => {
    if (!viewPrompt) return;
    try { await navigator.clipboard.writeText(viewPrompt); notify?.("仿制提示词已复制"); }
    catch { notify?.("复制失败，请手动选择提示词文字"); }
  };

  const stageLabel = status === "archiving" ? "正在保存原视频" : SHOT_RECOGNITION_LABELS[recognitionDisplayStage(status)] || "正在识别";
  return <section className="shot-test-workspace video-business-workspace">
    <div className="shot-test-create-column">
      <VideoWorkspaceHeading as="header" intro icon={ScanSearch} title="视频提示词拆解" description="上传原视频，识别镜头与口播并生成提示词"/>
    <article className="shot-test-input">
      <div className="shot-input-scroll">
        <InputCardHeading icon={Video} title="分析视频"/>
        <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={event => { selectFile(event.target.files?.[0]); event.target.value = ""; }}/>
        {!viewSource ? <button type="button" className="shot-upload" disabled={detailLoading || busy} onClick={() => inputRef.current?.click()}><UploadCloud/><b>上传需要仿制的视频</b><small>MP4、MOV、WebM · 最大 150MB</small></button> : <div className="shot-video-card">
          <SourceVideo key={`${historyRecord?.id || url}:${sourceVersion}`} source={viewSource} archived={Boolean(historyRecord)} videoRef={videoRef} onError={() => setSourceError(historyRecord ? "原视频暂时无法播放，请检查网络或稍后重新加载。已保存的拆解结果仍可查看。" : "当前视频无法播放，请检查文件格式后重新上传。")} onMetadata={event => {
            setSourceError("");
            if (!historyRecord) {
              setDuration(Number(event.currentTarget.duration) || 0);
              setDimensions({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight });
            }
          }}/>
          <div className="shot-video-info">
            <div className="shot-video-meta"><span className="shot-video-name" title={viewSource.name}>{viewSource.name || "原视频"}</span><small className="shot-video-facts">{viewSource.duration ? `${Number(viewSource.duration).toFixed(2)} 秒 · ${viewSource.width || "—"}×${viewSource.height || "—"}` : "正在读取视频"}</small></div>
            {!historyRecord && <button type="button" className="shot-video-reupload" disabled={busy || savingRecord || detailLoading} aria-label="重新上传视频" onClick={() => inputRef.current?.click()}><UploadCloud aria-hidden="true"/><span>重新上传</span></button>}
          </div>
        </div>}
        {viewSource && <section className="shot-source-facts"><InputCardHeading icon={Video} title="视频信息"/><dl>
          <div><dt>视频尺寸</dt><dd>{viewSource.width || "—"} × {viewSource.height || "—"}</dd></div>
          <div><dt>视频时长</dt><dd>{viewSource.duration ? `${Number(viewSource.duration).toFixed(2)} 秒` : "正在读取"}</dd></div>
        </dl></section>}
        {!historyRecord && !provider?.hasApiKey && <button type="button" className="shot-provider-warning" onClick={openSettings}><AudioLines/><span><b>需要先配置模型服务</b><small>该功能会真实调用 ASR 与多模态文本模型</small></span></button>}
        {sourceError && <div className="shot-warning"><AlertTriangle/>{sourceError}</div>}
        {viewWarning && <div className="shot-warning"><AlertTriangle/>{readableShotWarning(viewWarning)}</div>}
        {historyRecord?.errorMessage && <div className="shot-warning"><AlertTriangle/>{historyRecord.errorMessage}</div>}
        {viewArchiveError && <div className="shot-save-warning" role="status"><div><AlertTriangle/><span><b>识别结果尚未保存</b><p>{viewArchiveError}</p><small>重试保存仅归档已有结果，不会再次调用模型。</small></span></div>{<button type="button" disabled={savingRecord} onClick={() => retrySave(historyRecord?.id || activeRecordId)}><RefreshCw className={savingRecord ? "shot-spinner" : ""}/>{savingRecord ? "正在保存结果" : "重试保存结果"}</button>}</div>}
      </div>
    </article>
      {historyRecord ? <div className="shot-submit-area"><button type="button" className="shot-recognize" disabled={busy || detailLoading || savingRecord || deletingRecord} onClick={startNewUpload}><RefreshCw aria-hidden="true"/><span>重新创作</span></button></div> : <div className="shot-submit-area">
        {status === "failed" && activeRecordId ? <button type="button" className="shot-recognize" disabled={detailLoading || savingRecord} onClick={() => readHistoryRecord(activeRecordId)}><RefreshCw/><span>读取已保存记录</span></button> : <button type="button" className="shot-recognize" disabled={!file || !duration || busy || savingRecord || detailLoading || !provider?.hasApiKey} onClick={recognize}>{busy ? <LoaderCircle className="shot-spinner"/> : <Zap aria-hidden="true"/>}<span>{busy ? stageLabel : "开始拆解"}</span></button>}
        <p className="shot-generation-caption"><i aria-hidden="true"/>鲸鱼AI{status === "failed" && activeRecordId ? " · 读取记录不消耗积分" : estimatedPoints !== null ? ` · 预计消耗 ${estimatedPoints} 积分` : ""}</p>
      </div>}
    </div>

    <article className="shot-test-output">
      <header className="video-workspace-result-header">
        <VideoWorkspaceHeading className="shot-result-title" icon={Sparkles} title="仿制提示词" description={viewResult ? `${viewResult.frameCount || viewShots.length} 个镜头证据 · ${viewResult.sections?.length || 0} 个大片段` : "等待完整识别结果"}/>
        <div className="shot-result-actions">
          <div className="shot-history" ref={historyRef}>
            <button type="button" className="shot-history-toggle" aria-label="历史生成记录" aria-haspopup="dialog" aria-expanded={historyOpen} disabled={busy || savingRecord} onClick={() => { setHistoryOpen(!historyOpen); if (!historyOpen) refreshHistory(); }}><History/><span>历史生成记录</span><small>{records.length >= 100 ? "99+" : records.length}</small><ChevronDown/></button>
            {historyOpen && <div className="shot-history-menu" role="dialog" aria-label="历史生成记录">
              <div className="shot-history-menu-head"><b>历史生成记录</b><button type="button" disabled={busy || savingRecord || deletingRecord} onClick={startNewUpload}><Plus/>重新创作</button></div>
              {historyError && <div className="shot-history-error"><p>{historyError}</p><button type="button" onClick={refreshHistory}>重试读取</button></div>}
              {historyLoading && <p className="shot-history-message">正在读取记录…</p>}
              {!historyLoading && !historyError && !records.length && <p className="shot-history-message">识别后，原视频和结果会保存在这里。</p>}
              <div className="shot-history-list">{records.map(record => <button type="button" className={`shot-history-item${historyRecord?.id === record.id ? " active" : ""}`} data-record-id={record.id} key={record.id} onClick={() => readHistoryRecord(record.id)}>
                <SavedFrame source={record.thumbnailUrl || record.shots?.[0]?.frame} alt={`${record.source?.name || "原视频"}关键画面`}/>
                <span className="shot-history-copy"><b title={record.source?.name}>{record.source?.name || "未命名视频"}</b><small>{record.source?.width && record.source?.height ? `${record.source.width} × ${record.source.height}` : "分辨率未记录"} · {record.source?.duration ? `${Number(record.source.duration).toFixed(1)} 秒` : "时长未记录"}</small><small>{dateLabel(record.createdAt)} · {record.ownerDisplayName || "创建用户未记录"}</small></span>
                <span className={`shot-history-status ${record.status}`}>{recordStatus(record.status)}</span>
              </button>)}</div>
              {historyHasMore && <button type="button" className="shot-history-more" disabled={historyLoading} onClick={() => refreshHistory(historyNextOffset)}>{historyLoading ? "正在读取记录…" : "加载更早记录"}</button>}
            </div>}
          </div>
          <button ref={deleteButtonRef} type="button" className="shot-delete-record" aria-haspopup="dialog" aria-expanded={Boolean(deleteDialog)} aria-controls={deleteDialog ? "shot-delete-dialog" : undefined} disabled={!canDeleteRecord || busy} onClick={openDeleteDialog}><Trash2/><span>{deletingRecord ? "正在删除" : "删除记录"}</span></button>
        </div>
      </header>
      <div className="shot-result-scroll">
        {(detailLoading || detailError || (historyError && !historyOpen)) && <div className="shot-detail-feedback" role="status">{detailLoading ? <><LoaderCircle className="shot-spinner"/>正在读取已保存记录…</> : <><AlertTriangle/><span>{detailError || historyError}</span><button type="button" onClick={() => detailError ? readHistoryRecord(detailId) : refreshHistory()}>重试读取</button></>}</div>}
        {!historyRecord && busy ? <section className="shot-running-progress" aria-label="视频识别进度"><ShotRecognitionProgress state={recognitionProgress.state} showHint={false}/></section> : !viewResult ? <div className={`shot-empty${evidenceShots.length || viewTranscript || viewTranscriptSegments.length ? " has-evidence" : ""}`}><span><Images/></span><h3>{historyRecord ? historyRecord.status === "failed" ? "这条识别记录没有完成" : "这条记录尚未保存完整结果" : busy ? stageLabel : status === "failed" ? "本次识别没有完成" : "上传视频后开始识别"}</h3><p>{historyRecord ? "原视频已保留。点击“重新加载”核对已保存结果；此操作不会重新识别或扣费。" : busy ? status === "archiving" ? "先保存原视频，再开始识别镜头与文案。" : "正在理解视频画面与文案，完成后会在这里展示仿制提示词。" : records.length ? "右上角“历史生成记录”可查看已保存的原视频、镜头证据与提示词，也可上传新视频开始拆解。" : "结果将包含原片概括、片段时间线、关键画面和可直接复制的仿制提示词。"}</p></div> : <>
          <section className="shot-summary"><header><Layers3/><b>原片结构</b></header><p>{viewResult.summary || "模型未返回结构概括"}</p></section>
          <section className="shot-prompt-card"><header><div><h3>完整仿制提示词</h3><p>{viewArchiveError ? "原始结果等待保存；可先复制提示词" : historyRecord ? "生成时保存的原始提示词，可直接复制" : "原始结果已保存；此处修改仅用于本次复制"}</p></div><button type="button" onClick={copyPrompt}><Clipboard/>复制</button></header>{historyRecord ? <pre className="prompt-content-surface">{viewPrompt}</pre> : <PromptEditor label="完整仿制提示词" value={prompt} onChange={event => setPrompt(event.target.value)} minHeight={240}/>} {viewResult.negativePrompt?.length > 0 && <div className="shot-negative"><b>禁止项</b><p>{viewResult.negativePrompt.join("；")}</p></div>}</section>
          <section className="shot-sections"><header><div><h3>大片段时间线</h3><p>秒数由系统根据真实镜头边界映射</p></div><span>{viewResult.sections?.length || 0} 段</span></header>
            {(viewResult.sections || []).map((section, index) => <article key={section.id || index}><header><i>{String(index + 1).padStart(2, "0")}</i><div><b>{section.title}</b><small>{formatTimelineTime(section.start)} — {formatTimelineTime(section.end)} · {section.shotIds?.length || 0} 个镜头</small></div></header><dl><div><dt>画面与动作</dt><dd>{section.visual || "未得到可靠画面描述"}</dd></div><div><dt>原始口播</dt><dd>{section.spokenText || "此片段没有可对齐的口播证据"}</dd></div>{section.onScreenText?.length > 0 && <div><dt>画面文字</dt><dd>{section.onScreenText.join(" ｜ ")}</dd></div>}<div><dt>分段提示词</dt><dd>{section.prompt || "—"}</dd></div></dl></article>)}
          </section>
          {(viewWarning || viewResult.evidenceWarnings?.length > 0) && <section className="shot-evidence-warning"><AlertTriangle/><div><b>证据边界</b>{viewWarning && <p>{readableShotWarning(viewWarning)}</p>}{viewResult.evidenceWarnings?.map((item, index) => <p key={index}>{readableShotWarning(item)}</p>)}</div></section>}
          {!historyRecord && <section className="shot-cost-card"><header><b>本次拆解计费</b><strong>{estimatedPoints} 积分 ≈ ¥{(estimatedPoints / 10).toFixed(2)}</strong></header><div><span>完整视频拆解</span><b>{estimatedPoints} 积分</b><small>已包含语音识别、关键帧视觉分析和提示词合成</small></div><footer>10 积分 = 1 元；同一任务的保存或读取重试不重复扣费。</footer></section>}
        </>}
        {showCompletedEvidence && evidenceShots.length > 0 && <ExpandableCard className="shot-evidence" icon={Eye} title={viewResult ? "逐镜证据" : "已保存关键帧"} count={`${evidenceShots.length} 个`} open={evidenceOpen} onToggle={setEvidenceOpen}><div className="shot-evidence-grid">{evidenceShots.map(shot => <article key={`${historyRecord?.id || "current"}:${shot.id}`}><SavedFrame key={shot.frame} source={shot.frame} alt={`镜头 ${shot.id} 代表画面`}/><div><header><b>{String(shot.id).replace("shot-", "镜头 ")}</b><small>{formatTimelineTime(shot.start)} — {formatTimelineTime(shot.end)}</small></header><p>{[shot.subject, shot.scene, shot.action].filter(Boolean).join("；") || (viewResult ? "视觉证据不足" : "已保存原片关键帧，尚无完整画面分析")}</p>{shot.transcript && <q>{shot.transcript}</q>}{shot.onScreenText?.length > 0 && <em>OCR：{shot.onScreenText.join(" ｜ ")}</em>}</div></article>)}</div></ExpandableCard>}
        {showCompletedEvidence && (viewTranscript || viewTranscriptSegments.length > 0) && <ExpandableCard key={historyRecord?.id || "current-transcript"} className="shot-transcript" icon={AudioLines} title="原片口播与时间码" count={viewTranscriptSegments.length > 0 ? `${viewTranscriptSegments.length} 段` : null}>{viewTranscript && <p>{viewTranscript}</p>}{viewTranscriptSegments.length > 0 && <ol>{viewTranscriptSegments.map((segment, index) => <li key={index}><small>{formatTimelineTime(segment.start)} — {formatTimelineTime(segment.end)}</small><span>{segment.text}</span></li>)}</ol>}</ExpandableCard>}
      </div>
    </article>
    {deleteDialog && <div className="shot-delete-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) closeDeleteDialog(); }}>
      <section id="shot-delete-dialog" className="shot-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="shot-delete-title" aria-describedby="shot-delete-description" onPointerDown={event => event.stopPropagation()}>
        <button type="button" className="shot-delete-close" aria-label="关闭删除确认" disabled={deletingRecord} onClick={closeDeleteDialog}><X/></button>
        <span className="shot-delete-icon"><CircleAlert/></span>
        <div className="shot-delete-copy"><h2 id="shot-delete-title">确认删除这条记录？</h2><p id="shot-delete-description">删除后记录将从历史列表移除，已归档媒体、模型调用与审计信息仍会保留。</p></div>
        <div className="shot-delete-target"><Video/><span><b title={deleteDialog.name}>{deleteDialog.name}</b><small>{deleteDialog.owner} · {dateLabel(deleteDialog.createdAt)}</small></span></div>
        {deleteError && <div className="shot-delete-error" role="alert"><AlertTriangle/><span>{deleteError}</span></div>}
        <footer><button ref={deleteCancelRef} type="button" className="secondary" disabled={deletingRecord} onClick={closeDeleteDialog}>取消</button><button type="button" className="danger" disabled={deletingRecord} onClick={deleteRecord}>{deletingRecord ? <LoaderCircle className="shot-spinner"/> : <Trash2/>}{deletingRecord ? "正在删除" : "确认删除"}</button></footer>
      </section>
    </div>}
  </section>;
}
