import crypto from "node:crypto";
import { promises as dns } from "node:dns";
import fs from "node:fs";
import { BlockList, isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import puppeteer from "puppeteer-core";

import { DataCollectionError } from "./data-collection.mjs";

const PLATFORM = "douyin";
const LOGIN_COOKIE_GROUPS = Object.freeze([
  Object.freeze(["sessionid", "sessionid_ss", "sid_tt", "sid_guard"]),
  Object.freeze(["uid_tt", "uid_tt_ss", "passport_auth_status", "passport_auth_status_ss"]),
]);
const MAX_MEDIA_BYTES = 1024 * 1024 * 1024;
const MAX_MEDIA_REDIRECTS = 4;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const QR_MAX_LENGTH = 1024 * 1024;
const CHALLENGE_TEXT_PATTERN = /(完成验证|拖动(?:下方)?滑块|安全验证|请(?:先)?进行验证|访问过于频繁|操作过于频繁|账号存在风险)/;
const ALLOWED_PAGE_DOMAINS = Object.freeze([
  "douyin.com",
  "douyinstatic.com",
  "byteimg.com",
  "bytedance.com",
  "bytedance.net",
  "pstatp.com",
  "snssdk.com",
  "zijieapi.com",
  "bytetos.com",
  "bytescm.com",
  "bytegoofy.com",
  "yhgfb-cn-static.com",
  "yhgtb-cn-static.com",
  "byted-static.com",
  "amemv.com",
  "iesdouyin.com",
]);

const NON_PUBLIC_NETWORKS = new BlockList();
[
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].forEach(([network, prefix]) => NON_PUBLIC_NETWORKS.addSubnet(network, prefix, "ipv4"));
[
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:2::", 48],
  ["2001:10::", 28],
  ["2001:20::", 28],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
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

function pageResourceAllowed(value) {
  try {
    const url = new URL(value);
    if (["data:", "blob:"].includes(url.protocol)) return true;
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return ALLOWED_PAGE_DOMAINS.some((domain) => hostnameMatches(url.hostname, domain));
  } catch {
    return false;
  }
}

function loginNavigationAllowed(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.port
      && hostnameMatches(url.hostname, "douyin.com");
  } catch {
    return false;
  }
}

export function isPublicNetworkAddress(address) {
  const family = isIP(String(address || ""));
  if (!family) return false;
  const normalized = family === 6 && String(address).toLowerCase().startsWith("::ffff:")
    ? String(address).slice(7)
    : String(address);
  const normalizedFamily = isIP(normalized);
  if (!normalizedFamily) return false;
  return !NON_PUBLIC_NETWORKS.check(normalized, normalizedFamily === 4 ? "ipv4" : "ipv6");
}

function isSyntheticProxyAddress(address) {
  return /^198\.(?:18|19)\.\d{1,3}\.\d{1,3}$/.test(String(address || ""));
}

async function assertPublicHostname(hostname, lookup = dns.lookup, { allowSyntheticDns = false } = {}) {
  if (isIP(hostname)) {
    if (!isPublicNetworkAddress(hostname)) throw new Error("Blocked non-public network address");
    return;
  }
  const results = await lookup(hostname, { all: true, verbatim: true });
  if (!results.length || results.some(({ address }) => (
    !isPublicNetworkAddress(address) && !(allowSyntheticDns && isSyntheticProxyAddress(address))
  ))) {
    throw new Error("Blocked hostname with a non-public DNS result");
  }
}

export function parseDouyinMediaUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const directPlayPath = /^\/aweme\/v1\/play(?:\/dash)?\/?$/.test(url.pathname);
    if (hostname === "www.douyin.com" && directPlayPath) return url;
    if (hostnameMatches(hostname, "douyinvod.com")) return url;
    return null;
  } catch {
    return null;
  }
}

function sanitizeCoverUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
    return hostnameMatches(url.hostname, "douyinpic.com") ? url.href : "";
  } catch {
    return "";
  }
}

function cookieIsActive(cookie) {
  return Boolean(cookie?.value) && (!cookie.expires || cookie.expires < 0 || cookie.expires > Date.now() / 1000);
}

export function textIndicatesChallenge(value) {
  return CHALLENGE_TEXT_PATTERN.test(String(value || "").replace(/\s+/g, " "));
}

function authenticatedCookieEvidence(cookies) {
  const names = new Set(cookies.filter(cookieIsActive).map((cookie) => cookie.name));
  const evidence = LOGIN_COOKIE_GROUPS.map((group) => group.some((name) => names.has(name)));
  return {
    authenticated: evidence.every(Boolean),
    requiredGroups: evidence.length,
    satisfiedGroups: evidence.filter(Boolean).length,
  };
}

function collectHttpUrls(value, output, depth = 0) {
  if (depth > 6 || value == null) return;
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (["http:", "https:"].includes(url.protocol)) output.add(url.href);
    } catch {}
    return;
  }
  if (Array.isArray(value)) {
    value.slice(0, 100).forEach((item) => collectHttpUrls(item, output, depth + 1));
    return;
  }
  if (typeof value === "object") {
    Object.values(value).slice(0, 100).forEach((item) => collectHttpUrls(item, output, depth + 1));
  }
}

function finitePositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function finiteCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

function isoDateFromSeconds(value) {
  const seconds = finitePositiveNumber(value);
  if (!seconds) return null;
  const timestamp = seconds > 10_000_000_000 ? seconds : seconds * 1000;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function codecFromValues(...values) {
  const source = values.map((value) => String(value || "").toLowerCase()).join(" ");
  if (/h\.?(?:265)|hevc|bytevc1|bytevc2/.test(source)) return "h265";
  if (/h\.?(?:264)|avc/.test(source)) return "h264";
  return "unknown";
}

function mediaAddressCandidates(address, defaults = {}) {
  if (!address) return [];
  const urls = new Set();
  collectHttpUrls(address, urls);
  const object = address && typeof address === "object" && !Array.isArray(address) ? address : {};
  const width = finitePositiveNumber(object.width ?? object.video_width ?? defaults.width);
  const height = finitePositiveNumber(object.height ?? object.video_height ?? defaults.height);
  const bitrate = finitePositiveNumber(
    defaults.bitrate
      ?? object.bit_rate
      ?? object.bitRate
      ?? object.data_rate
      ?? object.dataRate,
  );
  const fps = finitePositiveNumber(defaults.fps ?? object.fps ?? object.FPS);
  const container = String(defaults.container || object.format || object.mime_type || "").toLowerCase();
  const codec = defaults.codec && defaults.codec !== "unknown"
    ? defaults.codec
    : codecFromValues(defaults.codec, defaults.gearName, defaults.urlKey, object.url_key, object.uri, container);
  const source = String(defaults.source || "play");
  const isDash = Boolean(defaults.isDash)
    || /dash|m4s|audio/.test(`${container} ${source} ${object.url_key || ""} ${object.uri || ""}`.toLowerCase());
  return [...urls].map((url) => ({
    url,
    width,
    height,
    bitrate,
    fps,
    codec,
    container: container || "mp4",
    gearName: String(defaults.gearName || ""),
    source,
    isDash,
  }));
}

function collectDouyinMediaCandidates(video) {
  const candidates = [];
  const width = finitePositiveNumber(video.width);
  const height = finitePositiveNumber(video.height);
  const add = (address, defaults) => candidates.push(...mediaAddressCandidates(address, {
    width,
    height,
    ...defaults,
  }));

  add(video.download_addr ?? video.downloadAddr, { width: null, height: null, source: "download" });
  add(video.play_addr ?? video.playAddr, { width: null, height: null, source: "play" });
  add(video.play_addr_h264 ?? video.playAddrH264, { width: null, height: null, source: "play_h264", codec: "h264" });
  add(video.play_addr_265 ?? video.playAddr265, { width: null, height: null, source: "play_h265", codec: "h265" });

  const bitRates = Array.isArray(video.bit_rate)
    ? video.bit_rate
    : Array.isArray(video.bitRate)
      ? video.bitRate
      : [];
  bitRates.forEach((entry) => {
    if (!entry || typeof entry !== "object") return;
    const defaults = {
      width: finitePositiveNumber(entry.width) || width,
      height: finitePositiveNumber(entry.height) || height,
      bitrate: finitePositiveNumber(entry.bit_rate ?? entry.bitRate ?? entry.data_rate ?? entry.dataRate),
      fps: finitePositiveNumber(entry.fps ?? entry.FPS),
      container: String(entry.format || entry.mime_type || entry.mimeType || ""),
      gearName: String(entry.gear_name || entry.gearName || entry.quality_type || ""),
      codec: codecFromValues(
        entry.codec_type,
        entry.codecType,
        entry.format,
        entry.gear_name,
        entry.gearName,
        entry.video_extra,
      ),
      source: "bitrate",
    };
    add(entry.play_addr ?? entry.playAddr, defaults);
    add(entry.play_addr_h264 ?? entry.playAddrH264, { ...defaults, codec: "h264", source: "bitrate_h264" });
    add(entry.play_addr_265 ?? entry.playAddr265, { ...defaults, codec: "h265", source: "bitrate_h265" });
  });

  const byUrl = new Map();
  for (const candidate of candidates) {
    const trusted = parseDouyinMediaUrl(candidate.url);
    if (!trusted) continue;
    const normalized = { ...candidate, url: trusted.href };
    const existing = byUrl.get(normalized.url);
    const normalizedScore = (normalized.width || 0) * (normalized.height || 0) + (normalized.bitrate || 0) / 1_000_000;
    const existingScore = existing
      ? (existing.width || 0) * (existing.height || 0) + (existing.bitrate || 0) / 1_000_000
      : -1;
    if (!existing || normalizedScore > existingScore || (existing.codec === "unknown" && normalized.codec !== "unknown")) {
      byUrl.set(normalized.url, normalized);
    }
  }
  return [...byUrl.values()].slice(0, 64);
}

function candidateSortValue(candidate) {
  return [
    (candidate.width || 0) * (candidate.height || 0),
    candidate.bitrate || 0,
    candidate.fps || 0,
  ];
}

function compareMediaCandidates(left, right) {
  const leftValues = candidateSortValue(left);
  const rightValues = candidateSortValue(right);
  for (let index = 0; index < leftValues.length; index += 1) {
    if (leftValues[index] !== rightValues[index]) return rightValues[index] - leftValues[index];
  }
  return left.url.localeCompare(right.url);
}

function isMuxedVideoCandidate(candidate) {
  if (!candidate?.url || candidate.isDash) return false;
  const descriptor = `${candidate.container || ""} ${candidate.source || ""} ${candidate.url}`.toLowerCase();
  return !/m4s|audio\//.test(descriptor);
}

export function selectDouyinMediaCandidates(candidates) {
  const downloadCandidates = (Array.isArray(candidates) ? candidates : [])
    .filter(isMuxedVideoCandidate)
    .sort(compareMediaCandidates);
  const previewCandidates = downloadCandidates
    .filter((candidate) => !["h265", "hevc", "bytevc1", "bytevc2"].includes(String(candidate.codec || "").toLowerCase()));
  return { downloadCandidates, previewCandidates };
}

function prioritizePlaybackCandidates(candidates, platformDownloadAllowed) {
  if (platformDownloadAllowed) return candidates;
  const values = Array.isArray(candidates) ? candidates : [];
  return [
    ...values.filter((candidate) => String(candidate?.source || "") !== "download"),
    ...values.filter((candidate) => String(candidate?.source || "") === "download"),
  ];
}

function publicMediaQuality(candidate) {
  if (!candidate) return null;
  return {
    width: finitePositiveNumber(candidate.width),
    height: finitePositiveNumber(candidate.height),
    bitrate: finitePositiveNumber(candidate.bitrate),
    fps: finitePositiveNumber(candidate.fps),
    codec: ["h264", "h265"].includes(candidate.codec) ? candidate.codec : "unknown",
    container: String(candidate.container || "mp4").slice(0, 24),
  };
}

export function normalizeDouyinApiDetail(payload) {
  const detail = payload?.aweme_detail || payload?.awemeDetail || payload?.item || null;
  if (!detail || typeof detail !== "object") return null;
  const video = detail.video && typeof detail.video === "object" ? detail.video : {};
  const authorInfo = detail.author && typeof detail.author === "object" ? detail.author : {};
  const statistics = detail.statistics && typeof detail.statistics === "object" ? detail.statistics : {};
  const control = detail.video_control && typeof detail.video_control === "object"
    ? detail.video_control
    : detail.videoControl && typeof detail.videoControl === "object"
      ? detail.videoControl
      : {};
  const mediaCandidates = collectDouyinMediaCandidates(video);
  const mediaUrls = new Set(mediaCandidates.map((candidate) => candidate.url));
  [
    video.download_addr,
    video.downloadAddr,
    video.play_addr,
    video.playAddr,
    video.play_addr_h264,
    video.play_addr_265,
    video.misc_download_addrs,
    video.bit_rate,
    video.bitRate,
  ].forEach((value) => collectHttpUrls(value, mediaUrls));
  const coverUrls = new Set();
  [video.cover, video.origin_cover, video.originCover, video.cover_original_scale]
    .forEach((value) => collectHttpUrls(value, coverUrls));
  const durationValue = Number(video.duration ?? detail.duration ?? 0);
  const widthValue = Number(video.width ?? detail.width ?? 0);
  const heightValue = Number(video.height ?? detail.height ?? 0);
  const preventDownloadType = Number(control.prevent_download_type ?? control.preventDownloadType ?? 0);
  const downloadAllowed = control.allow_download === true
    && detail.prevent_download !== true
    && (!Number.isFinite(preventDownloadType) || preventDownloadType === 0);
  return {
    detailFound: true,
    metadata: {
      id: String(detail.aweme_id || detail.awemeId || detail.id || ""),
      title: String(detail.item_title || detail.title || detail.desc || ""),
      description: String(detail.desc || detail.item_title || detail.title || ""),
      createdAt: isoDateFromSeconds(detail.create_time ?? detail.createTime),
      author: {
        id: String(authorInfo.uid || authorInfo.user_id || authorInfo.userId || ""),
        secUid: String(authorInfo.sec_uid || authorInfo.secUid || ""),
        uniqueId: String(authorInfo.unique_id || authorInfo.uniqueId || authorInfo.short_id || ""),
        nickname: String(authorInfo.nickname || authorInfo.nickName || ""),
        signature: String(authorInfo.signature || authorInfo.desc || ""),
        followerCount: finiteCount(authorInfo.follower_count ?? authorInfo.followerCount),
      },
      statistics: {
        playCount: finiteCount(statistics.play_count ?? statistics.playCount),
        likeCount: finiteCount(statistics.digg_count ?? statistics.diggCount),
        commentCount: finiteCount(statistics.comment_count ?? statistics.commentCount),
        collectCount: finiteCount(statistics.collect_count ?? statistics.collectCount),
        shareCount: finiteCount(statistics.share_count ?? statistics.shareCount),
      },
      durationMs: Number.isFinite(durationValue) && durationValue > 0 ? durationValue : null,
      width: Number.isFinite(widthValue) && widthValue > 0 ? widthValue : null,
      height: Number.isFinite(heightValue) && heightValue > 0 ? heightValue : null,
      coverUrl: [...coverUrls][0] || "",
      downloadAllowed,
    },
    mediaCandidates,
    mediaUrls: [...mediaUrls].slice(0, 32),
  };
}

function waitForDouyinDetailResponse(page, expectedContentId, timeout = 12_000) {
  if (typeof page?.waitForResponse !== "function") return Promise.resolve(null);
  return page.waitForResponse((response) => {
    try {
      const url = new URL(response.url());
      return response.status() === 200
        && url.protocol === "https:"
        && hostnameMatches(url.hostname, "douyin.com")
        && url.pathname === "/aweme/v1/web/aweme/detail/"
        && url.searchParams.get("aweme_id") === expectedContentId;
    } catch {
      return false;
    }
  }, { timeout }).then(async (response) => {
    const payload = await response.json().catch(() => null);
    return normalizeDouyinApiDetail(payload);
  }).catch(() => null);
}

export function findBrowserExecutable(environment = process.env, platform = process.platform) {
  const explicit = String(environment.YINGYAN_BROWSER_EXECUTABLE || "").trim();
  if (explicit && fs.existsSync(explicit)) return explicit;

  const candidates = platform === "darwin"
    ? [
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      ]
    : platform === "win32"
      ? [
          path.join(environment.PROGRAMFILES || "", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(environment["PROGRAMFILES(X86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(environment.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(environment.PROGRAMFILES || "", "Google", "Chrome", "Application", "chrome.exe"),
        ]
      : [
          "/usr/bin/google-chrome-stable",
          "/usr/bin/google-chrome",
          "/usr/bin/microsoft-edge-stable",
          "/usr/bin/chromium",
          "/usr/bin/chromium-browser",
        ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || "";
}

async function pageCookies(page) {
  if (typeof page.browserContext === "function") {
    const context = page.browserContext();
    if (typeof context.cookies === "function") return context.cookies();
  }
  if (typeof page.cookies === "function") return page.cookies("https://www.douyin.com/");
  return [];
}

async function inspectDouyinPage(page) {
  return page.evaluate(async (challengeTextPatternSource) => {
    const challengeTextPattern = new RegExp(challengeTextPatternSource);
    const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const isVisible = (element) => {
      if (!element) return false;
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0
        && bounds.width > 0 && bounds.height > 0;
    };
    const normalizeUrl = (value) => {
      if (typeof value !== "string" || !value.trim()) return "";
      let candidate = value.trim();
      if (/^https?%3a/i.test(candidate)) {
        try { candidate = decodeURIComponent(candidate); } catch {}
      }
      try {
        const parsed = new URL(candidate, location.href);
        return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
      } catch {
        return "";
      }
    };
    const collectUrls = (value, output, depth = 0) => {
      if (depth > 5 || value == null) return;
      if (typeof value === "string") {
        const url = normalizeUrl(value);
        if (url) output.add(url);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((item) => collectUrls(item, output, depth + 1));
        return;
      }
      if (typeof value === "object") {
        ["url", "src", "urlList", "url_list", "urls", "playUrl", "play_url", "downloadUrl", "download_url"]
          .forEach((key) => collectUrls(value[key], output, depth + 1));
      }
    };
    const parseRenderData = () => {
      const node = document.querySelector("#RENDER_DATA");
      if (!node?.textContent) return null;
      const source = node.textContent.trim();
      let decoded = "";
      try { decoded = decodeURIComponent(source); } catch {}
      for (const candidate of [source, decoded]) {
        if (!candidate) continue;
        try { return JSON.parse(candidate); } catch {}
      }
      return null;
    };
    const detectGates = () => {
      const overlays = [...document.querySelectorAll('[role="dialog"], article, [class*="modal"], [class*="mask"], [class*="popup"]')]
        .filter(isVisible);
      const loginPromptDetected = overlays.some((element) => /(登录|扫码登录|手机号登录)/.test(element.innerText || ""))
        || [...document.querySelectorAll('input[type="password"]')].some(isVisible);
      const challengeDetected = overlays.some((element) => challengeTextPattern.test((element.innerText || "").replace(/\s+/g, " ")))
        || [...document.querySelectorAll('iframe[src*="verify"], iframe[src*="captcha"], [id*="captcha"], [class*="captcha"], [class*="verify-dialog"], [class*="verifyDialog"], [class*="verify-mask"]')]
          .some(isVisible);
      return { loginPromptDetected, challengeDetected };
    };
    const findQrImage = () => [...document.querySelectorAll('article img[src^="data:image"], [role="dialog"] img[src^="data:image"]')]
      .find((image) => isVisible(image) && (image.naturalWidth >= 180 || image.width >= 180));

    const deadline = Date.now() + 9000;
    let renderData;
    let gates;
    let qrCode = "";
    let detailSeenAt = 0;
    do {
      renderData = parseRenderData();
      gates = detectGates();
      qrCode = findQrImage()?.src || "";
      if (gates.challengeDetected || qrCode) break;
      if (renderData?.app?.videoDetail && !detailSeenAt) detailSeenAt = Date.now();
      if (detailSeenAt && Date.now() - detailSeenAt >= 1200) break;
      await delay(250);
    } while (Date.now() < deadline);

    const detail = renderData?.app?.videoDetail || null;
    const video = detail?.video || detail?.videoInfo || {};
    const download = detail?.download || {};
    const authorInfo = detail?.authorInfo || detail?.author || {};
    const statistics = detail?.statistics || detail?.stats || {};
    const mediaUrls = new Set();
    const mediaCandidates = [];
    const codecFrom = (...values) => {
      const source = values.map((value) => String(value || "").toLowerCase()).join(" ");
      if (/h\.?(?:265)|hevc|bytevc1|bytevc2/.test(source)) return "h265";
      if (/h\.?(?:264)|avc/.test(source)) return "h264";
      return "unknown";
    };
    const addMediaCandidates = (address, defaults = {}) => {
      const urls = new Set();
      collectUrls(address, urls);
      const object = address && typeof address === "object" && !Array.isArray(address) ? address : {};
      urls.forEach((url) => mediaCandidates.push({
        url,
        width: Number(object.width ?? object.videoWidth ?? defaults.width) || null,
        height: Number(object.height ?? object.videoHeight ?? defaults.height) || null,
        bitrate: Number(defaults.bitrate ?? object.bitRate ?? object.bit_rate ?? object.dataRate ?? object.data_rate) || null,
        fps: Number(defaults.fps ?? object.fps ?? object.FPS) || null,
        codec: defaults.codec || codecFrom(defaults.gearName, object.urlKey, object.url_key, object.uri),
        container: String(defaults.container || object.format || object.mimeType || object.mime_type || "mp4"),
        source: String(defaults.source || "play"),
        isDash: /dash|m4s|audio/.test(`${defaults.source || ""} ${defaults.container || ""} ${object.urlKey || object.url_key || ""}`.toLowerCase()),
      }));
    };
    [
      download.url,
      download.urlList,
      download.url_list,
      download.downloadUrl,
      download.download_url,
      video.downloadAddr,
      video.download_addr,
      video.playAddr,
      video.play_addr,
      video.playApi,
      video.playUrl,
      video.play_url,
      video.bitRateList,
      video.bit_rate,
    ].forEach((value) => collectUrls(value, mediaUrls));
    addMediaCandidates(download.url || download.urlList || download.url_list || download.downloadUrl || download.download_url, {
      width: null,
      height: null,
      source: "download",
    });
    addMediaCandidates(video.downloadAddr || video.download_addr, { width: null, height: null, source: "download" });
    addMediaCandidates(video.playAddr || video.play_addr || video.playApi || video.playUrl || video.play_url, {
      width: null,
      height: null,
      source: "play",
    });
    const bitRates = Array.isArray(video.bitRateList) ? video.bitRateList : Array.isArray(video.bit_rate) ? video.bit_rate : [];
    bitRates.forEach((entry) => {
      if (!entry || typeof entry !== "object") return;
      const defaults = {
        width: entry.width || video.width,
        height: entry.height || video.height,
        bitrate: entry.bitRate || entry.bit_rate || entry.dataRate || entry.data_rate,
        fps: entry.fps || entry.FPS,
        codec: codecFrom(entry.codecType, entry.codec_type, entry.format, entry.gearName, entry.gear_name, entry.videoExtra, entry.video_extra),
        container: entry.format || entry.mimeType || entry.mime_type,
        gearName: entry.gearName || entry.gear_name,
        source: "bitrate",
      };
      addMediaCandidates(entry.playAddr || entry.play_addr, defaults);
      addMediaCandidates(entry.playAddrH264 || entry.play_addr_h264, { ...defaults, codec: "h264", source: "bitrate_h264" });
      addMediaCandidates(entry.playAddr265 || entry.play_addr_265, { ...defaults, codec: "h265", source: "bitrate_h265" });
    });
    const coverUrls = new Set();
    [video.cover, video.originCover, video.origin_cover, detail?.cover]
      .forEach((value) => collectUrls(value, coverUrls));
    const durationValue = Number(video.duration ?? detail?.duration ?? 0);
    const widthValue = Number(video.width ?? detail?.width ?? 0);
    const heightValue = Number(video.height ?? detail?.height ?? 0);
    const loginText = [...document.querySelectorAll("article, [role=dialog]")]
      .filter(isVisible)
      .map((element) => element.innerText || "")
      .join("\n");

    return {
      pageTitle: document.title || "",
      pageDescription: document.querySelector('meta[name="description"], meta[property="og:description"]')?.content || "",
      loginPromptDetected: Boolean(gates?.loginPromptDetected),
      challengeDetected: Boolean(gates?.challengeDetected),
      loginText: loginText.slice(0, 1200),
      qrCode,
      detailFound: Boolean(detail),
      metadata: detail ? {
        id: String(detail.awemeId || detail.aweme_id || detail.id || ""),
        title: String(detail.itemTitle || detail.item_title || detail.title || detail.desc || ""),
        description: String(detail.desc || detail.itemTitle || detail.item_title || detail.title || ""),
        createdAt: (() => {
          const value = Number(detail.createTime ?? detail.create_time);
          if (!Number.isFinite(value) || value <= 0) return null;
          const date = new Date(value > 10000000000 ? value : value * 1000);
          return Number.isNaN(date.getTime()) ? null : date.toISOString();
        })(),
        author: {
          id: String(authorInfo.uid || authorInfo.userId || authorInfo.user_id || ""),
          secUid: String(authorInfo.secUid || authorInfo.sec_uid || ""),
          uniqueId: String(authorInfo.uniqueId || authorInfo.unique_id || authorInfo.shortId || authorInfo.short_id || ""),
          nickname: String(authorInfo.nickname || authorInfo.nickName || ""),
          signature: String(authorInfo.signature || authorInfo.desc || ""),
          followerCount: Number(authorInfo.followerCount ?? authorInfo.follower_count) || null,
        },
        statistics: {
          playCount: Number(statistics.playCount ?? statistics.play_count) || null,
          likeCount: Number(statistics.diggCount ?? statistics.digg_count) || null,
          commentCount: Number(statistics.commentCount ?? statistics.comment_count) || null,
          collectCount: Number(statistics.collectCount ?? statistics.collect_count) || null,
          shareCount: Number(statistics.shareCount ?? statistics.share_count) || null,
        },
        durationMs: Number.isFinite(durationValue) && durationValue > 0 ? durationValue : null,
        width: Number.isFinite(widthValue) && widthValue > 0 ? widthValue : null,
        height: Number.isFinite(heightValue) && heightValue > 0 ? heightValue : null,
        coverUrl: [...coverUrls][0] || "",
        downloadAllowed: download.allowDownload === true,
      } : null,
      mediaCandidates: mediaCandidates.slice(0, 64),
      mediaUrls: [...mediaUrls].slice(0, 24),
    };
  }, CHALLENGE_TEXT_PATTERN.source);
}

function expectedVideoId(target) {
  return /^\d{5,32}$/.test(String(target?.contentId || "")) ? String(target.contentId) : "";
}

function mediaTypeAndExtension(contentType, url) {
  const normalized = String(contentType || "").split(";", 1)[0].trim().toLowerCase();
  if (normalized === "video/webm") return { mimeType: normalized, extension: "webm" };
  if (normalized === "video/quicktime") return { mimeType: normalized, extension: "mov" };
  if (normalized === "video/mp4" || normalized === "application/octet-stream") {
    return { mimeType: "video/mp4", extension: "mp4" };
  }
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith(".webm")) return { mimeType: "video/webm", extension: "webm" };
    if (pathname.endsWith(".mov")) return { mimeType: "video/quicktime", extension: "mov" };
    if (pathname.endsWith(".mp4")) return { mimeType: "video/mp4", extension: "mp4" };
  } catch {}
  return null;
}

async function fetchMedia(mediaUrl, {
  cookieHeader,
  referer,
  userAgent,
  lookup = dns.lookup,
  fetchImpl = fetch,
  allowSyntheticDns = false,
}) {
  let current = parseDouyinMediaUrl(mediaUrl);
  if (!current) throw new Error("Rejected an untrusted media URL");
  for (let redirectCount = 0; redirectCount <= MAX_MEDIA_REDIRECTS; redirectCount += 1) {
    await assertPublicHostname(current.hostname, lookup, { allowSyntheticDns });
    const response = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        accept: "video/*,application/octet-stream;q=0.9,*/*;q=0.1",
        cookie: cookieHeader,
        referer,
        "user-agent": userAgent,
      },
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel?.().catch(() => {});
      if (!location) throw new Error("Media redirect is missing a target");
      current = parseDouyinMediaUrl(new URL(location, current).href);
      if (!current) throw new Error("Media redirect left the trusted Douyin boundary");
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Media request failed (${response.status})`);
    return { response, finalUrl: current.href };
  }
  throw new Error("Media redirected too many times");
}

export class WebDataCollector {
  constructor({
    dataDirectory,
    executablePath,
    launch = puppeteer.launch,
    connect = puppeteer.connect,
    lookup = dns.lookup,
    fetchImpl = fetch,
    allowSyntheticDns = process.env.YINGYAN_ALLOW_SYNTHETIC_DNS === "1",
  } = {}) {
    this.dataDirectory = dataDirectory || path.join(process.cwd(), ".data");
    this.sessionsDirectory = path.join(this.dataDirectory, "collector-browser-sessions");
    this.mediaDirectory = path.join(this.dataDirectory, "collector-media");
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

  sessionKey(ownerUserId, platform = PLATFORM) {
    return `${safeOwnerKey(ownerUserId)}:${platform}`;
  }

  publicStatus(session, evidence = { authenticated: false, requiredGroups: 2, satisfiedGroups: 0 }, { includeQr = false } = {}) {
    return {
      ok: true,
      platform: PLATFORM,
      platformLabel: "抖音",
      supported: true,
      transport: "web_managed_browser",
      authenticated: evidence.authenticated,
      requiresLogin: !evidence.authenticated,
      action: evidence.authenticated ? null : "start_web_login",
      state: evidence.authenticated ? "authenticated" : session?.state || "login_required",
      qrCode: includeQr && session?.state === "qr_ready" && typeof session.qrCode === "string" ? session.qrCode : null,
      expiresAt: session?.qrExpiresAt || null,
      checkedAt: new Date().toISOString(),
      evidence: {
        requiredGroups: evidence.requiredGroups,
        satisfiedGroups: evidence.satisfiedGroups,
      },
    };
  }

  async assertResourceHostname(hostname) {
    const normalized = String(hostname || "").toLowerCase();
    if (!this.dnsChecks.has(normalized)) {
      const check = assertPublicHostname(normalized, this.lookup, { allowSyntheticDns: this.allowSyntheticDns }).catch((error) => {
        this.dnsChecks.delete(normalized);
        throw error;
      });
      this.dnsChecks.set(normalized, check);
      setTimeout(() => this.dnsChecks.delete(normalized), 5 * 60 * 1000).unref?.();
    }
    return this.dnsChecks.get(normalized);
  }

  async createSession(ownerUserId) {
    if (!this.executablePath) {
      throw collectorError(
        "browser_unavailable",
        "网页解析服务未找到 Chrome 或 Edge，请在服务器安装浏览器或配置 YINGYAN_BROWSER_EXECUTABLE",
        503,
        { platform: PLATFORM },
      );
    }
    const ownerKey = safeOwnerKey(ownerUserId);
    const userDataDir = path.join(this.sessionsDirectory, ownerKey, PLATFORM);
    fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
    let browser;
    try {
      const sandboxArgs = process.env.YINGYAN_BROWSER_NO_SANDBOX === "1"
        ? ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
        : [];
      browser = await this.launch({
        executablePath: this.executablePath,
        headless: true,
        userDataDir,
        defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 1 },
        protocolTimeout: 30_000,
        args: [
          ...sandboxArgs,
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          "--disable-component-update",
          "--disable-features=Translate,MediaRouter,OptimizationHints",
          "--disable-sync",
          "--mute-audio",
        ],
      });
    } catch {
      browser = await this.connectExistingProfile(userDataDir).catch(() => null);
      if (!browser) {
        throw collectorError(
          "browser_session_unavailable",
          "平台登录会话暂时不可用，请稍后重试",
          503,
          { platform: PLATFORM },
        );
      }
    }
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    const originalUserAgent = await browser.userAgent();
    const userAgent = originalUserAgent.replace(/HeadlessChrome\//, "Chrome/");
    await page.setUserAgent(userAgent);
    await page.setRequestInterception(true);
    page.on("request", async (request) => {
      const requestUrl = request.url();
      try {
        if (!pageResourceAllowed(requestUrl)) return request.abort("blockedbyclient");
        const parsed = new URL(requestUrl);
        if (parsed.protocol === "https:") await this.assertResourceHostname(parsed.hostname);
        if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !loginNavigationAllowed(requestUrl)) {
          return request.abort("blockedbyclient");
        }
        return request.continue();
      } catch {
        return request.abort("blockedbyclient");
      }
    });
    page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
    const session = {
      ownerKey,
      browser,
      page,
      userAgent,
      state: "login_required",
      qrCode: null,
      qrExpiresAt: null,
      lastActiveAt: Date.now(),
      operation: Promise.resolve(),
    };
    browser.on("disconnected", () => {
      const current = this.sessions.get(this.sessionKey(ownerUserId));
      if (current === session) this.sessions.delete(this.sessionKey(ownerUserId));
    });
    return session;
  }

  async connectExistingProfile(userDataDir) {
    const activePortPath = path.join(userDataDir, "DevToolsActivePort");
    const [portLine] = fs.readFileSync(activePortPath, "utf8").trim().split(/\s+/);
    const port = Number(portLine);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid browser debugging port");
    const browser = await this.connect({ browserURL: `http://127.0.0.1:${port}` });
    try {
      const browserSession = await browser.target().createCDPSession();
      const commandLine = await browserSession.send("Browser.getBrowserCommandLine");
      await browserSession.detach().catch(() => {});
      const directoryArgument = (commandLine.arguments || [])
        .find((argument) => String(argument).startsWith("--user-data-dir="));
      const actualDirectory = directoryArgument ? String(directoryArgument).slice("--user-data-dir=".length) : "";
      if (!actualDirectory || path.resolve(actualDirectory) !== path.resolve(userDataDir)) {
        throw new Error("Browser profile does not match the requested session");
      }
      return browser;
    } catch (error) {
      browser.disconnect();
      throw error;
    }
  }

  async getSession(ownerUserId, { create = false } = {}) {
    const key = this.sessionKey(ownerUserId);
    let session = this.sessions.get(key);
    if (session && !session.browser.connected) {
      this.sessions.delete(key);
      session = null;
    }
    if (!session && create) {
      try {
        session = await this.createSession(ownerUserId);
      } catch (error) {
        if (error instanceof DataCollectionError) throw error;
        throw collectorError(
          "browser_session_unavailable",
          "平台登录会话暂时不可用，请稍后重试",
          503,
          { platform: PLATFORM },
        );
      }
      this.sessions.set(key, session);
    }
    if (session) session.lastActiveAt = Date.now();
    return session || null;
  }

  async runExclusive(session, operation) {
    const previous = session.operation.catch(() => {});
    let release;
    session.operation = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async status(ownerUserId, { includeQr = true } = {}) {
    const session = await this.getSession(ownerUserId);
    if (!session) return this.publicStatus(null, undefined, { includeQr });
    const cookies = await pageCookies(session.page);
    const evidence = authenticatedCookieEvidence(cookies);
    if (evidence.authenticated) {
      session.state = "authenticated";
      session.qrCode = null;
      session.qrExpiresAt = null;
    } else if (session.state === "authenticated") {
      session.state = "login_required";
    }
    if (!evidence.authenticated && session.page && !session.page.isClosed()) {
      const state = await session.page.evaluate(() => {
        const text = document.body?.innerText || "";
        const qr = [...document.querySelectorAll('article img[src^="data:image"], [role="dialog"] img[src^="data:image"]')]
          .find((image) => (image.naturalWidth || image.width) >= 180)?.src || "";
        return {
          qr,
          scanned: /(扫码成功|请在手机上确认|已扫码)/.test(text),
          expired: /(二维码已失效|点击刷新|二维码过期)/.test(text),
        };
      }).catch(() => ({ qr: "", scanned: false, expired: false }));
      if (state.scanned) session.state = "waiting_confirmation";
      else if (state.expired) session.state = "qr_expired";
      else if (state.qr && state.qr.length <= QR_MAX_LENGTH) {
        session.state = "qr_ready";
        session.qrCode = state.qr;
      }
    }
    return this.publicStatus(session, evidence, { includeQr });
  }

  async startLogin(ownerUserId, target) {
    if (target.platform !== PLATFORM) {
      throw collectorError("platform_login_unsupported", `${target.platformLabel || "该平台"}网页登录尚未接入`, 501, {
        platform: target.platform,
      });
    }
    const session = await this.getSession(ownerUserId, { create: true });
    return this.runExclusive(session, async () => {
      const cookies = await pageCookies(session.page);
      const currentEvidence = authenticatedCookieEvidence(cookies);
      if (currentEvidence.authenticated) {
        session.state = "authenticated";
        return this.publicStatus(session, currentEvidence, { includeQr: true });
      }
      session.state = "opening_login";
      session.qrCode = null;
      session.qrExpiresAt = null;
      await session.page.goto(target.canonicalUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await session.page.evaluate(() => {
        const visible = (element) => {
          const bounds = element?.getBoundingClientRect?.();
          return Boolean(bounds && bounds.width > 0 && bounds.height > 0);
        };
        const loginButton = [...document.querySelectorAll("button")]
          .find((button) => visible(button) && button.textContent?.trim() === "登录");
        loginButton?.click();
      }).catch(() => {});
      const deadline = Date.now() + 12_000;
      let pageState = null;
      do {
        pageState = await inspectDouyinPage(session.page);
        if (pageState.qrCode || pageState.challengeDetected) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      } while (Date.now() < deadline);
      if (pageState?.challengeDetected) {
        session.state = "challenge_required";
        throw collectorError("challenge_required", "抖音要求完成安全验证，请刷新二维码或稍后重试", 428, {
          platform: PLATFORM,
          action: "refresh_web_login",
        });
      }
      if (!pageState?.qrCode || !pageState.qrCode.startsWith("data:image/") || pageState.qrCode.length > QR_MAX_LENGTH) {
        session.state = "login_unavailable";
        throw collectorError("login_unavailable", "抖音登录页没有返回可用二维码，请稍后重试", 502, {
          platform: PLATFORM,
          action: "refresh_web_login",
        });
      }
      session.state = "qr_ready";
      session.qrCode = pageState.qrCode;
      session.qrExpiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      return this.publicStatus(session, currentEvidence, { includeQr: true });
    });
  }

  async resolve(ownerUserId, target) {
    if (target.platform !== PLATFORM) {
      throw collectorError("platform_parser_unsupported", `${target.platformLabel || "该平台"}网页解析尚未接入`, 501, {
        platform: target.platform,
      });
    }
    const session = await this.getSession(ownerUserId);
    if (!session) {
      throw collectorError("login_required", "请先登录抖音后再提取视频", 428, {
        platform: PLATFORM,
        action: "start_web_login",
      });
    }
    return this.runExclusive(session, async () => {
      const cookies = await pageCookies(session.page);
      const evidence = authenticatedCookieEvidence(cookies);
      if (!evidence.authenticated) {
        session.state = "login_required";
        throw collectorError("login_required", "请先登录抖音后再提取视频", 428, {
          platform: PLATFORM,
          action: "start_web_login",
        });
      }
      session.state = "resolving";
      const apiDetailPromise = waitForDouyinDetailResponse(session.page, expectedVideoId(target));
      await session.page.goto(target.canonicalUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
      const [renderedPage, apiDetail] = await Promise.all([
        inspectDouyinPage(session.page),
        apiDetailPromise,
      ]);
      const page = apiDetail?.detailFound
        ? {
            ...renderedPage,
            detailFound: true,
            metadata: apiDetail.metadata,
            mediaCandidates: apiDetail.mediaCandidates,
            mediaUrls: apiDetail.mediaUrls,
          }
        : renderedPage;
      const canonicalUrl = `https://www.douyin.com/video/${expectedVideoId(target)}`;
      const metadata = {
        ...(page.metadata || {}),
        coverUrl: sanitizeCoverUrl(page.metadata?.coverUrl),
        pageTitle: page.pageTitle,
        pageDescription: page.pageDescription,
        canonicalUrl,
      };
      if (page.challengeDetected) {
        session.state = "challenge_required";
        throw collectorError("challenge_required", "平台要求重新完成安全验证", 428, {
          platform: PLATFORM,
          contentId: target.contentId,
          action: "refresh_web_login",
        });
      }
      if (page.loginPromptDetected && !page.detailFound) {
        session.state = "login_required";
        throw collectorError("login_required", "当前登录会话已过期，请重新扫码登录", 428, {
          platform: PLATFORM,
          contentId: target.contentId,
          action: "start_web_login",
        });
      }
      if (!page.detailFound || !page.metadata) {
        session.state = "error";
        throw collectorError("video_metadata_not_found", "页面已加载，但未找到可验证的视频详情数据", 422, {
          platform: PLATFORM,
          contentId: target.contentId,
        });
      }
      if (!target.contentId || page.metadata.id !== target.contentId) {
        session.state = "error";
        throw collectorError("video_id_mismatch", "页面返回的视频与请求链接不一致", 422, {
          platform: PLATFORM,
          contentId: target.contentId,
        });
      }
      const structuredCandidates = Array.isArray(page.mediaCandidates) ? page.mediaCandidates : [];
      const genericCandidates = (page.mediaUrls || []).map((url) => ({
        url,
        width: null,
        height: null,
        bitrate: null,
        fps: null,
        codec: "unknown",
        container: "mp4",
        source: "fallback",
        isDash: /\/play\/dash\/?(?:\?|$)/.test(String(url || "")),
      }));
      const candidatesByUrl = new Map();
      [...structuredCandidates, ...genericCandidates].forEach((candidate) => {
        const trusted = parseDouyinMediaUrl(candidate?.url);
        if (!trusted) return;
        const normalized = { ...candidate, url: trusted.href };
        const existing = candidatesByUrl.get(normalized.url);
        if (!existing || (existing.codec === "unknown" && normalized.codec !== "unknown")) {
          candidatesByUrl.set(normalized.url, normalized);
        }
      });
      const { downloadCandidates, previewCandidates } = selectDouyinMediaCandidates([...candidatesByUrl.values()]);
      const rankedDownloadCandidates = prioritizePlaybackCandidates(
        downloadCandidates,
        page.metadata.downloadAllowed === true,
      );
      const cookieHeader = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
      const errors = [];
      const requestContext = {
        cookieHeader,
        referer: canonicalUrl,
        userAgent: session.userAgent,
      };
      const archiveFirst = async (rankedCandidates, purpose) => {
        for (const candidate of rankedCandidates.slice(0, 12)) {
          try {
            const asset = await this.archiveMedia(ownerUserId, target, candidate.url, requestContext, {
              purpose,
              quality: publicMediaQuality(candidate),
            });
            return { asset, candidate };
          } catch (error) {
            errors.push(error.message);
          }
        }
        return null;
      };

      const download = await archiveFirst(rankedDownloadCandidates, "download");
      let preview = null;
      if (download) {
        const samePreviewCandidate = previewCandidates.find((candidate) => candidate.url === download.candidate.url);
        if (samePreviewCandidate) preview = download;
      }
      if (!preview) preview = await archiveFirst(previewCandidates, "preview");

      const resolvedDownload = download || preview;
      const resolvedPreview = preview || (download?.candidate.codec === "h264" || download?.candidate.codec === "unknown" ? download : null);
      if (resolvedDownload) {
        session.state = "authenticated";
        return {
          ok: true,
          platform: PLATFORM,
          state: "resolved",
          code: "VIDEO_ARCHIVED",
          metadata,
          localAsset: resolvedPreview?.asset || null,
          downloadAsset: resolvedDownload.asset,
          resolvedAt: new Date().toISOString(),
        };
      }
      session.state = "authenticated";
      throw collectorError(
        rankedDownloadCandidates.length ? "video_archive_failed" : "video_media_not_found",
        rankedDownloadCandidates.length ? "已解析视频信息，但无法安全归档媒体文件" : "已解析视频信息，但未找到可归档的播放视频流",
        502,
        { platform: PLATFORM, contentId: target.contentId, attempts: errors.length },
      );
    });
  }

  async archiveMedia(ownerUserId, target, mediaUrl, requestContext, { purpose = "download", quality = null } = {}) {
    const { response, finalUrl } = await fetchMedia(mediaUrl, {
      ...requestContext,
      lookup: this.lookup,
      fetchImpl: this.fetchImpl,
      allowSyntheticDns: this.allowSyntheticDns,
    });
    const media = mediaTypeAndExtension(response.headers.get("content-type"), finalUrl);
    if (!media) {
      await response.body.cancel().catch(() => {});
      throw new Error("Resolved resource is not a supported video");
    }
    const declaredSize = Number(response.headers.get("content-length") || 0);
    if (Number.isFinite(declaredSize) && declaredSize > MAX_MEDIA_BYTES) {
      await response.body.cancel().catch(() => {});
      throw new Error("Resolved video exceeds the 1 GB archive limit");
    }
    const ownerKey = safeOwnerKey(ownerUserId);
    const ownerDirectory = path.join(this.mediaDirectory, ownerKey);
    fs.mkdirSync(ownerDirectory, { recursive: true, mode: 0o700 });
    const id = crypto.createHash("sha256")
      .update(`${ownerKey}\0${target.contentId}\0${purpose}\0${quality?.width || 0}x${quality?.height || 0}\0${quality?.codec || "unknown"}\0${quality?.bitrate || 0}`)
      .digest("hex");
    const fileName = `${id}.${media.extension}`;
    const filePath = path.join(ownerDirectory, fileName);
    if (!fs.existsSync(filePath)) {
      const temporaryPath = path.join(ownerDirectory, `.${fileName}.${process.pid}.${Date.now()}.partial`);
      let receivedBytes = 0;
      const sizeLimiter = new Transform({
        transform(chunk, _encoding, callback) {
          receivedBytes += chunk.length;
          callback(receivedBytes > MAX_MEDIA_BYTES
            ? new Error("Resolved video exceeds the 1 GB archive limit")
            : null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(response.body), sizeLimiter, fs.createWriteStream(temporaryPath, { flags: "wx", mode: 0o600 }));
        await fs.promises.rename(temporaryPath, filePath);
      } catch (error) {
        await fs.promises.unlink(temporaryPath).catch(() => {});
        throw error;
      }
    } else {
      await response.body.cancel().catch(() => {});
    }
    const stats = fs.statSync(filePath);
    return {
      id,
      localUrl: `/api/collector/media/${id}`,
      fileName,
      mimeType: media.mimeType,
      bytes: stats.size,
      archivedAt: stats.mtime.toISOString(),
      quality,
    };
  }

  mediaForOwner(ownerUserId, id) {
    if (!/^[a-f0-9]{64}$/.test(String(id || ""))) return null;
    const ownerDirectory = path.join(this.mediaDirectory, safeOwnerKey(ownerUserId));
    for (const extension of ["mp4", "webm", "mov"]) {
      const fileName = `${id}.${extension}`;
      const filePath = path.join(ownerDirectory, fileName);
      if (fs.existsSync(filePath)) {
        return {
          id,
          fileName,
          filePath,
          mimeType: extension === "webm" ? "video/webm" : extension === "mov" ? "video/quicktime" : "video/mp4",
        };
      }
    }
    return null;
  }

  async closeIdleSessions(now = Date.now()) {
    for (const [key, session] of this.sessions) {
      if (now - session.lastActiveAt < SESSION_IDLE_MS) continue;
      this.sessions.delete(key);
      await session.browser.close().catch(() => {});
    }
  }

  async close() {
    clearInterval(this.cleanupTimer);
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.browser.close()));
  }
}

export function createWebDataCollector(options) {
  return new WebDataCollector(options);
}

export const webCollectorInternals = Object.freeze({
  authenticatedCookieEvidence,
  isSyntheticProxyAddress,
  loginNavigationAllowed,
  pageResourceAllowed,
  safeOwnerKey,
});
