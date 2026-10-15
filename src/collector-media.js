import { saveCollectedMedia, usesHeaderAuthTransport } from "./api.js";

const API_MEDIA_PATH = /^\/api\/collector\/media\/[a-f0-9]{64}$/;
const LEGACY_MEDIA_URL = /^yingyan-media:\/\/asset\/([a-f0-9]{64})\.(?:mp4|webm|mov)$/;

// Store one logical media address. Installed file pages resolve it through
// the authenticated desktop bridge; HTTP pages keep their same-origin API.
export function collectorMediaPath(value, location = globalThis.window?.location) {
  const raw = String(value || "").trim();
  if (API_MEDIA_PATH.test(raw)) return raw;
  const legacyId = LEGACY_MEDIA_URL.exec(raw)?.[1];
  if (legacyId) return `/api/collector/media/${legacyId}`;
  if (!location || !["http:", "https:"].includes(location.protocol)) return "";
  try {
    const parsed = new URL(raw, location.origin);
    if (parsed.origin !== location.origin || parsed.username || parsed.password || parsed.search || parsed.hash) return "";
    return API_MEDIA_PATH.test(parsed.pathname) ? parsed.pathname : "";
  } catch { return ""; }
}

export async function startCollectorVideoDownload(result, options = {}) {
  const asset = result?.downloadAsset || result?.localAsset;
  const location = options.location || globalThis.window?.location;
  const localUrl = collectorMediaPath(asset?.localUrl, location);
  if (!localUrl) throw new Error("未找到已归档的视频文件，请重新读取采集记录");
  const suggestedName = result?.title || "提取视频";
  const desktop = options.desktop ?? usesHeaderAuthTransport();
  if (desktop) {
    const saved = await (options.saveMedia || saveCollectedMedia)({ localUrl, suggestedName });
    if (saved?.state === "cancelled") return saved;
    if (!saved?.saved || !saved.path || !(saved.bytes > 0)) throw new Error("未能确认视频已保存，请重试");
    return saved;
  }
  if (!location || !["http:", "https:"].includes(location.protocol)) throw new Error("视频下载地址不可用，请更新桌面客户端");
  const downloadUrl = new URL(localUrl, location.href);
  downloadUrl.searchParams.set("download", "1");
  downloadUrl.searchParams.set("filename", suggestedName);
  const documentRef = options.document || globalThis.document;
  const anchor = documentRef.createElement("a");
  anchor.href = downloadUrl.href;
  anchor.download = "";
  anchor.rel = "noopener";
  documentRef.body.appendChild(anchor);
  try { anchor.click(); } finally { anchor.remove(); }
  return { state: "started", saved: false };
}
