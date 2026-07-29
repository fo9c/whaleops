import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  Clipboard,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileVideo2,
  Heart,
  History,
  Info,
  Link2,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  PlayCircle,
  RefreshCw,
  ScanSearch,
  Share2,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import {
  getCollectorRecords,
  getCollectorWebLoginStatus,
  parseCollectorUrl,
  resolveCollectorVideo,
  saveCollectorRecord,
  startCollectorWebLogin,
} from "./api.js";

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
    const videoMatch = url.pathname.match(/^\/video\/(\d{5,32})\/?$/);
    if (videoMatch) {
      contentId = videoMatch[1];
      linkType = "作品直接链接";
      source = "direct_video";
    } else if (
      /^\/jingxuan\/?$/.test(url.pathname)
      && /^\d{5,32}$/.test(url.searchParams.get("modal_id") || "")
      && (!url.searchParams.get("vid") || url.searchParams.get("vid") === url.searchParams.get("modal_id"))
    ) {
      contentId = url.searchParams.get("modal_id");
      linkType = "精选页作品";
      source = "selected_feed_modal";
    } else {
      const userMatch = url.pathname.match(/^\/user\/([^/]{1,240})\/?$/);
      const modalId = url.searchParams.get("modal_id") || "";
      const videoId = url.searchParams.get("vid") || "";
      const tab = String(url.searchParams.get("showTab") || "").toLowerCase();
      if (userMatch?.[1] === "self" && tab === "like" && !modalId && !videoId) {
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
      if (userMatch && /^\d{5,32}$/.test(modalId) && (!videoId || videoId === modalId)) {
        contentId = modalId;
        if (userMatch[1] !== "self") {
          linkType = "作者主页作品";
          source = "author_profile_modal";
        } else {
          if (tab === "like") {
            linkType = "本人主页 · 喜欢列表";
            source = "self_profile_likes_modal";
          } else if (["collection", "collect", "favorite", "favourite"].includes(tab)) {
            linkType = "本人主页 · 收藏列表";
            source = "self_profile_collection_modal";
          } else {
            linkType = "本人主页作品";
            source = "self_profile_modal";
          }
        }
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

export function DataCollection({ notify }) {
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
  return <section className="data-collection-layout">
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
  </section>;
}
