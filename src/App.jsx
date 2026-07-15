import { useEffect, useRef, useState } from "react";
import {
  BadgeCheck, Bell, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Code2,
  CircleHelp, ClipboardList, Download, FileVideo, FolderOpen,
  GripVertical, House, Image, Layers3, List, Maximize2, MoreHorizontal, Pause,
  Pencil, Play, Plus, RefreshCw, Scissors, Settings, Settings2, Sparkles, Trash2,
  Type, Upload, Users, Video, Volume2, WandSparkles, X,
} from "lucide-react";
import { VideoGeneration } from "./VideoGeneration.jsx";
import { TextWorkspace } from "./TextWorkspace.jsx";
import { ImageWorkspace } from "./ImageWorkspace.jsx";
import { AssetLibrary } from "./AssetLibrary.jsx";
import { SettingsPage } from "./SettingsPage.jsx";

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

function IconButton({ label, children, className = "", onClick }) {
  return <button className={`icon-button ${className}`} type="button" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}

function Sidebar({ expanded, setExpanded, toast, openRecords, activeTool, setActiveTool }) {
  const [textOpen, setTextOpen] = useState(true);
  const [imageOpen, setImageOpen] = useState(true);
  const [videoOpen, setVideoOpen] = useState(true);
  const future = (name) => toast(`${name}会沿用当前产品框架继续接入`);
  const toggleSection = (setOpen) => {
    if (!expanded) {
      setExpanded(true);
      return;
    }
    setOpen(value => !value);
  };
  return (
    <aside className={`sidebar ${expanded ? "is-expanded" : "is-compact"}`}>
      <div className="brand" aria-label="鲸鱼 AI">
        <span className="brand-logo-frame"><img className="brand-logo" src="./assets/whale-ai-logo.png" alt="鲸鱼 AI"/></span>
      </div>
      <nav aria-label="全局功能导航">
        <button className="nav-item" aria-label="首页" title="首页" onClick={() => future("首页")}><House/><span>首页</span></button>
        <button className={`nav-item ${activeTool === "assets" ? "active" : ""}`} aria-label="资产库" title="资产库" onClick={() => setActiveTool("assets")}><FolderOpen/><span>资产库</span></button>
        <button className={`nav-item ${activeTool === "materials" ? "active" : ""}`} aria-label="素材库" title="素材库" onClick={() => setActiveTool("materials")}><Layers3/><span>素材库</span></button>
        <button className={`nav-item ${activeTool === "characters" ? "active" : ""}`} aria-label="角色库" title="角色库" onClick={() => setActiveTool("characters")}><Users/><span>角色库</span></button>
        <div className="nav-rule" />
        <button className={`nav-item nav-section ${activeTool === "text-chat" ? "section-active" : ""}`} aria-label="文字工具" title="文字工具" aria-expanded={expanded && textOpen} onClick={() => toggleSection(setTextOpen)}><Type/><span>文字工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && textOpen && <div className="nav-children">
          <button className={activeTool === "text-chat" ? "active" : ""} aria-label="文本模型调用" title="文本模型调用" onClick={() => setActiveTool("text-chat")}><Code2/><span>文本模型调用</span></button>
          <button aria-label="商品标题" title="商品标题" onClick={() => future("商品标题生成")}><Type/><span>商品标题</span></button>
          <button aria-label="营销脚本" title="营销脚本" onClick={() => future("营销脚本")}><ClipboardList/><span>营销脚本</span></button>
        </div>}
        <button className={`nav-item nav-section ${activeTool === "image-call" ? "section-active" : ""}`} aria-label="图像工具" title="图像工具" aria-expanded={expanded && imageOpen} onClick={() => toggleSection(setImageOpen)}><Image/><span>图像工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && imageOpen && <div className="nav-children">
          <button className={activeTool === "image-call" ? "active" : ""} aria-label="图像模型调用" title="图像模型调用" onClick={() => setActiveTool("image-call")}><Code2/><span>图像模型调用</span></button>
          <button aria-label="商品图生成" title="商品图生成" onClick={() => future("商品图生成")}><Sparkles/><span>商品图生成</span></button>
          <button aria-label="背景替换" title="背景替换" onClick={() => future("背景替换")}><RefreshCw/><span>背景替换</span></button>
        </div>}
        <button className={`nav-item nav-section ${activeTool === "generate" || activeTool === "replicate" ? "section-active" : ""}`} aria-label="视频工具" title="视频工具" aria-expanded={expanded && videoOpen} onClick={() => toggleSection(setVideoOpen)}><Video/><span>视频工具</span><ChevronDown className="nav-tail"/></button>
        {expanded && videoOpen && <div className="nav-children">
          <button className={activeTool === "generate" ? "active" : ""} aria-label="视频模型调用" title="视频模型调用" onClick={() => setActiveTool("generate")}><Code2/><span>视频模型调用</span></button>
          <button className={activeTool === "replicate" ? "active" : ""} aria-label="爆款视频复刻" title="爆款视频复刻" onClick={() => setActiveTool("replicate")}><RefreshCw/><span>爆款视频复刻</span></button>
          <button aria-label="AI 分镜" title="AI 分镜" onClick={() => future("AI 分镜")}><Layers3/><span>AI 分镜</span></button>
          <button aria-label="智能剪辑" title="智能剪辑" onClick={() => future("智能剪辑")}><Scissors/><span>智能剪辑</span></button>
        </div>}
        <div className="nav-bottom-actions">
          <div className="nav-rule" />
          <button className="nav-item" aria-label="任务记录" title="任务记录" onClick={openRecords}><ClipboardList/><span>任务记录</span></button>
          <button className={`nav-item ${activeTool === "settings" ? "active" : ""}`} aria-label="设置" title="设置" onClick={() => setActiveTool("settings")}><Settings/><span>设置</span></button>
        </div>
      </nav>
      <div className="sidebar-footer">
        <div className="team"><span><Users/></span><div><small>团队空间</small><b>市场运营部</b></div></div>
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

function Modal({ type, close, activeTool }) {
  const guide = type === "guide";
  const wanGuide = activeTool === "generate";
  const textGuide = activeTool === "text-chat";
  const imageGuide = activeTool === "image-call";
  return <div className="modal-backdrop" onMouseDown={close}><section className="modal" role="dialog" aria-modal="true" onMouseDown={e => e.stopPropagation()}>
    <header><div><small>{guide ? "WORKFLOW" : "TASKS"}</small><h2>{guide ? "快速使用指南" : "最近任务"}</h2></div><IconButton label="关闭" onClick={close}><X/></IconButton></header>
    {guide ? <div className="guide-list">{(textGuide ? [["01","填写可见消息","System message 可编辑或清空，User message 原样发送，不会追加隐藏文本。"],["02","设置原始 API 参数","Thinking 默认明确关闭；其他留空字段不发送，填写后才直接映射到请求。"],["03","查验流与 SQL 记录","Request、Response、Token、耗时和流式分片可查验，完成后写入 SQLite。"]] : imageGuide ? [["01","填写提示词","无参考图时执行文生图；上传 1–3 张参考图后自动改为编辑或多图融合。"],["02","设置图像参数","常用 Qwen 参数直接可见，OpenAI Images 与服务商扩展字段放在高级兼容区。"],["03","查验图像与记录","右侧显示真实图像、Request、Response 与耗时，成功调用会写入 SQLite。"]] : wanGuide ? [["01","选择模型与输入模式","Wan 3.0 的文生、首尾帧、全模态参考、编辑与延长共享同一异步端点。"],["02","上传素材并设置常用参数","基础阶段可直接调整比例、画质、时长和音频；兼容字段保留在高级阶段。"],["03","创建任务并管理资产","右侧只展示真实任务状态与最近生成视频，结果自动加入本地资产索引。"]] : [["01","上传参考视频","建议选择 15 至 60 秒、镜头逻辑清晰的电商视频。"],["02","替换商品与模特","保留原片节奏，只替换指定的业务素材。"],["03","确认镜头后生成","生成前可调整单个镜头和输出比例。"]]).map(([n,t,d]) => <div key={n}><span>{n}</span><p><b>{t}</b><small>{d}</small></p></div>)}</div> : <div className="task-list">{[["保温杯夏季投放版","处理中","今天 14:32"],["瑜伽服通勤场景","已完成","昨天 18:06"],["户外水杯横版","已完成","8 月 26 日"]].map(([t,s,d]) => <button key={t}><span><FileVideo/></span><p><b>{t}</b><small>{d}</small></p><em className={s === "处理中" ? "pending" : ""}>{s}</em></button>)}</div>}
  </section></div>;
}

export function App() {
  const [expanded, setExpanded] = useState(true);
  const [activeTool, setActiveTool] = useState("generate");
  const [ratio, setRatio] = useState("9:16");
  const [advanced, setAdvanced] = useState(false);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState("ready");
  const [active, setActive] = useState(1);
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState(null);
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
  const isText = activeTool === "text-chat";
  const isImage = activeTool === "image-call";
  const isAssets = activeTool === "assets";
  const isMaterials = activeTool === "materials";
  const isCharacters = activeTool === "characters";
  const isSettings = activeTool === "settings";
  const pageMeta = isText
    ? ["文字工具 · Developer Playground", "文本模型调用", "直接调用 OpenAI Compatible API，调试模型、原始参数、Thinking、SSE 流与 Token 指标。"]
    : isImage
      ? ["图像工具 · Developer Playground", "图像模型调用", "直接调用百炼原生图像 API，支持文生图、多参考图编辑、完整参数与请求审计。"]
    : isAssets
      ? ["本地生产资产", "资产库", "统一浏览并保存所有图像与视频模型的历史输出。"]
    : isMaterials
      ? ["生产素材管理", "素材库", "统一管理可复用的商品、参考媒体与生产资料。"]
    : isCharacters
      ? ["角色资产管理", "角色库", "统一管理模特、数字人与品牌角色。"]
    : isSettings
      ? ["应用设置 · 本地模式", "设置", "统一管理模型服务商、API Key、默认模型和本地数据。"]
      : isGenerate
        ? ["视频工具 · Developer Playground", "视频模型调用", "直接调用 Wan 3.0 原生异步 API，支持全模态输入、常用生产参数、任务轮询与本地资产归档。"]
        : ["视频工具 · 复刻工作台", "爆款视频复刻", "上传参考视频，智能拆解镜头并替换素材，一键生成同款视频。"];

  return <div className="app-shell">
    <Sidebar expanded={expanded} setExpanded={setExpanded} toast={notify} openRecords={() => setModal("records")} activeTool={activeTool} setActiveTool={setActiveTool}/>
    <main className="main-shell">
      <header className="page-header"><div><span className="eyebrow"><i/>{pageMeta[0]}</span><h1>{pageMeta[1]}</h1><p>{pageMeta[2]}</p></div><div className="header-actions"><IconButton label="通知"><Bell/></IconButton>{!isSettings && !isAssets && !isMaterials && !isCharacters && <button onClick={() => setModal("guide")}><CircleHelp/>使用指南</button>}<button onClick={() => setModal("records")}><ClipboardList/>任务记录</button></div></header>
      {isText ? <TextWorkspace notify={notify} openSettings={() => setActiveTool("settings")}/> : isImage ? <ImageWorkspace notify={notify} openSettings={() => setActiveTool("settings")} openAssets={() => setActiveTool("assets")}/> : isAssets ? <AssetLibrary notify={notify}/> : isMaterials || isCharacters ? <CollectionPlaceholder kind={activeTool} openAssets={() => setActiveTool("assets")}/> : isSettings ? <SettingsPage notify={notify}/> : isGenerate ? <VideoGeneration notify={notify} openAssets={() => setActiveTool("assets")}/> : <>
        <Stepper active={active} status={status}/>
        <div className="workspace-grid">
          <SettingsPanel ratio={ratio} setRatio={setRatio} advanced={advanced} setAdvanced={setAdvanced} status={status} generate={generate} toast={notify}/>
          <section className="result-workspace"><div className="preview-grid"><ReferencePreview status={status}/><ResultPreview status={status}/></div><Storyboard selected={selected} setSelected={setSelected} toast={notify}/><button className="wide-settings" onClick={() => setAdvanced(v => !v)}><span><Settings2/><b>高级设置</b><small>镜头时长微调、转场效果、背景音乐、字幕样式等</small></span><ChevronRight/></button></section>
        </div>
      </>}
    </main>
    {toast && <div className="toast"><CheckCircle2/>{toast}</div>}
    {modal && <Modal type={modal} activeTool={activeTool} close={() => setModal(null)}/>}
  </div>;
}
