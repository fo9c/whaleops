import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Database,
  Download,
  Film,
  FileAudio,
  FileText,
  FolderArchive,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LoaderCircle,
  Maximize2,
  Search,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { apiRequest, apiUrl, fetchAuthenticatedMedia, usesHeaderAuthTransport } from "./api.js";
import { assetDownloadName } from "../server/download-name.mjs";

const ASSET_TIME_FILTERS = [
  { id: "all", label: "全部时间" },
  { id: "today", label: "今天" },
  { id: "7d", label: "近 7 天" },
  { id: "30d", label: "近 30 天" },
];

function assetTimeBounds(filter) {
  if (filter === "all") return {};
  const now = new Date();
  const from = new Date(now);
  if (filter === "today") {
    from.setHours(0, 0, 0, 0);
  } else {
    const days = filter === "7d" ? 7 : 30;
    from.setDate(from.getDate() - (days - 1));
    from.setHours(0, 0, 0, 0);
  }
  return { createdFrom: from.toISOString(), createdTo: now.toISOString() };
}

function assetListPath(query, timeFilter) {
  const search = new URLSearchParams();
  const needle = query.trim();
  if (needle) search.set("q", needle);
  const bounds = assetTimeBounds(timeFilter);
  if (bounds.createdFrom) search.set("createdFrom", bounds.createdFrom);
  if (bounds.createdTo) search.set("createdTo", bounds.createdTo);
  const suffix = search.toString();
  return `/api/assets${suffix ? `?${suffix}` : ""}`;
}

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

export function assetDownloadProps(asset) {
  const filename = assetDownloadName(asset);
  const href = asset?.id ? apiUrl(`/api/assets/${encodeURIComponent(asset.id)}/download`) : "";
  return {
    href: mediaSource(asset),
    download: filename,
    onClick: async (event) => {
      event.preventDefault();
      if (!href) return;
      const link = document.createElement("a");
      if (usesHeaderAuthTransport()) {
        const blob = await fetchAuthenticatedMedia(href);
        const objectUrl = URL.createObjectURL(blob);
        link.href = objectUrl;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
        return;
      }
      link.href = href;
      link.click();
    },
  };
}

export function useMediaUrl(source, protectedSource) {
  const needsAuthenticatedFetch = protectedSource && usesHeaderAuthTransport();
  const [resolvedSource, setResolvedSource] = useState(needsAuthenticatedFetch ? "" : source);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    if (!source) {
      setResolvedSource("");
      return () => {};
    }
    if (!needsAuthenticatedFetch) {
      setResolvedSource(source);
      return () => {};
    }
    setResolvedSource("");
    fetchAuthenticatedMedia(source).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setResolvedSource(objectUrl);
    }).catch(() => {
      if (active) setResolvedSource("");
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, needsAuthenticatedFetch]);

  return resolvedSource;
}

export function useAssetMediaUrl(asset) {
  return useMediaUrl(mediaSource(asset), Boolean(asset?.isLocal));
}

function AssetPreview({ asset }) {
  const source = useAssetMediaUrl(asset);
  return <div className={`asset-library-preview ${asset.kind === "video" ? "video-preview" : "image-preview"}`}>{asset.kind === "video" ? <><video src={source || undefined} muted preload="metadata"/><span className="video-mark"><Film/></span></> : <img src={source || undefined} alt=""/>}<span className={`storage-mark ${asset.isLocal ? "local" : ""}`}>{asset.isLocal ? <HardDrive/> : <Clock3/>}{asset.isLocal ? "本地" : "临时"}</span><i><Maximize2/>查看详情</i></div>;
}

function ReferenceItem({ reference, index, onOpen }) {
  const rawSource = reference.mediaPath ? apiUrl(reference.mediaPath) : "";
  const source = useMediaUrl(rawSource, Boolean(reference.mediaPath));
  const available = Boolean(rawSource);
  const mimeType = reference.mimeType || reference.type || "";
  const semanticType = reference.type || "";
  const isImage = mimeType.startsWith("image/") || ["first_frame", "last_frame", "reference_image"].includes(semanticType);
  const isVideo = mimeType.startsWith("video/") || semanticType === "reference_video";
  const isAudio = mimeType.startsWith("audio/") || semanticType === "reference_audio";
  const TypeIcon = isVideo ? Film : isAudio ? FileAudio : semanticType === "file" ? FileText : ImageIcon;
  const fallbackName = `${isVideo ? "参考视频" : isAudio ? "参考音频" : semanticType === "file" ? "内容文件" : "参考图像"} ${index + 1}`;
  return <button type="button" className={`${available ? "available" : "missing"} ${isVideo ? "video-reference" : ""}`} disabled={!available} onClick={() => source && onOpen({ ...reference, source, index, isImage, isVideo, isAudio })} aria-label={available ? `查看参考素材 ${index + 1}：${reference.name || "未命名"}` : `参考素材 ${index + 1} 未归档`}>
    <span>{available ? (source ? isImage ? <img src={source} alt=""/> : isVideo ? <video src={source} muted preload="metadata"/> : <><TypeIcon/><small>{isAudio ? "音频" : "文件"}</small></> : <LoaderCircle className="rotating"/>) : <><TypeIcon/><small>原文件未归档</small></>}</span>
    <footer><b>{reference.name || fallbackName}</b><small>{available ? formatBytes(reference.byteSize || reference.size) : "需要重新上传"}</small></footer>
    {available && <i><Maximize2/>查看</i>}
  </button>;
}

export function AssetDetail({ asset, run, onClose, onDelete, onRecreate, onAddToMaterials, materialState = "idle", notify }) {
  const [detailView, setDetailView] = useState("parameters");
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [recreating, setRecreating] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [referencePreview, setReferencePreview] = useState(null);
  const videoRef = useRef(null);
  const resolvedAssetSource = useAssetMediaUrl(asset);
  useEffect(() => {
    setDetailView("parameters");
    setCopied(false);
    setDeleting(false);
    setRecreating(false);
    setConfirmingDelete(false);
    setReferencePreview(null);
  }, [asset?.id]);
  useEffect(() => {
    if (asset?.kind !== "video" || !resolvedAssetSource) return;
    videoRef.current?.play().catch(() => {});
  }, [asset?.id, asset?.kind, resolvedAssetSource]);
  if (!asset) return null;
  const request = run?.request || null;
  const response = run?.response || null;
  const parameters = run?.parameters || asset.metadata?.parameters || {};
  const prompt = asset.prompt || asset.title || "未填写提示词";
  const referenceMedia = asset.kind === "image" ? run?.inputImages || [] : run?.inputMedia || [];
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
  async function recreateAsset() {
    if (!onRecreate || recreating) return;
    setRecreating(true);
    try {
      await onRecreate(asset, run);
    } catch (error) {
      notify?.(error.message);
      setRecreating(false);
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
          {asset.kind === "video" ? <video ref={videoRef} className="asset-detail-video" src={resolvedAssetSource || undefined} controls autoPlay muted playsInline preload="auto"/> : <>
            <img className="asset-detail-blur" src={resolvedAssetSource || undefined} alt="" aria-hidden="true"/>
            <span className="asset-detail-shade" aria-hidden="true"/>
            <img className="asset-detail-foreground" src={resolvedAssetSource || undefined} alt={asset.title || "图像资产"}/>
          </>}
          <div className="asset-detail-media-actions">
            <a className="asset-detail-media-action asset-detail-download" {...assetDownloadProps(asset)} href={resolvedAssetSource || undefined} aria-disabled={!resolvedAssetSource} aria-label={`下载${asset.kind === "video" ? "视频" : "图像"}`} title="下载原始文件"><Download/></a>
            {onAddToMaterials && <button type="button" className={`asset-detail-media-action asset-detail-material ${materialState === "added" ? "added" : ""}`} disabled={materialState === "adding" || materialState === "added"} aria-label={materialState === "added" ? "已添加到素材库" : "添加到素材库"} title={materialState === "added" ? "已添加到素材库" : "添加到素材库"} onClick={() => onAddToMaterials(asset)}>{materialState === "adding" ? <LoaderCircle className="rotating"/> : materialState === "added" ? <Check/> : <FolderPlus/>}</button>}
          </div>
        </div>
      </div>
      <aside className="asset-detail-info">
        <header><div><h2>{asset.kind === "video" ? "视频生成详情" : "图像生成详情"}</h2><p>{asset.model} · {formatTime(asset.createdAt)}</p></div><button type="button" className="asset-detail-close" aria-label="关闭详情" onClick={onClose}><X/></button></header>
        <section className="asset-prompt-card">
          <header><span>核心提示词</span><button type="button" className={copied ? "copied" : ""} onClick={copyPrompt}>{copied ? <Check/> : <Copy/>}{copied ? "已复制" : "复制"}</button></header>
          <p>{prompt}</p>
        </section>
        {referenceMedia.length > 0 && <section className="asset-reference-card">
          <header><span>{asset.kind === "video" ? "参考素材" : "参考图像"}</span><small>{referenceMedia.length} 项 · 本次调用输入</small></header>
          <div className="asset-reference-grid">{referenceMedia.map((reference, index) => <ReferenceItem reference={reference} index={index} onOpen={setReferencePreview} key={`${reference.name || "reference"}-${index}`}/>)}</div>
        </section>}
        <div className="asset-detail-actions">
          {onRecreate && <button type="button" className="recreate" disabled={recreating} onClick={recreateAsset}>{recreating ? <LoaderCircle className="rotating"/> : <RefreshCw/>}{recreating ? "正在恢复参数与素材" : "重新创作"}</button>}
          {confirmingDelete ? <div className="asset-delete-confirm" role="alert">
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
  </div>{referencePreview && <div className="asset-reference-viewer-backdrop" role="dialog" aria-modal="true" aria-label={`参考素材 ${referencePreview.index + 1} 预览`} onMouseDown={() => setReferencePreview(null)}>
    <section className="asset-reference-viewer" onMouseDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label="关闭参考图" onClick={() => setReferencePreview(null)}><X/></button>
      <div>{referencePreview.isVideo ? <video src={referencePreview.source} controls autoPlay muted playsInline/> : referencePreview.isAudio ? <audio src={referencePreview.source} controls/> : referencePreview.isImage ? <img src={referencePreview.source} alt={referencePreview.name || `参考图 ${referencePreview.index + 1}`}/> : <FileText/>}</div>
      <footer><b>{referencePreview.name || `参考素材 ${referencePreview.index + 1}`}</b><small>{formatBytes(referencePreview.byteSize || referencePreview.size)}</small></footer>
    </section>
  </div>}</>;
}

export function AssetLibrary({ currentUser, notify }) {
  const [assets, setAssets] = useState([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [timeFilter, setTimeFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const [runDetail, setRunDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [materialStates, setMaterialStates] = useState({});
  const requestSequence = useRef(0);

  useEffect(() => {
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    const timer = window.setTimeout(async () => {
      if (!loading) setRefreshing(true);
      try {
        const payload = await apiRequest(assetListPath(query, timeFilter));
        if (requestSequence.current !== sequence) return;
        setAssets(payload.assets || []);
      } catch (error) {
        if (requestSequence.current === sequence) notify(error.message);
      } finally {
        if (requestSequence.current === sequence) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }, query.trim() ? 260 : 0);
    return () => window.clearTimeout(timer);
  }, [query, timeFilter]);

  const visibleAssets = useMemo(() => assets.filter((asset) => {
    if (filter !== "all" && asset.kind !== filter) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${asset.title} ${asset.prompt} ${asset.model}`.toLowerCase().includes(needle);
  }), [assets, filter, query]);

  const counts = useMemo(() => ({
    all: assets.length,
    image: assets.filter((asset) => asset.kind === "image").length,
    video: assets.filter((asset) => asset.kind === "video").length,
  }), [assets]);
  const visibleLocalCount = visibleAssets.filter((asset) => asset.isLocal).length;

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

  async function addToMaterials(asset) {
    if (!asset?.id || ["adding", "added"].includes(materialStates[asset.id])) return;
    setMaterialStates((states) => ({ ...states, [asset.id]: "adding" }));
    try {
      const result = await apiRequest("/api/materials/from-asset", {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });
      setMaterialStates((states) => ({ ...states, [asset.id]: "added" }));
      notify(result.created === false ? "该作品已在素材库中" : "已添加到素材库");
    } catch (error) {
      setMaterialStates((states) => ({ ...states, [asset.id]: "idle" }));
      notify(error.message);
    }
  }

  return <section className="asset-library-shell">
    <header className="asset-library-toolbar">
      <div><span><FolderArchive/></span><div><h2>全部资产</h2><p>图像与视频生成历史统一归档；新结果会自动尝试保存原始文件。</p></div></div>
      <label>{refreshing ? <LoaderCircle className="rotating"/> : <Search/>}<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索提示词或模型" aria-label="搜索资产"/></label>
    </header>
    <div className="asset-library-summary">
      <div className="asset-library-filters">
        <nav aria-label="资产类型筛选">{[["all", "全部"], ["image", "图像"], ["video", "视频"]].map(([value, label]) => <button type="button" key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}<span>{counts[value]}</span></button>)}</nav>
        <label className="asset-time-filter"><CalendarDays/><select value={timeFilter} onChange={(event) => setTimeFilter(event.target.value)} aria-label="按生成时间筛选">{ASSET_TIME_FILTERS.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}</select><ChevronDown/></label>
      </div>
      <p><HardDrive/>{visibleLocalCount} 项已本地保存 <i/> <Database/>当前筛选 {visibleAssets.length} 项</p>
    </div>
    <div className="asset-library-content">
      {loading ? <div className="asset-library-empty"><LoaderCircle className="rotating"/><h3>正在读取资产库</h3></div> : visibleAssets.length ? <div className="asset-library-grid">{visibleAssets.map((asset) => <button type="button" className="asset-library-card" key={asset.id} onClick={() => openAsset(asset)}>
        <AssetPreview asset={asset}/>
        <div className="asset-library-copy"><b>{asset.prompt || asset.title || "未命名资产"}</b><span>{asset.model || "未知模型"}</span><small>{formatTime(asset.createdAt)} · {asset.kind === "video" ? "视频" : `图像 ${asset.sourceIndex + 1}`}</small></div>
      </button>)}</div> : <div className="asset-library-empty"><FolderArchive/><h3>这里还没有匹配的资产</h3><p>完成图像或视频模型调用后，真实输出会自动出现在这里。</p></div>}
    </div>
    <footer className="asset-library-footer"><span><Database/>资产索引保存在本地 SQLite</span><b>{visibleLocalCount}/{visibleAssets.length} 已保存原始文件</b></footer>
    <AssetDetail asset={selected} run={runDetail} notify={notify} onDelete={selected && (currentUser?.role === "admin" || selected.ownerUserId === currentUser?.id) ? deleteSelected : null} onAddToMaterials={addToMaterials} materialState={selected ? materialStates[selected.id] : "idle"} onClose={() => setSelected(null)}/>
  </section>;
}
