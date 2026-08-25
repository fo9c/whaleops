import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AudioLines,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  CalendarDays,
  Check,
  CheckCircle2,
  Clipboard,
  Clock3,
  Copy,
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
  UserRound,
  X,
} from "lucide-react";
import {
  apiRequest,
  createClientId,
  getCollectorRecords,
  getCollectorWebLoginStatus,
  getKnowledgeEntries,
  getVideoBreakdownRecords,
  getProvider,
  parseCollectorUrl,
  resolveCollectorVideo,
  saveCollectorRecord,
  saveKnowledgeEntry,
  saveVideoBreakdownRecord,
  startCollectorWebLogin,
  streamApiRequest,
  updateKnowledgeEntryStatus,
  uploadBinary,
} from "./api.js";
import { CreditCostGroup } from "./credit-preview.jsx";
import { buildBreakdownInsights } from "./video-breakdown-insights.js";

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
  if (electronMedia) return electronMedia;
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
    ["parsing", "识别链接", "确认平台、链接类型和内容 ID"],
    ["checking", "检查登录态", `读取${platformLabel || "平台"}独立会话状态`],
    ["resolving", "解析作品页面", "读取已渲染的结构化视频信息"],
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
                platformLabel: record.platform === "douyin" ? "抖音" : record.platform === "xiaohongshu" ? "小红书" : "短视频平台",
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
  const safeDuration = Math.max(8, Number(durationSeconds) || 8);
  const count = Math.min(BREAKDOWN_BEATS.length, Math.max(4, Math.ceil(safeDuration / 9)));
  const slice = safeDuration / count;
  return BREAKDOWN_BEATS.slice(0, count).map(([title, summary, tag], index) => ({
    id: `beat-${index + 1}`,
    start: Math.round(index * slice * 10) / 10,
    end: Math.round(Math.min(safeDuration, (index + 1) * slice) * 10) / 10,
    title,
    summary,
    purpose: index === 0 ? "建立观看理由" : index === count - 1 ? "引导继续行动" : "推进信息与说服",
    tag,
  }));
}

function waitForVideoSeek(video, time) {
  const safeTime = Math.max(0, Math.min(Math.max(0, video.duration - 0.08), Number(time) || 0));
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
  const duration = Math.max(1, Number(durationSeconds) || 1);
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
      const time = sampleCount === 1 ? 0 : (duration - .1) * index / (sampleCount - 1);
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

  const segmentCount = Math.min(BREAKDOWN_BEATS.length, Math.max(4, Math.ceil(duration / 45)));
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
  const boundaries = [0, ...selectedCuts.sort((a, b) => a - b), duration];
  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1];
    const [title, summary, tag] = BREAKDOWN_BEATS[index] || [`镜头段 ${index + 1}`, "根据关键帧补充画面与文案摘要", "镜头"];
    const frame = nearestFrame(frames, start + (end - start) * .35);
    return {
      id: `beat-${index + 1}-${Math.round(start * 10)}`,
      start: Math.round(start * 10) / 10,
      end: Math.round(end * 10) / 10,
      title,
      summary,
      purpose: index === 0 ? "建立观看理由" : index === boundaries.length - 2 ? "引导继续行动" : "推进信息与说服",
      tag,
      thumbnail: frame?.thumbnail || "",
      visualDifference: frame?.difference || 0,
    };
  });
}

function segmentTranscript(transcriptText, speechSegments, visualSegments) {
  const speech = Array.isArray(speechSegments) ? speechSegments : [];
  if (speech.length) return visualSegments.map((segment) => {
    const text = speech.filter((item) => {
      const start = Number(item.start) / 1000;
      const end = Number(item.end) / 1000;
      return Number.isFinite(start) && Number.isFinite(end) && end >= segment.start && start <= segment.end;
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

// The backend intentionally rejects data URLs and raw media bytes. Keep the
// renderer-only thumbnail out of the payload while preserving all editable
// analysis fields and enough metadata to restore the record later.
function breakdownRecordPayload(record) {
  const segments = Array.isArray(record?.segments)
    ? record.segments.map(({ thumbnail: _thumbnail, ...segment }) => segment)
    : [];
  return {
    id: record?.id,
    stableKey: String(record?.stableKey || `${record?.sourceName || "video"}:${record?.sourceByteSize || record?.facts?.size || 0}`),
    sourceName: record?.sourceName || "本地视频",
    sourceMimeType: record?.sourceMimeType || "video/*",
    sourceByteSize: Number(record?.sourceByteSize || record?.facts?.size || 0) || 0,
    facts: record?.facts && typeof record.facts === "object" ? record.facts : {},
    transcript: String(record?.transcript || ""),
    segments,
    analysisStatus: ["draft", "ready", "failed"].includes(record?.analysisStatus)
      ? record.analysisStatus
      : "ready",
  };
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

function mergeBreakdownThumbnails(records, localRecords) {
  const serverRecords = Array.isArray(records) ? records : [];
  const localItems = Array.isArray(localRecords) ? localRecords.filter((item) => item?.stableKey) : [];
  const byKey = new Map(localItems.map((item) => [item.stableKey, item]));
  const serverKeys = new Set(serverRecords.map((item) => item?.stableKey).filter(Boolean));
  const combined = [...serverRecords, ...localItems.filter((item) => !serverKeys.has(item.stableKey))];
  return combined.map((record) => {
    const local = byKey.get(record.stableKey);
    if (!local) return record;
    const localSegments = new Map((local.segments || []).map((segment) => [segment.id, segment.thumbnail || ""]));
    return {
      ...record,
      segments: (record.segments || []).map((segment) => ({
        ...segment,
        ...(localSegments.get(segment.id) ? { thumbnail: localSegments.get(segment.id) } : {}),
      })),
    };
  });
}

function normalizeKnowledgeEntry(entry) {
  const metadata = entry?.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
    ? entry.metadata
    : {};
  return {
    status: "review",
    domain: "短视频运营",
    ...entry,
    metadata,
    targetSubject: String(entry?.targetSubject || metadata.targetSubject || "").trim(),
    reuseMethod: String(entry?.reuseMethod || metadata.reuseMethod || entry?.purpose || "").trim(),
    reviewNote: String(entry?.reviewNote || metadata.reviewNote || "").trim(),
    title: String(entry?.title || "").trim(),
    summary: String(entry?.summary || "").trim(),
    purpose: String(entry?.purpose || "").trim(),
    tag: String(entry?.tag || "").trim(),
  };
}

function mergeKnowledgeEntries(serverEntries, localEntries) {
  const server = Array.isArray(serverEntries) ? serverEntries : [];
  const local = Array.isArray(localEntries) ? localEntries : [];
  const ids = new Set(server.map((entry) => entry?.id).filter(Boolean));
  return [...server, ...local.filter((entry) => entry?.id && !ids.has(entry.id))];
}

function transcriptSourceLabel(source) {
  if (source === "asr") return "真实语音识别结果";
  if (source === "local") return "本地结构骨架（未转写）";
  if (source === "unknown") return "历史记录 · 来源未标记";
  return "等待口播识别";
}

function breakdownErrorMessage(error, fallback = "拆解失败，请稍后重试") {
  const status = Number(error?.status || error?.payload?.status || 0);
  const message = String(error?.message || "");
  if (status === 429 || /429|too many requests|请求过于频繁|rate.?limit/i.test(message)) {
    return "服务暂时繁忙（429），本次没有自动重复提交；可以稍后手动重试，或继续使用本地结构（免费）。";
  }
  return message || fallback;
}

function VideoBreakdown({ notify }) {
  const [file, setFile] = useState(null);
  const [source, setSource] = useState("");
  const [facts, setFacts] = useState(null);
  const [segments, setSegments] = useState([]);
  const [transcript, setTranscript] = useState("");
  const [transcriptSource, setTranscriptSource] = useState("none");
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [analysisStage, setAnalysisStage] = useState("idle");
  const [analysisError, setAnalysisError] = useState("");
  const [provider, setProvider] = useState(null);
  const [asrModels, setAsrModels] = useState([]);
  const [asrRun, setAsrRun] = useState(null);
  // Keep the free, local pass as the default so an employee never spends
  // credits accidentally. Real ASR remains an explicit second choice.
  const [analysisMode, setAnalysisMode] = useState("local");
  const [history, setHistory] = useState(() => readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY));
  const [selectedHistoryId, setSelectedHistoryId] = useState(null);
  const [knowledge, setKnowledge] = useState(() => readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY).map(normalizeKnowledgeEntry));
  const [persistenceState, setPersistenceState] = useState("loading");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const videoRef = useRef(null);
  const appliedRunRef = useRef("");
  const fileRef = useRef(file);
  const fileKeyRef = useRef("");
  const sourceRef = useRef(source);
  const metadataKeyRef = useRef("");
  const scanTokenRef = useRef(0);
  const restoreTokenRef = useRef(0);
  const persistTimerRef = useRef(null);
  const pendingPersistRef = useRef(null);
  const asrPollStateRef = useRef({ id: "", failures: 0 });
  const historyRef = useRef(history);
  const knowledgeRef = useRef(knowledge);

  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { knowledgeRef.current = knowledge; }, [knowledge]);
  useEffect(() => { sourceRef.current = source; }, [source]);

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
    const cached = await readCachedBreakdownVideo(record.stableKey);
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
    const localRecords = readBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY);
    const localKnowledge = readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY).map(normalizeKnowledgeEntry);
    (async () => {
      try {
        const [recordPayload, knowledgePayload] = await Promise.all([
          getVideoBreakdownRecords(100),
          getKnowledgeEntries({ limit: 200 }),
        ]);
        if (!active) return;
        let serverRecords = Array.isArray(recordPayload?.records) ? recordPayload.records : [];
        let serverKnowledge = Array.isArray(knowledgePayload?.entries)
          ? knowledgePayload.entries.map(normalizeKnowledgeEntry)
          : [];
        let migrationRateLimited = false;

        // Migrate device-local records once. The stable key makes retries
        // idempotent and the backend remains the source of truth afterwards.
        const recordKeys = new Set(serverRecords.map((item) => item.stableKey));
        const missingRecords = localRecords.filter((item) => item?.stableKey && !recordKeys.has(item.stableKey));
        if (missingRecords.length) {
          const migration = await migrateBreakdownItems(
            missingRecords,
            async (item) => (await saveVideoBreakdownRecord(breakdownRecordPayload(item)))?.record || null,
            50,
          );
          migrationRateLimited ||= migration.rateLimited;
          serverRecords = [...migration.items, ...serverRecords];
        }

        const knowledgeIds = new Set(serverKnowledge.map((item) => item.id));
        const missingKnowledge = localKnowledge.filter((item) => item?.id && !knowledgeIds.has(item.id));
        if (missingKnowledge.length) {
          const migration = await migrateBreakdownItems(
            missingKnowledge,
            async (item) => (await saveKnowledgeEntry({
              ...item,
              sourceRecordId: item.sourceRecordId || serverRecords.find((record) => record.stableKey === item.stableKey)?.id || null,
            }))?.entry || null,
            100,
          );
          migrationRateLimited ||= migration.rateLimited;
          serverKnowledge = [...migration.items, ...serverKnowledge];
        }

        const mergedRecords = mergeBreakdownThumbnails(serverRecords, localRecords)
          .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
          .slice(0, 100);
        setHistory(mergedRecords);
        setKnowledge(serverKnowledge.slice(0, 200));
        if (!fileRef.current && mergedRecords[0]) {
          const latest = mergedRecords[0];
          setFacts(latest.facts || null);
          setSegments(latest.segments || []);
          setTranscript(latest.transcript || "");
          setTranscriptSource(latest.facts?.transcriptSource || (latest.transcript ? "unknown" : "none"));
          setSelectedHistoryId(latest.id);
          setAnalysisStage(latest.analysisStatus === "failed" ? "failed" : latest.analysisStatus === "ready" ? "ready" : "idle");
          metadataKeyRef.current = latest.stableKey || "";
          void restoreCachedVideo(latest);
        }
        writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, mergeBreakdownThumbnails(mergedRecords, localRecords));
        writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, serverKnowledge.slice(0, 200));
        setPersistenceState(migrationRateLimited ? "degraded" : "server");
      } catch {
        if (!active) return;
        setPersistenceState("local");
        // Keep the already-loaded local snapshot visible. This is a fallback,
        // not the authoritative path when the backend is available.
        setHistory(localRecords);
        setKnowledge(localKnowledge);
        if (!fileRef.current && localRecords[0]) {
          const latest = localRecords[0];
          setFacts(latest.facts || null);
          setSegments(latest.segments || []);
          setTranscript(latest.transcript || "");
          setTranscriptSource(latest.facts?.transcriptSource || (latest.transcript ? "unknown" : "none"));
          setSelectedHistoryId(latest.id);
          setAnalysisStage(latest.analysisStatus === "failed" ? "failed" : latest.analysisStatus === "ready" ? "ready" : "idle");
          metadataKeyRef.current = latest.stableKey || "";
          void restoreCachedVideo(latest);
        }
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!["queued", "running"].includes(asrRun?.taskStatus)) return undefined;
    let active = true;
    let timer = null;
    const pollState = asrPollStateRef.current;
    if (pollState.id !== asrRun.id) {
      pollState.id = asrRun.id;
      pollState.failures = 0;
    }
    const refresh = async () => {
      try {
        const result = await apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(asrRun.id)}/refresh`, { method: "POST" });
        if (!active) return;
        pollState.failures = 0;
        setAsrRun(result.run);
        if (["queued", "running"].includes(result.run?.taskStatus)) timer = window.setTimeout(refresh, 4_000);
      } catch (error) {
        if (!active) return;
        pollState.failures += 1;
        const isRateLimited = error?.status === 429 || /429|too many requests|请求过于频繁/i.test(String(error?.message || ""));
        if (isRateLimited && pollState.failures <= 5) {
          const delay = Math.min(30_000, error.retryAfterMs || 4_000 * (2 ** (pollState.failures - 1)));
          setAnalysisError(`服务暂时繁忙（429），不会重新提交任务；${Math.ceil(delay / 1000)} 秒后再检查一次。`);
          timer = window.setTimeout(refresh, delay);
          return;
        }
        setAnalysisStage("failed");
        setAnalysisError(isRateLimited ? "登录或识别服务持续繁忙（429），已停止自动重试；可稍后手动重试，或使用本地结构（免费）。" : error.message);
      }
    };
    timer = window.setTimeout(refresh, 4_000);
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [asrRun?.id, asrRun?.taskStatus]);

  function chooseFile(nextFile) {
    if (!nextFile) return;
    if (!nextFile.type.startsWith("video/")) { notify?.("请上传 MP4、MOV 或其他视频文件"); return; }
    if (nextFile.size > 500 * 1024 * 1024) { notify?.("拆解视频不能超过 500MB"); return; }
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    pendingPersistRef.current = null;
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    const nextSource = URL.createObjectURL(nextFile);
    const stableKey = `${nextFile.name}:${nextFile.size}:${nextFile.lastModified}`;
    setFile(nextFile);
    fileRef.current = nextFile;
    fileKeyRef.current = stableKey;
    metadataKeyRef.current = "";
    sourceRef.current = nextSource;
    setSource(nextSource);
    setFacts(null);
    setSegments([]);
    setTranscript("");
    setTranscriptSource("none");
    setAsrRun(null);
    setAnalysisStage("idle");
    setAnalysisError("");
    setScanProgress(0);
    setSelectedHistoryId(null);
    void cacheBreakdownVideo(stableKey, nextFile);
  }

  async function readMetadata() {
    const video = videoRef.current;
    const currentFile = fileRef.current;
    if (!video || !currentFile || !Number.isFinite(video.duration)) return;
    const stableKey = `${currentFile.name}:${currentFile.size}:${currentFile.lastModified}`;
    if (metadataKeyRef.current === stableKey || scanning) return;
    metadataKeyRef.current = stableKey;
    const scanToken = scanTokenRef.current + 1;
    scanTokenRef.current = scanToken;
    const duration = Math.max(1, video.duration);
    const nextFacts = { duration, width: video.videoWidth, height: video.videoHeight, size: currentFile.size, analysis: "本地关键帧扫描" };
    setFacts(nextFacts);
    setScanning(true);
    setScanProgress(0);
    try {
      const scanned = await scanLocalVideo(video, duration, (progress) => {
        if (scanToken === scanTokenRef.current) setScanProgress(progress);
      });
      if (scanToken !== scanTokenRef.current || fileRef.current !== currentFile) return;
      const nextSegments = scanned.length ? scanned : localBreakdownSegments(duration);
      setSegments(nextSegments);
      void persistAnalysisRecord(nextSegments, "", null, "none", nextFacts);
      notify?.(`已完成 ${nextSegments.length} 段真实关键帧扫描，可继续识别口播文案`);
    } catch (error) {
      if (scanToken !== scanTokenRef.current || fileRef.current !== currentFile) return;
      const nextSegments = localBreakdownSegments(duration);
      setSegments(nextSegments);
      void persistAnalysisRecord(nextSegments, "", null, "none", nextFacts);
      setAnalysisError(error.message);
      notify?.(`关键帧扫描未完成，已保留时间骨架：${error.message}`);
    } finally {
      if (scanToken === scanTokenRef.current) {
        setScanning(false);
        setScanProgress(100);
      }
    }
  }

  async function persistRecord(record, { quiet = false, select = true } = {}) {
    if (!record) return null;
    const localRecord = { ...record, updatedAt: record.updatedAt || new Date().toISOString() };
    const payload = breakdownRecordPayload(localRecord);
    try {
      const response = await saveVideoBreakdownRecord(payload);
      const persisted = response?.record ? {
        ...localRecord,
        ...response.record,
        // Keep session-only thumbnails when the server intentionally omits
        // them from its durable payload.
        segments: mergeBreakdownThumbnails([response.record], [localRecord])[0]?.segments
          || localRecord.segments
          || [],
      } : localRecord;
      const next = [persisted, ...historyRef.current.filter((item) => item.id !== persisted.id && item.stableKey !== persisted.stableKey)].slice(0, 100);
      historyRef.current = next;
      setHistory(next);
      writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
      if (select) setSelectedHistoryId(persisted.id);
      setPersistenceState("server");
      return persisted;
    } catch (error) {
      setPersistenceState((current) => current === "server" ? "degraded" : current);
      if (!quiet) notify?.(`拆解结果已保存在本机，但云端记录暂时不可用：${breakdownErrorMessage(error, "请求失败")}`);
      return null;
    }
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

  function updateSegment(id, key, value) {
    const nextSegments = segments.map((item) => item.id === id ? { ...item, [key]: value } : item);
    setSegments(nextSegments);
    const currentFile = fileRef.current;
    const nextFacts = facts
      ? {
          ...facts,
          breakdownInsights: buildBreakdownInsights({
            sourceName: currentFile?.name || selectedHistoryRecord?.sourceName || "",
            facts,
            segments: nextSegments,
            transcript,
            transcriptSource,
          }),
        }
      : facts;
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

  async function saveKnowledge(segment) {
    const currentFile = fileRef.current;
    const sourceRecord = historyRef.current.find((record) => record.id === selectedHistoryId)
      || historyRef.current.find((record) => record.stableKey === `${currentFile?.name}:${currentFile?.size}:${currentFile?.lastModified}`);
    const entry = normalizeKnowledgeEntry({
      id: createClientId(),
      sourceRecordId: sourceRecord?.id || null,
      sourceName: currentFile?.name || sourceRecord?.sourceName || "本地视频",
      createdAt: new Date().toISOString(),
      title: segment.title,
      summary: segment.summary,
      purpose: segment.purpose,
      reuseMethod: segment.purpose,
      targetSubject: "短视频用户",
      tag: segment.tag,
      domain: "短视频运营",
      status: "review",
      metadata: {
        targetSubject: "短视频用户",
        reuseMethod: segment.purpose,
        sourceStart: segment.start,
        sourceEnd: segment.end,
        sourceSegmentId: segment.id,
      },
    });
    const next = [entry, ...knowledgeRef.current].slice(0, 200);
    setKnowledge(next);
    knowledgeRef.current = next;
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const response = await saveKnowledgeEntry(entry);
      const persisted = normalizeKnowledgeEntry(response?.entry || entry);
      const updated = [persisted, ...knowledgeRef.current.filter((item) => item.id !== entry.id && item.id !== persisted.id)].slice(0, 200);
      knowledgeRef.current = updated;
      setKnowledge(updated);
      writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, updated);
      setPersistenceState("server");
    } catch (error) {
      setPersistenceState((current) => current === "server" ? "degraded" : current);
      notify?.(`知识已保存在本机，云端同步失败：${breakdownErrorMessage(error, "请求失败")}`);
    }
    notify?.("已保存到知识复用记录");
  }

  async function upsertKnowledge(entry, sourceRecordId = null) {
    const normalized = normalizeKnowledgeEntry({ ...entry, sourceRecordId: entry?.sourceRecordId || sourceRecordId || null });
    const next = [normalized, ...knowledgeRef.current.filter((item) => item.id !== normalized.id)].slice(0, 200);
    knowledgeRef.current = next;
    setKnowledge(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const response = await saveKnowledgeEntry(normalized);
      const persisted = normalizeKnowledgeEntry(response?.entry || normalized);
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
    const next = knowledgeRef.current.map((item) => item.id === id ? { ...item, status, reviewedAt: new Date().toISOString() } : item);
    knowledgeRef.current = next;
    setKnowledge(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const response = await updateKnowledgeEntryStatus(id, status);
      if (response?.entry) {
        const persisted = normalizeKnowledgeEntry(response.entry);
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

  async function persistAnalysisRecord(nextSegments, nextTranscript, nextKnowledge, nextTranscriptSource = "none", factsOverride = null) {
    const recordFacts = factsOverride || facts;
    const currentFile = fileRef.current;
    if (!currentFile || !recordFacts) return;
    const stableKey = `${currentFile.name}:${currentFile.size}:${currentFile.lastModified}`;
    const existing = historyRef.current.find((item) => item.stableKey === stableKey);
    const enrichedFacts = {
      ...recordFacts,
      transcriptSource: nextTranscriptSource,
      // Keep the local pass honest and reusable: this is an editable
      // structure scaffold, not a claim that the browser performed ASR.
      breakdownInsights: buildBreakdownInsights({
        sourceName: currentFile.name,
        facts: recordFacts,
        segments: nextSegments,
        transcript: nextTranscript,
        transcriptSource: nextTranscriptSource,
      }),
    };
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
      analysisStatus: nextTranscriptSource === "none" && !String(nextTranscript || "").trim() ? "draft" : "ready",
      knowledgeId: nextKnowledge?.id || existing?.knowledgeId || null,
    };
    const next = [record, ...historyRef.current.filter((item) => item.id !== record.id && item.stableKey !== stableKey)].slice(0, 100);
    historyRef.current = next;
    setHistory(next);
    writeBreakdownStorage(BREAKDOWN_RECORDS_STORAGE_KEY, next);
    setSelectedHistoryId(record.id);
    const persisted = await persistRecord(record, { quiet: true });
    if (persisted && nextKnowledge?.id) {
      // Link the generated knowledge entry to the durable record ID once the
      // stable-key upsert has resolved a possible local/server ID difference.
      await upsertKnowledge({
        ...nextKnowledge,
        sourceRecordId: persisted.id,
        metadata: {
          ...(nextKnowledge.metadata || {}),
          sourceStart: Number.isFinite(Number(nextKnowledge.metadata?.sourceStart)) ? nextKnowledge.metadata.sourceStart : 0,
          sourceEnd: Number.isFinite(Number(nextKnowledge.metadata?.sourceEnd)) ? nextKnowledge.metadata.sourceEnd : recordFacts.duration,
          targetSubject: nextKnowledge.targetSubject || nextKnowledge.metadata?.targetSubject || "短视频用户",
          reuseMethod: nextKnowledge.reuseMethod || nextKnowledge.purpose || nextKnowledge.metadata?.reuseMethod || "复用信息推进与行动收口节奏",
        },
      }, persisted.id);
    }
    return persisted || record;
  }

  function openHistory(record) {
    if (!record) return;
    flushQueuedPersistence();
    scanTokenRef.current += 1;
    restoreTokenRef.current += 1;
    metadataKeyRef.current = "";
    setFacts(record.facts || null);
    setSegments(record.segments || []);
    setTranscript(record.transcript || "");
    setTranscriptSource(record.facts?.transcriptSource || (record.transcript ? "unknown" : "none"));
    setSelectedHistoryId(record.id);
    setAnalysisStage(record.analysisStatus === "failed" ? "failed" : record.analysisStatus === "ready" ? "ready" : "idle");
    setAnalysisError("");
    void restoreCachedVideo(record);
    notify?.("已打开历史拆解结果；如本机有缓存，原视频会自动恢复");
  }

  async function summarizeBreakdown(mappedSegments, transcriptText) {
    const currentFile = fileRef.current;
    const fallbackKnowledge = {
      id: `video-${currentFile?.name || "record"}-${currentFile?.size || 0}`,
      sourceName: currentFile?.name || "本地视频",
      createdAt: new Date().toISOString(),
      title: `可复用视频结构 · ${mappedSegments.length} 段`,
      summary: mappedSegments.map((item) => `${item.title}：${item.summary}`).join("\n").slice(0, 1600),
      purpose: "复用这条视频的钩子、证据、卖点与收口节奏",
      tag: "整片结构",
    };
    if (!provider?.hasApiKey || !provider?.defaultModel) return { segments: mappedSegments, knowledge: fallbackKnowledge };

    let responseText = "";
    const compactSegments = mappedSegments.map((item, index) => ({
      index: index + 1,
      start: item.start,
      end: item.end,
      transcript: String(item.summary || "").slice(0, 900),
    }));
    await streamApiRequest("/api/chat/stream", {
      conversationId: null,
      systemPrompt: "你是短视频内容结构分析器。仅根据输入的真实时间段与转写结果分析，不编造界面、数据、产品效果或案例。",
      prompt: `请将下列视频转写整理为可复用的爆款视频拆解。\n输出严格 JSON：{"segments":[{"index":1,"title":"","tag":"钩子|场景|证据|卖点|对比|案例|信任|CTA","summary":"","purpose":""}],"knowledge":{"title":"","summary":"","purpose":"","tag":""}}。\nsummary 必须保留具体文案与产品信息，knowledge.summary 概括可复用的结构方法。\n视频信息：${facts?.width || 0}×${facts?.height || 0}，${Math.round(facts?.duration || 0)}秒。\n分段：${JSON.stringify(compactSegments)}\n完整转写：${String(transcriptText || "").slice(0, 12000)}`,
      attachments: [],
      model: provider.defaultModel,
      temperature: "0.2",
      topP: "",
      maxTokens: "2400",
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
    const parsed = parseBreakdownJson(responseText);
    if (!parsed?.segments?.length) return { segments: mappedSegments, knowledge: fallbackKnowledge };
    const nextSegments = mappedSegments.map((item, index) => {
      const next = parsed.segments.find((entry) => Number(entry.index) === index + 1) || parsed.segments[index];
      return next ? {
        ...item,
        title: String(next.title || item.title).slice(0, 80),
        tag: String(next.tag || item.tag).slice(0, 16),
        summary: String(next.summary || item.summary).slice(0, 1600),
        purpose: String(next.purpose || item.purpose).slice(0, 240),
      } : item;
    });
    const knowledgeEntry = parsed.knowledge ? {
      ...fallbackKnowledge,
      title: String(parsed.knowledge.title || fallbackKnowledge.title).slice(0, 120),
      summary: String(parsed.knowledge.summary || fallbackKnowledge.summary).slice(0, 2000),
      purpose: String(parsed.knowledge.purpose || fallbackKnowledge.purpose).slice(0, 400),
      tag: String(parsed.knowledge.tag || fallbackKnowledge.tag).slice(0, 32),
    } : fallbackKnowledge;
    return { segments: nextSegments, knowledge: knowledgeEntry };
  }

  async function startAiBreakdown() {
    const currentFile = fileRef.current;
    if (!currentFile || !facts || !segments.length || scanning || ["uploading", "transcribing", "summarizing"].includes(analysisStage)) return;
    // Keep the primary workflow useful in a fresh local prototype. The local
    // pass is explicitly selectable and never spends credits; a provider key
    // alone must not turn a free click into a billable call.
    if (analysisMode === "local" || !provider?.hasApiKey) {
      const transcriptText = segments.map((item) => `${item.title}：${item.summary}`).join("\n");
      const localKnowledge = {
        id: `local-${currentFile.name}-${currentFile.size}`,
        sourceName: currentFile.name,
        createdAt: new Date().toISOString(),
        title: `可复用视频结构 · ${segments.length} 段`,
        summary: transcriptText.slice(0, 1600),
        purpose: "本地镜头扫描生成的结构骨架，可在审核后用于脚本复用",
        tag: "本地结构",
        domain: "短视频运营",
        status: "review",
      };
      setTranscript(transcriptText);
      setTranscriptSource("local");
      void persistAnalysisRecord(segments, transcriptText, localKnowledge, "local");
      setAnalysisStage("ready");
      notify?.("已完成本地结构拆解（未调用模型、不消耗额度）");
      return;
    }
    const model = asrModels.find((item) => (!item.maxBytes || item.maxBytes >= currentFile.size) && (!item.maxDurationSeconds || item.maxDurationSeconds * 1000 >= facts.duration * 1000));
    if (!model) { notify?.("当前语音识别模型无法处理这个文件的时长或大小"); return; }
    setAnalysisStage("uploading");
    setAnalysisError("");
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
      setAsrRun(result.run);
      setAnalysisStage(["queued", "running"].includes(result.run.taskStatus) ? "transcribing" : result.run.taskStatus === "completed" ? "summarizing" : "failed");
      if (result.run.taskStatus === "failed") setAnalysisError(result.run.errorMessage || "语音识别未完成");
    } catch (error) {
      setAnalysisStage("failed");
      const message = breakdownErrorMessage(error, "口播识别失败");
      setAnalysisError(message);
      notify?.(message);
    }
  }

  useEffect(() => {
    if (!asrRun?.id || appliedRunRef.current === asrRun.id) return;
    if (asrRun.taskStatus === "failed") {
      setAnalysisStage("failed");
      setAnalysisError(asrRun.errorMessage || "语音识别未完成");
      return;
    }
    if (asrRun.taskStatus !== "completed") return;
    appliedRunRef.current = asrRun.id;
    let active = true;
    setAnalysisStage("summarizing");
    const transcriptText = String(asrRun.transcriptText || "").trim();
    const mappedSegments = segmentTranscript(transcriptText, asrRun.segments, segments);
    setTranscript(transcriptText);
    setTranscriptSource("asr");
    setSegments(mappedSegments);
    summarizeBreakdown(mappedSegments, transcriptText).then(({ segments: analyzedSegments, knowledge: knowledgeEntry }) => {
      if (!active) return;
      setSegments(analyzedSegments);
      void persistAnalysisRecord(analyzedSegments, transcriptText, knowledgeEntry, "asr");
      setAnalysisStage("ready");
      notify?.("真实口播转写与结构拆解已完成，已自动生成知识复用记录");
    }).catch((error) => {
      if (!active) return;
      const fallback = {
        id: `video-${fileRef.current?.name || "record"}-${fileRef.current?.size || 0}`,
        sourceName: fileRef.current?.name || "本地视频",
        createdAt: new Date().toISOString(),
        title: `可复用视频结构 · ${mappedSegments.length} 段`,
        summary: mappedSegments.map((item) => `${item.title}：${item.summary}`).join("\n").slice(0, 1600),
        purpose: "基于真实转写复用口播节奏与信息结构",
        tag: "转写结构",
      };
      void persistAnalysisRecord(mappedSegments, transcriptText, fallback, "asr");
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

  const analysisBusy = scanning || ["uploading", "transcribing", "summarizing"].includes(analysisStage);
  const analysisButtonLabel = analysisStage === "uploading" ? "正在上传音轨"
    : analysisStage === "transcribing" ? "正在识别口播"
      : analysisStage === "summarizing" ? "正在拆解内容"
        : analysisMode === "local"
          ? analysisStage === "ready" ? "重新生成结构骨架" : "生成结构骨架（免费）"
          : analysisStage === "ready" ? "重新识别与深度拆解" : "识别口播并生成拆解";
  const estimatedAsrPoints = facts ? Math.round((.1 + Math.max(1, facts.duration / 60) * .1) * 10) / 10 : null;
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
    });
    const persisted = facts?.breakdownInsights;
    if (!persisted || persisted.schemaVersion !== 1) return inferred;
    return {
      ...inferred,
      ...persisted,
      overview: { ...inferred.overview, ...(persisted.overview || {}) },
      ratioTables: { ...inferred.ratioTables, ...(persisted.ratioTables || {}) },
      // Rebuild segment signals after an employee edits a segment in place.
      segmentSignals: inferred.segmentSignals,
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
  const insightGrounding = breakdownInsights?.estimated ? "本地推断 · 待人工校准" : "已核对";

  return <section className="video-breakdown-workspace">
    <aside className="video-breakdown-input">
      <section className="breakdown-card">
        <header><div><span><Scissors/></span><div><h2>爆款视频拆解</h2><p>先扫描真实镜头，再按需识别口播与内容结构</p></div></div><em>两阶段</em></header>
        <button type="button" disabled={analysisBusy} className={`breakdown-dropzone ${dragging ? "dragging" : ""}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}>
          {file ? <><FileVideo2/><b title={file.name}>{file.name}</b><small>点击更换视频 · {Math.round(file.size / 1024 / 1024 * 10) / 10} MB</small></> : selectedHistoryId && segments.length ? <><History/><b>已恢复历史拆解记录</b><small>重新上传原视频可再次识别口播 · 支持 MP4、MOV</small></> : <><FileVideo2/><b>拖入视频或点击上传</b><small>支持 MP4、MOV · 最大 500MB</small></>}
        </button>
        <input ref={inputRef} className="sr-only" type="file" accept="video/*" onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/>
        {source && (
          <video ref={videoRef} className="breakdown-source-video" src={source} controls preload="metadata" onLoadedMetadata={() => { void readMetadata(); }}/>
        )}
        {facts && <dl className="breakdown-facts"><div><dt>时长</dt><dd>{breakdownClock(facts.duration)}</dd></div><div><dt>原始尺寸</dt><dd>{facts.width} × {facts.height}</dd></div><div><dt>关键帧</dt><dd>{scanning ? `${scanProgress}%` : `${segments.filter((item) => item.thumbnail).length} 张`}</dd></div></dl>}
        <div className="breakdown-local-note"><span><ShieldCheck/></span><p><b>第 1 阶段 · 本地镜头扫描免费</b><small>在当前设备上读取真实画面变化、关键帧和时长，不上传文件，不消耗模型额度。</small></p></div>
        <div className={`breakdown-ai-action ${analysisStage}`}>
          <div className="breakdown-analysis-mode-switch" role="group" aria-label="拆解方式">
            <button type="button" className={analysisMode === "local" ? "active" : ""} aria-pressed={analysisMode === "local"} onClick={() => setAnalysisMode("local")} disabled={analysisBusy}>本地结构（免费）</button>
            <button type="button" className={analysisMode === "ai" ? "active" : ""} aria-pressed={analysisMode === "ai"} onClick={() => setAnalysisMode("ai")} disabled={analysisBusy || !provider?.hasApiKey} title={!provider?.hasApiKey ? "请先在设置中配置模型" : "会调用语音识别与文本模型并消耗积分"}>口播 + AI 深度</button>
          </div>
          <div><span><AudioLines/></span><p><b>第 2 阶段 · 真实口播与内容拆解</b><small>{analysisMode === "local" ? "只读取本地画面并生成结构骨架，不上传视频、不消耗额度" : estimatedAsrPoints == null ? "上传后显示估算" : provider?.hasApiKey ? `语音识别约 ${estimatedAsrPoints} 积分 + 1 次轻量文本分析；只有点击后才调用` : "当前未配置模型，将使用本地结构分析（免费）"}</small></p></div>
          <button type="button" className="data-ai-breakdown-button" disabled={!file || !facts || !segments.length || analysisBusy} onClick={startAiBreakdown}>{analysisBusy && !scanning ? <LoaderCircle className="data-spinner"/> : <Sparkles/>}<span className="submit-credit-label"><b>{scanning ? `正在扫描 ${scanProgress}%` : analysisButtonLabel}</b>{analysisMode === "ai" && provider?.hasApiKey && <CreditCostGroup items={[{ action: "model.audio.transcribe", details: { model: estimatedAsrModel.id, durationMs: facts ? facts.duration * 1000 : 0 } }, { action: "model.text.generate", details: { model: provider?.defaultModel || "qwen3.8-flash" } }]}/>}</span></button>
          {analysisError && <p className="breakdown-analysis-error"><AlertCircle/>{analysisError}</p>}
        </div>
        {transcript && <section className={`breakdown-transcript ${transcriptSource}`}><header><b>{transcriptSource === "asr" ? "完整口播文案" : "脚本结构骨架"}</b><span>{transcriptSourceLabel(transcriptSource)} · {transcript.length} 字</span></header><p>{transcript}</p>{transcriptSource !== "asr" && <small>这是根据真实画面段落生成的结构占位，不代表视频原声；选择“口播 + AI 深度”后才会进行语音转写。</small>}</section>}
      </section>
    </aside>
    <main className="video-breakdown-result">
      <header className="breakdown-result-head"><div><span><FileImage/></span><div><h2>镜头时间轴</h2><p>{segments.length ? `${segments.length} 个真实画面段 · ${transcript ? transcriptSourceLabel(transcriptSource) : "等待口播识别"}` : "上传视频后扫描关键帧与镜头变化"}</p></div></div><div className="breakdown-result-head-meta">{segments.length > 0 && <b>{analysisStage === "ready" ? "拆解已完成" : analysisStage === "failed" ? "分析失败，可重试" : "已扫描，可继续"}</b>}<small className={`breakdown-sync-state ${persistenceState}`}>{persistenceState === "server" ? "已同步" : persistenceState === "local" || persistenceState === "degraded" ? "本机暂存" : "同步中"}</small></div></header>
      {history.length > 0 && <nav className="breakdown-history" aria-label="爆款视频拆解记录"><span><History/>拆解记录</span><div>{history.map((record) => <button type="button" className={selectedHistoryId === record.id ? "active" : ""} key={record.id} onClick={() => openHistory(record)}><b title={record.sourceName}>{record.sourceName}</b><small>{record.segments?.length || 0} 段 · {formatDate(record.updatedAt, true)}</small></button>)}</div></nav>}
      {!segments.length ? <div className="breakdown-empty"><Scissors/><h3>等待视频素材</h3><p>上传一个本地视频，系统会读取时长与画面尺寸，生成可编辑的镜头时间轴。</p><div><span><Clock3/>按时间切段</span><span><Copy/>复制到文本工具</span></div></div> : <div className="breakdown-result-scroll">
        <section className="breakdown-insight-report" aria-label="视频拆解报告">
          <header className="breakdown-insight-report-head">
            <div><Sparkles/><div><b>拆解结果总览</b><small>{transcriptSource === "asr" ? "已含真实口播文案" : "基于真实画面与时间码的结构推断"}</small></div></div>
            <span>{insightGrounding}</span>
          </header>
          <article className="breakdown-kernel-card">
            <span>最小内核</span>
            <p>{insightOverview.coreKernel || "待人工补充视频的核心承诺与复用逻辑"}</p>
          </article>
          <div className="breakdown-report-grid">
            <article className="breakdown-mechanism-card">
              <header><b>内核成立方式</b><small>为什么这条内容能成立</small></header>
              <ol>{breakdownInsightLines(insightOverview.contentMechanism).map((line, index) => <li key={`${line}-${index}`}>{line}</li>)}</ol>
            </article>
            <article className="breakdown-narrative-card">
              <header><b>剧情结构（多镜头剪辑）</b><small>{narrativeRows.length} 个阶段 · 精确到时间码</small></header>
              <div className="breakdown-narrative-list">
                {narrativeRows.length ? narrativeRows.map((item) => <div className="breakdown-narrative-row" key={`${item.key || item.label}-${item.index}`}>
                  <div className="breakdown-narrative-time"><b>{breakdownClock(item.start)}–{breakdownClock(item.end)}</b><span>{breakdownInsightDuration(item.end - item.start)}</span></div>
                  <div className="breakdown-narrative-copy"><strong>{item.label || `阶段 ${item.index + 1}`}</strong><p>{item.purpose || "待人工补充阶段目的"}</p><i><span style={{ width: `${Math.max(3, Math.min(100, (item.end - item.start) / insightDuration * 100))}%` }}/></i></div>
                </div>) : <p className="breakdown-insight-empty">扫描后生成剧情阶段</p>}
              </div>
            </article>
          </div>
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
        </section>
        {transcript && <section className="breakdown-overview breakdown-script-result" aria-label="完整脚本与文案">
          <header><div><AudioLines/><b>{transcriptSource === "asr" ? "完整脚本 / 文案" : "脚本结构骨架"}</b></div><small>{transcriptSourceLabel(transcriptSource)} · {transcript.length} 字</small></header>
          <p>{transcript}</p>
          {transcriptSource !== "asr" && <small className="breakdown-grounding-note">当前内容来自真实画面分段与规则推断，未读取原声；不会冒充视频口播。</small>}
        </section>}
        <div className="breakdown-timeline-bar">{segments.map((segment) => <span key={segment.id} style={{ flex: Math.max(.5, segment.end - segment.start) }} title={`${breakdownClock(segment.start)} – ${breakdownClock(segment.end)}`}><i>{segment.title}</i></span>)}</div>
        <div className="breakdown-segment-list">{segments.map((segment, index) => <article className="breakdown-segment-card" key={segment.id}><div className="breakdown-segment-visual">{segment.thumbnail ? <img src={segment.thumbnail} alt={`第 ${index + 1} 段关键帧`}/> : <span><Eye/></span>}<b>{String(index + 1).padStart(2, "0")}</b><small>{breakdownClock(segment.start)}–{breakdownClock(segment.end)}</small></div><div className="breakdown-segment-main"><header><input value={segment.title} aria-label={`第 ${index + 1} 段标题`} onChange={(event) => updateSegment(segment.id, "title", event.target.value)}/><span>{segment.tag}</span></header><label><span>画面 / 口播摘要</span><textarea value={segment.summary} onChange={(event) => updateSegment(segment.id, "summary", event.target.value)}/></label><label><span>讲解目的</span><input value={segment.purpose} onChange={(event) => updateSegment(segment.id, "purpose", event.target.value)}/></label></div><footer><button type="button" onClick={() => saveKnowledge(segment)}><BookmarkPlus/>保存知识</button><button type="button" onClick={() => copySegment(segment)}><Copy/>复制</button></footer></article>)}</div>
      </div>}
    </main>
  </section>;
}

function KnowledgeLibrary({ notify }) {
  const [entries, setEntries] = useState(() => readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY).map(normalizeKnowledgeEntry));
  const [persistenceState, setPersistenceState] = useState("loading");
  const [filter, setFilter] = useState("all");
  const statuses = [{ key: "all", label: "全部" }, { key: "approved", label: "通过" }, { key: "review", label: "待审核" }, { key: "reconsider", label: "复议" }, { key: "rejected", label: "不符合" }];
  const visible = entries.filter((entry) => filter === "all" || (entry.status || "review") === filter);
  useEffect(() => {
    let active = true;
    const localEntries = readBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY).map(normalizeKnowledgeEntry);
    (async () => {
      try {
        const payload = await getKnowledgeEntries({ limit: 200 });
        if (!active) return;
        let serverEntries = Array.isArray(payload?.entries) ? payload.entries.map(normalizeKnowledgeEntry) : [];
        let migrationRateLimited = false;
        const ids = new Set(serverEntries.map((entry) => entry.id));
        const missing = localEntries.filter((entry) => entry.id && !ids.has(entry.id));
        if (missing.length) {
          // Migrate one record at a time.  Local snapshots can contain many
          // entries from older prototypes; firing all writes concurrently can
          // trip the API's rate limiter even though this path never calls a
          // model.  Keep failed items in the local fallback instead of
          // retrying them in a tight loop.
          const migration = await migrateBreakdownItems(
            missing,
            async (entry) => {
              const saved = await saveKnowledgeEntry(entry);
              return saved?.entry ? normalizeKnowledgeEntry(saved.entry) : null;
            },
            100,
          );
          serverEntries = mergeKnowledgeEntries([...migration.items, ...serverEntries], localEntries);
          migrationRateLimited = migration.rateLimited;
        }
        serverEntries = mergeKnowledgeEntries(serverEntries, localEntries).slice(0, 200);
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
  }, []);

  const setStatus = async (id, status) => {
    const next = entries.map((entry) => entry.id === id ? { ...entry, status, reviewedAt: new Date().toISOString() } : entry);
    setEntries(next);
    writeBreakdownStorage(BREAKDOWN_KNOWLEDGE_STORAGE_KEY, next);
    try {
      const payload = await updateKnowledgeEntryStatus(id, status);
      if (payload?.entry) {
        const persisted = normalizeKnowledgeEntry(payload.entry);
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
    <header className="knowledge-library-head"><div><span><Bookmark/></span><div><h2>知识沉淀</h2><p>把爆款视频拆解为可审核、可复用的内容方法资产</p></div></div><div className="knowledge-library-head-meta"><b>{entries.length} 条</b><small className={`breakdown-sync-state ${persistenceState}`}>{persistenceState === "server" ? "已同步" : persistenceState === "local" || persistenceState === "degraded" ? "本机暂存" : "同步中"}</small></div></header>
    <nav className="knowledge-filter" aria-label="知识审核状态">{statuses.map((item) => <button type="button" className={filter === item.key ? "active" : ""} key={item.key} onClick={() => setFilter(item.key)}>{item.label}<small>{item.key === "all" ? entries.length : entries.filter((entry) => (entry.status || "review") === item.key).length}</small></button>)}</nav>
    {!visible.length ? <div className="knowledge-library-empty"><Bookmark/><h3>还没有知识条目</h3><p>在爆款视频拆解中保存段落后，会自动出现在这里。</p></div> : <div className="knowledge-library-grid">{visible.map((entry) => <article key={entry.id}><header><span>{entry.domain || "短视频运营"}</span><time>{formatDate(entry.createdAt, true)}</time></header><h3>{entry.title}</h3><div className="knowledge-attributes"><span>目标主体：{entry.targetSubject || "待补充"}</span>{(entry.metadata?.sourceStart != null || entry.metadata?.sourceEnd != null) && <span>来源 {breakdownClock(entry.metadata?.sourceStart)}–{breakdownClock(entry.metadata?.sourceEnd)}</span>}</div><p>{entry.summary}</p><small className="knowledge-purpose">复用方式：{entry.reuseMethod || entry.purpose || "待补充"}</small><footer><span className={`knowledge-status-pill ${entry.status || "review"}`}>{entry.status === "approved" ? "通过" : entry.status === "reconsider" ? "复议" : entry.status === "rejected" ? "不符合" : "待审核"}</span><div><button type="button" onClick={() => setStatus(entry.id, "approved")}>通过</button><button type="button" onClick={() => setStatus(entry.id, "reconsider")}>复议</button><button type="button" onClick={() => setStatus(entry.id, "rejected")}>不符合</button><button type="button" onClick={() => copy(entry)}><Copy/>复制</button></div></footer></article>)}</div>}
  </section>;
}

export function DataCollection({ notify, mode = "resolver", setMode = () => {} }) {
  const [url, setUrl] = useState(SAMPLE_URL);
  const [parsedTarget, setParsedTarget] = useState(null);
  const [status, setStatus] = useState("idle");
  const [result, setResult] = useState(null);
  const [records, setRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [selectedRecordId, setSelectedRecordId] = useState(null);
  const [error, setError] = useState(null);
  const [loginDialog, setLoginDialog] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const requestId = useRef(0);
  const loginPollId = useRef(0);
  const submitButtonRef = useRef(null);
  const recognition = useMemo(() => identifyUrl(url), [url]);
  const collector = typeof window !== "undefined" ? window.desktopApp?.collector : null;

  const targetFromRecord = record => {
    const sourceRecognition = identifyUrl(record.sourceUrl || record.canonicalUrl);
    return {
      platform: record.platform,
      platformLabel: record.platform === "douyin" ? "抖音" : record.platform === "xiaohongshu" ? "小红书" : "短视频平台",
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
      transport: collector && target.platform === "douyin" ? "desktop" : "web",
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

  const resolveDesktopPage = async (target, submittedUrl, currentRequest) => {
    setStatus("resolving");
    const payload = await collector.resolveAuthenticatedPage({
      platform: target.platform,
      url: target.canonicalUrl || submittedUrl,
    });
    if (currentRequest !== requestId.current) return;

    if (payload?.ok || payload?.code === "DOWNLOAD_NOT_ALLOWED") {
      setResult(normalizedResult(payload, target, submittedUrl));
      setSelectedRecordId(null);
      setError(null);
      setStatus("result");
      try {
        const saved = await saveCollectorRecord(submittedUrl, payload);
        if (currentRequest === requestId.current && saved?.record) upsertRecord(saved.record);
      } catch {
        if (currentRequest === requestId.current) notify?.("解析成功，但本次记录未能保存");
      }
      return;
    }
    if (payload?.code === "LOGIN_REQUIRED" || payload?.state === "login_required") {
      openLoginDialog(target, "reauth");
      return;
    }
    if (payload?.code === "CHALLENGE_REQUIRED" || payload?.state === "challenge_required") {
      openLoginDialog(target, "verification");
      return;
    }
    throw Object.assign(new Error(payload?.message || "平台页面未返回可验证的视频信息"), {
      code: payload?.code || "PAGE_RESOLUTION_FAILED",
    });
  };

  const resolveWebPage = async (target, submittedUrl, currentRequest) => {
    setStatus("resolving");
    try {
      // Xiaohongshu's short-lived xsec query is useful only for the authenticated
      // source navigation. The backend strips it before persistence or response.
      const resolutionUrl = target.platform === "xiaohongshu"
        ? submittedUrl
        : target.canonicalUrl || submittedUrl;
      const payload = await resolveCollectorVideo(resolutionUrl);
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
        const loginStatus = await getCollectorWebLoginStatus(dialogState.platform);
        consecutiveFailures = 0;
        if (pollId !== loginPollId.current || currentRequest !== requestId.current) return;
        if (loginStatus?.state === "challenge_required") {
          loginPollId.current += 1;
          setStatus("idle");
          setLoginDialog(previous => previous ? { ...previous, mode: "verification" } : previous);
          return;
        }
        if (loginStatus?.authenticated) {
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
      const target = await parseCollectorUrl(submittedUrl);
      if (currentRequest !== requestId.current) return;
      setParsedTarget({ ...target, linkType: recognition.linkType });
      setStatus("checking");

      if (target.platform !== "douyin" || !collector?.getPlatformLoginStatus || !collector?.resolveAuthenticatedPage) {
        await resolveWebPage(target, submittedUrl, currentRequest);
        return;
      }

      const loginStatus = await collector.getPlatformLoginStatus(target.platform);
      if (currentRequest !== requestId.current) return;
      if (!loginStatus?.supported || loginStatus?.loginWindowSupported === false) {
        setError({
          message: `${target.platformLabel || "该平台"}登录窗口与页面解析尚未接入当前桌面版本`,
          code: "PLATFORM_LOGIN_UNSUPPORTED",
        });
        setStatus("error");
        return;
      }
      if (loginStatus?.state === "error") {
        throw Object.assign(new Error(loginStatus.message || "无法读取平台登录状态"), { code: "LOGIN_STATUS_FAILED" });
      }
      if (!loginStatus?.authenticated) {
        openLoginDialog(target, "login");
        return;
      }
      await resolveDesktopPage(target, submittedUrl, currentRequest);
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
    if (current.transport === "web" || !collector?.openPlatformLogin) {
      setLoginDialog({ ...current, mode: "opening" });
      try {
        const loginStatus = await startCollectorWebLogin(current.target.canonicalUrl || url.trim());
        if (loginStatus?.authenticated) {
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
      return;
    }

    setLoginDialog({ ...current, mode: "opening" });
    try {
      const loginRequest = current.mode === "reauth"
        ? { platform: current.platform, url: current.target.canonicalUrl || url.trim(), force: true }
        : current.platform;
      const loginStatus = await collector.openPlatformLogin(loginRequest);
      if (!loginStatus?.authenticated) {
        setLoginDialog({ ...current, mode: "login" });
        notify?.("尚未检测到有效登录，请完成登录后再继续");
        return;
      }
      setLoginDialog(null);
      const currentRequest = requestId.current;
      await resolveDesktopPage(current.target, url.trim(), currentRequest);
    } catch (caught) {
      setLoginDialog(null);
      setError({ message: caught?.message || "无法打开平台登录窗口", code: "LOGIN_WINDOW_FAILED" });
      setStatus("error");
    }
  };

  const openVerification = async () => {
    const current = loginDialog;
    if (!current) return;
    if (current.transport === "web" || !collector?.openPlatformLogin) {
      await startLogin();
      return;
    }
    setLoginDialog({ ...current, mode: "opening" });
    try {
      const verificationRequest = { platform: current.platform, url: current.target.canonicalUrl || url.trim(), force: true };
      const verificationStatus = await collector.openPlatformLogin(verificationRequest);
      if (!verificationStatus?.authenticated) {
        setLoginDialog({ ...current, mode: "verification" });
        return;
      }
      setLoginDialog(null);
      await resolveDesktopPage(current.target, url.trim(), requestId.current);
    } catch (caught) {
      setLoginDialog(null);
      setError({ message: caught?.message || "无法打开平台验证窗口", code: "VERIFICATION_WINDOW_FAILED" });
      setStatus("error");
    }
  };

  const downloadVideo = async () => {
    const asset = result?.downloadAsset || result?.localAsset;
    if (!asset?.localUrl) return;
    setDownloading(true);
    try {
      if (!collector?.saveMedia) {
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
  return <section className="data-collection-shell">
    {mode === "breakdown" ? <VideoBreakdown notify={notify}/> : mode === "knowledge" ? <KnowledgeLibrary notify={notify}/> : <section className="data-collection-layout">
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
        <div className="data-login-note">
          <LockKeyhole />
          <div><b>解析前需要平台登录</b><p>若平台登录墙阻止视频渲染，任务会立即停止并打开登录提示，不会返回模拟结果。</p></div>
        </div>
      </div>
      <footer className="data-submit-bar">
        <p>{recognition.state === "selection_required" ? <Info /> : <ShieldCheck />}{recognition.state === "selection_required" ? "请先在列表中打开目标作品，再复制带 modal_id 的链接" : "仅在独立平台会话中读取页面"}</p>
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
