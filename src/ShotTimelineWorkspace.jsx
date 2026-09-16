import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, AudioLines, Check, ChevronDown, Clipboard, Eye, FileVideo2, Images, Layers3, LoaderCircle, ScanLine, Sparkles, Upload, Video, X } from "lucide-react";
import { apiRequest, getProvider } from "./api.js";
import { estimateCreditCost, useCreditPricing } from "./credit-preview.jsx";
import { formatTimelineTime, selectTimelineAsrModel, shotAnalysisCallCount } from "./shot-timeline.js";
import { recognizeSourceVideo } from "./shot-recognition.js";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import "./shot-timeline.css";

const MAX_BYTES = 150 * 1024 * 1024;

const STEP_LABELS = {
  scanning: "扫描画面变化，定位真实切镜点",
  keyframes: "为每个镜头提取代表画面",
  transcribing: "等待带时间码的语音识别",
  analyzing: "分批识别人、商品、动作、场景与画面文字",
  synthesizing: "合并大片段并生成仿制提示词",
};

function sumCost(pricing, duration, providerCalls) {
  const audio = estimateCreditCost(pricing, "model.audio.transcribe", { durationMs: duration * 1000 }).points;
  const text = estimateCreditCost(pricing, "model.text.generate", {}).points * providerCalls;
  return { audio, text, total: audio + text };
}

export function ShotTimelineWorkspace({ notify, openSettings }) {
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const runToken = useRef(0);
  const runController = useRef(null);
  const pricing = useCreditPricing();
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [provider, setProvider] = useState(null);
  const [asrModel, setAsrModel] = useState("qwen-audio-3.0-asr-flash-filetrans");
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  const [shots, setShots] = useState([]);
  const [fullTranscript, setFullTranscript] = useState("");
  const [scanRate, setScanRate] = useState(0);
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState(null);
  const [prompt, setPrompt] = useState("");
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  useEffect(() => {
    Promise.all([getProvider(), apiRequest("/api/tool-templates/audio-transcription")]).then(([providerData, template]) => {
      setProvider(providerData);
      const models = template?.tool?.modelGroups?.flatMap(group => group.models || []) || [];
      const model = selectTimelineAsrModel(models);
      if (model?.id) setAsrModel(model.id);
    }).catch(() => setProvider({ hasApiKey: false }));
  }, []);

  useEffect(() => () => { runToken.current += 1; runController.current?.abort(); if (url) URL.revokeObjectURL(url); }, [url]);

  const expectedCalls = shotAnalysisCallCount(shots.length || Math.max(1, Math.ceil(duration / 2)));
  const estimatedCost = useMemo(() => sumCost(pricing, duration, expectedCalls), [pricing, duration, expectedCalls]);
  const actualCost = useMemo(() => result ? sumCost(pricing, duration, result.providerCallCount) : null, [pricing, duration, result]);
  const evidenceShots = useMemo(() => {
    const byId = new Map(shots.map(shot => [shot.id, shot]));
    return (result?.analyzedShots || []).map(item => ({ ...item, frame: byId.get(item.id)?.frame || "" }));
  }, [result, shots]);

  const selectFile = next => {
    if (!next) return;
    if (!next.type.startsWith("video/")) return notify?.("请上传视频文件");
    if (next.size > MAX_BYTES) return notify?.("测试版单文件上限为 150MB");
    runToken.current += 1;
    runController.current?.abort();
    if (url) URL.revokeObjectURL(url);
    setFile(next);
    setUrl(URL.createObjectURL(next));
    setDuration(0);
    setDimensions({ width: 0, height: 0 });
    setShots([]);
    setFullTranscript("");
    setProgress(0);
    setStatus("idle");
    setWarning("");
    setResult(null);
    setPrompt("");
  };

  const recognize = async () => {
    if (!file || !duration || !videoRef.current || !provider?.hasApiKey) return;
    const token = runToken.current + 1;
    runToken.current = token;
    runController.current?.abort();
    const controller = new AbortController();
    runController.current = controller;
    const valid = () => runToken.current === token;
    setStatus("scanning");
    setProgress(0);
    setShots([]);
    setFullTranscript("");
    setWarning("");
    setResult(null);
    setPrompt("");

    try {
      const recognized = await recognizeSourceVideo({
        file,
        source: { duration, ...dimensions },
        model: provider.defaultModel,
        asrModel,
        valid,
        signal: controller.signal,
        onProgress: (stage, value) => { if (valid()) { setStatus(stage); setProgress(value); } },
        onEvidence: evidence => {
          if (!valid()) return;
          setShots(evidence.shots);
          setScanRate(evidence.scanRate);
          if (evidence.transcript !== undefined) setFullTranscript(evidence.transcript);
          if (evidence.warning !== undefined) setWarning(evidence.warning);
        },
      });
      if (!valid()) return;
      const { analysis, shots: aligned } = recognized;
      setResult(analysis);
      setPrompt(analysis.replicaPrompt || "");
      setStatus("completed");
      notify?.(`已识别 ${aligned.length} 个镜头，并合并为 ${analysis.sections?.length || 0} 个大片段`);
    } catch (error) {
      if (!valid()) return;
      setStatus("failed");
      setWarning(error.message || "视频提示词识别失败");
    } finally {
      if (runController.current === controller) runController.current = null;
    }
  };

  const copyPrompt = async () => {
    if (!prompt) return;
    await navigator.clipboard.writeText(prompt);
    notify?.("仿制提示词已复制");
  };

  const busy = !["idle", "completed", "failed"].includes(status);
  return <section className="shot-test-workspace video-business-workspace">
    <div className="shot-test-create-column">
      <VideoWorkspaceHeading as="header" intro icon={Video} title="视频提示词拆解" description="上传原视频，识别镜头与口播并生成提示词"/>
    <article className="shot-test-input">
      <div className="shot-input-scroll">
        <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={event => selectFile(event.target.files?.[0])}/>
        {!file ? <button type="button" className="shot-upload" onClick={() => inputRef.current?.click()}><Upload/><b>上传需要仿制的视频</b><small>MP4、MOV、WebM · 最大 150MB</small></button> : <div className="shot-video-card">
          <video ref={videoRef} src={url} controls preload="metadata" onLoadedMetadata={event => {
            setDuration(Number(event.currentTarget.duration) || 0);
            setDimensions({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight });
          }}/>
          <div><span><FileVideo2/><p><b title={file.name}>{file.name}</b><small>{duration ? `${duration.toFixed(2)} 秒 · ${dimensions.width}×${dimensions.height}` : "正在读取视频"}</small></p></span><button type="button" title="更换视频" onClick={() => inputRef.current?.click()}><X/></button></div>
        </div>}

        <section className="shot-pipeline-card">
          <header><b>识别链路</b><small>不是平均切分</small></header>
          {[
            ["scanning", "真实镜头检测", "逐次比较相邻画面变化"],
            ["keyframes", "逐镜关键帧", "每个镜头至少提取 1 张代表画面"],
            ["transcribing", "时间码语音", "保留原话，不平均分配无时间码全文"],
            ["analyzing", "视觉与 OCR", "人物、商品、动作、场景、构图、字幕"],
            ["synthesizing", "大片段提示词", "按语义合并为 3–5 个主要片段"],
          ].map(([key, title, detail], index) => {
            const order = ["scanning", "keyframes", "transcribing", "analyzing", "synthesizing", "completed"];
            const done = order.indexOf(status) > order.indexOf(key);
            const active = status === key;
            return <div className={active ? "active" : done ? "done" : ""} key={key}><i>{done ? <Check/> : active ? <LoaderCircle className="shot-spinner"/> : index + 1}</i><span><b>{title}</b><small>{active ? `${detail} · ${progress}%` : detail}</small></span></div>;
          })}
        </section>

        {!provider?.hasApiKey && <button type="button" className="shot-provider-warning" onClick={openSettings}><AudioLines/><span><b>需要先配置模型服务</b><small>该功能会真实调用 ASR 与多模态文本模型</small></span></button>}
        {warning && <div className="shot-warning"><AlertTriangle/>{warning}</div>}
      </div>
      <div className="shot-submit-area">
        <div><span>本次预计</span><b>{estimatedCost.total.toFixed(2)} 积分</b><small>{shots.length ? `${shots.length} 帧 · ${expectedCalls} 次模型调用` : "镜头检测后按实际帧数结算"}</small></div>
        <button type="button" className="shot-recognize" disabled={!file || !duration || busy || !provider?.hasApiKey} onClick={recognize}>{busy ? <LoaderCircle className="shot-spinner"/> : <ScanLine/>}<span><b>{busy ? STEP_LABELS[status] || "正在识别" : result ? "重新识别" : "识别并生成提示词"}</b><small>{busy ? "请保持当前页面打开" : "真实模型调用，会消耗积分"}</small></span></button>
      </div>
    </article>
    </div>

    <article className="shot-test-output">
      <header><div><span><Sparkles/></span><div><h2>仿制提示词</h2><p>{result ? `${result.frameCount} 个镜头证据 · ${result.sections.length} 个大片段` : "等待完整识别结果"}</p></div></div><button type="button" disabled={!prompt} onClick={copyPrompt}><Clipboard/>复制完整提示词</button></header>
      <div className="shot-result-scroll">
        {!result ? <div className="shot-empty"><span><Images/></span><h3>{busy ? STEP_LABELS[status] : status === "failed" ? "本次识别没有完成" : "上传视频后开始识别"}</h3><p>{busy ? "镜头检测与语音识别先并行执行，再逐镜分析画面，最后生成大片段提示词。" : "结果将同时包含原片概括、大片段时间线、逐镜证据和可直接复制的仿制提示词。"}</p></div> : <>
          <section className="shot-summary"><header><Layers3/><b>原片结构</b></header><p>{result.summary || "模型未返回结构概括"}</p></section>
          <section className="shot-sections"><header><div><h3>大片段时间线</h3><p>秒数由系统根据真实镜头边界映射</p></div><span>{result.sections.length} 段</span></header>
            {result.sections.map((section, index) => <article key={section.id}><header><i>{String(index + 1).padStart(2, "0")}</i><div><b>{section.title}</b><small>{formatTimelineTime(section.start)} — {formatTimelineTime(section.end)} · {section.shotIds.length} 个镜头</small></div></header><dl><div><dt>画面与动作</dt><dd>{section.visual || "未得到可靠画面描述"}</dd></div><div><dt>原始口播</dt><dd>{section.spokenText || "此片段没有可对齐的口播证据"}</dd></div>{section.onScreenText?.length > 0 && <div><dt>画面文字</dt><dd>{section.onScreenText.join(" ｜ ")}</dd></div>}<div><dt>分段提示词</dt><dd>{section.prompt || "—"}</dd></div></dl></article>)}
          </section>
          <section className="shot-prompt-card"><header><div><h3>完整仿制提示词</h3><p>按原视频时间轴生成，可直接修改和复制</p></div><button type="button" onClick={copyPrompt}><Clipboard/>复制</button></header><textarea aria-label="完整仿制提示词" value={prompt} onChange={event => setPrompt(event.target.value)}/>{result.negativePrompt?.length > 0 && <div className="shot-negative"><b>禁止项</b><p>{result.negativePrompt.join("；")}</p></div>}</section>
          {(warning || result.evidenceWarnings?.length > 0) && <section className="shot-evidence-warning"><AlertTriangle/><div><b>证据边界</b>{warning && <p>{warning}</p>}{result.evidenceWarnings?.map((item, index) => <p key={index}>{item}</p>)}</div></section>}
          <section className="shot-evidence"><button type="button" onClick={() => setEvidenceOpen(value => !value)}><span><Eye/>逐镜证据 <small>{evidenceShots.length} 个</small></span><ChevronDown className={evidenceOpen ? "open" : ""}/></button>{evidenceOpen && <div className="shot-evidence-grid">{evidenceShots.map(shot => <article key={shot.id}>{shot.frame && <img src={shot.frame} alt={`镜头 ${shot.id} 代表画面`}/>}<div><header><b>{shot.id.replace("shot-", "镜头 ")}</b><small>{formatTimelineTime(shot.start)} — {formatTimelineTime(shot.end)}</small></header><p>{[shot.subject, shot.scene, shot.action].filter(Boolean).join("；") || "视觉证据不足"}</p>{shot.transcript && <q>{shot.transcript}</q>}{shot.onScreenText?.length > 0 && <em>OCR：{shot.onScreenText.join(" ｜ ")}</em>}</div></article>)}</div>}</section>
          <section className="shot-cost-card"><header><b>本次识别成本</b><strong>{actualCost?.total.toFixed(2)} 积分 ≈ ¥{actualCost?.total.toFixed(2)}</strong></header><div><span>语音识别</span><b>{actualCost?.audio.toFixed(2)} 积分</b><small>{duration.toFixed(1)} 秒，按后端最低计费单位</small></div><div><span>视觉分析与合成</span><b>{actualCost?.text.toFixed(2)} 积分</b><small>{result.providerCallCount - 1} 批视觉分析 + 1 次大片段合成</small></div><footer>1 积分 = 1 元；实际扣费以后端当前计价规则和已发起调用为准。</footer></section>
        </>}
      </div>
    </article>
  </section>;
}
