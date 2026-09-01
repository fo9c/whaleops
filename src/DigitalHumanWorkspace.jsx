import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight,
  CircleAlert, Clock3, FileText, Image as ImageIcon, LoaderCircle,
  Mic2, Play, RefreshCw, SlidersHorizontal, Sparkles, UploadCloud,
  UserRound, Video, Volume2, WandSparkles, X,
} from "lucide-react";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { apiRequest, apiUrl, fetchAuthenticatedMedia, getProvider } from "./api.js";
import "./digital-human.css";

const WORKSPACE_STORAGE_KEY = "whale-ai.digital-human-workspace.v2";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const STAGES = [
  ["内容整理", "识别人物与演绎规则"],
  ["动作分镜", "生成并审核四格分镜"],
  ["视频生成", "按确认结果生成视频"],
];
const STATUS_META = {
  analyzing: ["内容整理中", "running"],
  "rules-review": ["规则待确认", "review"],
  storyboarding: ["分镜生成中", "running"],
  "storyboard-review": ["分镜待审核", "review"],
  "video-generating": ["视频生成中", "running"],
  completed: ["已完成", "completed"],
  failed: ["未完成", "failed"],
};
const RATIO_OPTIONS = [
  { id: "9:16", label: "竖屏短视频", hint: "手机全屏", size: "1536*2688" },
  { id: "16:9", label: "横屏视频", hint: "桌面与大屏", size: "2688*1536" },
  { id: "1:1", label: "方形画面", hint: "通用信息流", size: "2048*2048" },
  { id: "4:3", label: "经典横屏", hint: "产品与课程", size: "2368*1728" },
  { id: "3:4", label: "经典竖屏", hint: "人物与商品", size: "1728*2368" },
];
const RESOLUTION_OPTIONS = [
  { id: "720P", label: "标准画质", hint: "720P · 生成更快" },
  { id: "1080P", label: "高清输出", hint: "1080P · 优先保留细节" },
];
const ROLE_OPTIONS = ["专业讲解者", "企业负责人", "产品推荐官", "工厂技术人员", "生活分享者"];
const FREQUENCY_OPTIONS = ["低", "中", "高"];
const STYLE_OPTIONS = ["亲近平和", "专业克制", "沉稳可信", "热情有力", "轻松自然"];
const DEFAULT_SETTINGS = { ratio: "9:16", resolution: "720P", storyboardDuration: 10, audio: true };
const DEFAULT_RULES = {
  speakerRole: "专业讲解者", motionFrequency: "低", performanceStyle: "亲近平和",
  contentType: "知识介绍", purpose: "清晰传递信息并建立信任", tone: "自然、清晰、有可信度",
  personFeatures: "保持上传人物的面部、发型、年龄、服装和整体气质",
  gazePolicy: "约 80% 时间自然看向镜头，句间允许短暂思考后重新看向镜头",
  actionNotes: ["小幅单手强调", "自然眨眼与呼吸", "轻微重心变化"],
  avoid: ["持续挥手", "频繁点头", "夸张表演", "机械重复"],
};
const ANALYSIS_SYSTEM_PROMPT = "你是固定镜头数字人口播的导演与动作规划器。请结合人物图和口播稿判断人物特征、演绎身份、内容类型、表达目的、语气、动作频率与演绎风格。没有明确展示或操作动作时，回退为自然口播；不得凭空添加商品、机器或关键道具。只输出 JSON，不要 Markdown。";
const SAMPLE_SCRIPT = "做 GEO 优化，千万别只看报价。真正重要的是服务商有没有持续交付的能力，以及能不能把品牌内容长期沉淀为可被 AI 理解和引用的企业资产。";

function ratioOption(ratio) { return RATIO_OPTIONS.find((item) => item.id === ratio) || RATIO_OPTIONS[0]; }
function resolutionOption(resolution) { return RESOLUTION_OPTIONS.find((item) => item.id === resolution) || RESOLUTION_OPTIONS[0]; }
function ratioCss(ratio) {
  const [width, height] = String(ratio || "9:16").split(":").map(Number);
  return `${width || 9} / ${height || 16}`;
}
function nearestOption(value, options, fallback) {
  const text = String(value || "").trim();
  return options.includes(text) ? text : options.find((option) => text.includes(option) || option.includes(text)) || fallback;
}
function normalizeRules(value = {}) {
  return {
    ...DEFAULT_RULES, ...value,
    speakerRole: nearestOption(value.speakerRole || value.speaker_role, ROLE_OPTIONS, DEFAULT_RULES.speakerRole),
    motionFrequency: nearestOption(value.motionFrequency || value.motion_frequency, FREQUENCY_OPTIONS, DEFAULT_RULES.motionFrequency),
    performanceStyle: nearestOption(value.performanceStyle || value.performance_style, STYLE_OPTIONS, DEFAULT_RULES.performanceStyle),
    contentType: String(value.contentType || value.content_type || DEFAULT_RULES.contentType).slice(0, 36),
    purpose: String(value.purpose || DEFAULT_RULES.purpose).slice(0, 80),
    tone: String(value.tone || DEFAULT_RULES.tone).slice(0, 60),
    personFeatures: String(value.personFeatures || value.person_features || DEFAULT_RULES.personFeatures).slice(0, 160),
    gazePolicy: String(value.gazePolicy || value.gaze_policy || DEFAULT_RULES.gazePolicy).slice(0, 120),
    actionNotes: Array.isArray(value.actionNotes || value.action_notes) ? (value.actionNotes || value.action_notes).slice(0, 6).map(String) : DEFAULT_RULES.actionNotes,
    avoid: Array.isArray(value.avoid) ? value.avoid.slice(0, 6).map(String) : DEFAULT_RULES.avoid,
  };
}
function parseJsonAnswer(answer) {
  const raw = String(answer || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(raw); } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error("内容分析已返回，但演绎规则格式无法读取");
  }
}
function stageForStatus(status) {
  if (["storyboarding", "storyboard-review"].includes(status)) return 1;
  if (["video-generating", "completed"].includes(status)) return 2;
  return 0;
}
function defaultScenes(duration = 10, rules = DEFAULT_RULES) {
  const end = Math.max(5, Number(duration) || 10);
  const points = [0, .25, .5, .75, 1].map((ratio) => Math.round(end * ratio));
  return [
    ["自然开场", `${rules?.speakerRole || "人物"}自然看向镜头，双手放松，保留轻微呼吸。`, `${points[0]}–${points[1]}s`],
    ["信息展开", `${rules?.performanceStyle || "自然"}地开始表达，动作频率保持${rules?.motionFrequency || "低"}档。`, `${points[1]}–${points[2]}s`],
    ["重点强调", "在语义重点出现一次小幅手势，随后双手回到自然位置。", `${points[2]}–${points[3]}s`],
    ["回看收尾", "句间短暂停顿后重新看向镜头，稳定完成本段表达。", `${points[3]}–${points[4]}s`],
  ];
}
function normalizeRecord(record) {
  const migratedStatus = record.status === "review" ? "storyboard-review" : record.status === "video-ready" ? "storyboard-review" : record.status;
  const settings = { ...DEFAULT_SETTINGS, ...(record.settings || {}) };
  const rules = normalizeRules(record.rules);
  const failedStage = record.errorStage === "video" ? 2 : record.errorStage === "storyboard" ? 1 : 0;
  return { ...record, status: migratedStatus || "rules-review", stage: migratedStatus === "failed" ? failedStage : stageForStatus(migratedStatus), settings, rules, scenes: record.scenes || defaultScenes(settings.storyboardDuration, rules) };
}

export function buildDigitalHumanStoryboardPrompt(script, rules = DEFAULT_RULES, settings = DEFAULT_SETTINGS) {
  const normalizedRules = normalizeRules(rules);
  const ratio = ratioOption(settings.ratio).id;
  return `用途：固定镜头数字人口播动作分镜审核。\n\n图1是人物身份、五官、年龄、发型、服装和基础场景的唯一参考，必须全程保持一致。输出一张 2×2 四宫格分镜图，整张画布为 ${ratio}，每一格也保持完整 ${ratio} 构图。\n\n演绎身份：${normalizedRules.speakerRole}\n内容类型：${normalizedRules.contentType}\n表达目的：${normalizedRules.purpose}\n演绎风格：${normalizedRules.performanceStyle}\n动作频率：${normalizedRules.motionFrequency}\n语气：${normalizedRules.tone}\n视线：${normalizedRules.gazePolicy}\n动作建议：${normalizedRules.actionNotes.join("、")}\n禁止动作：${normalizedRules.avoid.join("、")}\n\n四格分别表现自然开场、信息展开、重点强调和回看收尾。固定机位、固定景别、固定背景，不添加文字、字幕、编号、Logo 或水印。避免变脸、服装变化、多余肢体和机械重复。\n\n本段口播：${script.trim()}`;
}
function buildDigitalHumanVideoPrompt(record) {
  const rules = normalizeRules(record.rules);
  return `生成一段固定镜头真人口播视频。图1是人物身份唯一基准；图2是已经由用户确认的动作分镜，仅参考构图、视线和动作节奏。严格保持图1人物的脸型、五官、年龄、发型、肤色、服装和基础场景，不混入分镜图中可能产生的身份偏差。\n\n演绎身份：${rules.speakerRole}\n演绎风格：${rules.performanceStyle}\n动作频率：${rules.motionFrequency}\n语气：${rules.tone}\n视线：${rules.gazePolicy}\n动作：${rules.actionNotes.join("、")}\n避免：${rules.avoid.join("、")}、变脸、镜头推拉、突然切景。\n\n人物自然口播并保持嘴型与中文台词同步。口播台词：“${record.script.trim()}”`;
}
function buildAnalysisPrompt(script, settings) {
  return `请分析图片中的人物与下面的口播任务。\n\n口播稿：${script.trim()}\n输出比例：${settings.ratio}\n分镜时长：${settings.storyboardDuration} 秒\n\n请输出以下 JSON：\n{\n  "personFeatures": "人物可见特征与气质，不猜测敏感属性",\n  "speakerRole": "只能从：${ROLE_OPTIONS.join("、")} 中选择",\n  "contentType": "例如知识介绍、企业介绍、产品带货、工厂讲解、生活分享",\n  "purpose": "这段口播要达成的表达目的",\n  "tone": "适合该身份与目的的语气",\n  "motionFrequency": "只能是低、中、高",\n  "performanceStyle": "只能从：${STYLE_OPTIONS.join("、")} 中选择",\n  "gazePolicy": "看镜头与停顿策略",\n  "actionNotes": ["3至6项自然动作建议；明确动作必须来自稿件或合理口播动作"],\n  "avoid": ["3至6项禁止动作"]\n}`;
}

function readStoredRecords() {
  const sampleSettings = { ...DEFAULT_SETTINGS };
  const sampleRules = normalizeRules({ speakerRole: "企业负责人", motionFrequency: "低", performanceStyle: "专业克制", contentType: "企业服务介绍", purpose: "建立专业可信度并解释服务价值" });
  const sample = normalizeRecord({ id: "digital-human-sample", sample: true, title: "固定镜头口播 · 自然表达", script: SAMPLE_SCRIPT, createdAt: "示例记录", status: "storyboard-review", avatarUrl: "./assets/digital-human-model-sample.png", avatarName: "固定镜头模特.png", storyboardUrl: "./assets/digital-human-storyboard-sample.png", storyboardPrompt: buildDigitalHumanStoryboardPrompt(SAMPLE_SCRIPT, sampleRules, sampleSettings), rules: sampleRules, settings: sampleSettings, scenes: defaultScenes(10, sampleRules) });
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY) || "[]");
    if (Array.isArray(stored) && stored.length) return [...stored.map(normalizeRecord), sample];
  } catch {}
  return [sample];
}
function storeRecords(records) {
  try { window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(records.filter((record) => !record.sample))); } catch {}
}
function fileSizeLabel(bytes) {
  if (!Number.isFinite(bytes)) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("人物图读取失败，请重新选择"));
    reader.readAsDataURL(file);
  });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("素材读取失败"));
    reader.readAsDataURL(blob);
  });
}
async function ensureDataUrl(source) {
  if (String(source || "").startsWith("data:")) return source;
  if (!source) throw new Error("主体人物原图不可用，请返回并重新上传");
  return blobToDataUrl(await fetchAuthenticatedMedia(source));
}
function recordTitle(script) {
  return script.replace(/\s+/g, "").replace(/[，。！？、,.!?]/g, " ").trim().slice(0, 18) || "新建数字人口播";
}
function todayLabel() {
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
function StatusBadge({ status }) {
  const [label, tone] = STATUS_META[status] || ["处理中", "running"];
  const running = ["analyzing", "storyboarding", "video-generating"].includes(status);
  return <span className={`dh-status-badge is-${tone}`}>{running ? <LoaderCircle className="rotating"/> : status === "failed" ? <CircleAlert/> : <CheckCircle2/>}{label}</span>;
}
function StageRail({ activeStage, status }) {
  return <ol className="dh-stage-rail" aria-label="数字人口播生产流程">{STAGES.map(([title, description], index) => {
    const done = index < activeStage || status === "completed";
    const active = index === activeStage && status !== "completed";
    return <li className={`${done ? "is-done" : ""} ${active ? "is-active" : ""}`} key={title}><span>{done ? <Check/> : index + 1}</span><div><b>{title}</b><small>{description}</small></div></li>;
  })}</ol>;
}
function RecordPoster({ record }) {
  const source = record.videoUrl || record.storyboardUrl || record.avatarUrl;
  const running = ["analyzing", "storyboarding", "video-generating"].includes(record.status);
  return <div className={`dh-record-poster ${running ? "is-loading" : ""}`}>{record.videoUrl ? <video src={record.videoUrl} muted preload="metadata"/> : source ? <img src={source} alt=""/> : <img src="./assets/whale-ai-logo.png" alt=""/>}{running && <span><LoaderCircle className="rotating"/></span>}</div>;
}
function RecordsList({ records, openRecord }) {
  const [filter, setFilter] = useState("all");
  const filtered = records.filter((record) => filter === "all" || (filter === "review" ? ["rules-review", "storyboard-review"].includes(record.status) : ["analyzing", "storyboarding", "video-generating"].includes(record.status)));
  return <section className="dh-records-panel">
    <header className="dh-records-head"><div><h2>口播生产记录</h2><small>{records.length} 条记录</small></div><div className="dh-filter-tabs" role="tablist" aria-label="生产记录筛选"><button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部</button><button type="button" className={filter === "review" ? "active" : ""} onClick={() => setFilter("review")}>待审核</button><button type="button" className={filter === "working" ? "active" : ""} onClick={() => setFilter("working")}>处理中</button></div></header>
    <div className="dh-records-scroll">{filtered.length ? filtered.map((record) => <button type="button" className="dh-record-row" key={record.id} onClick={() => openRecord(record.id)}><RecordPoster record={record}/><span className="dh-record-copy"><span><b>{record.title}</b><StatusBadge status={record.status}/></span><small>{record.script}</small><em><Clock3/>{record.createdAt}<i/>{record.settings.ratio}<i/>{resolutionOption(record.settings.resolution).label}<i/>{record.settings.storyboardDuration}s</em></span><span className="dh-record-progress" aria-label={`流程进度 ${record.stage + 1} / ${STAGES.length}`}>{STAGES.map((stage, index) => <i className={index <= record.stage ? "active" : ""} key={stage[0]}/>)}</span><ChevronRight className="dh-record-arrow"/></button>) : <div className="dh-records-empty"><img src="./assets/whale-ai-logo.png" alt=""/><b>当前筛选下没有记录</b><small>新任务会按创建时间依次出现在这里</small></div>}</div>
  </section>;
}

function AvatarInput({ avatar, setAvatar, notify }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const chooseFile = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_BYTES) return notify("请上传 10MB 以内的 PNG、JPG 或 WebP 人物图");
    try { setAvatar({ name: file.name, type: file.type, size: file.size, dataUrl: await readImage(file) }); } catch (error) { notify(error.message); }
  };
  return <div className="dh-avatar-field"><div className="dh-section-label"><span>1</span><div><b>主体人物</b><small>上传一张清晰正面人物图</small></div></div>{avatar ? <div className="dh-avatar-preview"><img src={avatar.dataUrl} alt="已上传主体人物"/><div><b>{avatar.name}</b><small>{fileSizeLabel(avatar.size)} · 已就绪</small><button type="button" onClick={() => input.current?.click()}><RefreshCw/>更换图片</button></div><button type="button" className="dh-avatar-remove" aria-label="移除人物图" onClick={() => setAvatar(null)}><X/></button></div> : <button type="button" className={`dh-avatar-dropzone ${dragging ? "is-dragging" : ""}`} onClick={() => input.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}><span><UploadCloud/></span><b>拖入人物图或点击选择</b><small>建议正面、五官清晰、光线均匀</small></button>}<input ref={input} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => chooseFile(event.target.files?.[0])}/></div>;
}
function CreatePanel({ avatar, setAvatar, script, setScript, settings, setSettings, busy, submit, notify }) {
  const [openMenu, setOpenMenu] = useState(null);
  const selectedRatio = ratioOption(settings.ratio);
  const selectedResolution = resolutionOption(settings.resolution);
  const durationProgress = ((settings.storyboardDuration - 2) / 28) * 100;
  const durationMarkers = [5, 10, 15, 20, 25, 30];
  const updateDuration = (rawValue, snap = false) => {
    let value = Math.min(30, Math.max(2, Number(rawValue) || 2));
    if (snap) {
      const nearestMarker = Math.round(value / 5) * 5;
      if (nearestMarker >= 5 && nearestMarker <= 30 && Math.abs(value - nearestMarker) <= 1) value = nearestMarker;
    }
    setSettings((current) => ({ ...current, storyboardDuration: value }));
  };
  return <section className="dh-create-panel"><div className="dh-create-scroll">
    <AvatarInput avatar={avatar} setAvatar={setAvatar} notify={notify}/>
    <div className="dh-script-field"><div className="dh-section-label"><span>2</span><div><b>口播稿</b><small>输入需要人物完整表达的纯文本</small></div></div><div className="dh-textarea-shell"><textarea value={script} maxLength={4000} onChange={(event) => setScript(event.target.value)} placeholder="粘贴需要人物口播的完整文案…"/><small>{script.length}/4000</small></div></div>
    <section className="dh-output-settings video-output-card video-popover-card"><header><span><SlidersHorizontal/></span><div><b>生成参数</b><small>这些设置会同时用于分镜与最终视频</small></div></header><div className="image-compact-presets video-output-presets">
      <div className="image-popover-field"><button type="button" className="image-popover-trigger ratio-popover-trigger" aria-label="视频比例" aria-haspopup="menu" aria-expanded={openMenu === "ratio"} onClick={() => setOpenMenu((current) => current === "ratio" ? null : "ratio")}><AspectRatioGlyph ratio={selectedRatio.id}/><span><b>{selectedRatio.label}</b><small>{selectedRatio.id} · {selectedRatio.hint}</small></span><ChevronDown/></button>{openMenu === "ratio" && <div className="image-preset-menu ratio-preset-menu" role="menu" aria-label="选择视频画面比例">{RATIO_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={settings.ratio === item.id} className={settings.ratio === item.id ? "active" : ""} key={item.id} onClick={() => { setSettings((current) => ({ ...current, ratio: item.id })); setOpenMenu(null); }}><AspectRatioGlyph ratio={item.id}/><span><b>{item.id}</b><small>{item.label}</small></span>{settings.ratio === item.id && <Check/>}</button>)}</div>}</div>
      <div className="image-popover-field"><button type="button" className="image-popover-trigger" aria-label="视频画质" aria-haspopup="menu" aria-expanded={openMenu === "resolution"} onClick={() => setOpenMenu((current) => current === "resolution" ? null : "resolution")}><span><b>{selectedResolution.label}</b><small>{selectedResolution.hint}</small></span><ChevronDown/></button>{openMenu === "resolution" && <div className="image-preset-menu image-quality-menu" role="menu" aria-label="选择视频画质">{RESOLUTION_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={settings.resolution === item.id} className={settings.resolution === item.id ? "active" : ""} key={item.id} onClick={() => { setSettings((current) => ({ ...current, resolution: item.id })); setOpenMenu(null); }}><span><b>{item.label}</b><small>{item.hint}</small></span>{settings.resolution === item.id && <Check/>}</button>)}</div>}</div>
    </div><div className="video-duration-control fixed"><header><span><b>分镜时长</b><small>决定四个动作节点覆盖的口播时长</small></span></header><div className="video-duration-axis"><output className="video-duration-value" style={{ "--video-duration-position": `${durationProgress}%` }} aria-live="polite">{settings.storyboardDuration}s</output><input type="range" min="2" max="30" step="1" value={settings.storyboardDuration} style={{ "--video-duration-progress": `${durationProgress}%` }} aria-label="分镜时长，2 到 30 秒" onInput={(event) => updateDuration(event.target.value)} onChange={(event) => updateDuration(event.target.value)} onPointerUp={(event) => updateDuration(event.currentTarget.value, true)} onKeyUp={(event) => updateDuration(event.currentTarget.value, true)} onBlur={(event) => updateDuration(event.currentTarget.value, true)}/><div className="video-duration-markers" aria-hidden="true">{durationMarkers.map((marker) => <i key={marker} style={{ left: `${((marker - 2) / 28) * 100}%` }}><em/><small>{marker}s</small></i>)}</div></div></div><button type="button" className={`dh-audio-setting ${settings.audio ? "active" : ""}`} aria-pressed={settings.audio} onClick={() => setSettings((current) => ({ ...current, audio: !current.audio }))}><span><Volume2/></span><div><b>同步音频</b><small>生成视频时同步中文口播与嘴型</small></div><i/></button></section>
    <div className="dh-auto-workflow"><span><WandSparkles/></span><div><b>其余步骤由系统处理</b><small>分析人物与表达目的、整理演绎规则、生成动作分镜，并在确认后创建视频。</small></div></div>
  </div><footer><button type="button" disabled={!avatar || !script.trim() || busy} onClick={submit}>{busy ? <LoaderCircle className="rotating"/> : <Sparkles/>}{busy ? "正在整理人物与演绎规则" : "整理内容并生成分镜"}<ArrowRight/></button><small>{settings.ratio} · {selectedResolution.label} · {settings.storyboardDuration} 秒分镜 · {settings.audio ? "同步音频" : "仅画面"}</small></footer></section>;
}
function RuleSelect({ label, value, options, onChange, disabled }) {
  return <label className="dh-rule-select"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>{options.map((option) => <option value={option} key={option}>{option}</option>)}</select></label>;
}

function DetailPage({ record, back, editInputs, updateRules, confirmRules, confirmStoryboard, retry, returnToRules, refreshVideo, busy }) {
  const [promptOpen, setPromptOpen] = useState(false);
  const editableRules = record.status === "rules-review";
  const hasStoryboard = Boolean(record.storyboardUrl) || ["storyboarding", "storyboard-review", "video-generating", "completed"].includes(record.status) || (record.status === "failed" && record.errorStage === "storyboard");
  const hasVideoStage = ["video-generating", "completed"].includes(record.status) || (record.status === "failed" && record.errorStage === "video");
  const settings = record.settings || DEFAULT_SETTINGS;
  return <section className="dh-detail-page"><header className="dh-detail-head"><button type="button" onClick={back}><ArrowLeft/>返回生产记录</button><div><span>{record.sample ? "示例流程" : "数字人口播任务"}</span><h2>{record.title}</h2><small>{record.createdAt} · {settings.ratio} · {resolutionOption(settings.resolution).label} · {settings.storyboardDuration}s 分镜</small></div><StatusBadge status={record.status}/></header><div className="dh-detail-body"><aside><StageRail activeStage={record.stage} status={record.status}/></aside><div className="dh-review-scroll">
    <section className="dh-review-card dh-source-review"><header><div><UserRound/><span><b>输入内容</b><small>用户上传的人物 A 与原始口播稿 T</small></span></div><em>01 · 内容整理</em></header><div className="dh-source-grid"><img src={record.avatarUrl || "./assets/whale-ai-logo.png"} alt="主体人物 A"/><div className="dh-source-copy"><span>主体人物 A</span><p>{record.script}</p><div><i>{settings.ratio}</i><i>{resolutionOption(settings.resolution).label}</i><i>{settings.storyboardDuration}s 分镜</i><i>{settings.audio ? "同步音频" : "仅画面"}</i></div></div></div></section>
    <section className={`dh-review-card dh-rule-review ${record.status === "analyzing" ? "is-pending" : ""}`}><header><div><FileText/><span><b>整理后的演绎规则</b><small>文本模型结合人物图与口播目的生成，可在确认前调整</small></span></div>{record.storyboardPrompt && <button type="button" onClick={() => setPromptOpen((value) => !value)}>{promptOpen ? "收起模板" : "查看分镜模板"}</button>}</header>{record.status === "analyzing" ? <div className="dh-inline-loading"><LoaderCircle className="rotating"/><div><b>正在识别人物与口播意图</b><small>分析人物特征、演绎身份、内容类型、表达目的和自然动作范围</small></div></div> : <><div className="dh-analysis-summary"><span><small>人物特征</small><b>{record.rules.personFeatures}</b></span><span><small>内容判断</small><b>{record.rules.contentType}</b></span><span><small>表达目的</small><b>{record.rules.purpose}</b></span></div><div className="dh-rule-fields"><RuleSelect label="演绎身份" value={record.rules.speakerRole} options={ROLE_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { speakerRole: value })}/><RuleSelect label="动作频率" value={record.rules.motionFrequency} options={FREQUENCY_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { motionFrequency: value })}/><RuleSelect label="演绎风格" value={record.rules.performanceStyle} options={STYLE_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { performanceStyle: value })}/></div><div className="dh-rule-chips"><span>{record.rules.tone}</span><span>{record.rules.gazePolicy}</span>{record.rules.actionNotes.map((item) => <span key={item}>{item}</span>)}</div>{promptOpen && <p className="dh-full-prompt">{record.storyboardPrompt || buildDigitalHumanStoryboardPrompt(record.script, record.rules, record.settings)}</p>}</>}</section>
    <section className={`dh-review-card dh-storyboard-review ${!hasStoryboard ? "is-locked" : ""}`}><header><div><ImageIcon/><span><b>动作分镜审核</b><small>系统图片 B · 四个动作节点保持与所选画面比例一致</small></span></div><em>02 · 动作分镜</em></header>{!hasStoryboard ? <div className="dh-locked-stage"><span>2</span><div><b>确认演绎规则后生成</b><small>系统会把确认后的身份、频率和风格套入对应比例的四格模板。</small></div></div> : record.status === "storyboarding" ? <div className="dh-storyboard-loading"><LoaderCircle className="rotating"/><b>正在生成动作分镜 B</b><small>已锁定演绎规则，正在保持人物身份并生成四个动作节点</small></div> : record.status === "failed" && record.errorStage === "storyboard" ? <div className="dh-storyboard-loading is-error"><CircleAlert/><b>分镜生成未完成</b><small>{record.error || "请重新创建分镜"}</small><button type="button" onClick={() => retry(record, "storyboard")}>重新生成</button></div> : <div className="dh-storyboard-layout"><div className="dh-storyboard-media" style={{ aspectRatio: ratioCss(settings.ratio) }}><img src={record.storyboardUrl} alt="四宫格动作分镜 B"/><span>系统图片 B · 2×2 · 每格 {settings.ratio}</span></div><ol>{record.scenes.map(([title, description, time], index) => <li key={`${title}-${index}`}><span>{index + 1}</span><div><b>{title}<em>{time}</em></b><small>{description}</small></div></li>)}</ol></div>}</section>
    <section className={`dh-review-card dh-video-stage ${!hasVideoStage ? "is-locked" : ""}`}><header><div><Video/><span><b>视频生成</b><small>确认分镜后创建真实异步视频任务并持续查询结果</small></span></div><em>03 · 视频生成</em></header>{!hasVideoStage ? <div className="dh-locked-stage"><span>3</span><div><b>确认动作分镜后开始</b><small>人物 A、分镜 B、口播稿和生成参数将组成不可变的视频生成清单。</small></div></div> : record.status === "video-generating" ? <div className="dh-video-generating"><span><LoaderCircle className="rotating"/></span><div><b>视频正在生成</b><small>{record.videoTaskId ? `任务 ${record.videoTaskId}` : "异步任务已经提交"} · 完成后会在当前记录中自动出现</small><button type="button" onClick={() => refreshVideo(record)}><RefreshCw/>查询最新状态</button></div></div> : record.status === "failed" && record.errorStage === "video" ? <div className="dh-storyboard-loading is-error"><CircleAlert/><b>视频生成未完成</b><small>{record.error || "请重新创建视频任务"}</small><button type="button" onClick={() => retry(record, "video")}>重新生成视频</button></div> : record.videoUrl ? <div className="dh-final-video"><video src={record.videoUrl} controls autoPlay muted playsInline/><div><CheckCircle2/><span><b>视频已完成</b><small>{settings.ratio} · {settings.resolution} · {settings.storyboardDuration}s · {settings.audio ? "同步音频" : "仅画面"}</small></span></div></div> : null}</section>
  </div></div><footer className="dh-detail-actions">
    {record.status === "rules-review" && <><button type="button" className="secondary" onClick={() => editInputs(record)}>修改输入内容</button><button type="button" className="primary" disabled={busy} onClick={() => confirmRules(record)}><ImageIcon/>确认规则，生成分镜</button></>}
    {record.status === "storyboarding" && <button type="button" className="primary" disabled><LoaderCircle className="rotating"/>分镜生成中</button>}
    {record.status === "storyboard-review" && <><button type="button" className="secondary" onClick={() => returnToRules(record)}>修改演绎规则</button><button type="button" className="primary" disabled={busy} onClick={() => confirmStoryboard(record)}><Mic2/>确认分镜，生成视频</button></>}
    {record.status === "video-generating" && <><button type="button" className="secondary" onClick={back}>返回记录列表</button><button type="button" className="primary" disabled={busy} onClick={() => refreshVideo(record)}><RefreshCw/>查询视频状态</button></>}
    {record.status === "completed" && <><button type="button" className="secondary" onClick={back}>返回记录列表</button><a className="primary" href={record.videoUrl} target="_blank" rel="noreferrer"><Play/>打开生成视频</a></>}
    {record.status === "failed" && <><button type="button" className="secondary" onClick={back}>返回记录列表</button><button type="button" className="primary" disabled={busy} onClick={() => retry(record, record.errorStage || "storyboard")}><RefreshCw/>重新尝试</button></>}
    {record.status === "analyzing" && <button type="button" className="primary" disabled><LoaderCircle className="rotating"/>内容整理中</button>}
  </footer></section>;
}

export function DigitalHumanWorkspace({ notify, openSettings }) {
  const [avatar, setAvatar] = useState(null);
  const [script, setScript] = useState("");
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [records, setRecords] = useState(readStoredRecords);
  const [activeRecordId, setActiveRecordId] = useState(null);
  const [busy, setBusy] = useState(false);
  const activeRecord = useMemo(() => records.find((record) => record.id === activeRecordId) || null, [records, activeRecordId]);
  useEffect(() => storeRecords(records), [records]);
  const updateRecord = (id, patch) => setRecords((current) => current.map((record) => record.id === id ? normalizeRecord({ ...record, ...patch }) : record));
  async function requireProvider() {
    const provider = await getProvider().catch(() => null);
    if (!provider?.hasApiKey) { notify("请先在设置中配置模型服务"); openSettings(); return null; }
    return provider;
  }
  async function analyzeAndCreateRecord() {
    if (!avatar?.dataUrl || !script.trim() || busy || !await requireProvider()) return;
    const id = crypto.randomUUID();
    const nextSettings = { ...settings };
    const pendingRecord = normalizeRecord({ id, title: recordTitle(script), script: script.trim(), createdAt: todayLabel(), status: "analyzing", avatarUrl: avatar.dataUrl, avatarName: avatar.name, avatarType: avatar.type, avatarSize: avatar.size, rules: DEFAULT_RULES, settings: nextSettings, storyboardUrl: "", storyboardPrompt: "", scenes: defaultScenes(nextSettings.storyboardDuration, DEFAULT_RULES), error: "" });
    setRecords((current) => [pendingRecord, ...current]);
    setActiveRecordId(id);
    setBusy(true);
    try {
      const result = await apiRequest("/api/chat", { method: "POST", body: JSON.stringify({ systemPrompt: ANALYSIS_SYSTEM_PROMPT, prompt: buildAnalysisPrompt(pendingRecord.script, nextSettings), attachments: [{ name: avatar.name, type: avatar.type || "image/png", size: avatar.size, kind: "image", dataUrl: avatar.dataUrl }], model: "qwen3.5-omni-flash", temperature: "0.15", topP: "0.8", maxTokens: "1800", thinking: "off", responseFormat: "json_object", history: [] }) });
      const answer = result.conversation?.messages?.at(-1)?.content || result.response?.choices?.[0]?.message?.content;
      const analyzedRules = normalizeRules(parseJsonAnswer(answer));
      updateRecord(id, { status: "rules-review", rules: analyzedRules, analysisConversationId: result.conversation?.id || null, scenes: defaultScenes(nextSettings.storyboardDuration, analyzedRules), storyboardPrompt: buildDigitalHumanStoryboardPrompt(pendingRecord.script, analyzedRules, nextSettings) });
      notify("内容整理完成，请确认演绎身份、动作频率和演绎风格");
    } catch (error) { updateRecord(id, { status: "failed", errorStage: "analysis", error: error.message }); notify(error.message); } finally { setBusy(false); }
  }
  async function generateStoryboard(record) {
    if (busy || !await requireProvider()) return;
    const rules = normalizeRules(record.rules);
    const prompt = buildDigitalHumanStoryboardPrompt(record.script, rules, record.settings);
    updateRecord(record.id, { status: "storyboarding", rules, storyboardPrompt: prompt, error: "", errorStage: "" });
    setBusy(true);
    try {
      const avatarDataUrl = await ensureDataUrl(record.avatarUrl);
      const result = await apiRequest("/api/images/generate", { method: "POST", body: JSON.stringify({ prompt, images: [{ name: record.avatarName || "主体人物.png", type: record.avatarType || "image/png", size: record.avatarSize, dataUrl: avatarDataUrl }], model: "qwen-image-3.0", size: ratioOption(record.settings.ratio).size, n: 1, promptExtend: false, watermark: false, protocol: "bailian-native" }) });
      const resultAsset = result.assets?.[0];
      const storyboardUrl = resultAsset?.isLocal && resultAsset?.id ? apiUrl(`/api/assets/${encodeURIComponent(resultAsset.id)}/media`) : resultAsset?.mediaUrl || result.run?.resultImages?.[0] || "";
      if (!storyboardUrl) throw new Error("分镜已返回，但没有可显示的图像");
      const archivedAvatarUrl = result.run?.inputImages?.[0]?.mediaPath ? apiUrl(result.run.inputImages[0].mediaPath) : record.avatarUrl;
      updateRecord(record.id, { status: "storyboard-review", avatarUrl: archivedAvatarUrl, storyboardUrl, imageRunId: result.run?.id || null, scenes: defaultScenes(record.settings.storyboardDuration, rules) });
      notify("动作分镜已生成，请检查人物、构图和动作节奏");
    } catch (error) { updateRecord(record.id, { status: "failed", errorStage: "storyboard", error: error.message }); notify(error.message); } finally { setBusy(false); }
  }
  async function startVideo(record) {
    if (busy || !await requireProvider()) return;
    updateRecord(record.id, { status: "video-generating", error: "", errorStage: "" });
    setBusy(true);
    try {
      const [avatarDataUrl, storyboardDataUrl] = await Promise.all([ensureDataUrl(record.avatarUrl), ensureDataUrl(record.storyboardUrl)]);
      const result = await apiRequest("/api/videos/tasks", { method: "POST", body: JSON.stringify({ mode: "reference", model: "wan3.0-video", region: "cn-beijing", prompt: buildDigitalHumanVideoPrompt(record), media: [{ type: "reference_image", url: avatarDataUrl, name: record.avatarName || "主体人物A.png", size: record.avatarSize, mimeType: record.avatarType || "image/png" }, { type: "reference_image", url: storyboardDataUrl, name: "确认分镜B.png", mimeType: "image/png" }], resolution: record.settings.resolution, ratio: record.settings.ratio, duration: String(record.settings.storyboardDuration), smartDuration: false, audio: record.settings.audio, promptExtend: false, watermark: false, seed: "", extraParameters: "" }) });
      updateRecord(record.id, { status: "video-generating", videoRunId: result.run?.id, videoTaskId: result.run?.taskId, videoTaskStatus: result.run?.taskStatus });
      notify("视频异步任务已创建，完成后会回到当前生产记录");
    } catch (error) { updateRecord(record.id, { status: "failed", errorStage: "video", error: error.message }); notify(error.message); } finally { setBusy(false); }
  }
  async function refreshVideo(record, silent = false) {
    if (!record.videoRunId) return;
    try {
      const run = await apiRequest(`/api/video-runs/${encodeURIComponent(record.videoRunId)}/refresh`, { method: "POST" });
      if (run.taskStatus === "SUCCEEDED" && run.videoUrl) { updateRecord(record.id, { status: "completed", videoTaskStatus: run.taskStatus, videoUrl: run.videoUrl }); if (!silent) notify("数字人口播视频已完成"); }
      else if (["FAILED", "CANCELED", "UNKNOWN"].includes(run.taskStatus)) { updateRecord(record.id, { status: "failed", errorStage: "video", error: run.errorMessage || `视频任务状态：${run.taskStatus}`, videoTaskStatus: run.taskStatus }); if (!silent) notify(run.errorMessage || "视频生成未完成"); }
      else { updateRecord(record.id, { status: "video-generating", videoTaskStatus: run.taskStatus }); if (!silent) notify(`视频任务状态：${run.taskStatus || "处理中"}`); }
    } catch (error) { if (!silent) notify(error.message); }
  }
  const runningVideoKey = records.filter((record) => record.status === "video-generating" && record.videoRunId).map((record) => `${record.id}:${record.videoRunId}`).join("|");
  useEffect(() => {
    if (!runningVideoKey) return undefined;
    const timer = window.setInterval(() => records.filter((record) => record.status === "video-generating" && record.videoRunId).forEach((record) => refreshVideo(record, true)), 15000);
    return () => window.clearInterval(timer);
  }, [runningVideoKey]);
  function updateRules(id, patch) {
    setRecords((current) => current.map((record) => record.id === id ? normalizeRecord({ ...record, rules: normalizeRules({ ...record.rules, ...patch }), scenes: defaultScenes(record.settings.storyboardDuration, { ...record.rules, ...patch }), storyboardPrompt: buildDigitalHumanStoryboardPrompt(record.script, { ...record.rules, ...patch }, record.settings) }) : record));
  }
  async function editInputs(record) {
    setScript(record.script || ""); setSettings({ ...DEFAULT_SETTINGS, ...record.settings });
    try { setAvatar({ name: record.avatarName || "人物图.png", type: record.avatarType || "image/png", size: record.avatarSize, dataUrl: await ensureDataUrl(record.avatarUrl) }); setActiveRecordId(null); notify("人物、口播稿和生成参数已带回创建区"); }
    catch (error) { setActiveRecordId(null); notify(`${error.message}，请重新选择人物图`); }
  }
  function returnToRules(record) { updateRecord(record.id, { status: "rules-review", previousStoryboardUrl: record.storyboardUrl }); notify("演绎规则已重新开放，确认后会生成新的分镜版本"); }
  async function retry(record, stage) { if (stage === "analysis") return editInputs(record); if (stage === "video") return startVideo(record); return generateStoryboard(record); }
  return <div className="dh-workspace">{activeRecord ? <DetailPage record={activeRecord} back={() => setActiveRecordId(null)} editInputs={editInputs} updateRules={updateRules} confirmRules={generateStoryboard} confirmStoryboard={startVideo} retry={retry} returnToRules={returnToRules} refreshVideo={refreshVideo} busy={busy}/> : <><CreatePanel avatar={avatar} setAvatar={setAvatar} script={script} setScript={setScript} settings={settings} setSettings={setSettings} busy={busy} submit={analyzeAndCreateRecord} notify={notify}/><RecordsList records={records} openRecord={setActiveRecordId}/></>}</div>;
}
