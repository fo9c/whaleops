import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  Clock3,
  Database,
  ExternalLink,
  Film,
  FolderArchive,
  HardDrive,
  Image as ImageIcon,
  LoaderCircle,
  Maximize2,
  Search,
  Video,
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

export function AssetDetail({ asset, run, archiving, onArchive, onClose }) {
  const [detailView, setDetailView] = useState("parameters");
  if (!asset) return null;
  const request = run?.request || null;
  const response = run?.response || null;
  const parameters = run?.parameters || asset.metadata?.parameters || {};
  return <div className="asset-detail-backdrop" onMouseDown={onClose}>
    <section className="asset-detail-dialog" role="dialog" aria-modal="true" aria-label={`${asset.kind === "video" ? "视频" : "图像"}资产详情`} onMouseDown={(event) => event.stopPropagation()}>
      <div className="asset-detail-media">
        <header><span>{asset.kind === "video" ? <Video/> : <ImageIcon/>}{asset.kind === "video" ? "视频资产" : "图像资产"}</span><button type="button" aria-label="关闭详情" onClick={onClose}><X/></button></header>
        <div>{asset.kind === "video" ? <video src={mediaSource(asset)} controls preload="metadata"/> : <img src={mediaSource(asset)} alt={asset.title || "图像资产"}/>}</div>
        <footer><span className={asset.isLocal ? "local" : "temporary"}>{asset.isLocal ? <><HardDrive/>已本地保存</> : <><Clock3/>临时来源</>}</span><span>{asset.kind === "video" ? "VIDEO" : `OUTPUT ${String(asset.sourceIndex + 1).padStart(2, "0")}`}</span></footer>
      </div>
      <aside className="asset-detail-info">
        <header><small>{asset.kind === "video" ? "VIDEO ASSET" : "IMAGE ASSET"}</small><h2>{asset.prompt || asset.title || "未命名资产"}</h2><p>{asset.model} · {formatTime(asset.createdAt)}</p></header>
        <div className="asset-detail-actions">
          <button type="button" className="primary" disabled={asset.isLocal || archiving} onClick={onArchive}>{archiving ? <LoaderCircle className="rotating"/> : asset.isLocal ? <Check/> : <Archive/>}{asset.isLocal ? "已保存到本地资产库" : archiving ? "正在保存原始文件" : "保存到本地资产库"}</button>
          <a href={asset.mediaUrl} target="_blank" rel="noreferrer"><ExternalLink/>打开原始链接</a>
        </div>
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
  </div>;
}

export function AssetLibrary({ notify }) {
  const [assets, setAssets] = useState([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [runDetail, setRunDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [archiving, setArchiving] = useState(false);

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

  async function archiveSelected() {
    if (!selected || selected.isLocal || archiving) return;
    setArchiving(true);
    try {
      const saved = await apiRequest(`/api/assets/${encodeURIComponent(selected.id)}/archive`, { method: "POST" });
      setSelected(saved);
      setAssets((items) => items.map((item) => item.id === saved.id ? saved : item));
      notify("原始媒体已保存到本地资产库");
    } catch (error) {
      notify(error.message);
    } finally {
      setArchiving(false);
    }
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
    <AssetDetail asset={selected} run={runDetail} archiving={archiving} onArchive={archiveSelected} onClose={() => setSelected(null)}/>
  </section>;
}
