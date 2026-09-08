import { useEffect, useMemo, useRef, useState } from "react";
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
  FileVideo2,
  Heart,
  History,
  Info,
  Link2,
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
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  apiRequest,
  clearCollectorWebLogin,
  createClientId,
  getCollectorRecords,
  getCollectorWebLoginStatus,
  getAudioTranscriptionRun,
  getKnowledgeEntries,
  getVideoBreakdownRecords,
  deleteVideoBreakdownRecord,
  getProvider,
  parseCollectorUrl,
  resolveCollectorVideo,
  saveKnowledgeEntry,
  saveVideoBreakdownRecord,
  startCollectorWebLogin,
  streamApiRequest,
  updateKnowledgeEntryStatus,
  uploadBinary,
} from "./api.js";
import { CreditCostGroup } from "./credit-preview.jsx";
import { buildBreakdownInsights, normalizeBreakdownModelAnalysis } from "./video-breakdown-insights.js";
import { mergeAnalyzedSegments, normalizeTranscriptSegments } from "./video-breakdown-asr.js";

const SAMPLE_URL = "https://www.douyin.com/jingxuan?modal_id=7679096768084069641";

const PLATFORM_RULES = Object.freeze({
  "douyin.com": { platform: "douyin", label: "抖音", kind: "direct" },
  "www.douyin.com": { platform: "douyin", label: "抖音", kind: "direct" },
  "v.douyin.com": { platform: "douyin", label: "抖音", kind: "short" },
  "kuaishou.com": { platform: "kuaishou", label: "快手", kind: "direct" },
  "www.kuaishou.com": { platform: "kuaishou", label: "快手", kind: "direct" },
  "v.kuaishou.com": { platform: "kuaishou", label: "快手", kind: "short" },
  "xiaohongshu.com": { platform: "xiaohongshu", label: "小红书", kind: "direct" },
  "www.xiaohongshu.com": { platform: "xiaohongshu", label: "小红书", kind: "direct" },
  "xhslink.com": { platform: "xiaohongshu", label: "小红书", kind: "short" },
  "www.xhslink.com": { platform: "xiaohongshu", label: "小红书", kind: "short" },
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
    return { state: "invalid", message: "目前仅支持抖音、快手和小红书的公开作品链接" };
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
  const raw = String(value || "").trim();
  if (!raw) return "";
  const electronMedia = safeMediaUrl(raw, ["yingyan-media:"]);
  if (electronMedia) {
    // Older Electron records may still contain the custom protocol. A normal
    // web renderer cannot play that scheme, so resolve the same owner-checked
    // asset through the API; the desktop renderer keeps the protocol for its
    // native save dialog.
    if (typeof window === "undefined" || window.desktopApp?.collector) return electronMedia;
    const mediaId = /^yingyan-media:\/\/asset\/([a-f0-9]{64})\.(?:mp4|webm|mov)$/.exec(electronMedia)?.[1];
    return mediaId ? `/api/collector/media/${mediaId}` : "";
  }
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.origin !== window.location.origin) return "";
    if (!/^\/api\/collector\/media\/[a-f0-9]{64}$/.test(parsed.pathname)) return "";
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "";
  }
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
      <span><LockKeyhole /><b>校验登录</b><small>独立平台会话</small></span>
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
      <span><History />解析记录</span>
      <small>{loading ? "读取中" : `${records.length} 条`}</small>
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
                  <small>{item.author.nickname} · {formatDate(record.updatedAt, true)}</small>
                </span>
              </button>;
            })}
    </div>
  </section>;
}

function VideoResult({ result, onDownload, downloading }) {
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
    [Eye, "播放", statistics.playCount],
    [Heart, "点赞", statistics.likeCount],
    [MessageCircle, "评论", statistics.commentCount],
    [Bookmark, "收藏", statistics.collectCount],
    [Share2, "分享", statistics.shareCount],
  ];
  return <div className="data-video-result">
    <div className="data-media-stage">
      {hasVideo
        ? <video src={result.localAsset.localUrl} poster={result.coverUrl || undefined} controls preload="metadata" />
        : result.coverUrl
          ? <img src={result.coverUrl} alt={result.title ? `${result.title}封面` : "视频封面"} />
          : <div className="data-media-unavailable"><FileVideo2 /><b>已读取作品信息</b><small>平台未提供可在本机播放的媒体文件</small></div>}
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
        {socialMetrics.map(([Icon, label, value]) => <div key={label}><dt><Icon />{label}</dt><dd>{formatCount(value)}</dd></div>)}
      </dl>
      <dl className="data-result-metrics">
        <div><dt><Clock3 />视频时长</dt><dd>{formatDuration(result.durationMs)}</dd></div>
        <div><dt><Download />下载尺寸</dt><dd>{downloadDimensions}</dd></div>
        <div><dt><Link2 />内容 ID</dt><dd>{result.contentId || "—"}</dd></div>
      </dl>
      <div className="data-result-actions">
        <button type="button" className="primary" disabled={!downloadable || downloading} onClick={onDownload}>
          {downloading ? <LoaderCircle className="data-spinner" /> : <Download />}
          {downloading ? "正在保存" : "下载视频"}
        </button>
        {result.canonicalUrl && <button type="button" onClick={() => window.open(result.canonicalUrl, "_blank", "noopener,noreferrer")}><ExternalLink />查看原作品</button>}
      </div>
    </div>
  </div>;
}

function LoginDialog({ dialog, onClose, onLogin, onRetry }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const waiting = dialog?.mode === "opening";
  const desktopRequired = dialog?.mode === "desktop_required";
  const webQr = ["web_qr", "waiting_confirmation", "qr_expired"].includes(dialog?.mode);
  const webFlow = webQr || dialog?.transport === "web";
  const qrExpired = dialog?.mode === "qr_expired";
  const waitingConfirmation = dialog?.mode === "waiting_confirmation";
  const verification = dialog?.mode === "verification";
  const reauth = dialog?.mode === "reauth";
  useEffect(() => {
    if (!dialog) return undefined;
    const background = [...document.querySelectorAll(".sidebar, .page-header, .data-input-panel, .data-result-panel")];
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
  }, [dialog, waiting]);
  if (!dialog) return null;
  const title = desktopRequired
    ? "请在桌面版完成登录"
    : webQr
      ? qrExpired
        ? `${dialog.platformLabel}登录二维码已过期`
        : waitingConfirmation
          ? `请在${dialog.platformLabel} App 中确认登录`
          : `扫码登录${dialog.platformLabel}`
    : verification
      ? `需要完成${dialog.platformLabel}安全验证`
      : reauth
        ? `需要重新登录${dialog.platformLabel}`
      : webFlow
        ? `需要扫码登录${dialog.platformLabel}`
        : `需要先登录${dialog.platformLabel}`;
  return <div className="data-modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && !waiting && onClose()}>
    <section ref={dialogRef} className="data-login-dialog" role="dialog" aria-modal="true" aria-labelledby="data-login-title" tabIndex="-1">
      {!waiting && <button className="data-dialog-close" type="button" aria-label="关闭" onClick={onClose}><X /></button>}
      <div className={`data-dialog-icon ${verification ? "warning" : ""}`}>{desktopRequired ? <MonitorUp /> : verification ? <AlertCircle /> : <LockKeyhole />}</div>
      <h2 id="data-login-title">{title}</h2>
      {waiting ? <>
        <p>{webFlow ? "正在由后端建立隔离的平台会话并获取登录二维码。" : "登录窗口已经打开，请在那里完成扫码、账号登录或验证码。窗口关闭后会自动继续解析。"}</p>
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
      <footer>
        {!waiting && <button type="button" className="secondary" autoFocus={desktopRequired} onClick={onClose}>{desktopRequired ? "我知道了" : "暂不登录"}</button>}
        {!waiting && !desktopRequired && <button type="button" className="primary" autoFocus={!webQr} onClick={verification ? onRetry : onLogin}>
          {webFlow ? <RefreshCw /> : <ExternalLink />}{webQr ? "刷新二维码" : webFlow ? "获取登录二维码" : verification ? `打开${dialog.platformLabel}验证窗口` : reauth ? `打开${dialog.platformLabel}重新登录` : `前往${dialog.platformLabel}登录`}
        </button>}
      </footer>
    </section>
  </div>;
}

const BREAKDOWN_BEATS = [
  ["开场钩子", "用一句结果导向的表达抓住注意力", "钩子"],
  ["问题与场景", "先还原用户正在面对的具体场景", "场景"],
  ["产品证据", "用界面、数据或近景证明卖点", "证据"],
  ["功能拆解", "把核心功能拆成容易理解的动作", "卖点"],
  ["对比强化", "通过前后对比放大价值感", "对比"],
  ["案例结果", "展示实际结果与可复用的方法", "案例"],
  ["信任补充", "补充规则、细节或专业背书", "信任"],
  ["行动收口", "给出下一步行动与记忆点", "CTA"],
];

function localBreakdownSegments(durationSeconds) {
  // Keep the actual media duration for short clips.  The previous minimum of
  // eight seconds made a one-second upload render a timeline that extended
  // beyond the playable video.  We still use eight seconds only when metadata
  // is genuinely unavailable, and keep at least four editable beats inside
  // whatever duration the browser reported.
  const parsedDuration = Number(durationSeconds);
  const safeDuration = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 8;
  const count = breakdownSegmentCount(safeDuration);
  const slice = safeDuration / count;
  return BREAKDOWN_BEATS.slice(0, count).map(([title, summary, tag], index) => {
    const start = Math.min(safeDuration, Math.max(0, Math.round(index * slice * 1000) / 1000));
    const end = Math.min(safeDuration, Math.max(start, Math.round(Math.min(safeDuration, (index + 1) * slice) * 1000) / 1000));
    return {
      id: `beat-${index + 1}`,
      start,
      end,
      title,
      summary,
      purpose: index === 0 ? "建立观看理由" : index === count - 1 ? "引导继续行动" : "推进信息与说服",
      tag,
    };
  }).filter((segment) => segment.end > segment.start);
}

function breakdownSegmentCount(durationSeconds) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) return 1;
  // Keep at least four beats for ordinary clips, but never create zero-length
  // beats on a sub-second upload.  A quarter-second minimum gives the local
  // timeline enough room for a meaningful thumbnail and leaves short clips
  // with the greatest useful number of editable segments.
  const maxByMinimumLength = Math.max(1, Math.floor(duration / 0.25 + 1e-9));
  return Math.max(1, Math.min(BREAKDOWN_BEATS.length, Math.max(4, Math.ceil(duration / 9)), maxByMinimumLength));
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

function frameSignature(context, width, height) {
  const pixels = context.getImageData(0, 0, width, height).data;
  const values = [];
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 18));
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const offset = (y * width + x) * 4;
      values.push((pixels[offset] * .299 + pixels[offset + 1] * .587 + pixels[offset + 2] * .114) / 255);
    }
  }
  return values;
}

function frameDifference(previous = [], current = []) {
  if (!previous.length || previous.length !== current.length) return 1;
  return current.reduce((sum, value, index) => sum + Math.abs(value - previous[index]), 0) / current.length;
}

function nearestFrame(frames, time) {
  return frames.reduce((nearest, frame) => Math.abs(frame.time - time) < Math.abs(nearest.time - time) ? frame : nearest, frames[0]);
}

async function scanLocalVideo(video, durationSeconds, onProgress) {
  const duration = finiteVideoDuration(durationSeconds);
  const sampleCount = Math.min(44, Math.max(12, Math.ceil(duration / 12)));
  const frameWidth = 240;
  const frameHeight = Math.max(90, Math.round(frameWidth * (video.videoHeight || 9) / Math.max(1, video.videoWidth || 16)));
  const canvas = document.createElement("canvas");
  canvas.width = frameWidth;
  canvas.height = frameHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前环境无法读取视频画面");
  const wasPaused = video.paused;
  const originalTime = video.currentTime;
  video.pause();
  const frames = [];

  try {
    for (let index = 0; index < sampleCount; index += 1) {
      const tail = Math.min(0.08, Math.max(0.005, duration * 0.05));
      const time = sampleCount === 1 ? 0 : (duration - tail) * index / (sampleCount - 1);
      await waitForVideoSeek(video, time);
      context.drawImage(video, 0, 0, frameWidth, frameHeight);
      const signature = frameSignature(context, frameWidth, frameHeight);
      frames.push({
        time,
        difference: frameDifference(frames.at(-1)?.signature, signature),
        signature,
        thumbnail: canvas.toDataURL("image/jpeg", .66),
      });
      onProgress?.(Math.round((index + 1) / sampleCount * 100));
    }
  } finally {
    await waitForVideoSeek(video, originalTime).catch(() => {});
    if (!wasPaused) video.play().catch(() => {});
  }

  const segmentCount = breakdownSegmentCount(duration);
  const minimumGap = Math.max(2, duration / segmentCount * .42);
  const selectedCuts = [];
  const candidates = frames.slice(1, -1).sort((a, b) => b.difference - a.difference);
  for (const candidate of candidates) {
    if (selectedCuts.length >= segmentCount - 1) break;
    if (selectedCuts.every((time) => Math.abs(time - candidate.time) >= minimumGap)) selectedCuts.push(candidate.time);
  }
  for (let index = 1; selectedCuts.length < segmentCount - 1 && index < segmentCount; index += 1) {
    const time = duration * index / segmentCount;
    if (selectedCuts.every((value) => Math.abs(value - time) >= minimumGap * .65)) selectedCuts.push(time);
  }
  const boundaries = [0, ...selectedCuts
    .filter((value) => Number.isFinite(value) && value > 0 && value < duration)
    .sort((a, b) => a - b)
    .filter((value, index, values) => index === 0 || value - values[index - 1] > 0.001), duration];
  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1];
    const roundedStart = Math.max(0, Math.min(duration, Math.round(start * 1000) / 1000));
    const roundedEnd = Math.max(roundedStart, Math.min(duration, Math.round(end * 1000) / 1000));
    if (!(roundedEnd > roundedStart)) return null;
    const [title, summary, tag] = BREAKDOWN_BEATS[index] || [`镜头段 ${index + 1}`, "根据关键帧补充画面与文案摘要", "镜头"];
    const frame = nearestFrame(frames, start + (end - start) * .35);
    return {
      // The index is the stable identity; timestamp-derived IDs can collide
      // after millisecond rounding on very short clips.
      id: `beat-${index + 1}-${Math.round(roundedStart * 1000)}`,
      start: roundedStart,
      end: roundedEnd,
      title,
      summary,
      purpose: index === 0 ? "建立观看理由" : index === boundaries.length - 2 ? "引导继续行动" : "推进信息与说服",
      tag,
      thumbnail: frame?.thumbnail || "",
      visualDifference: frame?.difference || 0,
    };
  }).filter(Boolean);
}

function segmentTranscript(transcriptText, speechSegments, visualSegments, durationSeconds = 0) {
  const speech = normalizeTranscriptSegments(speechSegments, durationSeconds);
  if (speech.length) return visualSegments.map((segment) => {
    const text = speech.filter((item) => {
      const start = Number(item.start);
      const end = Number(item.end);
      return Number.isFinite(start) && Number.isFinite(end) && end > segment.start && start < segment.end;
    }).map((item) => String(item.text || "").trim()).filter(Boolean).join("");
    return { ...segment, summary: text || segment.summary };
  });
  const sentences = String(transcriptText || "").split(/(?<=[。！？!?])|\n+/u).map((item) => item.trim()).filter(Boolean);
  if (!sentences.length) return visualSegments;
  return visualSegments.map((segment, index) => {
    const start = Math.floor(index * sentences.length / visualSegments.length);
    const end = Math.max(start + 1, Math.floor((index + 1) * sentences.length / visualSegments.length));
    return { ...segment, summary: sentences.slice(start, end).join("") || segment.summary };
  });
}

function parseBreakdownJson(value) {
  const source = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(source); } catch {
    const match = source.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch { return null; }
  }
}

function breakdownClock(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = String(Math.floor(value % 60)).padStart(2, "0");
  return `${minutes}:${rest}`;
}

function breakdownInsightLines(value, fallback = "待人工补充") {
  const values = Array.isArray(value) ? value : String(value || "").split(/\n+/u);
  const lines = values.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12);
  return lines.length ? lines : [fallback];
}

function breakdownInsightPercent(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${Math.max(0, Math.min(100, parsed)).toFixed(1)}%` : "待校准";
}

function breakdownInsightDuration(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? `${parsed.toFixed(1)} 秒` : "待校准";
}

const BREAKDOWN_RECORDS_STORAGE_KEY = "yingyan.video-breakdown.records";
const BREAKDOWN_KNOWLEDGE_STORAGE_KEY = "yingyan.video-breakdown.knowledge";
const BREAKDOWN_MEDIA_DB_NAME = "yingyan-video-breakdown-media";
const BREAKDOWN_MEDIA_STORE_NAME = "videos";

function scopedBreakdownKey(base, ownerId) {
  // Local snapshots are not an authentication boundary. Namespacing them by
  // the server-selected identity prevents a second identity on the same
  // browser from seeing or migrating the previous user's history.
  const safeOwner = String(ownerId || "unbound").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return `${base}:${safeOwner}`;
}

function scopedBreakdownMediaKey(stableKey, ownerId) {
  return `${String(ownerId || "unbound").slice(0, 120)}:${String(stableKey || "").slice(0, 700)}`;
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
    const request = indexedDB.open(BREAKDOWN_MEDIA_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BREAKDOWN_MEDIA_STORE_NAME)) request.result.createObjectStore(BREAKDOWN_MEDIA_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本地视频缓存"));
  });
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

function breakdownRecordTimestamp(record) {
  const timestamp = Date.parse(record?.updatedAt || record?.createdAt || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function mergeBreakdownThumbnails(records, localRecords) {
  const serverRecords = Array.isArray(records) ? records.filter(Boolean) : [];
  const localItems = Array.isArray(localRecords) ? localRecords.filter(Boolean) : [];
  const grouped = new Map();
  // Keep one record per stable key. The newest snapshot is the source of
  // editable fields; the older snapshot is still used to fill missing media,
  // facts and the durable server id. This prevents a stale server response
  // from silently erasing a just-edited local title/tag/review decision.
  [...serverRecords, ...localItems].forEach((item) => {
    const key = breakdownRecordKey(item);
    if (!key) return;
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, { key, server: serverRecords.includes(item) ? item : null, local: localItems.includes(item) ? item : null });
      return;
    }
    if (serverRecords.includes(item)) current.server = item;
    if (localItems.includes(item)) current.local = item;
  });
  return [...grouped.values()].map(({ key, server, local }) => {
    if (!server) return { ...local, stableKey: local.stableKey || key };
    if (!local) return { ...server, stableKey: server.stableKey || key };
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
      stableKey: server.stableKey || local.stableKey || key,
      // The server id is the durable identity even when the local snapshot is
      // newer or originated in an older prototype.
      id: server.id || primary.id || secondary.id,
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
  if (stableKey) return `video:${stableKey}`;
  const sourceRecordId = String(entry?.sourceRecordId || metadata.sourceRecordId || "").trim();
  return sourceRecordId ? `record:${sourceRecordId}` : `id:${entry?.id || fallbackIndex}`;
}

function normalizeKnowledgeEntries(entries, sourceRecords = []) {
  if (!Array.isArray(entries)) return [];
  // Older builds could create one local draft and one explicit "保存整片
  // 方法" entry for the same source video. Collapse those snapshots for the
  // view while retaining the newest fields and merging metadata; this is a
  // display normalization only and never deletes the server/local records.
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

function transcriptSourceLabel(source) {
  if (source === "asr") return "真实语音识别结果";
  if (source === "local") return "本地预览（未转写）";
  if (source === "unknown") return "历史记录 · 来源未标记";
  return "等待口播识别";
}

function breakdownErrorMessage(error, fallback = "拆解失败，请稍后重试") {
  const status = Number(error?.status || error?.payload?.status || 0);
  const message = String(error?.message || "");
  if (status === 429 || /429|too many requests|请求过于频繁|rate.?limit/i.test(message)) {
    return "服务暂时繁忙（429），本次没有自动重复提交；请稍后手动重试 AI 深度解析。";
  }
  return message || fallback;
}

function VideoBreakdown({ notify, currentUser }) {
  const ownerKey = String(currentUser?.id || "unbound");
  const BREAKDOWN_RECORDS_STORAGE_KEY = scopedBreakdownKey("yingyan.video-breakdown.records", currentUser?.id);
  const BREAKDOWN_KNOWLEDGE_STORAGE_KEY = scopedBreakdownKey("yingyan.video-breakdown.knowledge", currentUser?.id);
  const mediaKey = (stableKey) => scopedBreakdownMediaKey(stableKey, currentUser?.id);
  const [file, setFile] = useState(null);
  const [source, setSource] = useState("");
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
  const [knowledge, setKnowledge] = useState(() => normalizeKnowledgeEntries(
    readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY),
    readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY),
  ));
  const [persistenceState, setPersistenceState] = useState("loading");
  const [deletingRecord, setDeletingRecord] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expandedSegmentIds, setExpandedSegmentIds] = useState(() => new Set());
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const appliedRunRef = useRef("");
  const fileRef = useRef(file);
  const fileKeyRef = useRef("");
  const sourceRef = useRef(source);
  const metadataKeyRef = useRef("");
  const scanTokenRef = useRef(0);
  const restoreTokenRef = useRef(0);
  // Every upload/history selection starts a new analysis generation. Async
  // ASR and summary work may finish later, but must never write into the new
  // video selected by the employee.
  const analysisTokenRef = useRef(0);
  const persistTimerRef = useRef(null);
  const pendingPersistRef = useRef(null);
  // Serialize durable writes so an older response cannot arrive after a
  // newer edit and replace it in the server/local history snapshot.
  const persistQueueRef = useRef(Promise.resolve());
  const asrPollStateRef = useRef({ id: "", failures: 0 });
  // Keep the first submission time stable across queued/running state changes;
  // otherwise each poll effect re-mount would silently extend the 20-minute
  // safety window.
  const asrStartedAtRef = useRef({ id: "", startedAt: 0 });
  const historyRef = useRef(history);
  const knowledgeRef = useRef(knowledge);
  const factsRef = useRef(facts);
  const segmentsRef = useRef(segments);
  const transcriptRef = useRef(transcript);
  const transcriptSegmentsRef = useRef(transcriptSegments);
  const transcriptSourceRef = useRef(transcriptSource);
  const ownerKeyRef = useRef(ownerKey);
  const loadedOwnerKeyRef = useRef(null);
  // Incremented for every employee edit to a segment or its review signals.
  // ASR text analysis is asynchronous; this lets the completion callback
  // merge only fields that have not been edited since the callback started.
  const segmentEditRevisionRef = useRef(0);

  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { knowledgeRef.current = knowledge; }, [knowledge]);
  useEffect(() => { factsRef.current = facts; }, [facts]);
  useEffect(() => { segmentsRef.current = segments; }, [segments]);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);
  useEffect(() => { transcriptSegmentsRef.current = transcriptSegments; }, [transcriptSegments]);
  useEffect(() => { transcriptSourceRef.current = transcriptSource; }, [transcriptSource]);
  useEffect(() => { sourceRef.current = source; }, [source]);
  ownerKeyRef.current = ownerKey;

  function markBreakdownLifecycle(record, lifecycle, analysisToken) {
    if (!record || analysisToken !== analysisTokenRef.current || ownerKeyRef.current !== ownerKey) return null;
    const current = historyRef.current.find((item) => item.id === record.id || item.stableKey === record.stableKey) || record;
    const nextRecord = { ...current, ...lifecycle, updatedAt: new Date().toISOString() };
    const next = [nextRecord, ...historyRef.current.filter((item) => item.id !== nextRecord.id && item.stableKey !== nextRecord.stableKey)].slice(0, 100);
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
    const cached = await readCachedBreakdownVideo(mediaKey(record.stableKey));
    if (!cached || restoreToken !== restoreTokenRef.current) return false;
    const nextSource = URL.createObjectURL(cached);
    fileRef.current = cached;
    fileKeyRef.current = desiredKey;
    metadataKeyRef.current = desiredKey;
    setFile(cached);
    sourceRef.current = nextSource;
    setSource(nextSource);
    return true;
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
  useEffect(() => () => {
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    const pending = pendingPersistRef.current;
    pendingPersistRef.current = null;
    if (pending) void persistRecord(pending, { quiet: true, select: false });
  }, []);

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

  // Load durable records after auth bootstrap. Older prototypes wrote these
  // collections to localStorage, so migrate any records that are not present
  // on the server and keep a local fallback when the API is unavailable.
  useEffect(() => {
    let active = true;
    const ownerChanged = loadedOwnerKeyRef.current != null && loadedOwnerKeyRef.current !== ownerKey;
    loadedOwnerKeyRef.current = ownerKey;
    if (ownerChanged) {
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
      setSelectedHistoryId(null);
      setAnalysisStage("idle");
      setAnalysisError("");
      setExpandedSegmentIds(new Set());
      segmentEditRevisionRef.current += 1;
    }
    const localRecords = readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY);
    const localKnowledge = normalizeKnowledgeEntries(readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY), localRecords);
    if (ownerChanged) {
      // Repoint refs synchronously as soon as the identity changes. React
      // state effects run after paint; without this guard an in-flight
      // restore/migration callback could briefly merge the previous user's
      // records into the new identity's snapshot.
      historyRef.current = localRecords;
      knowledgeRef.current = localKnowledge;
    }
    (async () => {
      try {
        const [recordPayload, knowledgePayload] = await Promise.all([
          getVideoBreakdownRecords(100),
          getKnowledgeEntries({ limit: 200 }),
        ]);
        if (!active) return;
        let serverRecords = Array.isArray(recordPayload?.records) ? recordPayload.records : [];
        let serverKnowledge = Array.isArray(knowledgePayload?.entries)
          ? normalizeKnowledgeEntries(knowledgePayload.entries, [...serverRecords, ...localRecords])
          : [];
        let migrationRateLimited = false;

        // Migrate device-local records once. The stable key makes retries
        // idempotent. Also push a newer local snapshot back to the server;
        // otherwise an offline title/tag/review edit would appear locally but
        // remain stale on the next device.
        const serverByRecordKey = new Map(serverRecords.map((item) => [item?.stableKey, item]));
        const recordsToSync = localRecords.filter((item) => {
          if (!item?.stableKey) return false;
          const remote = serverByRecordKey.get(item.stableKey);
          return !remote || breakdownRecordTimestamp(item) > breakdownRecordTimestamp(remote);
        });
        if (recordsToSync.length) {
          const migration = await migrateBreakdownItems(
            recordsToSync,
            async (item) => (await saveVideoBreakdownRecord(breakdownRecordPayload(item)))?.record || null,
            50,
          );
          migrationRateLimited ||= migration.rateLimited;
          const syncedKeys = new Set(migration.items.map((item) => item?.stableKey));
          serverRecords = [...migration.items, ...serverRecords.filter((item) => !syncedKeys.has(item?.stableKey))];
        }

        // Knowledge entries follow the same timestamp rule. This is
        // particularly important for approval/reconsider decisions made while
        // the API is unavailable.
        const serverKnowledgeById = new Map(serverKnowledge.map((item) => [item?.id, item]));
        const knowledgeToSync = localKnowledge.filter((item) => {
          if (!item?.id) return false;
          const remote = serverKnowledgeById.get(item.id);
          return !remote || knowledgeEntryTimestamp(item) > knowledgeEntryTimestamp(remote);
        });
        if (knowledgeToSync.length) {
          const migration = await migrateBreakdownItems(
            knowledgeToSync,
            async (item) => (await saveKnowledgeEntry({
              ...item,
              sourceRecordId: item.sourceRecordId || serverRecords.find((record) => record.stableKey === item.stableKey)?.id || null,
            }))?.entry || null,
            100,
          );
          migrationRateLimited ||= migration.rateLimited;
          const syncedIds = new Set(migration.items.map((item) => item?.id));
          serverKnowledge = [...migration.items, ...serverKnowledge.filter((item) => !syncedIds.has(item?.id))];
        }

        const mergedRecords = mergeBreakdownThumbnails(serverRecords, localRecords)
          .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
          .slice(0, 100);
        const mergedKnowledge = normalizeKnowledgeEntries(
          mergeKnowledgeEntries(serverKnowledge, localKnowledge).slice(0, 200),
          mergedRecords,
        );
        historyRef.current = mergedRecords;
        knowledgeRef.current = mergedKnowledge;
        setHistory(mergedRecords);
        setKnowledge(mergedKnowledge);
        if (!fileRef.current && mergedRecords[0]) {
          const latest = mergedRecords[0];
          analysisTokenRef.current += 1;
          setAsrRun(null);
          const latestFacts = latest.facts || null;
          const latestSegments = latest.segments || [];
          const latestTranscript = latest.transcript || "";
          const latestTimeline = normalizeTranscriptSegments(
            latest.transcriptSegments || latest.facts?.transcriptSegments || [],
            latest.facts?.duration,
          );
          const latestTranscriptSource = latest.facts?.transcriptSource || (latest.transcript ? "unknown" : "none");
          factsRef.current = latestFacts;
          segmentsRef.current = latestSegments;
          transcriptRef.current = latestTranscript;
          transcriptSegmentsRef.current = latestTimeline;
          transcriptSourceRef.current = latestTranscriptSource;
          setFacts(latestFacts);
          setSegments(latestSegments);
          setTranscript(latestTranscript);
          setTranscriptSegments(latestTimeline);
          setTranscriptSource(latestTranscriptSource);
          setSelectedHistoryId(latest.id);
          setAnalysisStage(breakdownRecordStage(latest));
          metadataKeyRef.current = latest.stableKey || "";
          const restoreAnalysisToken = analysisTokenRef.current;
          void restorePendingAsr(latest, restoreAnalysisToken);
          if (!BREAKDOWN_PENDING_STAGES.has(breakdownRecordStage(latest)) || !latest.asrRunId) void restoreCachedVideo(latest);
        }
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, mergeBreakdownThumbnails(mergedRecords, localRecords));
        writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, mergedKnowledge);
        setPersistenceState(migrationRateLimited ? "degraded" : "server");
      } catch {
        if (!active) return;
        setPersistenceState("local");
        // Keep the already-loaded local snapshot visible. This is a fallback,
        // not the authoritative path when the backend is available.
        historyRef.current = localRecords;
        knowledgeRef.current = localKnowledge;
        setHistory(localRecords);
        setKnowledge(localKnowledge);
        if (!fileRef.current && localRecords[0]) {
          const latest = localRecords[0];
          analysisTokenRef.current += 1;
          setAsrRun(null);
          const latestFacts = latest.facts || null;
          const latestSegments = latest.segments || [];
          const latestTranscript = latest.transcript || "";
          const latestTimeline = normalizeTranscriptSegments(
            latest.transcriptSegments || latest.facts?.transcriptSegments || [],
            latest.facts?.duration,
          );
          const latestTranscriptSource = latest.facts?.transcriptSource || (latest.transcript ? "unknown" : "none");
          factsRef.current = latestFacts;
          segmentsRef.current = latestSegments;
          transcriptRef.current = latestTranscript;
          transcriptSegmentsRef.current = latestTimeline;
          transcriptSourceRef.current = latestTranscriptSource;
          setFacts(latestFacts);
          setSegments(latestSegments);
          setTranscript(latestTranscript);
          setTranscriptSegments(latestTimeline);
          setTranscriptSource(latestTranscriptSource);
          setSelectedHistoryId(latest.id);
          setAnalysisStage(breakdownRecordStage(latest));
          metadataKeyRef.current = latest.stableKey || "";
          const restoreAnalysisToken = analysisTokenRef.current;
          void restorePendingAsr(latest, restoreAnalysisToken);
          if (!BREAKDOWN_PENDING_STAGES.has(breakdownRecordStage(latest)) || !latest.asrRunId) void restoreCachedVideo(latest);
        }
      }
    })();
    return () => { active = false; };
  }, [BREAKDOWN_RECORDS_STORAGE_KEY, BREAKDOWN_KNOWLEDGE_STORAGE_KEY, ownerKey]);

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
            null,
            transcriptSourceRef.current || "none",
            factsRef.current,
            analysisToken,
            transcriptSegmentsRef.current,
            { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: "ASR_POLL_TIMEOUT", analysisErrorMessage: message, asrRunId: asrRun.id },
          );
          return;
        }
        const result = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(asrRun.id)}/refresh`, { method: "POST", timeoutMs: 20_000 });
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
            null,
            "asr",
            factsRef.current,
            analysisToken,
            normalizedTimeline,
            { analysisStage: "analyzing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: result.run.id || asrRun.id },
          );
        } else if (result.run?.taskStatus === "failed" || ["canceled", "cancelled", "unknown"].includes(String(result.run?.taskStatus || "").toLowerCase())) {
          const message = result.run.errorMessage || "语音识别任务未完成";
          setAnalysisStage("failed");
          setAnalysisError(message);
          void persistAnalysisRecord(
            segmentsRef.current,
            transcriptRef.current,
            null,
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
          null,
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
    if (!nextFile) return;
    if (!nextFile.type.startsWith("video/")) { notify?.("请上传 MP4、MOV 或其他视频文件"); return; }
    if (nextFile.size > 500 * 1024 * 1024) { notify?.("拆解视频不能超过 500MB"); return; }
    // Do not discard the last debounced edit when the employee replaces the
    // source file. The write is serialized in the background and the new
    // generation gets its own token below.
    flushQueuedPersistence();
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    pendingPersistRef.current = null;
    analysisTokenRef.current += 1;
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    const nextSource = URL.createObjectURL(nextFile);
    const stableKey = breakdownStableKey(nextFile);
    setFile(nextFile);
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
    asrStartedAtRef.current = { id: "", startedAt: 0 };
    setAsrRun(null);
    setAnalysisStage("idle");
    setAnalysisError("");
    setScanProgress(0);
    setSelectedHistoryId(null);
    setExpandedSegmentIds(new Set());
    segmentEditRevisionRef.current += 1;
    appliedRunRef.current = "";
    void cacheBreakdownVideo(mediaKey(stableKey), nextFile);
  }

  async function readMetadata() {
    const video = videoRef.current;
    const currentFile = fileRef.current;
    if (!video || !currentFile || !Number.isFinite(video.duration)) return;
    const stableKey = `${currentFile.name}:${currentFile.size}:${currentFile.lastModified}`;
    if (metadataKeyRef.current === stableKey) return;
    metadataKeyRef.current = stableKey;
    const duration = finiteVideoDuration(video.duration);
    const nextFacts = { duration, width: video.videoWidth, height: video.videoHeight, size: currentFile.size, analysis: "等待 AI 深度解析" };
    factsRef.current = nextFacts;
    setFacts(nextFacts);
    setScanProgress(0);
    notify?.("视频已上传，点击“AI 深度解析”后才会识别口播、切分镜头并提取关键帧");
  }

  function persistRecord(record, { quiet = false, select = true, analysisToken = null } = {}) {
    if (!record) return Promise.resolve(null);
    const recordOwnerKey = ownerKey;
    const operation = async () => {
      if (ownerKeyRef.current !== recordOwnerKey) return null;
      const localRecord = { ...record, updatedAt: record.updatedAt || new Date().toISOString() };
      const payload = breakdownRecordPayload(localRecord);
      try {
        const response = await saveVideoBreakdownRecord(payload);
        // A model completion write can be in flight while the employee edits
        // a segment.  Prefer the newest local snapshot for editable fields;
        // otherwise the older network response would briefly (or permanently
        // on tab close) restore the stale title/summary.  The durable server
        // id and stable key still win when a legacy client supplied a local
        // id that the server had to replace.
        const currentLocal = historyRef.current.find((item) => item.id === localRecord.id || item.stableKey === localRecord.stableKey);
        const localSnapshot = currentLocal && breakdownRecordTimestamp(currentLocal) >= breakdownRecordTimestamp(localRecord)
          ? currentLocal
          : localRecord;
        const serverRecord = response?.record || null;
        let persisted = localSnapshot;
        if (serverRecord) {
          const localIsNewer = breakdownRecordTimestamp(localSnapshot) >= breakdownRecordTimestamp(serverRecord);
          persisted = localIsNewer
            ? { ...serverRecord, ...localSnapshot }
            : { ...localSnapshot, ...serverRecord };
          persisted = {
            ...persisted,
            id: serverRecord.id || localSnapshot.id,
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
          && (analysisToken == null || analysisToken === analysisTokenRef.current);
        if (!tokenStillCurrent) return persisted;
        const next = [persisted, ...historyRef.current.filter((item) => item.id !== persisted.id && item.stableKey !== persisted.stableKey)].slice(0, 100);
        historyRef.current = next;
        setHistory(next);
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
        if (select && tokenStillCurrent) setSelectedHistoryId(persisted.id);
        setPersistenceState("server");
        return persisted;
      } catch (error) {
        setPersistenceState((current) => current === "server" ? "degraded" : current);
        if (!quiet) notify?.(`拆解结果已保存在本机，但云端记录暂时不可用：${breakdownErrorMessage(error, "请求失败")}`);
        return null;
      }
    };
    // Promise chaining gives us a tiny per-component write queue. It avoids
    // concurrent POST responses applying an older snapshot after a newer edit.
    const queued = persistQueueRef.current.then(operation, operation);
    persistQueueRef.current = queued.catch(() => null);
    return queued;
  }

  function queuePersistRecord(record) {
    if (!record) return;
    pendingPersistRef.current = record;
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      const pending = pendingPersistRef.current;
      pendingPersistRef.current = null;
      if (pending) void persistRecord(pending, { quiet: true, select: false });
    }, 450);
  }

  function flushQueuedPersistence() {
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    const pending = pendingPersistRef.current;
    pendingPersistRef.current = null;
    if (pending) void persistRecord(pending, { quiet: true, select: false });
  }

  function buildCurrentBreakdownInsights(nextSegments = segmentsRef.current, baseFacts = factsRef.current) {
    const currentFile = fileRef.current;
    const selected = historyRef.current.find((record) => record.id === selectedHistoryId);
    return buildBreakdownInsights({
      sourceName: currentFile?.name || selected?.sourceName || "",
      facts: baseFacts || {},
      segments: nextSegments,
      transcript: transcriptRef.current,
      transcriptSource: transcriptSourceRef.current,
      previousInsights: baseFacts?.breakdownInsights,
    });
  }

  function updateSegment(id, key, value) {
    const nextSegments = segmentsRef.current.map((item) => item.id === id ? { ...item, [key]: value } : item);
    segmentEditRevisionRef.current += 1;
    segmentsRef.current = nextSegments;
    setSegments(nextSegments);
    const currentFacts = factsRef.current;
    const nextFacts = currentFacts
      ? {
          ...currentFacts,
          breakdownInsights: buildCurrentBreakdownInsights(nextSegments, currentFacts),
        }
      : currentFacts;
    factsRef.current = nextFacts;
    if (nextFacts) setFacts(nextFacts);
    // Keep the local snapshot immediate, but debounce the server write so a
    // curator typing a sentence does not produce one request per character.
    if (selectedHistoryId) {
      const nextRecords = historyRef.current.map((record) => record.id === selectedHistoryId
        ? { ...record, facts: nextFacts || record.facts, segments: nextSegments, updatedAt: new Date().toISOString() }
        : record);
      historyRef.current = nextRecords;
      setHistory(nextRecords);
      writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, nextRecords);
      const changed = nextRecords.find((record) => record.id === selectedHistoryId);
      if (changed) queuePersistRecord(changed);
    }
  }

  function updateSegmentSignal(id, field, value) {
    segmentEditRevisionRef.current += 1;
    const currentFacts = factsRef.current || facts;
    const baseInsights = currentFacts?.breakdownInsights || buildCurrentBreakdownInsights();
    const currentSignal = baseInsights?.segmentSignals?.[id] || {};
    const nextSignal = { ...currentSignal };
    if (field.startsWith("labels.")) {
      const labelKey = field.slice("labels.".length);
      nextSignal.labels = { ...(currentSignal.labels || {}), [labelKey]: value };
    } else {
      nextSignal[field] = value;
    }
    const nextInsights = {
      ...baseInsights,
      generatedAt: new Date().toISOString(),
      segmentSignals: { ...(baseInsights.segmentSignals || {}), [id]: nextSignal },
    };
    const nextFacts = { ...(currentFacts || {}), breakdownInsights: nextInsights };
    factsRef.current = nextFacts;
    setFacts(nextFacts);
    if (!selectedHistoryId) return;
    const nextRecords = historyRef.current.map((record) => record.id === selectedHistoryId
      ? { ...record, facts: nextFacts, updatedAt: new Date().toISOString() }
      : record);
    historyRef.current = nextRecords;
    setHistory(nextRecords);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, nextRecords);
    const changed = nextRecords.find((record) => record.id === selectedHistoryId);
    if (changed) queuePersistRecord(changed);
  }

  function toggleSegmentDetails(id) {
    setExpandedSegmentIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function seekSegment(segment) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(Number(segment?.start))) return;
    video.currentTime = Math.max(0, Number(segment.start));
    video.play().catch(() => {});
  }

  async function saveInsightKnowledge() {
    const currentFile = fileRef.current;
    const draft = facts?.breakdownInsights?.knowledgeDraft || {};
    const sourceRecord = historyRef.current.find((record) => record.id === selectedHistoryId);
    const entry = normalizeKnowledgeEntry({
      id: `breakdown-${sourceRecord?.stableKey || currentFile?.name || "record"}`.slice(0, 180),
      sourceRecordId: sourceRecord?.id || null,
      sourceName: currentFile?.name || sourceRecord?.sourceName || "本地视频",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      title: draft.title || `可复用视频方法 · ${segments.length} 段`,
      summary: draft.summary || insightOverview.coreKernel || "待人工补充拆解总结",
      purpose: draft.reuseConditions || draft.reuseRule || "仅复用人工审核通过的镜头与规则",
      reuseMethod: draft.reuseConditions || draft.reuseRule || "先保留结构和证据关系，再替换主体素材",
      overallLogic: draft.overallLogic || draft.logicPattern || insightOverview.coreKernel || "",
      audience: draft.audience || draft.targetAudience || "",
      reuseConditions: draft.reuseConditions || draft.reuseRule || "",
      hookPattern: draft.hookPattern || insightOverview.hook || "",
      structurePattern: draft.structurePattern || insightOverview.coreKernel || "",
      stylePattern: draft.stylePattern || insightOverview.emotionalDriver || "",
      contentRoute: draft.contentRoute || draft.applicability || "",
      targetSubject: draft.audience || "短视频运营团队",
      domain: draft.domain || "短视频运营",
      tag: "整片方法",
      status: "review",
      metadata: {
        scope: "video",
        knowledgeType: "video_method",
        ...(draft || {}),
        overallLogic: draft.overallLogic || draft.logicPattern || insightOverview.coreKernel || "",
        audience: draft.audience || draft.targetAudience || "",
        reuseConditions: draft.reuseConditions || draft.reuseRule || "",
        hookPattern: draft.hookPattern || insightOverview.hook || "",
        structurePattern: draft.structurePattern || insightOverview.coreKernel || "",
        stylePattern: draft.stylePattern || insightOverview.emotionalDriver || "",
        contentRoute: draft.contentRoute || draft.applicability || "",
        reviewSummary,
        materialChecklist,
        sourceStableKey: sourceRecord?.stableKey || breakdownStableKey(currentFile),
        sourceDuration: finitePositiveNumber(sourceRecord?.facts?.duration),
      },
    }, sourceRecord?.facts?.duration);
    await upsertKnowledge(entry, sourceRecord?.id || null);
    notify?.("整片拆解方法已保存到知识沉淀");
  }

  function upsertKnowledgeLocal(entry, sourceRecordId = null) {
    const normalized = normalizeKnowledgeEntry(
      { ...entry, sourceRecordId: entry?.sourceRecordId || sourceRecordId || null },
      resolveKnowledgeSourceDuration(entry, historyRef.current),
    );
    const next = [normalized, ...knowledgeRef.current.filter((item) => item.id !== normalized.id)].slice(0, 200);
    knowledgeRef.current = next;
    setKnowledge(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    return normalized;
  }

  async function upsertKnowledge(entry, sourceRecordId = null) {
    const normalized = upsertKnowledgeLocal(entry, sourceRecordId);
    try {
      const response = await saveKnowledgeEntry(normalized);
      const persisted = normalizeKnowledgeEntry(response?.entry || normalized, resolveKnowledgeSourceDuration(response?.entry || normalized, historyRef.current));
      const synced = [persisted, ...knowledgeRef.current.filter((item) => item.id !== normalized.id && item.id !== persisted.id)].slice(0, 200);
      knowledgeRef.current = synced;
      setKnowledge(synced);
      writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, synced);
      setPersistenceState("server");
      return persisted;
    } catch (error) {
      setPersistenceState((current) => current === "server" ? "degraded" : current);
      notify?.(`知识条目已保存在本机，云端同步失败：${breakdownErrorMessage(error, "请求失败")}`);
      return normalized;
    }
  }

  async function updateKnowledgeStatus(id, status) {
    const now = new Date().toISOString();
    const next = knowledgeRef.current.map((item) => item.id === id ? { ...item, status, reviewedAt: now, updatedAt: now } : item);
    knowledgeRef.current = next;
    setKnowledge(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const response = await updateKnowledgeEntryStatus(id, status);
      if (response?.entry) {
        const persisted = normalizeKnowledgeEntry(response.entry, resolveKnowledgeSourceDuration(response.entry, historyRef.current));
        const synced = knowledgeRef.current.map((item) => item.id === id ? persisted : item);
        knowledgeRef.current = synced;
        setKnowledge(synced);
        writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, synced);
      }
      setPersistenceState("server");
    } catch (error) {
      setPersistenceState((current) => current === "server" ? "degraded" : current);
      notify?.(`状态已在本机更新，云端同步失败：${breakdownErrorMessage(error, "请求失败")}`);
    }
    notify?.(status === "approved" ? "已标记为通过" : status === "reconsider" ? "已标记为复议" : "已标记为不符合");
  }

  async function persistAnalysisRecord(nextSegments, nextTranscript, _nextKnowledge, nextTranscriptSource = "none", factsOverride = null, analysisToken = analysisTokenRef.current, transcriptSegmentsOverride = null, lifecycle = {}, modelInsightsOverride = undefined) {
    const recordFacts = factsOverride || factsRef.current || facts;
    const currentFile = fileRef.current;
    if (!currentFile || !recordFacts) return;
    if (analysisToken !== analysisTokenRef.current) return null;
    const stableKey = breakdownStableKey(currentFile);
    const existing = historyRef.current.find((item) => item.stableKey === stableKey);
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
      // Keep the local pass honest and reusable: this is an editable
      // structure scaffold, not a claim that the browser performed ASR.
      breakdownInsights: buildBreakdownInsights({
        sourceName: currentFile.name,
        facts: recordFacts,
        segments: nextSegments,
        transcript: nextTranscript,
        transcriptSource: nextTranscriptSource,
        previousInsights: existing?.facts?.breakdownInsights || recordFacts?.breakdownInsights,
        modelInsights: modelInsightsOverride,
      }),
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
      // Analysis only produces an editable `knowledgeDraft` inside
      // breakdownInsights; it never auto-writes a knowledge entry during a
      // local/ASR pass.
      knowledgeId: existing?.knowledgeId || null,
    };
    const next = [record, ...historyRef.current.filter((item) => item.id !== record.id && item.stableKey !== stableKey)].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
    if (analysisToken === analysisTokenRef.current) setSelectedHistoryId(record.id);
    const persisted = await persistRecord(record, { quiet: true, analysisToken });
    return persisted || record;
  }

  function openHistory(record) {
    if (!record) return;
    flushQueuedPersistence();
    segmentEditRevisionRef.current += 1;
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
    setFacts(nextFacts);
    setSegments(nextSegments);
    setTranscript(nextTranscript);
    setTranscriptSegments(nextTimeline);
    setTranscriptSource(nextTranscriptSource);
    setSelectedHistoryId(record.id);
    setExpandedSegmentIds(new Set());
    setAnalysisStage(breakdownRecordStage(record));
    setAnalysisError("");
    if (BREAKDOWN_PENDING_STAGES.has(breakdownRecordStage(record)) && record.asrRunId) {
      void restorePendingAsr(record, nextAnalysisToken);
    } else {
      void restoreCachedVideo(record);
    }
    notify?.("已打开历史拆解结果；如本机有缓存，原视频会自动恢复");
  }

  async function deleteCurrentRecord() {
    const record = historyRef.current.find((item) => item.id === selectedHistoryId);
    if (!record || deletingRecord) return;
    if (!window.confirm(`确定删除“${record.sourceName || "这条拆解记录"}”？已沉淀的知识不会被删除。`)) return;
    setDeletingRecord(true);
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    pendingPersistRef.current = null;
    analysisTokenRef.current += 1;
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    try {
      await persistQueueRef.current.catch(() => null);
      try {
        await deleteVideoBreakdownRecord(record.id);
      } catch (error) {
        const status = Number(error?.status || error?.payload?.status || 0);
        if (status !== 404) throw error;
      }
      const next = historyRef.current.filter((item) => item.id !== record.id);
      historyRef.current = next;
      setHistory(next);
      writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
      await deleteCachedBreakdownVideo(mediaKey(record.stableKey));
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
        setFile(null);
        setSource("");
        setFacts(null);
        setSegments([]);
        setTranscript("");
        setTranscriptSegments([]);
        setTranscriptSource("none");
        setSelectedHistoryId(null);
        setAnalysisStage("idle");
        setAnalysisError("");
        setExpandedSegmentIds(new Set());
      }
      setPersistenceState("server");
      notify?.("拆解记录已删除");
    } catch (error) {
      notify?.(`删除失败：${breakdownErrorMessage(error, "请稍后重试")}`);
    } finally {
      setDeletingRecord(false);
    }
  }

  async function summarizeBreakdown(mappedSegments, transcriptText, { analysisToken = analysisTokenRef.current, sourceKey = fileKeyRef.current, factsSnapshot = facts } = {}) {
    const currentFile = fileRef.current;
    if (analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) {
      const stale = new Error("分析来源已切换");
      stale.code = "STALE_ANALYSIS";
      throw stale;
    }
    const fallbackKnowledge = {
      // Use the same deterministic whole-video key as the explicit save
      // action. A local/AI pass therefore updates one method record instead
      // of creating a second entry for the same source video.
      id: `breakdown-${breakdownStableKey(currentFile) || "record"}`.slice(0, 180),
      stableKey: breakdownStableKey(currentFile),
      sourceName: currentFile?.name || "本地视频",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      title: `可复用视频结构 · ${mappedSegments.length} 段`,
      summary: mappedSegments.map((item) => `${item.title}：${item.summary}`).join("\n").slice(0, 1600),
      purpose: "复用这条视频的钩子、证据、卖点与收口节奏",
      overallLogic: "按时间顺序组织结果、证据、方法与行动收口",
      hookPattern: "待人工补充整片钩子使用方式",
      stylePattern: "待人工补充整片内容风格",
      contentRoute: "结果 → 证据 → 方法 → 行动",
      structurePattern: "按时间码复用已审核的整片结构",
      audience: "待人工补充目标受众",
      reuseConditions: "仅复用已核对证据且人工审核通过的整片方法",
      scope: "video",
      metadata: { scope: "video", knowledgeType: "video_method", sourceStableKey: breakdownStableKey(currentFile) },
      tag: "整片结构",
    };
    if (!provider?.hasApiKey || !provider?.defaultModel) return { segments: mappedSegments, knowledge: fallbackKnowledge };

    let responseText = "";
    const compactSegments = mappedSegments.map((item, index) => ({
      index: index + 1,
      start: item.start,
      end: item.end,
      transcript: String(item.summary || "").slice(0, 900),
      keyframe: item.thumbnail ? `附件 ${index + 1}` : "无关键帧",
    }));
    // Send one representative frame per measured segment to the multimodal
    // model. The frame remains a transient request attachment; persistence
    // stores only its safe metadata, never the image bytes.
    const keyframeAttachments = mappedSegments
      .map((item, index) => item?.thumbnail ? ({
        kind: "image",
        name: `镜头-${String(index + 1).padStart(2, "0")}.jpg`,
        type: "image/jpeg",
        size: item.thumbnail.length,
        dataUrl: item.thumbnail,
      }) : null)
      .filter(Boolean)
      .slice(0, 12);
    await streamApiRequest("/api/chat/stream", {
      conversationId: null,
      systemPrompt: "你是短视频内容结构分析器。你会同时看到按镜头绑定的代表性关键帧、时间段摘要和口播转写。只根据这些真实证据分析；不要编造平台数据、界面模块、产品效果、案例数字或视频中没有的事实。输出必须是合法 JSON。",
      prompt: `请将下列视频整理为可复用的爆款视频拆解。关键帧附件按顺序对应分段中的“附件 1、附件 2……”。请结合画面与文稿识别真实的大板块，例如开场结果/观点、案例或样片证据、产品/能力演示、技术或流程拆解、数据效果验证、方法论总结与行动收口；实际不存在的板块写“待人工校准”。\n注意：knowledgeDraft 必须描述整条视频的方法论，不能把某一个开头、钩子或单个镜头当成一条知识；片段只用于证据和复制。\n输出严格 JSON（不要 Markdown）：{"overview":{"coreKernel":"一句话概括最小内核","contentMechanism":["内核成立原因1","原因2"],"hook":"脚本钩子","emotionalDriver":"情绪驱动","conversionMechanism":"转化机制"},"narrative":[{"segmentIndex":1,"label":"剧情阶段","purpose":"阶段作用"}],"segments":[{"index":1,"title":"","tag":"钩子|场景|证据|卖点|对比|案例|信任|CTA","summary":"结合对应关键帧与口播描述画面和文稿关系","purpose":"镜头目的"}],"replication":{"mustKeep":["必须保留"],"replaceable":["可替换"],"bonus":["加分项"],"avoid":["不适合"],"selectionReference":{"mustHave":"","strengthen":"","optional":"","unsuitable":""},"replicationAdvice":["复刻建议"],"materialChecklist":[{"name":"素材名称","purpose":"用途","required":true}]},"knowledgeDraft":{"domain":"内容领域","audience":"整条视频的目标受众","need":"受众需求","overallLogic":"整条视频从开场到收口的整体逻辑","hookPattern":"钩子如何使用及其与后文的关系","sellingPointPattern":"整片卖点与证据安排","stylePattern":"整条视频的语言、视觉与节奏风格","contentRoute":"整片内容走向/转化路线","structurePattern":"整片结构模式","reuseRule":"整片复用规则","reuseConditions":"适用条件、前置要求与不可直接复用的边界","applicability":"适用场景"},"knowledge":{"title":"","summary":"整片方法总结","purpose":"整片复用目的","tag":"整片方法"}}。\n所有时间段只引用给定分段，不要假设未提供的事实；若无法判断就写“待人工校准”。\n视频信息：${factsSnapshot?.width || 0}×${factsSnapshot?.height || 0}，${Math.round(factsSnapshot?.duration || 0)}秒。\n分段：${JSON.stringify(compactSegments)}\n完整转写：${String(transcriptText || "").slice(0, 12000)}`,
      attachments: keyframeAttachments,
      model: provider.defaultModel,
      temperature: "0.2",
      topP: "",
      maxTokens: "3200",
      thinking: "off",
      thinkingBudget: "",
      presencePenalty: "",
      frequencyPenalty: "",
      seed: "",
      responseFormat: "json_object",
      stop: [],
      history: [],
    }, (event, data) => {
      if (event === "delta") responseText += data.content || "";
      if (event === "done") responseText = data.message?.content || responseText;
    });
    if (analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) {
      const stale = new Error("分析来源已切换");
      stale.code = "STALE_ANALYSIS";
      throw stale;
    }
    const parsed = parseBreakdownJson(responseText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { segments: mappedSegments, knowledge: fallbackKnowledge, modelAnalysis: null };
    }
    const parsedSegments = Array.isArray(parsed.segments)
      ? parsed.segments.filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
      : [];
    const nextSegments = mappedSegments.map((item, index) => {
      const next = parsedSegments.find((entry) => Number(entry.index) === index + 1) || parsedSegments[index];
      return next ? {
        ...item,
        title: String(next.title || item.title).slice(0, 80),
        tag: String(next.tag || item.tag).slice(0, 16),
        summary: String(next.summary || item.summary).slice(0, 1600),
        purpose: String(next.purpose || item.purpose).slice(0, 240),
      } : item;
    });
    const knowledgeEntry = parsed.knowledge && typeof parsed.knowledge === "object" && !Array.isArray(parsed.knowledge) ? {
      ...fallbackKnowledge,
      title: String(parsed.knowledge.title || fallbackKnowledge.title).slice(0, 120),
      summary: String(parsed.knowledge.summary || fallbackKnowledge.summary).slice(0, 2000),
      purpose: String(parsed.knowledge.purpose || fallbackKnowledge.purpose).slice(0, 400),
      tag: String(parsed.knowledge.tag || fallbackKnowledge.tag).slice(0, 32),
    } : fallbackKnowledge;
    const modelAnalysis = normalizeBreakdownModelAnalysis(parsed, factsSnapshot?.duration, mappedSegments);
    if (!parsedSegments.length && !modelAnalysis) {
      return { segments: mappedSegments, knowledge: fallbackKnowledge, modelAnalysis: null };
    }
    return { segments: nextSegments, knowledge: knowledgeEntry, modelAnalysis };
  }

  async function startAiBreakdown() {
    const currentFile = fileRef.current;
    const currentVideo = videoRef.current;
    if (!currentFile || !facts || !currentVideo || scanning || ["uploading", "transcribing", "summarizing", "analyzing"].includes(analysisStage)) return;
    const analysisToken = analysisTokenRef.current;
    const sourceKey = breakdownStableKey(currentFile);
    if (!provider?.hasApiKey || !provider?.defaultModel) {
      const message = "请先在设置中配置可用模型，才能开始 AI 深度解析。";
      setAnalysisError(message);
      notify?.(message);
      return;
    }
    const model = asrModels.find((item) => (!item.maxBytes || item.maxBytes >= currentFile.size) && (!item.maxDurationSeconds || item.maxDurationSeconds * 1000 >= facts.duration * 1000));
    if (!model) { notify?.("当前语音识别模型无法处理这个文件的时长或大小"); return; }
    const scanToken = scanTokenRef.current + 1;
    scanTokenRef.current = scanToken;
    setAnalysisStage("scanning");
    setScanning(true);
    setScanProgress(0);
    setAnalysisError("");
    appliedRunRef.current = "";
    let scannedSegments = [];
    try {
      const scanned = await scanLocalVideo(currentVideo, facts.duration, (progress) => {
        if (scanToken === scanTokenRef.current) setScanProgress(progress);
      });
      if (scanToken !== scanTokenRef.current || analysisToken !== analysisTokenRef.current || fileRef.current !== currentFile) return;
      scannedSegments = scanned.length ? scanned : localBreakdownSegments(facts.duration);
    } catch (error) {
      if (scanToken !== scanTokenRef.current || analysisToken !== analysisTokenRef.current || fileRef.current !== currentFile) return;
      scannedSegments = localBreakdownSegments(facts.duration);
      setAnalysisError(`关键帧提取未完整，已使用时间骨架继续识别：${error.message}`);
    } finally {
      if (scanToken === scanTokenRef.current) {
        setScanning(false);
        setScanProgress(100);
      }
    }
    if (scanToken !== scanTokenRef.current || analysisToken !== analysisTokenRef.current || fileRef.current !== currentFile) return;
    segmentsRef.current = scannedSegments;
    setSegments(scannedSegments);
    setAnalysisStage("uploading");
    void persistAnalysisRecord(scannedSegments, "", null, "none", facts, analysisToken, [], { analysisStage: "uploading", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: null });
    try {
      const result = await uploadBinary("/api/audio/transcriptions", currentFile, {
        "Content-Type": currentFile.type || "application/octet-stream",
        "X-Audio-Model": encodeURIComponent(model.id),
        "X-Audio-Mode": encodeURIComponent("media"),
        "X-Audio-Name": encodeURIComponent(currentFile.name),
        "X-Audio-Size": String(currentFile.size),
        "X-Audio-Duration-Ms": String(Math.round(facts.duration * 1000)),
        "X-Audio-Parameters": encodeURIComponent(JSON.stringify({ language: "zh" })),
      });
      if (analysisToken !== analysisTokenRef.current || fileKeyRef.current !== sourceKey) return;
      const normalizedRunSegments = Array.isArray(result.run?.segments)
        ? normalizeTranscriptSegments(result.run.segments, factsRef.current?.duration || facts?.duration)
        : null;
      setAsrRun({
        ...result.run,
        ...(normalizedRunSegments ? { segments: normalizedRunSegments } : {}),
        sourceKey,
        analysisToken,
      });
      asrStartedAtRef.current = { id: result.run.id, startedAt: Date.now() };
      setAnalysisStage(["queued", "running"].includes(result.run.taskStatus) ? "transcribing" : result.run.taskStatus === "completed" ? "summarizing" : "failed");
      if (result.run.taskStatus === "failed") setAnalysisError(result.run.errorMessage || "语音识别未完成");
      void persistAnalysisRecord(
        segmentsRef.current,
        transcriptRef.current,
        null,
        transcriptSourceRef.current || "none",
        factsRef.current,
        analysisToken,
        transcriptSegmentsRef.current,
        result.run.taskStatus === "failed"
          ? { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: result.run.errorCode || "AUDIO_TRANSCRIPTION_FAILED", analysisErrorMessage: result.run.errorMessage || "语音识别未完成", asrRunId: result.run.id }
          : result.run.taskStatus === "completed"
            ? { analysisStage: "analyzing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: result.run.id }
            : { analysisStage: "transcribing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: result.run.id },
      );
    } catch (error) {
      if (analysisToken !== analysisTokenRef.current || fileKeyRef.current !== sourceKey) return;
      setAnalysisStage("failed");
      const message = breakdownErrorMessage(error, "口播识别失败");
      setAnalysisError(message);
      const failedRun = error?.payload?.run || error?.audioRun || null;
      if (failedRun?.id) {
        setAsrRun({ ...failedRun, sourceKey, analysisToken });
        const persistedStart = Date.parse(failedRun.createdAt || failedRun.startedAt || "");
        asrStartedAtRef.current = {
          id: failedRun.id,
          startedAt: Number.isFinite(persistedStart) && persistedStart > 0 ? persistedStart : Date.now(),
        };
      }
      void persistAnalysisRecord(
        segmentsRef.current,
        transcriptRef.current,
        null,
        transcriptSourceRef.current || "none",
        factsRef.current,
        analysisToken,
        transcriptSegmentsRef.current,
        { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: error?.payload?.code || failedRun?.errorCode || error?.code || "ASR_SUBMIT_FAILED", analysisErrorMessage: message, asrRunId: failedRun?.id || null },
      );
      notify?.(message);
    }
  }

  useEffect(() => {
    if (!asrRun?.id || appliedRunRef.current === asrRun.id) return;
    const analysisToken = asrRun.analysisToken ?? analysisTokenRef.current;
    const sourceKey = asrRun.sourceKey || fileKeyRef.current;
    if (analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
    if (asrRun.taskStatus === "failed" || ["canceled", "cancelled", "unknown"].includes(String(asrRun.taskStatus || "").toLowerCase())) {
      setAnalysisStage("failed");
      const message = asrRun.errorMessage || "语音识别任务未完成";
      setAnalysisError(message);
      void persistAnalysisRecord(
        segmentsRef.current,
        transcriptRef.current,
        null,
        transcriptSourceRef.current || "none",
        factsRef.current,
        analysisToken,
        transcriptSegmentsRef.current,
        { analysisStage: "failed", analysisStatus: "failed", analysisErrorCode: asrRun.errorCode || "AUDIO_TRANSCRIPTION_FAILED", analysisErrorMessage: message, asrRunId: asrRun.id },
      );
      return;
    }
    if (asrRun.taskStatus !== "completed") return;
    appliedRunRef.current = asrRun.id;
    let active = true;
    setAnalysisStage("summarizing");
    const transcriptText = String(asrRun.transcriptText || "").trim();
    const factsSnapshot = factsRef.current || facts;
    const currentSegments = segmentsRef.current.length ? segmentsRef.current : segments;
    const baselineSegments = currentSegments.map((item) => ({ ...item }));
    const completionRevision = segmentEditRevisionRef.current;
    const timeline = normalizeTranscriptSegments(asrRun.segments, factsSnapshot?.duration);
    const mappedSegments = segmentTranscript(
      transcriptText,
      timeline,
      currentSegments,
      factsSnapshot?.duration,
    );
    setTranscript(transcriptText);
    transcriptRef.current = transcriptText;
    setTranscriptSegments(timeline);
    transcriptSegmentsRef.current = timeline;
    setTranscriptSource("asr");
    transcriptSourceRef.current = "asr";
    segmentsRef.current = mappedSegments;
    setSegments(mappedSegments);
    void persistAnalysisRecord(
      mappedSegments,
      transcriptText,
      null,
      "asr",
      factsSnapshot,
      analysisToken,
      timeline,
      { analysisStage: "analyzing", analysisStatus: "draft", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: asrRun.id },
    );
    summarizeBreakdown(mappedSegments, transcriptText, { analysisToken, sourceKey, factsSnapshot }).then(({ segments: analyzedSegments, knowledge: knowledgeEntry, modelAnalysis }) => {
      if (!active || analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current) return;
      // The text-model call can take long enough for an employee to edit a
      // title, summary, or purpose.  Merge against the latest refs so the
      // delayed response never restores the stale completion-time snapshot.
      const latestSegments = segmentsRef.current.length ? segmentsRef.current : mappedSegments;
      const mergedSegments = segmentEditRevisionRef.current === completionRevision
        ? analyzedSegments
        : mergeAnalyzedSegments(latestSegments, baselineSegments, analyzedSegments);
      const latestFacts = factsRef.current || factsSnapshot;
      const latestTranscript = transcriptRef.current || transcriptText;
      const latestTimeline = transcriptSegmentsRef.current.length ? transcriptSegmentsRef.current : timeline;
      segmentsRef.current = mergedSegments;
      setSegments(mergedSegments);
      // `null` is intentional here: a malformed/partial model response must
      // not leave an older model pass attached to this retry.  `undefined`
      // means "preserve previous" in buildBreakdownInsights.
      void persistAnalysisRecord(mergedSegments, latestTranscript, knowledgeEntry, "asr", latestFacts, analysisToken, latestTimeline, { analysisStage: "ready", analysisStatus: "ready", analysisErrorCode: null, analysisErrorMessage: null, asrRunId: asrRun.id }, modelAnalysis ?? null);
      setAnalysisStage("ready");
      notify?.("真实口播转写与结构拆解已完成；确认整片方法后可在报告顶部保存到知识沉淀");
    }).catch((error) => {
      if (!active || analysisToken !== analysisTokenRef.current || sourceKey !== fileKeyRef.current || error?.code === "STALE_ANALYSIS") return;
      const latestSegments = segmentsRef.current.length ? segmentsRef.current : mappedSegments;
      const fallbackSegments = mergeAnalyzedSegments(latestSegments, baselineSegments, mappedSegments);
      const latestFacts = factsRef.current || factsSnapshot;
      const latestTranscript = transcriptRef.current || transcriptText;
      const latestTimeline = transcriptSegmentsRef.current.length ? transcriptSegmentsRef.current : timeline;
      const fallback = {
        id: `breakdown-${breakdownStableKey(fileRef.current) || "record"}`.slice(0, 180),
        stableKey: breakdownStableKey(fileRef.current),
        sourceName: fileRef.current?.name || "本地视频",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        title: `可复用视频结构 · ${fallbackSegments.length} 段`,
        summary: fallbackSegments.map((item) => `${item.title}：${item.summary}`).join("\n").slice(0, 1600),
        purpose: "基于真实转写复用口播节奏与信息结构",
        overallLogic: "按时间顺序组织结果、证据、方法与行动收口",
        hookPattern: "待人工补充整片钩子使用方式",
        stylePattern: "待人工补充整片内容风格",
        contentRoute: "结果 → 证据 → 方法 → 行动",
        structurePattern: "按时间码复用已审核的整片结构",
        audience: "待人工补充目标受众",
        reuseConditions: "仅复用已核对证据且人工审核通过的整片方法",
        scope: "video",
        metadata: { scope: "video", knowledgeType: "video_method", sourceStableKey: breakdownStableKey(fileRef.current) },
        tag: "转写结构",
      };
      segmentsRef.current = fallbackSegments;
      setSegments(fallbackSegments);
      void persistAnalysisRecord(fallbackSegments, latestTranscript, fallback, "asr", latestFacts, analysisToken, latestTimeline, { analysisStage: "ready", analysisStatus: "ready", analysisErrorCode: "TEXT_ANALYSIS_FAILED", analysisErrorMessage: `口播已识别，文本结构分析未完成：${breakdownErrorMessage(error)}`, asrRunId: asrRun.id }, null);
      setAnalysisStage("ready");
      setAnalysisError(`口播已识别，文本结构分析未完成：${breakdownErrorMessage(error)}`);
      notify?.("口播转写已保存，文本结构可继续手动编辑");
    });
    return () => { active = false; };
  }, [asrRun?.id, asrRun?.taskStatus]);

  async function copySegment(segment) {
    const text = `${segment.title}\n${segment.summary}\n用途：${segment.purpose}\n标签：${segment.tag}`;
    try { await navigator.clipboard.writeText(text); notify?.("拆解段落已复制，可粘贴到文本工具"); } catch { notify?.("复制失败，请手动选择文本"); }
  }

  const analysisBusy = scanning || ["uploading", "transcribing", "summarizing", "analyzing"].includes(analysisStage);
  const analysisButtonLabel = analysisStage === "scanning" ? "正在识别镜头与关键帧"
    : analysisStage === "uploading" ? "正在上传音轨"
    : analysisStage === "transcribing" ? "正在识别口播"
      : ["summarizing", "analyzing"].includes(analysisStage) ? "正在拆解内容"
        : analysisStage === "ready" ? "重新进行 AI 深度解析" : "开始 AI 深度解析";
  const estimatedAsrModel = asrModels.find((item) => item.id) || { id: "qwen3-asr-flash" };
  const selectedHistoryRecord = history.find((record) => record.id === selectedHistoryId) || null;
  const breakdownSourceName = file?.name || selectedHistoryRecord?.sourceName || "";
  const breakdownInsights = useMemo(() => {
    const inferred = buildBreakdownInsights({
      sourceName: breakdownSourceName,
      facts: facts || {},
      segments,
      transcript,
      transcriptSource,
      previousInsights: facts?.breakdownInsights,
    });
    const persisted = facts?.breakdownInsights;
    if (!persisted || persisted.schemaVersion !== 1) return inferred;
    const persistedModules = Array.isArray(persisted.interfaceModules) && persisted.interfaceModules.length
      ? persisted.interfaceModules
      : Array.isArray(persisted.architecture?.modules) && persisted.architecture.modules.length
        ? persisted.architecture.modules
        : null;
    const persistedFlow = Array.isArray(persisted.applicationFlow) && persisted.applicationFlow.length
      ? persisted.applicationFlow
      : Array.isArray(persisted.architecture?.applicationFlow) && persisted.architecture.applicationFlow.length
        ? persisted.architecture.applicationFlow
        : null;
    return {
      ...inferred,
      ...persisted,
      overview: { ...inferred.overview, ...(persisted.overview || {}) },
      ratioTables: { ...inferred.ratioTables, ...(persisted.ratioTables || {}) },
      // Rebuild segment signals after an employee edits a segment in place.
      segmentSignals: inferred.segmentSignals,
      interfaceModules: persistedModules || inferred.interfaceModules,
      applicationFlow: persistedFlow || inferred.applicationFlow,
      architecture: {
        ...inferred.architecture,
        ...(persisted.architecture || {}),
        modules: persistedModules || inferred.architecture.modules,
        applicationFlow: persistedFlow || inferred.architecture.applicationFlow,
      },
    };
  }, [breakdownSourceName, facts, segments, transcript, transcriptSource]);
  const insightDuration = Math.max(
    0.1,
    Number(facts?.duration) || segments.reduce((max, item) => Math.max(max, Number(item?.end) || 0), 0),
  );
  const narrativeRows = (Array.isArray(breakdownInsights?.narrative) ? breakdownInsights.narrative : [])
    .map((item, index) => {
      const start = Math.max(0, Math.min(insightDuration, Number(item?.start) || 0));
      const end = Math.max(start, Math.min(insightDuration, Number(item?.end) || start));
      return { ...item, index, start, end };
    })
    .filter((item) => item.end > item.start || item.label);
  const sellingRows = Array.isArray(breakdownInsights?.ratioTables?.sellingPoints)
    ? breakdownInsights.ratioTables.sellingPoints : [];
  const shotRows = Array.isArray(breakdownInsights?.ratioTables?.shotTypes)
    ? breakdownInsights.ratioTables.shotTypes : [];
  const insightOverview = breakdownInsights?.overview || {};
  const insightReplication = breakdownInsights?.replication || {};
  const insightGrounding = breakdownInsights?.analysisSource === "asr+text-model"
    ? "真实口播 + AI 分析 · 待人工校准"
    : breakdownInsights?.estimated ? "本地推断 · 待人工校准" : "已核对";
  const selectionReference = insightReplication?.selectionReference || {};
  const replicationAdvice = Array.isArray(insightReplication?.replicationAdvice)
    ? insightReplication.replicationAdvice
    : [];
  const materialChecklist = Array.isArray(insightReplication?.materialChecklist)
    ? insightReplication.materialChecklist.map((item) => typeof item === "string"
      ? { name: item, purpose: "待人工补充用途", required: false }
      : item).filter((item) => item?.name)
    : [];
  const insightArchitecture = breakdownInsights?.architecture || {};
  const interfaceModules = ((Array.isArray(breakdownInsights?.interfaceModules) && breakdownInsights.interfaceModules.length
    ? breakdownInsights.interfaceModules
    : Array.isArray(insightArchitecture.modules) && insightArchitecture.modules.length ? insightArchitecture.modules : []))
    .filter((item) => item && (item.label || item.id));
  const applicationFlow = ((Array.isArray(breakdownInsights?.applicationFlow) && breakdownInsights.applicationFlow.length
    ? breakdownInsights.applicationFlow
    : Array.isArray(insightArchitecture.applicationFlow) && insightArchitecture.applicationFlow.length ? insightArchitecture.applicationFlow : []))
    .filter((item) => item && (item.label || item.detail));
  const signalValues = Object.values(breakdownInsights?.segmentSignals || {});
  const reviewSummary = {
    approved: signalValues.filter((item) => item.reviewStatus === "approved").length,
    review: signalValues.filter((item) => !item.reviewStatus || item.reviewStatus === "review").length,
    reconsider: signalValues.filter((item) => item.reviewStatus === "reconsider").length,
    rejected: signalValues.filter((item) => item.reviewStatus === "rejected").length,
  };

  return <section className="video-breakdown-workspace">
    <aside className="video-breakdown-input">
      <section className="breakdown-card">
        {file && source ? <div className={`breakdown-upload-preview ${dragging ? "dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
          <video ref={videoRef} className="breakdown-source-video" src={source} controls preload="metadata" onLoadedMetadata={() => { void readMetadata(); }}/>
        </div> : <button type="button" disabled={analysisBusy} className={`breakdown-dropzone ${dragging ? "dragging" : ""}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
          {selectedHistoryId && segments.length ? <><History/><b>已恢复历史拆解记录</b><small>重新上传原视频可再次识别口播 · 支持 MP4、MOV</small></> : <><FileVideo2/><b>拖入视频或点击上传</b><small>支持 MP4、MOV · 最大 500MB</small></>}
        </button>}
        <input ref={inputRef} className="sr-only" type="file" accept="video/*" onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/>
        {file && source && <button type="button" className="breakdown-reupload" disabled={analysisBusy} onClick={() => inputRef.current?.click()}><RefreshCw/>重新上传</button>}
        {facts && <dl className="breakdown-facts"><div><dt>时长</dt><dd>{breakdownClock(facts.duration)}</dd></div><div><dt>原始尺寸</dt><dd>{facts.width} × {facts.height}</dd></div><div><dt>关键帧</dt><dd>{scanning ? `${scanProgress}%` : segments.length ? `${segments.filter((item) => item.thumbnail).length} 张` : "待解析"}</dd></div></dl>}
        <button type="button" className="data-ai-breakdown-button" disabled={!file || !facts || analysisBusy} onClick={startAiBreakdown}>{analysisBusy && !scanning ? <LoaderCircle className="data-spinner"/> : <Sparkles/>}<span className="submit-credit-label"><b>{scanning ? `正在提取关键帧 ${scanProgress}%` : analysisButtonLabel}</b>{provider?.hasApiKey && <CreditCostGroup items={[{ action: "model.audio.transcribe", details: { model: estimatedAsrModel.id, durationMs: facts ? facts.duration * 1000 : 0 } }, { action: "model.text.generate", details: { model: provider?.defaultModel || "qwen3.8-flash" } }]}/>}</span></button>
        {analysisError && <p className="breakdown-analysis-error"><AlertCircle/>{analysisError}</p>}
      </section>
    </aside>
    <main className="video-breakdown-result">
      <header className="breakdown-result-head"><div><span><FileImage/></span><div><h2>解析结果</h2><p>{segments.length ? `${segments.length} 个真实画面段 · ${transcript ? transcriptSourceLabel(transcriptSource) : "等待口播识别"}` : file ? "视频已上传，点击 AI 深度解析后开始整体识别" : "等待上传视频"}</p></div></div><div className="breakdown-result-head-meta">{segments.length > 0 && <b>{analysisStage === "ready" ? "拆解已完成" : analysisStage === "failed" ? "分析失败，可重试" : "解析中"}</b>}{selectedHistoryRecord && <button type="button" className="breakdown-delete-record" disabled={deletingRecord} onClick={deleteCurrentRecord}><Trash2/>{deletingRecord ? "删除中" : "删除记录"}</button>}</div></header>
      {history.length > 0 && <nav className="breakdown-history" aria-label="爆款视频拆解记录"><span><History/>拆解记录</span><div>{history.map((record) => <button type="button" className={selectedHistoryId === record.id ? "active" : ""} key={record.id} onClick={() => openHistory(record)}><b title={record.sourceName}>{record.sourceName}</b><small>{record.segments?.length || 0} 段 · {formatDate(record.updatedAt, true)}</small></button>)}</div></nav>}
      {!segments.length ? <div className="breakdown-empty"><Scissors/><h3>{file ? "视频已准备" : "等待视频素材"}</h3><p>{file ? "上传不会自动切分画面。点击左侧“AI 深度解析”后，系统才会统一进行语音识别、镜头切分、关键帧理解和文本结构分析。" : "上传一个本地视频，系统只会读取基础时长与画面尺寸。"}</p></div> : <div className="breakdown-result-scroll">
        <section className="breakdown-insight-report" aria-label="视频拆解报告">
          <article className="breakdown-kernel-card">
            <header><div><Sparkles/><div><b>最小内核</b><small>{transcriptSource === "asr" ? "已含真实口播文案" : "基于真实画面与时间码的结构推断"}</small></div></div><span>{insightGrounding}</span></header>
            <p>{insightOverview.coreKernel || "待人工补充视频的核心承诺与复用逻辑"}</p>
          </article>
          <section className="breakdown-overview breakdown-script-result" aria-label="完整脚本与文案">
            <header><div><AudioLines/><b>完整脚本 / 文案</b></div><small>{transcript ? `${transcriptSourceLabel(transcriptSource)} · ${transcript.length} 字` : "等待口播识别"}</small></header>
            {transcript ? <>
              <p>{transcript}</p>
              {transcriptSegments.length > 0 && <div className="breakdown-transcript-timeline" aria-label="逐句口播时间码">{transcriptSegments.map((item, index) => <button type="button" key={item.id || `${item.start}-${index}`} onClick={() => seekSegment(item)} title="定位到这句口播"><time>{breakdownClock(item.start)}–{breakdownClock(item.end)}</time><span>{item.text}</span></button>)}</div>}
              {transcriptSource !== "asr" && <small className="breakdown-grounding-note">当前内容来自真实画面分段与规则推断，未读取原声；不会冒充视频口播。</small>}
            </> : <p className="breakdown-script-placeholder">语音识别完成后，这里将按原口播顺序展示完整脚本与逐句时间码。</p>}
          </section>
          <section className="breakdown-strength-card">
            <header><b>强成立爆款要点总览</b><small>{insightGrounding}</small></header>
            <div className="breakdown-strength-grid">
              <article><span>脚本钩子</span><p>{insightOverview.hook || "待识别开场承诺"}</p></article>
              <article><span>情绪驱动</span><p>{insightOverview.emotionalDriver || "待人工校准"}</p></article>
              <article><span>转化机制</span><p>{insightOverview.conversionMechanism || "待人工校准"}</p></article>
            </div>
            <div className="breakdown-keep-lines">
              <div><b>必须保留</b>{breakdownInsightLines(insightReplication.mustKeep, "待人工标记").map((line, index) => <span key={`keep-${index}`}>{line}</span>)}</div>
              <div><b>可替换 / 加分</b>{breakdownInsightLines([...(insightReplication.replaceable || []), ...(insightReplication.bonus || [])], "待人工标记").map((line, index) => <span key={`replace-${index}`}>{line}</span>)}</div>
            </div>
          </section>
          <article className="breakdown-narrative-card">
            <header><b>剧情结构（多镜头剪辑）</b><small>{narrativeRows.length} 个阶段 · 精确到时间码</small></header>
            <div className="breakdown-narrative-list">
              {narrativeRows.length ? narrativeRows.map((item) => <div className="breakdown-narrative-row" key={`${item.key || item.label}-${item.index}`}>
                <div className="breakdown-narrative-time"><b>{breakdownClock(item.start)}–{breakdownClock(item.end)}</b><span>{breakdownInsightDuration(item.end - item.start)}</span></div>
                <div className="breakdown-narrative-copy"><strong>{item.label || `阶段 ${item.index + 1}`}</strong><p>{item.purpose || "待人工补充阶段目的"}</p><i><span style={{ width: `${Math.max(3, Math.min(100, (item.end - item.start) / insightDuration * 100))}%` }}/></i></div>
              </div>) : <p className="breakdown-insight-empty">解析后生成剧情阶段</p>}
            </div>
          </article>
          <div className="breakdown-secondary-divider" role="separator"><span>其他分析结果</span><small>待确认是否保留在主要视图</small></div>
          <article className="breakdown-mechanism-card">
            <header><b>内核成立方式</b><small>为什么这条内容能成立</small></header>
            <ol>{breakdownInsightLines(insightOverview.contentMechanism).map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}</ol>
          </article>
          <section className="breakdown-ratio-section">
            <header><div><b>卖点与镜头占比</b><small>用于判断内容重心与复刻投入，不代表平台真实业务数据</small></div><span>{insightGrounding}</span></header>
            <div className="breakdown-ratio-grid">
              <article className="breakdown-ratio-card">
                <header><b>卖点 / 剧情推进</b><small>时长 · 占比 · 复刻判断</small></header>
                <div className="breakdown-ratio-table-head"><span>内容</span><span>时长</span><span>占比</span><span>判断</span></div>
                {sellingRows.length ? sellingRows.map((row, index) => <div className="breakdown-ratio-row" key={`${row.label}-${index}`}><span><b>{row.label}</b><i><span style={{ width: `${Math.max(2, Math.min(100, Number(row.ratio) || 0))}%` }}/></i></span><small>{breakdownInsightDuration(row.duration)}</small><small>{breakdownInsightPercent(row.ratio)}</small><em className={row.keepLevel === "必须保留" ? "keep" : "bonus"}>{row.keepLevel || "待校准"}</em></div>) : <p className="breakdown-insight-empty">完成扫描后生成占比</p>}
              </article>
              <article className="breakdown-ratio-card">
                <header><b>镜头类型占比</b><small>镜头集合 · 累计时长 · 复用用途</small></header>
                <div className="breakdown-ratio-table-head"><span>镜头类型</span><span>时长</span><span>占比</span><span>复用用途</span></div>
                {shotRows.length ? shotRows.map((row, index) => <div className="breakdown-ratio-row" key={`${row.label}-${index}`}><span><b>{row.label}</b><i><span style={{ width: `${Math.max(2, Math.min(100, Number(row.ratio) || 0))}%` }}/></i></span><small>{breakdownInsightDuration(row.duration)}</small><small>{breakdownInsightPercent(row.ratio)}</small><em title={row.reuse || "待人工补充"}>{row.reuse || "待人工补充"}</em></div>) : <p className="breakdown-insight-empty">完成扫描后生成镜头类型</p>}
              </article>
            </div>
          </section>
          <section className="breakdown-architecture-section" aria-label="界面模块与应用方式">
            <header className="breakdown-architecture-head">
              <div><b>界面模块与应用方式</b><small>把一次视频拆解成生产、学习、样本和审核的可执行链路</small></div>
              <span>{insightGrounding}</span>
            </header>
            <div className="breakdown-architecture-modules">
              {interfaceModules.length ? interfaceModules.map((module, index) => <article className={`breakdown-architecture-module module-${module.id || index}`} key={module.id || `${module.label}-${index}`}>
                <header><span>{String(index + 1).padStart(2, "0")}</span><div><b>{module.label || `模块 ${index + 1}`}</b><small>{module.summary || "待人工补充模块职责"}</small></div></header>
                <div className="breakdown-architecture-items">{(Array.isArray(module.items) ? module.items : []).map((item, itemIndex) => <span key={`${item}-${itemIndex}`}>{item}</span>)}</div>
                <p><strong>应用方式</strong>{module.application || "待人工补充应用方式"}</p>
              </article>) : <p className="breakdown-insight-empty">扫描后补充界面模块</p>}
            </div>
            <div className="breakdown-application-flow">
              <div className="breakdown-application-flow-title"><b>从拆解到复用</b><small>审核是回流前的闸门</small></div>
              <div className="breakdown-application-flow-list">
                {applicationFlow.length ? applicationFlow.map((item, index) => <div className="breakdown-application-step" key={`${item.step || index}-${item.label}`}>
                  <span>{String(item.step || index + 1).padStart(2, "0")}</span>
                  <div><b>{item.label || `步骤 ${index + 1}`}</b><p>{item.detail || "待人工补充"}</p><small>产出：{item.output || "待校准"}</small></div>
                  {index < applicationFlow.length - 1 && <ArrowRight aria-hidden="true"/>}
                </div>) : <p className="breakdown-insight-empty">待人工补充应用流程</p>}
              </div>
            </div>
          </section>
          <section className="breakdown-replication-section" aria-label="选品与复刻素材">
            <header className="breakdown-replication-head">
              <div><b>选品与复刻准备</b><small>把拆解结论变成下一条视频可以执行的素材清单</small></div>
              <span>{reviewSummary.approved}/{segments.length || 0} 段已通过</span>
            </header>
            <div className="breakdown-replication-grid">
              <article className="breakdown-selection-card">
                <header><b>选品参考</b><small>优先选择能被镜头证明的卖点</small></header>
                <dl>
                  <div><dt>必须具备</dt><dd>{selectionReference.mustHave || "待人工补充"}</dd></div>
                  <div><dt>建议强化</dt><dd>{selectionReference.strengthen || "待人工补充"}</dd></div>
                  <div><dt>可选加分</dt><dd>{selectionReference.optional || "待人工补充"}</dd></div>
                  <div className="avoid"><dt>不适合</dt><dd>{selectionReference.unsuitable || (insightReplication.avoid || []).join("；") || "待人工补充"}</dd></div>
                </dl>
              </article>
              <article className="breakdown-material-card">
                <header><b>AI 复刻需要的素材</b><small>先准备素材，再进入自动化生产</small></header>
                <ul>
                  {materialChecklist.length ? materialChecklist.map((item, index) => <li key={`${item.name}-${index}`}><span className={item.required ? "required" : "optional"}>{item.required ? "必需" : "可选"}</span><div><b>{item.name}</b><small>{item.purpose || "待人工补充用途"}</small></div></li>) : <li className="empty">待人工补充素材清单</li>}
                </ul>
              </article>
            </div>
            <div className="breakdown-replication-advice">
              <div><b>复刻建议</b><small>审核通过后才回流知识规则</small></div>
              <ol>{(replicationAdvice.length ? replicationAdvice : ["先保留时间顺序、证据关系和可验证触发点，再替换主体素材。"]).map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ol>
            </div>
          </section>
        </section>
        <div className="breakdown-timeline-bar">{segments.map((segment) => <span key={segment.id} style={{ flex: Math.max(.5, segment.end - segment.start) }} title={`${breakdownClock(segment.start)} – ${breakdownClock(segment.end)}`}><i>{segment.title}</i></span>)}</div>
        <div className="breakdown-segment-list">{segments.map((segment, index) => {
          const signal = breakdownInsights?.segmentSignals?.[segment.id] || {};
          const labels = signal.labels || {};
          const expanded = expandedSegmentIds.has(segment.id);
          const reviewStatus = signal.reviewStatus || "review";
          const keepLevel = signal.keepLevel || "待校准";
          const updateLabel = (name, value) => updateSegmentSignal(segment.id, `labels.${name}`, value);
          return <article className={`breakdown-segment-card ${expanded ? "expanded" : ""}`} key={segment.id}>
            <button type="button" className="breakdown-segment-visual" onClick={() => seekSegment(segment)} title="播放这一段并定位到开始时间">
              {segment.thumbnail ? <img src={segment.thumbnail} alt={`第 ${index + 1} 段证据帧`}/> : <span><Eye/></span>}
              <b>{String(index + 1).padStart(2, "0")}</b><small>{breakdownClock(segment.start)}–{breakdownClock(segment.end)}</small><i><PlayCircle/></i>
            </button>
            <div className="breakdown-segment-main">
              <header><input value={segment.title} aria-label={`第 ${index + 1} 段标题`} onChange={(event) => updateSegment(segment.id, "title", event.target.value)}/><span>{signal.shotType || segment.tag || "待标注"}</span></header>
              <label><span>画面 / 口播摘要</span><textarea value={segment.summary} onChange={(event) => updateSegment(segment.id, "summary", event.target.value)}/></label>
              <label><span>讲解目的</span><input value={segment.purpose} onChange={(event) => updateSegment(segment.id, "purpose", event.target.value)}/></label>
              <div className="breakdown-segment-facts"><span>镜头：{signal.continuity || "连续镜头"}</span><span>证据：{signal.evidence?.frameAvailable ? "关键帧已捕获" : "待补充"}</span><span>置信度：{signal.evidence?.confidence === "medium" ? "中" : "低"}</span></div>
              {expanded && <div className="breakdown-signal-editor">
                <label><span>第一眼画面</span><input value={signal.firstLook || ""} placeholder="例如：人物正面 + 产品近景" onChange={(event) => updateSegmentSignal(segment.id, "firstLook", event.target.value)}/></label>
                <label><span>停留画面</span><input value={signal.holdVisual || ""} placeholder="例如：产品细节停留 2 秒" onChange={(event) => updateSegmentSignal(segment.id, "holdVisual", event.target.value)}/></label>
                <label><span>触发条件</span><input value={signal.trigger || ""} placeholder="例如：第一句结果承诺 / 前后对比出现" onChange={(event) => updateSegmentSignal(segment.id, "trigger", event.target.value)}/></label>
                <label><span>口播 / 文字证据</span><textarea value={signal.textEvidence || ""} placeholder={signal.spokenText ? signal.spokenText : "未转写时请人工补充证据"} onChange={(event) => updateSegmentSignal(segment.id, "textEvidence", event.target.value)}/></label>
                <div className="breakdown-signal-label-grid">
                  <label><span>主体</span><input value={labels.subject || ""} placeholder="人物 / 商品" onChange={(event) => updateLabel("subject", event.target.value)}/></label>
                  <label><span>商品 / USP</span><input value={labels.product || ""} placeholder="卖点或差异" onChange={(event) => updateLabel("product", event.target.value)}/></label>
                  <label><span>场景</span><input value={labels.scene || ""} placeholder="场景位置" onChange={(event) => updateLabel("scene", event.target.value)}/></label>
                  <label><span>动作</span><input value={labels.action || ""} placeholder="展示 / 对比 / 操作" onChange={(event) => updateLabel("action", event.target.value)}/></label>
                  <label><span>视觉风格</span><input value={labels.style || ""} placeholder="口播 / 近景 / 快切" onChange={(event) => updateLabel("style", event.target.value)}/></label>
                  <label><span>人群 / 需求</span><input value={labels.audience || ""} placeholder="目标人群与需求" onChange={(event) => updateLabel("audience", event.target.value)}/></label>
                </div>
                <label><span>内容模型</span><input value={labels.contentModel || ""} placeholder="结果、证据、对比、CTA…" onChange={(event) => updateLabel("contentModel", event.target.value)}/></label>
                <label><span>可复刻要素（用顿号分隔）</span><input value={(signal.replicableElements || []).join("、")} placeholder="人物、镜头、动作、商品" onChange={(event) => updateSegmentSignal(segment.id, "replicableElements", event.target.value.split(/[、,，]\s*/u).map((item) => item.trim()).filter(Boolean).slice(0, 12))}/></label>
                <label><span>最小内核学习说明</span><textarea value={signal.kernelLearning || ""} placeholder="这个镜头为什么成立，替换主体时必须保留什么" onChange={(event) => updateSegmentSignal(segment.id, "kernelLearning", event.target.value)}/></label>
                <label><span>审核备注</span><textarea value={signal.reviewNote || ""} placeholder="记录人工判断依据或待讨论问题" onChange={(event) => updateSegmentSignal(segment.id, "reviewNote", event.target.value)}/></label>
              </div>}
            </div>
            <footer>
              <button type="button" className="breakdown-detail-toggle" onClick={() => toggleSegmentDetails(segment.id)}><ChevronDown className={expanded ? "rotated" : ""}/>{expanded ? "收起标签与证据" : "标签与证据"}</button>
              <label className="breakdown-keep-select"><span>复刻判断</span><select value={keepLevel} onChange={(event) => updateSegmentSignal(segment.id, "keepLevel", event.target.value)}><option value="待校准">待校准</option><option value="必须保留">必须保留</option><option value="可替换">可替换</option><option value="加分">加分</option><option value="不适合">不适合</option></select></label>
              <div className="breakdown-review-actions" role="group" aria-label={`第 ${index + 1} 段审核状态`}>
                <button type="button" className={reviewStatus === "review" ? "active" : ""} onClick={() => updateSegmentSignal(segment.id, "reviewStatus", "review")}>待讨论</button>
                <button type="button" className={reviewStatus === "approved" ? "active approved" : "approved"} onClick={() => updateSegmentSignal(segment.id, "reviewStatus", "approved")}><Check/>通过</button>
                <button type="button" className={reviewStatus === "reconsider" ? "active reconsider" : "reconsider"} onClick={() => updateSegmentSignal(segment.id, "reviewStatus", "reconsider")}>复议</button>
                <button type="button" className={reviewStatus === "rejected" ? "active rejected" : "rejected"} onClick={() => updateSegmentSignal(segment.id, "reviewStatus", "rejected")}><X/>不符合</button>
              </div>
              <div className="breakdown-card-actions"><button type="button" onClick={() => copySegment(segment)}><Copy/>复制片段</button></div>
            </footer>
          </article>;
        })}</div>
      </div>}
    </main>
  </section>;
}

function KnowledgeLibrary({ notify, currentUser }) {
  const ownerKey = String(currentUser?.id || "unbound");
  const BREAKDOWN_RECORDS_STORAGE_KEY = scopedBreakdownKey("yingyan.video-breakdown.records", currentUser?.id);
  const BREAKDOWN_KNOWLEDGE_STORAGE_KEY = scopedBreakdownKey("yingyan.video-breakdown.knowledge", currentUser?.id);
  const [entries, setEntries] = useState(() => normalizeKnowledgeEntries(
    readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY),
    readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY),
  ));
  const [persistenceState, setPersistenceState] = useState("loading");
  const [filter, setFilter] = useState("all");
  const loadedOwnerKeyRef = useRef(null);
  const statuses = [{ key: "all", label: "全部" }, { key: "approved", label: "通过" }, { key: "review", label: "待审核" }, { key: "reconsider", label: "复议" }, { key: "rejected", label: "不符合" }];
  // Knowledge is a reusable method for the complete video. Segment-level
  // drafts from older versions remain stored for audit, but are excluded from
  // the library so a hook or opening beat can never appear as a knowledge item.
  const videoEntries = entries.filter(isWholeVideoKnowledge);
  const visible = videoEntries.filter((entry) => filter === "all" || (entry.status || "review") === filter);
  useEffect(() => {
    let active = true;
    const ownerChanged = loadedOwnerKeyRef.current != null && loadedOwnerKeyRef.current !== ownerKey;
    loadedOwnerKeyRef.current = ownerKey;
    const localRecords = readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY);
    const localEntries = normalizeKnowledgeEntries(readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY), localRecords);
    if (ownerChanged) {
      setEntries(localEntries);
      setFilter("all");
      setPersistenceState("loading");
    }
    (async () => {
      try {
        const payload = await getKnowledgeEntries({ limit: 200 });
        if (!active) return;
        let serverEntries = Array.isArray(payload?.entries) ? normalizeKnowledgeEntries(payload.entries, localRecords) : [];
        let migrationRateLimited = false;
        const serverById = new Map(serverEntries.map((entry) => [entry?.id, entry]));
        const entriesToSync = localEntries.filter((entry) => {
          if (!entry?.id) return false;
          const remote = serverById.get(entry.id);
          return !remote || knowledgeEntryTimestamp(entry) > knowledgeEntryTimestamp(remote);
        });
        if (entriesToSync.length) {
          // Migrate one record at a time.  Local snapshots can contain many
          // entries from older prototypes; firing all writes concurrently can
          // trip the API's rate limiter even though this path never calls a
          // model.  Keep failed items in the local fallback instead of
          // retrying them in a tight loop.
          const migration = await migrateBreakdownItems(
            entriesToSync,
            async (entry) => {
              const saved = await saveKnowledgeEntry(entry);
              return saved?.entry ? normalizeKnowledgeEntry(saved.entry, resolveKnowledgeSourceDuration(saved.entry, localRecords)) : null;
            },
            100,
          );
          const syncedIds = new Set(migration.items.map((entry) => entry?.id));
          serverEntries = mergeKnowledgeEntries([...migration.items, ...serverEntries.filter((entry) => !syncedIds.has(entry?.id))], localEntries);
          migrationRateLimited = migration.rateLimited;
        }
        serverEntries = normalizeKnowledgeEntries(mergeKnowledgeEntries(serverEntries, localEntries).slice(0, 200), localRecords);
        setEntries(serverEntries);
        writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, serverEntries);
        setPersistenceState(migrationRateLimited ? "degraded" : "server");
      } catch {
        if (!active) return;
        setPersistenceState("local");
        setEntries(localEntries);
      }
    })();
    return () => { active = false; };
  }, [BREAKDOWN_KNOWLEDGE_STORAGE_KEY, ownerKey]);

  const setStatus = async (id, status) => {
    const now = new Date().toISOString();
    const next = entries.map((entry) => entry.id === id ? { ...entry, status, reviewedAt: now, updatedAt: now } : entry);
    setEntries(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const payload = await updateKnowledgeEntryStatus(id, status);
      if (payload?.entry) {
        const persisted = normalizeKnowledgeEntry(payload.entry, resolveKnowledgeSourceDuration(payload.entry, readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY)));
        const synced = next.map((entry) => entry.id === id ? persisted : entry);
        setEntries(synced);
        writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, synced);
      }
      setPersistenceState("server");
    } catch (error) {
      setPersistenceState((current) => current === "server" ? "degraded" : current);
      notify?.(`状态已在本机更新，云端同步失败：${breakdownErrorMessage(error, "请求失败")}`);
    }
    notify?.("知识条目状态已更新");
  };
  const copy = async (entry) => {
    try { await navigator.clipboard.writeText(`${entry.title}\n${entry.summary}\n用途：${entry.purpose || ""}`); notify?.("知识条目已复制"); } catch { notify?.("复制失败，请手动选择文本"); }
  };
  return <section className="knowledge-library">
    <header className="knowledge-library-head"><div><span><Bookmark/></span><div><h2>知识沉淀</h2><p>每条知识对应一整条视频的方法论：钩子、风格、内容路线与可复用条件</p></div></div><div className="knowledge-library-head-meta"><b>{videoEntries.length} 条整片方法</b><small className={`breakdown-sync-state ${persistenceState}`}>{persistenceState === "server" ? "已同步" : persistenceState === "local" || persistenceState === "degraded" ? "本机暂存" : "同步中"}</small></div></header>
    {(persistenceState === "degraded" || persistenceState === "local") && <p className="knowledge-sync-notice" role="status"><Info/>{persistenceState === "degraded" ? "云端同步暂时停止；本机记录仍保留。稍后可手动进入页面重试。" : "当前无法连接云端；本机记录仍保留。恢复连接后可重新进入页面同步。"}</p>}
    <nav className="knowledge-filter" aria-label="知识审核状态">{statuses.map((item) => <button type="button" className={filter === item.key ? "active" : ""} key={item.key} onClick={() => setFilter(item.key)}>{item.label}<small>{item.key === "all" ? videoEntries.length : videoEntries.filter((entry) => (entry.status || "review") === item.key).length}</small></button>)}</nav>
    {!visible.length ? <div className="knowledge-library-empty"><Bookmark/><h3>还没有整片视频方法</h3><p>拆解结果会保留可复用的方法草稿，待后续审核与沉淀流程确认后再进入这里。</p></div> : <div className="knowledge-library-grid">{visible.map((entry) => <article key={entry.id}><header><span>{entry.domain || "短视频运营"}</span><time>{formatDate(entry.createdAt, true)}</time></header><h3>{entry.title}</h3><div className="knowledge-attributes"><span>来源视频：{entry.sourceName || "本地视频"}</span><span>整体逻辑：{entry.overallLogic || "待补充"}</span><span>目标受众：{entry.audience || entry.targetSubject || "待补充"}</span><span>内容路线：{entry.contentRoute || entry.applicability || "待补充"}</span><span>整体风格：{entry.stylePattern || "待补充"}</span><span>整片钩子：{entry.hookPattern || "待补充"}</span><span>结构：{entry.structurePattern || "待补充"}</span></div><p>{entry.summary}</p><small className="knowledge-purpose">复用条件：{entry.reuseConditions || entry.reuseMethod || entry.purpose || "待补充"}</small><footer><span className={`knowledge-status-pill ${entry.status || "review"}`}>{entry.status === "approved" ? "通过" : entry.status === "reconsider" ? "复议" : entry.status === "rejected" ? "不符合" : "待审核"}</span><div><button type="button" onClick={() => setStatus(entry.id, "approved")}>通过</button><button type="button" onClick={() => setStatus(entry.id, "reconsider")}>复议</button><button type="button" onClick={() => setStatus(entry.id, "rejected")}>不符合</button><button type="button" onClick={() => copy(entry)}><Copy/>复制</button></div></footer></article>)}</div>}
  </section>;
}

export function DataCollection({ notify, mode = "resolver", currentUser = null }) {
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
  const requestId = useRef(0);
  const loginPollId = useRef(0);
  const submitButtonRef = useRef(null);
  const recognition = useMemo(() => identifyUrl(url), [url]);
  const collector = typeof window !== "undefined" ? window.desktopApp?.collector : null;
  const loginPlatform = recognition.platform || parsedTarget?.platform || "douyin";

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
    if (mode !== "resolver" || !loginPlatform) return undefined;
    let active = true;
    setPlatformLoginStatus(previous => ({ ...previous, state: "checking" }));
    getCollectorWebLoginStatus(loginPlatform, collectorMode).then(payload => {
      if (active) setPlatformLoginStatus(payload || { state: "unknown", authenticated: false });
    }).catch(caught => {
      if (active) setPlatformLoginStatus({ state: "error", authenticated: false, message: caught?.message || "登录状态检测失败" });
    });
    return () => { active = false; };
  }, [collectorMode, loginPlatform, mode]);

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
    setUrl(record.sourceUrl || record.canonicalUrl || "");
    setParsedTarget(target);
    setResult(normalizedResult(record.result, target, record.sourceUrl));
    setSelectedRecordId(record.id);
    setError(null);
    setLoginDialog(null);
    setStatus("result");
  };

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
      // Both extraction strategies intentionally share the same owner-scoped
      // backend browser profile. The mode changes how the page is inspected,
      // never which Cookie jar is used.
      transport: "web",
      platform: target.platform,
      platformLabel: target.platformLabel || recognition.platformLabel || "平台",
      target,
    });
  };

  const dismissLoginDialog = () => {
    loginPollId.current += 1;
    setLoginDialog(null);
    requestAnimationFrame(() => submitButtonRef.current?.focus());
  };

  const resolveWebPage = async (target, submittedUrl, currentRequest) => {
    setStatus("resolving");
    try {
      // Xiaohongshu's short-lived xsec query is useful only for the authenticated
      // source navigation. The backend strips it before persistence or response.
      const resolutionUrl = target.platform === "xiaohongshu"
        ? submittedUrl
        : target.canonicalUrl || submittedUrl;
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
        openLoginDialog(target, "login");
        return;
      }
      if (["challenge_required", "CHALLENGE_REQUIRED"].includes(code)) {
        openLoginDialog(target, "verification");
        return;
      }
      throw caught;
    }
  };

  const waitForWebLogin = async (dialogState, currentRequest) => {
    const pollId = loginPollId.current + 1;
    loginPollId.current = pollId;
    let consecutiveFailures = 0;
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 1800));
      if (pollId !== loginPollId.current || currentRequest !== requestId.current) return;
      try {
        const loginStatus = await getCollectorWebLoginStatus(dialogState.platform, collectorMode);
        consecutiveFailures = 0;
        if (pollId !== loginPollId.current || currentRequest !== requestId.current) return;
        if (loginStatus?.state === "challenge_required") {
          loginPollId.current += 1;
          setStatus("idle");
          setLoginDialog(previous => previous ? { ...previous, mode: "verification" } : previous);
          return;
        }
        if (loginStatus?.authenticated) {
          setPlatformLoginStatus(loginStatus);
          loginPollId.current += 1;
          setLoginDialog(null);
          await resolveWebPage(dialogState.target, url.trim(), currentRequest);
          return;
        }
        setLoginDialog(previous => previous ? {
          ...previous,
          mode: loginStatus?.state === "waiting_confirmation"
            ? "waiting_confirmation"
            : loginStatus?.state === "qr_expired"
              ? "qr_expired"
              : "web_qr",
          qrCode: loginStatus?.qrCode || previous.qrCode,
          expiresAt: loginStatus?.expiresAt || previous.expiresAt,
        } : previous);
      } catch (caught) {
        if (pollId !== loginPollId.current) return;
        if (["REQUEST_TIMEOUT", "CLIENT_TIMEOUT"].includes(caught?.code)) {
          // A timed-out status probe must not keep issuing another probe while
          // the isolated browser is unresponsive. End the dialog visibly so
          // the employee can retry once the local service/platform recovers.
          setLoginDialog(null);
          setError({
            message: caught.message || "平台登录状态检查超时，请确认本地服务和网络后重试",
            code: caught.code,
          });
          setStatus("error");
          return;
        }
        consecutiveFailures += 1;
        if ((!caught?.status || caught.status >= 500) && consecutiveFailures < 3) continue;
        setLoginDialog(null);
        setError({ message: caught?.message || "无法检查平台登录状态", code: caught?.payload?.code || "LOGIN_STATUS_FAILED" });
        setStatus("error");
        return;
      }
    }
    if (pollId === loginPollId.current) {
      setLoginDialog(previous => previous ? { ...previous, mode: "qr_expired" } : previous);
    }
  };

  const runExtraction = async () => {
    const submittedUrl = url.trim();
    if (recognition.state !== "valid") {
      setError({ message: recognition.message || "请先输入受支持的视频链接", code: "INVALID_URL" });
      setStatus("error");
      return;
    }

    const currentRequest = requestId.current + 1;
    requestId.current = currentRequest;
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
      if (target?.access) setPlatformLoginStatus(target.access);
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
    if (!current) return;
    setLoginDialog({ ...current, mode: "opening" });
    try {
      const loginStatus = await startCollectorWebLogin(current.target.canonicalUrl || url.trim(), collectorMode);
      setPlatformLoginStatus(loginStatus || { state: "login_required", authenticated: false });
      if (loginStatus?.authenticated) {
        setPlatformLoginStatus(loginStatus);
        setLoginDialog(null);
        await resolveWebPage(current.target, url.trim(), requestId.current);
        return;
      }
      const nextDialog = {
        ...current,
        mode: loginStatus?.state === "waiting_confirmation" ? "waiting_confirmation" : "web_qr",
        qrCode: loginStatus?.qrCode || "",
        expiresAt: loginStatus?.expiresAt || null,
      };
      setLoginDialog(nextDialog);
      void waitForWebLogin(nextDialog, requestId.current);
    } catch (caught) {
      const code = caught?.payload?.code || caught?.code;
      if (["challenge_required", "CHALLENGE_REQUIRED"].includes(code)) {
        setStatus("idle");
        setLoginDialog({ ...current, mode: "verification" });
        return;
      }
      setLoginDialog(null);
      setError({ message: caught?.message || "无法启动网页登录", code: caught?.payload?.code || "WEB_LOGIN_FAILED" });
      setStatus("error");
    }
  };

  const openVerification = async () => {
    await startLogin();
  };

  const refreshPlatformLoginStatus = async () => {
    if (!loginPlatform) return;
    setLoginAction("checking");
    setPlatformLoginStatus(previous => ({ ...previous, state: "checking" }));
    try {
      const payload = await getCollectorWebLoginStatus(loginPlatform, collectorMode);
      setPlatformLoginStatus(payload || { state: "unknown", authenticated: false });
      notify?.(payload?.authenticated ? `${payload.platformLabel || "平台"}已登录` : `${payload?.platformLabel || "平台"}当前未登录`);
    } catch (caught) {
      setPlatformLoginStatus({ state: "error", authenticated: false, message: caught?.message || "登录状态检测失败" });
      notify?.(caught?.message || "无法检测平台登录状态");
    } finally {
      setLoginAction("");
    }
  };

  const clearLoginAndRelogin = async () => {
    if (loginPlatform !== "douyin") {
      notify?.("当前只支持重置抖音的隔离登录会话");
      return;
    }
    const target = parsedTarget?.platform === loginPlatform
      ? parsedTarget
      : recognition.state === "valid" ? recognition : null;
    setLoginAction("clearing");
    loginPollId.current += 1;
    setLoginDialog(null);
    try {
      const cleared = await clearCollectorWebLogin(loginPlatform, collectorMode);
      setPlatformLoginStatus(cleared || { state: "login_cleared", authenticated: false });
      notify?.("已清除当前用户的抖音登录态，正在重新建立会话");
      if (!target) return;
      const dialogState = {
        mode: "opening",
        transport: "web",
        platform: target.platform,
        platformLabel: target.platformLabel || "抖音",
        target,
      };
      setLoginDialog(dialogState);
      const loginStatus = await startCollectorWebLogin(target.canonicalUrl || url.trim(), collectorMode);
      if (loginStatus?.authenticated) {
        setPlatformLoginStatus(loginStatus);
        setLoginDialog(null);
        return;
      }
      const nextDialog = {
        ...dialogState,
        mode: loginStatus?.state === "waiting_confirmation" ? "waiting_confirmation" : "web_qr",
        qrCode: loginStatus?.qrCode || "",
        expiresAt: loginStatus?.expiresAt || null,
      };
      setLoginDialog(nextDialog);
      void waitForWebLogin(nextDialog, requestId.current);
    } catch (caught) {
      setLoginDialog(null);
      setPlatformLoginStatus({ state: "error", authenticated: false, message: caught?.message || "重置登录态失败" });
      setError({ message: caught?.message || "无法清除登录态并重新登录", code: caught?.payload?.code || "LOGIN_RESET_FAILED" });
      setStatus("error");
    } finally {
      setLoginAction("");
    }
  };

  const downloadVideo = async () => {
    const asset = result?.downloadAsset || result?.localAsset;
    if (!asset?.localUrl) return;
    setDownloading(true);
    try {
      if (!collector?.saveMedia || !/^yingyan-media:\/\/asset\//.test(String(asset.localUrl || ""))) {
        const downloadUrl = new URL(asset.localUrl, window.location.href);
        downloadUrl.searchParams.set("download", "1");
        downloadUrl.searchParams.set("filename", result.title || "提取视频");
        const anchor = document.createElement("a");
        anchor.href = downloadUrl.href;
        anchor.download = "";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        notify?.("已开始下载视频");
        return;
      }
      const saved = await collector.saveMedia({
        localUrl: asset.localUrl,
        suggestedName: result.title || "提取视频",
      });
      if (saved?.saved) notify?.("视频已保存到所选位置");
      else if (saved?.state !== "cancelled") notify?.("未能保存视频，请重试");
    } catch (caught) {
      notify?.(caught?.message || "保存视频失败");
    } finally {
      setDownloading(false);
    }
  };

  const processing = ["parsing", "checking", "resolving"].includes(status);
  const loginChecking = platformLoginStatus.state === "checking" || loginAction === "checking";
  const loginStatusLabel = loginChecking
    ? "检测中"
    : platformLoginStatus.authenticated
      ? "已登录"
      : platformLoginStatus.state === "error"
        ? "状态异常"
        : platformLoginStatus.state === "login_cleared"
          ? "已清除"
          : "未登录";
  return <section className="data-collection-shell">
    {mode === "breakdown" ? <VideoBreakdown notify={notify} currentUser={currentUser}/> : mode === "knowledge" ? <KnowledgeLibrary notify={notify} currentUser={currentUser}/> : <section className="data-collection-layout">
    <section className="data-input-panel">
      <header className="data-panel-head">
        <div><span><Link2 /></span><div><h2>链接解析</h2><p>按固定 URL 规则识别作品</p></div></div>
        <small>单链接</small>
      </header>
      <div className="data-input-body">
        <div className="data-url-field">
          <span><label htmlFor="collector-video-url">视频链接</label><small>抖音 / 小红书网页解析 · 快手 URL 识别</small></span>
          <div className={recognition.state === "invalid" ? "invalid" : recognition.state === "valid" ? "valid" : recognition.state === "selection_required" ? "selection-required" : ""}>
            <textarea
              id="collector-video-url"
              value={url}
              spellCheck="false"
              placeholder="粘贴完整的视频作品链接"
              onChange={event => {
                requestId.current += 1;
                loginPollId.current += 1;
                setUrl(event.target.value);
                setParsedTarget(null);
                setStatus("idle");
                setError(null);
                setResult(null);
                setSelectedRecordId(null);
                setLoginDialog(null);
              }}
            />
            <button type="button" onClick={pasteUrl}><Clipboard />粘贴</button>
          </div>
        </div>
        <RecognitionSummary recognition={recognition} target={parsedTarget} onCopy={copyValue} />
        <div className="data-login-note data-collector-mode-card">
          <div className="data-collector-mode-head">
            <div><LockKeyhole /><span><b>解析模式</b><small>抖音链接会先统一转换为 /video/内容ID</small></span></div>
            <span className={`data-login-state ${platformLoginStatus.authenticated ? "authenticated" : platformLoginStatus.state === "error" ? "error" : ""}`}><i/>{loginStatusLabel}</span>
          </div>
          <div className="data-collector-mode-switch" role="group" aria-label="选择视频解析模式">
            <button type="button" className={collectorMode === "smart" ? "active" : ""} aria-pressed={collectorMode === "smart"} disabled={processing || Boolean(loginAction)} onClick={() => { loginPollId.current += 1; setLoginDialog(null); setCollectorMode("smart"); }}><Sparkles/><span><b>智能模式</b><small>CDP 无头浏览器</small></span></button>
            <button type="button" className={collectorMode === "traditional" ? "active" : ""} aria-pressed={collectorMode === "traditional"} disabled={processing || Boolean(loginAction)} onClick={() => { loginPollId.current += 1; setLoginDialog(null); setCollectorMode("traditional"); }}><Link2/><span><b>传统模式</b><small>页面渲染解析</small></span></button>
          </div>
          <p>{collectorMode === "smart" ? "两种模式共享当前用户登录态。智能模式通过 CDP 优先获取详情接口与真实媒体流。" : "两种模式共享当前用户登录态。传统模式仅使用页面渲染与 DOM 规则作为兼容回退。"}</p>
          <div className="data-login-actions">
            <button type="button" disabled={loginChecking} onClick={refreshPlatformLoginStatus}>{loginChecking ? <LoaderCircle className="data-spinner"/> : <RefreshCw/>}检测登录状态</button>
            <button type="button" className="danger" disabled={loginChecking || loginPlatform !== "douyin"} onClick={clearLoginAndRelogin}>{loginAction === "clearing" ? <LoaderCircle className="data-spinner"/> : <X/>}清除并重新登录</button>
          </div>
        </div>
      </div>
      <footer className="data-submit-bar">
        <p>{recognition.state === "selection_required" ? <Info /> : <ShieldCheck />}{recognition.state === "selection_required" ? "请先在列表中打开目标作品，再复制带 modal_id 的链接" : collectorMode === "smart" ? "智能模式·CDP 隔离无头会话" : "传统模式·页面渲染解析"}</p>
        <button ref={submitButtonRef} type="button" disabled={processing || recognition.state !== "valid"} onClick={runExtraction}>
          {processing ? <LoaderCircle className="data-spinner" /> : <ScanSearch />}
          {processing ? "正在解析" : recognition.state === "selection_required" ? "需先打开具体作品" : "开始解析"}
          {!processing && recognition.state !== "selection_required" && <ArrowRight />}
        </button>
      </footer>
    </section>

    <section className="data-result-panel">
      <header className="data-result-head">
        <div><h2>视频详情</h2><span>{status === "result" ? "已完成" : processing ? "处理中" : "等待任务"}</span></div>
        <small>只展示真实页面数据</small>
      </header>
      <RecordRail
        records={records}
        selectedRecordId={selectedRecordId}
        loading={recordsLoading}
        onSelect={selectRecord}
      />
      <div className="data-result-surface">
        {status === "idle" && <EmptyResult />}
        {processing && <ProgressResult status={status} platformLabel={(parsedTarget || recognition).platformLabel} />}
        {status === "error" && <ErrorResult error={error} retry={runExtraction} />}
        {status === "result" && result && <VideoResult result={result} onDownload={downloadVideo} downloading={downloading} />}
      </div>
    </section>

    <LoginDialog
      dialog={loginDialog}
      onClose={dismissLoginDialog}
      onLogin={startLogin}
      onRetry={openVerification}
    />
    </section>}
  </section>;
}
