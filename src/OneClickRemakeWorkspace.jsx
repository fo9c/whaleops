import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check, CheckCircle2, ChevronDown, CircleAlert, Clock3, Copy, Film, Image,
  LoaderCircle, RefreshCw, Sparkles, Trash2, UploadCloud, UserRound, Video, WandSparkles,
} from "lucide-react";
import {
  apiRequest, apiUrl, createClientId, deleteLongVideoProject, fetchAuthenticatedMedia,
  getLongVideoProjects, saveLongVideoProject, updateLongVideoProject,
  uploadBinary, uploadLongVideoProjectMedia,
} from "./api.js";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import "./one-click-remake.css";

const WORKFLOW_TYPE = "one-click-remake";
const REPLACEMENT_TYPES = [
  { id: "person", label: "人物 / 模特", icon: UserRound, hint: "替换人物身份、服装和整体形象" },
  { id: "product", label: "产品", icon: Image, hint: "替换商品外观、材质和品牌特征" },
  { id: "scene", label: "场景", icon: Film, hint: "替换空间、环境、光线和氛围" },
];
const MODE_OPTIONS = [
  { id: "keep", label: "不替换" },
  { id: "upload", label: "上传素材" },
  { id: "random", label: "随机重设计" },
];
const RATIO_OPTIONS = [
  { id: "adaptive", label: "跟随原片", hint: "按原视频画幅生成" },
  { id: "9:16", label: "竖屏", hint: "手机全屏" },
  { id: "16:9", label: "横屏", hint: "桌面与大屏" },
  { id: "1:1", label: "方形", hint: "商品与信息流" },
];

function normalizeProject(value = {}) {
  return {
    ...value,
    id: String(value.id || createClientId()),
    workflowType: WORKFLOW_TYPE,
    title: String(value.title || value.source?.name || "一键做同款").replace(/\.[^.]+$/, ""),
    status: String(value.status || "draft"),
    createdAt: value.createdAt || new Date().toISOString(),
    updatedAt: value.updatedAt || value.createdAt || new Date().toISOString(),
    source: value.source || null,
    materials: Array.isArray(value.materials) ? value.materials : [],
    keyframeIds: Array.isArray(value.keyframeIds) ? value.keyframeIds : [],
    replacementModes: { person: "keep", product: "keep", scene: "keep", ...(value.replacementModes || {}) },
    replacementMaterialIds: { ...(value.replacementMaterialIds || {}) },
    productBrief: String(value.productBrief || ""),
    transcript: String(value.transcript || ""),
    copyText: String(value.copyText || ""),
    settings: { ratio: "adaptive", quality: "720P", audio: true, ...(value.settings || {}) },
    analysis: value.analysis || null,
    videoRunId: value.videoRunId || null,
    videoTaskId: value.videoTaskId || null,
    videoUrl: value.videoUrl || null,
    errorMessage: String(value.errorMessage || ""),
  };
}

function projectPayload(project) {
  const replacer = (key, value) => ["previewUrl", "file", "dataUrl"].includes(key) ? undefined : value;
  return JSON.parse(JSON.stringify(project, replacer));
}

function formatDate(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? "刚刚" : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0);
  return `${seconds.toFixed(seconds % 1 ? 1 : 0)} 秒`;
}

function readVideo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const cleanup = () => { URL.revokeObjectURL(url); video.removeAttribute("src"); video.load(); };
    const timer = window.setTimeout(() => { cleanup(); reject(new Error("读取视频信息超时")); }, 10_000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const result = { duration: Number(video.duration) || 0, width: video.videoWidth || 0, height: video.videoHeight || 0 };
      cleanup();
      resolve(result);
    };
    video.onerror = () => { window.clearTimeout(timer); cleanup(); reject(new Error("无法读取该视频")); };
    video.src = url;
  });
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("关键帧生成失败")), "image/jpeg", 0.84));
}

async function extractKeyframes(file, metadata, count = 5) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  await new Promise((resolve, reject) => {
    video.onloadeddata = resolve;
    video.onerror = () => reject(new Error("无法读取视频画面"));
  });
  const duration = metadata.duration;
  const times = Array.from({ length: count }, (_, index) => Math.max(0, Math.min(duration - 0.08, duration * ((index + 0.5) / count))));
  const scale = Math.min(1, 720 / Math.max(metadata.width, metadata.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(metadata.width * scale));
  canvas.height = Math.max(2, Math.round(metadata.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  const frames = [];
  try {
    for (let index = 0; index < times.length; index += 1) {
      const time = times[index];
      await new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("关键帧定位超时")), 8_000);
        video.onseeked = () => { window.clearTimeout(timer); resolve(); };
        video.currentTime = time;
      });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas);
      frames.push({ id: `keyframe-${index + 1}`, time: Number(time.toFixed(2)), blob, name: `关键帧-${index + 1}.jpg`, mimeType: "image/jpeg", previewUrl: URL.createObjectURL(blob) });
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
    video.load();
  }
}

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("无法读取参考图像"));
    reader.readAsDataURL(blob);
  });
}

function statusLabel(status) {
  return ({ draft: "准备素材", analyzing: "拆解中", review: "待审核", generating: "生成中", completed: "已完成", failed: "未完成" })[status] || status;
}

function finalPrompt(project) {
  const analysis = project.analysis || {};
  const frames = project.keyframeIds.map((_, index) => `图${index + 1}`).join("、");
  const uploaded = REPLACEMENT_TYPES.filter((item) => project.replacementModes[item.id] === "upload");
  const random = REPLACEMENT_TYPES.filter((item) => project.replacementModes[item.id] === "random");
  const replacementLines = [
    ...uploaded.map((item, index) => `${item.label}使用图${project.keyframeIds.length + index + 1}作为唯一外观参考`),
    ...random.map((item) => `${item.label}根据“${project.productBrief || "用户的新内容方向"}”重新设计，必须明显区别于原片`),
  ];
  const shots = Array.isArray(analysis.shots) ? analysis.shots.map((shot, index) => `${index + 1}. ${shot.start ?? ""}-${shot.end ?? ""}秒：${shot.purpose || "推进内容"}；${shot.visual || shot.action || "保持自然连续"}`).join("\n") : "保持原片的信息顺序、镜头长度和节奏关系。";
  return `【任务】\n根据参考原片的关键帧与拆解结果，生成一条同节奏、不同内容的完整视频。不要逐帧复制原片，也不要继承需要被替换的主体身份。\n\n【原片参考】\n${frames || "关键帧"}仅用于理解原片的镜头顺序、构图、景别、场景功能和节奏，不是人物或商品身份来源。\n原片结构：${analysis.summary || "按已审核的镜头结构执行"}\n\n【替换策略】\n${replacementLines.length ? replacementLines.join("。\n") : "保留原片可见的人物、产品和场景关系，只调整内容表达。"}\n${project.productBrief ? `新内容/产品方向：${project.productBrief}` : ""}\n\n【镜头节奏】\n${shots}\n\n【口播与文字】\n使用以下审核后的文案自然表达，口型、动作和镜头节奏与内容匹配：\n“${project.copyText || project.transcript || "根据画面自然生成匹配内容"}”\n画面中不要复刻原片字幕，不生成乱码或无法确认的品牌文字。\n\n【连续性】\n主体身份、产品结构、服装、色彩和场景风格在全片保持一致。动作自然，镜头衔接顺畅，避免闪烁、变形、身份漂移、多余肢体和突变。\n\n【输出】\n画面比例：${project.settings.ratio === "adaptive" ? "跟随原片" : project.settings.ratio}；画质：${project.settings.quality}；时长：${Math.max(2, Math.min(30, Math.round(project.source?.duration || 10)))}秒；生成同步音频。`;
}

export function OneClickRemakeWorkspace({ notify }) {
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [sourceFile, setSourceFile] = useState(null);
  const [files, setFiles] = useState({});
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [showPrompt, setShowPrompt] = useState(false);
  const sourceInput = useRef(null);
  const fileInputs = useRef({});
  const objectUrls = useRef([]);
  const persistChain = useRef(Promise.resolve());
  const persistSequence = useRef(0);

  useEffect(() => {
    let active = true;
    getLongVideoProjects(100).then((result) => {
      if (!active) return;
      const list = (result.projects || []).filter((item) => item.workflowType === WORKFLOW_TYPE).map(normalizeProject);
      setProjects(list);
      if (list[0]) setProject(list[0]);
    }).catch((error) => notify(`同款记录读取失败：${error.message}`)).finally(() => active && setLoading(false));
    return () => { active = false; objectUrls.current.forEach((url) => URL.revokeObjectURL(url)); };
  }, []);

  async function persist(next, create = false) {
    const sequence = ++persistSequence.current;
    const normalized = normalizeProject({ ...next, updatedAt: new Date().toISOString() });
    setProject(normalized);
    setProjects((items) => [normalized, ...items.filter((item) => item.id !== normalized.id)].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)));
    const request = () => create ? saveLongVideoProject(projectPayload(normalized)) : updateLongVideoProject(normalized.id, projectPayload(normalized));
    const pending = persistChain.current.catch(() => {}).then(request);
    persistChain.current = pending;
    const response = await pending;
    const saved = normalizeProject(response.project || normalized);
    if (sequence === persistSequence.current) {
      setProject(saved);
      setProjects((items) => [saved, ...items.filter((item) => item.id !== saved.id)].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)));
    }
    return saved;
  }

  async function mediaBlob(item) {
    if (item?.id && files[item.id]) return files[item.id];
    if (item?.mediaPath) return fetchAuthenticatedMedia(item.mediaPath);
    throw new Error(`${item?.name || "素材"}没有可读取的本地归档`);
  }

  async function handleSource(file) {
    if (!file) return;
    if (!/^video\//i.test(file.type)) return notify("请上传 MP4、MOV 或 WebM 视频");
    if (file.size > 300 * 1024 * 1024) return notify("30秒原视频不能超过 300MB");
    setBusy("正在读取原视频");
    try {
      const metadata = await readVideo(file);
      if (metadata.duration < 2 || metadata.duration > 30.2) throw new Error(`原视频为 ${metadata.duration.toFixed(1)} 秒，一键做同款支持 2–30 秒`);
      let next = normalizeProject({ id: createClientId(), title: file.name, status: "draft", source: { id: "source", name: file.name, mimeType: file.type || "video/mp4", size: file.size, ...metadata }, materials: [] });
      next = await persist(next, true);
      setSourceFile(file);
      setFiles({ source: file });
      setBusy("正在归档原视频");
      const uploadedSource = await uploadLongVideoProjectMedia(next.id, file, { role: "source", mediaId: "source" });
      next = normalizeProject({ ...next, ...uploadedSource.project, source: { ...next.source, ...uploadedSource.project?.source } });
      setBusy("正在截取关键帧");
      const frames = await extractKeyframes(file, metadata, 5);
      const keyframeIds = [];
      for (const frame of frames) {
        objectUrls.current.push(frame.previewUrl);
        const frameFile = new File([frame.blob], frame.name, { type: frame.mimeType });
        setFiles((current) => ({ ...current, [frame.id]: frameFile }));
        const result = await uploadLongVideoProjectMedia(next.id, frameFile, { role: "material", mediaId: frame.id });
        const material = result.project?.materials?.find((item) => item.id === frame.id);
        next = normalizeProject({ ...next, materials: [...next.materials.filter((item) => item.id !== frame.id), { ...material, id: frame.id, kind: "keyframe", time: frame.time, previewUrl: frame.previewUrl }] });
        keyframeIds.push(frame.id);
      }
      next.keyframeIds = keyframeIds;
      await persist(next);
      notify("原视频已归档，并截取5张关键帧");
    } catch (error) {
      notify(error.message);
    } finally { setBusy(""); }
  }

  function updateProject(patch) {
    if (!project) return;
    const next = normalizeProject({ ...project, ...patch });
    setProject(next);
    void persist(next).catch((error) => notify(`保存失败：${error.message}`));
  }

  async function handleReplacement(type, file) {
    if (!file || !project) return;
    if (!/^image\/(jpeg|png|webp|bmp)/i.test(file.type)) return notify("替换素材请上传图片");
    if (file.size > 20 * 1024 * 1024) return notify("替换图片不能超过20MB");
    setBusy(`正在归档${REPLACEMENT_TYPES.find((item) => item.id === type)?.label || "素材"}`);
    try {
      const id = `replace-${type}`;
      setFiles((current) => ({ ...current, [id]: file }));
      const result = await uploadLongVideoProjectMedia(project.id, file, { role: "material", mediaId: id });
      const modes = { ...project.replacementModes, [type]: "upload" };
      const ids = { ...project.replacementMaterialIds, [type]: id };
      await persist({ ...project, ...result.project, replacementModes: modes, replacementMaterialIds: ids });
      notify("替换素材已归档");
    } catch (error) { notify(error.message); } finally { setBusy(""); }
  }

  async function extractTranscript() {
    if (!project?.source) return notify("请先上传原视频");
    setBusy("正在提交原片文案识别");
    try {
      const blob = sourceFile || await mediaBlob(project.source);
      const file = sourceFile || new File([blob], project.source.name || "原视频.mp4", { type: project.source.mimeType || blob.type || "video/mp4" });
      let result = await uploadBinary("/api/audio/transcriptions", file, {
        "Content-Type": file.type || "video/mp4",
        "X-Audio-Model": encodeURIComponent("qwen-audio-3.0-asr-flash-filetrans"),
        "X-Audio-Mode": "media",
        "X-Audio-Name": encodeURIComponent(file.name),
        "X-Audio-Size": String(file.size),
        "X-Audio-Duration-Ms": String(Math.round((project.source.duration || 0) * 1000)),
        "X-Audio-Parameters": encodeURIComponent(JSON.stringify({ language: "zh" })),
      });
      let run = result.run;
      const deadline = Date.now() + 10 * 60 * 1000;
      while (["queued", "running"].includes(run.taskStatus)) {
        if (Date.now() >= deadline) throw new Error("原片文案识别仍在处理中，请稍后从本条记录继续查询");
        setBusy(run.taskStatus === "queued" ? "文案识别排队中" : "正在识别原片文案");
        await new Promise((resolve) => window.setTimeout(resolve, 5000));
        run = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(run.id)}/refresh`, { method: "POST" });
      }
      if (run.taskStatus !== "completed") throw new Error(run.errorMessage || "原片文案识别未完成");
      await persist({ ...project, transcript: run.transcriptText || "", copyText: project.copyText || run.transcriptText || "", transcriptionRunId: run.id });
      notify("原片口播已经提取，可以继续修改");
    } catch (error) { notify(error.message); } finally { setBusy(""); }
  }

  const missingUploads = useMemo(() => project ? REPLACEMENT_TYPES.some((item) => project.replacementModes[item.id] === "upload" && !project.replacementMaterialIds[item.id]) : false, [project]);

  async function collectReferenceImages(current) {
    const keyframes = current.keyframeIds.map((id) => current.materials.find((item) => item.id === id)).filter(Boolean);
    const uploads = REPLACEMENT_TYPES.filter((item) => current.replacementModes[item.id] === "upload").map((item) => current.materials.find((entry) => entry.id === current.replacementMaterialIds[item.id])).filter(Boolean);
    const items = [...keyframes, ...uploads];
    return Promise.all(items.map(async (item) => ({ item, dataUrl: await blobToDataUrl(await mediaBlob(item)) })));
  }

  async function analyze() {
    if (!project?.source || project.keyframeIds.length < 3) return notify("原视频关键帧尚未准备完成");
    if (missingUploads) return notify("请选择并上传对应的替换素材");
    if (!project.productBrief.trim() && !project.transcript.trim() && !project.copyText.trim()) return notify("请至少填写一句新产品/内容描述，或先提取原片文案");
    setBusy("正在进行多模态拆解");
    try {
      const refs = await collectReferenceImages(project);
      const result = await apiRequest("/api/one-click-remake/analyze", {
        method: "POST",
        body: JSON.stringify({
          model: "qwen3.5-omni-flash",
          source: { name: project.source.name, duration: project.source.duration, width: project.source.width, height: project.source.height },
          frames: refs.slice(0, project.keyframeIds.length).map(({ item, dataUrl }) => ({ time: item.time, dataUrl })),
          materials: refs.slice(project.keyframeIds.length).map(({ item, dataUrl }) => ({
            role: REPLACEMENT_TYPES.find((type) => project.replacementMaterialIds[type.id] === item.id)?.id || "reference",
            name: item.name,
            dataUrl,
          })),
          replacementModes: project.replacementModes,
          productBrief: project.productBrief,
          transcript: project.transcript,
          userCopy: project.copyText,
        }),
      });
      await persist({ ...project, status: "review", analysis: result.result, copyText: project.copyText || result.result?.adaptedCopy || project.transcript });
      notify("拆解完成，请审核镜头节奏和新文案");
    } catch (error) {
      await persist({ ...project, status: "failed", errorMessage: error.message }).catch(() => {});
      notify(error.message);
    } finally { setBusy(""); }
  }

  async function generate() {
    if (!project?.analysis) return notify("请先完成并审核视频拆解");
    setBusy("正在准备生成素材");
    try {
      const refs = await collectReferenceImages(project);
      const duration = Math.max(2, Math.min(30, Math.round(project.source.duration || 10)));
      setBusy("正在创建真实视频任务");
      const result = await apiRequest("/api/videos/tasks", {
        method: "POST",
        body: JSON.stringify({
          mode: "one-click-remake", model: "wan3.0-video", region: "cn-beijing", prompt: finalPrompt(project),
          media: refs.map(({ item, dataUrl }) => ({ type: "reference_image", url: dataUrl, name: item.name, size: item.size, mimeType: item.mimeType || "image/jpeg" })),
          resolution: project.settings.quality, ratio: project.settings.ratio, duration: String(duration), smartDuration: false,
          audio: true, promptExtend: false, watermark: false, seed: "", extraParameters: "",
        }),
      });
      const next = await persist({ ...project, status: "generating", videoRunId: result.run.id, videoTaskId: result.run.taskId, errorMessage: "" });
      setProject(next);
      notify("同款视频任务已创建，系统会持续查询结果");
    } catch (error) {
      await persist({ ...project, status: "failed", errorMessage: error.message }).catch(() => {});
      notify(error.message);
    } finally { setBusy(""); }
  }

  useEffect(() => {
    if (!project?.videoRunId || project.status !== "generating") return undefined;
    let disposed = false;
    let running = false;
    const refresh = async () => {
      if (running) return;
      running = true;
      try {
        const run = await apiRequest(`/api/video-runs/${encodeURIComponent(project.videoRunId)}/refresh`, { method: "POST" });
        if (disposed) return;
        if (run.taskStatus === "SUCCEEDED" && run.videoUrl) await persist({ ...project, status: "completed", videoUrl: run.videoUrl, videoTaskId: run.taskId });
        else if (["FAILED", "CANCELED", "UNKNOWN", "SUBMIT_FAILED"].includes(run.taskStatus)) await persist({ ...project, status: "failed", errorMessage: run.errorMessage || `任务状态：${run.taskStatus}` });
      } catch (error) { if (!disposed) notify(`任务状态查询失败：${error.message}`); } finally { running = false; }
    };
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [project?.videoRunId, project?.status]);

  async function removeProject(item) {
    if (!window.confirm(`确定删除“${item.title}”吗？本地归档的原片和关键帧会一并移除。`)) return;
    try {
      await deleteLongVideoProject(item.id);
      const next = projects.filter((entry) => entry.id !== item.id);
      setProjects(next);
      setProject(next[0] || null);
      notify("同款记录已删除");
    } catch (error) { notify(error.message); }
  }

  const frames = project?.keyframeIds.map((id) => project.materials.find((item) => item.id === id)).filter(Boolean) || [];
  return <div className="ocr-workspace">
    <aside className="ocr-history">
      <header><span><Sparkles/></span><div><b>一键做同款</b><small>{projects.length} 条真实记录</small></div></header>
      <button type="button" className="ocr-new" onClick={() => { setProject(null); setSourceFile(null); setFiles({}); }}>＋ 新建同款</button>
      <div>{loading ? <p>正在读取记录…</p> : projects.length ? projects.map((item) => <button type="button" className={project?.id === item.id ? "active" : ""} key={item.id} onClick={() => setProject(item)}><Film/><span><b>{item.title}</b><small>{formatDate(item.updatedAt)} · {item.source?.duration ? formatDuration(item.source.duration) : "等待原片"}</small></span><em>{statusLabel(item.status)}</em></button>) : <p>上传一条爆款视频开始制作</p>}</div>
    </aside>
    <section className="ocr-main">
      <div className="ocr-stage-rail"><span className={!project || project.status === "draft" ? "active" : "done"}><i>1</i>上传与替换</span><span className={project?.status === "review" ? "active" : ["generating", "completed"].includes(project?.status) ? "done" : ""}><i>2</i>拆解审核</span><span className={["generating", "completed"].includes(project?.status) ? "active" : ""}><i>3</i>生成结果</span></div>
      {!project || ["draft", "failed"].includes(project.status) && !project.analysis ? <div className="ocr-create-grid">
        <div className="ocr-create-scroll">
          <section className="ocr-card"><header><Video/><div><b>爆款原视频</b><small>真实读取并截取5张关键帧 · 最长30秒</small></div></header><button type="button" className="ocr-source" onClick={() => sourceInput.current?.click()}>{project?.source ? <><Video/><span><b>{project.source.name}</b><small>{formatDuration(project.source.duration)} · {project.source.width}×{project.source.height}</small></span><em>重新上传</em></> : <><UploadCloud/><span><b>拖入或点击上传原视频</b><small>MP4、MOV、WebM · 2–30秒 · 不超过300MB</small></span></>}</button><input ref={sourceInput} className="sr-only" type="file" accept="video/mp4,video/quicktime,video/webm" onChange={(event) => { handleSource(event.target.files?.[0]); event.target.value = ""; }}/>{frames.length > 0 && <div className="ocr-frame-strip">{frames.map((frame, index) => <figure key={frame.id}><img src={frame.previewUrl || apiUrl(frame.mediaPath)} alt={`关键帧${index + 1}`}/><figcaption>{frame.time?.toFixed?.(1) || "—"}s</figcaption></figure>)}</div>}</section>
          {project && <section className="ocr-card"><header><RefreshCw/><div><b>选择替换内容</b><small>三类可以独立选择，不要求全部替换</small></div></header><div className="ocr-replacement-list">{REPLACEMENT_TYPES.map((item) => { const Icon = item.icon; const mode = project.replacementModes[item.id]; return <article key={item.id}><div className="ocr-replacement-title"><Icon/><span><b>{item.label}</b><small>{item.hint}</small></span></div><div className="ocr-mode-row">{MODE_OPTIONS.map((option) => <button type="button" className={mode === option.id ? "active" : ""} key={option.id} onClick={() => updateProject({ replacementModes: { ...project.replacementModes, [item.id]: option.id } })}>{mode === option.id && <Check/>}{option.label}</button>)}</div>{mode === "upload" && <><button type="button" className="ocr-material-upload" onClick={() => fileInputs.current[item.id]?.click()}><UploadCloud/>{project.replacementMaterialIds[item.id] ? "更换已上传素材" : `上传${item.label}素材`}</button><input ref={(node) => { fileInputs.current[item.id] = node; }} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/bmp" onChange={(event) => { handleReplacement(item.id, event.target.files?.[0]); event.target.value = ""; }}/></>}</article>; })}</div></section>}
          {project && <section className="ocr-card"><header><WandSparkles/><div><b>新内容与口播</b><small>可提取原片文案，也可以直接填写新产品和新文案</small></div></header><label className="ocr-field"><span>一句话描述您的产品或新内容</span><textarea value={project.productBrief} onChange={(event) => setProject(normalizeProject({ ...project, productBrief: event.target.value }))} onBlur={() => persist(project).catch((error) => notify(error.message))} placeholder="例如：儿童蕾丝袜源头工厂，面料柔软，支持批发和定制" maxLength={1000}/></label><div className="ocr-copy-head"><span>口播文案</span><button type="button" onClick={extractTranscript} disabled={Boolean(busy)}><Copy/>提取原片文案</button></div><textarea className="ocr-copy-input" value={project.copyText} onChange={(event) => setProject(normalizeProject({ ...project, copyText: event.target.value }))} onBlur={() => persist(project).catch((error) => notify(error.message))} placeholder="可以留空后由AI根据产品描述生成；也可以粘贴并修改自己的口播稿" maxLength={4000}/></section>}
          {project && <section className="ocr-card ocr-output"><header><Film/><div><b>常用输出</b><small>实际参数会直接进入视频任务</small></div></header><div className="ocr-ratio-row">{RATIO_OPTIONS.map((item) => <button type="button" className={project.settings.ratio === item.id ? "active" : ""} key={item.id} onClick={() => updateProject({ settings: { ...project.settings, ratio: item.id } })}><AspectRatioGlyph ratio={item.id}/><span><b>{item.label}</b><small>{item.id === "adaptive" ? item.hint : item.id}</small></span></button>)}</div><div className="ocr-quality-row"><button type="button" className={project.settings.quality === "720P" ? "active" : ""} onClick={() => updateProject({ settings: { ...project.settings, quality: "720P" } })}>标准画质 · 720P</button><button type="button" className={project.settings.quality === "1080P" ? "active" : ""} onClick={() => updateProject({ settings: { ...project.settings, quality: "1080P" } })}>高清输出 · 1080P</button></div></section>}
        </div>
        <aside className="ocr-submit-card"><Sparkles/><h2>快速拆解成同款方案</h2><p>关键帧会交给多模态模型识别镜头结构、画面文字、人物/产品/场景职责和节奏，再生成适配新内容的口播稿。</p><div><span><Check/>不是演示数据</span><span><Check/>拆解后必须人工审核</span><span><Check/>确认后才调用视频模型</span></div><button type="button" disabled={!project?.source || project.keyframeIds.length < 3 || missingUploads || Boolean(busy)} onClick={analyze}>{busy ? <><LoaderCircle className="rotating"/>{busy}</> : <><WandSparkles/>拆解并生成方案</>}</button>{project?.errorMessage && <small className="ocr-error">{project.errorMessage}</small>}</aside>
      </div> : project?.status === "review" ? <div className="ocr-review-grid"><section className="ocr-card ocr-review"><header><Film/><div><b>镜头与节奏审核</b><small>AI读取真实关键帧后生成，可以在生产前返回修改</small></div></header><div className="ocr-analysis-summary"><b>{project.analysis?.videoType || "视频结构"}</b><p>{project.analysis?.summary}</p></div><div className="ocr-shot-list">{(project.analysis?.shots || []).map((shot, index) => <article key={`${shot.start}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><div><b>{shot.purpose || "镜头节点"}</b><small>{shot.start ?? "—"}–{shot.end ?? "—"}s · {shot.scene || "场景待确认"}</small><p>{shot.visual || shot.action}</p></div></article>)}</div><label className="ocr-field"><span>审核后的口播文案</span><textarea value={project.copyText} onChange={(event) => setProject(normalizeProject({ ...project, copyText: event.target.value }))} onBlur={() => persist(project).catch((error) => notify(error.message))} maxLength={4000}/></label><button type="button" className="ocr-prompt-toggle" onClick={() => setShowPrompt((value) => !value)}>{showPrompt ? "收起最终提示词" : "查看最终提示词"}<ChevronDown/></button>{showPrompt && <pre className="ocr-prompt">{finalPrompt(project)}</pre>}<div className="ocr-review-actions"><button type="button" onClick={() => updateProject({ status: "draft", analysis: null })}>返回修改素材</button><button type="button" className="primary" disabled={Boolean(busy)} onClick={generate}>{busy ? <><LoaderCircle className="rotating"/>{busy}</> : <><Video/>确认方案并生成视频</>}</button></div></section><aside className="ocr-card ocr-evidence"><b>真实关键帧证据</b><div>{frames.map((frame, index) => <figure key={frame.id}><img src={frame.previewUrl || apiUrl(frame.mediaPath)} alt={`原片关键帧${index + 1}`}/><figcaption>图{index + 1} · {Number(frame.time || 0).toFixed(1)}s</figcaption></figure>)}</div></aside></div> : <div className="ocr-result"><section className="ocr-card"><header>{project.status === "completed" ? <CheckCircle2/> : project.status === "failed" ? <CircleAlert/> : <LoaderCircle className="rotating"/>}<div><b>{project.status === "completed" ? "同款视频已完成" : project.status === "failed" ? "视频任务未完成" : "正在生成同款视频"}</b><small>{project.videoTaskId ? `任务 ${project.videoTaskId}` : "等待模型任务"}</small></div></header>{project.status === "completed" && project.videoUrl ? <video src={project.videoUrl} controls autoPlay muted playsInline/> : project.status === "failed" ? <div className="ocr-result-state"><CircleAlert/><p>{project.errorMessage || "请检查模型设置和素材后重试"}</p><button type="button" onClick={() => updateProject({ status: "review", errorMessage: "" })}>返回方案审核</button></div> : <div className="ocr-result-state"><LoaderCircle className="rotating"/><p>Wan 3.0 正在生成，页面会每15秒查询一次真实状态。</p></div>}<footer><button type="button" onClick={() => { navigator.clipboard.writeText(finalPrompt(project)); notify("最终提示词已复制"); }}><Copy/>复制提示词</button><button type="button" className="danger" onClick={() => removeProject(project)}><Trash2/>删除记录</button></footer></section></div>}
    </section>
  </div>;
}
