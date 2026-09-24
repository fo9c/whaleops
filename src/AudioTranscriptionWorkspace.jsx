import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines, AudioWaveform, Check, ChevronDown, CircleCheck, CircleHelp, Clipboard, Clock3, Copy,
  Database, Download, FileAudio, FileVideo, Gauge, Headphones, LoaderCircle, Mic2,
  Paperclip, Radio, Trash2, UploadCloud, X, Zap,
} from "lucide-react";
import { apiRequest, apiUrl, createClientId, fetchAuthenticatedMedia, getProvider, uploadBinary } from "./api.js";
import { CreditCost } from "./credit-preview.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { audioTranscriptFile, timedAudioSegments } from "../shared/audio-transcript-export.mjs";
import { triggerBrowserDownload, DOWNLOAD_OBJECT_URL_LIFETIME_MS } from "./asset-download.js";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { matchesRecordSource, RecordSourceFilter } from "./RecordSource.jsx";

function TranscriptActions({ run, notify }) {
  function download(format) {
    try {
      const { filename, content } = audioTranscriptFile(run, format);
      const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
      triggerBrowserDownload(document, url, filename);
      setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_OBJECT_URL_LIFETIME_MS);
    } catch (error) { notify(error.message); }
  }
  return <div className="audio-transcript-actions">
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(run.transcriptText); notify("识别文本已复制"); } catch { notify("复制失败，请使用导出文件。"); } }}><Copy/>复制文本</button>
    <details><summary><Download/>导出文件<ChevronDown/></summary><div className="audio-export-menu">
      <button type="button" onClick={(e) => { download("txt"); e.currentTarget.closest("details").open = false; }}>TXT 文本{timedAudioSegments(run).length > 0 ? "（含时间）" : ""}</button>
      <button type="button" disabled={!timedAudioSegments(run).length} title={!timedAudioSegments(run).length ? "当前模型未返回时间信息" : "导出带时间轴的字幕"} onClick={(e) => { download("srt"); e.currentTarget.closest("details").open = false; }}>SRT 字幕</button>
    </div></details>
  </div>;
}

function TranscriptReader({ text, notify }) {
  const contentRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const overflows = contentHeight > 280;
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    const measure = () => setContentHeight(Math.ceil(element.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);
  return <div className="audio-transcript-copy audio-transcript-reader">
    <div className="audio-transcript-reader-toolbar">
      {overflows ? <button type="button" className="audio-transcript-expand" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}><b>识别文案</b><span>{expanded ? "收起全文" : "展开全文"}<ChevronDown className={expanded ? "expanded" : ""}/></span></button> : <div className="audio-transcript-reader-heading">识别文案</div>}
      <button type="button" className="audio-transcript-header-copy" aria-label="复制识别文案" onClick={async () => {
        try { await navigator.clipboard.writeText(text); notify?.("识别文案已复制"); }
        catch { notify?.("复制失败，请手动选择文字或导出文件。"); }
      }}><Clipboard/>复制</button>
    </div>
    <div className={`audio-transcript-reader-content${expanded ? " expanded" : ""}`} style={{ height: contentHeight ? (expanded ? contentHeight : Math.min(280, contentHeight)) : undefined }} role="region" aria-label="识别文本" tabIndex={0}><div ref={contentRef}>{text}</div></div>
  </div>;
}
import { audioResultStatus, EMPTY_AUDIO_TRANSCRIPT } from "../shared/audio-result-status.mjs";
import { SHORT_AUDIO_MODEL, LONG_AUDIO_MODEL, isSmartAudioModel, selectSmartAudioModel } from "../shared/audio-recognition-mode.mjs";

const FALLBACK_TEMPLATE = {
  provider: { id: "bailian", label: "阿里云百炼", description: "百炼 OpenAI 兼容接口" },
  tool: {
    maxBytes: 100 * 1024 * 1024,
    acceptedExtensions: ["mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm", "flac", "ogg", "aac"],
    modes: [
      { id: "audio", label: "音频转写", description: "上传音频文件并输出完整文字" },
      { id: "media", label: "音视频转写", description: "从音频或视频文件中识别语音" },
    ],
    advancedFields: [],
    modelGroups: [{
      id: "recommended",
      label: "推荐",
      description: "优先用于文件转写",
      models: [{ id: LONG_AUDIO_MODEL, name: "长音频识别", badge: "时间轴", description: "带时间轴的音视频转写", transport: "bailian-filetrans", acceptsFile: true, supportsVideo: true, maxBytes: 2 * 1024 * 1024 * 1024, maxDurationSeconds: 43200 }],
    }],
  },
};

const RECOGNITION_MODES = [
  { id: "smart", label: "智能语音识别", description: "带时间轴的音视频转写", model: LONG_AUDIO_MODEL, inputMode: "media", icon: Headphones },
  { id: "complex", label: "复杂环境音频", description: "音乐与环境声识别", model: "qwen-audio-3.0-asr-flash", inputMode: "media", icon: AudioWaveform },
];

function formatBytes(value) {
  if (!value) return "0 KB";
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

function RecognitionModeMenu({ model, onSelect }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const selected = RECOGNITION_MODES.find((item) => item.id === "smart" ? isSmartAudioModel(model) : item.model === model);
  const Icon = selected?.icon || Mic2;
  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
      else if (event.type === "pointerdown" && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return <div className="image-popover-field audio-recognition-selector" ref={root}>
    <button ref={trigger} type="button" className="image-popover-trigger video-mode-trigger" aria-label="识别模式" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}><i><Icon/></i><span><b>{selected?.label || "自选模型"}</b><small>{selected?.description || "高级参数中已选择"}</small></span><ChevronDown/></button>
    {open && <div className="image-preset-menu video-mode-menu" role="menu" aria-label="选择识别模式">{RECOGNITION_MODES.map((item) => {
      const ModeIcon = item.icon;
      return <button type="button" role="menuitemradio" aria-checked={selected?.id === item.id} className={selected?.id === item.id ? "active" : ""} key={item.id} onClick={() => { onSelect(item); setOpen(false); trigger.current?.focus(); }}><i><ModeIcon/></i><span><b>{item.label}</b><small>{item.description}</small></span>{selected?.id === item.id && <Check/>}</button>;
    })}</div>}
  </div>;
}

function formatDuration(milliseconds) {
  if (!milliseconds) return "时长待识别";
  const total = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatDate(value) {
  if (!value) return "刚刚";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function formatLimit(seconds) {
  if (!seconds) return "以服务商限制为准";
  if (seconds >= 3600) return `${seconds / 3600} 小时`;
  return `${seconds / 60} 分钟`;
}

function statusLabel(status) {
  return ({ queued: "等待处理", running: "正在转写", unknown: "状态待确认", completed: "识别完成", failed: "识别失败" })[status] || "处理中";
}

function formatTimestamp(value) {
  const milliseconds = Number(value);
  if (!Number.isFinite(milliseconds)) return "—";
  const totalSeconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function downsamplePcm16(input, inputSampleRate, outputSampleRate = 16000) {
  if (!input?.length) return new Int16Array();
  const ratio = inputSampleRate / outputSampleRate;
  const output = new Int16Array(Math.max(1, Math.floor(input.length / ratio)));
  for (let index = 0; index < output.length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.floor((index + 1) * ratio));
    let sum = 0;
    for (let cursor = start; cursor < end; cursor += 1) sum += input[cursor];
    const sample = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    output[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output;
}

function readMediaDuration(file) {
  return new Promise((resolve) => {
    const element = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
    const url = URL.createObjectURL(file);
    const finish = (value = null) => {
      URL.revokeObjectURL(url);
      element.removeAttribute("src");
      resolve(value);
    };
    element.preload = "metadata";
    element.onloadedmetadata = () => finish(Number.isFinite(element.duration) ? Math.round(element.duration * 1000) : null);
    element.onerror = () => finish(null);
    element.src = url;
  });
}

function initialFieldValues(fields) {
  return Object.fromEntries((fields || []).map((field) => [field.key, field.defaultValue ?? ""]));
}

function ModelMenu({ groups, groupId, setGroupId, model, setModel, open, setOpen, rootRef, readOnly }) {
  const selected = groups.flatMap((group) => group.models).find((item) => item.id === model) || groups[0]?.models[0];
  const visibleGroups = groups.filter((group) => group.id !== "compatibility");
  const activeGroup = visibleGroups.find((group) => group.id === groupId) || visibleGroups[0];
  return <div className="audio-model-selector" ref={rootRef}>
    <button type="button" className={`audio-model-trigger${readOnly ? " is-readonly" : ""}`} aria-haspopup="menu" aria-disabled={readOnly} aria-expanded={!readOnly && open} onClick={() => { if (!readOnly) setOpen((value) => !value); }}>
      <span><b>{selected?.name || "选择识别模型"}{selected?.badge && <em>{selected.badge}</em>}</b><small>{selected?.id || "暂无可用模型"}</small></span><ChevronDown/>
    </button>
    {!readOnly && open && <div className="audio-model-menu" role="menu" aria-label="选择语音识别模型">
      <div className="audio-model-groups" role="tablist" aria-label="语音模型分类">
        {visibleGroups.map((group) => <button type="button" role="tab" aria-selected={activeGroup?.id === group.id} className={activeGroup?.id === group.id ? "active" : ""} key={group.id} onClick={() => setGroupId(group.id)}>{group.label}<small>{group.models.length}</small></button>)}
      </div>
      <div className="audio-model-options">
        {(activeGroup?.models || []).map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => { setModel(item.id); setOpen(false); }}>
          <span><b>{item.name}<em>{item.badge}</em></b><small>{item.description}</small><code>{item.id}</code></span><span className="audio-model-check">{model === item.id && <Check/>}</span>
        </button>)}
      </div>
      {activeGroup?.id === "realtime" && <p className="audio-realtime-note"><Radio/>选择后，基础参数会切换成麦克风实时听写，并使用独立 WebSocket 会话。</p>}
      {activeGroup?.id === "long" && <p className="audio-realtime-note"><Clock3/>最高 2GB / 12 小时；文件上传后异步提交，任务状态会自动轮询。</p>}
      {activeGroup?.id === "enhanced" && <p className="audio-realtime-note"><AudioLines/>适合音乐、环境声或复杂音轨，使用百炼多模态语音识别端点。</p>}
    </div>}
  </div>;
}

export function AudioTranscriptionWorkspace({ currentUser, notify, openSettings }) {
  const [inputStage, setInputStage] = useState("basic");
  const [template, setTemplate] = useState(FALLBACK_TEMPLATE);
  const [provider, setProvider] = useState(null);
  const [mode, setMode] = useState("media");
  const [file, setFile] = useState(null);
  const [durationMs, setDurationMs] = useState(null);
  const [readingMedia, setReadingMedia] = useState(false);
  const fileReadVersion = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [model, setModel] = useState(LONG_AUDIO_MODEL);
  const [modelGroup, setModelGroup] = useState("long");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [advancedValues, setAdvancedValues] = useState({});
  const [runs, setRuns] = useState([]);
  const [sourceScope, setSourceScope] = useState("user");
  const [refreshErrors, setRefreshErrors] = useState({});
  const [selectedRun, setSelectedRun] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState("");
  const [mediaPreviewError, setMediaPreviewError] = useState("");
  const [realtimeSession, setRealtimeSession] = useState(null);
  const [realtimeTranscript, setRealtimeTranscript] = useState("");
  const [realtimeSeconds, setRealtimeSeconds] = useState(0);
  const inputRef = useRef(null);
  const modelRoot = useRef(null);
  const realtimeRefs = useRef({ stream: null, context: null, source: null, processor: null, sendChain: Promise.resolve(), sequence: 0 });

  const allModels = useMemo(() => template.tool.modelGroups.flatMap((group) => group.models), [template]);
  const selectedModel = allModels.find((item) => item.id === model);
  const isRealtime = selectedModel?.acceptsRealtime === true;
  const acceptsFile = selectedModel?.acceptsFile !== false;
  const selectedMaxBytes = selectedModel?.maxBytes || template.tool.maxBytes;
  const selectedMaxDurationSeconds = selectedModel?.maxDurationSeconds || template.tool.maxDurationSeconds || null;
  const smartMode = isSmartAudioModel(model);
  const longModel = allModels.find((item) => item.id === LONG_AUDIO_MODEL);
  const uploadMaxBytes = smartMode ? (longModel?.maxBytes || selectedMaxBytes) : selectedMaxBytes;
  const uploadMaxDuration = smartMode ? (longModel?.maxDurationSeconds || selectedMaxDurationSeconds) : selectedMaxDurationSeconds;

  useEffect(() => {
    if (!smartMode) return;
    const nextModel = selectSmartAudioModel();
    setModel(nextModel);
    setModelGroup(nextModel === LONG_AUDIO_MODEL ? "long" : "recommended");
  }, [smartMode, model]);

  useEffect(() => {
    const nextMode = isRealtime || selectedModel?.supportsVideo === false ? "audio" : "media";
    setMode((current) => current === nextMode ? current : nextMode);
  }, [isRealtime, selectedModel?.supportsVideo]);

  const fileIssue = useMemo(() => {
    if (!file || isRealtime) return "";
    if (file.size > selectedMaxBytes) return `文件超过当前模型的 ${Math.round(selectedMaxBytes / 1024 / 1024)}MB 上限`;
    if (selectedMaxDurationSeconds && durationMs > selectedMaxDurationSeconds * 1000) return `音视频时长超过当前模型的 ${formatLimit(selectedMaxDurationSeconds)}上限`;
    if (mode === "media" && selectedModel?.supportsVideo === false && file.type.startsWith("video/")) return "当前模型不支持视频容器，请更换模型或上传音频";
    return "";
  }, [file, durationMs, mode, selectedMaxBytes, selectedMaxDurationSeconds, selectedModel, isRealtime]);

  useEffect(() => {
    Promise.all([
      getProvider(),
      apiRequest("/api/tool-templates/audio-transcription"),
    ]).then(([providerData, templateData]) => {
      const nextTemplate = templateData?.tool ? templateData : FALLBACK_TEMPLATE;
      setProvider(providerData);
      setTemplate(nextTemplate);
      setAdvancedValues(initialFieldValues(nextTemplate.tool.advancedFields));
    }).catch((error) => notify(`音频工具初始化失败：${error.message}`));
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest(`/api/audio-transcription-runs?sourceScope=${encodeURIComponent(sourceScope)}`).then((history) => {
      if (!active) return;
      const nextRuns = history.runs || [];
      setRuns(nextRuns);
      setSelectedRun(nextRuns[0] || null);
    }).catch((error) => { if (active) notify(`音频历史读取失败：${error.message}`); });
    return () => { active = false; };
  }, [sourceScope]);

  useEffect(() => {
    if (!modelMenuOpen) return undefined;
    const close = (event) => {
      if (event.key === "Escape" || (event.type === "pointerdown" && !modelRoot.current?.contains(event.target))) setModelMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    let canceled = false;
    let objectUrl = "";
    setMediaPreviewUrl("");
    setMediaPreviewError("");
    if (!selectedRun?.sourceArchived) return undefined;
    const mediaPath = `/api/audio-transcription-runs/${encodeURIComponent(selectedRun.id)}/media`;
    if (selectedRun.sourceByteSize > 80 * 1024 * 1024) {
      setMediaPreviewUrl(apiUrl(mediaPath));
      return undefined;
    }
    fetchAuthenticatedMedia(mediaPath).then((blob) => {
      if (canceled) return;
      objectUrl = URL.createObjectURL(blob);
      setMediaPreviewUrl(objectUrl);
    }).catch((error) => { if (!canceled) setMediaPreviewError(error.message); });
    return () => { canceled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selectedRun?.id, selectedRun?.sourceArchived]);

  useEffect(() => {
    const pending = runs.filter((run) => ["queued", "running", "unknown"].includes(run.taskStatus));
    if (!pending.length) return undefined;
    let active = true;
    const refresh = async () => {
      const results = await Promise.all(pending.map(async (run) => {
        try {
          const result = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(run.id)}/refresh`, { method: "POST" });
          return { runId: run.id, run: result.run, error: null };
        } catch (error) {
          return { runId: run.id, run: null, error: error.message };
        }
      }));
      const updates = results.map((result) => result.run).filter(Boolean);
      if (!active) return;
      setRuns((items) => items.map((item) => updates.find((update) => update?.id === item.id) || item));
      setSelectedRun((current) => updates.find((update) => update?.id === current?.id) || current);
      setRefreshErrors((current) => {
        const next = { ...current };
        results.forEach(({ runId, error }) => { if (error) next[runId] = error; else delete next[runId]; });
        return next;
      });
    };
    const timer = window.setInterval(refresh, 3500);
    refresh();
    return () => { active = false; window.clearInterval(timer); };
  }, [runs.map((run) => `${run.id}:${run.taskStatus}`).join("|")]);

  useEffect(() => {
    if (!realtimeSession?.id) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const result = await apiRequest(`/api/audio/realtime/sessions/${encodeURIComponent(realtimeSession.id)}/events?after=${realtimeRefs.current.sequence}`);
        realtimeRefs.current.sequence = result.sequence || realtimeRefs.current.sequence;
        setRealtimeTranscript(result.transcriptText || "");
        if (result.error) notify(result.error);
      } catch {}
    }, 650);
    const clock = window.setInterval(() => setRealtimeSeconds((value) => value + 1), 1000);
    return () => { window.clearInterval(timer); window.clearInterval(clock); };
  }, [realtimeSession?.id]);

  useEffect(() => {
    if (realtimeSession?.model && model !== realtimeSession.model) setModel(realtimeSession.model);
  }, [model, realtimeSession?.model]);

  useEffect(() => () => {
    const refs = realtimeRefs.current;
    refs.processor?.disconnect();
    refs.source?.disconnect();
    refs.stream?.getTracks().forEach((track) => track.stop());
    refs.context?.close().catch(() => {});
    if (refs.sessionId) {
      flushRealtimeChunks(refs.sessionId);
      refs.sendChain.finally(() => apiRequest(`/api/audio/realtime/sessions/${encodeURIComponent(refs.sessionId)}/finish`, { method: "POST" }).catch(() => {}));
    }
  }, []);

  async function chooseFile(nextFile) {
    if (!nextFile) return;
    const extension = nextFile.name.split(".").pop()?.toLowerCase() || "";
    if (!template.tool.acceptedExtensions.includes(extension)) return notify(`暂不支持 .${extension || "未知"} 文件`);
    if (nextFile.size > uploadMaxBytes) return notify(`文件上限为 ${Math.round(uploadMaxBytes / 1024 / 1024)}MB`);
    if (mode === "audio" && nextFile.type.startsWith("video/")) return notify("音频转写模式只接收音频；请切换到音视频转写");
    if (nextFile.type.startsWith("video/") && selectedModel?.supportsVideo === false) return notify("当前模型只接受音频文件，请选择支持视频音轨的模型");
    setFile(nextFile);
    setDurationMs(null);
    setReadingMedia(true);
    const version = ++fileReadVersion.current;
    const nextDuration = await readMediaDuration(nextFile);
    if (version !== fileReadVersion.current) return;
    setDurationMs(nextDuration);
    setReadingMedia(false);
  }

  function releaseMicrophone() {
    const refs = realtimeRefs.current;
    refs.processor?.disconnect();
    refs.source?.disconnect();
    refs.stream?.getTracks().forEach((track) => track.stop());
    refs.context?.close().catch(() => {});
    refs.processor = null;
    refs.source = null;
    refs.stream = null;
    refs.context = null;
  }

  function flushRealtimeChunks(sessionId) {
    const refs = realtimeRefs.current;
    if (!sessionId || !refs.pendingPcm?.length) return;
    const body = new Blob(refs.pendingPcm, { type: "application/octet-stream" });
    refs.pendingPcm = [];
    refs.pendingBytes = 0;
    refs.sendChain = refs.sendChain.then(() => uploadBinary(`/api/audio/realtime/sessions/${encodeURIComponent(sessionId)}/chunks`, body, { "Content-Type": "application/octet-stream" })).catch((error) => notify(`实时音频发送失败：${error.message}`));
  }

  async function startRealtime() {
    if (submitting || realtimeSession) return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }
    setSubmitting(true);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      const result = await apiRequest("/api/audio/realtime/sessions", { method: "POST", idempotencyKey: createClientId("realtime-"), body: JSON.stringify({ model, parameters: advancedValues }) });
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      const context = new AudioContextClass();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      realtimeRefs.current = { stream, context, source, processor, sendChain: Promise.resolve(), sequence: 0, sessionId: result.session.id, pendingPcm: [], pendingBytes: 0 };
      processor.onaudioprocess = (event) => {
        const pcm = downsamplePcm16(event.inputBuffer.getChannelData(0), context.sampleRate);
        if (!pcm.length) return;
        realtimeRefs.current.pendingPcm.push(pcm);
        realtimeRefs.current.pendingBytes += pcm.byteLength;
        if (realtimeRefs.current.pendingBytes >= 12800) flushRealtimeChunks(result.session.id);
      };
      source.connect(processor);
      processor.connect(context.destination);
      setRealtimeTranscript("");
      setRealtimeSeconds(0);
      setRealtimeSession(result.session);
      notify("实时听写已开始");
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      notify(`无法开始实时听写：${error.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function stopRealtime() {
    if (!realtimeSession || submitting) return;
    setSubmitting(true);
    releaseMicrophone();
    try {
      flushRealtimeChunks(realtimeSession.id);
      await realtimeRefs.current.sendChain;
      const result = await apiRequest(`/api/audio/realtime/sessions/${encodeURIComponent(realtimeSession.id)}/finish`, { method: "POST" });
      if (matchesRecordSource(result.run, sourceScope)) {
        setRuns((items) => [result.run, ...items.filter((item) => item.id !== result.run.id)]);
        setSelectedRun(result.run);
      }
      realtimeRefs.current.sessionId = null;
      setRealtimeSession(null);
      setRealtimeTranscript("");
      notify(result.run.taskStatus === "completed" ? "实时听写已结束并保存" : "实时听写已结束，请查看失败详情");
    } catch (error) {
      notify(error.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function submit() {
    if (isRealtime) return realtimeSession ? stopRealtime() : startRealtime();
    if (!file || submitting || readingMedia || fileIssue) return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }
    if (!acceptsFile) {
      notify("该型号需要使用实时会话");
      return;
    }
    setSubmitting(true);
    try {
      const result = await uploadBinary("/api/audio/transcriptions", file, {
        "Content-Type": file.type || "application/octet-stream",
        "X-Audio-Model": encodeURIComponent(model),
        "X-Audio-Mode": encodeURIComponent(mode),
        "X-Audio-Name": encodeURIComponent(file.name),
        "X-Audio-Size": String(file.size),
        "X-Audio-Duration-Ms": durationMs ? String(durationMs) : "",
        "X-Audio-Parameters": encodeURIComponent(JSON.stringify(advancedValues)),
        "Idempotency-Key": createClientId("audio-"),
      });
      if (matchesRecordSource(result.run, sourceScope)) {
        setRuns((items) => [result.run, ...items.filter((item) => item.id !== result.run.id)]);
        setSelectedRun(result.run);
      }
      notify(["queued", "running"].includes(result.run.taskStatus) ? "长音频任务已提交，将在后台持续更新" : "音频识别完成，结果与运行数据已保存");
    } catch (error) {
      if (error.payload?.run) {
        if (matchesRecordSource(error.payload.run, sourceScope)) {
          setRuns((items) => [error.payload.run, ...items.filter((item) => item.id !== error.payload.run.id)]);
          setSelectedRun(error.payload.run);
        }
      }
      notify(error.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function removeRun({ deleteLocalFiles = false } = {}) {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      const nextRuns = runs.filter((item) => item.id !== deleteTarget.id);
      setRuns(nextRuns);
      setSelectedRun(nextRuns[0] || null);
      setDeleteTarget(null);
      notify("音频转写记录已删除");
    } catch (error) {
      notify(error.message);
      throw error;
    }
  }

  return <div className="audio-tool-layout video-business-workspace">
    <aside className="audio-input-panel">
      <VideoWorkspaceHeading intro icon={AudioLines} title="音频转文字" description="上传音频或视频，识别语音并导出文字"/>
      <nav className="text-input-stage-tabs" aria-label="音频识别配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => setInputStage("basic")}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => setInputStage("advanced")}><span>2</span>高级参数</button>
      </nav>
      <div className="audio-input-scroll">
        {inputStage === "basic" ? <div className="text-stage-content">
          <section className="audio-input-card audio-mode-card">
            <InputCardHeading icon={AudioLines} title="识别模式"/>
            <RecognitionModeMenu model={model} onSelect={(item) => { setModel(item.id === "smart" ? selectSmartAudioModel() : item.model); setMode(item.inputMode); setModelGroup(item.id === "complex" ? "enhanced" : "long"); }}/>
          </section>
          {!isRealtime ? <section className="audio-input-card">
            <InputCardHeading icon={Paperclip} title="识别素材"/>
            {!file ? <button type="button" className={`audio-dropzone ${dragging ? "dragging" : ""}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
              <UploadCloud/><b>拖入文件或点击选择</b><small>{mode === "audio" ? "MP3 / WAV / M4A / FLAC / OGG" : "音频或 MP4 / WebM"} · {Math.round(uploadMaxBytes / 1024 / 1024)}MB / {formatLimit(uploadMaxDuration)}</small>
            </button> : <article className={`audio-source-file ${fileIssue ? "invalid" : ""}`}>
              <span>{file.type.startsWith("video/") ? <FileVideo/> : <FileAudio/>}</span><div><b>{file.name}</b><small>{formatDuration(durationMs)} · {formatBytes(file.size)} · {file.type || "未知格式"}</small></div><button type="button" aria-label="移除识别素材" onClick={() => { fileReadVersion.current += 1; setReadingMedia(false); setFile(null); setDurationMs(null); }}><X/></button>
            </article>}
            {fileIssue && <p className="audio-file-issue"><CircleHelp/>{fileIssue}</p>}
            <input ref={inputRef} className="sr-only" type="file" accept={mode === "audio" ? "audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aac" : "audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.flac,.ogg,.aac,.mp4,.webm"} onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/>
          </section> : <section className="audio-input-card audio-realtime-card">
            <InputCardHeading icon={Radio} title="实时听写" meta={<i className={realtimeSession ? "recording" : ""}>{realtimeSession ? "录音中" : "等待开始"}</i>}/>
            <div className="audio-realtime-visual"><span><Mic2/></span><b>{realtimeSession ? `${String(Math.floor(realtimeSeconds / 60)).padStart(2, "0")}:${String(realtimeSeconds % 60).padStart(2, "0")}` : "麦克风实时输入"}</b><small>16 kHz · 单声道 · 服务端自动断句</small></div>
            <div className="audio-realtime-live">{realtimeTranscript || (realtimeSession ? "正在聆听，识别文字会实时显示在这里…" : "开始后，临时结果与最终断句会同步显示。")}</div>
          </section>}
        </div> : <div className="text-stage-content">
          <section className="audio-input-card audio-model-card">
            <InputCardHeading icon={Mic2} title="识别模型"/>
            <ModelMenu groups={template.tool.modelGroups} groupId={modelGroup} setGroupId={setModelGroup} model={model} setModel={setModel} open={modelMenuOpen} setOpen={setModelMenuOpen} rootRef={modelRoot} readOnly={currentUser?.role !== "admin"}/>
          </section>
        </div>}
      </div>
      <footer className="video-submit-footer video-generation-submit">
        <button type="button" className="video-generation-primary" disabled={submitting || readingMedia || (!isRealtime && (!file || Boolean(fileIssue) || !acceptsFile))} onClick={submit}>{submitting ? <LoaderCircle className="rotating"/> : isRealtime ? <Radio/> : <Zap/>}<span>{submitting ? (isRealtime ? "正在处理实时会话" : "正在生成") : isRealtime ? (realtimeSession ? "结束并保存实时听写" : "开始实时听写") : "开始生成"}</span></button>
        <p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{!submitting && !readingMedia && (isRealtime || (file && !fileIssue && acceptsFile)) && <><span aria-hidden="true">·</span><CreditCost action={isRealtime ? "model.audio.realtime.start" : "model.audio.transcribe"} details={{ model, durationMs: isRealtime ? realtimeSeconds * 1000 : durationMs }} minimum={isRealtime && !realtimeSession}/></>}</p>
      </footer>
    </aside>

    <section className="audio-result-panel">
      <header className="video-workspace-result-header"><VideoWorkspaceHeading icon={AudioLines} title="音频识别结果" description="查看转写文字与原始素材"/><div className="audio-result-actions"><RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser} disabled={submitting}/><small>{runs.length} 条共享记录</small><button type="button" disabled={!selectedRun} onClick={() => setDeleteTarget(selectedRun)}><Trash2/>删除记录</button></div></header>
      {runs.length > 0 && <div className="audio-history-strip"><span><Clock3/>识别记录</span><div>{runs.map((run) => <button type="button" className={selectedRun?.id === run.id ? "active" : ""} key={run.id} onClick={() => setSelectedRun(run)}><b>{run.sourceName}</b><small>{run.recordVisibility === "internal" ? "流程内部 · " : ""}{run.ownerDisplayName ? `${run.ownerDisplayName} · ` : ""}{run.model} · {formatDate(run.createdAt)}</small></button>)}</div></div>}
      <div className="audio-result-scroll">
        {selectedRun ? <article className={`audio-transcript-result ${audioResultStatus(selectedRun)}`}>
          <header><div className="audio-result-summary"><span>{audioResultStatus(selectedRun) === "completed" ? <CircleCheck/> : ["queued", "running", "unknown"].includes(selectedRun.taskStatus) ? <LoaderCircle className="rotating"/> : <CircleHelp/>}</span><p><b>{statusLabel(audioResultStatus(selectedRun))}</b><small className="audio-result-source"><span title={selectedRun.sourceName}>{selectedRun.sourceName}</span><span>· {formatDuration(selectedRun.sourceDurationMs)}</span></small></p></div>{selectedRun.transcriptText && <TranscriptActions run={selectedRun} notify={notify}/>}</header>
          {selectedRun.sourceArchived && <section className="audio-original-preview">
            {mediaPreviewUrl ? (selectedRun.sourceMimeType?.startsWith("video/") ? <video controls preload="metadata" src={mediaPreviewUrl}/> : <audio controls preload="metadata" src={mediaPreviewUrl}/>) : <div><LoaderCircle className={mediaPreviewError ? "" : "rotating"}/><span>{mediaPreviewError || "正在载入本地原文件…"}</span></div>}
          </section>}
          {audioResultStatus(selectedRun) === "completed" ? <TranscriptReader notify={notify} key={selectedRun.id} text={selectedRun.transcriptText || EMPTY_AUDIO_TRANSCRIPT}/> : ["queued", "running", "unknown"].includes(selectedRun.taskStatus) ? <div className="audio-pending-copy"><LoaderCircle className="rotating"/><div><b>{refreshErrors[selectedRun.id] ? "暂时无法查询百炼状态" : selectedRun.taskStatus === "queued" ? "任务已进入百炼队列" : selectedRun.taskStatus === "unknown" ? "上游状态暂时无法确认" : "模型正在处理长音频"}</b><p>{refreshErrors[selectedRun.id] || "可以离开本工具，记录会保存在本地并在返回后继续更新。"}</p></div></div> : <div className="audio-error-copy"><CircleHelp/><div><b>{selectedRun.errorCode || "识别未完成"}</b><p>{selectedRun.errorMessage || "请检查服务商模型、文件格式和接口兼容性。"}</p></div></div>}
          <div className="audio-run-metrics"><span><Mic2/><b>{selectedRun.model}</b><small>识别模型</small></span><span><Gauge/><b>{selectedRun.latencyMs ? `${selectedRun.latencyMs} ms` : "—"}</b><small>接口耗时</small></span><span><Database/><b>{selectedRun.sourceArchived ? "已归档" : "未归档"}</b><small>本地源文件</small></span></div>
          {selectedRun.segments?.length > 0 && <section className="audio-segments"><h3>时间片段</h3>{selectedRun.segments.map((segment, index) => <p key={`${segment.start || 0}-${index}`}><time>{formatTimestamp(segment.start)} – {formatTimestamp(segment.end)}</time><span>{segment.text || ""}</span></p>)}</section>}
        </article> : <div className="audio-empty-state"><span><AudioLines/></span><h3>上传音频开始识别</h3><p>左侧选择模式、提交音频，并在高级参数中选择当前服务商的 ASR 模型。识别文字和运行数据会保存在本机。</p><div><span><FileAudio/>音频文件</span><span><FileVideo/>视频音轨</span><span><Database/>SQLite 记录</span></div></div>}
      </div>
      <footer className="audio-result-footer"><span><Database/>SQLite 已持久化 · audio_transcription_runs</span><b>{realtimeSession ? "Live · 16 kHz" : selectedRun ? `${statusLabel(audioResultStatus(selectedRun))} · ${formatBytes(selectedRun.sourceByteSize)}` : "等待识别"}</b></footer>
    </section>
    <RecordDeleteDialog open={Boolean(deleteTarget)} type="audio_transcription_run" recordId={deleteTarget?.id} title={deleteTarget?.sourceName} onClose={() => setDeleteTarget(null)} onConfirm={removeRun}/>
  </div>;
}
