import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Clock3,
  Copy,
  Database,
  Download,
  Film,
  FolderArchive,
  HardDrive,
  Image as ImageIcon,
  LoaderCircle,
  Maximize2,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { apiRequest, apiUrl } from "./api.js";

function formatTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatBytes(value) {
  if (!value) return "—";
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

export function mediaSource(asset) {
  return asset?.isLocal ? apiUrl(`/api/assets/${encodeURIComponent(asset.id)}/media`) : asset?.mediaUrl;
}

function downloadName(asset) {
  const extensionByMime = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  };
  let extension = extensionByMime[asset?.mimeType];
  if (!extension) {
    try {
      extension = new URL(asset?.mediaUrl).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
    } catch {}
  }
  return `${asset?.kind === "video" ? "video" : "image"}-${asset?.id || "asset"}.${extension || (asset?.kind === "video" ? "mp4" : "png")}`;
}

export function assetDownloadProps(asset) {
  return {
    href: mediaSource(asset),
    download: downloadName(asset),
  };
}

export function AssetDetail({ asset, run, onClose, onDelete, notify }) {
  const [detailView, setDetailView] = useState("parameters");
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [referencePreview, setReferencePreview] = useState(null);
  useEffect(() => {
    setDetailView("parameters");
    setCopied(false);
    setDeleting(false);
    setConfirmingDelete(false);
    setReferencePreview(null);
  }, [asset?.id]);
  if (!asset) return null;
  const request = run?.request || null;
  const response = run?.response || null;
  const parameters = run?.parameters || asset.metadata?.parameters || {};
  const prompt = asset.prompt || asset.title || "未填写提示词";
  const inputImages = asset.kind === "image" ? run?.inputImages || [] : [];
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      notify?.("已复制核心提示词");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify?.("复制失败，请手动选择提示词");
    }
  }
  async function removeAsset() {
    if (!onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(asset);
    } catch (error) {
      notify?.(error.message);
      setDeleting(false);
    }
  }
  function moveImageZoom(event) {
    if (asset.kind !== "image" || event.pointerType === "touch") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((event.clientX - bounds.left) / bounds.width) * 100));
    const y = Math.min(100, Math.max(0, ((event.clientY - bounds.top) / bounds.height) * 100));
    event.currentTarget.style.setProperty("--zoom-x", `${x}%`);
    event.currentTarget.style.setProperty("--zoom-y", `${y}%`);
  }
  function resetImageZoom(event) {
    event.currentTarget.style.setProperty("--zoom-x", "50%");
    event.currentTarget.style.setProperty("--zoom-y", "50%");
  }
  return <><div className="asset-detail-backdrop" onMouseDown={onClose}>
    <section className="asset-detail-dialog" role="dialog" aria-modal="true" aria-label={`${asset.kind === "video" ? "视频" : "图像"}资产详情`} onMouseDown={(event) => event.stopPropagation()}>
      <div className="asset-detail-media">
        <div className={`asset-detail-stage ${asset.kind === "video" ? "video-stage" : "image-stage"}`} onPointerMove={asset.kind === "image" ? moveImageZoom : undefined} onPointerLeave={asset.kind === "image" ? resetImageZoom : undefined} title={asset.kind === "image" ? "移动鼠标查看图像细节" : undefined}>
          {asset.kind === "video" ? <video className="asset-detail-video" src={mediaSource(asset)} controls preload="metadata"/> : <>
            <img className="asset-detail-blur" src={mediaSource(asset)} alt="" aria-hidden="true"/>
            <span className="asset-detail-shade" aria-hidden="true"/>
            <img className="asset-detail-foreground" src={mediaSource(asset)} alt={asset.title || "图像资产"}/>
          </>}
          <a className="asset-detail-download" {...assetDownloadProps(asset)} aria-label={`下载${asset.kind === "video" ? "视频" : "图像"}`} title="下载原始文件"><Download/></a>
        </div>
      </div>
      <aside className="asset-detail-info">
        <header><div><h2>{asset.kind === "video" ? "视频生成详情" : "图像生成详情"}</h2><p>{asset.model} · {formatTime(asset.createdAt)}</p></div><button type="button" className="asset-detail-close" aria-label="关闭详情" onClick={onClose}><X/></button></header>
        <section className="asset-prompt-card">
          <header><span>核心提示词</span><button type="button" className={copied ? "copied" : ""} onClick={copyPrompt}>{copied ? <Check/> : <Copy/>}{copied ? "已复制" : "复制"}</button></header>
          <p>{prompt}</p>
        </section>
        {inputImages.length > 0 && <section className="asset-reference-card">
          <header><span>参考图像</span><small>{inputImages.length} 张 · 本次调用输入</small></header>
          <div className="asset-reference-grid">{inputImages.map((reference, index) => {
            const source = reference.mediaPath ? apiUrl(reference.mediaPath) : "";
            return <button type="button" className={source ? "available" : "missing"} disabled={!source} key={`${reference.name || "reference"}-${index}`} onClick={() => setReferencePreview({ ...reference, source, index })} aria-label={source ? `查看参考图 ${index + 1}：${reference.name || "未命名"}` : `参考图 ${index + 1} 未归档`}>
              <span>{source ? <img src={source} alt=""/> : <><ImageIcon/><small>原图未归档</small></>}</span>
              <footer><b>{reference.name || `参考图 ${index + 1}`}</b><small>{source ? formatBytes(reference.byteSize || reference.size) : "仅保留记录"}</small></footer>
              {source && <i><Maximize2/>查看</i>}
            </button>;
          })}</div>
        </section>}
        <div className="asset-detail-actions">{confirmingDelete ? <div className="asset-delete-confirm" role="alert">
          <span><TriangleAlert/><span><b>确认删除这个{asset.kind === "video" ? "视频" : "图像"}作品？</b><small>{asset.isLocal ? "本地原文件将一并删除；" : ""}模型调用审计记录会保留。</small></span></span>
          <div><button type="button" disabled={deleting} onClick={() => setConfirmingDelete(false)}>取消</button><button type="button" className="danger" disabled={deleting || !onDelete} onClick={removeAsset}>{deleting ? <LoaderCircle className="rotating"/> : <Trash2/>}{deleting ? "正在删除" : "确认删除"}</button></div>
        </div> : <button type="button" className="danger" disabled={!onDelete} onClick={() => setConfirmingDelete(true)}><Trash2/>删除作品</button>}</div>
        <dl className="asset-facts">
          <div><dt>类型</dt><dd>{asset.kind === "video" ? "视频" : "图像"}</dd></div>
          <div><dt>模型</dt><dd>{asset.model || "—"}</dd></div>
          <div><dt>模式</dt><dd>{asset.metadata?.mode || "—"}</dd></div>
          <div><dt>文件大小</dt><dd>{formatBytes(asset.byteSize)}</dd></div>
          <div><dt>耗时</dt><dd>{asset.metadata?.latencyMs != null ? `${asset.metadata.latencyMs} ms` : "—"}</dd></div>
          <div><dt>存储</dt><dd>{asset.isLocal ? "本地持久化" : "上游临时地址"}</dd></div>
        </dl>
        <nav className="asset-detail-tabs" aria-label="资产技术详情">
          <button type="button" className={detailView === "parameters" ? "active" : ""} onClick={() => setDetailView("parameters")}>参数</button>
          <button type="button" className={detailView === "request" ? "active" : ""} onClick={() => setDetailView("request")}>Request</button>
          <button type="button" className={detailView === "response" ? "active" : ""} onClick={() => setDetailView("response")}>Response</button>
        </nav>
        <pre><code>{JSON.stringify(detailView === "parameters" ? parameters : detailView === "request" ? request : response, null, 2)}</code></pre>
      </aside>
    </section>
  </div>{referencePreview && <div className="asset-reference-viewer-backdrop" role="dialog" aria-modal="true" aria-label={`参考图 ${referencePreview.index + 1} 大图`} onMouseDown={() => setReferencePreview(null)}>
    <section className="asset-reference-viewer" onMouseDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label="关闭参考图" onClick={() => setReferencePreview(null)}><X/></button>
      <div><img src={referencePreview.source} alt={referencePreview.name || `参考图 ${referencePreview.index + 1}`}/></div>
      <footer><b>{referencePreview.name || `参考图 ${referencePreview.index + 1}`}</b><small>{formatBytes(referencePreview.byteSize || referencePreview.size)}</small></footer>
    </section>
  </div>}</>;
}

export function AssetLibrary({ notify }) {
  const [assets, setAssets] = useState([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [runDetail, setRunDetail] = useState(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const payload = await apiRequest("/api/assets");
    setAssets(payload.assets || []);
  }

  useEffect(() => {
    refresh().catch((error) => notify(error.message)).finally(() => setLoading(false));
  }, []);

  const visibleAssets = useMemo(() => assets.filter((asset) => {
    if (filter !== "all" && asset.kind !== filter) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${asset.title} ${asset.prompt} ${asset.model}`.toLowerCase().includes(needle);
  }), [assets, filter, query]);

  const counts = useMemo(() => ({
    all: assets.length,
    image: assets.filter((asset) => asset.kind === "image").length,
    video: assets.filter((asset) => asset.kind === "video").length,
    local: assets.filter((asset) => asset.isLocal).length,
  }), [assets]);

  async function openAsset(asset) {
    setSelected(asset);
    setRunDetail(null);
    try {
      const route = asset.kind === "image" ? "image-runs" : "video-runs";
      setRunDetail(await apiRequest(`/api/${route}/${encodeURIComponent(asset.sourceRunId)}`));
    } catch {
      setRunDetail(null);
    }
  }

  async function deleteSelected(asset) {
    await apiRequest(`/api/assets/${encodeURIComponent(asset.id)}`, { method: "DELETE" });
    setAssets((items) => items.filter((item) => item.id !== asset.id));
    setSelected(null);
    setRunDetail(null);
    notify(`${asset.kind === "video" ? "视频" : "图像"}作品已删除，模型调用审计记录已保留`);
  }

  return <section className="asset-library-shell">
    <header className="asset-library-toolbar">
      <div><span><FolderArchive/></span><div><h2>全部资产</h2><p>图像与视频生成历史统一归档；新结果会自动尝试保存原始文件。</p></div></div>
      <label><Search/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索提示词或模型"/></label>
    </header>
    <div className="asset-library-summary">
      <nav aria-label="资产类型筛选">{[["all", "全部"], ["image", "图像"], ["video", "视频"]].map(([value, label]) => <button type="button" key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}<span>{counts[value]}</span></button>)}</nav>
      <p><HardDrive/>{counts.local} 项已本地保存 <i/> <Database/>SQLite 索引 {counts.all} 项</p>
    </div>
    <div className="asset-library-content">
      {loading ? <div className="asset-library-empty"><LoaderCircle className="rotating"/><h3>正在读取资产库</h3></div> : visibleAssets.length ? <div className="asset-library-grid">{visibleAssets.map((asset) => <button type="button" className="asset-library-card" key={asset.id} onClick={() => openAsset(asset)}>
        <div className="asset-library-preview">{asset.kind === "video" ? <><video src={mediaSource(asset)} muted preload="metadata"/><span className="video-mark"><Film/></span></> : <img src={mediaSource(asset)} alt=""/>}<span className={`storage-mark ${asset.isLocal ? "local" : ""}`}>{asset.isLocal ? <HardDrive/> : <Clock3/>}{asset.isLocal ? "本地" : "临时"}</span><i><Maximize2/>查看详情</i></div>
        <div className="asset-library-copy"><b>{asset.prompt || asset.title || "未命名资产"}</b><span>{asset.model || "未知模型"}</span><small>{formatTime(asset.createdAt)} · {asset.kind === "video" ? "视频" : `图像 ${asset.sourceIndex + 1}`}</small></div>
      </button>)}</div> : <div className="asset-library-empty"><FolderArchive/><h3>这里还没有匹配的资产</h3><p>完成图像或视频模型调用后，真实输出会自动出现在这里。</p></div>}
    </div>
    <footer className="asset-library-footer"><span><Database/>资产索引保存在本地 SQLite</span><b>{counts.local}/{counts.all} 已保存原始文件</b></footer>
    <AssetDetail asset={selected} run={runDetail} notify={notify} onDelete={deleteSelected} onClose={() => setSelected(null)}/>
  </section>;
}
