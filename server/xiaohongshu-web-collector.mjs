import crypto from "node:crypto";
import { defaultDataDirectory } from './data-paths.mjs';
import { promises as dns } from "node:dns";
import fs from "node:fs";
import { BlockList, isIP } from "node:net";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import puppeteer from "puppeteer-core";

import { DataCollectionError, extractDataCollectionUrl } from "./data-collection.mjs";
import { findBrowserExecutable } from "./web-data-collector.mjs";

const PLATFORM = "xiaohongshu";
const MAX_MEDIA_BYTES = 1024 * 1024 * 1024;
const MAX_MEDIA_REDIRECTS = 4;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const QR_MAX_LENGTH = 1024 * 1024;
const PAGE_DOMAINS = Object.freeze(["xiaohongshu.com", "xhscdn.com", "xhscdn.net"]);
const MEDIA_DOMAINS = Object.freeze(["xhscdn.com", "xhscdn.net"]);
const LOGIN_QR_SELECTORS = Object.freeze([
  '[role="dialog"] canvas',
  '[role="dialog"] img[class*="qr"]',
  '[role="dialog"] [data-testid*="qr"]',
  '[class*="login"] canvas',
  '[class*="login"] img[class*="qr"]',
  '[class*="login"] [class*="qr"] img',
  '[id*="login"] canvas',
  '[id*="login"] img[class*="qr"]',
  '[class*="auth"] canvas',
  '[class*="auth"] img[class*="qr"]',
  '[class*="signin"] canvas',
  '[class*="signin"] img[class*="qr"]',
  'img[alt*="登录二维码"]',
  'canvas[aria-label*="登录二维码"]',
]);
const LOGIN_QR_NEGATIVE_TEXT = /(打开小红书App扫码查看|打开小红书\s*App\s*扫码查看|扫码查看(?:笔记|内容|详情)?|扫码打开(?:笔记|内容|详情)?)/i;
const LOGIN_QR_POSITIVE_TEXT = /(扫码登录|账号登录|手机号登录|验证码登录|登录后|sign\s*in|log\s*in)/i;

const NON_PUBLIC_NETWORKS = new BlockList();
[
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
].forEach(([network, prefix]) => NON_PUBLIC_NETWORKS.addSubnet(network, prefix, "ipv4"));
[
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32],
  ["2001:2::", 48], ["2001:10::", 28], ["2001:20::", 28], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
].forEach(([network, prefix]) => NON_PUBLIC_NETWORKS.addSubnet(network, prefix, "ipv6"));

function collectorError(code, message, statusCode = 400, details = {}) {
  return new DataCollectionError(code, message, statusCode, details);
}

function safeOwnerKey(ownerUserId) {
  return crypto.createHash("sha256").update(String(ownerUserId || "anonymous")).digest("hex").slice(0, 32);
}

function hostnameMatches(hostname, domain) {
  const normalized = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return normalized === domain || normalized.endsWith(`.${domain}`);
}

function allowedHttpsUrl(value, domains) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && domains.some((domain) => hostnameMatches(url.hostname, domain))
      ? url
      : null;
  } catch {
    return null;
  }
}

function pageResourceAllowed(value) {
  try {
    const url = new URL(value);
    if (["data:", "blob:"].includes(url.protocol)) return true;
    return Boolean(allowedHttpsUrl(value, PAGE_DOMAINS));
  } catch {
    return false;
  }
}

function loginNavigationAllowed(value) {
  return Boolean(allowedHttpsUrl(value, ["xiaohongshu.com"]));
}

export function parseXiaohongshuMediaUrl(value) {
  const url = allowedHttpsUrl(value, MEDIA_DOMAINS);
  if (!url) return null;
  url.hash = "";
  return url;
}

function isPublicNetworkAddress(address) {
  const family = isIP(String(address || ""));
  if (!family) return false;
  const normalized = family === 6 && String(address).toLowerCase().startsWith("::ffff:")
    ? String(address).slice(7)
    : String(address);
  const normalizedFamily = isIP(normalized);
  return Boolean(normalizedFamily) && !NON_PUBLIC_NETWORKS.check(normalized, normalizedFamily === 4 ? "ipv4" : "ipv6");
}

function isSyntheticProxyAddress(address) {
  return /^198\.(?:18|19)\.\d{1,3}\.\d{1,3}$/.test(String(address || ""));
}

async function assertPublicHostname(hostname, lookup, { allowSyntheticDns = false } = {}) {
  if (isIP(hostname)) {
    if (!isPublicNetworkAddress(hostname)) throw new Error("Blocked non-public network address");
    return;
  }
  const results = await lookup(hostname, { all: true, verbatim: true });
  if (!results.length || results.some(({ address }) => (
    !isPublicNetworkAddress(address) && !(allowSyntheticDns && isSyntheticProxyAddress(address))
  ))) throw new Error("Blocked hostname with a non-public DNS result");
}

function activeCookie(cookie) {
  const expires = Number(cookie?.expires ?? cookie?.expirationDate ?? -1);
  return Boolean(cookie?.value) && (expires < 0 || expires > Date.now() / 1000);
}

export function authenticatedCookieEvidence(cookies) {
  const names = new Set((Array.isArray(cookies) ? cookies : [])
    .filter(activeCookie)
    .map((cookie) => String(cookie.name || "").toLowerCase()));
  // `id_token` was used by older web builds. Current builds commonly pair
  // `web_session` with `websectiga`; `unick`/`user_id` are account-bound
  // companions seen in some regional/login flows. Device cookies such as
  // `a1`, `webId`, and `gid` are intentionally not accepted as proof because
  // they are also issued to anonymous visitors.
  const sessionCookie = names.has("web_session");
  const identityCookieNames = ["id_token", "websectiga", "unick", "user_id", "userid", "uid"]
    .filter((name) => names.has(name));
  const identityCookie = identityCookieNames.length > 0;
  const authenticated = sessionCookie && identityCookie;
  return {
    authenticated,
    requiredGroups: 2,
    satisfiedGroups: Number(sessionCookie) + Number(identityCookie),
    sessionCookie,
    identityCookie,
    identityCookieNames,
  };
}

function sessionCookieFingerprint(cookies) {
  const cookie = (Array.isArray(cookies) ? cookies : []).find((item) => item?.name === "web_session" && activeCookie(item));
  return cookie?.value ? crypto.createHash("sha256").update(cookie.value).digest("hex") : null;
}

async function pageCookies(page) {
  if (typeof page?.target === "function") {
    let client;
    try {
      client = await page.target().createCDPSession();
      const result = await client.send("Network.getAllCookies");
      if (Array.isArray(result?.cookies)) return result.cookies;
    } catch {}
    finally { await client?.detach?.().catch(() => {}); }
  }
  // Some managed Chromium builds do not implement Storage.getCookies for
  // BrowserContext; keep this only as a compatibility fallback.
  if (typeof page.browserContext === "function") {
    try { return await page.browserContext().cookies(); } catch {}
  }
  if (typeof page.cookies === "function") {
    try { return await page.cookies("https://www.xiaohongshu.com/"); } catch {}
  }
  return [];
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function count(value) {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    const number = Number.parseFloat(normalized.replace(/,/g, ""));
    if (!Number.isFinite(number)) return null;
    if (/万|w$/.test(normalized)) return Math.round(number * 10_000);
    if (/亿/.test(normalized)) return Math.round(number * 100_000_000);
    return Math.round(number);
  }
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

function isoDate(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  const date = new Date(number > 10_000_000_000 ? number : number * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function collectUrls(value, output, depth = 0) {
  if (value == null || depth > 7) return;
  if (typeof value === "string") {
    const parsed = parseXiaohongshuMediaUrl(value);
    if (parsed) output.add(parsed.href);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectUrls(item, output, depth + 1));
    return;
  }
  if (typeof value === "object") {
    ["url", "src", "masterUrl", "master_url", "backupUrls", "backup_urls", "urlDefault", "url_default", "urlPre", "url_pre"]
      .forEach((key) => collectUrls(value[key], output, depth + 1));
  }
}

function streamEntries(video) {
  const stream = video?.media?.stream || video?.stream || {};
  return Object.entries(stream).flatMap(([codec, entries]) => (
    Array.isArray(entries) ? entries.map((entry) => ({ entry, codec })) : []
  ));
}

export function normalizeXiaohongshuNote(value, expectedId = "") {
  const root = value && typeof value === "object" ? value : {};
  const items = Array.isArray(root?.data?.items) ? root.data.items : [];
  const item = items.find((candidate) => String(candidate?.id || candidate?.note_id || candidate?.noteId || "") === expectedId)
    || items[0]
    || root;
  const note = item?.note_card || item?.noteCard || item?.note || item;
  if (!note || typeof note !== "object") return null;
  const id = String(note.note_id || note.noteId || note.id || item?.id || "");
  if (!id) return null;
  const video = note.video && typeof note.video === "object" ? note.video : {};
  const user = note.user && typeof note.user === "object" ? note.user : note.author || {};
  const interact = note.interact_info || note.interactInfo || note.statistics || {};
  const candidates = [];
  for (const { entry, codec } of streamEntries(video)) {
    const urls = new Set();
    collectUrls(entry, urls);
    for (const url of urls) candidates.push({
      url,
      width: positive(entry.width || entry.videoWidth || video.width),
      height: positive(entry.height || entry.videoHeight || video.height),
      bitrate: positive(entry.videoBitrate || entry.video_bitrate || entry.bitrate || entry.bitRate),
      fps: positive(entry.fps || entry.frameRate || entry.frame_rate),
      codec: /265|hevc|hvc/i.test(codec) ? "h265" : /264|avc/i.test(codec) ? "h264" : "unknown",
      container: "mp4",
      source: "play",
      isDash: false,
    });
  }
  if (!candidates.length) {
    const urls = new Set();
    collectUrls(video, urls);
    for (const url of urls) candidates.push({
      url, width: positive(video.width), height: positive(video.height), bitrate: null, fps: null,
      codec: "unknown", container: "mp4", source: "play", isDash: false,
    });
  }
  const coverValues = [note.cover, video.firstFrame, video.first_frame, note.image_list?.[0], note.imageList?.[0]];
  let coverUrl = "";
  for (const cover of coverValues) {
    const urls = new Set();
    collectUrls(cover, urls);
    if (urls.size) { coverUrl = [...urls][0]; break; }
  }
  const description = String(note.desc || note.description || note.title || "").trim();
  return {
    detailFound: true,
    metadata: {
      id,
      title: String(note.title || description || "小红书视频").trim(),
      description,
      createdAt: isoDate(note.time || note.create_time || note.createTime),
      author: {
        id: String(user.user_id || user.userId || user.id || ""),
        uniqueId: String(user.red_id || user.redId || user.user_id || user.userId || ""),
        nickname: String(user.nickname || user.nickName || "").trim(),
        signature: String(user.desc || user.signature || "").trim(),
        followerCount: count(user.fans || user.follower_count || user.followerCount),
      },
      statistics: {
        playCount: count(interact.view_count || interact.viewCount || interact.play_count || interact.playCount),
        likeCount: count(interact.liked_count || interact.likedCount),
        commentCount: count(interact.comment_count || interact.commentCount),
        collectCount: count(interact.collected_count || interact.collectedCount),
        shareCount: count(interact.share_count || interact.shareCount),
      },
      durationMs: positive(video.duration) ? (Number(video.duration) < 10_000 ? Number(video.duration) * 1000 : Number(video.duration)) : null,
      width: positive(video.width || candidates[0]?.width),
      height: positive(video.height || candidates[0]?.height),
      coverUrl,
      downloadAllowed: candidates.length > 0,
    },
    mediaCandidates: candidates.slice(0, 64),
  };
}

function selectCandidates(values) {
  const byUrl = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseXiaohongshuMediaUrl(value?.url);
    if (!parsed || value?.isDash) continue;
    const normalized = { ...value, url: parsed.href };
    const existing = byUrl.get(parsed.href);
    const score = (normalized.width || 0) * (normalized.height || 0) + (normalized.bitrate || 0) / 1_000_000;
    const existingScore = existing ? (existing.width || 0) * (existing.height || 0) + (existing.bitrate || 0) / 1_000_000 : -1;
    if (!existing || score > existingScore) byUrl.set(parsed.href, normalized);
  }
  const downloadCandidates = [...byUrl.values()].sort((left, right) => (
    ((right.width || 0) * (right.height || 0)) - ((left.width || 0) * (left.height || 0))
    || (right.bitrate || 0) - (left.bitrate || 0)
  ));
  return {
    downloadCandidates,
    previewCandidates: downloadCandidates.filter((candidate) => candidate.codec !== "h265"),
  };
}

async function inspectPage(page, expectedId) {
  const raw = await page.evaluate((noteId, loginPositiveSource, loginNegativeSource) => {
    const loginPositiveText = new RegExp(loginPositiveSource, "i");
    const loginNegativeText = new RegExp(loginNegativeSource, "i");
    const visible = (element) => {
      const bounds = element?.getBoundingClientRect?.();
      const style = element ? getComputedStyle(element) : null;
      return Boolean(bounds && bounds.width > 0 && bounds.height > 0 && style?.visibility !== "hidden" && style?.display !== "none");
    };
    const qrInfo = (element) => {
      if (!element || !visible(element)) return null;
      const dimensions = element.getBoundingClientRect();
      const width = element.naturalWidth || element.width || dimensions.width;
      const height = element.naturalHeight || element.height || dimensions.height;
      if (width < 100 || height < 100 || Math.abs(width - height) > Math.max(width, height) * 0.15) return null;
      const marker = [element.id, element.className, element.getAttribute("alt"), element.getAttribute("aria-label"), element.getAttribute("data-testid")]
        .map((value) => String(value || "")).join(" ");
      if (/(?:^|[\s_-])(logo|brand|avatar|icon)(?:$|[\s_-])/i.test(marker)) return null;
      const container = element.closest('[role="dialog"], [class*="login"], [id*="login"], [class*="auth"], [id*="auth"], [class*="signin"], [id*="signin"], [class*="passport"], [id*="passport"]');
      if (!container) return null;
      const containerMarker = [container.id, container.className, container.getAttribute("role"), container.getAttribute("aria-label")]
        .map((value) => String(value || "")).join(" ");
      const contextText = String(container.innerText || container.textContent || "");
      const hasLoginMarker = /(?:login|sign[ -]?in|auth|passport)/i.test(containerMarker) || loginPositiveText.test(contextText);
      if (!hasLoginMarker || loginNegativeText.test(contextText)) return null;
      let dataUrl = "";
      if (element.tagName === "CANVAS") {
        try { dataUrl = element.toDataURL("image/png"); } catch {}
      } else if (String(element.currentSrc || element.src || "").startsWith("data:image/")) {
        dataUrl = element.currentSrc || element.src;
      }
      return { dataUrl, tagName: element.tagName, containerVerified: true };
    };
    const text = document.body?.innerText || "";
    const ownProfile = [...document.querySelectorAll('a[href*="/user/profile/"]')].find((link) => (
      visible(link)
      && (link.textContent || "").trim() === "我"
      && /^\/user\/profile\/[A-Za-z0-9_-]{5,80}\/?$/.test(new URL(link.href, location.href).pathname)
    ));
    const qrCandidate = [...document.querySelectorAll(LOGIN_QR_SELECTORS.join(","))]
      .map((element) => qrInfo(element))
      .find(Boolean);
    const map = window.__INITIAL_STATE__?.note?.noteDetailMap || {};
    const userInfo = window.__INITIAL_STATE__?.user?.userInfo || {};
    const mapped = map[noteId]?.note || map[noteId]?.noteDetail?.note || map[noteId]?.noteDetail || null;
    const video = document.querySelector("video");
    const loginPageDetected = /^\/(?:login|website-login)(?:\/|$)/.test(location.pathname);
    const noteUnavailableDetected = location.pathname === "/404"
      || /(当前笔记暂时无法浏览|你访问的页面不见了)/.test(`${document.title}\n${text}`);
    return {
      note: mapped,
      currentVideoUrl: video?.currentSrc || video?.src || "",
      pageTitle: document.title || "",
      pageDescription: document.querySelector('meta[name="description"],meta[property="og:description"]')?.content || "",
      loginPageDetected,
      noteUnavailableDetected,
      loginPromptDetected: loginPageDetected
        || /(登录后查看|登录后推荐|扫码登录|手机号登录|获取验证码)/.test(text)
        || [...document.querySelectorAll('input[type="password"]')].some(visible),
      authenticatedUiDetected: Boolean(
        userInfo.userId || userInfo.user_id || userInfo.redId || userInfo.red_id || ownProfile
      ),
      challengeDetected: /(安全验证|安全限制|拖动滑块|访问过于频繁|操作过于频繁|完成验证|IP存在风险|可靠网络环境)/.test(text),
      qrCode: qrCandidate?.dataUrl || "",
      qrCodeVerified: Boolean(qrCandidate?.dataUrl),
      qrContainerVerified: Boolean(qrCandidate?.containerVerified),
      qrElementType: qrCandidate?.tagName?.toLowerCase() || "",
      scanned: /(扫码成功|请在手机上确认|已扫码)/.test(text),
      expired: /(二维码已失效|二维码过期|点击刷新)/.test(text),
    };
  }, expectedId, LOGIN_QR_POSITIVE_TEXT.source, LOGIN_QR_NEGATIVE_TEXT.source);
  const normalized = normalizeXiaohongshuNote(raw.note, expectedId);
  if (raw.currentVideoUrl) {
    const parsed = parseXiaohongshuMediaUrl(raw.currentVideoUrl);
    if (parsed) {
      normalized?.mediaCandidates?.push({
        url: parsed.href, width: normalized.metadata.width, height: normalized.metadata.height,
        bitrate: null, fps: null, codec: "unknown", container: "mp4", source: "dom_play", isDash: false,
      });
    }
  }
  return { ...raw, ...(normalized || {}), detailFound: Boolean(normalized) };
}

export async function qrCodeFromPage(page, inspected = {}) {
  if (inspected.qrCodeVerified === true && inspected.qrCode?.startsWith("data:image/") && inspected.qrCode.length <= QR_MAX_LENGTH) {
    return inspected.qrCode;
  }
  if (typeof page?.$ !== "function") return "";
  for (const selector of LOGIN_QR_SELECTORS) {
    const elements = typeof page.$$ === "function"
      ? await page.$$(selector).catch(() => [])
      : [await page.$(selector).catch(() => null)].filter(Boolean);
    for (const element of elements) {
      if (!element) continue;
      try {
        // A selector alone is not sufficient: a note/share dialog can contain
        // a square QR image too. If Puppeteer supports evaluation, require
        // the same explicit login-container checks used by inspectPage.
        const info = await element.evaluate?.((node, positiveSource, negativeSource) => {
          const visible = (value) => {
            const bounds = value?.getBoundingClientRect?.();
            const style = value ? getComputedStyle(value) : null;
            return Boolean(bounds && bounds.width > 0 && bounds.height > 0 && style?.visibility !== "hidden" && style?.display !== "none");
          };
          if (!visible(node)) return null;
          const bounds = node.getBoundingClientRect();
          const width = node.naturalWidth || node.width || bounds.width;
          const height = node.naturalHeight || node.height || bounds.height;
          if (width < 100 || height < 100 || Math.abs(width - height) > Math.max(width, height) * 0.15) return null;
          const marker = [node.id, node.className, node.getAttribute("alt"), node.getAttribute("aria-label"), node.getAttribute("data-testid")]
            .map((value) => String(value || "")).join(" ");
          if (/(?:^|[\s_-])(logo|brand|avatar|icon)(?:$|[\s_-])/i.test(marker)) return null;
          const container = node.closest('[role="dialog"], [class*="login"], [id*="login"], [class*="auth"], [id*="auth"], [class*="signin"], [id*="signin"], [class*="passport"], [id*="passport"]');
          if (!container) return null;
          const containerMarker = [container.id, container.className, container.getAttribute("role"), container.getAttribute("aria-label")]
            .map((value) => String(value || "")).join(" ");
          const contextText = String(container.innerText || container.textContent || "");
          const hasLoginMarker = /(?:login|sign[ -]?in|auth|passport)/i.test(containerMarker) || new RegExp(positiveSource, "i").test(contextText);
          return hasLoginMarker && !new RegExp(negativeSource, "i").test(contextText) ? { tagName: node.tagName } : null;
        }, LOGIN_QR_POSITIVE_TEXT.source, LOGIN_QR_NEGATIVE_TEXT.source).catch?.(() => null);
        // Lightweight test doubles do not implement evaluate; their selector
        // is already restricted to an explicit login container.
        if (typeof element.evaluate === "function" && !info) continue;
        const box = await element.boundingBox?.();
        if (box && (box.width < 100 || box.height < 100 || Math.abs(box.width - box.height) > Math.max(box.width, box.height) * 0.15)) continue;
        const encoded = await element.screenshot({ encoding: "base64" });
        const data = typeof encoded === "string" ? encoded : Buffer.from(encoded).toString("base64");
        const result = `data:image/png;base64,${data}`;
        if (result.length <= QR_MAX_LENGTH) return result;
      } catch {}
    }
  }
  return "";
}

function waitForDetailResponse(page, expectedId, timeout = 12_000) {
  if (typeof page?.waitForResponse !== "function") return Promise.resolve(null);
  return page.waitForResponse((response) => {
    try {
      const url = new URL(response.url());
      return response.status() === 200 && hostnameMatches(url.hostname, "xiaohongshu.com")
        && /\/api\/sns\/web\/v1\/(?:feed|note\/)/.test(url.pathname);
    } catch { return false; }
  }, { timeout }).then(async (response) => normalizeXiaohongshuNote(await response.json().catch(() => null), expectedId)).catch(() => null);
}

function transientAccessUrl(value, target) {
  try {
    const url = new URL(extractDataCollectionUrl(String(value || target.canonicalUrl)));
    const match = /^\/(?:explore|discovery\/item)\/([A-Za-z0-9_-]{5,80})\/?$/.exec(url.pathname);
    if (!loginNavigationAllowed(url.href) || match?.[1] !== target.contentId) return target.canonicalUrl;
    url.hash = "";
    return url.href;
  } catch { return target.canonicalUrl; }
}

async function fetchMedia(mediaUrl, { cookieHeader, referer, userAgent, lookup, fetchImpl, allowSyntheticDns }) {
  let current = parseXiaohongshuMediaUrl(mediaUrl);
  if (!current) throw new Error("Rejected an untrusted media URL");
  for (let redirectCount = 0; redirectCount <= MAX_MEDIA_REDIRECTS; redirectCount += 1) {
    await assertPublicHostname(current.hostname, lookup, { allowSyntheticDns });
    const response = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      headers: { Accept: "video/*,*/*;q=0.8", Cookie: cookieHeader, Referer: referer, "User-Agent": userAgent },
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel?.().catch(() => {});
      current = location ? parseXiaohongshuMediaUrl(new URL(location, current).href) : null;
      if (!current) throw new Error("Media redirect left the trusted Xiaohongshu boundary");
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Media request failed (${response.status})`);
    return { response, finalUrl: current.href };
  }
  throw new Error("Media redirected too many times");
}

function mediaType(contentType, url) {
  const type = String(contentType || "").split(";", 1)[0].trim().toLowerCase();
  if (["video/mp4", "application/octet-stream"].includes(type)) return { mimeType: "video/mp4", extension: "mp4" };
  if (type === "video/webm") return { mimeType: type, extension: "webm" };
  if (type === "video/quicktime") return { mimeType: type, extension: "mov" };
  try { if (new URL(url).pathname.toLowerCase().endsWith(".mp4")) return { mimeType: "video/mp4", extension: "mp4" }; } catch {}
  return null;
}

export class XiaohongshuWebCollector {
  constructor({
    dataDirectory,
    executablePath,
    launch = puppeteer.launch,
    connect = puppeteer.connect,
    lookup = dns.lookup,
    fetchImpl = fetch,
    allowSyntheticDns = process.env.YINGYAN_ALLOW_SYNTHETIC_DNS === "1",
  } = {}) {
    this.sessionsDirectory = path.join(dataDirectory || defaultDataDirectory(), "collector-browser-sessions");
    this.mediaDirectory = path.join(dataDirectory || defaultDataDirectory(), "collector-media");
    this.executablePath = executablePath || findBrowserExecutable();
    this.launch = launch;
    this.connect = connect;
    this.lookup = lookup;
    this.fetchImpl = fetchImpl;
    this.allowSyntheticDns = allowSyntheticDns;
    this.sessions = new Map();
    this.dnsChecks = new Map();
    fs.mkdirSync(this.sessionsDirectory, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.mediaDirectory, { recursive: true, mode: 0o700 });
    this.cleanupTimer = setInterval(() => this.closeIdleSessions(), 5 * 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  sessionKey(ownerUserId) { return `${safeOwnerKey(ownerUserId)}:${PLATFORM}`; }

  publicStatus(session, evidence = { authenticated: false, requiredGroups: 1, satisfiedGroups: 0 }, { includeQr = false } = {}) {
    return {
      ok: true, platform: PLATFORM, platformLabel: "小红书", supported: true, transport: "web_managed_browser",
      authenticated: evidence.authenticated, requiresLogin: !evidence.authenticated,
      action: evidence.authenticated ? null : "start_web_login",
      state: evidence.authenticated ? "authenticated" : session?.state || "login_required",
      qrCode: includeQr && session?.qrCode && session.state === "qr_ready" ? session.qrCode : null,
      expiresAt: session?.qrExpiresAt || null, checkedAt: new Date().toISOString(), evidence,
    };
  }

  async assertResourceHostname(hostname) {
    const normalized = String(hostname || "").toLowerCase();
    if (!this.dnsChecks.has(normalized)) {
      const check = assertPublicHostname(normalized, this.lookup, { allowSyntheticDns: this.allowSyntheticDns })
        .catch((error) => { this.dnsChecks.delete(normalized); throw error; });
      this.dnsChecks.set(normalized, check);
      setTimeout(() => this.dnsChecks.delete(normalized), 5 * 60 * 1000).unref?.();
    }
    return this.dnsChecks.get(normalized);
  }

  async createSession(ownerUserId) {
    if (!this.executablePath) throw collectorError("browser_unavailable", "网页解析服务未找到 Chrome 或 Edge", 503, { platform: PLATFORM });
    const userDataDir = path.join(this.sessionsDirectory, safeOwnerKey(ownerUserId), PLATFORM);
    fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
    let browser;
    try {
      const sandboxArgs = process.env.YINGYAN_BROWSER_NO_SANDBOX === "1" ? ["--no-sandbox", "--disable-setuid-sandbox"] : [];
      browser = await this.launch({
        executablePath: this.executablePath, headless: true, userDataDir,
        defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 1 }, protocolTimeout: 30_000,
        args: [...sandboxArgs, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--mute-audio"],
      });
    } catch {
      browser = await this.connectExistingProfile(userDataDir).catch(() => null);
      if (!browser) throw collectorError("browser_session_unavailable", "小红书登录会话暂时不可用", 503, { platform: PLATFORM });
    }
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    const userAgent = (await browser.userAgent()).replace(/HeadlessChrome\//, "Chrome/");
    await page.setUserAgent(userAgent);
    await page.setRequestInterception(true);
    page.on("request", async (request) => {
      try {
        const requestUrl = request.url();
        if (!pageResourceAllowed(requestUrl)) return request.abort("blockedbyclient");
        const parsed = new URL(requestUrl);
        if (parsed.protocol === "https:") await this.assertResourceHostname(parsed.hostname);
        if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !loginNavigationAllowed(requestUrl)) return request.abort("blockedbyclient");
        return request.continue();
      } catch { return request.abort("blockedbyclient"); }
    });
    page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
    const session = {
      browser, page, userAgent, state: "login_required", qrCode: null, qrExpiresAt: null,
      loginCookieBaseline: null, requiresReauthentication: false,
      lastActiveAt: Date.now(), operation: Promise.resolve(),
    };
    browser.on("disconnected", () => { if (this.sessions.get(this.sessionKey(ownerUserId)) === session) this.sessions.delete(this.sessionKey(ownerUserId)); });
    return session;
  }

  async connectExistingProfile(userDataDir) {
    const [portLine] = fs.readFileSync(path.join(userDataDir, "DevToolsActivePort"), "utf8").trim().split(/\s+/);
    const port = Number(portLine);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid browser debugging port");
    const browser = await this.connect({ browserURL: `http://127.0.0.1:${port}` });
    try {
      const browserSession = await browser.target().createCDPSession();
      const commandLine = await browserSession.send("Browser.getBrowserCommandLine");
      await browserSession.detach().catch(() => {});
      const argument = (commandLine.arguments || []).find((value) => String(value).startsWith("--user-data-dir="));
      if (!argument || path.resolve(String(argument).slice(16)) !== path.resolve(userDataDir)) throw new Error("Profile mismatch");
      return browser;
    } catch (error) { browser.disconnect(); throw error; }
  }

  async getSession(ownerUserId, { create = false } = {}) {
    const key = this.sessionKey(ownerUserId);
    let session = this.sessions.get(key);
    if (session && !session.browser.connected) { this.sessions.delete(key); session = null; }
    if (!session && create) { session = await this.createSession(ownerUserId); this.sessions.set(key, session); }
    if (session) session.lastActiveAt = Date.now();
    return session || null;
  }

  async runExclusive(session, operation) {
    const previous = session.operation.catch(() => {});
    let release;
    session.operation = new Promise((resolve) => { release = resolve; });
    await previous;
    try { return await operation(); } finally { release(); }
  }

  async status(ownerUserId, { includeQr = true } = {}) {
    const session = await this.getSession(ownerUserId);
    if (!session) return this.publicStatus(null, undefined, { includeQr });
    const cookies = await pageCookies(session.page);
    const cookieEvidence = authenticatedCookieEvidence(cookies);
    const state = session.page && !session.page.isClosed()
      ? await inspectPage(session.page, "").catch(() => ({}))
      : {};
    const fingerprint = sessionCookieFingerprint(cookies);
    const authenticated = cookieEvidence.authenticated && (
      session.state === "authenticated"
      || state.authenticatedUiDetected === true
      || Boolean(session.loginCookieBaseline && fingerprint && fingerprint !== session.loginCookieBaseline)
    );
    const evidence = { ...cookieEvidence, authenticated };
    if (state.challengeDetected) {
      session.state = "challenge_required";
    } else if (authenticated) {
      session.state = "authenticated"; session.requiresReauthentication = false;
      session.qrCode = null; session.qrExpiresAt = null;
    } else if (session.page && !session.page.isClosed()) {
      if (state.scanned) session.state = "waiting_confirmation";
      else if (state.expired) session.state = "qr_expired";
      else {
        const qrCode = await qrCodeFromPage(session.page, state);
        if (qrCode) { session.state = "qr_ready"; session.qrCode = qrCode; }
      }
    }
    return this.publicStatus(session, evidence, { includeQr });
  }

  async startLogin(ownerUserId, target) {
    if (target.platform !== PLATFORM) throw collectorError("platform_login_unsupported", "小红书网页登录尚未接入", 501);
    const session = await this.getSession(ownerUserId, { create: true });
    return this.runExclusive(session, async () => {
      const evidence = { ...authenticatedCookieEvidence(await pageCookies(session.page)), authenticated: false };
      session.state = "opening_login"; session.qrCode = null; session.qrExpiresAt = null;
      if (!session.requiresReauthentication) {
        await session.page.goto("https://www.xiaohongshu.com/explore", { waitUntil: "domcontentloaded", timeout: 25_000 });
        const initialState = await inspectPage(session.page, target.contentId);
        if (initialState.challengeDetected) {
          session.state = "challenge_required";
          throw collectorError("challenge_required", "小红书拒绝了当前网络环境，请更换可靠网络后重试", 428, { platform: PLATFORM });
        }
        if (initialState.authenticatedUiDetected && authenticatedCookieEvidence(await pageCookies(session.page)).authenticated) {
          session.state = "authenticated";
          return this.publicStatus(session, { ...evidence, authenticated: true }, { includeQr: true });
        }
      }
      const loginUrl = new URL("https://www.xiaohongshu.com/login");
      loginUrl.searchParams.set("redirectPath", target.canonicalUrl);
      await session.page.goto(loginUrl.href, { waitUntil: "domcontentloaded", timeout: 25_000 });
      const deadline = Date.now() + 12_000;
      let state = {};
      do {
        state = await inspectPage(session.page, target.contentId);
        state.qrCode = await qrCodeFromPage(session.page, state);
        if (state.qrCode || state.challengeDetected) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      } while (Date.now() < deadline);
      if (state.challengeDetected) throw collectorError("challenge_required", "小红书要求完成安全验证", 428, { platform: PLATFORM });
      if (!state.qrCode?.startsWith("data:image/") || state.qrCode.length > QR_MAX_LENGTH) {
        throw collectorError("login_unavailable", "小红书登录页没有返回可用二维码，请稍后重试", 502, { platform: PLATFORM });
      }
      session.state = "qr_ready"; session.qrCode = state.qrCode; session.qrExpiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      session.loginCookieBaseline = sessionCookieFingerprint(await pageCookies(session.page));
      return this.publicStatus(session, evidence, { includeQr: true });
    });
  }

  async resolve(ownerUserId, target, { sourceUrl } = {}) {
    if (target.platform !== PLATFORM) throw collectorError("platform_parser_unsupported", "小红书网页解析尚未接入", 501);
    const session = await this.getSession(ownerUserId);
    if (!session || session.state !== "authenticated" || !authenticatedCookieEvidence(await pageCookies(session.page)).authenticated) {
      throw collectorError("login_required", "请先登录小红书后再提取视频", 428, { platform: PLATFORM, action: "start_web_login" });
    }
    return this.runExclusive(session, async () => {
      const detailPromise = waitForDetailResponse(session.page, target.contentId);
      await session.page.goto(transientAccessUrl(sourceUrl, target), { waitUntil: "domcontentloaded", timeout: 25_000 });
      const [initialRendered, apiDetail] = await Promise.all([inspectPage(session.page, target.contentId), detailPromise]);
      const rendered = !apiDetail?.detailFound && !initialRendered.detailFound
        ? await inspectPage(session.page, target.contentId)
        : initialRendered;
      const page = apiDetail?.detailFound ? { ...rendered, ...apiDetail } : rendered;
      if (page.challengeDetected) throw collectorError("challenge_required", "平台要求重新完成安全验证", 428, { platform: PLATFORM });
      if ((page.loginPageDetected || page.loginPromptDetected) && !page.detailFound) {
        session.state = "login_required";
        session.requiresReauthentication = true;
        session.qrCode = null;
        session.qrExpiresAt = null;
        throw collectorError("login_required", "当前小红书登录会话已过期，请重新扫码", 428, { platform: PLATFORM });
      }
      if (page.noteUnavailableDetected && !page.detailFound) {
        throw collectorError(
          "video_unavailable",
          "小红书当前无法浏览该笔记；分享令牌可能已失效，或作品已删除、设为私密或限制访问",
          422,
          { platform: PLATFORM, contentId: target.contentId },
        );
      }
      if (!page.detailFound || !page.metadata) throw collectorError("video_metadata_not_found", "页面已加载，但未找到可验证的视频详情", 422, { platform: PLATFORM });
      if (page.metadata.id !== target.contentId) throw collectorError("video_id_mismatch", "页面返回的视频与请求链接不一致", 422, { platform: PLATFORM });
      const metadata = { ...page.metadata, coverUrl: parseXiaohongshuMediaUrl(page.metadata.coverUrl)?.href || "", canonicalUrl: target.canonicalUrl };
      const { downloadCandidates, previewCandidates } = selectCandidates(page.mediaCandidates);
      const cookies = await pageCookies(session.page);
      const requestContext = {
        cookieHeader: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
        referer: transientAccessUrl(sourceUrl, target), userAgent: session.userAgent,
      };
      const errors = [];
      const archiveFirst = async (values, purpose) => {
        for (const candidate of values.slice(0, 12)) {
          try { return { asset: await this.archiveMedia(ownerUserId, target, candidate, requestContext, purpose), candidate }; }
          catch (error) { errors.push(error.message); }
        }
        return null;
      };
      const download = await archiveFirst(downloadCandidates, "download");
      let preview = download && previewCandidates.some((candidate) => candidate.url === download.candidate.url) ? download : null;
      if (!preview) preview = await archiveFirst(previewCandidates, "preview");
      const resolvedDownload = download || preview;
      const resolvedPreview = preview || (download?.candidate.codec !== "h265" ? download : null);
      if (!resolvedDownload) throw collectorError(
        downloadCandidates.length ? "video_archive_failed" : "video_media_not_found",
        downloadCandidates.length ? "已解析视频信息，但无法安全归档媒体文件" : "该笔记未返回可归档的视频流，可能是图文笔记",
        downloadCandidates.length ? 502 : 422,
        { platform: PLATFORM, contentId: target.contentId, attempts: errors.length },
      );
      session.state = "authenticated";
      return {
        ok: true, platform: PLATFORM, state: "resolved", code: "VIDEO_ARCHIVED", metadata,
        localAsset: resolvedPreview?.asset || null, downloadAsset: resolvedDownload.asset, resolvedAt: new Date().toISOString(),
      };
    });
  }

  async archiveMedia(ownerUserId, target, candidate, requestContext, purpose) {
    const { response, finalUrl } = await fetchMedia(candidate.url, { ...requestContext, lookup: this.lookup, fetchImpl: this.fetchImpl, allowSyntheticDns: this.allowSyntheticDns });
    const media = mediaType(response.headers.get("content-type"), finalUrl);
    if (!media) { await response.body.cancel().catch(() => {}); throw new Error("Resolved resource is not a supported video"); }
    const declaredSize = Number(response.headers.get("content-length") || 0);
    if (declaredSize > MAX_MEDIA_BYTES) { await response.body.cancel().catch(() => {}); throw new Error("Resolved video exceeds the 1 GB archive limit"); }
    const quality = { width: candidate.width || null, height: candidate.height || null, bitrate: candidate.bitrate || null, fps: candidate.fps || null, codec: candidate.codec || "unknown", container: media.extension };
    const ownerDirectory = path.join(this.mediaDirectory, safeOwnerKey(ownerUserId));
    fs.mkdirSync(ownerDirectory, { recursive: true, mode: 0o700 });
    const id = crypto.createHash("sha256").update(`${safeOwnerKey(ownerUserId)}\0${PLATFORM}\0${target.contentId}\0${purpose}\0${quality.width || 0}x${quality.height || 0}\0${quality.codec}`).digest("hex");
    const fileName = `${id}.${media.extension}`;
    const filePath = path.join(ownerDirectory, fileName);
    if (!fs.existsSync(filePath)) {
      const temporaryPath = path.join(ownerDirectory, `.${fileName}.${process.pid}.${Date.now()}.partial`);
      let bytes = 0;
      const limiter = new Transform({ transform(chunk, _encoding, callback) { bytes += chunk.length; callback(bytes > MAX_MEDIA_BYTES ? new Error("Resolved video exceeds the 1 GB archive limit") : null, chunk); } });
      try { await pipeline(Readable.fromWeb(response.body), limiter, fs.createWriteStream(temporaryPath, { flags: "wx", mode: 0o600 })); await fs.promises.rename(temporaryPath, filePath); }
      catch (error) { await fs.promises.unlink(temporaryPath).catch(() => {}); throw error; }
    } else await response.body.cancel().catch(() => {});
    const stats = fs.statSync(filePath);
    return { id, localUrl: `/api/collector/media/${id}`, fileName, mimeType: media.mimeType, bytes: stats.size, archivedAt: stats.mtime.toISOString(), quality };
  }

  mediaForOwner(ownerUserId, id) {
    if (!/^[a-f0-9]{64}$/.test(String(id || ""))) return null;
    const directory = path.join(this.mediaDirectory, safeOwnerKey(ownerUserId));
    for (const extension of ["mp4", "webm", "mov"]) {
      const fileName = `${id}.${extension}`;
      const filePath = path.join(directory, fileName);
      if (fs.existsSync(filePath)) return { id, fileName, filePath, mimeType: extension === "webm" ? "video/webm" : extension === "mov" ? "video/quicktime" : "video/mp4" };
    }
    return null;
  }

  async closeIdleSessions(now = Date.now()) {
    for (const [key, session] of this.sessions) if (now - session.lastActiveAt >= SESSION_IDLE_MS) { this.sessions.delete(key); await session.browser.close().catch(() => {}); }
  }

  async close() {
    clearInterval(this.cleanupTimer);
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.browser.close()));
  }
}

export function createXiaohongshuWebCollector(options) {
  return new XiaohongshuWebCollector(options);
}
