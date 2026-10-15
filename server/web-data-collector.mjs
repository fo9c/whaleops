import crypto from "node:crypto";
import { defaultDataDirectory } from './data-paths.mjs';
import { SHARED_COLLECTOR_OWNER, COLLECTOR_CACHE_ARGS, clearCollectorCache, legacyCollectorProfiles, consolidateCollectorProfiles } from './collector-profile.mjs';
import { promises as dns } from "node:dns";
import fs from "node:fs";
import { BlockList, isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import puppeteer from "puppeteer-core";

import { DataCollectionError } from "./data-collection.mjs";
import { CollectorLoginState } from "./collector-login-state.mjs";

const PLATFORM = "douyin";
const LOGIN_COOKIE_GROUPS = Object.freeze([
  Object.freeze(["sessionid", "sessionid_ss", "sid_tt", "sid_guard"]),
  Object.freeze(["uid_tt", "uid_tt_ss", "passport_auth_status", "passport_auth_status_ss"]),
]);
const MAX_MEDIA_BYTES = 1024 * 1024 * 1024;
const MAX_MEDIA_REDIRECTS = 4;
const MEDIA_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const SESSION_IDLE_MS = 5 * 60 * 1000;
const QR_MAX_LENGTH = 1024 * 1024;
const CHALLENGE_TEXT_PATTERN = /(完成验证|拖动(?:下方)?滑块|安全验证|请(?:先)?进行验证|访问过于频繁|操作过于频繁|账号存在风险)/;
const DATA_BEARING_RESOURCE_TYPES = new Set(["xhr", "fetch", "eventsource", "websocket", "ping", "preflight"]);
const REQUIRED_LOGIN_RUNTIME_RESOURCES = Object.freeze([
  Object.freeze({
    hostname: "lf-static.applogcdn.com",
    pathname: "/obj/applog-sdk-static/log-sdk/collect/5/collect.dy.js",
  }),
  Object.freeze({
    hostname: "lf3-short.ibytedapm.com",
    pathname: "/slardar/fe/sdk-web/browser.cn.js",
  }),
]);
const ALLOWED_PAGE_DOMAINS = Object.freeze([
  "douyin.com",
  // Web playback responses are served from rotating v*-web.douyinvod.com
  // hosts. Keep the suffix boundary in pageResourceAllowed instead of
  // accepting arbitrary media domains.
  "douyinvod.com",
  "douyinpic.com",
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

export function normalizeCollectorMode(value) {
  const mode = String(value || "smart").trim().toLowerCase();
  if (!["smart", "traditional"].includes(mode)) {
    throw collectorError("invalid_collector_mode", "解析模式仅支持 smart 或 traditional", 400);
  }
  return mode;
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

function requiredLoginRuntimeResource(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return REQUIRED_LOGIN_RUNTIME_RESOURCES.some((resource) => (
      url.hostname.toLowerCase() === resource.hostname && url.pathname === resource.pathname
    ));
  } catch {
    return false;
  }
}

function pageRequestAllowed(value, resourceType = "") {
  if (requiredLoginRuntimeResource(value)) return true;
  if (!pageResourceAllowed(value)) return false;
  if (!DATA_BEARING_RESOURCE_TYPES.has(String(resourceType || "").toLowerCase())) return true;
  try {
    const parsed = new URL(value);
    // API data stays on Douyin; playback requests may be issued as fetch/XHR
    // by newer players and are accepted only when the strict media parser
    // recognizes their first-party host and path.
    return hostnameMatches(parsed.hostname, "douyin.com") || Boolean(parseDouyinMediaUrl(value));
  } catch {
    return false;
  }
}

function normalizeLoginLabel(value) {
  return String(value || "").replace(/[\s\u200b]+/g, "").trim();
}

function loginLabelMatches(value) {
  const label = normalizeLoginLabel(value);
  return /^(?:登录|登录\/注册|立即登录|扫码登录|登录账号|点击登录|登录后继续)$/.test(label);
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
    // Some current Douyin builds return the first-party playback endpoint on
    // aweme.snssdk.com instead of www.douyin.com. Keep the host exact and the
    // path restricted to the known play endpoints.
    if ((hostname === "www.douyin.com" || hostname === "aweme.snssdk.com") && directPlayPath) return url;
    const vodMediaPath = /^\/(?:video|obj|tos|play|aweme\/v1\/play)(?:\/|$)/i.test(url.pathname)
      || /\.(?:mp4|webm|mov|m3u8|m4s)$/i.test(url.pathname)
      // Current web playback redirects use a content-addressed object path
      // directly under the official Douyin VOD host, without an extension.
      || /^\/[a-f0-9]{32}(?:\/|$)/i.test(url.pathname);
    if (hostnameMatches(hostname, "douyinvod.com") && vodMediaPath) return url;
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
  const names = new Set(cookies.filter(cookieIsActive).filter(cookie => {
    if (!cookie.domain) return true; // Minimal deterministic CDP test doubles.
    const domain = String(cookie.domain).replace(/^\./, '').toLowerCase();
    return domain === 'douyin.com' || domain.endsWith('.douyin.com');
  }).map((cookie) => cookie.name));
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

function mediaResponseCandidate(response) {
  try {
    const url = parseDouyinMediaUrl(typeof response?.url === "function" ? response.url() : response?.url);
    if (!url) return null;
    const status = Number(typeof response?.status === "function" ? response.status() : response?.status);
    if (Number.isFinite(status) && (status < 200 || status >= 300)) return null;
    const headers = typeof response?.headers === "function" ? response.headers() || {} : response?.headers || {};
    const contentType = String(headers["content-type"] || headers["Content-Type"] || "").split(";", 1)[0].trim().toLowerCase();
    const request = typeof response?.request === "function" ? response.request() : null;
    const resourceType = String(request?.resourceType?.() || response?.resourceType || "").toLowerCase();
    if (contentType && !contentType.startsWith("video/") && contentType !== "application/octet-stream") return null;
    if (!contentType && resourceType && !["media", "xhr", "fetch"].includes(resourceType)) return null;
    const descriptor = `${url.pathname} ${contentType}`.toLowerCase();
    const browserHeaders = sanitizeMediaRequestHeaders(request?.headers?.());
    return {
      url: url.href,
      width: null,
      height: null,
      bitrate: null,
      fps: null,
      codec: codecFromValues(contentType, url.pathname),
      container: contentType || "mp4",
      source: "network_response",
      isDash: /dash|m4s|audio\//.test(descriptor),
      ...(Object.keys(browserHeaders).length ? { requestHeaders: browserHeaders } : {}),
    };
  } catch {
    return null;
  }
}

function sanitizeMediaRequestHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const allowed = new Set([
    "accept",
    "accept-language",
    "origin",
    "referer",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
    "sec-fetch-dest",
    "sec-fetch-mode",
    "sec-fetch-site",
    "user-agent",
  ]);
  const sanitized = {};
  for (const [name, value] of Object.entries(headers)) {
    const normalizedName = String(name || "").trim().toLowerCase();
    const normalizedValue = String(value || "").trim();
    if (!allowed.has(normalizedName) || !normalizedValue || /[\r\n]/.test(normalizedValue)) continue;
    if (normalizedName === "origin" || normalizedName === "referer") {
      try {
        const parsed = new URL(normalizedValue);
        if (parsed.protocol !== "https:" || !hostnameMatches(parsed.hostname, "douyin.com")) continue;
      } catch {
        continue;
      }
    }
    sanitized[normalizedName] = normalizedValue.slice(0, 1024);
  }
  return sanitized;
}

function cookieHeaderForUrl(cookies, value) {
  let url;
  try {
    url = value instanceof URL ? value : new URL(String(value || ""));
  } catch {
    return "";
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const pathname = url.pathname || "/";
  return (Array.isArray(cookies) ? cookies : [])
    .filter((cookie) => {
      if (!cookieIsActive(cookie)) return false;
      const name = String(cookie?.name || "");
      const valueText = String(cookie?.value || "");
      if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || /[;\r\n]/.test(valueText)) return false;
      const domain = String(cookie?.domain || "www.douyin.com").toLowerCase().replace(/^\./, "").replace(/\.$/, "");
      if (!domain || (hostname !== domain && !hostname.endsWith(`.${domain}`))) return false;
      const cookiePath = String(cookie?.path || "/");
      if (!pathname.startsWith(cookiePath)) return false;
      if (cookie?.secure && url.protocol !== "https:") return false;
      return true;
    })
    .sort((left, right) => String(right.path || "/").length - String(left.path || "/").length)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

function mediaHostFamily(value) {
  try {
    const hostname = new URL(String(value || "")).hostname;
    if (hostnameMatches(hostname, "douyinvod.com")) return "douyinvod";
    if (hostnameMatches(hostname, "douyin.com") || hostname === "aweme.snssdk.com") return "douyin_play";
  } catch {}
  return "unknown";
}

function mediaFetchError(code, message, { status = null, phase = "request", url = "" } = {}) {
  const error = new Error(message);
  error.code = code;
  const normalizedStatus = status == null || status === "" ? null : Number(status);
  error.status = Number.isFinite(normalizedStatus) ? normalizedStatus : null;
  error.phase = phase;
  error.hostFamily = mediaHostFamily(url);
  try {
    const parsed = new URL(String(url || ""));
    error.hostname = parsed.hostname.toLowerCase().replace(/\.$/, "").slice(0, 160);
    error.pathPrefix = (parsed.pathname.split("/").filter(Boolean)[0] || "/").slice(0, 96);
  } catch {
    error.hostname = "";
    error.pathPrefix = "";
  }
  return error;
}

function mediaFailureSummary(error, candidate) {
  return {
    code: String(error?.code || "media_request_failed").slice(0, 64),
    status: Number.isFinite(error?.status) ? error.status : null,
    phase: String(error?.phase || "archive").slice(0, 32),
    hostFamily: String(error?.hostFamily || mediaHostFamily(candidate?.url)).slice(0, 32),
    hostname: String(error?.hostname || "").slice(0, 160),
    pathPrefix: String(error?.pathPrefix || "").slice(0, 96),
    source: String(candidate?.source || "unknown").slice(0, 32),
    browserHeaders: Boolean(candidate?.requestHeaders && Object.keys(candidate.requestHeaders).length),
  };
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

function isExpectedDouyinDetailResponse(response, expectedContentId) {
  try {
    const url = new URL(response.url());
    if (response.status() < 200 || response.status() >= 300
      || url.protocol !== "https:"
      || !hostnameMatches(url.hostname, "douyin.com")) return false;
    // Douyin has shipped both /aweme/v1/web/aweme/detail/ and the older
    // /aweme/v1/aweme/detail/ variants. Some builds also omit the trailing
    // slash or use item_id instead of aweme_id.
    if (!/^\/aweme\/v1\/(?:web\/)?aweme\/detail\/?$/i.test(url.pathname)) return false;
    const expected = String(expectedContentId || "");
    const ids = [
      url.searchParams.get("aweme_id"),
      url.searchParams.get("item_id"),
      url.searchParams.get("group_id"),
    ].filter(Boolean).map(String);
    return Boolean(expected && ids.includes(expected));
  } catch {
    return false;
  }
}

function waitForDouyinDetailResponse(page, expectedContentId, timeout = 20_000) {
  if (typeof page?.on !== "function") return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (typeof page.off === "function") page.off("response", handleResponse);
      if (typeof page.off === "function") page.off("close", closed);
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value || null);
    };
    const handleResponse = async (response) => {
      if (!isExpectedDouyinDetailResponse(response, expectedContentId)) return;
      let payload = null;
      try {
        payload = typeof response.json === "function" ? await response.json() : null;
      } catch {
        payload = null;
      }
      const normalized = normalizeDouyinApiDetail(payload);
      // The page can issue an empty 200 response before the usable response
      // arrives (especially on author/profile modal entry URLs). Keep
      // listening until the body contains the exact requested aweme ID.
      if (!normalized?.detailFound || normalized.metadata?.id !== String(expectedContentId || "")) return;
      finish(normalized);
    };
    const closed = () => finish(null);
    page.on("response", handleResponse);
    page.on("close", closed);
    timer = setTimeout(() => finish(null), timeout);
  });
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
  // Puppeteer BrowserContext.cookies() maps to Storage.getCookies, which is
  // unavailable in some managed/older Chromium CDP contexts. Read the same
  // browser profile through Network.getAllCookies instead.
  if (typeof page?.target === "function") {
    let client;
    try {
      client = await page.target().createCDPSession();
      const result = await client.send("Network.getAllCookies");
      if (Array.isArray(result?.cookies)) return result.cookies;
    } catch {}
    finally { await client?.detach?.().catch(() => {}); }
  }
  // Keep deterministic collector test doubles compatible without ever using
  // BrowserContext.cookies() in a real Chromium session. Managed Chromium
  // maps that API to Storage.getCookies, which is unsupported in the desktop
  // CDP context used by the collector. Real Puppeteer pages always expose
  // target(); only use this fallback for light-weight test doubles that do
  // not have a CDP target at all.
  if (typeof page?.target !== "function" && typeof page?.browserContext === "function") {
    try {
      const contextCookies = await page.browserContext()?.cookies?.();
      if (Array.isArray(contextCookies)) return contextCookies;
    } catch {}
  }
  // Do not fall back to BrowserContext.cookies()/page.cookies(): both map to
  // Storage.getCookies on managed Chromium and can throw an unsupported-CDP
  // error. A failed inspection is NOT evidence of logout.
  throw collectorError("login_status_unavailable", "暂时无法读取抖音登录状态，请重新检测；无需清除登录资料", 503, { platform: PLATFORM });
}

function stalePageError(error) {
  return /detached.*frame|frame.*detached|target closed|session closed|connection closed/i.test(String(error?.message || error));
}

async function gotoDouyinWithRetry(getPage, url, options = {}, recover = async () => {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await getPage().goto(url, options);
    } catch (error) {
      lastError = error;
      if (!stalePageError(error) || attempt === 2) throw error;
      await recover();
    }
  }
  throw lastError;
}

async function inspectDouyinPage(page, expectedContentId = "") {
  return page.evaluate(async ({ expectedContentId: expectedId, challengeTextPatternSource }) => {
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
    let scriptPayloadCache = [];
    let scriptPayloadCacheAt = 0;
    const parseJsonScripts = () => {
      if (Date.now() - scriptPayloadCacheAt < 800) return scriptPayloadCache;
      scriptPayloadCacheAt = Date.now();
      scriptPayloadCache = [...document.querySelectorAll('script[type="application/json"], script#__NEXT_DATA__, script#__INITIAL_STATE__, script#SIGI_STATE')]
        .slice(0, 80)
        .map((node) => String(node.textContent || "").trim())
        .filter((source) => source && source.length <= 4 * 1024 * 1024)
        .flatMap((source) => {
          const values = [source];
          try { values.push(decodeURIComponent(source)); } catch {}
          return values.flatMap((candidate) => {
            try { return [JSON.parse(candidate)]; } catch { return []; }
          });
        });
      return scriptPayloadCache;
    };
    const findVideoDetail = (primary) => {
      const roots = [
        primary,
        ...parseJsonScripts(),
        window._ROUTER_DATA,
        window.__ROUTER_DATA__,
        window.__INITIAL_STATE__,
        window.SIGI_STATE,
        window.__NEXT_DATA__,
      ].filter(Boolean);
      const expected = String(expectedId || "");
      const seen = new Set();
      let visited = 0;
      const walk = (value, depth = 0) => {
        if (!value || typeof value !== "object" || depth > 9 || seen.has(value) || visited > 60_000) return null;
        seen.add(value);
        visited += 1;
        if (!Array.isArray(value)) {
          const id = String(value.awemeId || value.aweme_id || value.itemId || value.item_id || value.groupId || value.group_id || value.id || "");
          const hasVideoShape = value.video || value.videoInfo || value.video_info || value.statistics || value.stats;
          if (id && (!expected || id === expected) && hasVideoShape) return value;
        }
        for (const child of Array.isArray(value) ? value : Object.values(value)) {
          const found = walk(child, depth + 1);
          if (found) return found;
        }
        return null;
      };
      return roots.map((root) => walk(root)).find(Boolean) || null;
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
    let detail;
    let gates;
    let qrCode = "";
    let hasBlobSource = false;
    let detailSeenAt = 0;
    do {
      renderData = parseRenderData();
      if (!detail) detail = findVideoDetail(renderData);
      gates = detectGates();
      qrCode = findQrImage()?.src || "";
      if (gates.challengeDetected || qrCode) break;
      if (detail && !detailSeenAt) detailSeenAt = Date.now();
      if (detailSeenAt && Date.now() - detailSeenAt >= 1200) break;
      await delay(250);
    } while (Date.now() < deadline);

    document.querySelectorAll("video").forEach((element) => {
      [element.currentSrc, element.src, ...[...element.querySelectorAll("source")].map((source) => source.src)]
        .forEach((value) => {
          if (typeof value === "string" && value.startsWith("blob:")) hasBlobSource = true;
        });
    });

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
      hasBlobSource,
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
  }, { expectedContentId, challengeTextPatternSource: CHALLENGE_TEXT_PATTERN.source });
}

// Login pages do not need the expensive render-data wait used by a video page.
// Keeping this probe separate prevents QR creation from spending up to nine
// seconds waiting for a video payload that can never exist on the login wall.
async function inspectDouyinLoginPage(page) {
  return page.evaluate((challengeTextPatternSource) => {
    // __DOUYIN_LOGIN_QR_PROBE__ keeps this lightweight probe distinguishable
    // from the full video-page inspector in deterministic test doubles.
    const challengeTextPattern = new RegExp(challengeTextPatternSource);
    const visible = (element) => {
      if (!element) return false;
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden"
        && Number(style.opacity) !== 0 && bounds.width > 0 && bounds.height > 0;
    };
    const text = document.body?.innerText || "";
    const overlays = [...document.querySelectorAll('[role="dialog"], article, [class*="modal"], [class*="mask"], [class*="popup"]')]
      .filter(visible);
    const loginText = overlays.map((element) => element.innerText || "").join("\n");
    const qrCode = [...document.querySelectorAll('article img[src^="data:image"], [role="dialog"] img[src^="data:image"]')]
      .find((image) => {
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        return visible(image) && width >= 120 && height >= 120
          && Math.abs(width - height) <= Math.max(width, height) * 0.2;
      })?.src || "";
    return {
      loginPromptDetected: /(登录|扫码登录|手机号登录)/.test(loginText)
        || [...document.querySelectorAll('input[type="password"]')].some(visible),
      challengeDetected: overlays.some((element) => challengeTextPattern.test((element.innerText || "").replace(/\s+/g, " ")))
        || [...document.querySelectorAll('iframe[src*="verify"], iframe[src*="captcha"], [id*="captcha"], [class*="captcha"], [class*="verify-dialog"], [class*="verifyDialog"], [class*="verify-mask"]')].some(visible),
      loginText: loginText.slice(0, 1200),
      qrCode,
      scanned: /(扫码成功|请在手机上确认|已扫码)/.test(`${text}\n${loginText}`),
      expired: /(二维码已失效|二维码过期|点击刷新)/.test(`${text}\n${loginText}`),
    };
  }, CHALLENGE_TEXT_PATTERN.source);
}

async function qrCodeFromDouyinPage(page, inspected = {}) {
  if (typeof inspected.qrCode === "string" && inspected.qrCode.startsWith("data:image/")
    && inspected.qrCode.length <= QR_MAX_LENGTH) return inspected.qrCode;
  if (typeof page?.$ !== "function") return "";
  const selectors = [
    '[role="dialog"] canvas',
    '[class*="login"] canvas',
    '[class*="modal"] canvas',
    'article canvas',
    '[role="dialog"] img',
    '[class*="login"] img',
    '[class*="modal"] img',
    'article img',
  ];
  const visited = new Set();
  for (const selector of selectors) {
    const elements = typeof page.$$ === "function"
      ? await page.$$(selector).catch(() => [])
      : [await page.$(selector).catch(() => null)].filter(Boolean);
    for (const element of elements) {
      if (!element || visited.has(element)) continue;
      visited.add(element);
      try {
        const box = await element.boundingBox?.();
        if (!box || box.width < 120 || box.height < 120
          || Math.abs(box.width - box.height) > Math.max(box.width, box.height) * 0.2) continue;
        const encoded = await element.screenshot({ encoding: "base64" });
        const data = typeof encoded === "string" ? encoded : Buffer.from(encoded).toString("base64");
        const result = `data:image/png;base64,${data}`;
        if (result.length <= QR_MAX_LENGTH) return result;
      } catch {}
    }
  }
  return "";
}

async function resetDouyinLoginRuntime(page) {
  if (typeof page?.target !== "function") return;
  let client;
  try {
    client = await page.target().createCDPSession();
    await client.send("Network.enable");
    await client.send("Network.clearBrowserCache");
    await client.send("ServiceWorker.stopAllWorkers").catch(() => {});
    for (const origin of ["https://www.douyin.com", "https://login.douyin.com"]) {
      await client.send("Storage.clearDataForOrigin", {
        origin,
        storageTypes: "appcache,cache_storage,service_workers",
      }).catch(() => {});
    }
  } catch {
    // A clean temporary profile has no cache/session-worker state to clear.
  } finally {
    await client?.detach?.().catch(() => {});
  }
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
  cookies = [],
  referer,
  userAgent,
  requestHeaders = {},
  lookup = dns.lookup,
  fetchImpl = fetch,
  allowSyntheticDns = false,
}) {
  const start = parseDouyinMediaUrl(mediaUrl);
  if (!start) throw mediaFetchError("untrusted_media_url", "Rejected an untrusted media URL", { phase: "policy", url: mediaUrl });
  const capturedHeaders = sanitizeMediaRequestHeaders(requestHeaders);
  const requestOnce = async (useRange) => {
    let current = start;
    for (let redirectCount = 0; redirectCount <= MAX_MEDIA_REDIRECTS; redirectCount += 1) {
      await assertPublicHostname(current.hostname, lookup, { allowSyntheticDns });
      const headers = {
        ...capturedHeaders,
        accept: capturedHeaders.accept || "video/*,application/octet-stream;q=0.9,*/*;q=0.1",
        "accept-encoding": "identity",
        referer: capturedHeaders.referer || referer,
        "user-agent": capturedHeaders["user-agent"] || userAgent,
        ...(useRange ? { range: "bytes=0-" } : {}),
      };
      const cookieHeader = cookieHeaderForUrl(cookies, current);
      if (cookieHeader) headers.cookie = cookieHeader;
      else delete headers.cookie;
      let response;
      try {
        response = await fetchImpl(current, {
          method: "GET",
          redirect: "manual",
          headers,
          signal: AbortSignal.timeout(MEDIA_REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        throw mediaFetchError(
          error?.name === "TimeoutError" || error?.name === "AbortError" ? "media_request_timeout" : "media_network_error",
          error?.name === "TimeoutError" || error?.name === "AbortError" ? "Media request timed out" : "Media request failed",
          { phase: "request", url: current.href },
        );
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel?.().catch(() => {});
        if (!location) throw mediaFetchError("media_redirect_missing", "Media redirect is missing a target", { status: response.status, phase: "redirect", url: current.href });
        const redirectTarget = new URL(location, current);
        const redirected = parseDouyinMediaUrl(redirectTarget.href);
        if (!redirected) throw mediaFetchError("media_redirect_rejected", "Media redirect left the trusted Douyin boundary", { status: response.status, phase: "redirect", url: redirectTarget.href });
        current = redirected;
        continue;
      }
      if (!response.ok || !response.body) {
        const status = response.status;
        await response.body?.cancel?.().catch(() => {});
        throw mediaFetchError(
          [403, 412].includes(status) ? "media_access_rejected" : status === 416 ? "media_range_rejected" : "media_http_error",
          `Media request failed (${status})`,
          { status, phase: "response", url: current.href },
        );
      }
      return { response, finalUrl: current.href };
    }
    throw mediaFetchError("media_redirect_limit", "Media redirected too many times", { phase: "redirect", url: start.href });
  };

  try {
    return await requestOnce(false);
  } catch (error) {
    if (![400, 403, 412, 416].includes(Number(error?.status))) throw error;
    return requestOnce(true);
  }
}

export class WebDataCollector {
  constructor({
    dataDirectory,
    executablePath,
    launch = puppeteer.launch,
    connect = puppeteer.connect,
    lookup = dns.lookup,
    fetchImpl = fetch,
    // Clash and similar local TUN proxies resolve public allowlisted hosts to
    // RFC 2544 198.18/15 Fake-IP addresses. URL/host allowlists are enforced
    // before this DNS exception, so it cannot broaden the collector to an
    // arbitrary private destination. Hardened direct-DNS deployments can opt
    // out explicitly with YINGYAN_ALLOW_SYNTHETIC_DNS=0.
    allowSyntheticDns = process.env.YINGYAN_ALLOW_SYNTHETIC_DNS !== "0",
  } = {}) {
    this.dataDirectory = dataDirectory || defaultDataDirectory();
    this.sessionsDirectory = path.join(this.dataDirectory, "collector-browser-sessions");
    this.mediaDirectory = path.join(this.dataDirectory, "collector-media");
    this.executablePath = executablePath || findBrowserExecutable();
    this.launch = launch;
    this.connect = connect;
    this.lookup = lookup;
    this.fetchImpl = fetchImpl;
    this.allowSyntheticDns = allowSyntheticDns;
    this.sessions = new Map();
    this.creatingSessions = new Map();
    this.clearingSessions = new Map();
    this.workspaceOperations = new Map();
    this.loginState = new CollectorLoginState(this.sessionsDirectory, path.join(this.sessionsDirectory, SHARED_COLLECTOR_OWNER, PLATFORM));
    this.dnsChecks = new Map();
    fs.mkdirSync(this.sessionsDirectory, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.mediaDirectory, { recursive: true, mode: 0o700 });
    this.cleanupTimer = setInterval(() => this.closeIdleSessions().catch(() => {}), 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  sessionKey(ownerUserId, platform = PLATFORM) {
    return `workspace:${platform}`;
  }

  publicStatus(session, evidence = { authenticated: false, requiredGroups: 2, satisfiedGroups: 0 }, { includeQr = false, mode = "smart" } = {}) {
    const resolutionMode = normalizeCollectorMode(mode);
    return {
      ok: true,
      platform: PLATFORM,
      platformLabel: "抖音",
      supported: true,
      mode: resolutionMode,
      transport: resolutionMode === "smart" ? "cdp_visible_edge" : "web_managed_browser",
      authenticated: evidence.authenticated,
      requiresLogin: !evidence.authenticated,
      action: evidence.authenticated ? null : "start_web_login",
      state: evidence.authenticated ? "authenticated" : session?.state || "login_required",
      qrCode: includeQr && session?.state === "qr_ready" && typeof session.qrCode === "string" ? session.qrCode : null,
      expiresAt: session?.qrExpiresAt || null,
      checkedAt: new Date().toISOString(),
      windowOpen: Boolean(session && !session.headless),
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

  async createSession(ownerUserId, { headless = process.env.YINGYAN_COLLECTOR_HEADLESS === "1" } = {}) {
    if (!this.executablePath) {
      throw collectorError(
        "browser_unavailable",
        "网页解析服务未找到 Chrome 或 Edge，请在服务器安装浏览器或配置 YINGYAN_BROWSER_EXECUTABLE",
        503,
        { platform: PLATFORM },
      );
    }
    for (const { directory } of legacyCollectorProfiles(this.sessionsDirectory)) {
      const existing = await this.connectExistingProfile(directory).catch(() => null);
      if (existing) await existing.close();
    }
    consolidateCollectorProfiles(this.sessionsDirectory);
    const ownerKey = SHARED_COLLECTOR_OWNER;
    const userDataDir = path.join(this.sessionsDirectory, ownerKey, PLATFORM);
    fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
    let browser;
    const sandboxArgs = process.env.YINGYAN_BROWSER_NO_SANDBOX === "1"
      ? ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
      : [];
    const launchOptions = {
      executablePath: this.executablePath,
      // Use a visible persistent browser for platform login/challenge flows.
      // Set YINGYAN_COLLECTOR_HEADLESS=1 only for controlled server runs.
      headless,
      userDataDir,
      defaultViewport: headless
        ? { width: 1280, height: 900, deviceScaleFactor: 1 }
        : null,
      protocolTimeout: 30_000,
      args: [
        ...sandboxArgs,
        ...COLLECTOR_CACHE_ARGS,
        // The isolated collector profile must not write crash reports into the
        // user's regular Edge Crashpad directory. On macOS this can make a
        // visible launch fail before DevTools is available, which surfaces to
        // the UI as an opaque WEB_LOGIN_FAILED/about:blank state.
        "--disable-crash-reporter",
        "--disable-breakpad",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-features=Translate,MediaRouter,OptimizationHints",
        "--disable-sync",
        "--mute-audio",
        ...(headless ? [] : ["--window-size=1280,900"]),
      ],
    };
    try {
      browser = await this.launch(launchOptions);
    } catch {
      // A previous API process can exit while its isolated Chrome stays alive.
      // Reusing that renderer also reuses its old DevTools Fetch interception,
      // so new navigations can remain blocked forever. Reconnect only to verify
      // ownership, close it cleanly, then relaunch the same on-disk profile.
      // Cookies survive; stale renderer/interception state does not.
      const existingBrowser = await this.connectExistingProfile(userDataDir).catch(() => null);
      if (existingBrowser) {
        try {
          await existingBrowser.close();
          await new Promise((resolve) => setTimeout(resolve, 200));
          browser = await this.launch(launchOptions);
        } catch {
          existingBrowser.disconnect?.();
          browser = null;
        }
      }
      if (!browser) {
        throw collectorError(
          "browser_session_unavailable",
          "平台登录会话暂时不可用，请稍后重试",
          503,
          { platform: PLATFORM },
        );
      }
    }
    // Do not reuse Puppeteer's initial about:blank page. Douyin's login
    // overlay replaces that document during redirects, leaving a detached
    // frame behind. Create a fresh owned page and close only the launcher's
    // blank tabs before wiring interception/listeners.
    try {
      const initialPages = await browser.pages();
      // Real Puppeteer launches expose newPage(), allowing us to close the
      // launcher's blank tab before the visible login window is handed to the
      // user. Deterministic test doubles may only expose their initial page;
      // retain that page in that case rather than failing session creation.
      const page = typeof browser.newPage === "function"
        ? await browser.newPage()
        : initialPages[0];
      if (!page) throw collectorError("browser_session_unavailable", "平台登录会话暂时不可用，请稍后重试", 503, { platform: PLATFORM });
      if (typeof browser.newPage === "function") {
        await Promise.all(initialPages.filter(initialPage => initialPage !== page).map((initialPage) => initialPage.close().catch(() => {})));
      }
      const originalUserAgent = await browser.userAgent();
      const userAgent = originalUserAgent.replace(/HeadlessChrome\//, "Chrome/");
      const session = {
        ownerKey, browser, page, userDataDir, userAgent, headless,
        state: "login_required", qrCode: null, qrExpiresAt: null,
        lastActiveAt: Date.now(), operation: Promise.resolve(), networkMediaCandidates: [],
      };
      await this.configureSessionPage(session, page);
      const cookies = await pageCookies(page);
      if (!authenticatedCookieEvidence(cookies).authenticated) {
        const saved = this.loginState.read();
        if (authenticatedCookieEvidence(saved).authenticated) {
          await this.restoreCookies(session, saved);
        }
      }
      browser.on("disconnected", () => {
        const key = this.sessionKey(ownerUserId);
        if (this.sessions.get(key) === session) this.sessions.delete(key);
      });
      return session;
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
  }

  async configureSessionPage(session, page) {
    await page.setCacheEnabled?.(false);
    await page.setUserAgent(session.userAgent);
    // A request can be emitted just as interception is disabled for the
    // interactive login page. Gate the handler so it never calls
    // continue()/abort() after Puppeteer has turned interception off.
    let requestInterceptionEnabled = session.requestInterceptionEnabled !== false;
    session.requestInterceptionEnabled = requestInterceptionEnabled;
    await page.setRequestInterception(requestInterceptionEnabled);
    page.on("request", async (request) => {
      const alreadyHandled = () => typeof request.isInterceptResolutionHandled === "function"
        && request.isInterceptResolutionHandled();
      const settle = async (method, ...args) => {
        if (alreadyHandled()) return;
        try { await request[method](...args); } catch {}
      };
      // A request may have entered this callback just before login toggled
      // interception off. It still needs one best-effort resolution; leaving
      // it pending or calling continue() after the toggle can crash the API.
      if (!requestInterceptionEnabled) {
        await settle("continue");
        return;
      }
      const requestUrl = request.url();
      try {
        if (!pageRequestAllowed(requestUrl, request.resourceType?.())) {
          await settle("abort", "blockedbyclient");
          return;
        }
        const parsed = new URL(requestUrl);
        if (parsed.protocol === "https:") await this.assertResourceHostname(parsed.hostname);
        if (!requestInterceptionEnabled) {
          await settle("continue");
          return;
        }
        if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !loginNavigationAllowed(requestUrl)) {
          await settle("abort", "blockedbyclient");
          return;
        }
        await settle("continue");
      } catch {
        await settle("abort", "blockedbyclient");
      }
    });
    page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
    session.closeExtraPages = async () => {
      const pages = await session.browser.pages().catch(() => []);
      await Promise.all(pages
        .filter((candidate) => candidate !== session.page && /^(?:about:blank|edge:\/\/newtab\/?|chrome:\/\/newtab\/?)/i.test(String(candidate.url?.() || "")))
        .map((candidate) => candidate.close().catch(() => {})));
    };
    session.setRequestInterceptionEnabled = (enabled) => {
      requestInterceptionEnabled = Boolean(enabled);
      session.requestInterceptionEnabled = requestInterceptionEnabled;
    };
    // Some Douyin builds expose only a blob/MSE element in the DOM. Capture
    // the underlying first-party response URL while the exact page is being
    // inspected; the URL still has to pass parseDouyinMediaUrl before it is
    // ever archived. We intentionally do not read response bodies here.
    const captureMediaResponse = (response) => {
      const candidate = mediaResponseCandidate(response);
      if (!candidate) return;
      if (!session.networkMediaCandidates.some((entry) => entry.url === candidate.url)) {
        session.networkMediaCandidates.push(candidate);
        if (session.networkMediaCandidates.length > 64) session.networkMediaCandidates.shift();
      }
    };
    page.on("response", captureMediaResponse);
    session.captureMediaResponse = captureMediaResponse;
  }

  async ensurePage(session, { force = false } = {}) {
    const page = session.page;
    const frame = page?.mainFrame?.();
    if (!force && page && !page.isClosed?.() && !frame?.detached && !frame?.isDetached?.()) return page;
    if (!session.browser.connected || typeof session.browser.newPage !== "function") {
      throw collectorError("browser_session_unavailable", "采集页面已关闭，请重新打开登录窗口；已保存的登录资料不会清除", 503, { platform: PLATFORM });
    }
    const freshPage = await session.browser.newPage();
    try { await this.configureSessionPage(session, freshPage); }
    catch (error) { await freshPage.close().catch(() => {}); throw error; }
    session.page = freshPage;
    if (page && !page.isClosed?.()) await page.close?.().catch(() => {});
    return freshPage;
  }

  async sessionCookies(session) {
    await this.ensurePage(session);
    try { return await pageCookies(session.page); }
    catch {
      await this.ensurePage(session, { force: true });
      return pageCookies(session.page);
    }
  }

  async restoreCookies(session, cookies) {
    // Network.setCookies shares the compatible CDP surface used for reads.
    if (typeof session.page.target === "function") {
      const client = await session.page.target().createCDPSession();
      try { await client.send("Network.setCookies", { cookies }); }
      finally { await client.detach().catch(() => {}); }
    } else if (typeof session.page.browserContext?.()?.setCookie === "function") {
      await session.page.browserContext().setCookie(...cookies);
    }
  }

  rememberLogin(session, cookies) {
    const evidence = authenticatedCookieEvidence(cookies);
    if (evidence.authenticated && this.loginState.isRejected(cookies)) {
      evidence.authenticated = false;
      session.evidence = evidence;
      return evidence;
    }
    if (evidence.authenticated) this.loginState.save(cookies);
    else this.loginState.clear();
    session.evidence = evidence;
    return evidence;
  }

  async navigate(session, url, options) {
    await this.ensurePage(session);
    try { return await gotoDouyinWithRetry(() => session.page, url, options, () => this.ensurePage(session, { force: true })); }
    catch (error) {
      if (!stalePageError(error)) throw error;
      throw collectorError("browser_page_unavailable", "采集页面暂时失效，登录资料已保留，请重试采集或重新打开登录窗口", 503, { platform: PLATFORM });
    }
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

  async getSession(ownerUserId, { create = false, headless = true } = {}) {
    const key = this.sessionKey(ownerUserId);
    const clearing = this.clearingSessions.get(key);
    if (clearing) await clearing;
    let session = this.sessions.get(key);
    if (session && !session.browser.connected) {
      this.sessions.delete(key);
      session = null;
    }
    if (!session && create) {
      let creating = this.creatingSessions.get(key);
      if (!creating) {
        creating = this.createSession(ownerUserId, { headless })
          .then((created) => {
            this.sessions.set(key, created);
            return created;
          })
          .catch((error) => {
            if (error instanceof DataCollectionError) throw error;
            throw collectorError(
              "browser_session_unavailable",
              "平台登录会话暂时不可用，请稍后重试",
              503,
              { platform: PLATFORM },
            );
          })
          .finally(() => this.creatingSessions.delete(key));
        this.creatingSessions.set(key, creating);
      }
      session = await creating;
    }
    if (session) session.lastActiveAt = Date.now();
    return session || null;
  }

  async runExclusive(session, operation) {
    session.pendingOperations = (session.pendingOperations || 0) + 1;
    const previous = session.operation.catch(() => {});
    let release;
    session.operation = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      session.pendingOperations--;
      release();
    }
  }

  async runWorkspaceExclusive(ownerUserId, operation) {
    // Lock the workspace, not a replaceable Page/Browser object. A window
    // transition, status probe, reset and collection must never use two queues.
    const key = this.sessionKey(ownerUserId);
    const previous = this.workspaceOperations.get(key) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    this.workspaceOperations.set(key, current);
    await previous.catch(() => {});
    try { return await operation(); }
    finally {
      release();
      if (this.workspaceOperations.get(key) === current) this.workspaceOperations.delete(key);
    }
  }

  hasSavedProfile() {
    return fs.existsSync(path.join(this.sessionsDirectory, SHARED_COLLECTOR_OWNER, PLATFORM))
      || legacyCollectorProfiles(this.sessionsDirectory).some(entry => entry.platform === PLATFORM);
  }

  async stopSession(ownerUserId, session, { remember = true } = {}) {
    if (remember && session.browser.connected) {
      this.rememberLogin(session, await this.sessionCookies(session));
    }
    try { await session.browser.close(); }
    catch {
      throw collectorError("login_window_close_failed", "登录窗口未能关闭，请关闭采集窗口后重新检测；登录资料已保留", 503, { platform: PLATFORM });
    }
    const key = this.sessionKey(ownerUserId);
    if (this.sessions.get(key) === session) this.sessions.delete(key);
    if (session.userDataDir) clearCollectorCache(session.userDataDir);
  }

  async switchSession(ownerUserId, session, headless) {
    if (session.headless === headless) return session;
    await this.stopSession(ownerUserId, session);
    return this.getSession(ownerUserId, { create: true, headless });
  }

  async status(ownerUserId, { includeQr = true, mode = "smart", ensureSession = false } = {}) {
    return this.runWorkspaceExclusive(ownerUserId, () => this.inspectStatus(ownerUserId, { includeQr, mode, ensureSession }));
  }

  async inspectStatus(ownerUserId, { includeQr = true, mode = "smart", ensureSession = false } = {}) {
    const resolutionMode = normalizeCollectorMode(mode);
    // Read a saved profile in the background. Merely entering the page must
    // never open a visible about:blank window or assume a closed window logged out.
    const session = await this.getSession(ownerUserId, { create: ensureSession || this.hasSavedProfile(), headless: true });
    if (!session) return this.publicStatus(null, undefined, { includeQr, mode: resolutionMode });
    const cookies = await this.sessionCookies(session);
    const evidence = this.rememberLogin(session, cookies);
    if (session.state === "challenge_required") {
      const challenge = session.headless ? true : (await inspectDouyinLoginPage(session.page)).challengeDetected;
      if (challenge) return this.publicStatus(session, { ...evidence, authenticated: false }, { includeQr, mode: resolutionMode });
    }
    if (evidence.authenticated) {
      session.state = "authenticated";
      session.qrCode = null;
      session.qrExpiresAt = null;
    } else if (session.state === "authenticated") {
      session.state = "login_required";
    }
    if (!evidence.authenticated && !session.headless && session.page && !session.page.isClosed()) {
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
      if (!state.qr) state.qr = await qrCodeFromDouyinPage(session.page, { qrCode: state.qr });
      if (state.scanned) session.state = "waiting_confirmation";
      else if (state.qr && state.qr.length <= QR_MAX_LENGTH) {
        session.state = "qr_ready";
        session.qrCode = state.qr;
      }
    }
    return this.publicStatus(session, evidence, { includeQr, mode: resolutionMode });
  }

  async startLogin(ownerUserId, target, { mode = "smart" } = {}) {
    return this.runWorkspaceExclusive(ownerUserId, () => this.openLogin(ownerUserId, target, { mode }));
  }

  async openLogin(ownerUserId, target, { mode = "smart" } = {}) {
    const resolutionMode = normalizeCollectorMode(mode);
    if (target.platform !== PLATFORM) {
      throw collectorError("platform_login_unsupported", `${target.platformLabel || "该平台"}网页登录尚未接入`, 501, {
        platform: target.platform,
      });
    }
    let session = await this.getSession(ownerUserId, { create: true, headless: process.env.YINGYAN_COLLECTOR_HEADLESS === "1" });
    const cookies = await this.sessionCookies(session);
    const currentEvidence = this.rememberLogin(session, cookies);
    const needsVerification = session.state === "challenge_required";
    if (currentEvidence.authenticated && session.state !== "challenge_required") {
      session.state = "authenticated";
      return this.publicStatus(session, currentEvidence, { includeQr: true, mode: resolutionMode });
    }
    session = await this.switchSession(ownerUserId, session, process.env.YINGYAN_COLLECTOR_HEADLESS === "1");
    return this.runExclusive(session, async () => {
      session.state = "opening_login";
      session.qrCode = null;
      session.qrExpiresAt = null;
      // Login pages use additional first-party challenge/redirect resources
      // that are not part of the video extraction allowlist. Let the visible
      // Edge login page load normally; extraction interception is restored in
      // resolve() before visiting the canonical video URL.
      session.setRequestInterceptionEnabled(false);
      await session.page.setRequestInterception(false).catch(() => {});
      // A server restart can reconnect to the isolated persistent profile
      // while an older service worker/cache still reflects the previous
      // request policy. Clear executable web caches only; platform cookies and
      // the user's login state remain untouched.
      await resetDouyinLoginRuntime(session.page);
      // The historical passport/web/login URL now returns Douyin's
      // `error_code: 22 (非法应用)` response. Start from the normal web
      // surface instead, then open its first-party login overlay so the QR is
      // issued in the same context as a regular browser visit.
      await this.navigate(session, needsVerification ? target.canonicalUrl : "https://www.douyin.com/", { waitUntil: "domcontentloaded", timeout: 15_000 });
      await session.closeExtraPages?.();
      const clickLoginDeadline = Date.now() + 4_000;
      do {
        const clicked = await session.page.evaluate(() => {
          const visible = (element) => {
            if (!element) return false;
            const bounds = element.getBoundingClientRect?.();
            const style = getComputedStyle(element);
            return Boolean(bounds && bounds.width > 0 && bounds.height > 0
              && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0);
          };
          const normalize = (value) => String(value || "").replace(/[\s\u200b]+/g, "").trim();
          const matches = (value) => /^(?:登录|登录\/注册|立即登录|扫码登录|登录账号|点击登录|登录后继续)$/.test(normalize(value));
          const candidates = [...document.querySelectorAll('button, [role="button"], a, [role="link"], [id*="login"], [class*="login"]')]
            .filter(visible)
            .map((element, index) => {
              const text = normalize(element.textContent);
              const aria = normalize(element.getAttribute("aria-label"));
              const title = normalize(element.getAttribute("title"));
              const labels = [text, aria, title];
              if (!labels.some(matches)) return null;
              const exactText = matches(text);
              const role = element.getAttribute("role");
              const score = (exactText ? 0 : 1) + (role === "button" || element.tagName === "BUTTON" ? 0 : 2);
              return { element, index, score };
            })
            .filter(Boolean)
            .sort((left, right) => left.score - right.score || left.index - right.index);
          const loginTrigger = candidates[0]?.element;
          if (!loginTrigger) return false;
          loginTrigger.click();
          return true;
        }).catch(() => false);
        if (clicked) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      } while (Date.now() < clickLoginDeadline);
      // A visible browser is the source of truth for login. Do not require a
      // QR image to be extracted into the webpage: Douyin can render the QR in
      // a canvas, replace the login frame, or show a phone/verification flow.
      // In all of those cases the user can still finish login in the window.
      const deadline = Date.now() + 2_500;
      let pageState = null;
      do {
        // A dedicated login route can perform one extra client-side redirect;
        // a probe during that redirect throws a detached-frame error. Treat it
        // as a transient page state and keep polling instead of failing the
        // whole request with an opaque Puppeteer error.
        pageState = await inspectDouyinLoginPage(session.page).catch(() => null);
        if (pageState && !pageState.qrCode) {
          pageState.qrCode = await qrCodeFromDouyinPage(session.page, pageState);
        }
        if (pageState?.qrCode || pageState?.challengeDetected) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      } while (Date.now() < deadline);
      if (pageState?.challengeDetected) {
        session.state = "challenge_required";
        throw collectorError("challenge_required", "抖音要求完成安全验证，请在已打开的 Edge 窗口中完成后重新检测", 428, {
          platform: PLATFORM,
          action: "refresh_web_login",
        });
      }
      if (pageState?.qrCode && pageState.qrCode.startsWith("data:image/") && pageState.qrCode.length <= QR_MAX_LENGTH) {
        // Keep QR extraction as a compatibility signal for older clients, but
        // never make it a prerequisite for the visible-browser workflow.
        session.state = "qr_ready";
        session.qrCode = pageState.qrCode;
        session.qrExpiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      } else {
        session.state = "browser_open";
      }
      return this.publicStatus(session, currentEvidence, { includeQr: true, mode: resolutionMode });
    });
  }

  async resolve(ownerUserId, target, { mode = "smart" } = {}) {
    return this.runWorkspaceExclusive(ownerUserId, () => this.resolveInSession(ownerUserId, target, { mode }));
  }

  async resolveInSession(ownerUserId, target, { mode = "smart" } = {}) {
    const resolutionMode = normalizeCollectorMode(mode);
    if (target.platform !== PLATFORM) {
      throw collectorError("platform_parser_unsupported", `${target.platformLabel || "该平台"}网页解析尚未接入`, 501, {
        platform: target.platform,
      });
    }
    let session = await this.getSession(ownerUserId, { create: this.hasSavedProfile(), headless: true });
    if (!session) {
      throw collectorError("login_required", "请先登录抖音后再提取视频", 428, {
        platform: PLATFORM,
        action: "start_web_login",
      });
    }
    const loginCookies = await this.sessionCookies(session);
    const loginEvidence = this.rememberLogin(session, loginCookies);
    if (!loginEvidence.authenticated) {
      session.state = "login_required";
      throw collectorError("login_required", "请先登录抖音后再提取视频", 428, { platform: PLATFORM, action: "start_web_login" });
    }
    // All entry paths (including an already-authenticated fast path) close the
    // foreground window before collection, using the same persistent profile.
    session = await this.switchSession(ownerUserId, session, true);
    return this.runExclusive(session, async () => {
      session.setRequestInterceptionEnabled(true);
      await session.page.setRequestInterception(true).catch(() => {});
      const cookies = await this.sessionCookies(session);
      const evidence = this.rememberLogin(session, cookies);
      if (!evidence.authenticated) {
        session.state = "login_required";
        throw collectorError("login_required", "请先登录抖音后再提取视频", 428, {
          platform: PLATFORM,
          action: "start_web_login",
        });
      }
      session.state = "resolving";
      session.networkMediaCandidates = [];
      let renderedPage, apiDetail;
      for (let attempt = 0; attempt < 3; attempt++) {
        const apiDetailPromise = resolutionMode === "smart"
          ? waitForDouyinDetailResponse(session.page, expectedVideoId(target))
          : Promise.resolve(null);
        try {
          // Retry the whole navigation/inspection, not just goto(). The API
          // response listener must be attached to each replacement page *before*
          // navigation, including videos whose DOM has no complete metadata.
          await session.page.goto(target.canonicalUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
          [renderedPage, apiDetail] = await Promise.all([
            inspectDouyinPage(session.page, expectedVideoId(target)), apiDetailPromise,
          ]);
          break;
        } catch (error) {
          if (!stalePageError(error)) throw error;
          if (attempt === 2) throw collectorError("browser_page_unavailable", "视频页面在加载中失效，登录资料已保留，请重新采集", 503, { platform: PLATFORM });
          await this.ensurePage(session, { force: true });
        }
      }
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
        // The actual platform rejected this session. Never resurrect the saved
        // cookie snapshot after a confirmed login gate.
        this.loginState.save(cookies, Date.now(), true);
        throw collectorError("login_required", "当前登录会话已过期，请重新扫码登录", 428, {
          platform: PLATFORM,
          contentId: target.contentId,
          action: "start_web_login",
        });
      }
      if (!page.detailFound || !page.metadata) {
        session.state = "error";
        throw collectorError("video_metadata_not_found", resolutionMode === "traditional"
          ? "传统模式未从页面渲染数据中找到视频详情，请切换智能模式重试"
          : "页面已加载，但未找到可验证的视频详情数据", 422, {
          platform: PLATFORM,
          contentId: target.contentId,
          ...(resolutionMode === "traditional" ? { recommendedMode: "smart" } : {}),
        });
      }
      if (!target.contentId || page.metadata.id !== target.contentId) {
        session.state = "error";
        throw collectorError("video_id_mismatch", "页面返回的视频与请求链接不一致", 422, {
          platform: PLATFORM,
          contentId: target.contentId,
        });
      }
      const structuredCandidates = [
        ...(Array.isArray(page.mediaCandidates) ? page.mediaCandidates : []),
        ...(resolutionMode === "smart" ? session.networkMediaCandidates : []),
      ];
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
      const errors = [];
      const requestContext = {
        cookies,
        referer: canonicalUrl,
        userAgent: session.userAgent,
      };
      const archiveFirst = async (rankedCandidates, purpose) => {
        for (const candidate of rankedCandidates.slice(0, 12)) {
          try {
            const asset = await this.archiveMedia(ownerUserId, target, candidate.url, requestContext, {
              purpose,
              quality: publicMediaQuality(candidate),
              requestHeaders: candidate.requestHeaders,
            });
            return { asset, candidate };
          } catch (error) {
            const summary = mediaFailureSummary(error, candidate);
            errors.push(summary);
            console.warn(`[collector:${PLATFORM}] media archive candidate failed`, JSON.stringify(summary));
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
          mode: resolutionMode,
          transport: resolutionMode === "smart" ? "cdp_visible_edge" : "web_managed_browser",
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
        {
          platform: PLATFORM,
          contentId: target.contentId,
          mode: resolutionMode,
          attempts: errors.length,
          archiveFailures: errors.slice(0, 6),
          mediaBoundary: page.hasBlobSource ? "blob_or_mse_without_trusted_response" : "no_trusted_playback_url",
        },
      );
    });
  }

  async archiveMedia(ownerUserId, target, mediaUrl, requestContext, { purpose = "download", quality = null, requestHeaders = {} } = {}) {
    if (!parseDouyinMediaUrl(mediaUrl)) {
      throw mediaFetchError("untrusted_media_url", "Rejected an untrusted media URL", { phase: "policy", url: mediaUrl });
    }
    const ownerKey = safeOwnerKey(ownerUserId);
    const ownerDirectory = path.join(this.mediaDirectory, ownerKey);
    fs.mkdirSync(ownerDirectory, { recursive: true, mode: 0o700 });
    const id = crypto.createHash("sha256")
      .update(`${ownerKey}\0${target.contentId}\0${purpose}\0${quality?.width || 0}x${quality?.height || 0}\0${quality?.codec || "unknown"}\0${quality?.bitrate || 0}`)
      .digest("hex");
    for (const extension of ["mp4", "webm", "mov"]) {
      const existingPath = path.join(ownerDirectory, `${id}.${extension}`);
      if (!fs.existsSync(existingPath)) continue;
      const stats = fs.statSync(existingPath);
      if (!stats.isFile() || stats.size <= 0 || stats.size > MAX_MEDIA_BYTES) continue;
      return {
        id,
        localUrl: `/api/collector/media/${id}`,
        fileName: `${id}.${extension}`,
        mimeType: extension === "webm" ? "video/webm" : extension === "mov" ? "video/quicktime" : "video/mp4",
        bytes: stats.size,
        archivedAt: stats.mtime.toISOString(),
        quality,
      };
    }
    const { response, finalUrl } = await fetchMedia(mediaUrl, {
      ...requestContext,
      requestHeaders,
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
    const contentRange = String(response.headers.get("content-range") || "");
    const rangeMatch = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
    if (rangeMatch) {
      const startByte = Number(rangeMatch[1]);
      const endByte = Number(rangeMatch[2]);
      const totalBytes = rangeMatch[3] === "*" ? null : Number(rangeMatch[3]);
      if (startByte !== 0 || (Number.isFinite(totalBytes) && endByte + 1 !== totalBytes)) {
        await response.body.cancel().catch(() => {});
        throw mediaFetchError("media_range_incomplete", "Media server returned only part of the video", {
          status: response.status,
          phase: "response",
          url: finalUrl,
        });
      }
    }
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
        if (receivedBytes <= 0 || (declaredSize > 0 && receivedBytes !== declaredSize)) {
          throw mediaFetchError("media_stream_incomplete", "Resolved video stream ended before completion", {
            phase: "stream",
            url: finalUrl,
          });
        }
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

  async clearLogin(ownerUserId, { mode = "smart" } = {}) {
    return this.runWorkspaceExclusive(ownerUserId, () => this.clearLoginInWorkspace(ownerUserId, { mode }));
  }

  async clearLoginInWorkspace(ownerUserId, { mode = "smart" } = {}) {
    const resolutionMode = normalizeCollectorMode(mode);
    const key = this.sessionKey(ownerUserId);
    let clearing = this.clearingSessions.get(key);
    if (!clearing) {
      clearing = (async () => {
        // Status detection and a manual reset can arrive together. Wait for
        // the one owner-scoped launch to settle before deleting its profile.
        await this.creatingSessions.get(key)?.catch(() => {});
        const session = this.sessions.get(key) || null;
        if (session) session.state = "clearing";
        if (session) {
          await this.runExclusive(session, async () => {
            await session.browser.close();
            if (this.sessions.get(key) === session) this.sessions.delete(key);
          });
        }
        const profileDirectory = path.join(this.sessionsDirectory, SHARED_COLLECTOR_OWNER, PLATFORM);
        await fs.promises.rm(profileDirectory, { recursive: true, force: true });
      })().finally(() => this.clearingSessions.delete(key));
      this.clearingSessions.set(key, clearing);
    }
    await clearing;
    return {
      ...this.publicStatus(null, undefined, { includeQr: false, mode: resolutionMode }),
      state: "login_cleared",
      cleared: true,
    };
  }

  async closeLogin(ownerUserId, { mode = "smart" } = {}) {
    return this.runWorkspaceExclusive(ownerUserId, async () => {
      const resolutionMode = normalizeCollectorMode(mode);
      let session = await this.getSession(ownerUserId);
      if (session && !session.headless) {
        const cookies = await this.sessionCookies(session);
        const evidence = this.rememberLogin(session, cookies);
        await this.stopSession(ownerUserId, session, { remember: false });
        session = evidence.authenticated
          ? await this.getSession(ownerUserId, { create: true, headless: true })
          : null;
      }
      const evidence = session ? this.rememberLogin(session, await this.sessionCookies(session)) : undefined;
      // Preserve the authentication truth; closed is a *window* property.
      return { ...this.publicStatus(session, evidence, { includeQr: false, mode: resolutionMode }), windowClosed: true };
    });
  }

  async closeIdleSessions(now = Date.now()) {
    for (const [key, session] of this.sessions) {
      if (session.pendingOperations || this.workspaceOperations.has(key) || now - session.lastActiveAt < SESSION_IDLE_MS) continue;
      await this.runWorkspaceExclusive(SHARED_COLLECTOR_OWNER, async () => {
        if (this.sessions.get(key) !== session || session.pendingOperations || now - session.lastActiveAt < SESSION_IDLE_MS) return;
        await this.stopSession(SHARED_COLLECTOR_OWNER, session);
      }).catch(() => {});
    }
  }

  async close() {
    clearInterval(this.cleanupTimer);
    await Promise.allSettled([...this.workspaceOperations.values()]);
    await Promise.allSettled([...this.creatingSessions.values()]);
    const sessions = [...this.sessions.values()];
    await Promise.allSettled(sessions.map(async (session) => {
      await session.operation.catch(() => {});
      try { await this.stopSession(SHARED_COLLECTOR_OWNER, session); }
      catch { await session.browser.close().catch(() => {}); }
    }));
    this.sessions.clear();
  }
}

export function createWebDataCollector(options) {
  return new WebDataCollector(options);
}

export const webCollectorInternals = Object.freeze({
  authenticatedCookieEvidence,
  isExpectedDouyinDetailResponse,
  waitForDouyinDetailResponse,
  isSyntheticProxyAddress,
  loginNavigationAllowed,
  pageRequestAllowed,
  pageResourceAllowed,
  requiredLoginRuntimeResource,
  loginLabelMatches,
  cookieHeaderForUrl,
  fetchMedia,
  mediaResponseCandidate,
  sanitizeMediaRequestHeaders,
  resetDouyinLoginRuntime,
  qrCodeFromDouyinPage,
  safeOwnerKey,
});
