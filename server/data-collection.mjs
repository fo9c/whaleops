const PLATFORM_DEFINITIONS = Object.freeze({
  douyin: Object.freeze({
    label: "抖音",
    directHosts: new Set(["douyin.com", "www.douyin.com"]),
    shortHosts: new Set(["v.douyin.com"]),
    match(url) {
      const modalId = url.searchParams.get("modal_id") || "";
      const videoId = url.searchParams.get("vid") || "";
      const tab = String(url.searchParams.get("showTab") || "").toLowerCase();
      const userMatch = url.pathname.match(/^\/user\/([^/]{1,240})\/?$/);

      // Douyin keeps the page underneath a video modal in the pathname. That
      // background page can itself be another video, a search page, a user
      // profile, or a feed. The numeric modal_id is the selected work; resolve
      // it before interpreting any IDs embedded in the background pathname.
      if (/^\d{5,32}$/.test(modalId)) {
        if (videoId && videoId !== modalId) return null;
        if (/^\/jingxuan\/?$/.test(url.pathname)) {
          return { contentId: modalId, source: "selected_feed_modal" };
        }
        if (/(?:^|\/)search(?:\/|$)/.test(url.pathname)) {
          return { contentId: modalId, source: "search_result_modal" };
        }
        if (userMatch) {
          if (userMatch[1] !== "self") return { contentId: modalId, source: "author_profile_modal" };
          if (tab === "like") return { contentId: modalId, source: "self_profile_likes_modal" };
          if (["collection", "collect", "favorite", "favourite"].includes(tab)) {
            return { contentId: modalId, source: "self_profile_collection_modal" };
          }
          return { contentId: modalId, source: "self_profile_modal" };
        }
        return { contentId: modalId, source: "page_modal" };
      }

      const videoMatch = url.pathname.match(/^\/video\/(\d{5,32})\/?$/);
      if (videoMatch) return { contentId: videoMatch[1], source: "direct_video" };
      if (userMatch) {
        if (userMatch[1] === "self" && tab === "like" && !modalId && !videoId) {
          return {
            contentId: null,
            source: "self_profile_likes_index",
            canonicalUrl: "https://www.douyin.com/user/self?showTab=like",
            requiresSelection: true,
          };
        }
      }
      return null;
    },
    canonicalUrl(contentId) {
      return `https://www.douyin.com/video/${contentId}`;
    },
  }),
  kuaishou: Object.freeze({
    label: "快手",
    directHosts: new Set(["kuaishou.com", "www.kuaishou.com"]),
    shortHosts: new Set(["v.kuaishou.com"]),
    match(url) {
      return url.pathname.match(/^\/short-video\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1] || null;
    },
    canonicalUrl(contentId) {
      return `https://www.kuaishou.com/short-video/${contentId}`;
    },
  }),
  xiaohongshu: Object.freeze({
    label: "小红书",
    directHosts: new Set(["xiaohongshu.com", "www.xiaohongshu.com"]),
    shortHosts: new Set(["xhslink.com", "www.xhslink.com"]),
    match(url) {
      const explore = url.pathname.match(/^\/explore\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1];
      if (explore) return explore;
      const sharedItem = url.pathname.match(/^\/discovery\/item\/([A-Za-z0-9_-]{5,80})\/?$/)?.[1];
      return sharedItem ? { contentId: sharedItem, source: "web_share_item" } : null;
    },
    canonicalUrl(contentId) {
      return `https://www.xiaohongshu.com/explore/${contentId}`;
    },
  }),
});

const SUPPORTED_HOSTS = new Map();
for (const [platform, definition] of Object.entries(PLATFORM_DEFINITIONS)) {
  for (const host of definition.directHosts) SUPPORTED_HOSTS.set(host, { platform, kind: "direct" });
  for (const host of definition.shortHosts) SUPPORTED_HOSTS.set(host, { platform, kind: "short" });
}

const DOUYIN_SHARE_REDIRECT_HOSTS = new Set(["iesdouyin.com", "www.iesdouyin.com"]);

export class DataCollectionError extends Error {
  constructor(code, message, statusCode = 400, details = {}) {
    super(message);
    this.name = "DataCollectionError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function collectionError(code, message, statusCode, details = {}) {
  return new DataCollectionError(code, message, statusCode, details);
}

export function extractDataCollectionUrl(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!input || input.length > 8192) {
    throw collectionError("invalid_url", "请粘贴有效的视频链接或平台分享文案", 400);
  }

  try {
    const direct = new URL(input);
    if (direct.protocol === "https:") return direct.href;
  } catch {
    // Common platform share copy contains a title, share code, emoji and one URL.
  }

  const normalized = input.replace(/&amp;/gi, "&").replace(/\\([&?=#])/g, "$1");
  const candidates = [...normalized.matchAll(/https:\/\/[^\s<>"'“”‘’]+/giu)]
    .map((match) => match[0].replace(/[)\]}>，。！？；：、）】》]+$/gu, ""));
  const unique = [...new Set(candidates)];
  if (unique.length !== 1) {
    throw collectionError(
      "invalid_url",
      unique.length ? "分享文案中包含多个不同链接，请只保留目标作品链接" : "分享文案中没有找到 HTTPS 视频链接",
      400,
    );
  }
  return unique[0];
}

function parsePublicHttpsUrl(value) {
  const input = extractDataCollectionUrl(value);

  let url;
  try {
    url = new URL(input);
  } catch {
    throw collectionError("invalid_url", "链接格式无效", 400);
  }

  if (url.protocol !== "https:") {
    throw collectionError("invalid_url", "仅支持 HTTPS 视频链接", 400);
  }
  if (url.username || url.password || url.port) {
    throw collectionError("invalid_url", "链接不能包含登录信息或自定义端口", 400);
  }
  url.hash = "";
  return url;
}

function classifySupportedUrl(value) {
  const url = parsePublicHttpsUrl(value instanceof URL ? value.toString() : value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const supported = SUPPORTED_HOSTS.get(host);
  if (!supported) {
    throw collectionError("unsupported_host", "目前仅支持抖音公开视频链接", 400);
  }
  if (supported.platform !== "douyin") {
    throw collectionError("unsupported_host", "当前版本只处理抖音视频链接", 400, {
      platform: supported.platform,
    });
  }

  const definition = PLATFORM_DEFINITIONS[supported.platform];
  if (supported.kind === "short") {
    if (!url.pathname || url.pathname === "/") {
      throw collectionError("unsupported_url", `${definition.label}短链接缺少分享标识`, 400, {
        platform: supported.platform,
      });
    }
    return { url, platform: supported.platform, kind: "short", definition };
  }

  const match = definition.match(url);
  const contentId = typeof match === "string" ? match : match?.contentId;
  const requiresSelection = typeof match === "object" && match?.requiresSelection === true;
  if (!contentId && !requiresSelection) {
    throw collectionError("unsupported_url", `暂不支持该${definition.label}链接类型`, 400, {
      platform: supported.platform,
    });
  }
  return {
    url,
    platform: supported.platform,
    kind: "direct",
    definition,
    contentId,
    source: typeof match === "object" ? match.source : "direct",
    canonicalUrl: typeof match === "object" ? match.canonicalUrl : null,
    requiresSelection,
  };
}

function classifyShortRedirectTarget(value, expectedPlatform) {
  const url = parsePublicHttpsUrl(value instanceof URL ? value.toString() : value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (expectedPlatform === "douyin" && DOUYIN_SHARE_REDIRECT_HOSTS.has(host)) {
    const contentId = url.pathname.match(/^\/share\/video\/(\d{5,32})\/?$/)?.[1] || "";
    if (!contentId) {
      throw collectionError("unsupported_url", "抖音短链接跳转目标不是有效的视频分享页", 400, {
        platform: expectedPlatform,
      });
    }
    return {
      url,
      platform: "douyin",
      kind: "direct",
      definition: PLATFORM_DEFINITIONS.douyin,
      contentId,
      source: "official_share_redirect",
      canonicalUrl: PLATFORM_DEFINITIONS.douyin.canonicalUrl(contentId),
      requiresSelection: false,
    };
  }
  return classifySupportedUrl(url);
}

function publicTarget(classification, options = {}) {
  const target = {
    platform: classification.platform,
    platformLabel: classification.definition.label,
    contentType: classification.requiresSelection ? "video_list" : "video",
    contentId: classification.contentId,
    canonicalUrl: classification.canonicalUrl || classification.definition.canonicalUrl(classification.contentId),
    source: options.source || classification.source || "direct",
    redirectCount: options.redirectCount || 0,
  };
  if (classification.requiresSelection) target.requiresSelection = true;
  return target;
}

export function parseDataCollectionUrl(value) {
  const classification = classifySupportedUrl(value);
  if (classification.kind === "short") {
    return {
      platform: classification.platform,
      platformLabel: classification.definition.label,
      contentType: "video",
      contentId: null,
      canonicalUrl: null,
      source: "short_link",
      requiresResolution: true,
      redirectCount: 0,
    };
  }
  return { ...publicTarget(classification), requiresResolution: false };
}

async function discardBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // The redirect location is all this workflow needs.
  }
}

export async function resolveDataCollectionUrl(value, options = {}) {
  const initial = classifySupportedUrl(value);
  if (initial.kind === "direct") {
    return { ...publicTarget(initial), requiresResolution: false };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw collectionError("unavailable", "当前环境无法解析短链接", 503, { platform: initial.platform });
  }
  const maximumRedirects = Math.min(8, Math.max(1, Number(options.maxRedirects) || 5));
  let current = initial;

  for (let redirectCount = 1; redirectCount <= maximumRedirects; redirectCount += 1) {
    let response;
    try {
      response = await fetchImpl(current.url.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          accept: "text/html,application/xhtml+xml",
          range: "bytes=0-0",
          "user-agent": "JingyuDataCollector/0.1 (+local-desktop-app)",
        },
        signal: options.signal || AbortSignal.timeout(10_000),
      });
    } catch {
      throw collectionError("unavailable", `${current.definition.label}短链接暂时无法访问`, 502, {
        platform: current.platform,
      });
    }

    const location = response.headers?.get?.("location") || "";
    await discardBody(response);
    if (response.status < 300 || response.status >= 400 || !location) {
      throw collectionError("unavailable", `${current.definition.label}短链接没有返回有效跳转`, 422, {
        platform: current.platform,
      });
    }

    let next;
    try {
      next = classifyShortRedirectTarget(new URL(location, current.url), initial.platform);
    } catch (error) {
      if (error instanceof DataCollectionError) throw error;
      throw collectionError("unsupported_url", "短链接跳转目标无效", 400, { platform: initial.platform });
    }
    if (next.platform !== initial.platform) {
      throw collectionError("unsupported_url", "短链接跳转到了其他平台，已停止解析", 400, {
        platform: initial.platform,
      });
    }
    if (next.kind === "direct") {
      return {
        ...publicTarget(next, { source: "short_redirect", redirectCount }),
        requiresResolution: false,
      };
    }
    current = next;
  }

  throw collectionError("unavailable", "短链接跳转次数过多，无法确认最终视频地址", 422, {
    platform: initial.platform,
  });
}

export function platformAccessState(platform) {
  if (!PLATFORM_DEFINITIONS[platform]) {
    throw collectionError("unsupported_host", "平台不在支持范围内", 400);
  }
  return {
    state: "login_required",
    requiresLogin: true,
    action: "open_platform_login",
  };
}

export function requirePlatformAccess(platform) {
  const access = platformAccessState(platform);
  const label = PLATFORM_DEFINITIONS[platform]?.label || "该平台";
  throw collectionError("login_required", `请先登录${label}后再提取视频`, 428, {
    platform,
    action: access.action,
  });
}

export function assertNoRawPlatformSecrets(body = {}, allowedKeys = ["url"]) {
  const validObject = body && typeof body === "object" && !Array.isArray(body);
  const keys = validObject ? Object.keys(body) : [];
  const allowed = new Set(allowedKeys);
  if (!validObject || keys.some((key) => !allowed.has(key))) {
    throw collectionError(
      "invalid_request",
      "数据采集请求包含不支持的字段；平台凭据由后端隔离管理",
      400,
    );
  }
}

export const supportedDataCollectionPlatforms = Object.freeze(
  Object.entries(PLATFORM_DEFINITIONS).map(([id, definition]) => ({ id, label: definition.label })),
);
