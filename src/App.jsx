import { GlassVideo } from "./GlassVideo.jsx";
import { Homepage } from './Homepage.jsx';
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";
import { Component, useEffect, useRef, useState } from "react";
import {
  AudioLines, BadgeCheck, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Code2,
  CircleHelp, Download, FolderOpen,
  Database,
  GripVertical, History, House, Image, Layers3, List, Maximize2, Monitor, MoreHorizontal, Pause, Scissors,
  LogOut, Mic2, Pencil, Play, Plus, RefreshCw, ScanSearch, Settings, Settings2, Sparkles, Trash2,
  TriangleAlert, Type, Upload, UploadCloud, Users, Video, Volume2, WandSparkles, X, Zap,
} from "lucide-react";
import { REPLACEMENT_TYPES, replacementPromptFromPlan } from "../server/replacement-prompt.mjs";
import { VideoGeneration } from "./VideoGeneration.jsx";
import { VideoAudioSetting } from "./VideoAudioSetting.jsx";
import { TextWorkspace } from "./TextWorkspace.jsx";
import { AudioTranscriptionWorkspace } from "./AudioTranscriptionWorkspace.jsx";
import { ImageWorkspace } from "./ImageWorkspace.jsx";
import { ImageDecomposer } from "./ImageDecomposer.jsx";
import { AssetLibrary } from "./AssetLibrary.jsx";
import { CharacterLibrary, MaterialLibrary } from "./CollectionLibraries.jsx";
import { SettingsPage } from "./SettingsPage.jsx";
import { DataCollection } from "./DataCollection.jsx";
import { DigitalHumanWorkspace } from "./DigitalHumanWorkspace.jsx";
import { OneClickRemakeWorkspace } from "./OneClickRemakeWorkspace.jsx";
import { RemakeVideoComparison } from "./RemakeVideoComparison.jsx";
import { useMediaUrl } from "./AssetLibrary.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { PromptEditor } from "./PromptEditor.jsx";
import { SourceVideoPreview } from "./SourceVideoPreview.jsx";
import { ReferenceDurationControl } from "./ReferenceDurationControl.jsx";
import { ReplacementInspiration } from "./ReplacementInspiration.jsx";
import { ShotTimelineWorkspace } from "./ShotTimelineWorkspace.jsx";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { AuthGate, authToneForUser, authUserInitials } from "./AuthGate.jsx";
import { apiRequest, apiUrl, fetchAuthenticatedMedia } from "./api.js";
import { CreditCost } from "./credit-preview.jsx";

const steps = [
  ["准备素材", "素材已就绪"],
  ["拆解镜头", "编辑镜头与素材"],
  ["生成片段", "等待生成"],
  ["合成视频", "等待合成"],
];

const shots = [
  ["产品特写", "开场近景展示产品外观", "4.2s", "./assets/reference-tumbler.png", "替换商品", "center 54%"],
  ["模特互动", "模特拿起产品，微笑展示", "5.1s", "./assets/model-tumbler.png", "替换模特", "center 38%"],
  ["功能展示", "展示保温和吸管细节", "4.6s", "./assets/reference-tumbler.png", "替换素材", "58% 28%"],
  ["使用场景", "健身场景使用，突出便携", "6.0s", "./assets/model-tumbler.png", "替换模特", "center 48%"],
  ["结尾展示", "产品陈列，强化卖点", "8.9s", "./assets/result-tumbler.png", "替换商品", "64% center"],
];

const TOOL_GUIDES = {
  "text-chat": {
    title: "文本模型调用指南",
    steps: [
      ["01", "填写消息与参考材料", "基础参数中添加参考材料和 User Message；高级参数中的 System Message 始终可见、可编辑，也可以清空。"],
      ["02", "选择模型并按需调参", "在高级参数中选择模型。Thinking 默认明确关闭，其余可选字段只有填写后才会发送给服务商。"],
      ["03", "查看流式结果与历史", "提交后在右侧查看 SSE 流式回复；完整消息、Token、耗时和请求结果会保存到本地运行记录。"],
    ],
  },
  "audio-transcription": {
    title: "音频转文字使用指南",
    steps: [
      ["01", "选择模式并上传素材", "在基础参数中选择音频或音视频转写，直接上传需要识别的本地文件。"],
      ["02", "选择模型和专属参数", "在高级参数中按能力分类选择千问语音识别模型；页面只显示并提交当前服务商模板支持的参数。"],
      ["03", "查看结果与本地记录", "识别完成后在右侧查看文本、时间片段和运行指标；源文件与调用记录保存在本机。"],
    ],
  },
  "image-call": {
    title: "图像生成指南",
    steps: [
      ["01", "确定比例、画质与提示词", "在基础参数中先选择画面比例和画质，再描述主体、场景、风格及需要保留的细节。"],
      ["02", "按需添加参考图", "不上传参考图时执行文生图；可直接上传 1–3 张参考图进行编辑或融合，无需先存入资产库。"],
      ["03", "跟踪生成并查看详情", "提交后任务卡会立即出现在历史作品中；完成后可预览、下载，并在详情里核对参数、参考图和运行信息。"],
    ],
  },
  "image-decompose": {
    title: "图像提示词拆解使用指南",
    steps: [
      ["01", "上传普通图片或详情长图", "系统读取原始尺寸并自动判断是否为长图；详情长图会保留原始阅读顺序，不会压缩成一次识别。"],
      ["02", "选择分析类型与精度", "智能识别适合多数图片；商品详情长图会着重提取页面结构、文案、商品卖点和转化逻辑。"],
      ["03", "核对并复用提示词", "查看主体、构图、光线、文字和卖点拆解，复制完整提示词用于后续图像生成。"],
    ],
  },
  generate: {
    title: "视频生成指南",
    steps: [
      ["01", "选择调用模式", "根据任务选择文生视频、首帧、首尾帧、多模态参考、视频编辑、延长或内容文件模式。"],
      ["02", "上传材料并设置输出", "按当前模式上传必需材料，在基础参数中设置比例、画质、时长和音频；模型版本与兼容字段位于高级参数。"],
      ["03", "提交并等待异步任务", "提交后生成卡会立即加入右侧作品区；系统持续轮询真实任务状态，完成后自动归档视频资产。"],
    ],
  },
  "digital-human": {
    title: "数字人口播使用指南",
    steps: [
      ["01", "提交人物图与口播稿", "只需上传一张清晰人物图并填写完整口播稿，不需要选择模型或调整技术参数。"],
      ["02", "审核动作分镜", "系统自动整理演绎规则并生成动作分镜；检查人物身份、固定机位和动作节奏是否自然。"],
      ["03", "确认并进入视频生成", "分镜确认后进入分段生成与合成流程；生产进度和最终结果保留在对应记录详情中。"],
    ],
  },
  replicate: {
    title: "视频内容替换指南",
    steps: [
      ["01", "上传两项素材", "上传原视频作为动作、镜头和节奏参考，再上传一张替换素材图。"],
      ["02", "确认常用输出", "选择画面比例、画质、输出时长和音频来源；原视频会先读取时长并校验限制。"],
      ["03", "生成并检查结果", "提交后创建真实 Wan 3.0 异步任务；生成完成后在右侧播放、检查并重试。"],
    ],
  },
  "data-collect": {
    title: "视频采集使用指南",
    steps: [
      ["01", "选择采集方式", "链接解析用于读取平台真实作品；爆款视频拆解用于处理本地视频、镜头和口播文案。"],
      ["02", "完成必要校验", "链接解析会检查平台登录会话；本地拆解先免费扫描关键帧，只有明确点击后才调用语音与文本模型。"],
      ["03", "核对并沉淀结果", "链接任务保留真实作品记录；爆款拆解保留时间轴、口播文案和关键帧，并自动生成知识复用记录。"],
    ],
  },
};

function IconButton({ label, children, className = "", onClick }) {
  return <button className={`icon-button ${className}`} type="button" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}

function Sidebar({ expanded, setExpanded, toast, activeTool, setActiveTool, dataMode, setDataMode, currentUser, onLogout }) {
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [textOpen, setTextOpen] = useState(true);
  const [imageOpen, setImageOpen] = useState(true);
  const [videoOpen, setVideoOpen] = useState(true);
  const [dataOpen, setDataOpen] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
  const textSectionOpen = expanded && textOpen;
  const librarySectionOpen = expanded && libraryOpen;
  const imageSectionOpen = expanded && imageOpen;
  const videoSectionOpen = expanded && videoOpen;
  const dataSectionOpen = expanded && dataOpen;
  const profileRef = useRef(null);
  const navRef = useRef(null);
  const future = (name) => toast(`${name}会沿用当前产品框架继续接入`);
  const toggleSection = (setOpen) => {
    if (!expanded) {
      setExpanded(true);
      return;
    }
    const preservedScrollTop = navRef.current?.scrollTop;
    setOpen(value => !value);
    if (preservedScrollTop !== undefined) {
      requestAnimationFrame(() => {
        if (navRef.current) navRef.current.scrollTop = preservedScrollTop;
      });
    }
  };
  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeOnOutside = event => {
      if (!profileRef.current?.contains(event.target)) setProfileOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileOpen]);

  const runProfileAction = async action => {
    setProfileOpen(false);
    await action?.();
  };
  return (
    <aside className={`sidebar ${expanded ? "is-expanded" : "is-compact"}`}>
      <div className="brand" aria-label="鲸鱼 AI">
        <span className="brand-logo-frame"><img className="brand-logo" src="./assets/whale-ai-logo.png" alt="鲸鱼 AI"/></span>
      </div>
      <nav aria-label="全局功能导航">
        <div className="nav-primary">
          <button className={`nav-item ${activeTool === 'home' ? 'active' : ''}`} aria-current={activeTool === 'home' ? 'page' : undefined} aria-label="首页" title="首页" onClick={() => setActiveTool('home')}><House/><span>首页</span></button>
          <button className={`nav-item nav-section ${["assets", "materials", "characters"].includes(activeTool) ? "section-active" : ""}`} aria-label="素材管理" title="素材管理" aria-expanded={librarySectionOpen} aria-controls="nav-library-children" onClick={() => toggleSection(setLibraryOpen)}><FolderOpen/><span>素材管理</span><ChevronDown className="nav-tail"/></button>
          <div id="nav-library-children" className={`nav-children-shell ${librarySectionOpen ? "is-open" : ""}`} aria-hidden={!librarySectionOpen} inert={!librarySectionOpen ? true : undefined}><div className="nav-children">
            <button className={activeTool === "assets" ? "active" : ""} aria-label="资产库" title="资产库" onClick={() => setActiveTool("assets")}><FolderOpen/><span>资产库</span></button>
            <button className={activeTool === "materials" ? "active" : ""} aria-label="素材库" title="素材库" onClick={() => setActiveTool("materials")}><Layers3/><span>素材库</span></button>
            <button className={activeTool === "characters" ? "active" : ""} aria-label="角色库" title="角色库" onClick={() => setActiveTool("characters")}><Users/><span>角色库</span></button>
          </div></div>
          <div className="nav-rule" />
        </div>
        <div className="nav-scroll-region" ref={navRef}>
        <button className={`nav-item nav-section ${activeTool === "text-chat" || activeTool === "audio-transcription" ? "section-active" : ""}`} aria-label="文字工具" title="文字工具" aria-expanded={textSectionOpen} onClick={() => toggleSection(setTextOpen)}><Type/><span>文字工具</span><ChevronDown className="nav-tail"/></button>
        <div className={`nav-children-shell ${textSectionOpen ? "is-open" : ""}`} aria-hidden={!textSectionOpen} inert={!textSectionOpen ? true : undefined}><div className="nav-children">
          <button className={activeTool === "text-chat" ? "active" : ""} aria-label="文本模型调用" title="文本模型调用" onClick={() => setActiveTool("text-chat")}><Code2/><span>文本模型调用</span></button>
          <button className={activeTool === "audio-transcription" ? "active" : ""} aria-label="音频转文字" title="音频转文字" onClick={() => setActiveTool("audio-transcription")}><AudioLines/><span>音频转文字</span></button>
        </div></div>
        <button className={`nav-item nav-section ${activeTool === "image-call" || activeTool === "image-decompose" ? "section-active" : ""}`} aria-label="图像工具" title="图像工具" aria-expanded={imageSectionOpen} onClick={() => toggleSection(setImageOpen)}><Image/><span>图像工具</span><ChevronDown className="nav-tail"/></button>
        <div className={`nav-children-shell ${imageSectionOpen ? "is-open" : ""}`} aria-hidden={!imageSectionOpen} inert={!imageSectionOpen ? true : undefined}><div className="nav-children">
          <button className={activeTool === "image-call" ? "active" : ""} aria-label="图像生成" title="图像生成" onClick={() => setActiveTool("image-call")}><Code2/><span>图像生成</span></button>
          <button className={activeTool === "image-decompose" ? "active" : ""} aria-label="图像提示词拆解" title="图像提示词拆解" onClick={() => setActiveTool("image-decompose")}><ScanSearch/><span>图像提示词拆解</span></button>
        </div></div>
        <button className={`nav-item nav-section ${activeTool === "generate" || activeTool === "digital-human" || activeTool === "replicate" || activeTool === "shot-timeline-test" || activeTool === "one-click-remake" ? "section-active" : ""}`} aria-label="视频工具" title="视频工具" aria-expanded={videoSectionOpen} onClick={() => toggleSection(setVideoOpen)}><Video/><span>视频工具</span><ChevronDown className="nav-tail"/></button>
        <div className={`nav-children-shell ${videoSectionOpen ? "is-open" : ""}`} aria-hidden={!videoSectionOpen} inert={!videoSectionOpen ? true : undefined}><div className="nav-children">
          <button className={activeTool === "generate" ? "active" : ""} aria-label="视频生成" title="视频生成" onClick={() => setActiveTool("generate")}><Code2/><span>视频生成</span></button>
          <button className={activeTool === "digital-human" ? "active" : ""} aria-label="数字人口播" title="数字人口播" onClick={() => setActiveTool("digital-human")}><Mic2/><span>数字人口播</span></button>
          <button className={activeTool === "replicate" ? "active" : ""} aria-label="视频内容替换" title="视频内容替换" onClick={() => setActiveTool("replicate")}><RefreshCw/><span>视频内容替换</span></button>
          <button className={activeTool === "one-click-remake" ? "active" : ""} aria-label="一键做同款" title="一键做同款" onClick={() => setActiveTool("one-click-remake")}><WandSparkles/><span>一键做同款</span></button>
          <button className={activeTool === "shot-timeline-test" ? "active" : ""} aria-label="视频提示词拆解" title="视频提示词拆解" onClick={() => setActiveTool("shot-timeline-test")}><ScanSearch/><span>视频提示词拆解</span></button>
        </div></div>
        <button className={`nav-item nav-section ${activeTool === "data-collect" ? "section-active" : ""}`} aria-label="数据工具" title="数据工具" aria-expanded={dataSectionOpen} onClick={() => toggleSection(setDataOpen)}><Database/><span>数据工具</span><ChevronDown className="nav-tail"/></button>
        <div className={`nav-children-shell ${dataSectionOpen ? "is-open" : ""}`} aria-hidden={!dataSectionOpen} inert={!dataSectionOpen ? true : undefined}><div className="nav-children">
          <button className={activeTool === "data-collect" && dataMode === "resolver" ? "active" : ""} aria-label="视频采集" title="视频采集" onClick={() => { setDataMode("resolver"); setActiveTool("data-collect"); }}><Download/><span>视频采集</span></button>
          <button className={activeTool === "data-collect" && dataMode === "breakdown" ? "active" : ""} aria-label="爆款视频拆解" title="爆款视频拆解" onClick={() => { setDataMode("breakdown"); setActiveTool("data-collect"); }}><Scissors/><span>爆款视频拆解</span></button>
        </div></div>
        </div>
      </nav>
      <div className="sidebar-footer">
        <div className="user-profile" ref={profileRef}>
          {profileOpen && <div className="user-menu" role="menu">
            <div className="user-menu-current">
              <span className={`user-avatar tone-${authToneForUser(currentUser)}`}>{authUserInitials(currentUser?.name)}</span>
              <p><b>{currentUser?.name || "当前用户"}</b></p>
            </div>
            <button type="button" role="menuitem" aria-current={activeTool === "settings" ? "page" : undefined} onClick={() => runProfileAction(() => setActiveTool("settings"))}><Settings/>设置</button>
            <button type="button" role="menuitem" className="logout-action" onClick={() => runProfileAction(onLogout)}><LogOut/>退出登录</button>
          </div>}
          <button className="user-profile-trigger" type="button" aria-haspopup="menu" aria-expanded={profileOpen} title={currentUser?.name || "用户"} onClick={() => setProfileOpen(value => !value)}>
            <span className={`user-avatar tone-${authToneForUser(currentUser)}`}>{authUserInitials(currentUser?.name)}</span>
            <span className="user-profile-copy"><b>{currentUser?.name || "当前用户"}</b></span>
            <ChevronDown className="user-profile-chevron" />
          </button>
        </div>
        <IconButton label={expanded ? "收起导航" : "展开导航"} className="sidebar-toggle" onClick={() => setExpanded(v => !v)}>
          {expanded ? <ChevronLeft/> : <ChevronRight/>}
        </IconButton>
      </div>
    </aside>
  );
}

function CollectionPlaceholder({ kind, openAssets }) {
  const isCharacters = kind === "characters";
  return <section className="collection-placeholder">
    <span>{isCharacters ? <Users/> : <Layers3/>}</span>
    <h2>{isCharacters ? "角色库" : "素材库"}</h2>
    <p>{isCharacters ? "集中管理可复用的模特、数字人和品牌角色。" : "集中管理商品图、参考图、视频、音频和文档素材。"}</p>
    <button type="button" onClick={openAssets}><FolderOpen/>先查看现有资产</button>
  </section>;
}

const REPLACEMENT_TERMINAL_STATUSES = new Set(["SUCCEEDED", "FAILED", "CANCELED", "UNKNOWN"]);

function replacementVisualStatus(run) {
  if (!run) return "ready";
  if (run.taskStatus === "SUCCEEDED" && (run.archivedVideoUrl || run.videoUrl)) return "completed";
  if (REPLACEMENT_TERMINAL_STATUSES.has(run.taskStatus)) return "failed";
  return "queued";
}

function replacementStatusLabel(run) {
  if (!run) return "未提交";
  if (run.taskStatus === "SUCCEEDED" && (run.archivedVideoUrl || run.videoUrl)) return "已完成";
  if (run.taskStatus === "FAILED" || run.taskStatus === "SUBMIT_FAILED") return "未完成";
  if (run.taskStatus === "CANCELED") return "已取消";
  if (run.taskStatus === "UNKNOWN") return "状态未知";
  if (run.taskStatus === "PENDING") return "排队中";
  return "生成中";
}

function replacementFormatTime(value) {
  if (!value) return "刚刚";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "刚刚";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function replacementRunTitle(run) {
  const media = Array.isArray(run?.inputMedia) ? run.inputMedia : [];
  const source = media.find(item => item.type === "reference_video")?.name;
  const target = media.find(item => item.type === "reference_image")?.name;
  if (source || target) return [source, target].filter(Boolean).join(" → ");
  const prompt = String(run?.prompt || "").trim();
  if (prompt) return prompt.length > 34 ? `${prompt.slice(0, 34)}…` : prompt;
  return "视频内容替换";
}

function replacementMediaPreviewUrl(item, fallback = "") {
  const upstreamUrl = String(item?.url || "").trim();
  if (/^(?:https?:|data:|blob:)/i.test(upstreamUrl)) return upstreamUrl;
  return fallback;
}

function useReplacementInputMediaUrl(item, fallback = "") {
  const mediaPath = String(item?.mediaPath || "").trim();
  const upstreamUrl = replacementMediaPreviewUrl(item);
  const [resolvedUrl, setResolvedUrl] = useState(() => fallback || (mediaPath ? "" : upstreamUrl));
  useEffect(() => {
    let disposed = false;
    let objectUrl = "";
    if (fallback) {
      setResolvedUrl(fallback);
      return () => {};
    }
    if (!mediaPath) {
      setResolvedUrl(upstreamUrl);
      return () => {};
    }
    setResolvedUrl("");
    fetchAuthenticatedMedia(mediaPath).then((blob) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(blob);
      setResolvedUrl(objectUrl);
    }).catch(() => {
      if (!disposed) setResolvedUrl(apiUrl(mediaPath));
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [upstreamUrl, mediaPath, fallback]);
  return resolvedUrl;
}

class VideoReplacementErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, resetKey: 0 };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("[video-replacement] workspace render failed", error, info);
  }

  resetWorkspace = () => {
    this.setState((state) => ({ error: null, resetKey: state.resetKey + 1 }));
  };

  render() {
    if (this.state.error) {
      return <section className="replacement-workspace-error" role="alert">
        <span><TriangleAlert/></span>
        <h2>视频替换页面显示异常</h2>
        <p>已经提交的模型任务不会因此取消。可以重新载入工作区，并从历史生成记录中继续查看。</p>
        <button type="button" onClick={this.resetWorkspace}><RefreshCw/>重新载入工作区</button>
      </section>;
    }
    return <VideoReplacementWorkspace key={this.state.resetKey} {...this.props}/>;
  }
}

function replacementRatioLabel(value) {
  return value === "adaptive" ? "跟随原视频" : value || "跟随原视频";
}

function isReplacementRun(run) {
  if (run?.mode === "replacement") return true;
  // Older replacement calls were stored as `reference`/`edit`. Recognize the distinctive
  // video + image pair (and legacy prompt) so existing work is not hidden after
  // upgrading the page.
  if (/视频内容替换|内容替换|替换素材/.test(String(run?.prompt || ""))) return true;
  if (run?.mode !== "edit") return false;
  const media = Array.isArray(run.inputMedia) ? run.inputMedia : [];
  const hasVideo = media.some((item) => item?.type === "reference_video");
  const hasImage = media.some((item) => item?.type === "reference_image");
  return (hasVideo && hasImage) || /视频内容替换|替换素材/.test(String(run.prompt || ""));
}

function ReplacementHistoryThumbnail({ run }) {
  const item = run.inputMedia?.find(media => media.type === "reference_image");
  const url = useReplacementInputMediaUrl(item);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [url]);
  return <span className="replacement-history-thumbnail">
    {url && !failed ? <img src={url} alt="替换素材" loading="lazy" onError={() => setFailed(true)}/> : <><Image/><small>素材无预览</small></>}
  </span>;
}

function ReplacementCompletedResult({ run, sourceUrl, active, caption }) {
  const sourceItem = run.inputMedia?.find(item => item.type === "reference_video");
  const sourcePreview = useReplacementInputMediaUrl(sourceItem, sourceUrl);
  const resultPath = run.archivedVideoUrl ? apiUrl(run.archivedVideoUrl) : run.videoUrl;
  const resultPreview = useMediaUrl(resultPath, Boolean(run.archivedVideoUrl));
  return <section className="replacement-completed-result" aria-label="生成结果与原片对比">
    {resultPreview ? <RemakeVideoComparison sourceUrl={sourcePreview} resultUrl={resultPreview} active={active} autoPlay statusLabel="视频替换已完成" resultCaption="替换效果"/> : <p>正在加载生成视频…</p>}
    <small className="replacement-result-facts">{caption}</small>
  </section>;
}

function ReplacementInputPreview({ run, sourceUrl, replacementUrl, sourceDuration, replacementFile }) {
  const media = Array.isArray(run?.inputMedia) ? run.inputMedia : [];
  const sourceItem = media.find((item) => item?.type === "reference_video");
  const replacementItem = media.find((item) => item?.type === "reference_image");
  const sourcePreview = useReplacementInputMediaUrl(sourceItem, sourceUrl);
  const replacementPreview = useReplacementInputMediaUrl(replacementItem, replacementUrl);
  const sourceName = sourceItem?.name || "原视频";
  const replacementName = replacementItem?.name || replacementFile?.name || "替换素材";
  const duration = Number(sourceItem?.durationSeconds || sourceDuration);
  return <section className="replacement-input-preview" aria-label="本次替换输入素材">
    <div className="replacement-media-section-head"><div><b>本次输入素材</b><small>生成结果之外，保留原视频和替换素材供核对</small></div><span>输入</span></div>
    <div className="replacement-input-preview-grid">
      <figure>
        <div className="replacement-preview-stage">
          {sourcePreview ? <GlassVideo src={sourcePreview} controls muted preload="metadata" playsInline/> : <div className="replacement-preview-missing"><Video/><span>原视频未归档</span><small>历史记录需要重新上传</small></div>}
        </div>
        <figcaption><b>原视频</b><small title={sourceName}>{sourceName}{duration > 0 ? ` · ${duration.toFixed(1)}s` : ""}</small></figcaption>
      </figure>
      <div className="replacement-preview-arrow" aria-hidden="true"><ChevronRight/></div>
      <figure>
        <div className="replacement-preview-stage replacement-preview-image-stage">
          {replacementPreview ? <img src={replacementPreview} alt="替换素材"/> : <div className="replacement-preview-missing"><Image/><span>替换素材未归档</span><small>历史记录需要重新上传</small></div>}
        </div>
        <figcaption><b>替换素材</b><small title={replacementName}>{replacementName}</small></figcaption>
      </figure>
    </div>
  </section>;
}

const REPLACEMENT_RATIO_OPTIONS = [
  { id: "adaptive", label: "跟随原视频", hint: "自适应画幅" },
  { id: "9:16", label: "竖屏短视频", hint: "手机全屏" },
  { id: "16:9", label: "横屏视频", hint: "电脑与大屏" },
  { id: "1:1", label: "方形画面", hint: "商品与信息流" },
  { id: "4:3", label: "经典横向", hint: "横向内容" },
  { id: "3:4", label: "经典竖向", hint: "竖向内容" },
];
const REPLACEMENT_QUALITY_OPTIONS = [
  { id: "标准 · 720P", label: "标准画质", hint: "720p · 日常生成推荐" },
  { id: "高清 · 1080P", label: "高清输出", hint: "1080p · 优先保留细节" },
];

function ReplacementPresetPopover({ type, value, onChange, sourceDimensions }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const options = type === "ratio" ? REPLACEMENT_RATIO_OPTIONS : REPLACEMENT_QUALITY_OPTIONS;
  const selected = options.find((item) => item.id === value) || options[0];
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const isRatio = type === "ratio";
  return <div className="image-popover-field" ref={ref}>
    <button type="button" className={`image-popover-trigger ${isRatio ? "ratio-popover-trigger" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label={isRatio ? "画面比例" : "画质"} onClick={() => setOpen((current) => !current)}>
      {isRatio ? <AspectRatioGlyph ratio={selected.id}/> : <span className="video-quality-glyph" aria-hidden="true"><Monitor/></span>}<span><b>{selected.label}</b><small>{isRatio ? (selected.id === "adaptive" ? "跟随参考素材" : selected.id) : selected.id.split("·").pop().trim().toLowerCase()}</small></span><ChevronDown/>
    </button>
    {open && <div className={`image-preset-menu ${isRatio ? "ratio-preset-menu" : "image-quality-menu"}`} role="menu" aria-label={isRatio ? "选择画面比例" : "选择画质"}>
      {options.map((item) => <button type="button" role="menuitemradio" aria-checked={value === item.id} className={value === item.id ? "active" : ""} key={item.id} onClick={() => { onChange(item.id); setOpen(false); }}>
        {isRatio && <AspectRatioGlyph ratio={item.id}/>}<span><b>{isRatio ? (item.id === "adaptive" ? item.label : item.id) : item.label}</b><small>{isRatio ? item.hint : item.hint}</small></span>{value === item.id && <Check/>}
      </button>)}
    </div>}
  </div>;
}

function VideoReplacementWorkspace({ notify, active, entryVersion, openRecordRequest }) {
  const [sourceFile, setSourceFile] = useState(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceDuration, setSourceDuration] = useState(0);
  const [sourceDimensions, setSourceDimensions] = useState(null);
  const [sourceError, setSourceError] = useState("");
  const [replacementType, setReplacementType] = useState("person");
  const [replacementFile, setReplacementFile] = useState(null);
  const [replacementUrl, setReplacementUrl] = useState("");
  const [replacementError, setReplacementError] = useState("");
  const [replacementInstruction, setReplacementInstruction] = useState("");
  const [ratio, setRatio] = useState("adaptive");
  const [quality, setQuality] = useState("标准 · 720P");
  const [duration, setDuration] = useState("跟随原片（≤15s）");
  const [audio, setAudio] = useState(true);
  const [status, setStatus] = useState("ready");
  const [run, setRun] = useState(null);
  const [historyRuns, setHistoryRuns] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyPanelRef = useRef(null);
  const historyButtonRef = useRef(null);
  useEffect(() => {
    if (!historyOpen) return;
    const close = event => {
      if (event.type === "keydown") { if (event.key === "Escape") { setHistoryOpen(false); historyButtonRef.current?.focus(); } }
      else if (!historyPanelRef.current?.contains(event.target) && !historyButtonRef.current?.contains(event.target)) setHistoryOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [historyOpen]);
  useEffect(() => { setHistoryOpen(false); }, [active, entryVersion]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submissionStage, setSubmissionStage] = useState("");
  const [submissionError, setSubmissionError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [resultView, setResultView] = useState("inspiration");
  useEffect(() => {
    if (active) setResultView("inspiration");
  }, [active, entryVersion]);
  const sourceInputRef = useRef(null);
  const replacementInputRef = useRef(null);
  const selectedRunIdRef = useRef(null);
  const localPreviewRunIdRef = useRef(null);
  const historyRefreshActive = useRef(false);
  const replacementOutputDuration = duration.startsWith("跟随")
    ? Math.max(2, Math.min(15, Math.round(sourceDuration)))
    : Number(duration.replace(/[^0-9]/g, ""));
  const replacementResolution = quality.includes("1080") ? "1080P" : "720P";
  const canEstimateReplacement = Number.isFinite(sourceDuration)
    && sourceDuration >= 1
    && sourceDuration <= 15
    && Number.isFinite(replacementOutputDuration)
    && replacementOutputDuration >= 2
    && sourceDuration + replacementOutputDuration <= 30
    && !sourceError;

  useEffect(() => () => {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }, [sourceUrl]);
  useEffect(() => () => {
    if (replacementUrl) URL.revokeObjectURL(replacementUrl);
  }, [replacementUrl]);

  function adoptRun(nextRun, syncOutput = true) {
    if (!nextRun) return;
    selectedRunIdRef.current = nextRun.id || null;
    setRun(nextRun);
    setStatus(replacementVisualStatus(nextRun));
    if (!syncOutput) return;
    const parameters = nextRun.parameters || {};
    if (parameters.ratio) setRatio(parameters.ratio);
    if (parameters.resolution) setQuality(parameters.resolution === "1080P" ? "高清 · 1080P" : "标准 · 720P");
    if (parameters.duration != null) {
      setDuration(parameters.duration === -1 ? "跟随原片（≤15s）" : `${parameters.duration} 秒`);
    }
    if (typeof parameters.audio === "boolean") setAudio(parameters.audio);
  }

  function mergeHistoryRun(nextRun) {
    if (!nextRun?.id) return;
    setHistoryRuns((items) => [nextRun, ...items.filter((item) => item.id !== nextRun.id)]
      .sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0)));
  }

  async function refreshReplacementRun(id, { silent = false } = {}) {
    if (!id) return null;
    try {
      const latest = await apiRequest(`/api/video-runs/${encodeURIComponent(id)}/refresh`, { method: "POST" });
      mergeHistoryRun(latest);
      if (selectedRunIdRef.current === latest.id) {
        const previousStatus = replacementVisualStatus(run);
        adoptRun(latest, false);
        if (!silent && previousStatus !== replacementVisualStatus(latest)) {
          notify(replacementVisualStatus(latest) === "completed" ? "视频内容替换已完成" : "视频内容替换未完成");
        }
      }
      return latest;
    } catch (error) {
      if (!silent && selectedRunIdRef.current === id) notify(error.message);
      return null;
    }
  }

  useEffect(() => {
    let disposed = false;
    async function loadHistory() {
      setHistoryLoading(true);
      try {
        const result = await apiRequest("/api/video-runs");
        if (disposed) return;
        const replacementRuns = (result.runs || [])
          .filter(isReplacementRun)
          .sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0));
        setHistoryRuns(replacementRuns);
      } catch {
        if (!disposed) setHistoryRuns([]);
      } finally {
        if (!disposed) setHistoryLoading(false);
      }
    }
    loadHistory();
    return () => { disposed = true; };
  }, []);

  const runningHistoryIds = historyRuns
    .filter((item) => item?.id && !REPLACEMENT_TERMINAL_STATUSES.has(item.taskStatus))
    .map((item) => item.id)
    .join("|");

  useEffect(() => {
    const ids = runningHistoryIds ? runningHistoryIds.split("|") : [];
    if (!ids.length) return undefined;
    let disposed = false;
    async function refreshRunningHistory() {
      if (historyRefreshActive.current) return;
      historyRefreshActive.current = true;
      try {
        const responses = await Promise.all(ids.map((id) => refreshReplacementRun(id, { silent: true })));
        if (disposed) return;
        const updates = responses.filter(Boolean);
        if (updates.length) {
          setHistoryRuns((items) => items.map((item) => updates.find((update) => update.id === item.id) || item));
        }
      } finally {
        historyRefreshActive.current = false;
      }
    }
    refreshRunningHistory();
    const timer = window.setInterval(refreshRunningHistory, 15000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [runningHistoryIds]);
  function isVideoFile(file) {
    if (!file) return false;
    if (file.type.startsWith("video/")) return true;
    return /\.(?:mp4|mov|m4v|webm)$/i.test(file.name || "");
  }
  function isImageFile(file) {
    if (!file) return false;
    if (file.type.startsWith("image/")) return true;
    return /\.(?:jpe?g|png|webp|bmp)$/i.test(file.name || "");
  }
  function chooseSourceFile(file) {
    if (!file) return;
    if (!isVideoFile(file)) { setSourceError("请上传视频文件"); notify("请上传视频文件"); return; }
    if (file.size > 100 * 1024 * 1024) { setSourceError("原视频不能超过 100MB"); notify("原视频不能超过 100MB"); return; }
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    setSourceFile(file); setSourceUrl(URL.createObjectURL(file)); setSourceDuration(0); setSourceDimensions(null); setSourceError(""); setStatus("ready"); setResultView("result"); selectedRunIdRef.current = null; localPreviewRunIdRef.current = null; setRun(null); setSubmissionError(""); setReplacementAnalysis(null); setReplacementAnalysisError("");
  }
  function updateSourceDuration(rawDuration) {
    const value = Number(rawDuration);
    if (!Number.isFinite(value) || value <= 0) {
      setSourceDuration(0);
      setSourceError("无法读取原视频时长，请更换可播放的视频文件");
      return;
    }
    setSourceDuration(value);
    if (value < 1) setSourceError(`原视频 ${value.toFixed(1)} 秒，短于 1 秒最低要求，请更换视频`);
    else if (value > 15) setSourceError(`原视频 ${value.toFixed(1)} 秒，超过 15 秒上限，请更换短视频`);
    else setSourceError("");
  }
  useEffect(() => {
    if (!sourceDuration || sourceError || duration.startsWith("跟随")) return;
    const maxAllowed = Math.floor(30 - sourceDuration);
    const current = parseInt(duration, 10);
    if (!Number.isFinite(current) || current <= maxAllowed) return;
    const fallback = Math.max(2, maxAllowed);
    setDuration(`${fallback} 秒`);
    notify(`参考视频约 ${sourceDuration.toFixed(1)} 秒，输出时长已调整为 ${fallback} 秒`);
  }, [sourceDuration, sourceError]);
  function chooseReplacementFile(file) {
    if (!file) return;
    if (!isImageFile(file)) { setReplacementError("替换素材请上传人物、商品或场景图片"); notify("替换素材请上传图片"); return; }
    if (file.size > 20 * 1024 * 1024) { setReplacementError("替换图片不能超过 20MB"); notify("替换图片不能超过 20MB"); return; }
    if (replacementUrl) URL.revokeObjectURL(replacementUrl);
    setReplacementFile(file); setReplacementUrl(URL.createObjectURL(file)); setReplacementError(""); setStatus("ready"); setResultView("result"); selectedRunIdRef.current = null; localPreviewRunIdRef.current = null; setRun(null); setSubmissionError("");
  }
  async function uploadReplacementInput(file, mediaType) {
    const uploaded = await apiRequest("/api/videos/upload", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream", "X-Upload-Model": "wan3.0-video", "X-Upload-Region": "cn-beijing", "X-Upload-Media-Type": mediaType, "X-Upload-Name": encodeURIComponent(file.name), "X-Upload-Size": String(file.size) },
      body: file,
    });
    if (!uploaded?.url || !uploaded?.archiveKey) throw new Error(`${file.name} 上传完成，但服务端未确认本地归档`);
    return uploaded;
  }
  async function submit() {
    if (!sourceFile) { notify("请先上传原视频"); return; }
    if (!replacementFile) { notify("请上传替换素材"); return; }
    if (sourceError || !sourceDuration || sourceDuration < 1 || sourceDuration > 15) { notify(sourceError || "原视频时长必须在 1–15 秒以内"); return; }
    const outputDuration = replacementOutputDuration;
    if (outputDuration < 2 || outputDuration > 30 || sourceDuration + outputDuration > 30) {
      notify(`参考视频 ${sourceDuration.toFixed(1)} 秒与输出视频 ${outputDuration || "—"} 秒合计不能超过 30 秒`);
      return;
    }
    setBusy(true); setStatus("queued"); setResultView("result"); setSubmissionError("");
    try {
      setSubmissionStage("正在上传原视频");
      const source = await uploadReplacementInput(sourceFile, "reference_video");
      setSubmissionStage("正在上传替换素材");
      const target = await uploadReplacementInput(replacementFile, "reference_image");
      setSubmissionStage("正在创建模型任务");
      const prompt = replacementPromptFromPlan({ replacementType, instruction: replacementInstruction, analysis: null, ratio, audio });
      const result = await apiRequest("/api/videos/tasks", {
        method: "POST",
        body: JSON.stringify({ mode: "replacement", model: "wan3.0-video", region: "cn-beijing", prompt, media: [{ type: "reference_video", url: source.url, name: source.name || sourceFile.name, size: source.size || sourceFile.size, mimeType: source.mimeType || sourceFile.type, uploadedModel: source.uploadedModel || "wan3.0-video", expiresAt: source.expiresAt, archiveKey: source.archiveKey, durationSeconds: sourceDuration }, { type: "reference_image", url: target.url, name: target.name || replacementFile.name, size: target.size || replacementFile.size, mimeType: target.mimeType || replacementFile.type, uploadedModel: target.uploadedModel || "wan3.0-video", expiresAt: target.expiresAt, archiveKey: target.archiveKey }], resolution: replacementResolution, ratio, duration: String(outputDuration), smartDuration: false, audio, promptExtend: false, watermark: false, seed: "", extraParameters: "" }),
      });
      if (!result.run) throw new Error("视频任务创建成功但未返回任务记录");
      localPreviewRunIdRef.current = result.run.id;
      adoptRun(result.run, false);
      setResultView("result");
      setHistoryOpen(false);
      mergeHistoryRun(result.run);
      const archivedInputs = Array.isArray(result.run.inputMedia) ? result.run.inputMedia : [];
      if (archivedInputs.length < 2 || archivedInputs.some((item) => !item.archived || !item.mediaPath)) {
        setSubmissionError("模型任务已经创建，但输入素材未完整归档；任务会继续生成，请从历史记录核对结果。");
        notify(`替换任务已创建，但输入素材归档不完整 · ${result.run.taskId || "等待任务状态"}`);
        return;
      }
      notify(`替换任务已创建 · ${result.run.taskId || "等待任务状态"}`);
    } catch (error) {
      setStatus("failed"); setSubmissionError(error.message || "视频替换任务创建失败"); notify(error.message);
    } finally { setBusy(false); setSubmissionStage(""); }
  }

  async function selectHistoryRun(historyRun, { signal, strict = false } = {}) {
    if (!historyRun?.id) return;
    setHistoryOpen(false);
    setResultView("result");
    setSubmissionError("");
    try {
      const detail = await apiRequest(`/api/video-runs/${encodeURIComponent(historyRun.id)}`, { signal });
      if (signal?.aborted) return;
      if (strict) requireNavigableRecord(detail);
      if (!detail?.id || !isReplacementRun(detail)) throw new Error("这条视频内容替换记录不存在");
      adoptRun(detail);
      mergeHistoryRun(detail);
    } catch (error) {
      if (signal?.aborted) return;
      if (strict) throw error;
      adoptRun(historyRun);
      notify("历史记录详情读取失败，已显示列表中的任务状态");
    }
  }
  useRecordNavigation(openRecordRequest, (id, options) => selectHistoryRun({ id }, { ...options, strict: true }), { busy: busy || deleting, ready: active, notify });

  function openInspiration() {
    selectedRunIdRef.current = null;
    setRun(null);
    setSubmissionError("");
    setStatus("ready");
    setResultView("inspiration");
  }

  function startNewReplacement() {
    if (busy || deleting) return;
    setHistoryOpen(false);
    setSourceFile(null); setSourceUrl(""); setSourceDuration(0); setSourceDimensions(null); setSourceError("");
    setReplacementFile(null); setReplacementUrl(""); setReplacementError(""); setReplacementInstruction("");
    setReplacementAnalysis(null); setReplacementAnalysisError("");
    localPreviewRunIdRef.current = null;
    openInspiration();
  }

  async function deleteSelectedRun({ deleteLocalFiles = false } = {}) {
    if (!deleteTarget?.id || deleting) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/video-runs/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      setHistoryRuns((items) => items.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
      selectedRunIdRef.current = null;
      localPreviewRunIdRef.current = null;
      setRun(null);
      setSubmissionError("");
      setStatus("ready");
      setResultView("result");
      notify("视频内容历史生成记录已删除");
    } catch (error) {
      notify(error.message);
      throw error;
    } finally {
      setDeleting(false);
    }
  }

  const selectedInputDuration = Number(run?.inputMedia?.find((item) => item.type === "reference_video")?.durationSeconds);
  const displaySourceDuration = Number.isFinite(selectedInputDuration) && selectedInputDuration > 0 ? selectedInputDuration : sourceDuration;
  const runRatio = run?.parameters?.ratio || ratio;
  const runQuality = run?.parameters?.resolution === "1080P" ? "高清 · 1080P" : run?.parameters?.resolution === "720P" ? "标准 · 720P" : quality;
  const runDuration = run?.parameters?.duration;
  return <section className="video-replacement-workspace video-business-workspace">
    <aside className="video-replacement-input">
      <VideoWorkspaceHeading as="header" className="replacement-panel-head" intro icon={RefreshCw} title="视频内容替换" description="原片 ≤15 秒，上传视频与替换素材"/>
      <div className="replacement-scroll">
<section className="replacement-card"><InputCardHeading icon={Video} title="原视频"/>{sourceFile && sourceUrl ? <SourceVideoPreview src={sourceUrl} name={sourceFile.name} duration={sourceDuration} width={sourceDimensions?.width} height={sourceDimensions?.height} muted onReupload={() => sourceInputRef.current?.click()} onLoadedMetadata={event => { setSourceDimensions({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight }); updateSourceDuration(event.currentTarget.duration); }} onError={() => updateSourceDuration(0)} onDrop={event => { event.preventDefault(); chooseSourceFile(event.dataTransfer.files?.[0]); }}/> : <div className={`replacement-dropzone replacement-source-dropzone ${sourceError ? "has-error" : ""}`} role="button" tabIndex="0" aria-label="拖入原视频或点击上传" onClick={() => sourceInputRef.current?.click()} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); sourceInputRef.current?.click(); } }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); chooseSourceFile(event.dataTransfer.files?.[0]); }}><UploadCloud/><b>拖入原视频或点击上传</b><small>支持 MP4、MOV · 文件不超过 100MB</small></div>}<input ref={sourceInputRef} className="sr-only" type="file" accept="video/mp4,video/quicktime,video/webm,.m4v" onChange={(event) => { chooseSourceFile(event.target.files?.[0]); event.target.value = ""; }}/>{sourceError && <p className="replacement-upload-error">{sourceError}</p>}</section>
        <section className="replacement-card"><InputCardHeading icon={Image} title="替换素材"/><div className="replacement-type-switch" role="group" aria-label="替换类型">{Object.entries(REPLACEMENT_TYPES).map(([key, item]) => <button type="button" key={key} aria-pressed={replacementType === key} disabled={busy} onClick={() => setReplacementType(key)}>{key === "person" ? <Users aria-hidden="true"/> : key === "product" ? <Layers3 aria-hidden="true"/> : <Image aria-hidden="true"/>}<span>{item.label}</span></button>)}</div><button type="button" className={`replacement-dropzone replacement-image-dropzone ${replacementFile ? "has-file" : ""} ${replacementError ? "has-error" : ""}`} onClick={() => replacementInputRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseReplacementFile(event.dataTransfer.files?.[0]); }}>{replacementFile ? <><img src={replacementUrl} alt="替换素材预览"/><span><b title={replacementFile.name}>{replacementFile.name}</b><small>图片已就绪 · 点击更换</small></span></> : <><UploadCloud/><b>拖入替换素材或点击上传</b><small>支持 JPG、PNG、WEBP · 不超过 20MB</small></>}</button><input ref={replacementInputRef} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/bmp,.jpg,.jpeg,.png,.webp,.bmp" onChange={(event) => { chooseReplacementFile(event.target.files?.[0]); event.target.value = ""; }}/>{replacementError && <p className="replacement-upload-error">{replacementError}</p>}</section>
        <section className="replacement-card replacement-instruction-card">
          <InputCardHeading icon={SquarePen} title="本次替换要求"/>
          <PromptEditor label="本次替换要求" value={replacementInstruction} onChange={(event) => setReplacementInstruction(event.target.value)} placeholder="例如：只替换杯身为图1的银色保温杯和鲸鱼 AI Logo，保留原视频场景、桌面、光线和镜头运动，禁止出现 COSTA 或青绿色。" maxLength={4000} minHeight={154}/>
        </section>
        <section className="replacement-card replacement-output-card video-output-card">
          <InputCardHeading icon={Settings2} title="生成参数"/>
          <div className="image-compact-presets video-output-presets">
            <ReplacementPresetPopover type="ratio" value={ratio} onChange={setRatio} sourceDimensions={sourceDimensions}/>
            <ReplacementPresetPopover type="quality" value={quality} onChange={setQuality}/>
          </div>
          <ReferenceDurationControl compact smartLabel="智能" smart={duration.startsWith("跟随")} value={duration.startsWith("跟随") ? Math.round(sourceDuration) : parseInt(duration, 10)} referenceDuration={sourceDuration} max={sourceDuration > 0 ? Math.floor(30 - sourceDuration) : 30} disabled={busy} onChange={(value, smart) => setDuration(smart ? "跟随原片（≤15s）" : `${value} 秒`)}/>
          <VideoAudioSetting checked={audio} onChange={setAudio}/>
        </section>
      </div>
      <footer className="replacement-submit video-generation-submit">
        <button type="button" className="primary video-generation-primary" disabled={!sourceFile || !replacementFile || !sourceDuration || Boolean(sourceError) || busy || status === "queued"} onClick={submit}>{busy ? <><i className="spinner"/><span><b>{submissionStage || "正在准备素材"}</b></span></> : status === "queued" ? <><i className="spinner"/><span><b>替换任务处理中</b></span></> : <><Zap/><span><b>开始生成</b></span></>}</button>
        <p className="replacement-generation-caption video-generation-caption">
          <i aria-hidden="true"/>
          <span>鲸鱼AI</span>
          {canEstimateReplacement && <><span aria-hidden="true">·</span><CreditCost action="model.video.generate" details={{ model: "wan3.0-video", duration: replacementOutputDuration, resolution: replacementResolution, inputVideoDuration: sourceDuration }}/></>}
        </p>
      </footer>
    </aside>
    <main className="video-replacement-result">
      <header className="video-workspace-result-header"><VideoWorkspaceHeading icon={resultView === "inspiration" ? Sparkles : Video} title={resultView === "inspiration" ? "灵感" : "替换预览"} description={resultView === "inspiration" ? "查看真实视频内容替换效果" : status === "completed" ? "真实视频已生成" : status === "failed" ? "任务未完成，可查看错误并重试" : run ? "异步任务已提交，正在查询状态" : "选择历史记录，或上传素材开始新的替换"}/><div className="replacement-result-actions"><button ref={historyButtonRef} type="button" aria-expanded={historyOpen} aria-controls="replacement-history-panel" onClick={() => setHistoryOpen(value => !value)}><History/>历史生成记录<small>{historyRuns.length >= 100 ? "99+" : historyRuns.length}</small><ChevronDown/></button><button type="button" aria-pressed={resultView === "inspiration"} onClick={openInspiration}><Sparkles/>灵感</button><button type="button" className="danger" disabled={!run?.id || deleting} onClick={() => setDeleteTarget(run)}>{deleting ? <i className="spinner"/> : <Trash2/>}{deleting ? "正在删除" : "删除记录"}</button></div></header>
      {historyOpen && <section ref={historyPanelRef} id="replacement-history-panel" className="replacement-history replacement-history-popover" aria-label="视频内容替换历史记录">
        {!historyRuns.length && <div className={`replacement-history-empty${historyLoading ? " is-loading" : ""}`} role="status">
          <span className="replacement-history-empty-icon" aria-hidden="true">{historyLoading ? <RefreshCw className="rotating"/> : <History/>}</span>
          <div className="replacement-history-empty-copy">
            <b>{historyLoading ? "正在读取历史记录" : "还没有视频内容替换记录"}</b>
            <p>{historyLoading ? "正在同步工作台中的生成记录，请稍候。" : "完成一次视频内容替换后，原片、替换素材和生成结果会自动保存在这里。"}</p>
          </div>
          {!historyLoading && <button type="button" className="replacement-history-empty-action" disabled={busy || deleting} onClick={startNewReplacement}><Plus/>开始第一次替换</button>}
        </div>}
        <div className="replacement-history-row"><div className="replacement-history-head"><div><b>历史生成记录</b><span>{historyRuns.length}</span></div><button type="button" disabled={busy || deleting} onClick={startNewReplacement}><Plus/>重新创作</button></div><div className="replacement-history-list">
          {historyRuns.map((historyRun) => {
            const historyStatus = replacementVisualStatus(historyRun);
            const historyParameters = historyRun.parameters || {};
            const historyDuration = historyParameters.duration === -1 ? "智能时长" : `${historyParameters.duration || "—"}s`;
            const historyResolution = historyParameters.resolution || "720P";
            return <button type="button" key={historyRun.id} className={`replacement-history-item ${run?.id === historyRun.id ? "active" : ""}`} onClick={() => selectHistoryRun(historyRun)}>
              <ReplacementHistoryThumbnail run={historyRun}/>
              <span className="replacement-history-copy"><b title={replacementRunTitle(historyRun)}>{replacementRunTitle(historyRun)}</b><small>{replacementFormatTime(historyRun.createdAt)} · {replacementRatioLabel(historyParameters.ratio)} · {historyResolution} · {historyDuration}</small><small className="replacement-history-id">记录 {historyRun.id.slice(-8)}</small></span>
              <em className={historyStatus}>{replacementStatusLabel(historyRun)}</em>
            </button>;
          })}
        </div></div>
      </section>}
      {resultView === "inspiration" ? <ReplacementInspiration key={entryVersion} active={active}/> : run ? <div className="replacement-run-detail">
        {submissionError && <div className="replacement-run-warning"><TriangleAlert/><span><b>任务已提交，但本地保存不完整</b><small>{submissionError}</small></span></div>}
        <ReplacementInputPreview run={run} sourceUrl={run.id === localPreviewRunIdRef.current ? sourceUrl : ""} replacementUrl={run.id === localPreviewRunIdRef.current ? replacementUrl : ""} sourceDuration={displaySourceDuration} replacementFile={replacementFile}/>
        {status === "completed" && (run.archivedVideoUrl || run.videoUrl) ? <ReplacementCompletedResult key={run.id} run={run} sourceUrl={run.id === localPreviewRunIdRef.current ? sourceUrl : ""} active={active} caption={`${replacementRatioLabel(runRatio)} · ${runQuality} · ${runDuration || "—"}s`}/> : status === "failed" ? <div className="replacement-success replacement-failed"><TriangleAlert/><h3>视频替换未完成</h3><p>{run?.errorMessage || "上传或模型调用失败，请检查素材和参数后重试。"}</p><div><span>原视频 {displaySourceDuration ? `${displaySourceDuration.toFixed(1)}s` : "未读取"}</span><span>替换素材 {replacementFile ? "已上传" : "历史记录"}</span></div></div> : <div className="replacement-empty replacement-running"><RefreshCw className="rotating"/><h3>视频替换生成中</h3><p>{run.taskStatus === "PENDING" ? "任务已进入队列，系统会自动查询结果。" : "模型正在处理替换画面，请稍候。"}</p><div><span>任务 {run.taskId || "创建中"}</span><span>{replacementRatioLabel(runRatio)} · {runQuality}</span></div></div>}
      </div> : status === "failed" && submissionError ? <div className="replacement-empty replacement-submit-failed"><TriangleAlert/><h3>替换任务未能完整建立</h3><p>{submissionError}</p><div><span>请检查素材上传与本地归档状态后重试</span></div></div> : <div className="replacement-empty"><Video/><h3>等待替换结果</h3><p>上传原视频和替换素材后开始生成；每次提交都会自动建立一条独立记录。</p><div><span><CheckCircle2/>原视频动作作为参考</span><span><CheckCircle2/>替换素材保持视觉主体</span><span><CheckCircle2/>真实异步任务</span></div></div>}
    </main>
    <RecordDeleteDialog open={Boolean(deleteTarget)} type="video_run" recordId={deleteTarget?.id} title={deleteTarget ? replacementRunTitle(deleteTarget) : ""} onClose={() => setDeleteTarget(null)} onConfirm={deleteSelectedRun}/>
  </section>;
}

function FieldLabel({ children, optional }) {
  return <div className="field-label"><b>{children}</b>{optional && <small>可选</small>}<CircleHelp/></div>;
}

function AssetCard({ kind, title, meta, image, toast }) {
  const input = useRef(null);
  const action = kind === "video" ? "更换视频" : kind === "product" ? "更换商品" : "更换模特";
  return <div className="asset-card">
    <div className="asset-thumb"><img src={image} alt=""/>{kind === "video" && <i><Play fill="currentColor"/></i>}</div>
    <div className="asset-copy">
      <b>{title}</b><span>{meta}</span><small><CheckCircle2/> 已上传</small>
      <button onClick={() => input.current?.click()}><Upload/>{action}</button>
    </div>
    {kind === "model" && <IconButton label="移除模特素材" className="asset-delete" onClick={() => toast("模特素材已移除，静态预览仍保留")}><Trash2/></IconButton>}
    <input ref={input} className="sr-only" type="file" accept={kind === "product" ? "image/*" : "video/*,image/*"} onChange={e => e.target.files?.[0] && toast(`${e.target.files[0].name} 已加入任务`)}/>
  </div>;
}

function SelectRow({ label, value, children }) {
  return <label className="select-row"><span>{label}</span><select defaultValue={value}>{children}</select><ChevronDown/></label>;
}

function SettingsPanel({ ratio, setRatio, advanced, setAdvanced, status, generate, toast }) {
  return <section className="settings-panel">
    <div className="settings-scroll">
      <div className="settings-group"><FieldLabel>参考视频</FieldLabel><AssetCard kind="video" title="爆款视频示例.mp4" meta="00:28 · 16:9 · 1080P" image="./assets/reference-tumbler.png" toast={toast}/></div>
      <div className="settings-group"><FieldLabel>替换商品</FieldLabel><AssetCard kind="product" title="保温吸管杯 890ml" meta="SKU · BT-80-TQ" image="./assets/result-tumbler.png" toast={toast}/></div>
      <div className="settings-group"><FieldLabel optional>模特素材</FieldLabel><AssetCard kind="model" title="健身女孩_笑容.mov" meta="00:15 · 1080P" image="./assets/model-tumbler.png" toast={toast}/></div>
      <div className="settings-group">
        <FieldLabel>输出设置</FieldLabel>
        <div className="ratio-picker">{["9:16","16:9","1:1"].map(v => <button key={v} className={ratio === v ? "active" : ""} onClick={() => setRatio(v)}>{v}</button>)}</div>
        <SelectRow label="分辨率" value="1080P"><option>1080P</option><option>720P</option><option>2K</option></SelectRow>
        <SelectRow label="视频时长" value="自动匹配（约28s）"><option>自动匹配（约28s）</option><option>15 秒精简版</option><option>45 秒完整版</option></SelectRow>
        <SelectRow label="语言 / 字幕" value="中文（默认）"><option>中文（默认）</option><option>英文</option><option>不添加字幕</option></SelectRow>
      </div>
      <div className={`advanced-card ${advanced ? "open" : ""}`}>
        <button onClick={() => setAdvanced(v => !v)}><span><Settings2/>高级设置</span><ChevronDown/></button>
        {advanced ? <div className="advanced-body"><label><span>镜头节奏</span><input type="range" min="1" max="5" defaultValue="3"/></label><label><span>保留原片背景音乐</span><input type="checkbox" defaultChecked/></label></div> : <p>转场方式、镜头时长微调、背景音乐等</p>}
      </div>
    </div>
    <footer><button className="primary" disabled={status === "loading"} onClick={generate}>{status === "loading" ? <><i className="spinner"/>正在生成片段</> : <><WandSparkles/>生成复刻视频</>}</button><span>{status === "success" ? "本次任务已完成" : "本地演示 · 不调用模型 · 不扣积分"}</span></footer>
  </section>;
}

function Stepper({ active, status }) {
  return <section className="stepper" aria-label="任务进度">{steps.map(([name, detail], i) => {
    const done = status === "success" || i < active;
    const current = status !== "success" && i === active;
    return <div className={`step ${done ? "done" : ""} ${current ? "current" : ""}`} key={name}>
      <span className="step-dot">{done ? <Check/> : i + 1}</span><div><b>{name}</b><small>{status === "success" && i === 3 ? "已完成" : detail}</small></div>{i < 3 && <i className="step-line"><em/></i>}
    </div>;
  })}</section>;
}

function ReferencePreview({ status }) {
  const [playing, setPlaying] = useState(false);
  return <div className="preview-card">
    <div className="section-title"><div><b>参考视频预览</b><small>原片 00:28</small></div><span><BadgeCheck/>已完成拆解</span></div>
    <div className="video-frame">
      <img src="./assets/reference-tumbler.png" alt="青绿色保温杯参考视频画面"/>
      <button className="center-play" onClick={() => setPlaying(v => !v)}>{playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button>
      <div className="controls"><button onClick={() => setPlaying(v => !v)}>{playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><span>00:{playing ? "09" : "03"} / 00:28</span><i><em style={{width: playing ? "38%" : "18%"}}/></i><Volume2/><Maximize2/></div>
      {status === "loading" && <div className="processing"><i className="spinner light"/><b>正在生成新片段</b><small>镜头结构与商品素材已锁定</small></div>}
    </div>
  </div>;
}

function ResultPreview({ status }) {
  return <div className={`result-card ${status === "success" ? "ready" : ""}`}>
    <div className="section-title"><div><b>复刻效果预览</b><small>{status === "success" ? "生成结果" : "静态示意"}</small></div>{status === "success" && <IconButton label="下载结果"><Download/></IconButton>}</div>
    <div className="result-frame"><img src="./assets/result-tumbler.png" alt="复刻后的电商视频画面"/><div className="ad-copy"><small>ALL DAY TEMPERATURE</small><b>随时出发<br/>轻盈一整天</b></div>{status !== "success" && <div className="result-mask"><Sparkles/>生成后显示动态预览</div>}</div>
    <p>画面仅用于界面演示，接入服务后显示真实视频结果。</p>
  </div>;
}

function Storyboard({ selected, setSelected, toast }) {
  return <section className="storyboard">
    <div className="storyboard-head"><div><b>镜头拆解与编辑</b><small>共 5 个镜头</small></div><div><button onClick={() => toast("已新增一个空白镜头位")}><Plus/>添加镜头</button><button onClick={() => toast("当前已是列表视图")}><List/>列表视图</button></div></div>
    <div className="shot-track">{shots.map(([title, detail, duration, image, action, crop], i) => <div className="shot-slot" key={title}>
      <article className={`shot-card ${selected === i ? "selected" : ""}`} onClick={() => setSelected(i)}>
        <div className="shot-meta"><span>{i+1}</span><small>{duration}</small><IconButton label={`编辑${title}`}><Pencil/></IconButton><IconButton label="更多操作"><MoreHorizontal/></IconButton></div>
        <div className="shot-image"><img src={image} alt="" style={{objectPosition: crop}}/></div>
        <div className="shot-copy"><b>{title}</b><span>{detail}</span></div>
        <button className="shot-action" onClick={e => {e.stopPropagation(); toast(`${title}的${action}面板已准备好`);}}><RefreshCw/>{action}</button><GripVertical className="grip"/>
      </article>{i < 4 && <ChevronRight className="shot-arrow"/>}
    </div>)}</div>
    <div className="timeline"><i><em/></i><span>总时长：28.8s</span><b>建议 15s–60s</b><small>拖拽可调整镜头顺序</small></div>
  </section>;
}

function GuideModal({ guide, close }) {
  useEffect(() => {
    const closeOnEscape = event => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [close]);

  return <div className="modal-backdrop" onMouseDown={close}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="tool-guide-title" onMouseDown={event => event.stopPropagation()}>
    <header><div><small>WORKFLOW</small><h2 id="tool-guide-title">{guide.title}</h2></div><IconButton label="关闭" onClick={close}><X/></IconButton></header>
    <div className="guide-list">{guide.steps.map(([number, title, description]) => <div key={number}><span>{number}</span><p><b>{title}</b><small>{description}</small></p></div>)}</div>
  </section></div>;
}

const WORKSPACE_TOOL_IDS = new Set([
  "home",
  "assets", "materials", "characters", "text-chat", "audio-transcription",
  "image-call", "image-decompose", "generate", "digital-human", "replicate", "one-click-remake",
  "data-collect", "settings",
  "shot-timeline-test",
]);

function workspaceSessionKey(userId) {
  return `yingyan.workspace-session.${String(userId || "anonymous")}`;
}

function readWorkspaceSession(userId) {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(workspaceSessionKey(userId)) || "{}");
    // Keep existing browser sessions on the unified remake workspace.
    if (stored.activeTool === "one-click-remake-turbo") stored.activeTool = "one-click-remake";
    return {
      activeTool: WORKSPACE_TOOL_IDS.has(stored.activeTool) ? stored.activeTool : "generate",
      dataMode: ["resolver", "breakdown"].includes(stored.dataMode) ? stored.dataMode : "resolver",
    };
  } catch {
    return { activeTool: "generate", dataMode: "resolver" };
  }
}

function WorkspaceRoute({ active, children }) {
  return <div className="workspace-route" style={{ display: active ? "contents" : "none" }} aria-hidden={!active}>{children}</div>;
}

function WorkspaceApp({ currentUser, onLogout }) {
  const [initialSession] = useState(() => readWorkspaceSession(currentUser?.id));
  const [expanded, setExpanded] = useState(() => !window.matchMedia('(max-width: 760px)').matches);
  const wideNavigation = useRef(true);
  const mainRef = useRef(null);
  const focusedTool = useRef('home');
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 760px)');
    const resizeNavigation = () => setExpanded(previous => {
      if (narrow.matches) { wideNavigation.current = previous; return false; }
      return wideNavigation.current;
    });
    narrow.addEventListener('change', resizeNavigation);
    return () => narrow.removeEventListener('change', resizeNavigation);
  }, []);
  const [activeTool, setActiveTool] = useState('home');
  const [homePrefills, setHomePrefills] = useState({});
  const homePrefillSequence = useRef(0);
  const prefillFromHome = (tool, prompt, parameters) => {
    const request = { id: ++homePrefillSequence.current, prompt, parameters };
    setHomePrefills(current => ({ ...current, [tool]: request }));
    navigateTool(tool);
  };
  const [replacementEntryVersion, setReplacementEntryVersion] = useState(0);
  const [remakeEntryVersion, setRemakeEntryVersion] = useState(0);
  const [dataEntryVersion, setDataEntryVersion] = useState(0);
  const [openRecordRequests, setOpenRecordRequests] = useState({});
  useEffect(() => {
    const openArchive = event => {
      const { workflowType, parentRecordId } = event.detail || {};
      const tool = ({ "digital-human": "digital-human", "one-click-remake": "one-click-remake", "one-click-remake-turbo": "one-click-remake", "video-replacement": "replicate", "shot-timeline": "shot-timeline-test", "image-decompose": "image-decompose", "video-breakdown": "data-collect", "character-reference": "characters" })[workflowType];
      if (!tool || typeof parentRecordId !== "string" || !parentRecordId) return;
      if (tool === "data-collect") setDataMode("breakdown");
      setOpenRecordRequests(current => ({ ...current, [tool]: { id: parentRecordId, nonce: `${Date.now()}-${Math.random()}` } }));
      setActiveTool(tool);
    };
    window.addEventListener("workspace:open-record", openArchive);
    return () => window.removeEventListener("workspace:open-record", openArchive);
  }, []);
  function navigateTool(tool) {
    if (tool === "data-collect") setDataEntryVersion(value => value + 1);
    if (tool === "replicate") setReplacementEntryVersion(value => value + 1);
    if (tool === "one-click-remake") setRemakeEntryVersion(value => value + 1);
    setActiveTool(tool);
    if (window.matchMedia('(max-width: 760px)').matches) setExpanded(false);
  }
  const [dataMode, setDataMode] = useState(initialSession.dataMode);
  const [visitedTools, setVisitedTools] = useState(() => new Set(['home']));
  const [ratio, setRatio] = useState("9:16");
  const [advanced, setAdvanced] = useState(false);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState("ready");
  const [active, setActive] = useState(1);
  const [toast, setToast] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const timers = useRef([]);

  const notify = (message) => {
    setToast(message);
    clearTimeout(timers.current.toast);
    timers.current.toast = setTimeout(() => setToast(""), 2800);
  };

  const generate = () => {
    setStatus("loading"); setActive(1); notify("任务已进入生成队列");
    timers.current.push(setTimeout(() => setActive(2), 900));
    timers.current.push(setTimeout(() => setActive(3), 1900));
    timers.current.push(setTimeout(() => {setStatus("success"); notify("复刻视频已生成，可以预览结果");}, 3000));
  };

  useEffect(() => () => {timers.current.forEach(clearTimeout); clearTimeout(timers.current.toast);}, []);

  useEffect(() => {
    if (!["resolver", "breakdown"].includes(dataMode)) {
      setDataMode("resolver");
      return;
    }
    setVisitedTools((current) => current.has(activeTool) ? current : new Set([...current, activeTool]));
    try {
      window.sessionStorage.setItem(workspaceSessionKey(currentUser?.id), JSON.stringify({ activeTool, dataMode }));
    } catch {
      // The in-memory keep-alive still preserves work when browser storage is unavailable.
    }
  }, [activeTool, dataMode, currentUser?.id]);

  useEffect(() => {
    if (!visitedTools.has(activeTool) || focusedTool.current === activeTool) return;
    let frame;
    const transferFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Native dialogs own focus while draft replacement is confirmed.
        if (focusedTool.current === activeTool || document.querySelector('dialog[open]')) return;
        mainRef.current?.focus({ preventScroll: true });
        focusedTool.current = activeTool;
      });
    };
    transferFocus();
    document.addEventListener('close', transferFocus, true);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('close', transferFocus, true); };
  }, [activeTool, visitedTools]);

  const isGenerate = activeTool === "generate";
  const isHome = activeTool === 'home';
  const isDigitalHuman = activeTool === "digital-human";
  const isReplicate = activeTool === "replicate";
  const isOneClickRemake = activeTool === "one-click-remake";
  const isText = activeTool === "text-chat";
  const isAudioTranscription = activeTool === "audio-transcription";
  const isImage = activeTool === "image-call";
  const isImageDecompose = activeTool === "image-decompose";
  const isAssets = activeTool === "assets";
  const isMaterials = activeTool === "materials";
  const isCharacters = activeTool === "characters";
  const isSettings = activeTool === "settings";
  const isData = activeTool === "data-collect";
  const isShotTimelineTest = activeTool === "shot-timeline-test";
  const activeGuide = TOOL_GUIDES[activeTool];
  const pageMeta = isText
    ? ["文字工具 · Developer Playground", "文本模型调用", "直接调用 OpenAI Compatible API，调试模型、原始参数、Thinking、SSE 流与 Token 指标。"]
    : isAudioTranscription
      ? ["文字工具 · Speech API", "音频转文字", "按当前服务商模板调用语音识别 API，支持音频与视频音轨转写、模型分类和本地运行记录。"]
    : isImage
      ? ["图像工具 · Developer Playground", "图像生成", "直接调用百炼原生图像 API，支持文生图、多参考图编辑、完整参数与请求审计。"]
    : isImageDecompose
      ? ["图像工具 · 视觉分析", "图像提示词拆解", "分析普通图片与电商详情长图，提取画面结构、商品卖点、文字内容和可复用生成提示词。"]
    : isAssets
      ? ["本地生产资产", "资产库", "统一浏览并保存所有图像与视频模型的历史输出。"]
    : isMaterials
      ? ["生产素材管理", "素材库", "统一管理可复用的商品、参考媒体与生产资料。"]
    : isCharacters
      ? ["角色资产管理", "角色库", "统一管理模特、数字人与品牌角色。"]
    : isData
      ? dataMode === "breakdown"
        ? ["数据工具 · 爆款拆解", "爆款视频拆解", ""]
        : ["数据工具 · 视频采集", "视频采集", "解析抖音等平台的真实视频链接，提取可播放视频与页面详情。"]
    : isSettings
      ? ["应用设置", "设置", "管理工作台数据、安全与共享积分。"]
      : isGenerate
        ? ["视频工具 · Developer Playground", "视频生成", "直接调用 Wan 3.0 原生异步 API，支持全模态输入、常用生产参数、任务轮询与本地资产归档。"]
        : isReplicate
          ? ["视频工具 · 内容替换", "视频内容替换", "上传原视频与替换素材，按原片动作和节奏生成真实替换视频；参考视频限制 1–15 秒。"]
        : isDigitalHuman
          ? ["视频工具 · 业务流程", "数字人口播", "上传人物图与口播稿，系统自动整理演绎规则并生成分镜；审核确认后进入视频生产。"]
        : ["视频工具 · 复刻工作台", "爆款视频复刻", "上传参考视频，智能拆解镜头并替换素材，一键生成同款视频。"];

  return <div className="app-shell">
    <a className="workspace-skip" href="#workspace-main" onClick={event=>{event.preventDefault();mainRef.current?.focus({preventScroll:true});}}>跳到主内容</a>
    <Sidebar expanded={expanded} setExpanded={setExpanded} toast={notify} activeTool={activeTool} setActiveTool={navigateTool} dataMode={dataMode} setDataMode={setDataMode} currentUser={currentUser} onLogout={onLogout}/>
    <main ref={mainRef} id="workspace-main" tabIndex={-1} aria-label={isHome ? '首页' : isShotTimelineTest ? '视频提示词拆解' : isOneClickRemake ? '一键做同款' : pageMeta[1]} className={`main-shell${isAudioTranscription ? " audio-transcription-main" : ""}${isData ? " data-collection-main" : ""}${isShotTimelineTest ? " shot-timeline-main" : ""}${isImageDecompose ? " image-decompose-main" : ""}${isOneClickRemake ? " one-click-remake-main" : ""}${isReplicate ? " video-replacement-main" : ""}${isDigitalHuman ? " digital-human-main" : ""}`}>
      {visitedTools.has('home') && <WorkspaceRoute active={isHome}><Homepage active={isHome} onNavigate={navigateTool} onPrefill={prefillFromHome}/></WorkspaceRoute>}
      {!isHome && !isSettings && !isAssets && !isMaterials && !isCharacters && !isText && !isImage && !isGenerate && !isAudioTranscription && !isDigitalHuman && !isReplicate && !isShotTimelineTest && !isImageDecompose && !isData && !isOneClickRemake && <header className="page-header"><div><span className="eyebrow"><i/>{pageMeta[0]}</span><h1>{pageMeta[1]}</h1>{pageMeta[2] && <p>{pageMeta[2]}</p>}</div>{activeGuide && <div className="header-actions"><button type="button" onClick={() => setGuideOpen(true)}><CircleHelp/>使用指南</button></div>}</header>}
      {visitedTools.has("text-chat") && <WorkspaceRoute active={isText}><TextWorkspace homePrefill={homePrefills['text-chat']} currentUser={currentUser} notify={notify} openSettings={() => setActiveTool("settings")}/></WorkspaceRoute>}
      {visitedTools.has("audio-transcription") && <WorkspaceRoute active={isAudioTranscription}><AudioTranscriptionWorkspace currentUser={currentUser} notify={notify} openSettings={() => setActiveTool("settings")}/></WorkspaceRoute>}
      {visitedTools.has("image-call") && <WorkspaceRoute active={isImage}><ImageWorkspace homePrefill={homePrefills['image-call']} currentUser={currentUser} notify={notify} openSettings={() => setActiveTool("settings")} openAssets={() => setActiveTool("assets")}/></WorkspaceRoute>}
      {visitedTools.has("image-decompose") && <WorkspaceRoute active={isImageDecompose}><ImageDecomposer openRecordRequest={openRecordRequests["image-decompose"]} notify={notify}/></WorkspaceRoute>}
      {visitedTools.has("assets") && <WorkspaceRoute active={isAssets}><AssetLibrary currentUser={currentUser} notify={notify}/></WorkspaceRoute>}
      {visitedTools.has("materials") && <WorkspaceRoute active={isMaterials}><MaterialLibrary currentUser={currentUser} notify={notify}/></WorkspaceRoute>}
      {visitedTools.has("characters") && <WorkspaceRoute active={isCharacters}><CharacterLibrary openRecordRequest={openRecordRequests.characters} currentUser={currentUser} notify={notify}/></WorkspaceRoute>}
      {visitedTools.has("data-collect") && <WorkspaceRoute active={isData}><DataCollection active={isData} openRecordRequest={openRecordRequests["data-collect"]} notify={notify} mode={dataMode} currentUser={currentUser} entryVersion={dataEntryVersion}/></WorkspaceRoute>}
      {visitedTools.has("settings") && <WorkspaceRoute active={isSettings}><SettingsPage notify={notify}/></WorkspaceRoute>}
      {visitedTools.has("shot-timeline-test") && <WorkspaceRoute active={isShotTimelineTest}><ShotTimelineWorkspace openRecordRequest={openRecordRequests["shot-timeline-test"]} active={isShotTimelineTest} notify={notify} openSettings={() => setActiveTool("settings")}/></WorkspaceRoute>}
      {visitedTools.has("generate") && <WorkspaceRoute active={isGenerate}><VideoGeneration homePrefill={homePrefills.generate} currentUser={currentUser} notify={notify} openAssets={() => setActiveTool("assets")}/></WorkspaceRoute>}
      {visitedTools.has("digital-human") && <WorkspaceRoute active={isDigitalHuman}><DigitalHumanWorkspace openRecordRequest={openRecordRequests["digital-human"]} notify={notify} openSettings={() => setActiveTool("settings")}/></WorkspaceRoute>}
      {visitedTools.has("replicate") && <WorkspaceRoute active={isReplicate}><VideoReplacementErrorBoundary openRecordRequest={openRecordRequests.replicate} notify={notify} active={isReplicate} entryVersion={replacementEntryVersion}/></WorkspaceRoute>}
      {visitedTools.has("one-click-remake") && <WorkspaceRoute active={activeTool === "one-click-remake"}><OneClickRemakeWorkspace openRecordRequest={openRecordRequests["one-click-remake"]} active={activeTool === "one-click-remake"} entryVersion={remakeEntryVersion} notify={notify} openSettings={() => setActiveTool("settings")} openVideoGeneration={() => setActiveTool("generate")}/></WorkspaceRoute>}
      {!WORKSPACE_TOOL_IDS.has(activeTool) && <>
        <Stepper active={active} status={status}/>
        <div className="workspace-grid">
          <SettingsPanel ratio={ratio} setRatio={setRatio} advanced={advanced} setAdvanced={setAdvanced} status={status} generate={generate} toast={notify}/>
          <section className="result-workspace"><div className="preview-grid"><ReferencePreview status={status}/><ResultPreview status={status}/></div><Storyboard selected={selected} setSelected={setSelected} toast={notify}/><button className="wide-settings" onClick={() => setAdvanced(v => !v)}><span><Settings2/><b>高级设置</b><small>镜头时长微调、转场效果、背景音乐、字幕样式等</small></span><ChevronRight/></button></section>
        </div>
      </>}
    </main>
    <div className="workspace-announcements" role="status" aria-live="polite" aria-atomic="true">{toast && <div className="toast"><CheckCircle2 aria-hidden="true"/>{toast}</div>}</div>
    {guideOpen && activeGuide && <GuideModal guide={activeGuide} close={() => setGuideOpen(false)}/>}
  </div>;
}

export function App() {
  return <AuthGate>{({ currentUser, logout }) => <WorkspaceApp key={currentUser.id} currentUser={currentUser} onLogout={logout} />}</AuthGate>;
}
import { SquarePen } from "lucide-react";
