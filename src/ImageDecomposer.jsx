import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Clipboard,
  FileImage,
  Gauge,
  Image as ImageIcon,
  Layers3,
  LoaderCircle,
  ScanSearch,
  Sparkles,
  UploadCloud,
  X,
  Zap,
} from "lucide-react";
import { apiRequest } from "./api.js";
import { CreditCost } from "./credit-preview.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { imageDecomposeModels } from "../shared/task-model-routing.mjs";

const ANALYSIS_TYPES = [
  ["auto", "智能识别", "自动判断商品图、详情长图或常规画面"],
  ["ecommerce-long", "商品详情长图", "按页面结构、卖点和转化逻辑逐段拆解"],
  ["product", "商品摄影", "突出商品、材质、布光和商业构图"],
  ["portrait", "人物画面", "拆解人物、姿态、服饰、镜头与光线"],
  ["style", "场景与风格", "着重分析空间、色彩、视觉语言和氛围"],
];

const DEPTHS = [
  ["fast", "快速分析", "整图 + 关键分段"],
  ["precise", "精细拆解", "完整分段 + 深度汇总"],
];

const SECTION_LABELS = {
  subjects: "主体与商品",
  composition: "构图与镜头",
  lighting: "光线与色彩",
  materials: "材质与细节",
  textContent: "画面文字",
  sellingPoints: "商品卖点",
  style: "风格与氛围",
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

function ChoicePopover({ open, onToggle, value, setValue, options, label, icon: Icon }) {
  const selected = options.find(item => item[0] === value) || options[0];
  return <div className="image-popover-field decompose-choice-field">
    <button type="button" className="image-popover-trigger" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={onToggle}>
      <span className="decompose-choice-glyph" aria-hidden="true"><Icon/></span><span><b>{selected[1]}</b><small>{selected[2]}</small></span><ChevronDown/>
    </button>
    {open && <div className="image-preset-menu decompose-choice-menu" role="menu" aria-label={`选择${label}`}>
      {options.map(option => <button key={option[0]} type="button" role="menuitemradio" aria-checked={option[0] === value} className={option[0] === value ? "active" : ""} onClick={() => setValue(option[0])}>
        <span>{option[1]}<small>{option[2]}</small></span>{option[0] === value && <Check/>}
      </button>)}
    </div>}
  </div>;
}

function CopyButton({ value, notify, label = "复制" }) {
  const copy = async () => {
    await navigator.clipboard.writeText(value || "");
    notify("内容已复制");
  };
  return <button type="button" className="decompose-copy" onClick={copy} disabled={!value}><Clipboard/>{label}</button>;
}

function EmptyResult() {
  return <div className="decompose-empty">
    <span><ScanSearch/></span>
    <h2>等待拆解图片</h2>
    <p>上传图片后会识别画面结构、商品卖点、文字、视觉风格，并整理成可直接用于图像生成的提示词。</p>
    <div><b>长图不会被压缩成一次识别</b><small>系统会先看整图结构，再按原始顺序重叠分段，最后统一去重汇总。</small></div>
  </div>;
}

function LoadingResult({ stage, progress, isLong, sliceCount }) {
  return <div className="decompose-loading">
    <span><LoaderCircle/></span><h2>{stage}</h2>
    <p>{isLong ? `正在结合整图和 ${sliceCount} 个长图片段，保留上下文与阅读顺序。` : "正在识别主体、文字、构图和视觉风格。"}</p>
    <div className="decompose-progress"><i style={{ width: `${progress}%` }}/></div>
    <small>这是按处理阶段显示的进度，不是模型服务商返回的实时百分比。</small>
  </div>;
}

function AnalysisResult({ result, notify }) {
  const sections = Object.entries(SECTION_LABELS).filter(([key]) => result.analysis?.[key]);
  return <div className="decompose-report">
    <section className="decompose-report-summary">
      <div><span><Sparkles/></span><p><small>画面结论</small><b>{result.summary || "图像提示词拆解完成"}</b></p></div>
      <em>{result.meta?.isLong ? "长图分段分析" : "整图分析"}</em>
    </section>
    {result.longImageStructure?.length > 0 && <section className="decompose-report-card">
      <header><h3>长图结构</h3><small>{result.meta?.sliceCount || result.longImageStructure.length} 个分析片段</small></header>
      <div className="decompose-structure-list">{result.longImageStructure.map((item, index) => <div key={`${item.title}-${index}`}><i>{String(index + 1).padStart(2, "0")}</i><p><b>{item.title}</b><span>{item.purpose || item.description}</span></p></div>)}</div>
    </section>}
    <div className="decompose-report-grid">{sections.map(([key, title]) => <section className="decompose-report-card" key={key}><header><h3>{title}</h3></header><p>{Array.isArray(result.analysis[key]) ? result.analysis[key].join("；") : result.analysis[key]}</p></section>)}</div>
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

export function ImageDecomposer({ notify }) {
  const inputRef = useRef(null);
  const choiceMenuRoot = useRef(null);
  const [source, setSource] = useState(null);
  const [analysisType, setAnalysisType] = useState("auto");
  const [depth, setDepth] = useState("fast");
  const [choiceMenu, setChoiceMenu] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState("读取图片结构");
  const [progress, setProgress] = useState(10);
  const prepared = useMemo(() => source ? prepareVisualInputs(source, depth === "precise") : null, [source, depth]);
  const providerCallCount = prepared?.isLong
    ? 2 + Math.ceil(prepared.slices.length / (depth === "precise" ? 4 : 5))
    : 1;

  useEffect(() => {
    if (!choiceMenu) return undefined;
    const closeFromOutside = event => {
      if (!choiceMenuRoot.current?.contains(event.target)) setChoiceMenu(null);
    };
    const closeFromKeyboard = event => {
      if (event.key === "Escape") setChoiceMenu(null);
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [choiceMenu]);

  const acceptFile = async file => {
    if (!file?.type?.startsWith("image/")) return setError("请选择 JPG、PNG、WebP 等图片文件");
    if (file.size > 20 * 1024 * 1024) return setError("图片不能超过 20MB");
    try {
      const next = await readImage(file);
      setSource({ ...next, file });
      setResult(null);
      setError("");
    } catch (nextError) { setError(nextError.message); }
  };

  const analyze = async () => {
    if (!source || !prepared || busy) return;
    setBusy(true); setError(""); setResult(null); setStage("读取图片结构"); setProgress(12);
    const timers = [
      setTimeout(() => { setStage(prepared.isLong ? "分析长图页面结构" : "识别画面内容"); setProgress(34); }, 450),
      setTimeout(() => { setStage(prepared.isLong ? "逐段提取文字与卖点" : "拆解构图、光线与风格"); setProgress(62); }, 1500),
      setTimeout(() => { setStage("合并结果并生成提示词"); setProgress(82); }, 3600),
    ];
    try {
      const selectedModels = imageDecomposeModels(depth);
      const payload = await apiRequest("/api/images/decompose", {
        method: "POST",
        body: JSON.stringify({
          ...selectedModels, analysisType, depth,
          image: { name: source.file.name, type: source.file.type, size: source.file.size, width: source.width, height: source.height, dataUrl: prepared.overview },
          slices: prepared.slices,
        }),
      });
      setProgress(100); setStage("拆解完成"); setResult(payload.result); notify("图像提示词拆解完成");
    } catch (nextError) { setError(nextError.message || "图像提示词拆解失败"); }
    finally { timers.forEach(clearTimeout); setBusy(false); }
  };

  const ratioLabel = source ? `${source.width}:${source.height}` : "—";
  return <section className="decompose-workspace video-business-workspace">
    <aside className="decompose-input-panel">
      <VideoWorkspaceHeading as="header" intro icon={ScanSearch} title="图像提示词拆解" description="分析普通图片与电商详情长图，整理为可复用的生成提示词"/>
      <div className="decompose-input-scroll">
        <section className="decompose-card">
          <InputCardHeading icon={ImageIcon} title="分析图片"/>
          {!source ? <button className={`decompose-dropzone ${dragging ? "is-dragging" : ""}`} type="button" onClick={() => inputRef.current?.click()} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); acceptFile(event.dataTransfer.files?.[0]); }}>
            <span><UploadCloud/></span><b>拖入或选择图片</b><small>支持普通图片与电商详情长图 · 最大 20MB</small>
          </button> : <>
            <div className="decompose-upload-preview">
              <div className="decompose-media-stage">
                <img className="decompose-media-backdrop" src={source.dataUrl} alt="" aria-hidden="true"/>
                <img className="decompose-media-foreground" src={source.dataUrl} alt="待拆解原图"/>
              </div>
            </div>
            <div className="decompose-source-card">
              <div className="decompose-source-meta"><b>{source.file.name}</b><span>{source.width} × {source.height} · {formatBytes(source.file.size)}</span><small>{prepared?.isLong ? <><Layers3/> 已识别为长图</> : <><FileImage/> 常规图片</>}</small></div>
              <button type="button" aria-label="移除图片" onClick={() => { setSource(null); setResult(null); }}><X/></button>
            </div>
          </>}
          <input ref={inputRef} className="sr-only" type="file" accept="image/*" onChange={event => acceptFile(event.target.files?.[0])}/>
          {source && <button className="decompose-replace" type="button" onClick={() => inputRef.current?.click()}>更换图片</button>}
        </section>
        <section className="decompose-card">
          <InputCardHeading icon={ScanSearch} title="拆解方式"/>
          <div className="image-compact-presets video-output-presets decompose-choice-row" ref={choiceMenuRoot}>
            <ChoicePopover icon={ScanSearch} label="分析类型" open={choiceMenu === "type"} onToggle={() => setChoiceMenu(current => current === "type" ? null : "type")} value={analysisType} setValue={next => { setAnalysisType(next); setChoiceMenu(null); }} options={ANALYSIS_TYPES}/>
            <ChoicePopover icon={Gauge} label="分析精度" open={choiceMenu === "depth"} onToggle={() => setChoiceMenu(current => current === "depth" ? null : "depth")} value={depth} setValue={next => { setDepth(next); setChoiceMenu(null); }} options={DEPTHS}/>
          </div>
          <p className="decompose-cost-note">精细拆解会读取更多长图片段，识别更完整，但调用时间与模型用量也会增加。</p>
        </section>
        {source && <section className="decompose-card decompose-file-facts">
          <InputCardHeading icon={FileImage} title="图片信息" meta={prepared?.isLong ? "长图" : "常规"}/>
          <dl><div><dt>原始尺寸</dt><dd>{source.width} × {source.height}</dd></div><div><dt>宽高关系</dt><dd>{ratioLabel}</dd></div><div><dt>文件格式</dt><dd>{source.file.type.replace("image/", "").toUpperCase()}</dd></div><div><dt>分析片段</dt><dd>{prepared?.isLong ? `${prepared.slices.length} 段 + 整图` : "整图"}</dd></div></dl>
        </section>}
      </div>
      <footer className="decompose-submit video-generation-submit">
        <button type="button" className={`video-generation-primary ${busy ? "is-busy" : ""}`} disabled={!source || busy} onClick={analyze}>{busy ? <LoaderCircle/> : <Zap/>}<span>{busy ? "正在拆解" : "开始拆解"}</span></button>
        <p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{source && !busy && <><span aria-hidden="true">·</span><CreditCost action="model.image.decompose" details={{ model: imageDecomposeModels(depth).visionModel, providerCallCount }}/></>}</p>
      </footer>
    </aside>
    <section className="decompose-result-panel">
      <header><div><h2>拆解结果</h2><span>{result ? "已完成" : busy ? "分析中" : "等待图片"}</span></div>{source && <small>{source.width} × {source.height} · {prepared?.isLong ? "详情长图" : "常规图片"}</small>}</header>
      <div className="decompose-result-body">
        <main>{busy ? <LoadingResult stage={stage} progress={progress} isLong={prepared?.isLong} sliceCount={prepared?.slices.length || 0}/> : result ? <AnalysisResult result={result} notify={notify}/> : error ? <div className="decompose-error"><X/><h2>暂时无法完成拆解</h2><p>{error}</p><button type="button" onClick={analyze} disabled={!source}>重新尝试</button></div> : <EmptyResult/>}</main>
      </div>
    </section>
  </section>;
}
