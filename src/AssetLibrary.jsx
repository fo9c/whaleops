import { GlassVideo } from "./GlassVideo.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  Clock3,
  Copy,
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
import { startAssetDownload } from "./asset-download.js";
import { RecordFilterSelect, RecordSourceBadge } from "./RecordSource.jsx";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { ManagedMediaPanel } from "./ManagedMediaPanel.jsx";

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

function assetListPath(query, timeFilter, sourceScope) {
  const search = new URLSearchParams();
  search.set("sourceScope", sourceScope);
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

export function assetDownloadProps(asset, notify) {
  return {
    href: mediaSource(asset),
    download: true,
    onClick: async (event) => {
      event.preventDefault();
      try {
        const started = await startAssetDownload(asset);
        if (!started) notify?.("暂时无法下载：作品文件不可用");
      } catch (error) {
        notify?.(error?.message || "下载失败，请稍后重试");
      }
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
  return <div className={`asset-library-preview ${asset.kind === "video" ? "video-preview" : "image-preview"}`}>{asset.kind === "video" ? <><GlassVideo src={source || undefined} muted preload="metadata"/><span className="video-mark"><Film/></span></> : <img src={source || undefined} alt="" loading="lazy" decoding="async"/>}<span className={`storage-mark ${asset.isLocal ? "local" : ""}`}>{asset.isLocal ? <HardDrive/> : <Clock3/>}{asset.isLocal ? "本地" : "临时"}</span><i><Maximize2/>查看详情</i></div>;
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
    <span>{available ? (source ? isImage ? <img src={source} alt="" loading="lazy" decoding="async"/> : isVideo ? <GlassVideo src={source} muted preload="metadata"/> : <><TypeIcon/><small>{isAudio ? "音频" : "文件"}</small></> : <LoaderCircle className="rotating"/>) : <><TypeIcon/><small>原文件未归档</small></>}</span>
    <footer><b>{reference.name || fallbackName}</b><small>{available ? formatBytes(reference.byteSize || reference.size) : "需要重新上传"}</small></footer>
    {available && <i><Maximize2/>查看</i>}
  </button>;
}

export function AssetDetail({ asset, run, onClose, onDelete, onRecreate, onAddToMaterials, materialState = "idle", notify }) {
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [recreating, setRecreating] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [referencePreview, setReferencePreview] = useState(null);
  const videoRef = useRef(null);
  const resolvedAssetSource = useAssetMediaUrl(asset);
  useEffect(() => {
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
  async function removeAsset(options) {
    if (!onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(asset, options);
      setConfirmingDelete(false);
    } catch (error) {
      setDeleting(false);
      throw error;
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
          {asset.kind === "video" ? <GlassVideo ref={videoRef} className="asset-detail-video" src={resolvedAssetSource || undefined} controls autoPlay muted playsInline preload="auto"/> : <>
            <img className="asset-detail-blur" src={resolvedAssetSource || undefined} alt="" aria-hidden="true"/>
            <span className="asset-detail-shade" aria-hidden="true"/>
            <img className="asset-detail-foreground" src={resolvedAssetSource || undefined} alt={asset.title || "图像资产"}/>
          </>}
          <div className="asset-detail-media-actions">
            <a className="asset-detail-media-action asset-detail-download" {...assetDownloadProps(asset, notify)} href={resolvedAssetSource || undefined} aria-disabled={!resolvedAssetSource} aria-label={`下载${asset.kind === "video" ? "视频" : "图像"}`} title="下载原始文件"><Download/></a>
            {onAddToMaterials && <button type="button" className={`asset-detail-media-action asset-detail-material ${materialState === "added" ? "added" : ""}`} disabled={materialState === "adding" || materialState === "added"} aria-label={materialState === "added" ? "已添加到素材库" : "添加到素材库"} title={materialState === "added" ? "已添加到素材库" : "添加到素材库"} onClick={() => onAddToMaterials(asset)}>{materialState === "adding" ? <LoaderCircle className="rotating"/> : materialState === "added" ? <Check/> : <FolderPlus/>}</button>}
          </div>
        </div>
      </div>
      <aside className="asset-detail-info">
        <header><div><h2>{asset.kind === "video" ? "视频生成详情" : "图像生成详情"}</h2><p>{asset.model} · {formatTime(asset.createdAt)}</p></div><button type="button" className="asset-detail-close" aria-label="关闭详情" onClick={onClose}><X/></button></header>
        <div className="record-source-detail"><RecordSourceBadge record={asset} link/></div>
        <section className="asset-prompt-card">
          <header><span>核心提示词</span><button type="button" className={copied ? "copied" : ""} onClick={copyPrompt}>{copied ? <Check/> : <Copy/>}{copied ? "已复制" : "复制"}</button></header>
          <p className="prompt-content-surface">{prompt}</p>
        </section>
        {referenceMedia.length > 0 && <section className="asset-reference-card">
          <header><span>{asset.kind === "video" ? "参考素材" : "参考图像"}</span><small>{referenceMedia.length} 项 · 本次调用输入</small></header>
          <div className="asset-reference-grid">{referenceMedia.map((reference, index) => <ReferenceItem reference={reference} index={index} onOpen={setReferencePreview} key={`${reference.name || "reference"}-${index}`}/>)}</div>
        </section>}
        <div className="asset-detail-actions">
          {onRecreate && <button type="button" className="recreate" disabled={recreating} onClick={recreateAsset}>{recreating ? <LoaderCircle className="rotating"/> : <RefreshCw/>}{recreating ? "正在恢复参数与素材" : "重新创作"}</button>}
          <button type="button" className="danger" disabled={!onDelete} onClick={() => setConfirmingDelete(true)}><Trash2/>删除作品</button></div>
        <dl className="asset-facts">
          <div><dt>类型</dt><dd>{asset.kind === "video" ? "视频" : "图像"}</dd></div>
          <div><dt>文件大小</dt><dd>{formatBytes(asset.byteSize)}</dd></div>
          <div><dt>耗时</dt><dd>{asset.metadata?.latencyMs != null ? `${asset.metadata.latencyMs} ms` : "—"}</dd></div>
          <div><dt>存储</dt><dd>{asset.isLocal ? "本地持久化" : "上游临时地址"}</dd></div>
        </dl>
      </aside>
    </section>
  </div><RecordDeleteDialog open={confirmingDelete} type="asset" recordId={asset.id} title={asset.title || asset.prompt || "当前作品"} onClose={() => setConfirmingDelete(false)} onConfirm={removeAsset}/>{referencePreview && <div className="asset-reference-viewer-backdrop" role="dialog" aria-modal="true" aria-label={`参考素材 ${referencePreview.index + 1} 预览`} onMouseDown={() => setReferencePreview(null)}>
    <section className="asset-reference-viewer" onMouseDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label="关闭参考图" onClick={() => setReferencePreview(null)}><X/></button>
      <div>{referencePreview.isVideo ? <GlassVideo src={referencePreview.source} controls autoPlay muted playsInline/> : referencePreview.isAudio ? <audio src={referencePreview.source} controls/> : referencePreview.isImage ? <img src={referencePreview.source} alt={referencePreview.name || `参考图 ${referencePreview.index + 1}`}/> : <FileText/>}</div>
      <footer><b>{referencePreview.name || `参考素材 ${referencePreview.index + 1}`}</b><small>{formatBytes(referencePreview.byteSize || referencePreview.size)}</small></footer>
    </section>
  </div>}</>;
}

export function AssetLibrary({ currentUser, notify }) {
  const [view, setView] = useState("assets");
  const [assets, setAssets] = useState([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [fileQuery, setFileQuery] = useState("");
  const [retainedOnly, setRetainedOnly] = useState(false);
  const [fileSummary, setFileSummary] = useState("正在读取本地资产…");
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
        const payload = await apiRequest(assetListPath(query, timeFilter, "all"));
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

  async function deleteSelected(asset, { deleteLocalFiles }) {
    await apiRequest(`/api/assets/${encodeURIComponent(asset.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
    requestSequence.current += 1;
    setAssets((items) => items.filter((item) => item.id !== asset.id));
    setSelected(null);
    setRunDetail(null);
    notify(`${asset.kind === "video" ? "视频" : "图像"}作品已删除，账单与审计保留，不自动退款`);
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
      <div><span><FolderArchive/></span><div><h2>{view === "assets" ? "全部资产" : "本地资产"}</h2><p aria-live="polite">{view === "files" ? fileSummary : loading ? "正在读取资产…" : `${visibleLocalCount} 项已本地保存 · 当前筛选 ${visibleAssets.length} 项`}</p></div></div>
      <label>{view === "assets" && refreshing ? <LoaderCircle className="rotating"/> : <Search/>}<input value={view === "assets" ? query : fileQuery} onChange={(event) => (view === "assets" ? setQuery : setFileQuery)(event.target.value)} placeholder={view === "assets" ? "搜索提示词或模型" : "搜索文件名称"} aria-label={view === "assets" ? "搜索资产" : "搜索本地文件"}/></label>
    </header>
    <div className="asset-library-summary">
      {view === "assets" && <div className="asset-library-filters">
        <nav aria-label="资产类型筛选">{[["all", "全部"], ["image", "图像"], ["video", "视频"]].map(([value, label]) => <button type="button" key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}<span>{counts[value]}</span></button>)}</nav>
        <div className="asset-time-menu"><RecordFilterSelect value={timeFilter} onChange={setTimeFilter} options={ASSET_TIME_FILTERS.map(({ id, label }) => ({ value: id, label }))} ariaLabel="按生成时间筛选" icon={CalendarDays}/></div>
      </div>}
      {view === "files" && <button type="button" className="asset-safe-filter" aria-pressed={retainedOnly} onClick={() => setRetainedOnly((value) => !value)}><span>{retainedOnly && <Check aria-hidden="true"/>}</span>仅看可安全清理的文件</button>}
      <nav className="asset-library-view-tabs" aria-label="资产管理范围"><button type="button" className={view === "assets" ? "active" : ""} aria-pressed={view === "assets"} onClick={() => setView("assets")}><FolderArchive/>作品资产</button><button type="button" className={view === "files" ? "active" : ""} aria-pressed={view === "files"} onClick={() => setView("files")}><HardDrive/>本地资产</button></nav>
    </div>
    {view === "files" ? <ManagedMediaPanel notify={notify} query={fileQuery} retainedOnly={retainedOnly} onSummaryChange={setFileSummary}/> : <>
    <div className="asset-library-content">
      {loading ? <div className="asset-library-empty"><LoaderCircle className="rotating"/><h3>正在读取资产库</h3></div> : visibleAssets.length ? <div className="asset-library-grid">{visibleAssets.map((asset) => <button type="button" className="asset-library-card" key={asset.id} onClick={() => openAsset(asset)}>
        <AssetPreview asset={asset}/>
        <div className="asset-library-copy"><b>{asset.prompt || asset.title || "未命名资产"}</b><RecordSourceBadge record={asset}/><span>{asset.model || "未知模型"}</span><small>{formatTime(asset.createdAt)} · {asset.kind === "video" ? "视频" : `图像 ${asset.sourceIndex + 1}`}</small></div>
      </button>)}</div> : <div className="asset-library-empty"><FolderArchive/><h3>这里还没有匹配的资产</h3><p>完成图像或视频模型调用后，真实输出会自动出现在这里。</p></div>}
    </div>
    </>}
    <AssetDetail asset={selected} run={runDetail} notify={notify} onDelete={selected && currentUser ? deleteSelected : null} onAddToMaterials={addToMaterials} materialState={selected ? materialStates[selected.id] : "idle"} onClose={() => setSelected(null)}/>
  </section>;
}
