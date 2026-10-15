import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import {
  AlertCircle,
  AudioLines,
  ArrowRight,
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  Clipboard,
  Clock3,
  Copy,
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  FileImage,
  FileText,
  FileVideo2,
  Heart,
  History,
  Info,
  Link2,
  ListTree,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  MonitorUp,
  PlayCircle,
  RefreshCw,
  ScanSearch,
  Scissors,
  Share2,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  UserRound,
  Workflow,
  X,
  Zap,
  Video,
} from "lucide-react";
import {
  apiRequest,
  clearCollectorWebLogin,
  closeCollectorWebLogin,
  createClientId,
  fetchAuthenticatedMedia,
  getCollectorRecords,
  getCollectorWebLoginStatus,
  getAudioTranscriptionRun,
  getVideoBreakdownRecords,
  getProvider,
  parseCollectorUrl,
  prepareCollectorMediaPreview,
  releaseCollectorMediaPreview,
  revealCollectedMedia,
  resolveCollectorVideo,
  saveVideoBreakdownRecord,
  startCollectorWebLogin,
  uploadBinary,
  usesHeaderAuthTransport,
} from "./api.js";
import { collectorMediaPath, startCollectorVideoDownload } from "./collector-media.js";
import { CreditCostGroup } from "./credit-preview.jsx";
import { normalizeTranscriptSegments } from "./video-breakdown-asr.js";
import { analyzeVideoBreakdown, repairSavedVideoBreakdown } from "./video-breakdown-analysis.js";
import { restoreCanonicalBreakdownArchive, saveCanonicalBreakdownReport } from "./video-breakdown-publication.js";
import { scanBreakdownEvidence, recoverSourceFrames } from "./shot-recognition.js";
import { BreakdownReport } from "./BreakdownReport.jsx";
import { validateBreakdownReport } from "../shared/video-breakdown-report.mjs";
import { audioResultStatus } from "../shared/audio-result-status.mjs";
import { breakdownMediaKeyCandidates, breakdownMediaLastModified, scopedBreakdownMediaKey } from "./video-breakdown-media.js";
import { breakdownRecordForSource, breakdownHistoryStatus } from "./video-breakdown-record-state.js";
import { TASK_MODELS } from "../shared/task-model-routing.mjs";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";

const SAMPLE_URL = "https://www.douyin.com/jingxuan?modal_id=7679096768084069641";

const PLATFORM_RULES = Object.freeze({
  "douyin.com": { platform: "douyin", label: "抖音", kind: "direct" },
  "www.douyin.com": { platform: "douyin", label: "抖音", kind: "direct" },
  "v.douyin.com": { platform: "douyin", label: "抖音", kind: "short" },
});

function identifyUrl(value) {
  const input = String(value || "").trim();
  if (!input) return { state: "empty", message: "粘贴作品链接后自动识别" };

  let url;
  try {
    url = new URL(input);
  } catch {
    const normalized = input.replace(/&amp;/gi, "&").replace(/\\([&?=#])/g, "$1");
    const candidates = [...normalized.matchAll(/https:\/\/[^\s<>"'“”‘’]+/giu)]
      .map((match) => match[0].replace(/[)\]}>，。！？；：、）】》]+$/gu, ""));
    const unique = [...new Set(candidates)];
    if (unique.length !== 1) {
      return {
        state: "invalid",
        message: unique.length
          ? "分享文案中包含多个不同链接，请只保留目标作品链接"
          : "分享文案中没有找到完整的 HTTPS 作品链接",
      };
    }
    try {
      url = new URL(unique[0]);
    } catch {
      return { state: "invalid", message: "分享文案中的链接格式无效" };
    }
  }

  if (url.protocol !== "https:") {
    return { state: "invalid", message: "仅支持 HTTPS 作品链接" };
  }
  if (url.username || url.password || url.port) {
    return { state: "invalid", message: "链接不能包含登录信息或自定义端口" };
  }

  const rule = PLATFORM_RULES[url.hostname.toLowerCase().replace(/\.$/, "")];
  if (!rule) {
    return { state: "invalid", message: "目前仅支持抖音公开作品链接" };
  }
  if (rule.kind === "short") {
    if (!url.pathname || url.pathname === "/") {
      return { state: "invalid", platform: rule.platform, platformLabel: rule.label, message: `${rule.label}短链接缺少分享标识` };
    }
    return {
      state: "valid",
      platform: rule.platform,
      platformLabel: rule.label,
      linkType: "分享短链接",
      contentId: null,
      needsResolution: true,
    };
  }

  if (rule.platform === "douyin") {
    const modalId = url.searchParams.get("modal_id") || "";
    const videoId = url.searchParams.get("vid") || "";
    if (modalId && videoId && modalId !== videoId) {
      return {
        state: "invalid",
        platform: rule.platform,
        platformLabel: rule.label,
        message: "链接中的 modal_id 与 vid 不一致，为避免抓错作品已停止识别",
      };
    }
  }

  let contentId = "";
  let linkType = "";
  let source = "direct";
  if (rule.platform === "douyin") {
    const modalId = url.searchParams.get("modal_id") || "";
    const videoId = url.searchParams.get("vid") || "";
    const userMatch = url.pathname.match(/^\/user\/([^/]{1,240})\/?$/);
    const tab = String(url.searchParams.get("showTab") || "").toLowerCase();
    if (/^\d{5,32}$/.test(modalId) && (!videoId || videoId === modalId)) {
      contentId = modalId;
      if (/^\/jingxuan\/?$/.test(url.pathname)) {
        linkType = "精选页作品";
        source = "selected_feed_modal";
      } else if (/(?:^|\/)search(?:\/|$)/.test(url.pathname)) {
        linkType = "搜索结果作品";
        source = "search_result_modal";
      } else if (userMatch?.[1] !== undefined) {
        if (userMatch[1] !== "self") {
          linkType = "作者主页作品";
          source = "author_profile_modal";
        } else if (tab === "like") {
          linkType = "本人主页 · 喜欢列表";
          source = "self_profile_likes_modal";
        } else if (["collection", "collect", "favorite", "favourite"].includes(tab)) {
          linkType = "本人主页 · 收藏列表";
          source = "self_profile_collection_modal";
        } else {
          linkType = "本人主页作品";
          source = "self_profile_modal";
        }
      } else {
        linkType = "页面弹窗作品";
        source = "page_modal";
      }
    } else {
      const videoMatch = url.pathname.match(/^\/video\/(\d{5,32})\/?$/);
      if (videoMatch) {
        contentId = videoMatch[1];
        linkType = "作品直接链接";
        source = "direct_video";
      } else if (userMatch?.[1] === "self" && tab === "like" && !modalId && !videoId) {
        return {
          state: "selection_required",
          platform: rule.platform,
          platformLabel: rule.label,
          linkType: "本人主页 · 喜欢列表",
          contentId: null,
          canonicalUrl: "https://www.douyin.com/user/self?showTab=like",
          source: "self_profile_likes_index",
          selectionRequired: true,
          message: "这是喜欢列表入口，请先打开目标作品，再复制带 modal_id 的链接",
          needsResolution: false,
        };
      }
    }
  } else if (rule.platform === "kuaishou") {
    contentId = url.pathname.match(/^\/short-video\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1] || "";
    if (contentId) linkType = "作品视频";
  } else {
    const exploreId = url.pathname.match(/^\/explore\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1] || "";
    const sharedItemId = url.pathname.match(/^\/discovery\/item\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1] || "";
    contentId = exploreId || sharedItemId;
    if (exploreId) linkType = "笔记视频";
    if (sharedItemId) {
      linkType = "分享作品链接";
      source = "web_share_item";
    }
  }

  if (!contentId) {
    return {
      state: "invalid",
      platform: rule.platform,
      platformLabel: rule.label,
      message: `已识别${rule.label}，但暂不支持这个链接类型`,
    };
  }

  return {
    state: "valid",
    platform: rule.platform,
    platformLabel: rule.label,
    linkType,
    contentId,
    canonicalUrl: rule.platform === "douyin"
      ? `https://www.douyin.com/video/${contentId}`
      : rule.platform === "xiaohongshu"
        ? `https://www.xiaohongshu.com/explore/${contentId}`
        : `https://www.kuaishou.com/short-video/${contentId}`,
    source,
    needsResolution: false,
  };
}

function formatDuration(durationMs) {
  const totalSeconds = Math.max(0, Math.round(Number(durationMs || 0) / 1000));
  if (!totalSeconds) return "—";
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "—";
  if (number >= 100_000_000) return `${(number / 100_000_000).toFixed(number >= 1_000_000_000 ? 0 : 1).replace(/\.0$/, "")}亿`;
  if (number >= 10_000) return `${(number / 10_000).toFixed(number >= 100_000 ? 0 : 1).replace(/\.0$/, "")}万`;
  return new Intl.NumberFormat("zh-CN").format(number);
}

function formatDate(value, includeTime = false) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", includeTime
    ? { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }
    : { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function formatPublishedAt(value) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

// Platform pages and isolated-browser checks are allowed to take longer than
// ordinary API calls, but a renderer must never leave the primary action in an
// indeterminate "正在解析" state forever when the backend process or browser
// has stopped responding. The timeout only aborts the client wait; it does not
// retry or submit a second platform request.
function withClientTimeout(promise, milliseconds, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => {
      const error = new Error(message);
      error.code = "CLIENT_TIMEOUT";
      reject(error);
    }, milliseconds);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => window.clearTimeout(timer));
}

function formatQuality(asset) {
  const quality = asset?.quality;
  if (!quality) return "未返回";
  const dimensions = quality.width && quality.height ? `${quality.width}×${quality.height}` : "未知尺寸";
  const codec = quality.codec === "h265" ? "H.265" : quality.codec === "h264" ? "H.264" : "编码未知";
  const fps = quality.fps ? ` · ${Math.round(quality.fps)}fps` : "";
  return `${dimensions} · ${codec}${fps}`;
}

function safeMediaUrl(value, protocols) {
  try {
    const parsed = new URL(String(value || ""));
    return protocols.includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function safeLocalAssetUrl(value) {
  return collectorMediaPath(value);
}

function normalizedResult(payload, parsedTarget, sourceUrl) {
  const metadata = payload?.metadata && typeof payload.metadata === "object" ? payload.metadata : {};
  const author = metadata.author && typeof metadata.author === "object" ? metadata.author : {};
  const normalizeAsset = value => {
    const asset = value && typeof value === "object" ? value : null;
    const localUrl = safeLocalAssetUrl(asset?.localUrl);
    return localUrl ? { ...asset, localUrl } : null;
  };
  const statistics = metadata.statistics && typeof metadata.statistics === "object" ? metadata.statistics : {};
  const optionalNumber = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const localAsset = normalizeAsset(payload?.localAsset);
  const downloadAsset = normalizeAsset(payload?.downloadAsset || payload?.localAsset);
  return {
    code: payload?.code || "",
    state: payload?.state || "resolved",
    platform: payload?.platform || parsedTarget?.platform || "",
    platformLabel: parsedTarget?.platformLabel || "短视频平台",
    contentId: String(metadata.id || parsedTarget?.contentId || ""),
    title: String(metadata.title || metadata.pageDescription || metadata.pageTitle || "未命名视频").trim(),
    description: String(metadata.description || metadata.pageDescription || metadata.title || "").trim(),
    createdAt: metadata.createdAt || null,
    resolvedAt: payload?.resolvedAt || null,
    author: {
      id: String(author.id || ""),
      uniqueId: String(author.uniqueId || ""),
      nickname: String(author.nickname || metadata.authorName || "未知作者").trim(),
      signature: String(author.signature || "").trim(),
      followerCount: optionalNumber(author.followerCount),
    },
    statistics: {
      playCount: optionalNumber(statistics.playCount),
      likeCount: optionalNumber(statistics.likeCount),
      commentCount: optionalNumber(statistics.commentCount),
      collectCount: optionalNumber(statistics.collectCount),
      shareCount: optionalNumber(statistics.shareCount),
    },
    durationMs: Number(metadata.durationMs || 0) || null,
    width: Number(metadata.width || 0) || null,
    height: Number(metadata.height || 0) || null,
    coverUrl: safeMediaUrl(metadata.coverUrl, ["https:"]),
    canonicalUrl: safeMediaUrl(metadata.canonicalUrl || parsedTarget?.canonicalUrl || sourceUrl, ["https:"]),
    platformDownloadAllowed: metadata.downloadAllowed === true,
    downloadAllowed: Boolean(downloadAsset?.localUrl),
    localAsset,
    downloadAsset,
    message: String(payload?.message || ""),
  };
}

function RecognitionSummary({ recognition, target, onCopy }) {
  const selectionRequired = recognition.state === "selection_required";
  if (recognition.state !== "valid" && !selectionRequired) {
    return <div className={`data-url-feedback ${recognition.state}`} role="status">
      {recognition.state === "invalid" ? <AlertCircle /> : <Link2 />}
      <span>{recognition.message}</span>
    </div>;
  }

  const resolved = target || recognition;
  return <div className="data-recognition-card" role="status" aria-live="polite" aria-label="链接识别结果">
    <div className="data-recognition-head">
      <span>{selectionRequired ? <Info /> : <CheckCircle2 />}{selectionRequired ? "已规范化列表入口" : "已匹配链接规则"}</span>
      <small>{selectionRequired ? "需打开具体作品" : "无需手动选择平台"}</small>
    </div>
    <dl>
      <div><dt>来源平台</dt><dd><i className={`platform-dot ${resolved.platform}`} />{resolved.platformLabel}</dd></div>
      <div><dt>链接类型</dt><dd>{resolved.linkType || (resolved.source === "short_redirect" ? "分享短链接" : "作品视频")}</dd></div>
      <div>
        <dt>内容 ID</dt>
        <dd className="data-content-id">
          <code>{resolved.contentId || (selectionRequired ? "打开具体作品后识别" : "解析跳转后识别")}</code>
          {resolved.contentId && <button type="button" aria-label="复制内容 ID" title="复制内容 ID" onClick={() => onCopy(resolved.contentId, "内容 ID")}><Copy /></button>}
        </dd>
      </div>
      {resolved.canonicalUrl && <div>
        <dt>规范链接</dt>
        <dd className="data-content-id">
          <code title={resolved.canonicalUrl}>{resolved.canonicalUrl}</code>
          <button type="button" aria-label="复制规范链接" title="复制规范链接" onClick={() => onCopy(resolved.canonicalUrl, "规范链接")}><Copy /></button>
        </dd>
      </div>}
    </dl>
  </div>;
}

function EmptyResult() {
  return <div className="data-empty-result">
    <div className="data-empty-icon"><ScanSearch /></div>
    <h3>等待解析作品链接</h3>
    <p>提交后会依次校验链接规则、平台登录态和页面渲染结果，只展示实际读取到的视频信息。</p>
    <div className="data-flow" aria-label="解析流程">
      <span><Link2 /><b>识别 URL</b><small>平台与内容 ID</small></span>
      <ArrowRight />
      <span><LockKeyhole /><b>校验登录</b><small>工作台共享登录</small></span>
      <ArrowRight />
      <span><FileVideo2 /><b>读取作品</b><small>元数据与权限</small></span>
    </div>
    <div className="data-empty-note"><ShieldCheck /><span><b>登录信息留在平台窗口</b><small>本工具不会要求输入账号密码，也不会把 Cookie 暴露给页面。</small></span></div>
  </div>;
}

function ProgressResult({ status, platformLabel }) {
  const steps = [
    ["parsing", "识别链接", "确认平台、链接类型和内容 ID（超过 30 秒会自动停止）"],
    ["checking", "检查登录态", `读取${platformLabel || "平台"}独立会话状态（超过 12 秒会自动停止）`],
    ["resolving", "解析作品页面", "读取已渲染的结构化视频信息（超过 90 秒会自动停止）"],
  ];
  const activeIndex = Math.max(0, steps.findIndex(([key]) => key === status));
  return <div className="data-progress-result" aria-live="polite">
    <LoaderCircle className="data-spinner" />
    <h3>{steps[activeIndex]?.[1] || "正在处理"}</h3>
    <p>{steps[activeIndex]?.[2] || "请稍候"}</p>
    <ol>
      {steps.map(([key, title], index) => <li key={key} className={index < activeIndex ? "done" : index === activeIndex ? "active" : ""}>
        <span>{index < activeIndex ? <Check /> : index + 1}</span><b>{title}</b>
      </li>)}
    </ol>
  </div>;
}

function ErrorResult({ error, retry }) {
  return <div className="data-error-result" role="alert">
    <span><AlertCircle /></span>
    <h3>暂时无法完成解析</h3>
    <p>{error?.message || "页面没有返回可验证的视频信息，请检查链接后重试。"}</p>
    {error?.code && <code>{error.code}</code>}
    <button type="button" onClick={retry}><RefreshCw />重新解析</button>
  </div>;
}

function RecordRail({ records, selectedRecordId, loading, onSelect }) {
  return <section className="data-records" aria-label="解析记录">
    <div className="data-records-label">
      <span><History />解析记录<small>{loading ? "读取中" : `${records.length} 条`}</small></span>
    </div>
    <div className="data-records-rail">
      {loading && records.length === 0
        ? <div className="data-records-loading"><LoaderCircle className="data-spinner" />正在读取记录</div>
        : records.length === 0
          ? <div className="data-records-loading">完成首次解析后，记录会保留在这里</div>
          : records.map((record) => {
              const target = {
                platform: record.platform,
                platformLabel: record.platform === "douyin" ? "抖音" : record.platform === "xiaohongshu" ? "小红书" : record.platform === "kuaishou" ? "快手" : "短视频平台",
                contentId: record.contentId,
                canonicalUrl: record.canonicalUrl,
              };
              const item = normalizedResult(record.result, target, record.sourceUrl);
              return <button
                key={record.id}
                type="button"
                className={record.id === selectedRecordId ? "selected" : ""}
                aria-pressed={record.id === selectedRecordId}
                onClick={() => onSelect(record)}
              >
                <span className="data-record-thumb">
                  {item.coverUrl ? <img src={item.coverUrl} alt="" /> : <FileVideo2 />}
                  {item.downloadAsset?.localUrl && <i><PlayCircle /></i>}
                </span>
                <span className="data-record-copy">
                  <b title={item.title}>{item.title}</b>
                  <small>{record.ownerDisplayName ? `${record.ownerDisplayName} · ` : ""}{item.author.nickname} · {formatDate(record.updatedAt, true)}</small>
                </span>
              </button>;
            })}
    </div>
  </section>;
}

function VideoResultActions({ result, onDownload, downloading, onDelete, deleting }) {
  const downloadable = Boolean(result?.downloadAsset?.localUrl);
  return <div className="data-result-actions" aria-label="视频记录操作">
    {result?.canonicalUrl && <button type="button" aria-label="查看原作品" onClick={() => window.open(result.canonicalUrl, "_blank", "noopener,noreferrer")}><ExternalLink aria-hidden="true"/><span>查看原作品</span></button>}
    <button type="button" className="primary" disabled={!downloadable || downloading || deleting} onClick={onDownload}>
      {downloading ? <LoaderCircle className="data-spinner" aria-hidden="true"/> : <Download aria-hidden="true"/>}
      <span>{downloading ? "正在保存…" : "下载视频"}</span>
    </button>
    <button type="button" className="danger" disabled={deleting || downloading || !onDelete} onClick={onDelete}>
      {deleting ? <LoaderCircle className="data-spinner" aria-hidden="true"/> : <Trash2 aria-hidden="true"/>}
      <span>{deleting ? "删除中…" : "删除记录"}</span>
    </button>
  </div>;
}

function VideoResult({ result }) {
  const source = result.localAsset?.localUrl || "";
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [preview, setPreview] = useState({ source: "", url: "", state: "loading", error: "" });
  const [backdrop, setBackdrop] = useState(null);
  const backdropUrl = backdrop?.source === source ? backdrop.image : result.coverUrl;
  useEffect(() => {
    let active = true;
    let nativeUrl = "";
    setPreview({ source, url: "", state: source ? "loading" : "empty", error: "" });
    if (source) {
      const prepare = usesHeaderAuthTransport()
        ? prepareCollectorMediaPreview(source)
        : Promise.resolve({ localUrl: source });
      prepare.then(prepared => {
        nativeUrl = usesHeaderAuthTransport() ? prepared.localUrl : "";
        if (!active) {
          if (nativeUrl) void Promise.resolve(releaseCollectorMediaPreview(nativeUrl)).catch(() => {});
          return;
        }
        if (!prepared?.localUrl) throw new Error("未能读取归档视频，请重试预览");
        setPreview({ source, url: prepared.localUrl, state: "loading", error: "" });
      }).catch(caught => {
        const message = caught?.message === "采集视频文件不存在，请重新采集"
          ? "预览文件不存在，请重试预览；若原文件仍在，可独立下载"
          : caught?.message || "视频读取失败，请重试预览";
        if (active) setPreview({ source, url: "", state: "error", error: message });
      });
    }
    return () => {
      active = false;
      if (nativeUrl) void Promise.resolve(releaseCollectorMediaPreview(nativeUrl)).catch(() => {});
    };
  }, [source, previewAttempt]);
  const currentPreview = preview.source === source ? preview : { url: "", state: "loading", error: "" };
  useEffect(() => {
    if (!source || currentPreview.state !== "loading") return;
    const timer = setTimeout(() => setPreview(current => current.source === source && current.state === "loading"
      ? { ...current, state: "error", error: "视频读取超时，请重试预览；仍可独立下载原文件" }
      : current), 30_000);
    return () => clearTimeout(timer);
  }, [source, currentPreview.state, currentPreview.url]);
  const previewReady = () => setPreview(current => current.source === source ? { ...current, state: "ready", error: "" } : current);
  const previewFailed = event => {
    const code = event.currentTarget.error?.code;
    const message = [3, 4].includes(code)
      ? "播放器无法解码此视频，请下载原文件使用本机播放器查看"
      : "视频读取失败，请重试预览或下载原文件";
    setPreview(current => current.source === source ? { ...current, state: "error", error: message } : current);
  };
  const captureBackdrop = (event) => {
    const video = event.currentTarget;
    if (!video.videoWidth || !video.videoHeight) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = Math.max(1, Math.round(240 * video.videoHeight / video.videoWidth));
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      setBackdrop({ source, image: canvas.toDataURL("image/jpeg", .6) });
    } catch { /* Keep the cover or neutral glass background for restricted media. */ }
  };
  const hasVideo = Boolean(result.localAsset?.localUrl);
  const downloadable = Boolean(result.downloadAsset?.localUrl);
  const downloadWidth = Number(result.downloadAsset?.quality?.width || result.width || 0);
  const downloadHeight = Number(result.downloadAsset?.quality?.height || result.height || 0);
  const downloadDimensions = downloadWidth && downloadHeight ? `${downloadWidth} × ${downloadHeight}` : "—";
  const author = result.author && typeof result.author === "object"
    ? result.author
    : { nickname: String(result.author || "未知作者"), uniqueId: "", signature: "" };
  const statistics = result.statistics && typeof result.statistics === "object" ? result.statistics : {};
  const socialMetrics = [
    { Icon: Eye, label: "播放", value: statistics.playCount, unavailable: !(Number(statistics.playCount) > 0) },
    { Icon: Heart, label: "点赞", value: statistics.likeCount },
    { Icon: MessageCircle, label: "评论", value: statistics.commentCount },
    { Icon: Bookmark, label: "收藏", value: statistics.collectCount },
    { Icon: Share2, label: "分享", value: statistics.shareCount },
  ];
  return <div className="data-video-result">
    <div className="data-media-stage">
      {backdropUrl && <img className="data-media-backdrop" src={backdropUrl} alt="" aria-hidden="true"/>}
      {hasVideo
        ? currentPreview.url && <video key={`${source}:${previewAttempt}`} src={currentPreview.url} aria-label={result.title || "采集视频预览"} poster={result.coverUrl || undefined} controls playsInline preload="metadata" onLoadedData={event => { captureBackdrop(event); previewReady(); }} onCanPlay={previewReady} onError={previewFailed} />
        : result.coverUrl
          ? <img src={result.coverUrl} alt={result.title ? `${result.title}封面` : "视频封面"} />
          : <div className="data-media-unavailable"><FileVideo2 /><b>已读取作品信息</b><small>平台未提供可在本机播放的媒体文件</small></div>}
      {hasVideo && currentPreview.state !== "ready" && <div className="data-media-feedback" role={currentPreview.state === "error" ? "alert" : "status"} aria-live="polite">
        {currentPreview.state === "error" ? <AlertCircle aria-hidden="true"/> : <FileVideo2 aria-hidden="true"/>}
        <p>{currentPreview.state === "error" ? currentPreview.error : "正在读取本地视频…"}</p>
        {currentPreview.state === "error" && <button type="button" onClick={() => setPreviewAttempt(value => value + 1)}><RefreshCw aria-hidden="true"/>重试预览</button>}
      </div>}
      <div className="data-media-badges">
        {hasVideo && <span className="muted">预览 {formatQuality(result.localAsset)}</span>}
        {downloadable && <span className="muted">下载 {formatQuality(result.downloadAsset)}</span>}
        {!hasVideo && <span className="muted">{result.coverUrl ? "封面预览" : "无媒体预览"}</span>}
      </div>
    </div>
    <div className="data-result-body">
      <div className="data-result-title">
        <div>
          <h3 title={result.title}>{result.title}</h3>
          <p><CalendarDays />发布于 {formatPublishedAt(result.createdAt)}</p>
        </div>
      </div>
      <div className="data-result-description">
        <span>作品简介</span>
        <p>{result.description || "页面未返回作品简介。"}</p>
      </div>
      <div className="data-author-card">
        <span><UserRound /></span>
        <div>
          <small>作者详情</small>
          <b>{author.nickname}</b>
          <p>{author.signature || "页面未返回作者签名"}</p>
        </div>
        {author.uniqueId && <code title={author.uniqueId}>抖音号 {author.uniqueId}</code>}
      </div>
      <dl className="data-social-metrics">
        {socialMetrics.map(({ Icon, label, value, unavailable }) => <div key={label}><dt><Icon />{label}</dt><dd className={unavailable ? "unavailable" : ""}>{unavailable ? "暂不可用" : formatCount(value)}</dd></div>)}
      </dl>
      <dl className="data-result-metrics">
        <div><dt><Clock3 />视频时长</dt><dd>{formatDuration(result.durationMs)}</dd></div>
        <div><dt><Download />下载尺寸</dt><dd>{downloadDimensions}</dd></div>
        <div><dt><Link2 />内容 ID</dt><dd>{result.contentId || "—"}</dd></div>
      </dl>
    </div>
  </div>;
}


function LoginDialog({ dialog, onClose, onLogin, onRetry, onContinue, onRefresh, checking }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const closing = dialog?.mode === "closing";
  const waiting = dialog?.mode === "opening" || closing;
  const desktopRequired = dialog?.mode === "desktop_required";
  const webQr = ["web_qr", "waiting_confirmation", "qr_expired"].includes(dialog?.mode);
  const webFlow = webQr || dialog?.transport === "web";
  const qrExpired = dialog?.mode === "qr_expired";
  const waitingConfirmation = dialog?.mode === "waiting_confirmation";
  const verification = dialog?.mode === "verification";
  const reauth = dialog?.mode === "reauth";
  const authenticatedReady = dialog?.mode === "authenticated_ready";
  const browserLogin = ["login", "browser_login", "opening"].includes(dialog?.mode)
    && dialog?.transport === "visible_edge";
  useEffect(() => {
    if (!dialog) return undefined;
    const background = [...document.querySelectorAll(".sidebar, .page-header, .data-input-column, .data-result-panel")];
    const previousState = background.map(element => ({
      element,
      inert: element.inert,
      ariaHidden: element.getAttribute("aria-hidden"),
    }));
    background.forEach(element => {
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    });

    const focusTimer = requestAnimationFrame(() => {
      const target = dialogRef.current?.querySelector("[autofocus]") || dialogRef.current;
      target?.focus();
    });
    const handleKeys = event => {
      if (event.key === "Escape" && !waiting) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...(dialogRef.current?.querySelectorAll(
        "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      ) || [])].filter(element => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeys);
    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener("keydown", handleKeys);
      previousState.forEach(({ element, inert, ariaHidden }) => {
        element.inert = inert;
        if (ariaHidden == null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      });
    };
  }, [Boolean(dialog), dialog?.mode, waiting]);
  if (!dialog) return null;
  const title = closing
    ? "正在关闭登录窗口"
    : authenticatedReady
    ? "抖音已登录"
    : desktopRequired
    ? "请在桌面版完成登录"
    : webQr
      ? qrExpired
        ? `${dialog.platformLabel}登录二维码已过期`
        : waitingConfirmation
          ? `请在${dialog.platformLabel} App 中确认登录`
          : `扫码登录${dialog.platformLabel}`
      : verification
      ? `需要完成${dialog.platformLabel}安全验证`
      : browserLogin
        ? "在独立 Edge 窗口登录抖音"
      : reauth
        ? `需要重新登录${dialog.platformLabel}`
      : webFlow
        ? `需要扫码登录${dialog.platformLabel}`
        : `需要先登录${dialog.platformLabel}`;
  return <div className="data-modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && !waiting && onClose()}>
    <section ref={dialogRef} className="data-login-dialog" role="dialog" aria-modal="true" aria-labelledby="data-login-title" tabIndex="-1">
      {!waiting && <button className="data-dialog-close" type="button" aria-label="关闭" onClick={onClose}><X aria-hidden="true"/></button>}
      <div className={`data-dialog-icon ${verification ? "warning" : ""}`} aria-hidden="true">{desktopRequired ? <MonitorUp /> : verification ? <AlertCircle /> : <LockKeyhole />}</div>
      <h2 id="data-login-title">{title}</h2>
      {closing ? <>
        <p>正在关闭独立 Edge 登录窗口，登录资料会保留，请稍候。</p>
        <div className="data-dialog-wait" role="status"><LoaderCircle className="data-spinner" aria-hidden="true"/><span>正在切换采集会话…</span></div>
      </> : authenticatedReady ? <>
        <p>已确认当前 Edge 登录会话可用。点击下方按钮关闭登录窗口，并继续解析当前视频。</p>
        <div className="data-dialog-security"><ShieldCheck aria-hidden="true"/><span>登录资料保存在采集浏览器的独立会话中，不会写入普通 Edge 配置。</span></div>
      </> : browserLogin ? <>
        <p>{waiting ? "正在打开独立 Edge 登录窗口，请稍候。" : dialog.mode === "login" ? "点击下方按钮后才会打开独立 Edge 窗口。请在那里完成抖音登录，再返回这里确认并继续采集。" : "请在独立 Edge 窗口完成扫码或账号验证；返回这里后会自动检测，确认已登录后再关闭窗口并继续采集。若窗口未打开，请取消后重试。"}</p>
        <div className="data-dialog-security"><MonitorUp aria-hidden="true"/><span>这是采集专用浏览器资料，不会读取或修改你日常 Edge 的 Cookie。</span></div>
      </> : waiting ? <>
        <p>{webFlow ? "正在打开抖音登录窗口并获取二维码。" : "登录窗口已经打开，请在那里完成扫码、账号登录或验证码。完成后回到这里，系统会继续检测。"}</p>
        <div className="data-dialog-wait"><LoaderCircle className="data-spinner" /><span><b>{webFlow ? "正在生成安全登录二维码" : "正在等待登录结果"}</b><small>请勿在本工具内输入平台密码</small></span></div>
      </> : webQr ? <>
        <p>{qrExpired
          ? "本次二维码已经失效，请刷新后重新扫码。"
          : waitingConfirmation
            ? `已检测到扫码，请在${dialog.platformLabel} App 中确认本次网页登录。`
            : `使用${dialog.platformLabel} App 扫描二维码。确认后会自动继续解析当前视频。`}</p>
        <div className={`data-dialog-qr ${qrExpired ? "expired" : ""}`}>
          {dialog.qrCode
            ? <img src={dialog.qrCode} alt={`${dialog.platformLabel}登录二维码`} />
            : <div><LoaderCircle className="data-spinner" /><span>正在获取二维码</span></div>}
          {qrExpired && <span>二维码已过期</span>}
        </div>
        <div className="data-dialog-security"><ShieldCheck /><span>Cookie 仅保存在后端隔离会话，不会返回给网页或写入前端存储。</span></div>
      </> : desktopRequired ? <>
        <p>浏览器预览不能安全持久化并复用第三方平台 Cookie。请在 Windows 桌面应用中打开此功能，再进入可见的{dialog.platformLabel}登录窗口。</p>
        <div className="data-dialog-security"><ShieldCheck /><span>平台账号、密码与 Cookie 不会进入当前网页。</span></div>
      </> : verification ? <>
        <p>{webFlow ? "平台拦截了作品页面渲染。请重新获取二维码；如果仍要求滑块或验证码，本次网页解析会停止并明确提示。" : "平台拦截了作品页面渲染。请在即将打开的可见窗口中手动完成验证码或安全校验，然后返回继续。"}</p>
        <div className="data-dialog-security"><Info /><span>{webFlow ? "系统不会自动绕过平台安全验证。" : "验证码只能由你本人在平台页面中完成。"}</span></div>
      </> : reauth ? <>
        <p>虽然检测到登录 Cookie，但作品页面仍显示登录墙，说明会话可能已经过期。请在可见的作品窗口中重新登录，关闭窗口后会再次校验。</p>
        <div className="data-dialog-security"><ShieldCheck /><span>不会复用页面自报的登录状态，只以重新渲染的作品结果为准。</span></div>
      </> : <>
        <p>{webFlow
          ? `解析作品前需要有效的${dialog.platformLabel}会话。二维码会直接显示在当前网页中，扫码确认后系统自动继续读取原链接。`
          : `解析作品前需要确认有效的平台会话。登录会在独立的${dialog.platformLabel}窗口中完成，成功后系统会自动继续读取当前链接。`}</p>
        <div className="data-dialog-security"><ShieldCheck /><span>{webFlow ? "不需要额外窗口；Cookie 仅由后端隔离保存。" : "不会收集账号密码，也不会向渲染页面暴露 Cookie。"}</span></div>
      </>}
      {dialog.statusMessage && <p role="status" aria-live="polite">{dialog.statusMessage}</p>}
      <footer>
        {!waiting && <button type="button" className="secondary" autoFocus={desktopRequired} onClick={onClose}>{desktopRequired ? "我知道了" : dialog.windowOpened ? "取消并关闭窗口" : "暂不登录"}</button>}
        {!waiting && !desktopRequired && <button type="button" className="primary" disabled={checking} autoFocus={!webQr} onClick={authenticatedReady ? onContinue : dialog.windowOpened ? onRefresh : verification ? onRetry : onLogin}>
          {checking ? <LoaderCircle className="data-spinner" aria-hidden="true"/> : authenticatedReady ? <Check aria-hidden="true"/> : dialog.windowOpened || webQr ? <RefreshCw aria-hidden="true"/> : <ExternalLink aria-hidden="true"/>}{checking ? "正在检测…" : authenticatedReady ? "关闭登录窗口并继续采集" : dialog.windowOpened ? "检测登录状态" : webQr ? "刷新二维码" : verification ? `打开${dialog.platformLabel}验证窗口` : browserLogin ? `打开${dialog.platformLabel}登录窗口` : reauth ? `打开${dialog.platformLabel}重新登录` : `前往${dialog.platformLabel}登录`}
        </button>}
      </footer>
    </section>
  </div>;
}

function finiteVideoDuration(value, fallback = 0.1) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function waitForVideoSeek(video, time) {
  const duration = finiteVideoDuration(video?.duration, 0.1);
  // Keep a small tail from the exact end (some decoders reject a seek to the
  // final presentation timestamp), but scale that tail for sub-second clips
  // so a 0.1–1 second video still gets samples across its real duration.
  const tail = Math.min(0.08, Math.max(0.005, duration * 0.05));
  const safeTime = Math.max(0, Math.min(Math.max(0, duration - tail), Number(time) || 0));
  if (video.readyState >= 2 && Math.abs(video.currentTime - safeTime) < 0.04) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(new Error("读取视频关键帧超时")), 8000);
    const finish = (error) => {
      window.clearTimeout(timeout);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      if (error) reject(error); else resolve();
    };
    const onSeeked = () => finish();
    const onError = () => finish(new Error("视频解码失败"));
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = safeTime;
  });
}

async function captureMissingSegmentFrames(video, sections, isCurrent = () => true) {
  const source = Array.isArray(sections) ? sections : [];
  const missing = source.filter((section) => !section?.thumbnail);
  if (!video || !missing.length) return source;
  const frameWidth = 240;
  const frameHeight = Math.max(90, Math.round(frameWidth * (video.videoHeight || 9) / Math.max(1, video.videoWidth || 16)));
  const canvas = document.createElement("canvas");
  canvas.width = frameWidth;
  canvas.height = frameHeight;
  const context = canvas.getContext("2d");
  if (!context) return source;
  const wasPaused = video.paused;
  const originalTime = video.currentTime;
  const thumbnails = new Map();
  video.pause();
  try {
    for (const section of missing) {
      if (!isCurrent()) break;
      const start = Math.max(0, Number(section.start) || 0);
      const end = Math.max(start, Number(section.end) || start);
      const savedFrameTime = section.representativeFrameTime ?? section.evidenceFrameTime;
      const evidenceTime = savedFrameTime != null && Number.isFinite(Number(savedFrameTime))
        ? Number(savedFrameTime)
        : start + Math.max(0, end - start) * .38;
      await waitForVideoSeek(video, evidenceTime);
      context.drawImage(video, 0, 0, frameWidth, frameHeight);
      thumbnails.set(section.id, {
        thumbnail: canvas.toDataURL("image/jpeg", .72),
        evidenceFrameTime: Math.round(video.currentTime * 1000) / 1000,
      });
    }
  } finally {
    await waitForVideoSeek(video, originalTime).catch(() => {});
    if (!wasPaused) video.play().catch(() => {});
  }
  return source.map((section) => thumbnails.has(section.id) ? { ...section, ...thumbnails.get(section.id) } : section);
}

function breakdownClock(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = String(Math.floor(value % 60)).padStart(2, "0");
  return `${minutes}:${rest}`;
}

const BREAKDOWN_RECORDS_STORAGE_KEY = "yingyan.video-breakdown.records";
const BREAKDOWN_KNOWLEDGE_STORAGE_KEY = "yingyan.video-breakdown.knowledge";
const BREAKDOWN_MEDIA_DB_NAME = "yingyan-video-breakdown-media";
const BREAKDOWN_MEDIA_STORE_NAME = "videos";
const BREAKDOWN_FRAME_STORE_NAME = "frames";

function scopedBreakdownKey(base, ownerId) {
  // Local snapshots are not an authentication boundary. Namespacing them by
  // the server-selected identity prevents a second identity on the same
  // browser from seeing or migrating the previous user's history.
  const safeOwner = String(ownerId || "unbound").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return `${base}:${safeOwner}`;
}

function readBreakdownStorage(key, fallback = []) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeBreakdownStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function openBreakdownMediaDb() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("当前环境不支持本地视频缓存"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BREAKDOWN_MEDIA_DB_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BREAKDOWN_MEDIA_STORE_NAME)) request.result.createObjectStore(BREAKDOWN_MEDIA_STORE_NAME);
      if (!request.result.objectStoreNames.contains(BREAKDOWN_FRAME_STORE_NAME)) request.result.createObjectStore(BREAKDOWN_FRAME_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本地视频缓存"));
  });
}

async function cacheBreakdownFrames(stableKey, segments) {
  const frames = (Array.isArray(segments) ? segments : []).filter((segment) => segment?.id && /^data:image\//i.test(segment?.thumbnail || ""));
  if (!stableKey || !frames.length) return false;
  let database;
  try {
    database = await openBreakdownMediaDb();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(BREAKDOWN_FRAME_STORE_NAME, "readwrite");
      const store = transaction.objectStore(BREAKDOWN_FRAME_STORE_NAME);
      frames.forEach((segment) => store.put({
        thumbnail: segment.thumbnail,
        evidenceFrameTime: Number.isFinite(Number(segment.evidenceFrameTime)) ? Number(segment.evidenceFrameTime) : null,
        cachedAt: new Date().toISOString(),
      }, `${stableKey}:${segment.id}`));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("关键帧缓存失败"));
    });
    return true;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

async function readCachedBreakdownFrames(stableKey, segments) {
  const source = Array.isArray(segments) ? segments : [];
  if (!stableKey || !source.length) return new Map();
  let database;
  try {
    database = await openBreakdownMediaDb();
    const entries = await Promise.all(source.map((segment) => new Promise((resolve) => {
      const transaction = database.transaction(BREAKDOWN_FRAME_STORE_NAME, "readonly");
      const request = transaction.objectStore(BREAKDOWN_FRAME_STORE_NAME).get(`${stableKey}:${segment.id}`);
      request.onsuccess = () => resolve([segment.id, request.result || null]);
      request.onerror = () => resolve([segment.id, null]);
    })));
    return new Map(entries.filter(([, frame]) => /^data:image\//i.test(frame?.thumbnail || "")));
  } catch {
    return new Map();
  } finally {
    database?.close();
  }
}

async function deleteCachedBreakdownFrames(stableKey, segments) {
  const source = Array.isArray(segments) ? segments : [];
  if (!stableKey || !source.length) return false;
  let database;
  try {
    database = await openBreakdownMediaDb();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(BREAKDOWN_FRAME_STORE_NAME, "readwrite");
      const store = transaction.objectStore(BREAKDOWN_FRAME_STORE_NAME);
      source.forEach((segment) => store.delete(`${stableKey}:${segment.id}`));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("删除关键帧缓存失败"));
    });
    return true;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

async function cacheBreakdownVideo(stableKey, file) {
  if (!stableKey || !file) return false;
  let database;
  try {
    database = await openBreakdownMediaDb();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(BREAKDOWN_MEDIA_STORE_NAME, "readwrite");
      transaction.objectStore(BREAKDOWN_MEDIA_STORE_NAME).put({
        blob: file,
        name: file.name,
        type: file.type || "video/mp4",
        size: file.size,
        lastModified: file.lastModified,
        cachedAt: new Date().toISOString(),
      }, stableKey);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("视频缓存失败"));
    });
    return true;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

async function readCachedBreakdownVideo(stableKey) {
  if (!stableKey) return null;
  let database;
  try {
    database = await openBreakdownMediaDb();
    const cached = await new Promise((resolve, reject) => {
      const transaction = database.transaction(BREAKDOWN_MEDIA_STORE_NAME, "readonly");
      const request = transaction.objectStore(BREAKDOWN_MEDIA_STORE_NAME).get(stableKey);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("读取视频缓存失败"));
    });
    if (!cached?.blob) return null;
    return new File([cached.blob], cached.name || "拆解视频.mp4", {
      type: cached.type || cached.blob.type || "video/mp4",
      lastModified: Number(cached.lastModified) || Date.now(),
    });
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

async function deleteCachedBreakdownVideo(stableKey) {
  if (!stableKey) return false;
  let database;
  try {
    database = await openBreakdownMediaDb();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(BREAKDOWN_MEDIA_STORE_NAME, "readwrite");
      transaction.objectStore(BREAKDOWN_MEDIA_STORE_NAME).delete(stableKey);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("删除视频缓存失败"));
    });
    return true;
  } catch {
    return false;
  } finally {
    database?.close();
  }
}

// The backend intentionally rejects data URLs and raw media bytes. Keep the
// renderer-only thumbnail out of the payload while preserving all editable
// analysis fields and enough metadata to restore the record later.
function breakdownRecordPayload(record) {
  const segments = Array.isArray(record?.segments)
    ? record.segments.map(({ thumbnail: _thumbnail, ...segment }) => segment)
    : [];
  const transcriptSegments = normalizeTranscriptSegments(
    Array.isArray(record?.transcriptSegments)
      ? record.transcriptSegments
      : Array.isArray(record?.facts?.transcriptSegments) ? record.facts.transcriptSegments : [],
    record?.facts?.duration,
  );
  return {
    id: record?.id,
    stableKey: String(record?.stableKey || `${record?.sourceName || "video"}:${record?.sourceByteSize || record?.facts?.size || 0}`),
    sourceName: record?.sourceName || "本地视频",
    sourceMimeType: record?.sourceMimeType || "video/*",
    sourceByteSize: Number(record?.sourceByteSize || record?.facts?.size || 0) || 0,
    facts: record?.facts && typeof record.facts === "object" ? record.facts : {},
    transcript: String(record?.transcript || ""),
    segments,
    // Sentence timing and resumable status have dedicated server columns.
    // Keep the nested facts fallback for records created by older builds.
    transcriptSegments,
    analysisStage: ["idle", "scanning", "queued", "transcribing", "analyzing", "ready", "failed"].includes(record?.analysisStage)
      ? record.analysisStage
      : undefined,
    // Keep omitted lifecycle fields omitted. The server treats an explicit
    // null as a deliberate clear, while an omitted field preserves a pending
    // ASR task during a partial metadata/segment update.
    analysisErrorCode: Object.prototype.hasOwnProperty.call(record || {}, "analysisErrorCode")
      ? (record.analysisErrorCode ?? null)
      : undefined,
    analysisErrorMessage: Object.prototype.hasOwnProperty.call(record || {}, "analysisErrorMessage")
      ? (record.analysisErrorMessage ?? null)
      : undefined,
    asrRunId: Object.prototype.hasOwnProperty.call(record || {}, "asrRunId")
      ? (record.asrRunId ?? null)
      : undefined,
    // Preserve the distinction between an omitted lifecycle field and an
    // explicit status. A thumbnail/segment edit can be saved while ASR is
    // still transcribing; defaulting an older record to `ready` here would
    // clear its pending stage on the server and make refresh unable to resume
    // the task. New records are given their status by persistAnalysisRecord or
    // by the store's safe default.
    analysisStatus: ["draft", "ready", "failed"].includes(record?.analysisStatus)
      ? record.analysisStatus
      : undefined,
  };
}

function breakdownStableKey(file) {
  if (!file) return "";
  if (typeof file === "string") return file;
  return `${file.name || "video"}:${Number(file.size) || 0}:${Number(file.lastModified) || 0}`;
}

function isRateLimitedError(error) {
  return Number(error?.status || error?.payload?.status || 0) === 429
    || /429|too many requests|请求过于频繁|rate.?limit/i.test(String(error?.message || ""));
}

async function migrateBreakdownItems(items, save, limit) {
  const migrated = [];
  let rateLimited = false;
  // Keep migration deliberately sequential. A previous local prototype could
  // contain dozens of records; firing every POST at once made a rate-limited
  // backend return 429s even though no model call was involved.
  for (const item of (Array.isArray(items) ? items : []).slice(0, limit)) {
    try {
      const saved = await save(item);
      if (saved) migrated.push(saved);
    } catch (error) {
      // A 429 is a signal to stop this background migration, not to keep
      // hammering the endpoint. The caller merges the untouched local
      // snapshot back into the view, so no history disappears.
      if (isRateLimitedError(error)) {
        rateLimited = true;
        break;
      }
    }
  }
  return { items: migrated, rateLimited };
}

function breakdownRecordKey(record) {
  return String(record?.stableKey || `${record?.sourceName || "video"}:${record?.sourceByteSize || record?.facts?.size || 0}`).trim();
}

function breakdownHistoryKey(record) {
  return record?.id ? `id:${record.id}` : `legacy:${record?.ownerUserId || ""}:${breakdownRecordKey(record)}`;
}

function breakdownRecordTimestamp(record) {
  const timestamp = Date.parse(record?.updatedAt || record?.createdAt || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function mergeBreakdownThumbnails(records, localRecords) {
  const serverRecords = Array.isArray(records) ? records.filter(Boolean) : [];
  const localItems = Array.isArray(localRecords) ? localRecords.filter(Boolean) : [];
  const grouped = new Map();
  // Shared editing does not merge record identities. Different records can
  // reference the same source file, including records created by old users.
  [...serverRecords, ...localItems].forEach((item) => {
    const key = breakdownHistoryKey(item);
    if (!key) return;
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, { key, server: serverRecords.includes(item) ? item : null, local: localItems.includes(item) ? item : null });
      return;
    }
    if (serverRecords.includes(item)) current.server = item;
    if (localItems.includes(item)) current.local = item;
  });
  return [...grouped.values()].map(({ server, local }) => {
    if (!server) return { ...local, stableKey: breakdownRecordKey(local) };
    if (!local) return { ...server, stableKey: breakdownRecordKey(server) };
    // V2 reports are indivisible canonical archives, not editable templates.
    // Only matching session thumbnails may supplement the saved snapshot.
    if (server.facts?.analysisRunId || Number(server.facts?.breakdownInsights?.schemaVersion) === 2) {
      return archivedBreakdownWithFrames(server, local);
    }
    const localIsNewer = breakdownRecordTimestamp(local) >= breakdownRecordTimestamp(server);
    const primary = localIsNewer ? local : server;
    const secondary = localIsNewer ? server : local;
    const secondaryInsights = secondary.facts?.breakdownInsights;
    const primaryInsights = primary.facts?.breakdownInsights;
    const mergedInsights = secondaryInsights || primaryInsights
      ? {
          ...(secondaryInsights || {}),
          ...(primaryInsights || {}),
          overview: { ...(secondaryInsights?.overview || {}), ...(primaryInsights?.overview || {}) },
          ratioTables: { ...(secondaryInsights?.ratioTables || {}), ...(primaryInsights?.ratioTables || {}) },
          replication: { ...(secondaryInsights?.replication || {}), ...(primaryInsights?.replication || {}) },
          architecture: {
            ...(secondaryInsights?.architecture || {}),
            ...(primaryInsights?.architecture || {}),
            modules: (Array.isArray(primaryInsights?.architecture?.modules) && primaryInsights.architecture.modules.length
              ? primaryInsights.architecture.modules
              : Array.isArray(secondaryInsights?.architecture?.modules) && secondaryInsights.architecture.modules.length
                ? secondaryInsights.architecture.modules
                : []),
            applicationFlow: (Array.isArray(primaryInsights?.architecture?.applicationFlow) && primaryInsights.architecture.applicationFlow.length
              ? primaryInsights.architecture.applicationFlow
              : Array.isArray(secondaryInsights?.architecture?.applicationFlow) && secondaryInsights.architecture.applicationFlow.length
                ? secondaryInsights.architecture.applicationFlow
                : []),
          },
          interfaceModules: (Array.isArray(primaryInsights?.interfaceModules) && primaryInsights.interfaceModules.length
            ? primaryInsights.interfaceModules
            : Array.isArray(secondaryInsights?.interfaceModules) && secondaryInsights.interfaceModules.length
              ? secondaryInsights.interfaceModules
              : Array.isArray(primaryInsights?.architecture?.modules) && primaryInsights.architecture.modules.length
                ? primaryInsights.architecture.modules
                : Array.isArray(secondaryInsights?.architecture?.modules) && secondaryInsights.architecture.modules.length
                  ? secondaryInsights.architecture.modules
                  : []),
          applicationFlow: (Array.isArray(primaryInsights?.applicationFlow) && primaryInsights.applicationFlow.length
            ? primaryInsights.applicationFlow
            : Array.isArray(secondaryInsights?.applicationFlow) && secondaryInsights.applicationFlow.length
              ? secondaryInsights.applicationFlow
              : Array.isArray(primaryInsights?.architecture?.applicationFlow) && primaryInsights.architecture.applicationFlow.length
                ? primaryInsights.architecture.applicationFlow
                : Array.isArray(secondaryInsights?.architecture?.applicationFlow) && secondaryInsights.architecture.applicationFlow.length
                  ? secondaryInsights.architecture.applicationFlow
                  : []),
          segmentSignals: { ...(secondaryInsights?.segmentSignals || {}), ...(primaryInsights?.segmentSignals || {}) },
        }
      : null;
    if (mergedInsights) {
      Object.keys({ ...(secondaryInsights?.segmentSignals || {}), ...(primaryInsights?.segmentSignals || {}) }).forEach((segmentId) => {
        mergedInsights.segmentSignals[segmentId] = {
          ...(secondaryInsights?.segmentSignals?.[segmentId] || {}),
          ...(primaryInsights?.segmentSignals?.[segmentId] || {}),
          labels: {
            ...(secondaryInsights?.segmentSignals?.[segmentId]?.labels || {}),
            ...(primaryInsights?.segmentSignals?.[segmentId]?.labels || {}),
          },
        };
      });
    }
    const merged = {
      ...secondary,
      ...primary,
      stableKey: server.stableKey || breakdownRecordKey(local),
      // The server id is the durable identity even when the local snapshot is
      // newer or originated in an older prototype.
      id: server.id || primary.id || secondary.id,
      ownerUserId: server.ownerUserId ?? local.ownerUserId,
      ownerDisplayName: server.ownerDisplayName ?? local.ownerDisplayName,
      facts: { ...(secondary.facts || {}), ...(primary.facts || {}), ...(mergedInsights ? { breakdownInsights: mergedInsights } : {}) },
    };
    const segmentMap = new Map();
    [...(secondary.segments || []), ...(primary.segments || [])].forEach((segment) => {
      if (!segment?.id) return;
      const existing = segmentMap.get(segment.id) || {};
      segmentMap.set(segment.id, { ...existing, ...segment });
    });
    const thumbnails = new Map();
    [...(server.segments || []), ...(local.segments || [])].forEach((segment) => {
      if (segment?.id && segment.thumbnail) thumbnails.set(segment.id, segment.thumbnail);
    });
    merged.segments = [...segmentMap.values()].map((segment) => ({
      ...segment,
      ...(segment.thumbnail || !thumbnails.get(segment.id) ? {} : { thumbnail: thumbnails.get(segment.id) }),
    }));
    return merged;
  });
}

function archivedBreakdownWithFrames(record, cachedRecord) {
  const cached = new Map((cachedRecord?.segments || []).map((segment) => [segment.id, segment]));
  return { ...record, segments: (record.segments || []).map((segment) => {
    const frame = cached.get(segment.id);
    const sameRange = frame && frame.start === segment.start && frame.end === segment.end;
    return !segment.thumbnail && sameRange && frame.thumbnail ? { ...segment, thumbnail: frame.thumbnail } : segment;
  }) };
}

function normalizeKnowledgeEntry(entry, sourceDuration = null) {
  const metadata = entry?.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
    ? entry.metadata
    : {};
  const normalizedMetadata = normalizeKnowledgeMetadata(metadata, sourceDuration);
  const scope = String(entry?.scope || metadata.scope || (metadata.sourceSegmentId ? "segment" : "video")).trim() || "video";
  normalizedMetadata.scope = scope;
  const firstText = (...values) => values.map((value) => String(value ?? "").trim()).find(Boolean) || "";
  const overallLogic = firstText(entry?.overallLogic, metadata.overallLogic, metadata.logicPattern, metadata.coreKernel);
  const audience = firstText(entry?.audience, entry?.targetSubject, metadata.audience, metadata.targetAudience);
  const reuseConditions = firstText(entry?.reuseConditions, metadata.reuseConditions, entry?.reuseRule, metadata.reuseRule, entry?.reuseMethod, entry?.purpose);
  // The API persists arbitrary method dimensions inside metadata_json. Copy
  // top-level aliases into that bounded object so a server round-trip does
  // not silently lose the canonical fields (the SQL table predates them).
  if (overallLogic) normalizedMetadata.overallLogic = overallLogic;
  if (audience) normalizedMetadata.audience = audience;
  if (reuseConditions) normalizedMetadata.reuseConditions = reuseConditions;
  const canonicalTextFields = ["hookPattern", "stylePattern", "contentRoute", "structurePattern"];
  canonicalTextFields.forEach((key) => {
    const value = firstText(entry?.[key], metadata[key]);
    if (value) normalizedMetadata[key] = value;
  });
  return {
    status: "review",
    domain: "短视频运营",
    ...entry,
    metadata: normalizedMetadata,
    // Canonical whole-video method dimensions. Keep targetSubject/reuseMethod
    // aliases below so records from older builds remain readable.
    overallLogic,
    audience,
    targetSubject: firstText(entry?.targetSubject, entry?.audience, metadata.targetSubject, metadata.audience),
    reuseConditions,
    reuseMethod: firstText(entry?.reuseMethod, metadata.reuseMethod, reuseConditions, entry?.purpose),
    reviewNote: String(entry?.reviewNote || metadata.reviewNote || "").trim(),
    title: String(entry?.title || "").trim(),
    summary: String(entry?.summary || "").trim(),
    purpose: String(entry?.purpose || "").trim(),
    tag: String(entry?.tag || "").trim(),
    scope,
    hookPattern: String(entry?.hookPattern || metadata.hookPattern || "").trim(),
    structurePattern: String(entry?.structurePattern || metadata.structurePattern || "").trim(),
    stylePattern: String(entry?.stylePattern || metadata.stylePattern || "").trim(),
    contentRoute: String(entry?.contentRoute || metadata.contentRoute || "").trim(),
  };
}

function isWholeVideoKnowledge(entry) {
  const metadata = entry?.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
    ? entry.metadata
    : {};
  if (String(entry?.scope || metadata.scope || "").trim() === "segment" || metadata.sourceSegmentId || entry?.sourceSegmentId || metadata.segmentId || entry?.segmentId) return false;
  // New records carry an explicit type. Keep this strict so legacy, metadata-
  // free segment snippets remain stored but never leak into this library.
  const knowledgeType = String(entry?.knowledgeType || metadata.knowledgeType || "").trim();
  if (knowledgeType === "video_method") return String(entry?.scope || metadata.scope || "video").trim() === "video";
  // A few records created before the whole-video workflow used the segment
  // title as their knowledge title (for example “开场钩子”). They may contain
  // enough generic fields to pass the legacy shape check, but are still
  // evidence snippets rather than a method for the complete video.
  const legacySegmentTitle = /^(开场钩子|问题与场景|产品证据|功能拆解|对比强化|案例结果|信任补充|行动收口)$/u.test(String(entry?.title || "").trim());
  if (legacySegmentTitle) return false;
  // Accept older whole-video records only when their method dimensions make
  // the record recognizable as an entire structure rather than one snippet.
  const fields = [
    entry?.overallLogic, metadata.overallLogic,
    entry?.contentRoute, metadata.contentRoute,
    entry?.structurePattern, metadata.structurePattern,
    entry?.reuseConditions, metadata.reuseConditions,
  ].map((value) => String(value ?? "").trim()).filter(Boolean);
  return Boolean(String(entry?.title || "").trim() && String(entry?.summary || "").trim() && fields.length >= 2);
}

function finitePositiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeKnowledgeMetadata(metadata, sourceDuration = null) {
  const next = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? { ...metadata }
    : {};
  const explicitDuration = finitePositiveNumber(sourceDuration ?? next.sourceDuration);
  if (explicitDuration != null) next.sourceDuration = explicitDuration;
  const duration = finitePositiveNumber(next.sourceDuration);
  const rawStart = Number(next.sourceStart);
  const rawEnd = Number(next.sourceEnd);
  const hasStart = Number.isFinite(rawStart);
  const hasEnd = Number.isFinite(rawEnd);
  const start = hasStart
    ? Math.max(0, duration != null ? Math.min(rawStart, duration) : rawStart)
    : null;
  const end = hasEnd
    ? Math.max(start ?? 0, duration != null ? Math.min(rawEnd, duration) : rawEnd)
    : null;
  if (start != null) next.sourceStart = start;
  else delete next.sourceStart;
  if (end != null) next.sourceEnd = end;
  else delete next.sourceEnd;
  return next;
}

function resolveKnowledgeSourceDuration(entry, sourceRecords = []) {
  const metadata = entry?.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
    ? entry.metadata
    : {};
  const explicitDuration = finitePositiveNumber(metadata.sourceDuration);
  if (explicitDuration != null) return explicitDuration;
  const sourceRecordId = String(entry?.sourceRecordId || metadata.sourceRecordId || "").trim();
  const stableKey = String(metadata.sourceStableKey || metadata.stableKey || "").trim();
  const sourceRecord = Array.isArray(sourceRecords)
    ? sourceRecords.find((record) => String(record?.id || "") === sourceRecordId || (stableKey && String(record?.stableKey || "") === stableKey))
    : null;
  return finitePositiveNumber(sourceRecord?.facts?.duration);
}

function knowledgeEntryGroupKey(entry, fallbackIndex = 0) {
  if (entry?.id) return `id:${entry.id}`;
  if (!isWholeVideoKnowledge(entry)) return `id:${entry?.id || fallbackIndex}`;
  const metadata = entry?.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
    ? entry.metadata
    : {};
  const stableKey = String(
    entry?.sourceStableKey
      || metadata.sourceStableKey
      || metadata.stableKey
      || entry?.stableKey
      || "",
  ).trim();
  if (stableKey) return `video:${entry?.ownerUserId || ""}:${stableKey}`;
  const sourceRecordId = String(entry?.sourceRecordId || metadata.sourceRecordId || "").trim();
  return sourceRecordId ? `record:${sourceRecordId}` : `id:${entry?.id || fallbackIndex}`;
}

function normalizeKnowledgeEntries(entries, sourceRecords = []) {
  if (!Array.isArray(entries)) return [];
  // Merge snapshots of the same persisted entry, never different shared
  // entries merely because they were derived from the same source video.
  const grouped = new Map();
  entries.forEach((entry, index) => {
    const normalized = normalizeKnowledgeEntry(entry, resolveKnowledgeSourceDuration(entry, sourceRecords));
    const key = knowledgeEntryGroupKey(normalized, index);
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, normalized);
      return;
    }
    const newer = knowledgeEntryTimestamp(normalized) >= knowledgeEntryTimestamp(current) ? normalized : current;
    const older = newer === normalized ? current : normalized;
    grouped.set(key, {
      ...older,
      ...newer,
      metadata: { ...(older.metadata || {}), ...(newer.metadata || {}) },
      // Preserve a non-empty canonical dimension if the newest legacy
      // snapshot did not carry it yet.
      overallLogic: newer.overallLogic || older.overallLogic || "",
      audience: newer.audience || older.audience || "",
      targetSubject: newer.targetSubject || older.targetSubject || "",
      reuseConditions: newer.reuseConditions || older.reuseConditions || "",
      reuseMethod: newer.reuseMethod || older.reuseMethod || "",
      hookPattern: newer.hookPattern || older.hookPattern || "",
      stylePattern: newer.stylePattern || older.stylePattern || "",
      contentRoute: newer.contentRoute || older.contentRoute || "",
      structurePattern: newer.structurePattern || older.structurePattern || "",
    });
  });
  return [...grouped.values()].sort((a, b) => knowledgeEntryTimestamp(b) - knowledgeEntryTimestamp(a));
}

function mergeKnowledgeEntries(serverEntries, localEntries) {
  const server = Array.isArray(serverEntries) ? serverEntries.filter(Boolean) : [];
  const local = Array.isArray(localEntries) ? localEntries.filter(Boolean) : [];
  const grouped = new Map();
  [...server, ...local].forEach((entry) => {
    if (!entry?.id) return;
    const current = grouped.get(entry.id);
    if (!current) {
      grouped.set(entry.id, entry);
      return;
    }
    // Local edits (especially an approval decision made while offline) must
    // not be overwritten by an older server snapshot.  Merge metadata so a
    // newer partial record does not discard fields from the other snapshot.
    const entryIsNewer = knowledgeEntryTimestamp(entry) >= knowledgeEntryTimestamp(current);
    const primary = entryIsNewer ? entry : current;
    const secondary = entryIsNewer ? current : entry;
    grouped.set(entry.id, {
      ...secondary,
      ...primary,
      metadata: { ...(secondary.metadata || {}), ...(primary.metadata || {}) },
    });
  });
  return [...grouped.values()].sort((a, b) => knowledgeEntryTimestamp(b) - knowledgeEntryTimestamp(a));
}

function knowledgeEntryTimestamp(entry) {
  const parsed = Date.parse(entry?.updatedAt || entry?.createdAt || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

const BREAKDOWN_PENDING_STAGES = new Set(["queued", "transcribing", "analyzing"]);

function breakdownRecordStage(record) {
  const stage = String(record?.analysisStage || "").trim();
  if (["idle", "scanning", "queued", "transcribing", "analyzing", "ready", "failed"].includes(stage)) return stage;
  if (record?.analysisStatus === "failed") return "failed";
  if (record?.analysisStatus === "ready") return "ready";
  return "idle";
}

function breakdownErrorMessage(error, fallback = "拆解失败，请稍后重试") {
  const status = Number(error?.status || error?.payload?.status || 0);
  const message = String(error?.message || "");
  if (status === 429 || /429|too many requests|请求过于频繁|rate.?limit/i.test(message)) {
    return "服务暂时繁忙（429），本次没有自动重复提交；请稍后手动重试 AI 深度解析。";
  }
  return message || fallback;
}

function VideoBreakdown({ notify, currentUser, entryVersion, openRecordRequest }) {
  const ownerKey = String(currentUser?.id || "unbound");
  const BREAKDOWN_RECORDS_STORAGE_KEY = scopedBreakdownKey("yingyan.video-breakdown.records", currentUser?.id);
  const mediaKey = (stableKey) => scopedBreakdownMediaKey(stableKey, currentUser?.id);
  const [file, setFile] = useState(null);
  const [source, setSource] = useState("");
  const [sourceBackdrop, setSourceBackdrop] = useState(null);
  const captureSourceBackdrop = (event) => {
    const video = event.currentTarget;
    if (!video.videoWidth || !video.videoHeight) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = Math.max(1, Math.round(240 * video.videoHeight / video.videoWidth));
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      setSourceBackdrop({ source, image: canvas.toDataURL("image/jpeg", .6) });
    } catch {
      // Restricted media keeps the neutral glass background.
      setSourceBackdrop(null);
    }
  };
  const [facts, setFacts] = useState(null);
  const [segments, setSegments] = useState([]);
  const [transcript, setTranscript] = useState("");
  const [transcriptSegments, setTranscriptSegments] = useState([]);
  const [transcriptSource, setTranscriptSource] = useState("none");
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [analysisStage, setAnalysisStage] = useState("idle");
  const [analysisError, setAnalysisError] = useState("");
  const [provider, setProvider] = useState(null);
  const [asrModels, setAsrModels] = useState([]);
  const [asrRun, setAsrRun] = useState(null);
  const [history, setHistory] = useState(() => readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY));
  const [selectedHistoryId, setSelectedHistoryId] = useState(null);
  const [persistenceState, setPersistenceState] = useState("loading");
  const [deletingRecord, setDeletingRecord] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [sourceRecoveryState, setSourceRecoveryState] = useState("idle");
  const [highlightedSegmentId, setHighlightedSegmentId] = useState("");
  const [canonicalRecord, setCanonicalRecord] = useState(null);
  const [analysisProgress, setAnalysisProgress] = useState({ stage: "idle", progress: 0, message: "" });
  const [savePending, setSavePending] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [historyChecking, setHistoryChecking] = useState(false);
  const [repairingReport, setRepairingReport] = useState(false);
  const [restoringArchive, setRestoringArchive] = useState(false);
  const archiveRestoreRequestRef = useRef(false);
  const executionRef = useRef(null);
  const pendingFinalRecordRef = useRef(null);
  const scanPromiseRef = useRef(null);
  const scanAbortRef = useRef(null);
  const activeAnalysisIdRef = useRef("");
  const activeRecordIdRef = useRef("");
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const segmentCardRefs = useRef(new Map());
  const highlightTimerRef = useRef(null);
  const appliedRunRef = useRef("");
  const fileRef = useRef(file);
  const fileKeyRef = useRef("");
  const sourceRef = useRef(source);
  const metadataKeyRef = useRef("");
  const scanTokenRef = useRef(0);
  const visualFramesRef = useRef([]);
  const restoreTokenRef = useRef(0);
  // Every upload/history selection starts a new analysis generation. Async
  // ASR and summary work may finish later, but must never write into the new
  // video selected by the employee.
  const analysisTokenRef = useRef(0);
  const readOnlyHistoryRef = useRef(false);
  // Serialize durable writes so an older response cannot arrive after a
  // newer edit and replace it in the server/local history snapshot.
  const persistQueueRef = useRef(Promise.resolve());
  const asrPollStateRef = useRef({ id: "", failures: 0 });
  // Keep the first submission time stable across queued/running state changes;
  // otherwise each poll effect re-mount would silently extend the 20-minute
  // safety window.
  const asrStartedAtRef = useRef({ id: "", startedAt: 0 });
  const historyRef = useRef(history);
  const factsRef = useRef(facts);
  const segmentsRef = useRef(segments);
  const transcriptRef = useRef(transcript);
  const transcriptSegmentsRef = useRef(transcriptSegments);
  const transcriptSourceRef = useRef(transcriptSource);
  const ownerKeyRef = useRef(ownerKey);
  const loadedOwnerKeyRef = useRef(null);
  const analysisBusy = restoringArchive || repairingReport || scanning || savingReport || ["uploading", "scanning", "queued", "transcribing", "summarizing", "analyzing", "saving"].includes(analysisStage) && !readOnlyHistoryRef.current;
  useEffect(() => {
    if (!analysisBusy && !savePending) return undefined;
    const warnBeforeUnload = event => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [analysisBusy, savePending]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { factsRef.current = facts; }, [facts]);
  useEffect(() => { segmentsRef.current = segments; }, [segments]);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);
  useEffect(() => { transcriptSegmentsRef.current = transcriptSegments; }, [transcriptSegments]);
  useEffect(() => { transcriptSourceRef.current = transcriptSource; }, [transcriptSource]);
  useEffect(() => { sourceRef.current = source; }, [source]);
  useEffect(() => () => {
    analysisTokenRef.current += 1;
    scanAbortRef.current?.abort();
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
  }, []);
  ownerKeyRef.current = ownerKey;

  // A record stage alone is not proof that the browser orchestrator is alive.
  // Renew its capability while executing, including scan/upload waiting time.
  // No capability is persisted into history or sent by read-only viewers.
  useEffect(() => {
    const execution = executionRef.current;
    if (!execution?.recordId || (!analysisBusy && !savePending)) return undefined;
    let active = true;
    let pending = false;
    const heartbeat = async () => {
      if (pending || !active || execution !== executionRef.current || execution.finalArchiveOnly) return;
      pending = true;
      try {
        await apiRequest(`/api/video-breakdown/records/${encodeURIComponent(execution.recordId)}/execution`, {
          method: "POST", timeoutMs: 12000,
          headers: { "X-Breakdown-Execution-Token": execution.token },
          body: JSON.stringify({ analysisRunId: execution.analysisRunId }),
        });
      } catch (error) {
        if (!active || execution !== executionRef.current) return;
        const code = error?.payload?.code;
        if (code === "BREAKDOWN_ANALYSIS_INTERRUPTED" && pendingFinalRecordRef.current) {
          // A completed report waiting only for persistence must survive an
          // expired worker lease. It can retry archival, never model work.
          execution.finalArchiveOnly = true;
          setSavePending(true);
          setAnalysisStage("save_failed");
          return;
        }
        if (["BREAKDOWN_ANALYSIS_INTERRUPTED", "BREAKDOWN_ANALYSIS_STALE", "BREAKDOWN_RECORD_DELETED", "BREAKDOWN_EXECUTION_RELEASED", "BREAKDOWN_EXECUTION_REQUIRED"].includes(code)) {
          executionRef.current = null;
          analysisTokenRef.current += 1;
          scanAbortRef.current?.abort();
          setScanning(false); setAsrRun(null); setSavingReport(false); setRepairingReport(false);
          setSavePending(false); pendingFinalRecordRef.current = null;
          setAnalysisStage("failed"); setAnalysisError(error.message);
        }
        // A transient connection failure is not a completed/failed task.
        // The lease and in-flight server work keep it protected until verified.
      } finally { pending = false; }
    };
    void heartbeat();
    const timer = window.setInterval(heartbeat, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [analysisBusy, savePending, analysisStage, selectedHistoryId]);

  // Both a newly completed analysis and history read use this same snapshot.
  // Updating report data never changes the selected media URL or player node.
  function applyCanonicalRecord(record, analysisToken = analysisTokenRef.current) {
    if (!record || analysisToken !== analysisTokenRef.current) return false;
    const nextFacts = record.facts || null;
    const nextSegments = archivedBreakdownWithFrames(record, { segments: segmentsRef.current }).segments;
    const nextTimeline = normalizeTranscriptSegments(record.transcriptSegments || nextFacts?.transcriptSegments || [], nextFacts?.duration);
    factsRef.current = nextFacts;
    segmentsRef.current = nextSegments;
    transcriptRef.current = record.transcript || "";
    transcriptSegmentsRef.current = nextTimeline;
    transcriptSourceRef.current = nextFacts?.transcriptSource || (record.transcript ? "unknown" : "none");
    activeRecordIdRef.current = record.id;
    setFacts(nextFacts);
    setSegments(nextSegments);
    setTranscript(transcriptRef.current);
    setTranscriptSegments(nextTimeline);
    setTranscriptSource(transcriptSourceRef.current);
    setSelectedHistoryId(record.id);
    setCanonicalRecord(record);
    const nextHistory = [record, ...historyRef.current.filter((item) => item.id !== record.id)].slice(0, 100);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, nextHistory);
    setAnalysisStage(breakdownRecordStage(record));
    setAnalysisError(record.analysisErrorMessage || "");
    return true;
  }

  function markBreakdownLifecycle(record, lifecycle, analysisToken) {
    if (!record || analysisToken !== analysisTokenRef.current || ownerKeyRef.current !== ownerKey) return null;
    const current = historyRef.current.find((item) => item.id === record.id) || record;
    const nextRecord = { ...current, ...lifecycle, updatedAt: new Date().toISOString() };
    const next = [nextRecord, ...historyRef.current.filter((item) => item.id !== nextRecord.id)].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
    if (selectedHistoryId === record.id || selectedHistoryId === record.stableKey) setSelectedHistoryId(nextRecord.id);
    return persistRecord(nextRecord, { quiet: true, select: false, analysisToken });
  }

  async function restoreCachedVideo(record) {
    const desiredKey = String(record?.stableKey || "");
    if (!desiredKey) return false;
    if (fileRef.current && fileKeyRef.current === desiredKey) return true;
    const restoreToken = restoreTokenRef.current + 1;
    restoreTokenRef.current = restoreToken;
    scanTokenRef.current += 1;
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    sourceRef.current = "";
    fileRef.current = null;
    fileKeyRef.current = "";
    setFile(null);
    setSource("");
    setSourceRecoveryState("restoring");

    const currentMediaKey = mediaKey(desiredKey);
    let cached = null;
    let matchedMediaKey = "";
    for (const candidate of breakdownMediaKeyCandidates(desiredKey, currentUser?.id)) {
      cached = await readCachedBreakdownVideo(candidate);
      if (cached) {
        matchedMediaKey = candidate;
        break;
      }
    }
    if (restoreToken !== restoreTokenRef.current) return false;

    // Move old unscoped/unbound IndexedDB entries into the current owner's
    // cache namespace. Keep the legacy entry as a recovery copy until the
    // account-scoped write has completed successfully.
    if (cached && matchedMediaKey !== currentMediaKey) {
      await cacheBreakdownVideo(currentMediaKey, cached);
    }

    // AI breakdown already uploads and archives the original media for ASR.
    // Reuse that owner-scoped archive when this browser has no IndexedDB copy
    // (for example after switching from Edge to the desktop in-app browser).
    if (!cached && record?.asrRunId) {
      try {
        const archivedBlob = await fetchAuthenticatedMedia(`/api/audio-transcription-runs/${encodeURIComponent(record.asrRunId)}/media`);
        cached = new File([archivedBlob], record.sourceName || "拆解视频.mp4", {
          type: record.sourceMimeType || archivedBlob.type || "video/mp4",
          lastModified: breakdownMediaLastModified(desiredKey, Date.parse(record.createdAt || "") || Date.now()),
        });
        if (restoreToken === restoreTokenRef.current) await cacheBreakdownVideo(currentMediaKey, cached);
      } catch {
        cached = null;
      }
    }

    if (!cached || restoreToken !== restoreTokenRef.current) {
      if (restoreToken === restoreTokenRef.current) setSourceRecoveryState("missing");
      return false;
    }
    const canonicalLastModified = breakdownMediaLastModified(desiredKey, cached.lastModified || Date.parse(record.createdAt || "") || Date.now());
    if (cached.name !== record.sourceName || cached.lastModified !== canonicalLastModified) {
      cached = new File([cached], record.sourceName || cached.name || "拆解视频.mp4", {
        type: record.sourceMimeType || cached.type || "video/mp4",
        lastModified: canonicalLastModified,
      });
      await cacheBreakdownVideo(currentMediaKey, cached);
    }
    const nextSource = URL.createObjectURL(cached);
    fileRef.current = cached;
    fileKeyRef.current = desiredKey;
    metadataKeyRef.current = desiredKey;
    setFile(cached);
    sourceRef.current = nextSource;
    setSource(nextSource);
    setSourceRecoveryState("ready");
    return true;
  }

  function applyRecoveredSegmentFrames(nextSegments, stableKey, analysisToken) {
    if (analysisToken !== analysisTokenRef.current || stableKey !== fileKeyRef.current) return false;
    segmentsRef.current = nextSegments;
    setSegments(nextSegments);
    const nextHistory = historyRef.current.map((item) => (item.id === selectedHistoryId || (!selectedHistoryId && item.ownerUserId === currentUser?.id && item.stableKey === stableKey)) ? { ...item, segments: nextSegments } : item);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, nextHistory);
    void cacheBreakdownFrames(mediaKey(stableKey), nextSegments);
    return true;
  }

  async function restoreSegmentFrames() {
    const video = videoRef.current;
    const stableKey = fileKeyRef.current;
    const analysisToken = analysisTokenRef.current;
    const currentSegments = segmentsRef.current;
    if (!video || !stableKey || !currentSegments.length || currentSegments.every((segment) => segment.thumbnail)) return;
    const cached = await readCachedBreakdownFrames(mediaKey(stableKey), currentSegments);
    if (analysisToken !== analysisTokenRef.current || stableKey !== fileKeyRef.current) return;
    let nextSegments = currentSegments.map((segment) => {
      const frame = cached.get(segment.id);
      return !segment.thumbnail && frame ? { ...segment, ...frame } : segment;
    });
    if (nextSegments.some((segment) => !segment.thumbnail)) {
      const decoder = document.createElement("video");
      decoder.muted = true;
      decoder.preload = "auto";
      decoder.playsInline = true;
      try {
        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => finish(new Error("视频缩略图加载超时")), 8000);
          const finish = (error) => {
            window.clearTimeout(timeout);
            decoder.onloadeddata = null;
            decoder.onerror = null;
            error ? reject(error) : resolve();
          };
          decoder.onloadeddata = () => finish();
          decoder.onerror = () => finish(new Error("视频缩略图解码失败"));
          decoder.src = video.currentSrc || video.src;
          decoder.load();
        });
        nextSegments = await captureMissingSegmentFrames(decoder, nextSegments,
          () => analysisToken === analysisTokenRef.current && stableKey === fileKeyRef.current);
      } catch {
        // The archived source remains usable even if this browser cannot
        // decode a particular frame. Keep the honest missing-frame state.
      } finally {
        decoder.pause();
        decoder.removeAttribute("src");
        decoder.load();
      }
    }
    if (nextSegments.some((segment, index) => segment.thumbnail !== currentSegments[index]?.thumbnail)) {
      applyRecoveredSegmentFrames(nextSegments, stableKey, analysisToken);
    }
  }

  // Reattach an ASR task that was persisted before a refresh or route change.
  // The task record is intentionally fetched by id (rather than trusting the
  // local snapshot) so a stale tab cannot resume another user's run.  The
  // archived source video is restored first; only then do we start the normal
  // polling/summary effects with the current analysis generation token.
  async function restorePendingAsr(record, analysisToken) {
    const stage = breakdownRecordStage(record);
    const runId = String(record?.asrRunId || "").trim();
    if (!runId || !BREAKDOWN_PENDING_STAGES.has(stage)) return null;
    try {
      const payload = await getAudioTranscriptionRun(runId);
      const run = payload?.run || payload;
      if (!run?.id) throw new Error("语音识别任务记录不存在");
      if (analysisToken !== analysisTokenRef.current || ownerKeyRef.current !== ownerKey) return null;
      const restored = await restoreCachedVideo(record);
      if (analysisToken !== analysisTokenRef.current || ownerKeyRef.current !== ownerKey) return null;
      if (!restored || fileKeyRef.current !== record.stableKey) {
        // A pending task cannot safely be resumed without the exact source
        // bytes: its timecodes could be mapped to the wrong video.  Mark the
        // record failed and stop polling; a re-upload creates an explicit
        // fresh retry while the original ASR run remains in its audit table.
        const message = "本机没有这条记录的原视频缓存，请重新上传原视频后继续识别。";
        setAnalysisStage("failed");
        setAnalysisError(message);
        setAsrRun(null);
        asrStartedAtRef.current = { id: "", startedAt: 0 };
        asrPollStateRef.current = { id: "", failures: 0 };
        void markBreakdownLifecycle(record, {
          analysisStage: "failed",
          analysisStatus: "failed",
          analysisErrorCode: "SOURCE_CACHE_MISSING",
          analysisErrorMessage: message,
          // Keep the run id as an audit link even though the local React
          // `asrRun` state is cleared and no further polling is scheduled.
          asrRunId: run.id || record.asrRunId || null,
        }, analysisToken);
        return null;
      }
      const nextRun = {
        ...run,
        ...(Array.isArray(run.segments)
          ? { segments: normalizeTranscriptSegments(run.segments, record.facts?.duration) }
          : {}),
        sourceKey: record.stableKey,
        analysisToken,
      };
      const persistedStart = Date.parse(run.createdAt || run.startedAt || "");
      asrStartedAtRef.current = {
        id: run.id,
        startedAt: Number.isFinite(persistedStart) && persistedStart > 0 ? persistedStart : Date.now(),
      };
      setAsrRun(nextRun);
      if (run.taskStatus === "failed" || ["canceled", "cancelled", "unknown"].includes(String(run.taskStatus || "").toLowerCase())) {
        setAnalysisStage("failed");
        setAnalysisError(run.errorMessage || "语音识别任务未完成");
      } else if (run.taskStatus === "completed") {
        setAnalysisStage("analyzing");
      } else {
        setAnalysisStage("transcribing");
      }
      return nextRun;
    } catch (error) {
      if (analysisToken !== analysisTokenRef.current || ownerKeyRef.current !== ownerKey) return null;
      const message = `无法恢复口播识别任务：${breakdownErrorMessage(error, "任务记录不存在")}`;
      setAnalysisStage("failed");
      setAnalysisError(message);
      setAsrRun(null);
      asrStartedAtRef.current = { id: "", startedAt: 0 };
      asrPollStateRef.current = { id: "", failures: 0 };
      const errorCode = String(error?.payload?.code || error?.code || "ASR_RESTORE_FAILED").slice(0, 160);
      void markBreakdownLifecycle(record, {
        analysisStage: "failed",
        analysisStatus: "failed",
        analysisErrorCode: errorCode,
        analysisErrorMessage: message,
        asrRunId: null,
      }, analysisToken);
      return null;
    }
  }

  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);
  useEffect(() => {
    Promise.all([
      getProvider().catch(() => null),
      apiRequest("/api/tool-templates/audio-transcription").catch(() => null),
    ]).then(([providerData, template]) => {
      setProvider(providerData);
      const models = (template?.tool?.modelGroups || []).flatMap((group) => group.models || [])
        .filter((item) => item.acceptsFile !== false && item.supportsVideo !== false)
        .sort((a, b) => Number(/filetrans|paraformer-v2/.test(b.id)) - Number(/filetrans|paraformer-v2/.test(a.id)));
      setAsrModels(models);
    });
  }, []);

  useEffect(() => {
    // Keep an explicitly running analysis alive when navigation is repeated.
    if (scanning || savingReport || savePending || (!readOnlyHistoryRef.current && ["uploading", "scanning", "queued", "transcribing", "summarizing", "analyzing", "saving"].includes(analysisStage))) return;
    readOnlyHistoryRef.current = false;
    scanAbortRef.current?.abort();
    setCanonicalRecord(null); setSavePending(false); setSavingReport(false);
    setHistoryChecking(false);
    pendingFinalRecordRef.current = null;
    analysisTokenRef.current += 1;
    restoreTokenRef.current += 1;
    scanTokenRef.current += 1;
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    sourceRef.current = "";
    fileRef.current = null;
    fileKeyRef.current = "";
    metadataKeyRef.current = "";
    factsRef.current = null;
    segmentsRef.current = [];
    transcriptRef.current = "";
    transcriptSegmentsRef.current = [];
    transcriptSourceRef.current = "none";
    visualFramesRef.current = [];
    setFile(null); setSource(""); setSourceBackdrop(null); setFacts(null);
    setSegments([]); setTranscript(""); setTranscriptSegments([]); setTranscriptSource("none");
    setSelectedHistoryId(null); setAsrRun(null); setAnalysisStage("idle"); setAnalysisError("");
    setSourceRecoveryState("idle"); setScanProgress(0); setHighlightedSegmentId("");
  }, [entryVersion]);

  // Load durable records after auth bootstrap. Older prototypes wrote these
  // collections to localStorage, so migrate any records that are not present
  // on the server and keep a local fallback when the API is unavailable.
  useEffect(() => {
    let active = true;
    const ownerChanged = loadedOwnerKeyRef.current != null && loadedOwnerKeyRef.current !== ownerKey;
    loadedOwnerKeyRef.current = ownerKey;
    if (ownerChanged) {
      executionRef.current = null;
      setHistoryChecking(false);
      scanAbortRef.current?.abort();
      setCanonicalRecord(null); setSavePending(false); setSavingReport(false); setScanning(false); setRepairingReport(false);
      pendingFinalRecordRef.current = null;
      // An identity switch must not leave the previous user's selected video,
      // pending ASR poll, or local history visible for one render.
      analysisTokenRef.current += 1;
      scanTokenRef.current += 1;
      restoreTokenRef.current += 1;
      asrPollStateRef.current = { id: "", failures: 0 };
      asrStartedAtRef.current = { id: "", startedAt: 0 };
      setAsrRun(null);
      if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
      sourceRef.current = "";
      fileRef.current = null;
      fileKeyRef.current = "";
      metadataKeyRef.current = "";
      setFile(null);
      setSource("");
      setSourceRecoveryState("idle");
      setFacts(null);
      setSegments([]);
      setTranscript("");
      setTranscriptSegments([]);
      setTranscriptSource("none");
      factsRef.current = null;
      segmentsRef.current = [];
      transcriptRef.current = "";
      transcriptSegmentsRef.current = [];
      transcriptSourceRef.current = "none";
      visualFramesRef.current = [];
      setSelectedHistoryId(null);
      setAnalysisStage("idle");
      setAnalysisError("");
    }
    let localRecords = readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY);
    if (ownerChanged) {
      // Repoint refs synchronously as soon as the identity changes. React
      // state effects run after paint; without this guard an in-flight
      // restore/migration callback could briefly merge the previous user's
      // records into the new identity's snapshot.
      historyRef.current = localRecords;
    }
    (async () => {
      try {
        const recordPayload = await getVideoBreakdownRecords(100);
        if (!active) return;
        const deletedIds = new Set(recordPayload?.deletedRecordIds || []);
        localRecords = localRecords.filter(item => !deletedIds.has(item.id));
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, localRecords);
        let serverRecords = Array.isArray(recordPayload?.records) ? recordPayload.records : [];
        let migrationRateLimited = false;

        // Migrate device-local records once by record id. Also push a newer
        // local snapshot back to the server;
        // otherwise an offline section edit would appear locally but
        // remain stale on the next device.
        const serverByRecordKey = new Map(serverRecords.map((item) => [breakdownHistoryKey(item), item]));
        const recordsToSync = localRecords.filter((item) => {
          if (!item?.stableKey) return false;
          const remote = serverByRecordKey.get(breakdownHistoryKey(item));
          return !remote || breakdownRecordTimestamp(item) > breakdownRecordTimestamp(remote);
        });
        if (recordsToSync.length) {
          const migration = await migrateBreakdownItems(
            recordsToSync,
            async (item) => (await saveVideoBreakdownRecord(breakdownRecordPayload(item)))?.record || null,
            50,
          );
          migrationRateLimited ||= migration.rateLimited;
          const syncedKeys = new Set(migration.items.map(breakdownHistoryKey));
          serverRecords = [...migration.items, ...serverRecords.filter((item) => !syncedKeys.has(breakdownHistoryKey(item)))];
        }

        const mergedRecords = mergeBreakdownThumbnails(serverRecords, localRecords)
          .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
          .slice(0, 100);
        historyRef.current = mergedRecords;
        setHistory(mergedRecords);
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, mergeBreakdownThumbnails(mergedRecords, localRecords));
        setPersistenceState(migrationRateLimited ? "degraded" : "server");
      } catch {
        if (!active) return;
        setPersistenceState("local");
        // Keep the already-loaded local snapshot visible. This is a fallback,
        // not the authoritative path when the backend is available.
        historyRef.current = localRecords;
        setHistory(localRecords);
      }
    })();
    return () => { active = false; };
  }, [BREAKDOWN_RECORDS_STORAGE_KEY, ownerKey]);

  useEffect(() => {
    if (!["queued", "running"].includes(asrRun?.taskStatus)) return undefined;
    let active = true;
    let timer = null;
    const sourceKey = asrRun.sourceKey || fileKeyRef.current;
    const analysisToken = asrRun.analysisToken ?? analysisTokenRef.current;
    const persistedStart = Date.parse(asrRun.createdAt || asrRun.startedAt || "");
    const startedAt = asrStartedAtRef.current.id === asrRun.id && asrStartedAtRef.current.startedAt
      ? asrStartedAtRef.current.startedAt
      : Number.isFinite(persistedStart) && persistedStart > 0 ? persistedStart : Date.now();
    asrStartedAtRef.current = { id: asrRun.id, startedAt };
    const maxPollMs = 20 * 60 * 1000;
    const pollState = asrPollStateRef.current;
    if (pollState.id !== asrRun.id) {
      pollState.id = asrRun.id;
      pollState.failures = 0;
    }
    const refresh = async () => {
      try {
        if (Date.now() - startedAt > maxPollMs) {
          if (!active || analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
          setAnalysisStage("failed");
          const message = "语音识别任务等待超过 20 分钟，已停止自动检查；请手动重试 AI 深度解析。";
          setAnalysisError(message);
          void persistAnalysisRecord(
            segmentsRef.current,
            transcriptRef.current,
            transcriptSourceRef.current || "none",
            factsRef.current,
            analysisToken,
            transcriptSegmentsRef.current,
            { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: "ASR_POLL_TIMEOUT", analysisErrorMessage: message, asrRunId: asrRun.id },
          );
          return;
        }
        const result = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(asrRun.id)}/refresh`, {
          method: "POST", timeoutMs: 20_000,
          headers: executionRef.current ? { "X-Breakdown-Execution-Token": executionRef.current.token, "X-Breakdown-Analysis-Id": executionRef.current.analysisRunId } : {},
        });
        if (!active || analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
        pollState.failures = 0;
        const normalizedRunSegments = Array.isArray(result.run?.segments)
          ? normalizeTranscriptSegments(result.run.segments, factsRef.current?.duration)
          : null;
        setAsrRun({
          ...result.run,
          ...(normalizedRunSegments ? { segments: normalizedRunSegments } : {}),
          sourceKey,
          analysisToken,
        });
        if (["queued", "running"].includes(result.run?.taskStatus)) {
          timer = window.setTimeout(refresh, 4_000);
        } else if (result.run?.taskStatus === "completed") {
          // Mark the record as analyzing before the text-model step. If the
          // tab is refreshed now, the completed ASR result can be resumed
          // instead of being mistaken for an idle draft.
          const normalizedTimeline = normalizedRunSegments || normalizeTranscriptSegments(
            transcriptSegmentsRef.current,
            factsRef.current?.duration,
          );
          void persistAnalysisRecord(
            segmentsRef.current,
            String(result.run.transcriptText || transcriptRef.current || ""),
            "asr",
            factsRef.current,
            analysisToken,
            normalizedTimeline,
            { analysisStage: "analyzing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: result.run.id || asrRun.id },
          );
        } else if (result.run?.errorCode !== "ASR_RESPONSE_HAVE_NO_WORDS" && (result.run?.taskStatus === "failed" || ["canceled", "cancelled", "unknown"].includes(String(result.run?.taskStatus || "").toLowerCase()))) {
          const message = result.run.errorMessage || "语音识别任务未完成";
          setAnalysisStage("failed");
          setAnalysisError(message);
          void persistAnalysisRecord(
            segmentsRef.current,
            transcriptRef.current,
            transcriptSourceRef.current || "none",
            factsRef.current,
            analysisToken,
            transcriptSegmentsRef.current,
            { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: result.run.errorCode || "AUDIO_TRANSCRIPTION_FAILED", analysisErrorMessage: message, asrRunId: result.run.id || asrRun.id },
          );
        }
      } catch (error) {
        if (!active || analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
        pollState.failures += 1;
        const isRateLimited = error?.status === 429 || /429|too many requests|请求过于频繁/i.test(String(error?.message || ""));
        if (isRateLimited && pollState.failures <= 5) {
          const delay = Math.min(30_000, error.retryAfterMs || 4_000 * (2 ** (pollState.failures - 1)));
          setAnalysisError(`服务暂时繁忙（429），不会重新提交任务；${Math.ceil(delay / 1000)} 秒后再检查一次。`);
          timer = window.setTimeout(refresh, delay);
          return;
        }
        if (analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
        setAnalysisStage("failed");
        const message = isRateLimited ? "登录或识别服务持续繁忙（429），已停止自动重试；请稍后手动重试 AI 深度解析。" : error.message;
        setAnalysisError(message);
        void persistAnalysisRecord(
          segmentsRef.current,
          transcriptRef.current,
          transcriptSourceRef.current || "none",
          factsRef.current,
          analysisToken,
          transcriptSegmentsRef.current,
          { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: isRateLimited ? "RATE_LIMITED" : (error.code || "ASR_REFRESH_FAILED"), analysisErrorMessage: message, asrRunId: asrRun.id },
        );
      }
    };
    timer = window.setTimeout(refresh, 4_000);
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [asrRun?.id, asrRun?.taskStatus]);

  function chooseFile(nextFile) {
    if (analysisBusy || savePending) { notify?.("当前拆解尚未结束，请完成后再更换视频。"); return; }
    if (!nextFile) return;
    if (!nextFile.type.startsWith("video/")) { notify?.("请上传 MP4、MOV 或其他视频文件"); return; }
    if (nextFile.size > 500 * 1024 * 1024) { notify?.("拆解视频不能超过 500MB"); return; }
    readOnlyHistoryRef.current = false;
    setHistoryChecking(false);
    executionRef.current = null;
    scanAbortRef.current?.abort();
    setScanning(false);
    analysisTokenRef.current += 1;
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    const nextSource = URL.createObjectURL(nextFile);
    const stableKey = breakdownStableKey(nextFile);
    setFile(nextFile);
    setSourceRecoveryState("ready");
    fileRef.current = nextFile;
    fileKeyRef.current = stableKey;
    metadataKeyRef.current = "";
    sourceRef.current = nextSource;
    setSource(nextSource);
    setFacts(null);
    setSegments([]);
    setTranscript("");
    setTranscriptSegments([]);
    setTranscriptSource("none");
    factsRef.current = null;
    segmentsRef.current = [];
    transcriptRef.current = "";
    transcriptSegmentsRef.current = [];
    transcriptSourceRef.current = "none";
    visualFramesRef.current = [];
    asrStartedAtRef.current = { id: "", startedAt: 0 };
    setAsrRun(null);
    setCanonicalRecord(null);
    setSavePending(false);
    setSavingReport(false);
    pendingFinalRecordRef.current = null;
    activeAnalysisIdRef.current = "";
    activeRecordIdRef.current = "";
    scanPromiseRef.current = null;
    setAnalysisProgress({ stage: "idle", progress: 0, message: "" });
    setAnalysisStage("idle");
    setAnalysisError("");
    setScanProgress(0);
    setSelectedHistoryId(null);
    appliedRunRef.current = "";
    void cacheBreakdownVideo(mediaKey(stableKey), nextFile);
  }

  async function readMetadata() {
    const video = videoRef.current;
    const currentFile = fileRef.current;
    if (!video || !currentFile || !Number.isFinite(video.duration)) return;
    const stableKey = fileKeyRef.current || breakdownStableKey(currentFile);
    if (metadataKeyRef.current === stableKey) {
      void restoreSegmentFrames();
      return;
    }
    metadataKeyRef.current = stableKey;
    const duration = finiteVideoDuration(video.duration);
    const previousFacts = factsRef.current;
    const nextFacts = { ...previousFacts, duration, width: video.videoWidth, height: video.videoHeight, size: currentFile.size, analysis: previousFacts?.analysis || "等待拆解" };
    factsRef.current = nextFacts;
    setFacts(nextFacts);
    setScanProgress(0);
    if (!readOnlyHistoryRef.current && !previousFacts?.analysisRunId) notify?.("视频已上传，点击“开始拆解”后分析口播、画面与剧情结构");
    void restoreSegmentFrames();
  }

  function persistRecord(record, { quiet = false, select = true, analysisToken = null, updateHistory = true, propagateError = false } = {}) {
    if (!record) return Promise.resolve(null);
    const recordOwnerKey = ownerKey;
    // Manual saves need the same source-switch guard as analysis saves.
    const capturedToken = analysisToken ?? analysisTokenRef.current;
    const operation = async () => {
      if (ownerKeyRef.current !== recordOwnerKey || capturedToken !== analysisTokenRef.current) return null;
      const localRecord = { ...record, updatedAt: record.updatedAt || new Date().toISOString() };
      const payload = breakdownRecordPayload(localRecord);
      try {
        const execution = executionRef.current;
        const response = await saveVideoBreakdownRecord(payload,
          execution?.analysisRunId === payload.facts?.analysisRunId ? { "X-Breakdown-Execution-Token": execution.token } : {});
        // A model completion write can be in flight while the employee edits
        // a segment.  Prefer the newest local snapshot for editable fields;
        // otherwise the older network response would briefly (or permanently
        // on tab close) restore the stale title/summary.  The durable server
        // id and stable key still win when a legacy client supplied a local
        // id that the server had to replace.
        const currentLocal = historyRef.current.find((item) => item.id === localRecord.id);
        const localSnapshot = currentLocal && breakdownRecordTimestamp(currentLocal) >= breakdownRecordTimestamp(localRecord)
          ? currentLocal
          : localRecord;
        const serverRecord = response?.record || null;
        if (!serverRecord) throw new Error("服务端没有返回已保存记录");
        let persisted = localSnapshot;
        if (serverRecord) {
          const localIsNewer = breakdownRecordTimestamp(localSnapshot) >= breakdownRecordTimestamp(serverRecord);
          persisted = localIsNewer
            ? { ...serverRecord, ...localSnapshot }
            : { ...localSnapshot, ...serverRecord };
          persisted = {
            ...persisted,
            id: serverRecord.id || localSnapshot.id,
            ownerUserId: serverRecord.ownerUserId ?? localSnapshot.ownerUserId,
            ownerDisplayName: serverRecord.ownerDisplayName ?? localSnapshot.ownerDisplayName,
            stableKey: serverRecord.stableKey || localSnapshot.stableKey,
            createdAt: serverRecord.createdAt || localSnapshot.createdAt,
            // Keep session-only thumbnails when the server intentionally
            // omits them from its durable payload.
            segments: mergeBreakdownThumbnails([serverRecord], [localSnapshot])[0]?.segments
              || localSnapshot.segments
              || [],
          };
        }
        const tokenStillCurrent = ownerKeyRef.current === recordOwnerKey
          && capturedToken === analysisTokenRef.current;
        if (!tokenStillCurrent || !updateHistory) return persisted;
        const next = [persisted, ...historyRef.current.filter((item) => item.id !== persisted.id && item.id !== localRecord.id)].slice(0, 100);
        historyRef.current = next;
        setHistory(next);
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
        if (select && tokenStillCurrent) setSelectedHistoryId(persisted.id);
        setPersistenceState("server");
        return persisted;
      } catch (error) {
        if (ownerKeyRef.current !== recordOwnerKey) return null;
        const executionCode = error?.payload?.code || error?.code;
        if (executionCode === "BREAKDOWN_ANALYSIS_INTERRUPTED" && propagateError && pendingFinalRecordRef.current) {
          if (capturedToken !== analysisTokenRef.current) return null;
          if (executionRef.current) executionRef.current.finalArchiveOnly = true;
          throw error;
        }
        if (["BREAKDOWN_ANALYSIS_INTERRUPTED", "BREAKDOWN_ANALYSIS_STALE", "BREAKDOWN_EXECUTION_REQUIRED", "BREAKDOWN_EXECUTION_RELEASED", "RECORD_BUSY"].includes(executionCode)) {
          if (capturedToken !== analysisTokenRef.current) return null;
          executionRef.current = null;
          analysisTokenRef.current += 1;
          scanAbortRef.current?.abort();
          setScanning(false); setAsrRun(null); setSavingReport(false); setSavePending(false); setRepairingReport(false);
          pendingFinalRecordRef.current = null;
          setAnalysisStage("failed"); setAnalysisError(breakdownErrorMessage(error));
          return null;
        }
        if (error?.payload?.code === "BREAKDOWN_RECORD_DELETED" || error?.code === "BREAKDOWN_RECORD_DELETED" || Number(error?.status) === 410) {
          const next = historyRef.current.filter(item => item.id !== localRecord.id);
          historyRef.current = next; setHistory(next);
          writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
          if (capturedToken !== analysisTokenRef.current) return null;
          analysisTokenRef.current += 1; scanTokenRef.current += 1; restoreTokenRef.current += 1;
          scanAbortRef.current?.abort();
          executionRef.current = null;
          pendingFinalRecordRef.current = null;
          setScanning(false); setSavingReport(false); setSavePending(false); setRepairingReport(false);
          setCanonicalRecord(null); setSelectedHistoryId(null);
          activeRecordIdRef.current = "";
          setAnalysisStage("failed"); setAnalysisError("这条拆解记录已被删除，请重新上传后创建新的解析。");
          return null;
        }
        if (capturedToken !== analysisTokenRef.current) return null;
        setPersistenceState((current) => current === "server" ? "degraded" : current);
        if (!quiet) notify?.(`拆解结果已保存在本机，但云端记录暂时不可用：${breakdownErrorMessage(error, "请求失败")}`);
        if (propagateError) throw error;
        return null;
      }
    };
    // Promise chaining gives us a tiny per-component write queue. It avoids
    // concurrent POST responses applying an older snapshot after a newer edit.
    const queued = persistQueueRef.current.then(operation, operation);
    persistQueueRef.current = queued.catch(() => null);
    return queued;
  }

  function seekSegment(segment) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(Number(segment?.start))) return;
    video.currentTime = Math.max(0, Number(segment.start));
    video.play().catch(() => {});
  }

  function focusSegment(segment) {
    if (!segment) return;
    seekSegment(segment);
    setHighlightedSegmentId(segment.id);
    window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      segmentCardRefs.current.get(segment.id)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    });
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSegmentId("");
      highlightTimerRef.current = null;
    }, 1500);
  }

  async function persistAnalysisRecord(nextSegments, nextTranscript, nextTranscriptSource = "none", factsOverride = null, analysisToken = analysisTokenRef.current, transcriptSegmentsOverride = null, lifecycle = {}, modelInsightsOverride = undefined) {
    const recordFacts = factsOverride || factsRef.current || facts;
    const currentFile = fileRef.current;
    if (!currentFile || !recordFacts) return;
    if (analysisToken !== analysisTokenRef.current) return null;
    const existing = breakdownRecordForSource(historyRef.current, {
      activeRecordId: activeRecordIdRef.current, selectedHistoryId,
      sourceKey: fileKeyRef.current, analysisRunId: recordFacts.analysisRunId,
    }) || historyRef.current.find((item) => item.ownerUserId === currentUser?.id && item.stableKey === fileKeyRef.current);
    const stableKey = existing?.stableKey || fileKeyRef.current || breakdownStableKey(currentFile);
    const normalizedTranscriptSegments = normalizeTranscriptSegments(
      Array.isArray(transcriptSegmentsOverride)
        ? transcriptSegmentsOverride
        : Array.isArray(recordFacts?.transcriptSegments) ? recordFacts.transcriptSegments : [],
      recordFacts?.duration,
    );
    const enrichedFacts = {
      ...recordFacts,
      transcriptSource: nextTranscriptSource,
      transcriptSegments: normalizedTranscriptSegments,
      // Draft evidence is not a report. Only a validated model report can
      // populate this field; never infer conclusions from the filename.
      breakdownInsights: modelInsightsOverride === undefined
        ? recordFacts?.breakdownInsights || null
        : modelInsightsOverride,
    };
    const hasLifecycleField = (name) => Object.prototype.hasOwnProperty.call(lifecycle || {}, name);
    const defaultStage = nextTranscriptSource === "asr" || nextTranscriptSource === "local" ? "ready" : "idle";
    const defaultStatus = nextTranscriptSource === "none" && !String(nextTranscript || "").trim() ? "draft" : "ready";
    // A metadata/thumbnail write can happen while an asynchronous ASR task is
    // still running. Preserve the existing lifecycle fields unless the caller
    // explicitly supplies one (including null for a deliberate clear).
    const lifecycleValue = (name, fallback) => hasLifecycleField(name)
      ? lifecycle[name]
      : (existing && Object.prototype.hasOwnProperty.call(existing, name) ? existing[name] : fallback);
    const record = {
      id: existing?.id || createClientId(),
      ownerUserId: existing?.ownerUserId || currentUser?.id,
      ownerDisplayName: existing?.ownerDisplayName || currentUser?.name,
      stableKey,
      sourceName: currentFile.name,
      sourceMimeType: currentFile.type || "video/*",
      sourceByteSize: currentFile.size,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      facts: enrichedFacts,
      transcript: nextTranscript,
      segments: nextSegments,
      transcriptSegments: enrichedFacts.transcriptSegments,
      analysisStage: lifecycleValue("analysisStage", defaultStage),
      analysisStatus: lifecycleValue("analysisStatus", defaultStatus),
      analysisErrorCode: lifecycleValue("analysisErrorCode", null),
      analysisErrorMessage: lifecycleValue("analysisErrorMessage", null),
      asrRunId: lifecycleValue("asrRunId", null),
    };
    void cacheBreakdownFrames(mediaKey(stableKey), nextSegments);
    const next = [record, ...historyRef.current.filter((item) => item.id !== record.id)].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
    if (analysisToken === analysisTokenRef.current) setSelectedHistoryId(record.id);
    const persisted = await persistRecord(record, { quiet: true, analysisToken });
    if (persisted && analysisToken === analysisTokenRef.current) activeRecordIdRef.current = persisted.id;
    if (persisted && executionRef.current?.analysisRunId === recordFacts.analysisRunId) executionRef.current.recordId = persisted.id;
    return persisted;
  }

  function openHistory(record, { resumePending = false } = {}) {
    if (!record) return;
    if (analysisBusy || savePending) { notify?.("当前拆解尚未结束，请完成后再查看其他记录。"); return; }
    executionRef.current = null;
    scanAbortRef.current?.abort();
    readOnlyHistoryRef.current = !resumePending;
    const nextAnalysisToken = analysisTokenRef.current + 1;
    analysisTokenRef.current = nextAnalysisToken;
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    asrPollStateRef.current = { id: "", failures: 0 };
    asrStartedAtRef.current = { id: "", startedAt: 0 };
    setAsrRun(null);
    metadataKeyRef.current = "";
    const nextFacts = record.facts || null;
    const nextSegments = record.segments || [];
    const nextTranscript = record.transcript || "";
    const nextTimeline = normalizeTranscriptSegments(
      record.transcriptSegments || record.facts?.transcriptSegments || [],
      record.facts?.duration,
    );
    const nextTranscriptSource = record.facts?.transcriptSource || (record.transcript ? "unknown" : "none");
    factsRef.current = nextFacts;
    segmentsRef.current = nextSegments;
    transcriptRef.current = nextTranscript;
    transcriptSegmentsRef.current = nextTimeline;
    transcriptSourceRef.current = nextTranscriptSource;
    visualFramesRef.current = [];
    setFacts(nextFacts);
    setSegments(nextSegments);
    setTranscript(nextTranscript);
    setTranscriptSegments(nextTimeline);
    setTranscriptSource(nextTranscriptSource);
    setSelectedHistoryId(record.id);
    setCanonicalRecord(record);
    activeRecordIdRef.current = record.id;
    activeAnalysisIdRef.current = record.facts?.analysisRunId || "";
    pendingFinalRecordRef.current = null;
    setSavePending(false);
    setSavingReport(false);
    setScanning(false);
    setAnalysisStage(breakdownRecordStage(record));
    setAnalysisError(record.analysisErrorMessage || "");
    setAnalysisProgress({ stage: "idle", progress: 0, message: "" });
    if (resumePending && BREAKDOWN_PENDING_STAGES.has(breakdownRecordStage(record)) && record.asrRunId) {
      void restorePendingAsr(record, nextAnalysisToken);
    } else {
      void restoreCachedVideo(record);
    }
    notify?.("已打开历史拆解结果，正在恢复原视频");
    void refreshHistoryState(record.id, nextAnalysisToken);
  }

  async function refreshHistoryState(id, token = analysisTokenRef.current) {
    setHistoryChecking(true);
    try {
      const payload = await apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, { timeoutMs: 12000 });
      if (token !== analysisTokenRef.current || !payload.record) return;
      applyCanonicalRecord(payload.record, token);
    } catch (error) {
      if (token === analysisTokenRef.current) setAnalysisError(`无法核对任务状态：${breakdownErrorMessage(error)}。可重试查询，不会重新分析。`);
    } finally {
      if (token === analysisTokenRef.current) setHistoryChecking(false);
    }
  }
  useRecordNavigation(openRecordRequest, async (id, { signal }) => {
    const payload = await apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, { signal });
    if (signal.aborted) return;
    requireNavigableRecord(payload);
    if (!payload.record) throw new Error("这条拆解记录不存在");
    const record = payload.record;
    const next = [record, ...historyRef.current.filter(item => item.id !== record.id)];
    historyRef.current = next;
    setHistory(next);
    openHistory(record, { resumePending: false });
  }, { busy: analysisBusy || deletingRecord || savePending, ready: persistenceState !== "loading", notify });

  async function deleteCurrentRecord({ deleteLocalFiles = false } = {}) {
    const record = historyRef.current.find((item) => item.id === deleteTarget?.id);
    if (!record || deletingRecord || analysisBusy || savePending) return;
    const foreignRecord = Boolean(record.ownerUserId && record.ownerUserId !== currentUser?.id);
    setDeletingRecord(true);
    try {
      await persistQueueRef.current.catch(() => null);
      try {
        await apiRequest(`/api/video-breakdown/records/${encodeURIComponent(record.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      } catch (error) {
        const status = Number(error?.status || error?.payload?.status || 0);
        if (status !== 404) throw error;
      }
      // Do not destroy the orchestrator before the server accepts deletion.
      scanAbortRef.current?.abort();
      setScanning(false);
      pendingFinalRecordRef.current = null;
      setSavePending(false); setSavingReport(false);
      executionRef.current = null;
      analysisTokenRef.current += 1;
      scanTokenRef.current += 1;
      restoreTokenRef.current += 1;
      const next = historyRef.current.filter((item) => item.id !== record.id);
      historyRef.current = next;
      setHistory(next);
      writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
      // A foreign record can have the same source key as an administrator's
      // own video. Do not clear another record's browser media by that key.
      if (deleteLocalFiles && !foreignRecord && !next.some(item => item.stableKey === record.stableKey)) await Promise.all(breakdownMediaKeyCandidates(record.stableKey, currentUser?.id).flatMap((key) => [
        deleteCachedBreakdownVideo(key),
        deleteCachedBreakdownFrames(key, record.segments),
      ]));
      if (next.length) {
        openHistory(next[0]);
      } else {
        if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
        sourceRef.current = "";
        fileRef.current = null;
        fileKeyRef.current = "";
        metadataKeyRef.current = "";
        factsRef.current = null;
        segmentsRef.current = [];
        transcriptRef.current = "";
        transcriptSegmentsRef.current = [];
        transcriptSourceRef.current = "none";
        visualFramesRef.current = [];
        setFile(null);
        setSource("");
        setSourceRecoveryState("idle");
        setFacts(null);
        setSegments([]);
        setTranscript("");
        setTranscriptSegments([]);
        setTranscriptSource("none");
        setSelectedHistoryId(null);
        setAnalysisStage("idle");
        setCanonicalRecord(null);
        setAnalysisError("");
      }
      setPersistenceState("server");
      setDeleteTarget(null);
      notify?.("拆解记录已删除");
    } catch (error) {
      notify?.(`删除失败：${breakdownErrorMessage(error, "请稍后重试")}`);
      throw error;
    } finally {
      setDeletingRecord(false);
    }
  }

  async function summarizeBreakdown(transcriptText, { analysisToken, sourceKey, factsSnapshot, speechTimeline }) {
    const currentFile = fileRef.current;
    const analysisRunId = activeAnalysisIdRef.current;
    let modelRequestIndex = 0;
    const isCurrent = () => analysisToken === analysisTokenRef.current && sourceKey === fileKeyRef.current && currentFile === fileRef.current;
    const scanResult = await scanPromiseRef.current;
    if (!isCurrent()) throw Object.assign(new Error("分析来源已切换"), { code: "STALE_ANALYSIS" });
    if (scanResult?.error) throw scanResult.error;
    const frames = scanResult?.shots || visualFramesRef.current;
    return analyzeVideoBreakdown({
      facts: factsSnapshot, sourceName: currentFile.name, sentences: speechTimeline,
      transcript: transcriptText, frames, analysisRunId, isCurrent,
      onProgress: (progress) => { if (isCurrent()) setAnalysisProgress(progress); },
      captureFrames: (shots) => recoverSourceFrames({ file: currentFile, shots, valid: isCurrent }),
      requestModel: async ({ stage, batchIndex = 0, systemPrompt, prompt, attachments = [], model, maxTokens, temperature }) => {
        if (!isCurrent()) throw Object.assign(new Error("分析来源已切换"), { code: "STALE_ANALYSIS" });
        const result = await apiRequest("/api/chat", {
          method: "POST", timeoutMs: 180_000,
          headers: { "X-Breakdown-Execution-Token": executionRef.current?.token || "", "X-Breakdown-Analysis-Id": analysisRunId },
          // Supplemental visual batches may also start at index 0; each
          // distinct paid call needs its own key, never an earlier batch's.
          idempotencyKey: analysisRunId + ":" + modelRequestIndex++ + ":" + stage + ":" + batchIndex,
          body: JSON.stringify({
            recordVisibility: "internal", workflowType: "video-breakdown", parentRecordId: activeRecordIdRef.current,
            conversationId: null, systemPrompt, prompt,
            attachments: attachments.map((attachment) => ({
              kind: "image", name: attachment.id + ".jpg", type: attachment.mimeType || "image/jpeg",
              size: attachment.dataUrl.length, dataUrl: attachment.dataUrl,
            })),
            model, maxTokens: String(maxTokens), temperature: String(temperature ?? .2),
            topP: "", thinking: "off", thinkingBudget: "", presencePenalty: "", frequencyPenalty: "",
            seed: "", responseFormat: "json_object", stop: [], history: [],
          }),
        });
        return result.conversation?.messages?.at(-1)?.content || result.response?.choices?.[0]?.message?.content || "";
      },
    });
  }

  async function publishSavedReport(record, analysisToken, sourceKey) {
    const current = () => analysisToken === analysisTokenRef.current && sourceKey === fileKeyRef.current;
    if (!current()) return;
    pendingFinalRecordRef.current = { record, analysisToken, sourceKey };
    setSavingReport(true);
    setAnalysisStage("saving");
    setAnalysisProgress({ stage: "saving", progress: 97, message: "正在保存解析结果" });
    try {
      const saved = await saveCanonicalBreakdownReport({
        record, isCurrent: current,
        saveRecord: (snapshot) => persistRecord(snapshot, { quiet: true, analysisToken, updateHistory: false, propagateError: true }),
        readRecord: (id) => apiRequest("/api/video-breakdown/records/" + encodeURIComponent(id)),
      });
      if (!current()) return;
      const withFrames = archivedBreakdownWithFrames(saved, record);
      pendingFinalRecordRef.current = null;
      setSavePending(false);
      applyCanonicalRecord(withFrames, analysisToken);
      setAnalysisProgress({ stage: "ready", progress: 100, message: "解析已完成" });
      notify?.(saved.facts?.breakdownInsights?.reportStatus === "partial" ? "可用解析结果已保存，部分内容未完整解析" : "视频完整解析已保存");
    } catch (error) {
      if (!current() || error?.code === "STALE_ANALYSIS") return;
      if (error?.savedRecordId) pendingFinalRecordRef.current = { record: { ...record, id: error.savedRecordId }, analysisToken, sourceKey };
      setSavePending(true);
      setAnalysisStage("save_failed");
      setAnalysisError("分析已完成，保存或读取确认失败：" + breakdownErrorMessage(error));
    } finally {
      if (current()) setSavingReport(false);
    }
  }

  function retryReportSave() {
    const pending = pendingFinalRecordRef.current;
    if (pending && !savingReport) void publishSavedReport(pending.record, pending.analysisToken, pending.sourceKey);
  }

  async function restoreInterruptedArchive() {
    const previous = canonicalRecord;
    if (!previous?.facts?.analysisRunId || previous.analysisErrorCode !== "BREAKDOWN_ANALYSIS_INTERRUPTED"
      || previous.facts.breakdownInsights != null || previous.segments?.length
      || previous.executionState === "active" || analysisBusy || savePending || historyChecking || archiveRestoreRequestRef.current) return;
    const token = ++analysisTokenRef.current;
    const recordOwnerKey = ownerKey;
    const current = () => token === analysisTokenRef.current && ownerKeyRef.current === recordOwnerKey && activeRecordIdRef.current === previous.id;
    archiveRestoreRequestRef.current = true;
    executionRef.current = null;
    setRestoringArchive(true);
    setAnalysisError("");
    try {
      const restored = await restoreCanonicalBreakdownArchive({
        recordId: previous.id, analysisRunId: previous.facts.analysisRunId, isCurrent: current,
        restoreArchive: ({ recordId, analysisRunId }) => apiRequest(`/api/video-breakdown/records/${encodeURIComponent(recordId)}/restore-archive`, {
          method: "POST", timeoutMs: 20000, body: JSON.stringify({ analysisRunId }),
        }),
        readRecord: id => apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, { timeoutMs: 12000 }),
      });
      if (!current()) return;
      readOnlyHistoryRef.current = true;
      applyCanonicalRecord(restored, token);
      void restoreSegmentFrames();
      notify?.("已恢复并保存完整解析，没有重新调用模型或扣费");
    } catch (error) {
      if (!current() || error?.code === "STALE_ANALYSIS") return;
      setAnalysisError("归档恢复未完成确认：" + breakdownErrorMessage(error));
    } finally {
      archiveRestoreRequestRef.current = false;
      setRestoringArchive(false);
    }
  }

  async function repairCurrentReport() {
    const previous = canonicalRecord;
    if (!previous || analysisBusy || savePending || previous.executionState === "active") return;
    const token = ++analysisTokenRef.current;
    const sourceKey = fileKeyRef.current;
    const current = () => token === analysisTokenRef.current && sourceKey === fileKeyRef.current;
    setRepairingReport(true); setAnalysisError("");
    setAnalysisProgress({ stage: "recovery", progress: 5, message: "正在恢复已保存的原始分析，不重新转写或扫描视频" });
    let fallbackRecord;
    let started = false;
    try {
      const recovery = await apiRequest(`/api/video-breakdown/records/${encodeURIComponent(previous.id)}/recovery`, { timeoutMs: 20000 });
      if (!current()) return;
      const restored = recovery.record;
      if (!restored || restored.facts?.analysisRunId !== previous.facts?.analysisRunId) throw new Error("此报告已更新，请重新打开最新记录");
      // Format-only recovery is free and keeps the same analysis identity.
      if (restored.facts.breakdownInsights.reportStatus === "complete") {
        await publishSavedReport(restored, token, sourceKey);
        return;
      }
      if (!provider?.hasApiKey) {
        await publishSavedReport(restored, token, sourceKey);
        notify?.("已有内容已恢复；剩余缺项需要配置模型后再补齐");
        return;
      }
      if (!recovery.sourceShots?.length) throw new Error("原分析证据无法核对，不能猜测补齐。请重新拆解原视频");
      const analysisRunId = createClientId("breakdown-repair-");
      const nextFacts = { ...restored.facts, analysisRunId, analysisStartedAt: new Date().toISOString(),
        analysisRepairOf: previous.facts.analysisRunId, breakdownEvidenceShots: recovery.sourceShots,
        breakdownInsights: { ...restored.facts.breakdownInsights, analysisRunId } };
      fallbackRecord = { ...restored, facts: nextFacts, analysisStatus: "ready", analysisStage: "ready", analysisErrorCode: null, analysisErrorMessage: null };
      executionRef.current = { analysisRunId, token: createClientId("execution-"), recordId: previous.id };
      activeAnalysisIdRef.current = analysisRunId;
      activeRecordIdRef.current = previous.id;
      readOnlyHistoryRef.current = false;
      setAsrRun(null); setAnalysisStage("analyzing");
      const pending = await persistRecord({ ...fallbackRecord, analysisStatus: "draft", analysisStage: "analyzing" }, { quiet: true, analysisToken: token, updateHistory: false });
      if (!current()) return;
      if (!pending) throw new Error("补齐任务未能保存，尚未调用模型");
      started = true;
      let requestIndex = 0;
      const result = await repairSavedVideoBreakdown({ record: fallbackRecord, sourceShots: recovery.sourceShots,
        pendingOverview: recovery.pendingOverview, analysisRunId, isCurrent: current,
        onProgress: progress => { if (current()) setAnalysisProgress(progress); },
        requestModel: async ({ stage, systemPrompt, prompt, model, maxTokens, temperature }) => {
          if (!current()) throw Object.assign(new Error("记录已切换"), { code: "STALE_ANALYSIS" });
          const response = await apiRequest("/api/chat", { method: "POST", timeoutMs: 180000,
            headers: { "X-Breakdown-Execution-Token": executionRef.current?.token || "", "X-Breakdown-Analysis-Id": analysisRunId },
            idempotencyKey: `${analysisRunId}:${requestIndex++}:${stage}`,
            body: JSON.stringify({ recordVisibility: "internal", workflowType: "video-breakdown", parentRecordId: previous.id,
              conversationId: null, systemPrompt, prompt, attachments: [], model, maxTokens: String(maxTokens),
              temperature: String(temperature ?? .1), topP: "", thinking: "off", thinkingBudget: "", presencePenalty: "", frequencyPenalty: "",
              seed: "", responseFormat: "json_object", stop: [], history: [] }),
          });
          return response.conversation?.messages?.at(-1)?.content || response.response?.choices?.[0]?.message?.content || "";
        },
      });
      if (!current()) return;
      await publishSavedReport({ ...fallbackRecord, segments: result.segments, facts: { ...nextFacts, breakdownInsights: result.report } }, token, sourceKey);
    } catch (error) {
      if (!current() || error?.code === "STALE_ANALYSIS") return;
      // A failed repair does not erase the previous analysis. Finalize the
      // durable parent with its validated baseline and allow another explicit
      // user action later; never leave it endlessly generating.
      if (started && fallbackRecord) await publishSavedReport(fallbackRecord, token, sourceKey);
      else {
        executionRef.current = null;
        activeAnalysisIdRef.current = previous.facts?.analysisRunId || "";
        readOnlyHistoryRef.current = true;
        setAnalysisStage(breakdownRecordStage(previous));
      }
      setAnalysisError("缺项补齐未完成，原有分析已保留：" + breakdownErrorMessage(error));
      notify?.("缺项补齐未完成，原有分析已保留：" + breakdownErrorMessage(error));
    } finally {
      if (current()) setRepairingReport(false);
    }
  }

  async function startAiBreakdown() {
    const currentFile = fileRef.current;
    const factsSnapshot = factsRef.current;
    if (!currentFile || !factsSnapshot || archiveRestoreRequestRef.current || historyChecking || canonicalRecord?.executionState === "active" || scanning || savingReport || savePending || (!readOnlyHistoryRef.current && ["uploading", "scanning", "queued", "transcribing", "summarizing", "analyzing", "saving"].includes(analysisStage))) return;
    if (!provider?.hasApiKey) {
      const message = "请先在设置中配置可用模型，才能开始拆解。";
      setAnalysisError(message); notify?.(message); return;
    }
    const model = asrModels.find((item) => (!item.maxBytes || item.maxBytes >= currentFile.size) && (!item.maxDurationSeconds || item.maxDurationSeconds >= factsSnapshot.duration));
    if (!model) { notify?.("当前语音识别模型无法处理这个文件的时长或大小"); return; }
    const analysisToken = ++analysisTokenRef.current;
    const sourceKey = fileKeyRef.current;
    const scanToken = ++scanTokenRef.current;
    const analysisRunId = createClientId("breakdown-analysis-");
    executionRef.current = { analysisRunId, token: createClientId("execution-"), recordId: null };
    // Keep human annotations even when a new semantic plan changes boundaries.
    // Only an exact saved section match will reattach them to a new section.
    const previousRecord = historyRef.current.find((item) => item.id === selectedHistoryId);
    const manualAnnotations = [...(factsSnapshot.manualAnnotations || [])];
    for (const segment of previousRecord?.segments || []) {
      if (!segment.reviewNote && !Object.keys(segment.labels || {}).length && (!segment.reviewStatus || segment.reviewStatus === "review") && (!segment.keepLevel || segment.keepLevel === "待校准")) continue;
      const annotation = { sectionId: segment.id, start: segment.start, end: segment.end, sourceRecordId: previousRecord.id, reviewStatus: segment.reviewStatus, keepLevel: segment.keepLevel, reviewNote: segment.reviewNote, labels: segment.labels };
      const existingIndex = manualAnnotations.findIndex((item) => item.sectionId === annotation.sectionId && item.start === annotation.start && item.end === annotation.end);
      if (existingIndex >= 0) manualAnnotations[existingIndex] = annotation;
      else manualAnnotations.push(annotation);
    }
    const nextFacts = { ...factsSnapshot, analysisRunId, analysisStartedAt: new Date().toISOString(), manualAnnotations, breakdownInsights: null, transcriptSource: "none", transcriptSegments: [] };
    const isCurrent = () => analysisToken === analysisTokenRef.current && sourceKey === fileKeyRef.current && currentFile === fileRef.current;
    readOnlyHistoryRef.current = false;
    activeAnalysisIdRef.current = analysisRunId;
    pendingFinalRecordRef.current = null;
    setSavePending(false); setCanonicalRecord(null); setAsrRun(null);
    factsRef.current = nextFacts; setFacts(nextFacts);
    segmentsRef.current = []; setSegments([]);
    transcriptRef.current = ""; setTranscript("");
    transcriptSegmentsRef.current = []; setTranscriptSegments([]);
    transcriptSourceRef.current = "none"; setTranscriptSource("none");
    visualFramesRef.current = [];
    setAnalysisStage("uploading"); setAnalysisError(""); setScanProgress(0);
    setAnalysisProgress({ stage: "preparing", progress: 1, message: "正在创建分析任务…" });
    appliedRunRef.current = "";
    // Establish a durable parent before any model call. Failed draft saves
    // cannot create unlinked, paid model runs.
    const pendingRecord = await persistAnalysisRecord([], "", "none", nextFacts, analysisToken, [], { analysisStage: "queued", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: null }, null);
    if (!isCurrent()) return;
    if (!pendingRecord) {
      setAnalysisStage("failed"); setAnalysisError("任务记录未能保存，尚未调用模型。请检查连接后重试。"); return;
    }
    activeRecordIdRef.current = pendingRecord.id;
    setScanning(true);
    scanAbortRef.current?.abort();
    const scanController = new AbortController();
    scanAbortRef.current = scanController;
    setAnalysisProgress({ stage: "evidence", progress: 3, message: "正在识别口播与扫描画面…" });
    // Decode a separate video instance; never seek the user's player. The
    // caught promise can be awaited after ASR without an unhandled rejection.
    scanPromiseRef.current = scanBreakdownEvidence(currentFile, {
      signal: scanController.signal,
      valid: isCurrent,
      onProgress: (value) => {
        if (isCurrent() && scanToken === scanTokenRef.current) setScanProgress(value);
      },
    }).then((result) => {
      if (isCurrent()) visualFramesRef.current = result.shots || [];
      return result;
    }).catch((error) => ({ error })).finally(() => {
      if (isCurrent() && scanToken === scanTokenRef.current) setScanning(false);
    });
    try {
      const result = await uploadBinary("/api/audio/transcriptions", currentFile, {
        "X-Record-Visibility": "internal", "X-Workflow-Type": "video-breakdown", "X-Parent-Record-Id": pendingRecord.id,
        "X-Breakdown-Execution-Token": executionRef.current.token, "X-Breakdown-Analysis-Id": analysisRunId,
        "Content-Type": currentFile.type || "application/octet-stream",
        "X-Audio-Model": encodeURIComponent(model.id), "X-Audio-Mode": encodeURIComponent("media"),
        "X-Audio-Name": encodeURIComponent(currentFile.name), "X-Audio-Size": String(currentFile.size),
        "X-Audio-Duration-Ms": String(Math.round(factsSnapshot.duration * 1000)),
        "X-Audio-Parameters": encodeURIComponent(JSON.stringify({ language: "zh" })),
      });
      if (!isCurrent()) return;
      if (!result.run?.id) throw new Error("语音识别服务未返回有效任务");
      setAsrRun({ ...result.run, sourceKey, analysisToken });
      asrStartedAtRef.current = { id: result.run.id, startedAt: Date.now() };
      setAnalysisStage(["queued", "running"].includes(result.run.taskStatus) ? "transcribing" : "analyzing");
      void persistAnalysisRecord([], "", "none", nextFacts, analysisToken, [], { analysisStage: "transcribing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: result.run.id }, null);
    } catch (error) {
      if (!isCurrent()) return;
      const failedRun = error?.payload?.run || error?.audioRun;
      const errorCode = error?.payload?.code || failedRun?.errorCode || error?.code;
      if (errorCode === "ASR_RESPONSE_HAVE_NO_WORDS" && failedRun?.id) {
        setAsrRun({ ...failedRun, taskStatus: "failed", errorCode, sourceKey, analysisToken });
        return;
      }
      const message = breakdownErrorMessage(error, "口播识别失败，请检查连接后重试。");
      scanController.abort(); setScanning(false);
      setAnalysisStage("failed"); setAnalysisError(message);
      void persistAnalysisRecord([], "", "none", nextFacts, analysisToken, [], { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: errorCode || "ASR_SUBMIT_FAILED", analysisErrorMessage: message, asrRunId: failedRun?.id || null }, null);
      notify?.(message);
    }
  }

  useEffect(() => {
    if (!asrRun?.id || appliedRunRef.current === asrRun.id || readOnlyHistoryRef.current) return;
    const analysisToken = asrRun.analysisToken ?? analysisTokenRef.current;
    const sourceKey = asrRun.sourceKey || fileKeyRef.current;
    const isCurrent = () => analysisToken === analysisTokenRef.current && sourceKey === fileKeyRef.current;
    if (!isCurrent()) return;
    const noSpeech = asrRun.taskStatus === "failed" && audioResultStatus(asrRun) === "completed";
    if (asrRun.taskStatus !== "completed" && !noSpeech) {
      if (["failed", "canceled", "cancelled", "unknown"].includes(String(asrRun.taskStatus || "").toLowerCase())) {
        scanAbortRef.current?.abort(); setScanning(false);
        appliedRunRef.current = asrRun.id;
        const message = asrRun.errorMessage || "语音识别未完成，请检查后重试。";
        setAnalysisStage("failed"); setAnalysisError(message);
        void persistAnalysisRecord([], "", "none", factsRef.current, analysisToken, [], { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: asrRun.errorCode || "AUDIO_TRANSCRIPTION_FAILED", analysisErrorMessage: message, asrRunId: asrRun.id }, null);
      }
      return;
    }
    appliedRunRef.current = asrRun.id;
    setAnalysisStage("analyzing"); setAnalysisError("");
    const transcriptText = noSpeech ? "" : String(asrRun.transcriptText || "").trim();
    const factsSnapshot = { ...(factsRef.current || facts), speechEvidenceNote: noSpeech ? "未识别到可转写的人声语音，本次按画面证据分析" : "" };
    let timeline = [];
    void (async () => {
      try {
        timeline = noSpeech ? [] : normalizeTranscriptSegments(asrRun.segments, factsSnapshot?.duration);
        if (transcriptText && !timeline.length) throw new Error("语音识别没有返回可核验的时间码，本次未生成完整报告。请重试拆解。");
        transcriptRef.current = transcriptText; setTranscript(transcriptText);
        transcriptSegmentsRef.current = timeline; setTranscriptSegments(timeline);
        transcriptSourceRef.current = "asr"; setTranscriptSource("asr");
        await persistAnalysisRecord([], transcriptText, "asr", factsSnapshot, analysisToken, timeline, { analysisStage: "analyzing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: asrRun.id }, null);
        if (!isCurrent()) return;
        const { segments: completeSegments, report } = await summarizeBreakdown(transcriptText, { analysisToken, sourceKey, factsSnapshot, speechTimeline: timeline });
        if (!isCurrent()) return;
        validateBreakdownReport(report, { segments: completeSegments, transcriptSegments: timeline });
        const draft = historyRef.current.find((item) => item.id === activeRecordIdRef.current);
        if (!draft) throw new Error("分析任务记录已不存在，结果未发布。");
        const annotatedSegments = completeSegments.map((segment) => {
          const annotation = factsSnapshot.manualAnnotations?.find((item) => item.sectionId === segment.id && item.start === segment.start && item.end === segment.end);
          if (!annotation) return segment;
          return { ...segment, ...Object.fromEntries(["reviewStatus", "keepLevel", "reviewNote", "labels"].filter((key) => annotation[key] != null).map((key) => [key, annotation[key]])) };
        });
        const completeRecord = {
          ...draft, updatedAt: new Date().toISOString(),
          facts: { ...factsSnapshot, transcriptSource: "asr", transcriptSegments: timeline, breakdownInsights: report },
          transcript: transcriptText, transcriptSegments: timeline, segments: annotatedSegments,
          analysisStage: "ready", analysisStatus: "ready", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: asrRun.id,
        };
        void cacheBreakdownFrames(mediaKey(sourceKey), completeSegments);
        // No eager 'ready' local history or partial report publication.
        await publishSavedReport(completeRecord, analysisToken, sourceKey);
      } catch (error) {
        if (!isCurrent() || error?.code === "STALE_ANALYSIS") return;
        const message = "完整分析未完成：" + breakdownErrorMessage(error);
        setAnalysisStage("failed"); setAnalysisError(message);
        void persistAnalysisRecord([], transcriptText, "asr", factsSnapshot, analysisToken, timeline, { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: error?.code || "BREAKDOWN_ANALYSIS_FAILED", analysisErrorMessage: message, asrRunId: asrRun.id }, null);
        notify?.(message);
      }
    })();
    // Task tokens, not a transient render cleanup, own this workflow.
  }, [asrRun?.id, asrRun?.taskStatus]);

  const analysisButtonLabel = restoringArchive ? "正在恢复归档…" : analysisStage === "uploading" ? "正在创建任务…"
    : analysisStage === "transcribing" ? "正在识别口播…"
      : analysisStage === "saving" ? "正在保存完整解析…" : "正在拆解内容…";
  const estimatedAsrModel = asrModels.find((item) => (!item.maxBytes || item.maxBytes >= (file?.size || 0)) && (!item.maxDurationSeconds || item.maxDurationSeconds >= (facts?.duration || 0))) || { id: "qwen3-asr-flash" };
  const selectedHistoryRecord = history.find((record) => record.id === selectedHistoryId) || null;
  const reportReady = Boolean(canonicalRecord && breakdownRecordStage(canonicalRecord) === "ready");
  const canRestoreArchive = Boolean(canonicalRecord?.analysisErrorCode === "BREAKDOWN_ANALYSIS_INTERRUPTED"
    && canonicalRecord?.facts?.analysisRunId && canonicalRecord.facts.breakdownInsights == null && !canonicalRecord.segments?.length);
  const partialReport = reportReady && canonicalRecord.facts?.breakdownInsights?.reportStatus === "partial";
  const progressValue = Math.max(0, Math.min(99, Number(analysisProgress.progress) || 0));
  const showAnalysisState = analysisBusy || savePending || analysisStage === "failed" || Boolean(canonicalRecord && !reportReady);

  return <section className="video-breakdown-workspace video-business-workspace">
    <aside className="video-breakdown-input">
      <VideoWorkspaceHeading as="header" intro icon={Scissors} title="爆款视频拆解" description="上传视频，深度识别文案与剧情结构"/>
      <section className={`breakdown-card${!file && !selectedHistoryId ? " breakdown-card-empty" : ""}`}>
        <InputCardHeading icon={Video} title="分析视频"/>
        {file && source ? <div className={`breakdown-upload-preview ${dragging ? "dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
          {sourceBackdrop?.source === source && <img className="breakdown-source-backdrop" src={sourceBackdrop.image} alt="" width="640" height="640" aria-hidden="true"/>}
          <video ref={videoRef} className="breakdown-source-video" src={source} aria-label="上传的原视频" controls disablePictureInPicture preload="auto" onLoadedData={captureSourceBackdrop} onLoadedMetadata={() => { void readMetadata(); }}/>
        </div> : <button type="button" disabled={analysisBusy || sourceRecoveryState === "restoring"} className={`breakdown-dropzone ${dragging ? "dragging" : ""}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
          {sourceRecoveryState === "restoring" ? <><LoaderCircle className="data-spinner" aria-hidden="true"/><b>正在恢复原视频…</b><small>依次检查当前缓存、旧版缓存和已归档源文件</small></>
            : selectedHistoryId && segments.length ? <><History aria-hidden="true"/><b>{sourceRecoveryState === "missing" ? "拆解结果已恢复，原视频未能找回" : "已恢复历史拆解记录"}</b><small>{sourceRecoveryState === "missing" ? "可重新上传同一原视频继续使用" : "正在检查原视频归档 · 也可重新上传"}</small></>
              : <><FileVideo2 aria-hidden="true"/><b>拖入视频或点击上传</b><small>支持 MP4、MOV · 最大 500MB</small></>}
        </button>}
        <input ref={inputRef} className="sr-only" type="file" name="breakdown-source-video" aria-label="上传分析视频" accept="video/*" onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/>
        {file && source && <button type="button" className="breakdown-reupload" disabled={analysisBusy} onClick={() => inputRef.current?.click()}><RefreshCw aria-hidden="true"/>重新上传</button>}
        {facts && <section className="shot-source-facts"><InputCardHeading icon={Video} title="视频信息"/><dl><div><dt>原始尺寸</dt><dd>{facts.width} × {facts.height}</dd></div><div><dt>视频时长</dt><dd>{breakdownClock(facts.duration)}</dd></div></dl></section>}
        {analysisError && <p className="breakdown-analysis-error" role="status"><AlertCircle aria-hidden="true"/>{analysisError}</p>}
      </section>
      <footer className="breakdown-submit video-generation-submit">
        <button type="button" className="video-generation-primary" disabled={!file || !facts || analysisBusy || savePending || historyChecking || canonicalRecord?.executionState === "active"} onClick={startAiBreakdown}>{analysisBusy ? <LoaderCircle className="data-spinner" aria-hidden="true"/> : <Zap aria-hidden="true"/>}<span>{analysisBusy ? analysisButtonLabel : reportReady ? "重新拆解" : "开始拆解"}</span></button>
        <div className="video-generation-caption"><i aria-hidden="true"/>鲸鱼AI{!canonicalRecord && !savePending && file && facts && provider?.hasApiKey && <> · 基础<CreditCostGroup minimum items={[{ action: "model.audio.transcribe", details: { model: estimatedAsrModel.id, durationMs: facts.duration * 1000 } }, { action: "model.text.generate", details: { model: TASK_MODELS.visionQuality } }, { action: "model.text.generate", details: { model: TASK_MODELS.textQuality } }, { action: "model.text.generate", details: { model: TASK_MODELS.textQuality } }]}/></>}</div>
      </footer>
    </aside>
    <main className="video-breakdown-result">
      <header className="breakdown-result-head video-workspace-result-header">
        <VideoWorkspaceHeading icon={FileImage} title="解析结果" description={reportReady ? `${segments.length} 个内容板块 · ${partialReport ? "部分解析已归档" : "完整归档报告"}` : restoringArchive ? "正在恢复已有解析，不重新分析" : analysisBusy ? "正在分析视频，请稍候" : analysisStage === "failed" ? "分析未完成，可重新拆解" : file ? "视频已上传，点击开始拆解" : "等待上传视频"}/>
        <div className="breakdown-result-head-meta">
          {history.length > 0 && <details className="breakdown-history-menu">
            <summary className="shot-history-toggle"><History aria-hidden="true"/><span>历史生成记录</span><small>{history.length > 99 ? "99+" : history.length}</small><ChevronDown aria-hidden="true"/></summary>
            <nav aria-label="爆款视频拆解记录">{history.map((record) => <button type="button" disabled={analysisBusy || savePending || deletingRecord} className={selectedHistoryId === record.id ? "active" : ""} key={record.id} onClick={(event) => { openHistory(record); event.currentTarget.closest("details")?.removeAttribute("open"); }}><b title={record.sourceName}>{record.sourceName}</b><small>{breakdownHistoryStatus(record)} · {record.segments?.length || 0} 段</small><small>{formatDate(record.updatedAt, true)}</small></button>)}</nav>
          </details>}
          {selectedHistoryRecord && <button type="button" className="shot-delete-record" disabled={deletingRecord || analysisBusy || savePending || historyChecking || selectedHistoryRecord.executionState === "active"} onClick={() => setDeleteTarget(selectedHistoryRecord)}><Trash2 aria-hidden="true"/>{deletingRecord ? "删除中…" : "删除记录"}</button>}
        </div>
      </header>
      {reportReady ? <div className="breakdown-result-scroll">
        <BreakdownReport record={canonicalRecord} segments={segments} highlightedSegmentId={highlightedSegmentId} onFocusSegment={focusSegment} onSeekSegment={seekSegment} segmentCardRefs={segmentCardRefs}
          onRepair={repairCurrentReport} repairing={repairingReport} repairMessage={repairingReport ? analysisProgress.message : analysisError} repairDisabled={analysisBusy || savePending}/>
      </div> : showAnalysisState ? <section className="breakdown-analysis-state" aria-label="视频分析状态">
        <header>{analysisBusy ? <LoaderCircle className="data-spinner" aria-hidden="true"/> : <AlertCircle aria-hidden="true"/>}<h3>{savePending ? "解析结果等待保存" : restoringArchive ? "正在恢复已有解析…" : analysisBusy ? "正在分析视频…" : canonicalRecord?.analysisErrorCode === "BREAKDOWN_ANALYSIS_INTERRUPTED" ? "拆解已中断" : canonicalRecord?.executionState === "active" ? "拆解仍在处理中" : "此记录尚未完成分析"}</h3></header>
        <p className="breakdown-analysis-stage" role="status" aria-live="polite">{restoringArchive ? "正在核验并保存本次已有分析，不重新调用模型或扣费。" : analysisError || (readOnlyHistoryRef.current ? "历史回看不会自动继续分析或调用模型。" : analysisProgress.message || "正在准备分析…")}</p>
        {(readOnlyHistoryRef.current || canRestoreArchive) && <div className="breakdown-archive-actions">
          {readOnlyHistoryRef.current && <button type="button" className="breakdown-save-retry" disabled={historyChecking || analysisBusy} onClick={() => refreshHistoryState(selectedHistoryId)}><RefreshCw aria-hidden="true"/>{historyChecking ? "正在核对状态…" : "刷新任务状态"}</button>}
          {canRestoreArchive && <button type="button" className="breakdown-save-retry" disabled={analysisBusy || historyChecking || canonicalRecord.executionState === "active"} onClick={restoreInterruptedArchive}><RefreshCw aria-hidden="true"/>{restoringArchive ? "正在恢复归档…" : "恢复已完成解析"}</button>}
        </div>}
        {(!analysisBusy || restoringArchive) && transcript && <section className="breakdown-recovered-transcript" aria-label="已保存的口播文案"><InputCardHeading icon={FileText} title="已保存的口播文案"/><p tabIndex={0}>{transcript}</p></section>}
        {analysisBusy && !restoringArchive && <>
          <div className="breakdown-analysis-progress" role="progressbar" aria-label="预计分析进度" aria-valuenow={Math.round(progressValue)} aria-valuemin={0} aria-valuemax={100}><span style={{ transform: `scaleX(${progressValue / 100})` }} aria-hidden="true"/></div>
          <small>预计进度 {Math.round(progressValue)}%</small>
        </>}
        {savePending && <button type="button" className="breakdown-save-retry" disabled={savingReport} onClick={retryReportSave}><RefreshCw aria-hidden="true"/>{savingReport ? "正在保存…" : "重试保存"}</button>}
      </section> : <div className="breakdown-empty"><Scissors aria-hidden="true"/><h3>{file ? "视频已准备" : "等待视频素材"}</h3><p>{file ? "点击左侧“开始拆解”，完成分析与保存后展示完整报告。" : "上传视频或查看历史生成记录。"}</p></div>}

    </main>
    <RecordDeleteDialog open={Boolean(deleteTarget)} type="video_breakdown_record" recordId={deleteTarget?.id} title={deleteTarget?.sourceName} onClose={() => setDeleteTarget(null)} onConfirm={deleteCurrentRecord}/>
  </section>;
}

export function DataCollection({ notify, mode = "resolver", active = true, currentUser = null, entryVersion = 0, openRecordRequest }) {
  const [url, setUrl] = useState(SAMPLE_URL);
  const [parsedTarget, setParsedTarget] = useState(null);
  const [status, setStatus] = useState("idle");
  const [result, setResult] = useState(null);
  const [records, setRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [selectedRecordId, setSelectedRecordId] = useState(null);
  const [error, setError] = useState(null);
  const [loginDialog, setLoginDialog] = useState(null);
  const [collectorMode, setCollectorMode] = useState("smart");
  const [platformLoginStatus, setPlatformLoginStatus] = useState({ state: "unknown", authenticated: false });
  const [loginAction, setLoginAction] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [saveOutcome, setSaveOutcome] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const requestId = useRef(0);
  const loginPollId = useRef(0);
  const loginStatusVersion = useRef(0);
  const loginStatusRequest = useRef(null);
  const loginMutation = useRef(false);
  const collectorBusy = useRef(false);
  const submitButtonRef = useRef(null);
  const recognition = useMemo(() => identifyUrl(url), [url]);
  const loginPlatform = recognition.platform || parsedTarget?.platform || "douyin";
  const processing = ["parsing", "checking", "resolving"].includes(status);
  collectorBusy.current = processing;

  const invalidateLoginStatus = useCallback(() => {
    loginStatusVersion.current += 1;
    loginStatusRequest.current = null;
  }, []);

  const applyLoginStatus = useCallback(payload => {
    const next = payload && typeof payload.state === "string"
      ? payload
      : { state: "unknown", authenticated: false };
    setPlatformLoginStatus(next);
    setLoginDialog(previous => {
      if (!previous || ["opening", "closing"].includes(previous.mode)) return previous;
      if (next.state === "challenge_required") return { ...previous, mode: "verification", statusMessage: "请在 Edge 窗口完成安全验证，返回后会再次检测。" };
      if (next.authenticated) return { ...previous, mode: "authenticated_ready", statusMessage: "" };
      if (["error", "unknown"].includes(next.state)) return { ...previous, statusMessage: next.message || "暂时无法确认登录状态，请稍后重新检测。" };
      if (previous.mode === "authenticated_ready") return { ...previous, mode: previous.windowOpened ? "browser_login" : "login", statusMessage: "登录状态已变化，请重新确认。" };
      return { ...previous, statusMessage: next.state === "waiting_confirmation" ? "已检测到扫码，请在手机上确认登录。" : "" };
    });
    return next;
  }, []);

  // Focus, entry and polling share one request. A new login/clear/close action
  // invalidates all older responses before they can overwrite the new state.
  const queryLoginStatus = useCallback(({ showChecking = false } = {}) => {
    if (!active || mode !== "resolver" || !loginPlatform || loginMutation.current || collectorBusy.current) return Promise.resolve(null);
    const version = loginStatusVersion.current;
    const previous = loginStatusRequest.current;
    if (previous?.version === version) return previous.promise;
    if (showChecking) setPlatformLoginStatus(value => ({ ...value, state: "checking" }));
    const request = { version, promise: null };
    request.promise = getCollectorWebLoginStatus(loginPlatform, collectorMode).then(payload => {
      if (version !== loginStatusVersion.current) return null;
      return applyLoginStatus(payload);
    }).catch(caught => {
      if (version !== loginStatusVersion.current) return null;
      applyLoginStatus({ state: "error", authenticated: false, message: caught?.message || "登录状态检测失败" });
      throw caught;
    }).finally(() => {
      if (loginStatusRequest.current === request) loginStatusRequest.current = null;
    });
    loginStatusRequest.current = request;
    return request.promise;
  }, [active, mode, loginPlatform, collectorMode, applyLoginStatus]);

  useEffect(() => {
    try {
      const savedMode = window.sessionStorage.getItem(`yingyan:collector-mode:${currentUser?.id || "anonymous"}`);
      if (["smart", "traditional"].includes(savedMode)) setCollectorMode(savedMode);
    } catch {
      // The in-memory default remains available when browser storage is unavailable.
    }
  }, [currentUser?.id]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`yingyan:collector-mode:${currentUser?.id || "anonymous"}`, collectorMode);
    } catch {
      // Mode persistence is a convenience; it must not block collection.
    }
  }, [collectorMode, currentUser?.id]);

  useEffect(() => {
    invalidateLoginStatus();
    if (!active || mode !== "resolver") return undefined;
    const check = () => {
      if (document.visibilityState !== "hidden") void queryLoginStatus({ showChecking: true }).catch(() => {});
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      invalidateLoginStatus();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, mode, entryVersion, queryLoginStatus, invalidateLoginStatus]);

  useEffect(() => {
    if (!active || mode !== "resolver" || !["browser_login", "verification"].includes(loginDialog?.mode) || !loginDialog?.windowOpened) return undefined;
    let cancelled = false;
    let timer;
    let failures = 0;
    let attempts = 0;
    const poll = async () => {
      if (cancelled) return;
      if (document.visibilityState !== "hidden") {
        try {
          const result = await queryLoginStatus();
          if (cancelled || result?.authenticated && result.state !== "challenge_required") return;
          failures = result?.state === "error" ? failures + 1 : 0;
        } catch {
          failures += 1;
        }
        attempts += 1;
      }
      if (cancelled) return;
      if (failures >= 3 || attempts >= 90) {
        setLoginDialog(previous => previous ? { ...previous, statusMessage: "暂未确认登录。请检查 Edge 窗口，完成登录或验证后点击“检测登录状态”。" } : previous);
        return;
      }
      timer = setTimeout(poll, 1800);
    };
    timer = setTimeout(poll, 1800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, mode, loginDialog?.mode, loginDialog?.windowOpened, queryLoginStatus]);

  const targetFromRecord = record => {
    const sourceRecognition = identifyUrl(record.sourceUrl || record.canonicalUrl);
    return {
      platform: record.platform,
      platformLabel: record.platform === "douyin" ? "抖音" : record.platform === "xiaohongshu" ? "小红书" : record.platform === "kuaishou" ? "快手" : "短视频平台",
      linkType: sourceRecognition.state === "valid" ? sourceRecognition.linkType : "历史作品",
      source: sourceRecognition.state === "valid" ? sourceRecognition.source : "record",
      contentId: record.contentId,
      canonicalUrl: record.canonicalUrl,
    };
  };

  const upsertRecord = record => {
    if (!record?.id) return;
    setRecords(previous => [record, ...previous.filter(item => item.id !== record.id)]);
    setSelectedRecordId(record.id);
  };

  const selectRecord = record => {
    const target = targetFromRecord(record);
    requestId.current += 1;
    loginPollId.current += 1;
    invalidateLoginStatus();
    setUrl(record.sourceUrl || record.canonicalUrl || "");
    setParsedTarget(target);
    setResult(normalizedResult(record.result, target, record.sourceUrl));
    setSelectedRecordId(record.id);
    setError(null);
    setLoginDialog(null);
    setStatus("result");
  };
  useRecordNavigation(mode === "resolver" ? openRecordRequest : null, async (id, { signal }) => {
    const payload = await apiRequest(`/api/collector/records/${encodeURIComponent(id)}`, { signal });
    if (signal.aborted) return;
    requireNavigableRecord(payload);
    if (!payload.record) throw new Error("这条采集记录不存在");
    setRecords(items => [payload.record, ...items.filter(item => item.id !== payload.record.id)]);
    selectRecord(payload.record);
  }, { busy: deleting || downloading || ["parsing", "checking", "resolving"].includes(status), ready: !recordsLoading, notify });

  useEffect(() => {
    let active = true;
    setRecordsLoading(true);
    getCollectorRecords(50).then(payload => {
      if (!active) return;
      const loaded = Array.isArray(payload?.records) ? payload.records : [];
      setRecords(loaded);
      if (loaded[0]) {
        const target = targetFromRecord(loaded[0]);
        setUrl(loaded[0].sourceUrl || loaded[0].canonicalUrl || SAMPLE_URL);
        setParsedTarget(target);
        setResult(normalizedResult(loaded[0].result, target, loaded[0].sourceUrl));
        setSelectedRecordId(loaded[0].id);
        setStatus("result");
      }
    }).catch(() => {
      if (active) setRecords([]);
    }).finally(() => {
      if (active) setRecordsLoading(false);
    });
    return () => { active = false; };
  }, []);

  const copyValue = async (value, label = "内容 ID") => {
    try {
      await navigator.clipboard.writeText(String(value));
      notify?.(`${label} 已复制`);
    } catch {
      notify?.(`复制失败，请手动选择${label}`);
    }
  };

  const pasteUrl = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (!value.trim()) throw new Error();
      requestId.current += 1;
      loginPollId.current += 1;
      invalidateLoginStatus();
      setUrl(value.trim());
      setParsedTarget(null);
      setStatus("idle");
      setError(null);
      setResult(null);
      setSelectedRecordId(null);
      setLoginDialog(null);
    } catch {
      notify?.("无法读取剪贴板，请直接粘贴链接");
    }
  };

  const openLoginDialog = (target, mode = "login") => {
    setStatus("idle");
    setLoginDialog({
      mode,
      // Both extraction strategies intentionally share the same workspace
      // backend browser profile. The mode changes how the page is inspected,
      // never which Cookie jar is used.
      transport: "visible_edge",
      windowOpened: false,
      platform: target.platform,
      platformLabel: target.platformLabel || recognition.platformLabel || "平台",
      target,
    });
  };

  const dismissLoginDialog = async () => {
    if (loginMutation.current) return;
    const current = loginDialog;
    const operation = ++loginPollId.current;
    invalidateLoginStatus();
    if (!current?.windowOpened) {
      setLoginDialog(null);
      requestAnimationFrame(() => submitButtonRef.current?.focus());
      return;
    }
    loginMutation.current = true;
    setLoginAction("closing");
    setLoginDialog({ ...current, mode: "closing", statusMessage: "" });
    try {
      const closed = await closeCollectorWebLogin(current.platform, collectorMode);
      if (operation !== loginPollId.current) return;
      applyLoginStatus(closed);
      setLoginDialog(null);
      requestAnimationFrame(() => submitButtonRef.current?.focus());
    } catch (caught) {
      if (operation !== loginPollId.current) return;
      applyLoginStatus({ state: "error", authenticated: false, message: caught?.message || "未能关闭登录窗口" });
      setLoginDialog({ ...current, statusMessage: caught?.message || "未能关闭登录窗口，请重试或手动关闭 Edge 窗口。" });
    } finally {
      loginMutation.current = false;
      setLoginAction("");
    }
  };

  const resolveWebPage = async (target, submittedUrl, currentRequest) => {
    setStatus("resolving");
    try {
      const resolutionUrl = target.canonicalUrl || submittedUrl;
      const payload = await withClientTimeout(
        resolveCollectorVideo(resolutionUrl, collectorMode),
        90_000,
        "平台页面解析超过 90 秒，已停止等待；请检查网络或登录状态后重试。",
      );
      if (currentRequest !== requestId.current) return;
      if (payload?.ok || payload?.code === "DOWNLOAD_NOT_ALLOWED") {
        setResult(normalizedResult(payload, target, submittedUrl));
        if (payload?.record) upsertRecord(payload.record);
        else setSelectedRecordId(null);
        setError(null);
        setStatus("result");
        return;
      }
      throw Object.assign(new Error(payload?.message || "网页解析服务没有返回视频结果"), {
        code: payload?.code || "WEB_RESOLUTION_FAILED",
      });
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      const code = caught?.payload?.code || caught?.code || "WEB_RESOLUTION_FAILED";
      if (["login_required", "LOGIN_REQUIRED"].includes(code)) {
        applyLoginStatus({ state: "login_required", authenticated: false });
        openLoginDialog(target, "login");
        return;
      }
      if (["challenge_required", "CHALLENGE_REQUIRED"].includes(code)) {
        applyLoginStatus({ state: "challenge_required", authenticated: false });
        openLoginDialog(target, "verification");
        return;
      }
      throw caught;
    }
  };

  const continueAfterLogin = async () => {
    const current = loginDialog;
    if (!current || current.mode !== "authenticated_ready" || loginMutation.current) return;
    const operation = ++loginPollId.current;
    const currentRequest = requestId.current;
    invalidateLoginStatus();
    loginMutation.current = true;
    setLoginAction("closing");
    setStatus("checking");
    setLoginDialog({ ...current, mode: "closing", statusMessage: "" });
    let windowClosed = false;
    try {
      const closed = await closeCollectorWebLogin(current.platform, collectorMode);
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      applyLoginStatus(closed);
      windowClosed = true;
      if (!closed?.authenticated || closed.state === "challenge_required") {
        setStatus("idle");
        setLoginDialog({ ...current, mode: "login", windowOpened: false, statusMessage: closed?.message || "暂未确认有效登录，请重新打开 Edge 登录窗口。" });
        return;
      }
      setLoginDialog(null);
      await resolveWebPage(current.target, url.trim(), currentRequest);
    } catch (caught) {
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      const message = caught?.message || (windowClosed ? "视频采集失败，请重试。" : "未能关闭登录窗口，请重试。");
      if (!windowClosed) {
        applyLoginStatus({ state: "error", authenticated: false, message });
        setLoginDialog({ ...current, statusMessage: message });
      }
      setError({ message, code: caught?.payload?.code || caught?.code || "WEB_RESOLUTION_FAILED" });
      setStatus("error");
    } finally {
      loginMutation.current = false;
      setLoginAction("");
    }
  };

  const runExtraction = async () => {
    if (loginMutation.current || processing) return;
    const submittedUrl = url.trim();
    if (recognition.state !== "valid") {
      setError({ message: recognition.message || "请先输入受支持的视频链接", code: "INVALID_URL" });
      setStatus("error");
      return;
    }

    const currentRequest = requestId.current + 1;
    requestId.current = currentRequest;
    invalidateLoginStatus();
    setError(null);
    setResult(null);
    setSelectedRecordId(null);
    setStatus("parsing");

    try {
      const target = await withClientTimeout(
        parseCollectorUrl(submittedUrl, collectorMode),
        30_000,
        "链接规则与登录态核对超过 30 秒，已停止等待；请确认本地服务正在运行后重试。",
      );
      if (currentRequest !== requestId.current) return;
      setParsedTarget({ ...target, linkType: recognition.linkType });
      if (target?.access) applyLoginStatus(target.access);
      setStatus("checking");

      await resolveWebPage(target, submittedUrl, currentRequest);
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      setError({
        message: caught?.message || "解析失败，请稍后重试",
        code: caught?.code || caught?.payload?.code || "PARSE_FAILED",
      });
      setStatus("error");
    }
  };

  const startLogin = async () => {
    const current = loginDialog;
    if (!current || loginMutation.current) return;
    const operation = ++loginPollId.current;
    const currentRequest = requestId.current;
    invalidateLoginStatus();
    loginMutation.current = true;
    setLoginAction("opening");
    setLoginDialog({ ...current, mode: "opening", windowOpened: true, statusMessage: "" });
    try {
      const loginStatus = await startCollectorWebLogin(current.target.canonicalUrl || url.trim(), collectorMode);
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      applyLoginStatus(loginStatus);
      setLoginDialog({
        ...current,
        mode: loginStatus?.state === "challenge_required" ? "verification" : loginStatus?.authenticated ? "authenticated_ready" : "browser_login",
        windowOpened: true,
        statusMessage: loginStatus?.state === "error" ? loginStatus.message || "暂时无法确认登录状态，请重新检测。" : "",
      });
    } catch (caught) {
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      const code = caught?.payload?.code || caught?.code;
      if (["challenge_required", "CHALLENGE_REQUIRED"].includes(code)) {
        applyLoginStatus({ state: "challenge_required", authenticated: false });
        setStatus("idle");
        setLoginDialog({ ...current, mode: "verification", windowOpened: true, statusMessage: "请在 Edge 窗口完成安全验证，返回后会再次检测。" });
        return;
      }
      const message = caught?.message || "无法启动网页登录";
      applyLoginStatus({ state: "error", authenticated: false, message });
      // A timeout does not prove that Edge failed to open. Keep a safe cancel
      // action so an already-open window can still be closed without logout.
      setLoginDialog({ ...current, mode: "browser_login", windowOpened: true, statusMessage: message });
      setError({ message, code: code || "WEB_LOGIN_FAILED" });
      setStatus("error");
    } finally {
      loginMutation.current = false;
      setLoginAction("");
    }
  };

  const openVerification = async () => {
    await startLogin();
  };

  const refreshPlatformLoginStatus = async () => {
    if (!loginPlatform || loginMutation.current || processing) return;
    setLoginAction("checking");
    try {
      const payload = await queryLoginStatus({ showChecking: true });
      if (!payload) return;
      notify?.(payload.state === "challenge_required"
        ? "请在 Edge 窗口完成抖音安全验证"
        : payload.authenticated
          ? "抖音已登录"
          : payload.state === "waiting_confirmation"
            ? "已扫码，请在手机上确认登录"
            : ["login_required", "login_cleared"].includes(payload.state)
              ? "抖音当前未登录"
              : payload.message || "暂时无法确认登录状态，请完成登录后再次检测");
    } catch (caught) {
      notify?.(caught?.message || "无法检测平台登录状态");
    } finally {
      setLoginAction("");
    }
  };

  const clearLoginAndRelogin = async () => {
    if (loginMutation.current || processing) return;
    if (loginPlatform !== "douyin") {
      notify?.("当前只支持重置抖音的隔离登录会话");
      return;
    }
    const target = parsedTarget?.platform === loginPlatform
      ? parsedTarget
      : recognition.state === "valid" ? recognition : null;
    const operation = ++loginPollId.current;
    const currentRequest = requestId.current;
    invalidateLoginStatus();
    loginMutation.current = true;
    setLoginAction("clearing");
    setLoginDialog(null);
    let dialogState = null;
    try {
      const cleared = await clearCollectorWebLogin(loginPlatform, collectorMode);
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      applyLoginStatus(cleared || { state: "login_cleared", authenticated: false });
      notify?.("已清除采集专用抖音登录态，正在重新打开 Edge 登录窗口");
      if (!target) return;
      dialogState = {
        mode: "opening",
        transport: "visible_edge",
        windowOpened: true,
        platform: target.platform,
        platformLabel: target.platformLabel || "抖音",
        target,
      };
      setLoginDialog(dialogState);
      const loginStatus = await startCollectorWebLogin(target.canonicalUrl || url.trim(), collectorMode);
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      applyLoginStatus(loginStatus);
      setLoginDialog({
        ...dialogState,
        mode: loginStatus?.state === "challenge_required" ? "verification" : loginStatus?.authenticated ? "authenticated_ready" : "browser_login",
      });
    } catch (caught) {
      if (operation !== loginPollId.current || currentRequest !== requestId.current) return;
      applyLoginStatus({ state: "error", authenticated: false, message: caught?.message || "重置登录态失败" });
      setLoginDialog(dialogState ? { ...dialogState, mode: "browser_login", statusMessage: caught?.message || "重新登录暂未完成，请检测状态或取消后重试。" } : null);
      setError({ message: caught?.message || "无法清除登录态并重新登录", code: caught?.payload?.code || "LOGIN_RESET_FAILED" });
      setStatus("error");
    } finally {
      loginMutation.current = false;
      setLoginAction("");
    }
  };

  const downloadVideo = async () => {
    const mediaKey = result?.downloadAsset?.localUrl || result?.localAsset?.localUrl;
    if (!mediaKey || downloading) return;
    setDownloading(true);
    setSaveOutcome(null);
    try {
      const saved = await startCollectorVideoDownload(result);
      if (saved.state === "started") {
        notify?.("已开始下载视频");
        return;
      }
      if (saved.saved) {
        setSaveOutcome({ ...saved, mediaKey });
        notify?.("视频已保存并校验，可在详情中查看保存位置");
      }
    } catch (caught) {
      setSaveOutcome({ mediaKey, error: caught?.message || "保存视频失败，请重试" });
      notify?.(caught?.message || "保存视频失败");
    } finally {
      setDownloading(false);
    }
  };

  const requestDeleteSelectedRecord = () => {
    const recordIndex = records.findIndex(record => record.id === selectedRecordId);
    if (recordIndex < 0 || deleting) return;
    const record = records[recordIndex];
    /* Shared video records may be deleted by any authenticated viewer. */
    const title = normalizedResult(record.result, targetFromRecord(record), record.sourceUrl).title || "这条视频";
    setDeleteDialog({ recordId: record.id, title, error: "" });
  };

  const confirmDeleteSelectedRecord = async ({ deleteLocalFiles = false } = {}) => {
    if (!deleteDialog?.recordId || deleting) return;
    const recordIndex = records.findIndex(record => record.id === deleteDialog.recordId);
    if (recordIndex < 0) {
      setDeleteDialog(null);
      return;
    }
    const record = records[recordIndex];
    /* Shared video records may be deleted by any authenticated viewer. */
    setDeleting(true);
    setDeleteDialog(previous => previous ? { ...previous, error: "" } : previous);
    try {
      await apiRequest(`/api/collector/records/${encodeURIComponent(record.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      const remaining = records.filter(item => item.id !== record.id);
      setRecords(remaining);
      const nextRecord = remaining[Math.min(recordIndex, remaining.length - 1)] || null;
      if (nextRecord) {
        selectRecord(nextRecord);
      } else {
        requestId.current += 1;
        loginPollId.current += 1;
        setSelectedRecordId(null);
        setParsedTarget(null);
        setResult(null);
        setError(null);
        setLoginDialog(null);
        setStatus("idle");
      }
      setDeleteDialog(null);
      notify?.("采集记录已删除");
    } catch (caught) {
      const message = caught?.message || "删除采集记录失败";
      setDeleteDialog(previous => previous ? { ...previous, error: message } : previous);
      notify?.(message);
      throw caught;
    } finally {
      setDeleting(false);
    }
  };

  const loginChecking = platformLoginStatus.state === "checking" || loginAction === "checking";
  const loginStatusLabel = loginChecking
    ? "检测中"
    : platformLoginStatus.state === "challenge_required"
      ? "待验证"
      : platformLoginStatus.state === "waiting_confirmation"
        ? "待确认"
        : platformLoginStatus.state === "error"
          ? "状态异常"
          : platformLoginStatus.authenticated
            ? "已登录"
            : platformLoginStatus.state === "login_cleared"
              ? "已清除"
              : platformLoginStatus.state === "login_required"
                ? "未登录"
                : "待检测";
  return <section className="data-collection-shell">
    {mode === "breakdown" ? <VideoBreakdown notify={notify} currentUser={currentUser} entryVersion={entryVersion} openRecordRequest={openRecordRequest}/> : <section className="data-collection-layout">
    <section className="data-input-column">
      <VideoWorkspaceHeading as="header" intro icon={Download} title="视频采集" description="识别作品链接，提取可播放视频与页面详情"/>
      <div className="data-input-body">
        <section className="data-input-card data-link-card">
          <div className="data-url-field">
          <span><label htmlFor="collector-video-url">视频链接</label></span>
          <div className={recognition.state === "invalid" ? "invalid" : recognition.state === "valid" ? "valid" : recognition.state === "selection_required" ? "selection-required" : ""}>
            <input
              type="text"
              id="collector-video-url"
              name="collector-video-url"
              autoComplete="off"
              value={url}
              spellCheck="false"
              placeholder="粘贴完整的视频作品链接"
              onChange={event => {
                requestId.current += 1;
                loginPollId.current += 1;
                invalidateLoginStatus();
                setUrl(event.target.value);
                setParsedTarget(null);
                setStatus("idle");
                setError(null);
                setResult(null);
                setSelectedRecordId(null);
                setLoginDialog(null);
              }}
            />
          </div>
          <button type="button" className="data-paste-button" onClick={pasteUrl}><Clipboard />粘贴</button>
          </div>
        </section>
        <RecognitionSummary recognition={recognition} target={parsedTarget} onCopy={copyValue} />
        <section className="data-login-note data-collector-mode-card">
          <div className="data-collector-mode-head">
            <div><LockKeyhole /><span><b>解析模式</b></span></div>
            <span className={`data-login-state ${platformLoginStatus.state === "error" ? "error" : platformLoginStatus.authenticated && platformLoginStatus.state === "authenticated" ? "authenticated" : ""}`} role="status" aria-live="polite"><i aria-hidden="true"/>{loginStatusLabel}</span>
          </div>
          <div className="data-collector-mode-switch" role="group" aria-label="选择视频解析模式">
            <button type="button" className={collectorMode === "smart" ? "active" : ""} aria-pressed={collectorMode === "smart"} disabled={processing || Boolean(loginAction)} onClick={() => { loginPollId.current += 1; invalidateLoginStatus(); setLoginDialog(null); setCollectorMode("smart"); }}><Sparkles/><span><b>智能模式</b></span></button>
            <button type="button" className={collectorMode === "traditional" ? "active" : ""} aria-pressed={collectorMode === "traditional"} disabled={processing || Boolean(loginAction)} onClick={() => { loginPollId.current += 1; invalidateLoginStatus(); setLoginDialog(null); setCollectorMode("traditional"); }}><Link2/><span><b>传统模式</b></span></button>
          </div>
          <div className="data-login-actions">
            <button type="button" disabled={loginChecking || processing || Boolean(loginAction)} onClick={refreshPlatformLoginStatus}>{loginChecking ? <LoaderCircle className="data-spinner"/> : <RefreshCw/>}检测登录状态</button>
            <button type="button" className="danger" disabled={loginChecking || processing || Boolean(loginAction) || loginPlatform !== "douyin"} onClick={clearLoginAndRelogin}>{loginAction === "clearing" ? <LoaderCircle className="data-spinner"/> : <X/>}清除并重新登录</button>
          </div>
        </section>
      </div>
      <footer className="data-submit-bar video-generation-submit">
        <button className="video-generation-primary" ref={submitButtonRef} type="button" disabled={processing || Boolean(loginAction) || recognition.state !== "valid"} onClick={runExtraction}>
          {processing ? <LoaderCircle className="data-spinner" /> : <Zap />}
          {processing ? "正在采集" : recognition.state === "selection_required" ? "需先打开具体作品" : "开始采集"}
        </button>
      </footer>
    </section>

    <section className="data-result-panel">
      <header className="data-result-head">
        <div><h2>视频详情</h2><span>{status === "result" ? "已完成" : processing ? "处理中" : "等待任务"}</span></div>
        {status === "result" && result
          ? <VideoResultActions result={result} onDownload={downloadVideo} downloading={downloading} onDelete={requestDeleteSelectedRecord} deleting={deleting}/>
          : <small>只展示真实页面数据</small>}
      </header>
      <RecordRail
        records={records}
        selectedRecordId={selectedRecordId}
        loading={recordsLoading}
        onSelect={selectRecord}
      />
      <div className="data-result-surface">
        {saveOutcome && saveOutcome.mediaKey === (result?.downloadAsset?.localUrl || result?.localAsset?.localUrl) && <div className={`data-save-outcome${saveOutcome.error ? " is-error" : ""}`} role={saveOutcome.error ? "alert" : "status"} aria-live="polite">
          {saveOutcome.error ? <><AlertCircle aria-hidden="true"/><p>{saveOutcome.error}</p></> : <>
            <CheckCircle2 aria-hidden="true"/><div><b>视频已保存并校验</b><span title={saveOutcome.path}>{saveOutcome.path}</span></div>
            <button type="button" onClick={() => revealCollectedMedia(saveOutcome.path).catch(caught => notify?.(caught?.message || "无法打开保存位置"))}><ExternalLink aria-hidden="true"/>{window.desktopApp?.platform === "darwin" ? "在 Finder 中显示" : "打开文件位置"}</button>
          </>}
        </div>}
        {status === "idle" && <EmptyResult />}
        {processing && <ProgressResult status={status} platformLabel={(parsedTarget || recognition).platformLabel} />}
        {status === "error" && <ErrorResult error={error} retry={runExtraction} />}
        {status === "result" && result && <VideoResult result={result} />}
      </div>
    </section>

    <LoginDialog
      dialog={active ? loginDialog : null}
      onClose={dismissLoginDialog}
      onLogin={startLogin}
      onRetry={openVerification}
      onContinue={continueAfterLogin}
      onRefresh={refreshPlatformLoginStatus}
      checking={loginChecking}
    />
    <RecordDeleteDialog
      open={Boolean(deleteDialog)}
      type="collector_record"
      defaultDeleteLocalFiles
      recordId={deleteDialog?.recordId}
      title={deleteDialog?.title}
      onClose={() => !deleting && setDeleteDialog(null)}
      onConfirm={confirmDeleteSelectedRecord}
    />
    </section>}
  </section>;
}
