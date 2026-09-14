import { apiUrl, fetchAuthenticatedMedia, usesHeaderAuthTransport } from "./api.js";
import { assetDownloadName } from "../server/download-name.mjs";

export const DOWNLOAD_OBJECT_URL_LIFETIME_MS = 60_000;

export function triggerBrowserDownload(documentRef, href, filename) {
  if (!documentRef || !href) return false;
  const link = documentRef.createElement("a");
  link.href = href;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  const parent = documentRef.body || documentRef.documentElement;
  if (!parent) return false;
  parent.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
  return true;
}

export async function startAssetDownload(asset, options = {}) {
  if (!asset?.id) return false;
  const filename = assetDownloadName(asset);
  const href = (options.apiUrl || apiUrl)(`/api/assets/${encodeURIComponent(asset.id)}/download`);
  const documentRef = options.document || globalThis.document;
  const headerAuth = options.headerAuth ?? usesHeaderAuthTransport();

  if (!headerAuth) {
    return triggerBrowserDownload(documentRef, href, filename);
  }

  const fetchMedia = options.fetchMedia || fetchAuthenticatedMedia;
  const createObjectUrl = options.createObjectUrl || ((blob) => URL.createObjectURL(blob));
  const revokeObjectUrl = options.revokeObjectUrl || ((objectUrl) => URL.revokeObjectURL(objectUrl));
  const schedule = options.schedule || ((callback, delay) => globalThis.setTimeout(callback, delay));
  const blob = await fetchMedia(href);
  const objectUrl = createObjectUrl(blob);
  const started = triggerBrowserDownload(documentRef, objectUrl, filename);
  schedule(() => revokeObjectUrl(objectUrl), DOWNLOAD_OBJECT_URL_LIFETIME_MS);
  return started;
}
