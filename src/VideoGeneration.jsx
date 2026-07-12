import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clipboard,
  Clock3,
  Code2,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Music2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Video,
  WandSparkles,
  XCircle,
} from "lucide-react";

const REGIONS = [
  ["cn-beijing", "华北 2（北京）"],
  ["ap-southeast-1", "新加坡"],
  ["ap-northeast-1", "东京"],
  ["eu-central-1", "法兰克福"],
  ["us-east-1", "弗吉尼亚"],
];

const MODES = [
  { id: "text", label: "文生视频", short: "仅提示词", icon: Sparkles },
  { id: "first", label: "首帧生视频", short: "1 张首帧", icon: ImageIcon },
  { id: "first-last", label: "首尾帧", short: "首帧 + 尾帧", icon: Film },
  { id: "reference", label: "全模态参考", short: "图 / 视频 / 音频", icon: WandSparkles },
  { id: "edit", label: "视频编辑", short: "参考视频改写", icon: Video },
  { id: "extend", label: "视频延长", short: "延续原视频", icon: Clock3 },
  { id: "document", label: "文件 / 网页", short: "理解内容再生成", icon: FileText },
];

const MEDIA_TYPES = {
  first_frame: { label: "首帧", accept: "image/*", icon: ImageIcon, max: 1 },
  last_frame: { label: "尾帧", accept: "image/*", icon: ImageIcon, max: 1 },
  reference_image: { label: "参考图片", accept: "image/*", icon: ImageIcon, max: 10 },
  reference_video: { label: "参考视频", accept: "video/mp4,video/quicktime", icon: Video, max: 5 },
  reference_audio: { label: "参考音频", accept: "audio/wav,audio/mpeg", icon: Music2, max: 5 },
  file: { label: "内容文件", accept: ".doc,.docx,.xls,.xlsx,.ppt,.pptx,.pdf,.txt,.md,.key,.pages,.numbers", icon: FileText, max: 1 },
  link: { label: "公开网页", accept: "", icon: Link2, max: 1 },
};

const HISTORY = [
  { title: "保温杯夏日投放", meta: "9:16 · 5s · 1080P", status: "已完成", image: "./assets/result-tumbler.png" },
  { title: "健身场景产品片", meta: "16:9 · 智能时长", status: "处理中", image: "./assets/model-tumbler.png" },
  { title: "商品多角度展示", meta: "1:1 · 8s · 720P", status: "已完成", image: "./assets/reference-tumbler.png" },
  { title: "新品故事短片", meta: "3:4 · 12s · 1080P", status: "失败", image: "./assets/result-tumbler.png" },
  { title: "户外使用场景", meta: "16:9 · 6s · 1080P", status: "已完成", image: "./assets/model-tumbler.png" },
];

function initialMediaFor(mode) {
  if (mode === "first") return [{ id: crypto.randomUUID(), type: "first_frame", url: "", name: "" }];
  if (mode === "first-last") return [
    { id: crypto.randomUUID(), type: "first_frame", url: "", name: "" },
    { id: crypto.randomUUID(), type: "last_frame", url: "", name: "" },
  ];
  if (mode === "reference") return [{ id: crypto.randomUUID(), type: "reference_image", url: "", name: "" }];
  if (mode === "edit" || mode === "extend") return [{ id: crypto.randomUUID(), type: "reference_video", url: "", name: "" }];
  if (mode === "document") return [{ id: crypto.randomUUID(), type: "file", url: "", name: "" }];
  return [];
}

function SectionTitle({ index, title, detail }) {
  return <div className="wan-section-title">
    <span>{index}</span>
    <div><b>{title}</b>{detail && <small>{detail}</small>}</div>
  </div>;
}

function SelectField({ label, value, onChange, children }) {
  return <label className="wan-field wan-select-field">
    <span>{label}</span>
    <div><select value={value} onChange={onChange}>{children}</select><ChevronDown/></div>
  </label>;
}

function Toggle({ label, detail, checked, onChange }) {
  return <button className="wan-toggle-row" type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
    <span><b>{label}</b>{detail && <small>{detail}</small>}</span>
    <i className={checked ? "on" : ""}><em/></i>
  </button>;
}

function MediaInput({ item, mode, index, onChange, onRemove, onUpload }) {
  const config = MEDIA_TYPES[item.type];
  const Icon = config.icon;
  const canChangeType = mode === "reference" || mode === "document";
  const typeOptions = mode === "reference"
    ? ["reference_image", "reference_video", "reference_audio"]
    : ["file", "link"];

  return <div className={`wan-media-item ${item.url ? "has-value" : ""}`}>
    <div className="wan-media-head">
      <span><Icon/>{config.label}{(mode === "reference" || mode === "first-last") && <small>{index + 1}</small>}</span>
      {canChangeType && <label><select value={item.type} onChange={(event) => onChange(item.id, { type: event.target.value, url: "", name: "" })}>
        {typeOptions.map((type) => <option key={type} value={type}>{MEDIA_TYPES[type].label}</option>)}
      </select><ChevronDown/></label>}
      {(mode === "reference" && index > 0) && <button type="button" aria-label="删除参考素材" onClick={() => onRemove(item.id)}><Trash2/></button>}
    </div>
    <label className="wan-url-field">
      <Link2/>
      <input value={item.url} onChange={(event) => onChange(item.id, { url: event.target.value, name: "" })} placeholder={item.type === "link" ? "粘贴可公开访问的网页链接" : "粘贴公网或 OSS 文件地址"}/>
    </label>
    {item.type !== "link" && <div className="wan-upload-line">
      <button type="button" onClick={() => onUpload(item.id)}><Upload/>选择本地文件</button>
      <small>{item.name ? `${item.name} · 已映射为预览地址` : "本地文件仅模拟映射，不会上传"}</small>
    </div>}
  </div>;
}

function StatusPill({ status }) {
  if (status === "处理中") return <span className="wan-history-status running"><LoaderCircle/>{status}</span>;
  if (status === "失败") return <span className="wan-history-status failed"><XCircle/>{status}</span>;
  return <span className="wan-history-status done"><Check/>{status}</span>;
}

function copyFallback(value) {
  const area = document.createElement("textarea");
  area.value = value;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

export function VideoGeneration({ notify }) {
  const [region, setRegion] = useState("cn-beijing");
  const [workspaceId, setWorkspaceId] = useState("");
  const [model, setModel] = useState("wan3.0-video");
  const [mode, setMode] = useState("text");
  const [prompt, setPrompt] = useState("一只青绿色保温杯置于清晨的健身房窗边，镜头缓慢推进，柔和自然光突出杯身质感与便携吸管设计。");
  const [media, setMedia] = useState([]);
  const [resolution, setResolution] = useState("1080P");
  const [ratio, setRatio] = useState("9:16");
  const [duration, setDuration] = useState(5);
  const [smartDuration, setSmartDuration] = useState(false);
  const [audio, setAudio] = useState(true);
  const [promptExtend, setPromptExtend] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [seed, setSeed] = useState(20260828);
  const [requestTab, setRequestTab] = useState("create");
  const [updatedAt, setUpdatedAt] = useState("实时同步");
  const [highlight, setHighlight] = useState(false);
  const uploadRefs = useRef({});
  const historyRef = useRef(null);

  const workspaceSegment = workspaceId.trim() || "{WorkspaceId}";
  const endpoint = `https://${workspaceSegment}.${region}.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis`;
  const queryEndpoint = `https://${workspaceSegment}.${region}.maas.aliyuncs.com/api/v1/tasks/{task_id}`;

  const requestBody = useMemo(() => {
    const input = {};
    if (prompt.trim()) input.prompt = prompt.trim();
    const validMedia = media.filter((item) => item.url.trim()).map(({ type, url }) => ({ type, url: url.trim() }));
    if (validMedia.length) input.media = validMedia;
    return {
      model,
      input,
      parameters: {
        resolution,
        ratio,
        duration: smartDuration ? -1 : Number(duration),
        audio,
        seed: Number(seed),
        prompt_extend: promptExtend,
        watermark,
      },
    };
  }, [audio, duration, media, model, prompt, promptExtend, ratio, resolution, seed, smartDuration, watermark]);

  const requestText = JSON.stringify(requestBody, null, 2);
  const missingMedia = mode !== "text" && media.some((item) => !item.url.trim());
  const checks = [
    { ok: Boolean(workspaceId.trim()), text: workspaceId.trim() ? "Workspace ID 已填写" : "待填写 Workspace ID" },
    { ok: false, text: "API Key 未配置，本页不会发送请求" },
    { ok: Boolean(prompt.trim() || media.some((item) => item.url.trim())), text: "prompt 与 media 至少填写一项" },
    ...(mode !== "text" ? [{ ok: !missingMedia, text: missingMedia ? "当前生成模式仍有参考素材未填写" : "参考素材已映射到 input.media" }] : []),
  ];

  function switchMode(nextMode) {
    setMode(nextMode);
    setMedia(initialMediaFor(nextMode));
    if (nextMode === "edit" || nextMode === "extend") setRatio("adaptive");
    notify(`${MODES.find((item) => item.id === nextMode).label}参数已载入`);
  }

  function updateMedia(id, patch) {
    setMedia((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function addReference() {
    const type = "reference_image";
    const typeCount = media.filter((item) => item.type === type).length;
    if (typeCount >= MEDIA_TYPES[type].max) return notify("参考图片最多添加 10 张");
    setMedia((items) => [...items, { id: crypto.randomUUID(), type, url: "", name: "" }]);
  }

  function handleFile(id, file) {
    if (!file) return;
    const previewUrl = `oss://dashscope-instant/preview/${encodeURIComponent(file.name)}`;
    updateMedia(id, { url: previewUrl, name: file.name });
    notify(`${file.name} 已映射到请求预览，尚未真实上传`);
  }

  async function copyValue(value, label) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else copyFallback(value);
      notify(`${label}已复制`);
    } catch {
      copyFallback(value);
      notify(`${label}已复制`);
    }
  }

  function refreshPreview() {
    setUpdatedAt(new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date()));
    setHighlight(true);
    window.setTimeout(() => setHighlight(false), 900);
    notify("请求预览已刷新，没有调用真实 API");
  }

  const modeConfig = MODES.find((item) => item.id === mode);

  return <div className="wan-layout">
    <aside className="wan-settings-panel" aria-label="WAN3 生成参数">
      <div className="wan-settings-scroll">
        <section className="wan-settings-section">
          <SectionTitle index="01" title="连接与模型" detail="密钥不会保存在界面中"/>
          <SelectField label="服务地域" value={region} onChange={(event) => setRegion(event.target.value)}>
            {REGIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </SelectField>
          <label className="wan-field">
            <span>Workspace ID</span>
            <input value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} placeholder="例如：ws_xxxxxxxxxxxx"/>
          </label>
          <SelectField label="模型版本" value={model} onChange={(event) => setModel(event.target.value)}>
            <option value="wan3.0-video">WAN 3.0 Video · 标准</option>
            <option value="wan3.0-video-prime">WAN 3.0 Video Prime · 高速</option>
          </SelectField>
          <div className="wan-key-state"><span><LockKeyhole/>API Key</span><b>未配置</b><small>测试阶段仅生成请求预览</small></div>
        </section>

        <section className="wan-settings-section">
          <SectionTitle index="02" title="生成模式" detail="选择后自动切换输入结构"/>
          <div className="wan-mode-grid">
            {MODES.map((item) => {
              const Icon = item.icon;
              return <button key={item.id} type="button" className={mode === item.id ? "active" : ""} onClick={() => switchMode(item.id)}>
                <Icon/><span><b>{item.label}</b><small>{item.short}</small></span>{mode === item.id && <Check className="mode-check"/>}
              </button>;
            })}
          </div>
          <div className="wan-constraint-note"><CircleHelp/><span>首帧 / 尾帧不能与全模态参考、文件或网页同时提交，界面已自动隔离。</span></div>
        </section>

        <section className="wan-settings-section">
          <SectionTitle index="03" title="提示与参考" detail={`${modeConfig.label} · ${prompt.length}/20000`}/>
          <label className="wan-prompt-field">
            <textarea value={prompt} maxLength={20000} onChange={(event) => setPrompt(event.target.value)} placeholder="描述主体、场景、动作、镜头、光线与声音……"/>
            <span><Sparkles/>可在提示词中按同类素材顺序引用“图1 / 视频1 / 音频1”</span>
          </label>
          {mode === "text" ? <div className="wan-empty-media"><Sparkles/><span><b>当前为纯文本生成</b><small>API 请求只写入 input.prompt，不添加 input.media。</small></span></div> : <div className="wan-media-list">
            {media.map((item, index) => <div key={item.id}>
              <MediaInput item={item} mode={mode} index={index} onChange={updateMedia} onRemove={(id) => setMedia((items) => items.filter((item) => item.id !== id))} onUpload={(id) => uploadRefs.current[id]?.click()}/>
              {item.type !== "link" && <input ref={(node) => { uploadRefs.current[item.id] = node; }} className="sr-only" type="file" accept={MEDIA_TYPES[item.type].accept} onChange={(event) => handleFile(item.id, event.target.files?.[0])}/>} 
            </div>)}
            {mode === "reference" && <button className="wan-add-media" type="button" onClick={addReference}><Plus/>继续添加参考素材<small>图片≤10 · 视频≤5 · 音频≤5</small></button>}
          </div>}
        </section>

        <section className="wan-settings-section">
          <SectionTitle index="04" title="输出参数" detail="完整映射 parameters"/>
          <div className="wan-two-fields">
            <SelectField label="分辨率" value={resolution} onChange={(event) => setResolution(event.target.value)}>
              <option value="1080P">1080P</option><option value="720P">720P</option><option value="480P">480P</option>
            </SelectField>
            <SelectField label="画面比例" value={ratio} onChange={(event) => setRatio(event.target.value)}>
              <option value="adaptive">自适应</option><option value="16:9">16:9</option><option value="4:3">4:3</option><option value="1:1">1:1</option><option value="3:4">3:4</option><option value="9:16">9:16</option>
            </SelectField>
          </div>
          <div className="wan-duration-field">
            <div><span>视频时长</span><b>{smartDuration ? "智能时长（-1）" : `${duration} 秒`}</b></div>
            <input type="range" min="2" max="30" value={duration} disabled={smartDuration} onChange={(event) => setDuration(event.target.value)}/>
            <div className="wan-range-labels"><small>2s</small><small>最长 30s</small></div>
            <Toggle label="智能时长" detail="由模型判断，提交 duration: -1" checked={smartDuration} onChange={setSmartDuration}/>
          </div>
          <label className="wan-field wan-seed-field">
            <span>随机种子</span>
            <div><input type="number" min="0" max="2147483647" value={seed} onChange={(event) => setSeed(event.target.value)}/><button type="button" aria-label="随机生成种子" title="随机生成种子" onClick={() => setSeed(Math.floor(Math.random() * 2147483647))}><RotateCcw/></button></div>
          </label>
          <div className="wan-toggle-list">
            <Toggle label="生成音频" detail="audio" checked={audio} onChange={setAudio}/>
            <Toggle label="智能改写提示词" detail="prompt_extend" checked={promptExtend} onChange={setPromptExtend}/>
            <Toggle label="添加平台水印" detail="watermark" checked={watermark} onChange={setWatermark}/>
          </div>
        </section>
      </div>
      <footer className="wan-settings-footer">
        <button type="button" onClick={refreshPreview}><Code2/>检查 API 请求<ArrowRight/></button>
        <span><i/>只预览，不会消耗额度或提交任务</span>
      </footer>
    </aside>

    <section className="wan-workspace">
      <section className="wan-history-panel">
        <header>
          <div><span className="wan-kicker">RECENT TASKS</span><h2>历史生成</h2><small>横向浏览最近任务，真实接入后由任务接口同步状态。</small></div>
          <div><button type="button" aria-label="向左浏览" onClick={() => historyRef.current?.scrollBy({ left: -320, behavior: "smooth" })}><ChevronLeft/></button><button type="button" aria-label="向右浏览" onClick={() => historyRef.current?.scrollBy({ left: 320, behavior: "smooth" })}><ChevronRight/></button></div>
        </header>
        <div className="wan-history-track" ref={historyRef}>
          {HISTORY.map((item) => <button type="button" className="wan-history-card" key={item.title} onClick={() => notify(`${item.title}为静态历史示例`)}>
            <div><img src={item.image} alt=""/><StatusPill status={item.status}/><span className="wan-history-play"><Video/></span></div>
            <b>{item.title}</b><small>{item.meta}</small>
          </button>)}
        </div>
      </section>

      <div className="wan-main-grid">
        <section className={`wan-output-stage ${highlight ? "is-highlighted" : ""}`}>
          <header><div><span><i/>REQUEST PREVIEW</span><h2>视频生成结果</h2></div><b>WAN 3.0 · ASYNC</b></header>
          <div className="wan-video-placeholder">
            <div className="wan-stage-orbit"><Video/></div>
            <span className="wan-output-status"><AlertCircle/>未提交 · API Key 未配置</span>
            <h3>选择参数后，这里会映射真实请求</h3>
            <p>当前不会向阿里云发送任何数据。填写 Workspace ID、配置密钥并接入后，生成结果将显示在此处。</p>
            <div className="wan-endpoint-preview"><small>创建任务 · POST</small><code>{endpoint}</code><button type="button" onClick={() => copyValue(endpoint, "请求地址")}><Clipboard/>复制</button></div>
          </div>
          <footer>
            <div><span>当前模式</span><b>{modeConfig.label}</b></div>
            <div><span>输出规格</span><b>{resolution} · {ratio} · {smartDuration ? "智能时长" : `${duration}s`}</b></div>
            <div><span>预览更新</span><b>{updatedAt}</b></div>
          </footer>
        </section>

        <section className="wan-request-panel">
          <header>
            <div><span className="wan-kicker">API INSPECTOR</span><h2>请求逻辑查验</h2></div>
            <a href="https://help.aliyun.com/zh/model-studio/wan3-video-generation-api-reference" target="_blank" rel="noreferrer">官方文档<ExternalLink/></a>
          </header>
          <div className="wan-request-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={requestTab === "create"} className={requestTab === "create" ? "active" : ""} onClick={() => setRequestTab("create")}><span>POST</span>创建任务</button>
            <button type="button" role="tab" aria-selected={requestTab === "query"} className={requestTab === "query" ? "active" : ""} onClick={() => setRequestTab("query")}><span>GET</span>查询结果</button>
          </div>
          {requestTab === "create" ? <>
            <div className="wan-request-url"><span>POST</span><code>{endpoint}</code><button type="button" onClick={() => copyValue(endpoint, "请求地址")}><Clipboard/></button></div>
            <div className="wan-header-chips"><span>Content-Type: application/json</span><span>X-DashScope-Async: enable</span><span>Authorization: Bearer $DASHSCOPE_API_KEY</span></div>
            <div className="wan-code-head"><span>Request body</span><button type="button" onClick={() => copyValue(requestText, "请求体")}><Clipboard/>复制 JSON</button></div>
            <pre className="wan-code-block"><code>{requestText}</code></pre>
          </> : <>
            <div className="wan-request-url"><span>GET</span><code>{queryEndpoint}</code><button type="button" onClick={() => copyValue(queryEndpoint, "查询地址")}><Clipboard/></button></div>
            <div className="wan-query-flow">
              <div><span>1</span><p><b>提交异步任务</b><small>创建接口返回 output.task_id</small></p></div><ArrowRight/>
              <div><span>2</span><p><b>轮询任务状态</b><small>建议约每 15 秒查询一次</small></p></div><ArrowRight/>
              <div><span>3</span><p><b>读取视频地址</b><small>SUCCEEDED 后获取 video_url</small></p></div>
            </div>
            <pre className="wan-code-block query"><code>{`{
  "output": {
    "task_id": "{task_id}",
    "task_status": "SUCCEEDED",
    "video_url": "https://.../result.mp4"
  }
}`}</code></pre>
            <div className="wan-query-note"><Clock3/><span>结果为 MP4（30fps），返回的视频地址有效期为 24 小时，接入后应及时转存。</span></div>
          </>}
          <div className="wan-validation-list">
            {checks.map((item) => <span key={item.text} className={item.ok ? "ok" : "warning"}>{item.ok ? <Check/> : <AlertCircle/>}{item.text}</span>)}
          </div>
        </section>
      </div>
    </section>
  </div>;
}
