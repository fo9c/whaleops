const MIME_EXTENSIONS = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/quicktime", "mov"],
]);

const MAX_PROMPT_CHARACTERS = 32;

function extensionFromAsset(asset) {
  const mimeExtension = MIME_EXTENSIONS.get(String(asset?.mimeType || "").toLowerCase());
  if (mimeExtension) return mimeExtension;
  for (const candidate of [asset?.localFile, asset?.mediaUrl]) {
    try {
      const pathname = candidate?.includes("://") ? new URL(candidate).pathname : String(candidate || "");
      const extension = pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
      if (extension) return extension === "jpeg" ? "jpg" : extension;
    } catch {}
  }
  return asset?.kind === "video" ? "mp4" : "png";
}

function shanghaiDate(value) {
  const date = value ? new Date(value) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(safeDate);
  const part = (type) => parts.find((item) => item.type === type)?.value || "00";
  return `${part("year")}${part("month")}${part("day")}`;
}

export function safePromptFilePart(prompt, maxCharacters = MAX_PROMPT_CHARACTERS) {
  const cleaned = String(prompt || "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/[^\p{L}\p{N}\p{Script=Han}\s_-]+/gu, " ")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  if (!cleaned) return "未命名作品";
  const characters = Array.from(cleaned);
  return characters.length > maxCharacters
    ? `${characters.slice(0, maxCharacters).join("")}...`
    : cleaned;
}

export function assetDownloadName(asset) {
  return `jingyu-${shanghaiDate(asset?.createdAt)}-${safePromptFilePart(asset?.prompt)}.${extensionFromAsset(asset)}`;
}

export function attachmentDisposition(filename) {
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
