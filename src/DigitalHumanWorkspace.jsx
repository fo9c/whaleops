import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  Mic2,
  RefreshCw,
  Sparkles,
  UploadCloud,
  UserRound,
  Video,
  WandSparkles,
  X,
} from "lucide-react";
import { apiRequest, apiUrl, getProvider } from "./api.js";
import "./digital-human.css";

const WORKSPACE_STORAGE_KEY = "whale-ai.digital-human-workspace.v1";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const STAGES = [
  ["内容整理", "整理人物与口播目标"],
  ["分镜生成", "生成动作参考分镜"],
  ["人工审核", "确认人物与动作效果"],
  ["视频生成", "分段生成并合成视频"],
];

const STATUS_META = {
  storyboarding: ["分镜生成中", "running"],
  review: ["待审核", "review"],
  "video-ready": ["分镜已确认", "ready"],
  completed: ["已完成", "completed"],
  failed: ["未完成", "failed"],
};

const SAMPLE_SCRIPT = "做 GEO 优化，千万别只看报价。真正重要的是服务商有没有持续交付的能力，以及能不能把品牌内容长期沉淀为可被 AI 理解和引用的企业资产。";

function readStoredRecords() {
  const sample = {
    id: "digital-human-sample",
    sample: true,
    title: "固定镜头口播 · 自然表达",
    script: SAMPLE_SCRIPT,
    createdAt: "示例记录",
    status: "review",
    stage: 2,
    avatarUrl: "./assets/digital-human-model-sample.png",
    avatarName: "固定镜头模特.png",
    storyboardUrl: "./assets/digital-human-storyboard-sample.png",
    storyboardPrompt: buildDigitalHumanStoryboardPrompt(SAMPLE_SCRIPT),
    scenes: defaultScenes(),
  };
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY) || "[]");
    if (Array.isArray(stored) && stored.length) return [...stored, sample];
  } catch {
    // The seeded record keeps the workflow usable when session storage is unavailable.
  }
  return [sample];
}

function storeRecords(records) {
  try {
    const persistent = records.filter((record) => !record.sample).map((record) => ({
      ...record,
      avatarUrl: String(record.avatarUrl || "").startsWith("data:") ? "" : record.avatarUrl,
    }));
    window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(persistent));
  } catch {
    // A generated run remains available in the shared model history if storage is full.
  }
}

function defaultScenes() {
  return [
    ["自然开场", "人物自然看向镜头，双手放松，保留轻微呼吸。", "0–3s"],
    ["重点强调", "每 3–5 秒最多一次小幅单手强调，不持续挥手。", "3–6s"],
    ["句间停顿", "句子间短暂低头思考，身体保持自然重心变化。", "6–9s"],
    ["回看收尾", "视线重新回到镜头，神态平稳，自然结束表达。", "9–12s"],
  ];
}

export function buildDigitalHumanStoryboardPrompt(script) {
  return `请根据参考人物图生成固定镜头口播视频的审核分镜。人物身份、五官、年龄、发型、服装和场景严格保持一致。输出一张竖版 2×2 四宫格分镜图，整张画布为 9:16，每一格也必须保持完整 9:16 竖屏构图。人物约 80% 的时间自然看向镜头；句子间允许短暂低头思考后重新看向镜头；每 3–5 秒最多出现一次小幅手势，其余时间双手自然放松；保留轻微眨眼、呼吸和重心变化；避免持续挥手、频繁点头、夸张表演或机械重复。固定机位、固定景别、固定背景，不添加文字、字幕、编号或水印。口播内容：${script.trim()}`;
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

function recordTitle(script) {
  const normalized = script.replace(/\s+/g, "").replace(/[，。！？、,.!?]/g, " ").trim();
  return normalized.slice(0, 18) || "新建数字人口播";
}

function todayLabel() {
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}

function StatusBadge({ status }) {
  const [label, tone] = STATUS_META[status] || ["处理中", "running"];
  return <span className={`dh-status-badge is-${tone}`}>{status === "storyboarding" ? <LoaderCircle className="rotating"/> : status === "failed" ? <CircleAlert/> : <CheckCircle2/>}{label}</span>;
}

function StageRail({ activeStage, status }) {
  return <ol className="dh-stage-rail" aria-label="数字人口播生产流程">
    {STAGES.map(([title, description], index) => {
      const done = index < activeStage || status === "completed";
      const active = index === activeStage && status !== "completed";
      return <li className={`${done ? "is-done" : ""} ${active ? "is-active" : ""}`} key={title}>
        <span>{done ? <Check/> : index + 1}</span>
        <div><b>{title}</b><small>{description}</small></div>
      </li>;
    })}
  </ol>;
}

function RecordPoster({ record }) {
  const source = record.storyboardUrl || record.avatarUrl;
  return <div className={`dh-record-poster ${record.status === "storyboarding" ? "is-loading" : ""}`}>
    {source ? <img src={source} alt=""/> : <img src="./assets/whale-ai-logo.png" alt=""/>}
    {record.status === "storyboarding" && <span><LoaderCircle className="rotating"/></span>}
  </div>;
}

function RecordsList({ records, openRecord }) {
  const [filter, setFilter] = useState("all");
  const filtered = records.filter((record) => filter === "all" || (filter === "review" ? record.status === "review" : ["storyboarding", "video-ready"].includes(record.status)));
  return <section className="dh-records-panel">
    <header className="dh-records-head">
      <div><h2>口播生产记录</h2><small>{records.length} 条记录</small></div>
      <div className="dh-filter-tabs" role="tablist" aria-label="生产记录筛选">
        <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部</button>
        <button type="button" className={filter === "review" ? "active" : ""} onClick={() => setFilter("review")}>待审核</button>
        <button type="button" className={filter === "working" ? "active" : ""} onClick={() => setFilter("working")}>处理中</button>
      </div>
    </header>
    <div className="dh-records-scroll">
      {filtered.length ? filtered.map((record) => <button type="button" className="dh-record-row" key={record.id} onClick={() => openRecord(record.id)}>
        <RecordPoster record={record}/>
        <span className="dh-record-copy">
          <span><b>{record.title}</b><StatusBadge status={record.status}/></span>
          <small>{record.script}</small>
          <em><Clock3/>{record.createdAt}<i/>9:16<i/>固定镜头</em>
        </span>
        <span className="dh-record-progress" aria-label={`流程进度 ${record.stage + 1} / ${STAGES.length}`}>
          {STAGES.map((stage, index) => <i className={index <= record.stage ? "active" : ""} key={stage[0]}/>) }
        </span>
        <ChevronRight className="dh-record-arrow"/>
      </button>) : <div className="dh-records-empty"><img src="./assets/whale-ai-logo.png" alt=""/><b>当前筛选下没有记录</b><small>新任务会按创建时间依次出现在这里</small></div>}
    </div>
  </section>;
}

function AvatarInput({ avatar, setAvatar, notify }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const chooseFile = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_BYTES) {
      notify("请上传 10MB 以内的 PNG、JPG 或 WebP 人物图");
      return;
    }
    try {
      setAvatar({ name: file.name, type: file.type, size: file.size, dataUrl: await readImage(file) });
    } catch (error) {
      notify(error.message);
    }
  };
  return <div className="dh-avatar-field">
    <div className="dh-section-label"><span>1</span><div><b>主体人物</b><small>上传一张清晰正面人物图</small></div></div>
    {avatar ? <div className="dh-avatar-preview">
      <img src={avatar.dataUrl} alt="已上传主体人物"/>
      <div><b>{avatar.name}</b><small>{fileSizeLabel(avatar.size)} · 已就绪</small><button type="button" onClick={() => input.current?.click()}><RefreshCw/>更换图片</button></div>
      <button type="button" className="dh-avatar-remove" aria-label="移除人物图" onClick={() => setAvatar(null)}><X/></button>
    </div> : <button type="button" className={`dh-avatar-dropzone ${dragging ? "is-dragging" : ""}`} onClick={() => input.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
      <span><UploadCloud/></span><b>拖入人物图或点击选择</b><small>建议正面、五官清晰、光线均匀</small>
    </button>}
    <input ref={input} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => chooseFile(event.target.files?.[0])}/>
  </div>;
}

function CreatePanel({ avatar, setAvatar, script, setScript, busy, submit, notify }) {
  return <section className="dh-create-panel">
    <div className="dh-create-scroll">
      <AvatarInput avatar={avatar} setAvatar={setAvatar} notify={notify}/>
      <div className="dh-script-field">
        <div className="dh-section-label"><span>2</span><div><b>口播稿</b><small>系统将按语义自动拆分口播节奏</small></div></div>
        <div className="dh-textarea-shell"><textarea value={script} maxLength={4000} onChange={(event) => setScript(event.target.value)} placeholder="粘贴需要人物口播的完整文案…"/><small>{script.length}/4000</small></div>
      </div>
      <div className="dh-auto-workflow">
        <span><WandSparkles/></span>
        <div><b>其余步骤由系统处理</b><small>整理口播提示词、规划自然动作、生成审核分镜，并在确认后进入视频编排。</small></div>
      </div>
    </div>
    <footer>
      <button type="button" disabled={!avatar || !script.trim() || busy} onClick={submit}>{busy ? <LoaderCircle className="rotating"/> : <Sparkles/>}{busy ? "正在整理并生成分镜" : "整理内容并生成分镜"}<ArrowRight/></button>
      <small>当前流程默认固定镜头 · 竖屏 9:16 · 标准画质</small>
    </footer>
  </section>;
}

function DetailPage({ record, back, edit, confirm, retry, busy }) {
  const [promptOpen, setPromptOpen] = useState(false);
  return <section className="dh-detail-page">
    <header className="dh-detail-head">
      <button type="button" onClick={back}><ArrowLeft/>返回生产记录</button>
      <div><span>{record.sample ? "示例流程" : "数字人口播任务"}</span><h2>{record.title}</h2><small>{record.createdAt} · 固定镜头 · 9:16</small></div>
      <StatusBadge status={record.status}/>
    </header>
    <div className="dh-detail-body">
      <aside><StageRail activeStage={record.stage} status={record.status}/></aside>
      <div className="dh-review-scroll">
        <section className="dh-review-card dh-source-review">
          <header><div><UserRound/><span><b>输入内容</b><small>人物图与原始口播稿</small></span></div></header>
          <div className="dh-source-grid"><img src={record.avatarUrl || "./assets/whale-ai-logo.png"} alt="主体人物"/><p>{record.script}</p></div>
        </section>
        <section className="dh-review-card">
          <header><div><FileText/><span><b>整理后的演绎规则</b><small>系统内部用于分镜规划，不增加用户操作</small></span></div><button type="button" onClick={() => setPromptOpen((value) => !value)}>{promptOpen ? "收起" : "查看完整规则"}</button></header>
          <div className="dh-rule-chips"><span>80% 自然看镜头</span><span>3–5 秒一次小手势</span><span>允许短暂低头</span><span>固定机位</span></div>
          {promptOpen && <p className="dh-full-prompt">{record.storyboardPrompt}</p>}
        </section>
        <section className="dh-review-card dh-storyboard-review">
          <header><div><ImageIcon/><span><b>动作分镜审核</b><small>确认人物身份、机位和动作节奏后再进入视频生成</small></span></div></header>
          {record.status === "storyboarding" ? <div className="dh-storyboard-loading"><LoaderCircle className="rotating"/><b>正在生成审核分镜</b><small>已完成口播整理，正在保持人物身份并规划自然动作</small></div> : record.status === "failed" ? <div className="dh-storyboard-loading is-error"><CircleAlert/><b>分镜生成未完成</b><small>{record.error || "请重新创建分镜"}</small><button type="button" onClick={() => retry(record)}>重新生成</button></div> : <div className="dh-storyboard-layout">
            <div className="dh-storyboard-media"><img src={record.storyboardUrl} alt="四宫格动作分镜"/><span>2×2 · 每格 9:16</span></div>
            <ol>{record.scenes.map(([title, description, time], index) => <li key={title}><span>{index + 1}</span><div><b>{title}<em>{time}</em></b><small>{description}</small></div></li>)}</ol>
          </div>}
        </section>
        {record.status === "video-ready" && <section className="dh-video-ready"><Video/><div><b>分镜已经确认</b><small>下一阶段将按确认结果自动拆分视频片段、调用视频模型并完成合成；这里不会再向业务用户暴露模型参数。</small></div></section>}
      </div>
    </div>
    <footer className="dh-detail-actions">
      <button type="button" className="secondary" onClick={() => edit(record)}>返回修改</button>
      <button type="button" className="primary" disabled={busy || !["review", "video-ready"].includes(record.status)} onClick={() => confirm(record)}>{record.status === "video-ready" ? <CheckCircle2/> : <Mic2/>}{record.status === "video-ready" ? "分镜已确认" : "确认分镜，进入视频生成"}</button>
    </footer>
  </section>;
}

export function DigitalHumanWorkspace({ notify, openSettings }) {
  const [avatar, setAvatar] = useState(null);
  const [script, setScript] = useState("");
  const [records, setRecords] = useState(readStoredRecords);
  const [activeRecordId, setActiveRecordId] = useState(null);
  const [busy, setBusy] = useState(false);
  const activeRecord = useMemo(() => records.find((record) => record.id === activeRecordId) || null, [records, activeRecordId]);

  useEffect(() => storeRecords(records), [records]);

  const updateRecord = (id, patch) => setRecords((current) => current.map((record) => record.id === id ? { ...record, ...patch } : record));

  async function createStoryboard(source = null) {
    const nextAvatar = source ? { name: source.avatarName, type: "image/png", size: null, dataUrl: source.avatarUrl } : avatar;
    const nextScript = source?.script || script;
    if (!nextAvatar?.dataUrl || !nextScript.trim() || busy) return;
    const provider = await getProvider().catch(() => null);
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置图像模型服务");
      openSettings();
      return;
    }
    const id = source?.id && !source.sample ? source.id : crypto.randomUUID();
    const prompt = buildDigitalHumanStoryboardPrompt(nextScript);
    const pendingRecord = {
      id,
      title: recordTitle(nextScript),
      script: nextScript.trim(),
      createdAt: todayLabel(),
      status: "storyboarding",
      stage: 1,
      avatarUrl: nextAvatar.dataUrl,
      avatarName: nextAvatar.name,
      storyboardUrl: "",
      storyboardPrompt: prompt,
      scenes: defaultScenes(),
      error: "",
    };
    setRecords((current) => source?.id && !source.sample ? current.map((record) => record.id === source.id ? pendingRecord : record) : [pendingRecord, ...current]);
    setActiveRecordId(id);
    setBusy(true);
    try {
      const result = await apiRequest("/api/images/generate", {
        method: "POST",
        body: JSON.stringify({
          prompt,
          images: [{ name: nextAvatar.name, type: nextAvatar.type || "image/png", size: nextAvatar.size, dataUrl: nextAvatar.dataUrl }],
          model: "qwen-image-3.0",
          size: "1536*2688",
          n: 1,
          promptExtend: true,
          watermark: false,
          protocol: "bailian-native",
        }),
      });
      const resultAsset = result.assets?.[0];
      const storyboardUrl = resultAsset?.isLocal && resultAsset?.id
        ? apiUrl(`/api/assets/${encodeURIComponent(resultAsset.id)}/media`)
        : resultAsset?.mediaUrl || result.run?.resultImages?.[0] || "";
      if (!storyboardUrl) throw new Error("分镜已返回，但没有可显示的图像");
      const archivedAvatarUrl = result.run?.inputImages?.[0]?.mediaPath ? apiUrl(result.run.inputImages[0].mediaPath) : nextAvatar.dataUrl;
      updateRecord(id, { status: "review", stage: 2, avatarUrl: archivedAvatarUrl, storyboardUrl, imageRunId: result.run?.id || null });
      notify("动作分镜已生成，请检查人物与动作效果");
    } catch (error) {
      updateRecord(id, { status: "failed", stage: 1, error: error.message });
      notify(error.message);
    } finally {
      setBusy(false);
    }
  }

  function editRecord(record) {
    setScript(record.script || "");
    if (record.avatarUrl?.startsWith("data:")) setAvatar({ name: record.avatarName || "人物图.png", type: "image/png", size: null, dataUrl: record.avatarUrl });
    setActiveRecordId(null);
    notify("已带回口播稿；历史人物图未保存在当前草稿时，请重新选择图片");
  }

  function confirmStoryboard(record) {
    if (record.status === "video-ready") return;
    updateRecord(record.id, { status: "video-ready", stage: 3 });
    notify("分镜已确认，视频业务编排入口已准备好");
  }

  return <div className="dh-workspace">
    {activeRecord ? <DetailPage record={activeRecord} back={() => setActiveRecordId(null)} edit={editRecord} confirm={confirmStoryboard} retry={createStoryboard} busy={busy}/> : <>
      <CreatePanel avatar={avatar} setAvatar={setAvatar} script={script} setScript={setScript} busy={busy} submit={() => createStoryboard()} notify={notify}/>
      <RecordsList records={records} openRecord={setActiveRecordId}/>
    </>}
  </div>;
}
