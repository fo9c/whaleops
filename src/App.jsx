import { useEffect, useRef, useState } from "react";
import {
  AudioLines, BadgeCheck, BarChart3, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Code2,
  CircleHelp, ClipboardList, Download, FolderOpen,
  Database,
  GripVertical, House, Image, Layers3, List, Maximize2, MoreHorizontal, Pause,
  LogOut, Mic2, Pencil, Play, Plus, RefreshCw, ScanSearch, Scissors, Settings, Settings2, Sparkles, Trash2,
  Type, Upload, Users, Video, Volume2, WandSparkles, X,
} from "lucide-react";
import { VideoGeneration } from "./VideoGeneration.jsx";
import { TextWorkspace } from "./TextWorkspace.jsx";
import { AudioTranscriptionWorkspace } from "./AudioTranscriptionWorkspace.jsx";
import { ImageWorkspace } from "./ImageWorkspace.jsx";
import { ImageDecomposer } from "./ImageDecomposer.jsx";
import { AssetLibrary } from "./AssetLibrary.jsx";
import { CharacterLibrary, MaterialLibrary } from "./CollectionLibraries.jsx";
import { SettingsPage } from "./SettingsPage.jsx";
import { DataCollection } from "./DataCollection.jsx";
import { DigitalHumanWorkspace } from "./DigitalHumanWorkspace.jsx";
import { AuthGate, authToneForUser, authUserInitials } from "./AuthGate.jsx";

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
    title: "图像模型调用指南",
    steps: [
      ["01", "确定比例、画质与提示词", "在基础参数中先选择画面比例和画质，再描述主体、场景、风格及需要保留的细节。"],
      ["02", "按需添加参考图", "不上传参考图时执行文生图；可直接上传 1–3 张参考图进行编辑或融合，无需先存入资产库。"],
      ["03", "跟踪生成并查看详情", "提交后任务卡会立即出现在历史作品中；完成后可预览、下载，并在详情里核对参数、参考图和运行信息。"],
    ],
  },
  "image-decompose": {
    title: "图片拆解使用指南",
    steps: [
      ["01", "上传普通图片或详情长图", "系统读取原始尺寸并自动判断是否为长图；详情长图会保留原始阅读顺序，不会压缩成一次识别。"],
      ["02", "选择分析类型与精度", "智能识别适合多数图片；商品详情长图会着重提取页面结构、文案、商品卖点和转化逻辑。"],
      ["03", "核对并复用提示词", "查看主体、构图、光线、文字和卖点拆解，复制完整提示词用于后续图像生成。"],
    ],
  },
  generate: {
    title: "视频模型调用指南",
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
    title: "爆款视频复刻指南",
    steps: [
      ["01", "准备参考视频", "上传镜头逻辑清晰的参考视频，并补充需要替换的商品、模特或业务素材。"],
      ["02", "检查镜头拆解", "确认拆解后的镜头顺序、素材对应关系和输出比例，必要时逐镜头调整替换内容。"],
      ["03", "生成并检查结果", "确认设置后创建复刻任务；生成完成后在预览区检查画面与节奏，再下载最终视频。"],
    ],
  },
  "data-collect": {
    title: "视频链接解析指南",
    steps: [
      ["01", "粘贴固定作品链接", "粘贴受支持短视频平台的完整作品链接；系统按 URL 规则自动识别平台、链接类型和内容 ID。"],
      ["02", "完成平台登录校验", "解析前会检查对应平台的独立登录会话。若登录缺失、过期或遇到登录墙，请在打开的平台窗口中手动完成登录或验证。"],
      ["03", "核对真实解析结果", "页面只展示实际读取到的作品信息；仅在发布者与平台允许下载时，提供本机下载操作。"],
    ],
  },
};

function IconButton({ label, children, className = "", onClick }) {
  return <button className={`icon-button ${className}`} type="button" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}

function Sidebar({ expanded, setExpanded, toast, activeTool, setActiveTool, currentUser, onLogout }) {
  const [textOpen, setTextOpen] = useState(true);
  const [imageOpen, setImageOpen] = useState(true);
  const [videoOpen, setVideoOpen] = useState(true);
  const [dataOpen, setDataOpen] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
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
          <button className="nav-item" aria-label="首页" title="首页" onClick={() => future("首页")}><House/><span>首页</span></button>
          <button className={`nav-item ${activeTool === "assets" ? "active" : ""}`} aria-label="资产库" title="资产库" onClick={() => setActiveTool("assets")}><FolderOpen/><span>资产库</span></button>
          <button className={`nav-item ${activeTool === "materials" ? "active" : ""}`} aria-label="素材库" title="素材库" onClick={() => setActiveTool("materials")}><Layers3/><span>素材库</span></button>
          <button className={`nav-item ${activeTool === "characters" ? "active" : ""}`} aria-label="角色库" title="角色库" onClick={() => setActiveTool("characters")}><Users/><span>角色库</span></button>
          <div className="nav-rule" />
        </div>
        <div className="nav-scroll-region" ref={navRef}>
        <button className={`nav-item nav-section ${activeTool === "text-chat" || activeTool === "audio-transcription" ? "section-active" : ""}`} aria-label="文字工具" title="文字工具" aria-expanded={expanded && textOpen} onClick={() => toggleSection(setTextOpen)}><Type/><span>文字工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && textOpen && <div className="nav-children">
          <button className={activeTool === "text-chat" ? "active" : ""} aria-label="文本模型调用" title="文本模型调用" onClick={() => setActiveTool("text-chat")}><Code2/><span>文本模型调用</span></button>
          <button className={activeTool === "audio-transcription" ? "active" : ""} aria-label="音频转文字" title="音频转文字" onClick={() => setActiveTool("audio-transcription")}><AudioLines/><span>音频转文字</span></button>
          <button aria-label="商品标题" title="商品标题" onClick={() => future("商品标题生成")}><Type/><span>商品标题</span></button>
          <button aria-label="营销脚本" title="营销脚本" onClick={() => future("营销脚本")}><ClipboardList/><span>营销脚本</span></button>
        </div>}
        <button className={`nav-item nav-section ${activeTool === "image-call" || activeTool === "image-decompose" ? "section-active" : ""}`} aria-label="图像工具" title="图像工具" aria-expanded={expanded && imageOpen} onClick={() => toggleSection(setImageOpen)}><Image/><span>图像工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && imageOpen && <div className="nav-children">
          <button className={activeTool === "image-call" ? "active" : ""} aria-label="图像模型调用" title="图像模型调用" onClick={() => setActiveTool("image-call")}><Code2/><span>图像模型调用</span></button>
          <button className={activeTool === "image-decompose" ? "active" : ""} aria-label="图片拆解" title="图片拆解" onClick={() => setActiveTool("image-decompose")}><ScanSearch/><span>图片拆解</span></button>
          <button aria-label="商品图生成" title="商品图生成" onClick={() => future("商品图生成")}><Sparkles/><span>商品图生成</span></button>
          <button aria-label="背景替换" title="背景替换" onClick={() => future("背景替换")}><RefreshCw/><span>背景替换</span></button>
        </div>}
        <button className={`nav-item nav-section ${activeTool === "generate" || activeTool === "digital-human" || activeTool === "replicate" ? "section-active" : ""}`} aria-label="视频工具" title="视频工具" aria-expanded={expanded && videoOpen} onClick={() => toggleSection(setVideoOpen)}><Video/><span>视频工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && videoOpen && <div className="nav-children">
          <button className={activeTool === "generate" ? "active" : ""} aria-label="视频模型调用" title="视频模型调用" onClick={() => setActiveTool("generate")}><Code2/><span>视频模型调用</span></button>
          <button className={activeTool === "digital-human" ? "active" : ""} aria-label="数字人口播" title="数字人口播" onClick={() => setActiveTool("digital-human")}><Mic2/><span>数字人口播</span></button>
          <button className={activeTool === "replicate" ? "active" : ""} aria-label="爆款视频复刻" title="爆款视频复刻" onClick={() => setActiveTool("replicate")}><RefreshCw/><span>爆款视频复刻</span></button>
          <button aria-label="AI 分镜" title="AI 分镜" onClick={() => future("AI 分镜")}><Layers3/><span>AI 分镜</span></button>
          <button aria-label="智能剪辑" title="智能剪辑" onClick={() => future("智能剪辑")}><Scissors/><span>智能剪辑</span></button>
        </div>}
        <button className={`nav-item nav-section ${activeTool === "data-collect" ? "section-active" : ""}`} aria-label="数据工具" title="数据工具" aria-expanded={expanded && dataOpen} onClick={() => toggleSection(setDataOpen)}><Database/><span>数据工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && dataOpen && <div className="nav-children">
          <button aria-label="数据分析" title="数据分析" onClick={() => future("数据分析")}><BarChart3/><span>数据分析</span></button>
          <button className={activeTool === "data-collect" ? "active" : ""} aria-label="数据采集" title="数据采集" onClick={() => setActiveTool("data-collect")}><Download/><span>数据采集</span></button>
        </div>}
        <div className="nav-bottom-actions">
          <div className="nav-rule" />
          <button className={`nav-item ${activeTool === "settings" ? "active" : ""}`} aria-label="设置" title="设置" onClick={() => setActiveTool("settings")}><Settings/><span>设置</span></button>
        </div>
        </div>
      </nav>
      <div className="sidebar-footer">
        <div className="user-profile" ref={profileRef}>
          {profileOpen && <div className="user-menu" role="menu">
            <div className="user-menu-current">
              <span className={`user-avatar tone-${authToneForUser(currentUser)}`}>{authUserInitials(currentUser?.name)}</span>
              <p><b>{currentUser?.name || "当前用户"}</b></p>
            </div>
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
    <footer><button className="primary" disabled={status === "loading"} onClick={generate}>{status === "loading" ? <><i className="spinner"/>正在生成片段</> : <><WandSparkles/>生成复刻视频</>}</button><span>{status === "success" ? "本次任务已完成" : "预计消耗 6 积分"}</span></footer>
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

function WorkspaceApp({ currentUser, onLogout }) {
  const [expanded, setExpanded] = useState(true);
  const [activeTool, setActiveTool] = useState("generate");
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

  const isGenerate = activeTool === "generate";
  const isDigitalHuman = activeTool === "digital-human";
  const isText = activeTool === "text-chat";
  const isAudioTranscription = activeTool === "audio-transcription";
  const isImage = activeTool === "image-call";
  const isImageDecompose = activeTool === "image-decompose";
  const isAssets = activeTool === "assets";
  const isMaterials = activeTool === "materials";
  const isCharacters = activeTool === "characters";
  const isSettings = activeTool === "settings";
  const isData = activeTool === "data-collect";
  const activeGuide = TOOL_GUIDES[activeTool];
  const pageMeta = isText
    ? ["文字工具 · Developer Playground", "文本模型调用", "直接调用 OpenAI Compatible API，调试模型、原始参数、Thinking、SSE 流与 Token 指标。"]
    : isAudioTranscription
      ? ["文字工具 · Speech API", "音频转文字", "按当前服务商模板调用语音识别 API，支持音频与视频音轨转写、模型分类和本地运行记录。"]
    : isImage
      ? ["图像工具 · Developer Playground", "图像模型调用", "直接调用百炼原生图像 API，支持文生图、多参考图编辑、完整参数与请求审计。"]
    : isImageDecompose
      ? ["图像工具 · 视觉分析", "图片拆解", "分析普通图片与电商详情长图，提取画面结构、商品卖点、文字内容和可复用生成提示词。"]
    : isAssets
      ? ["本地生产资产", "资产库", "统一浏览并保存所有图像与视频模型的历史输出。"]
    : isMaterials
      ? ["生产素材管理", "素材库", "统一管理可复用的商品、参考媒体与生产资料。"]
    : isCharacters
      ? ["角色资产管理", "角色库", "统一管理模特、数字人与品牌角色。"]
    : isData
      ? ["数据工具 · 数据采集", "视频链接解析", "粘贴固定作品链接，按 URL 规则自动识别平台与内容 ID；登录校验通过后读取真实视频信息。"]
    : isSettings
      ? ["应用设置 · 本地模式", "设置", "统一管理模型服务商、API Key、默认模型和本地数据。"]
      : isGenerate
        ? ["视频工具 · Developer Playground", "视频模型调用", "直接调用 Wan 3.0 原生异步 API，支持全模态输入、常用生产参数、任务轮询与本地资产归档。"]
        : isDigitalHuman
          ? ["视频工具 · 业务流程", "数字人口播", "上传人物图与口播稿，系统自动整理演绎规则并生成分镜；审核确认后进入视频生产。"]
        : ["视频工具 · 复刻工作台", "爆款视频复刻", "上传参考视频，智能拆解镜头并替换素材，一键生成同款视频。"];

  return <div className="app-shell">
    <Sidebar expanded={expanded} setExpanded={setExpanded} toast={notify} activeTool={activeTool} setActiveTool={setActiveTool} currentUser={currentUser} onLogout={onLogout}/>
    <main className="main-shell">
      <header className="page-header"><div><span className="eyebrow"><i/>{pageMeta[0]}</span><h1>{pageMeta[1]}</h1><p>{pageMeta[2]}</p></div>{activeGuide && <div className="header-actions"><button type="button" onClick={() => setGuideOpen(true)}><CircleHelp/>使用指南</button></div>}</header>
      {isText ? <TextWorkspace notify={notify} openSettings={() => setActiveTool("settings")}/> : isAudioTranscription ? <AudioTranscriptionWorkspace notify={notify} openSettings={() => setActiveTool("settings")}/> : isImage ? <ImageWorkspace notify={notify} openSettings={() => setActiveTool("settings")} openAssets={() => setActiveTool("assets")}/> : isImageDecompose ? <ImageDecomposer notify={notify}/> : isAssets ? <AssetLibrary notify={notify}/> : isMaterials ? <MaterialLibrary notify={notify}/> : isCharacters ? <CharacterLibrary notify={notify}/> : isData ? <DataCollection notify={notify}/> : isSettings ? <SettingsPage notify={notify}/> : isGenerate ? <VideoGeneration notify={notify} openAssets={() => setActiveTool("assets")}/> : isDigitalHuman ? <DigitalHumanWorkspace notify={notify} openSettings={() => setActiveTool("settings")}/> : <>
        <Stepper active={active} status={status}/>
        <div className="workspace-grid">
          <SettingsPanel ratio={ratio} setRatio={setRatio} advanced={advanced} setAdvanced={setAdvanced} status={status} generate={generate} toast={notify}/>
          <section className="result-workspace"><div className="preview-grid"><ReferencePreview status={status}/><ResultPreview status={status}/></div><Storyboard selected={selected} setSelected={setSelected} toast={notify}/><button className="wide-settings" onClick={() => setAdvanced(v => !v)}><span><Settings2/><b>高级设置</b><small>镜头时长微调、转场效果、背景音乐、字幕样式等</small></span><ChevronRight/></button></section>
        </div>
      </>}
    </main>
    {toast && <div className="toast"><CheckCircle2/>{toast}</div>}
    {guideOpen && activeGuide && <GuideModal guide={activeGuide} close={() => setGuideOpen(false)}/>}
  </div>;
}

export function App() {
  return <AuthGate>{({ currentUser, logout }) => <WorkspaceApp currentUser={currentUser} onLogout={logout} />}</AuthGate>;
}
