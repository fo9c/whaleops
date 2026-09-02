import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines, Check, ChevronDown, CircleCheck, CircleHelp, Clock3, Copy,
  Database, FileAudio, FileVideo, Gauge, Languages, LoaderCircle, Mic2,
  Paperclip, Radio, Settings2, Trash2, UploadCloud, X, Zap,
} from "lucide-react";
import { apiRequest, getProvider, uploadBinary } from "./api.js";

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
      models: [{ id: "qwen3-asr-flash", name: "多语种高性价比", badge: "推荐", description: "多语种识别质量、速度与成本均衡", fileCompatible: true }],
    }],
  },
};

function formatBytes(value) {
  if (!value) return "0 KB";
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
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

function ModelMenu({ groups, groupId, setGroupId, model, setModel, open, setOpen, rootRef }) {
  const selected = groups.flatMap((group) => group.models).find((item) => item.id === model) || groups[0]?.models[0];
  const activeGroup = groups.find((group) => group.id === groupId) || groups[0];
  return <div className="audio-model-selector" ref={rootRef}>
    <button type="button" className="audio-model-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span><b>{selected?.name || "选择识别模型"}{selected?.badge && <em>{selected.badge}</em>}</b><small>{selected?.id || "暂无可用模型"}</small></span><ChevronDown/>
    </button>
    {open && <div className="audio-model-menu" role="menu" aria-label="选择语音识别模型">
      <div className="audio-model-groups" role="tablist">
        {groups.map((group) => <button type="button" role="tab" aria-selected={activeGroup?.id === group.id} className={activeGroup?.id === group.id ? "active" : ""} key={group.id} onClick={() => setGroupId(group.id)}>{group.label}<small>{group.models.length}</small></button>)}
      </div>
      <div className="audio-model-options">
        {(activeGroup?.models || []).map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => { setModel(item.id); setOpen(false); }}>
          <span><b>{item.name}<em>{item.badge}</em></b><small>{item.description}</small><code>{item.id}</code></span>{model === item.id && <Check/>}
        </button>)}
      </div>
      {activeGroup?.id === "realtime" && <p className="audio-realtime-note"><Radio/>实时型号采用独立会话协议，已单独归类；普通文件不会错误发送到实时接口。</p>}
      {activeGroup?.id === "long" && <p className="audio-realtime-note"><Clock3/>长音频型号采用提交与轮询协议，已保留为独立模板入口，不会误发到短音频接口。</p>}
      {activeGroup?.id === "enhanced" && <p className="audio-realtime-note"><AudioLines/>复杂音频型号需要 DashScope 专用请求模板，不会套用当前 Qwen3-ASR 的兼容协议。</p>}
    </div>}
  </div>;
}

function ProviderField({ field, value, onChange }) {
  if (field.type === "select") return <label className="audio-provider-field"><span><b>{field.label}</b><small>{field.hint}</small></span><div><select value={value} onChange={(event) => onChange(event.target.value)}>{field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown/></div></label>;
  if (field.type === "textarea") return <label className="audio-provider-field full"><span><b>{field.label}</b><small>{field.hint}</small></span><textarea value={value} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} placeholder="不填写则不发送"/></label>;
  return <label className="audio-provider-field"><span><b>{field.label}</b><small>{field.hint}</small></span><input type="number" value={value} min={field.min} max={field.max} step={field.step} onChange={(event) => onChange(event.target.value)} placeholder="不发送"/></label>;
}

export function AudioTranscriptionWorkspace({ notify, openSettings }) {
  const [inputStage, setInputStage] = useState("basic");
  const [template, setTemplate] = useState(FALLBACK_TEMPLATE);
  const [provider, setProvider] = useState(null);
  const [mode, setMode] = useState("audio");
  const [file, setFile] = useState(null);
  const [durationMs, setDurationMs] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [model, setModel] = useState("qwen3-asr-flash");
  const [modelGroup, setModelGroup] = useState("recommended");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [advancedValues, setAdvancedValues] = useState({});
  const [runs, setRuns] = useState([]);
  const [selectedRun, setSelectedRun] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef(null);
  const modelRoot = useRef(null);

  const allModels = useMemo(() => template.tool.modelGroups.flatMap((group) => group.models), [template]);
  const selectedModel = allModels.find((item) => item.id === model);
  const fileCompatible = selectedModel?.fileCompatible !== false;

  useEffect(() => {
    Promise.all([
      getProvider(),
      apiRequest("/api/tool-templates/audio-transcription"),
      apiRequest("/api/audio-transcription-runs?ownerUserId=me").catch(() => ({ runs: [] })),
    ]).then(([providerData, templateData, history]) => {
      const nextTemplate = templateData?.tool ? templateData : FALLBACK_TEMPLATE;
      setProvider(providerData);
      setTemplate(nextTemplate);
      setAdvancedValues(initialFieldValues(nextTemplate.tool.advancedFields));
      const preferred = nextTemplate.tool.modelGroups.flatMap((group) => group.models).find((item) => item.fileCompatible !== false);
      if (preferred) setModel(preferred.id);
      setRuns(history.runs || []);
      setSelectedRun(history.runs?.[0] || null);
    }).catch((error) => notify(`音频工具初始化失败：${error.message}`));
  }, []);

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

  async function chooseFile(nextFile) {
    if (!nextFile) return;
    const extension = nextFile.name.split(".").pop()?.toLowerCase() || "";
    if (!template.tool.acceptedExtensions.includes(extension)) return notify(`暂不支持 .${extension || "未知"} 文件`);
    if (nextFile.size > template.tool.maxBytes) return notify(`文件不能超过 ${Math.round(template.tool.maxBytes / 1024 / 1024)}MB`);
    if (mode === "audio" && nextFile.type.startsWith("video/")) return notify("音频转写模式只接收音频；请切换到音视频转写");
    setFile(nextFile);
    setDurationMs(await readMediaDuration(nextFile));
  }

  async function submit() {
    if (!file || submitting) return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }
    if (!fileCompatible) {
      notify("该型号属于实时会话模型，请切回推荐或文件识别模型");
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
      });
      setRuns((items) => [result.run, ...items.filter((item) => item.id !== result.run.id)]);
      setSelectedRun(result.run);
      notify("音频识别完成，结果与运行数据已保存");
    } catch (error) {
      if (error.payload?.run) {
        setRuns((items) => [error.payload.run, ...items.filter((item) => item.id !== error.payload.run.id)]);
        setSelectedRun(error.payload.run);
      }
      notify(error.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function removeRun() {
    if (!selectedRun) return;
    if (!window.confirm(`确定删除“${selectedRun.sourceName}”的转写记录吗？\n本地归档的源文件也会删除。`)) return;
    try {
      await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(selectedRun.id)}`, { method: "DELETE" });
      const nextRuns = runs.filter((item) => item.id !== selectedRun.id);
      setRuns(nextRuns);
      setSelectedRun(nextRuns[0] || null);
      notify("音频转写记录已删除");
    } catch (error) {
      notify(error.message);
    }
  }

  return <div className="audio-tool-layout">
    <aside className="audio-input-panel">
      <nav className="text-input-stage-tabs" aria-label="音频识别配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => setInputStage("basic")}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => setInputStage("advanced")}><span>2</span>高级参数</button>
      </nav>
      <div className="audio-input-scroll">
        {inputStage === "basic" ? <div className="text-stage-content">
          <section className="audio-input-card">
            <header><span><AudioLines/></span><b>识别模式</b></header>
            <div className="audio-mode-grid">
              {template.tool.modes.map((item) => <button type="button" className={mode === item.id ? "active" : ""} key={item.id} onClick={() => { setMode(item.id); if (item.id === "audio" && file?.type.startsWith("video/")) { setFile(null); setDurationMs(null); } }}>
                {item.id === "audio" ? <FileAudio/> : <FileVideo/>}<span><b>{item.label}</b><small>{item.description}</small></span>{mode === item.id && <Check/>}
              </button>)}
            </div>
          </section>
          <section className="audio-input-card">
            <header><span><Paperclip/></span><b>识别素材</b></header>
            {!file ? <button type="button" className={`audio-dropzone ${dragging ? "dragging" : ""}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
              <UploadCloud/><b>拖入文件或点击选择</b><small>{mode === "audio" ? "MP3 / WAV / M4A / FLAC / OGG" : "音频或 MP4 / WebM"} · 最大 {Math.round(template.tool.maxBytes / 1024 / 1024)}MB</small>
            </button> : <article className="audio-source-file">
              <span>{file.type.startsWith("video/") ? <FileVideo/> : <FileAudio/>}</span><div><b>{file.name}</b><small>{formatDuration(durationMs)} · {formatBytes(file.size)} · {file.type || "未知格式"}</small></div><button type="button" aria-label="移除识别素材" onClick={() => { setFile(null); setDurationMs(null); }}><X/></button>
            </article>}
            <input ref={inputRef} className="sr-only" type="file" accept={mode === "audio" ? "audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aac" : "audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.flac,.ogg,.aac,.mp4,.webm"} onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/>
          </section>
        </div> : <div className="text-stage-content">
          <section className="audio-input-card audio-model-card">
            <header><span><Mic2/></span><b>识别模型</b></header>
            <ModelMenu groups={template.tool.modelGroups} groupId={modelGroup} setGroupId={setModelGroup} model={model} setModel={setModel} open={modelMenuOpen} setOpen={setModelMenuOpen} rootRef={modelRoot}/>
            <div className="audio-model-meta"><span><Database/>{template.provider.label}</span><span className={fileCompatible ? "ready" : "realtime"}>{fileCompatible ? <CircleCheck/> : <Radio/>}{fileCompatible ? "当前文件接口可用" : "需要专用协议"}</span></div>
          </section>
          <section className="audio-input-card">
            <header><span><Settings2/></span><b>{template.provider.label}参数</b></header>
            <div className="audio-provider-fields">
              {template.tool.advancedFields.map((field) => <ProviderField key={field.key} field={field} value={advancedValues[field.key] ?? field.defaultValue ?? ""} onChange={(value) => setAdvancedValues((current) => ({ ...current, [field.key]: value }))}/>)}
            </div>
          </section>
          <section className="audio-input-card audio-adapter-card">
            <header><span><Languages/></span><b>服务商适配</b></header>
            <p><b>{template.provider.description}</b><span>当前页面只提交这家服务商模板声明支持的字段。以后切换服务商时加载对应模板，通用素材、结果和历史结构保持不变。</span></p>
          </section>
        </div>}
      </div>
      <footer className="audio-submit-footer">
        <button type="button" disabled={!file || submitting || !fileCompatible} onClick={submit}>{submitting ? <LoaderCircle className="rotating"/> : <Zap/>}<span>{submitting ? "正在上传并识别" : fileCompatible ? "开始音频识别" : "该型号需专用协议"}</span></button>
        <small><i className={provider?.hasApiKey ? "connected" : ""}/>{provider?.hasApiKey ? `${template.provider.label} · ${model}` : "服务商尚未配置"}</small>
      </footer>
    </aside>

    <section className="audio-result-panel">
      <header className="audio-result-head"><div><h2>音频识别结果</h2><small>{runs.length} 条本地记录</small></div><button type="button" disabled={!selectedRun} onClick={removeRun}><Trash2/>删除记录</button></header>
      {runs.length > 0 && <div className="audio-history-strip"><span><Clock3/>识别记录</span><div>{runs.slice(0, 8).map((run) => <button type="button" className={selectedRun?.id === run.id ? "active" : ""} key={run.id} onClick={() => setSelectedRun(run)}><b>{run.sourceName}</b><small>{run.model} · {formatDate(run.createdAt)}</small></button>)}</div></div>}
      <div className="audio-result-scroll">
        {submitting ? <div className="audio-processing"><span><LoaderCircle className="rotating"/></span><h3>正在识别音频</h3><p>本地文件正在流式上传到后端，后端会按当前服务商模板调用真实识别接口。</p></div> : selectedRun ? <article className={`audio-transcript-result ${selectedRun.taskStatus}`}>
          <header><div><span>{selectedRun.taskStatus === "completed" ? <CircleCheck/> : <CircleHelp/>}</span><p><b>{selectedRun.taskStatus === "completed" ? "识别完成" : "识别失败"}</b><small>{selectedRun.sourceName} · {formatDuration(selectedRun.sourceDurationMs)}</small></p></div>{selectedRun.transcriptText && <button type="button" onClick={() => { navigator.clipboard.writeText(selectedRun.transcriptText); notify("识别文本已复制"); }}><Copy/>复制文本</button>}</header>
          {selectedRun.taskStatus === "completed" ? <div className="audio-transcript-copy">{selectedRun.transcriptText || "模型返回成功，但没有可显示的转写正文。"}</div> : <div className="audio-error-copy"><CircleHelp/><div><b>{selectedRun.errorCode || "识别未完成"}</b><p>{selectedRun.errorMessage || "请检查服务商模型、文件格式和接口兼容性。"}</p></div></div>}
          <div className="audio-run-metrics"><span><Mic2/><b>{selectedRun.model}</b><small>识别模型</small></span><span><Gauge/><b>{selectedRun.latencyMs ? `${selectedRun.latencyMs} ms` : "—"}</b><small>接口耗时</small></span><span><Database/><b>{selectedRun.sourceArchived ? "已归档" : "未归档"}</b><small>本地源文件</small></span></div>
          {selectedRun.segments?.length > 0 && <section className="audio-segments"><h3>时间片段</h3>{selectedRun.segments.map((segment, index) => <p key={`${segment.start || 0}-${index}`}><time>{segment.start ?? "—"} – {segment.end ?? "—"}</time><span>{segment.text || ""}</span></p>)}</section>}
        </article> : <div className="audio-empty-state"><span><AudioLines/></span><h3>上传音频开始识别</h3><p>左侧选择模式、提交音频，并在高级参数中选择当前服务商的 ASR 模型。识别文字和运行数据会保存在本机。</p><div><span><FileAudio/>音频文件</span><span><FileVideo/>视频音轨</span><span><Database/>SQLite 记录</span></div></div>}
      </div>
      <footer className="audio-result-footer"><span><Database/>SQLite 已持久化 · audio_transcription_runs</span><b>{selectedRun ? `${selectedRun.taskStatus === "completed" ? "Completed" : "Failed"} · ${formatBytes(selectedRun.sourceByteSize)}` : "等待识别"}</b></footer>
    </section>
  </div>;
}
