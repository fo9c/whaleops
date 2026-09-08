import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Check, Clipboard, FileVideo2, LoaderCircle, ScanLine, Upload, Video, X } from "lucide-react";
import { apiRequest, getProvider, uploadBinary } from "./api.js";
import { normalizeTranscriptSegments } from "./video-breakdown-asr.js";
import { alignTranscriptToShots, detectShotBoundaries, formatShotTimeline, selectTimelineAsrModel, shotScanRate } from "./shot-timeline.js";
import "./shot-timeline.css";

const MAX_BYTES = 150 * 1024 * 1024;

function waitForSeek(video, time) {
  const duration = Math.max(.1, Number(video.duration) || .1);
  const target = Math.max(0, Math.min(duration - .03, time));
  if (video.readyState >= 2 && Math.abs(video.currentTime - target) < .025) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("视频解码超时")), 8000);
    const finish = error => {
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      error ? reject(error) : resolve();
    };
    const onSeeked = () => finish();
    const onError = () => finish(new Error("无法解码这个视频"));
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = target;
  });
}

function signature(context, width, height) {
  const pixels = context.getImageData(0, 0, width, height).data;
  const result = [];
  const columns = 20;
  const rows = 12;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = Math.min(width - 1, Math.floor((column + .5) * width / columns));
      const y = Math.min(height - 1, Math.floor((row + .5) * height / rows));
      const offset = (y * width + x) * 4;
      result.push(pixels[offset] / 255, pixels[offset + 1] / 255, pixels[offset + 2] / 255);
    }
  }
  return result;
}

function difference(left, right) {
  if (!left?.length || left.length !== right?.length) return 0;
  return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0) / left.length;
}

async function scanEveryShot(video, duration, progress, valid) {
  const rate = shotScanRate(duration);
  const sampleCount = Math.max(2, Math.ceil(duration * rate) + 1);
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = Math.max(108, Math.round(240 * video.videoHeight / Math.max(1, video.videoWidth)));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前环境无法读取视频画面");
  const samples = [];
  let previous = null;
  video.pause();
  for (let index = 0; index < sampleCount; index += 1) {
    if (!valid()) throw new Error("识别已取消");
    const time = Math.min(Math.max(0, duration - .03), index / rate);
    await waitForSeek(video, time);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const current = signature(context, canvas.width, canvas.height);
    samples.push({ time, difference: previous ? difference(previous, current) : 0 });
    previous = current;
    progress(Math.round((index + 1) / sampleCount * 100));
  }
  return { boundaries: detectShotBoundaries(samples, duration), rate };
}

async function waitForTranscript(run, valid) {
  let current = run;
  for (let attempt = 0; ["queued", "running"].includes(current?.taskStatus) && attempt < 240; attempt += 1) {
    await new Promise(resolve => window.setTimeout(resolve, 3000));
    if (!valid()) throw new Error("识别已取消");
    const result = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(current.id)}/refresh`, { method: "POST", timeoutMs: 20000 });
    current = result.run;
  }
  if (current?.taskStatus !== "completed") throw new Error(current?.errorMessage || "语音识别未完成");
  return current;
}

export function ShotTimelineWorkspace({ notify, openSettings }) {
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const runToken = useRef(0);
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [provider, setProvider] = useState(null);
  const [asrModel, setAsrModel] = useState("qwen3-asr-flash");
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  const [shots, setShots] = useState([]);
  const [fullTranscript, setFullTranscript] = useState("");
  const [scanRate, setScanRate] = useState(0);
  const [warning, setWarning] = useState("");

  useEffect(() => {
    Promise.all([getProvider(), apiRequest("/api/tool-templates/audio-transcription")]).then(([providerData, template]) => {
      setProvider(providerData);
      const models = template?.tool?.modelGroups?.flatMap(group => group.models || []) || [];
      // The ordinary short-file Qwen ASR endpoint can return a complete text
      // without sentence timestamps.  This workspace needs timestamps as a
      // hard requirement, so prefer the video-capable Filetrans profile.
      const model = selectTimelineAsrModel(models);
      if (model?.id) setAsrModel(model.id);
    }).catch(() => setProvider({ hasApiKey: false }));
  }, []);

  useEffect(() => () => { runToken.current += 1; if (url) URL.revokeObjectURL(url); }, [url]);

  const output = useMemo(() => {
    const timeline = formatShotTimeline(shots);
    if (!fullTranscript || shots.some(shot => shot.text)) return timeline;
    return `完整口播（本次 ASR 未返回句级时间码，暂未强行分配到镜头）\n${fullTranscript}\n\n${timeline}`;
  }, [shots, fullTranscript]);

  const selectFile = next => {
    if (!next) return;
    if (!next.type.startsWith("video/")) return notify?.("请上传视频文件");
    if (next.size > MAX_BYTES) return notify?.("测试版单文件上限为 150MB");
    runToken.current += 1;
    if (url) URL.revokeObjectURL(url);
    setFile(next);
    setUrl(URL.createObjectURL(next));
    setDuration(0);
    setShots([]);
    setFullTranscript("");
    setProgress(0);
    setStatus("idle");
    setWarning("");
  };

  const recognize = async () => {
    if (!file || !duration || !videoRef.current) return;
    const token = runToken.current + 1;
    runToken.current = token;
    const valid = () => runToken.current === token;
    setStatus("scanning");
    setProgress(0);
    setShots([]);
    setFullTranscript("");
    setWarning("");

    const visualPromise = scanEveryShot(videoRef.current, duration, setProgress, valid);
    const speechPromise = provider?.hasApiKey ? uploadBinary("/api/audio/transcriptions", file, {
      "Content-Type": file.type || "application/octet-stream",
      "X-Audio-Model": encodeURIComponent(asrModel),
      "X-Audio-Mode": encodeURIComponent("media"),
      "X-Audio-Name": encodeURIComponent(file.name),
      "X-Audio-Size": String(file.size),
      "X-Audio-Duration-Ms": String(Math.round(duration * 1000)),
      "X-Audio-Parameters": encodeURIComponent(JSON.stringify({ language: "zh" })),
    }).then(result => waitForTranscript(result.run, valid)) : Promise.reject(new Error("未配置 API Key，已只做镜头识别"));

    try {
      const [visual, speech] = await Promise.allSettled([visualPromise, speechPromise]);
      if (!valid()) return;
      if (visual.status === "rejected") throw visual.reason;
      const transcript = speech.status === "fulfilled"
        ? normalizeTranscriptSegments(speech.value.segments, duration)
        : [];
      const transcriptText = speech.status === "fulfilled" ? String(speech.value.transcriptText || "").trim() : "";
      setScanRate(visual.value.rate);
      setShots(alignTranscriptToShots(visual.value.boundaries, transcript));
      setFullTranscript(transcriptText);
      setStatus("completed");
      if (speech.status === "rejected") setWarning(speech.reason?.message || "语音识别未完成");
      else if (transcriptText && !transcript.length) setWarning("本次 ASR 只返回了完整文案，没有句级时间码；已改为优先使用支持时间码的 Filetrans 模型，请重试。");
      else if (!transcriptText) setWarning("语音识别任务完成，但没有返回可用的口播文本。");
      notify?.(`已识别 ${visual.value.boundaries.length - 1} 个镜头段`);
    } catch (error) {
      if (!valid()) return;
      setStatus("failed");
      setWarning(error.message || "镜头识别失败");
    }
  };

  const copy = async () => {
    if (!output) return;
    await navigator.clipboard.writeText(output);
    notify?.("文案时间线已复制");
  };

  return <section className="shot-test-workspace">
    <article className="shot-test-input">
      <header><span><Video/></span><div><h2>视频与镜头检测</h2><p>连续扫描画面边界，与语音识别同时进行</p></div></header>
      <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={event => selectFile(event.target.files?.[0])}/>
      {!file ? <button type="button" className="shot-upload" onClick={() => inputRef.current?.click()}><Upload/><b>上传需要识别的视频</b><small>MP4、MOV、WebM · 最大 150MB</small></button> : <div className="shot-video-card">
        <video ref={videoRef} src={url} controls preload="metadata" onLoadedMetadata={event => setDuration(Number(event.currentTarget.duration) || 0)}/>
        <div><span><FileVideo2/><p><b title={file.name}>{file.name}</b><small>{duration ? `${duration.toFixed(2)} 秒 · ${shotScanRate(duration)} fps 画面扫描` : "正在读取视频"}</small></p></span><button type="button" title="更换视频" onClick={() => inputRef.current?.click()}><X/></button></div>
      </div>}
      <section className="shot-method-card"><b>不是固定间隔切分</b><p>逐次比较相邻画面，用自适应阈值定位切镜；ASR 保留句子时间码，再按重叠时间归入每个镜头。</p></section>
      {!provider?.hasApiKey && <button type="button" className="shot-provider-warning" onClick={openSettings}><AudioLines/><span><b>语音识别未配置</b><small>可先识别镜头；配置 API Key 后同时获取口播文案</small></span></button>}
      <button type="button" className="shot-recognize" disabled={!file || !duration || status === "scanning"} onClick={recognize}>{status === "scanning" ? <LoaderCircle className="shot-spinner"/> : <ScanLine/>}<span><b>{status === "scanning" ? `正在扫描镜头 ${progress}%` : "识别镜头与文案"}</b><small>{status === "scanning" ? "画面分析与语音转写并行处理" : "输出逐镜时间码和对应口播"}</small></span></button>
    </article>

    <article className="shot-test-output">
      <header><div><span><AudioLines/></span><div><h2>文案 - 镜头时间线</h2><p>{shots.length ? `${shots.length} 个镜头 · ${scanRate} fps 扫描` : "等待识别结果"}</p></div></div><button type="button" disabled={!output} onClick={copy}><Clipboard/>复制</button></header>
      {warning && <div className="shot-warning">{warning}</div>}
      <textarea
        aria-label="镜头文案时间线"
        readOnly
        value={output}
        placeholder={status === "scanning"
          ? "正在检测真实切镜点并等待语音识别……"
          : "上传视频并点击“识别镜头与文案”后，这里会输出每个镜头的开始时间、结束时间和对应口播。"}
      />
      <footer><span><Check/>镜头边界来自画面变化，不是平均分段</span><small>渐变、闪光、高速运动或极短镜头仍建议人工复核</small></footer>
    </article>
  </section>;
}
