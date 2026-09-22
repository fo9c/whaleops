import fs from "node:fs";
import path from "node:path";

function mediaError(message, code = "UNSAFE_MEDIA_PATH", statusCode = 400) {
  return Object.assign(new Error(message), { code, statusCode });
}

export function assertProjectIdentifier(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(value)) {
    throw mediaError("制作记录或素材标识格式无效", "INVALID_LONG_VIDEO_ID");
  }
  return value;
}

// Resolve the configured root once, but never accept a managed directory that
// is itself a symlink. macOS /tmp and user-selected parent directories may be
// aliases; they are intentionally canonicalized rather than rejected.
export function mediaDirectory(directory) {
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw mediaError("媒体目录不是受管理的普通目录");
  return { path: fs.realpathSync(directory), device: info.dev, inode: info.ino, directory };
}

export function managedMediaPath(root, name) {
  if (typeof name !== "string" || !name || name === "." || name === ".." || /[\\/\x00-\x1f:]/.test(name)) {
    throw mediaError("媒体文件名无效");
  }
  const current = mediaDirectory(root.directory);
  if (current.path !== root.path || current.device !== root.device || current.inode !== root.inode) {
    throw mediaError("媒体目录已改变，请重新上传");
  }
  const target = path.resolve(root.path, name);
  if (path.dirname(target) !== root.path) throw mediaError("媒体文件超出受管理目录");
  try {
    if (fs.lstatSync(target).isSymbolicLink()) throw mediaError("媒体文件不能是符号链接");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  return target;
}

export function openManagedMedia(directory, name) {
  const filePath = managedMediaPath(mediaDirectory(directory), name);
  const before = fs.lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink()) throw mediaError("媒体文件不是普通文件");
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino) throw mediaError("媒体文件已改变或不是普通文件");
    return { fd, filePath, size: info.size };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export function detectMedia(fd) {
  const bytes = Buffer.alloc(512);
  const header = bytes.subarray(0, fs.readSync(fd, bytes, 0, bytes.length, 0));
  const ascii = header.toString("latin1");
  if (header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { kind: "image", mimeType: "image/png", extension: "png" };
  if (header.length >= 3 && header[0] === 255 && header[1] === 216 && header[2] === 255) return { kind: "image", mimeType: "image/jpeg", extension: "jpg" };
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return { kind: "image", mimeType: "image/gif", extension: "gif" };
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return { kind: "image", mimeType: "image/webp", extension: "webp" };
  if (ascii.startsWith("BM") && header.length >= 26) return { kind: "image", mimeType: "image/bmp", extension: "bmp" };
  if (header.length >= 4 && header.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))) {
    if (ascii.includes("webm")) return { kind: "video", mimeType: "video/webm", extension: "webm" };
    if (ascii.includes("matroska")) return { kind: "video", mimeType: "video/x-matroska", extension: "mkv" };
  }
  if (header.length >= 16 && ascii.slice(4, 8) === "ftyp") {
    const brand = ascii.slice(8, 12);
    if (brand === "qt  ") return { kind: "video", mimeType: "video/quicktime", extension: "mov" };
    if (/^(?:isom|iso[2-9]|mp4[12]|avc1|dash|M4V |MSNV)$/.test(brand)) return { kind: "video", mimeType: "video/mp4", extension: "mp4" };
    if (brand === "M4A ") return { kind: "audio", mimeType: "audio/mp4", extension: "m4a" };
    if (["avif", "avis"].includes(brand)) return { kind: "image", mimeType: "image/avif", extension: "avif" };
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) return { kind: "image", mimeType: "image/heic", extension: "heic" };
    if (["mif1", "msf1"].includes(brand)) return { kind: "image", mimeType: "image/heif", extension: "heif" };
  }
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE") return { kind: "audio", mimeType: "audio/wav", extension: "wav" };
  if (ascii.startsWith("fLaC")) return { kind: "audio", mimeType: "audio/flac", extension: "flac" };
  if (ascii.startsWith("OggS")) return { kind: "audio", mimeType: "audio/ogg", extension: "ogg" };
  if (ascii.startsWith("ID3") || (header.length > 2 && header[0] === 255 && (header[1] & 0xe0) === 0xe0 && (header[1] & 6) !== 0)) return { kind: "audio", mimeType: "audio/mpeg", extension: "mp3" };
  if (header.length > 2 && header[0] === 255 && (header[1] & 0xf6) === 0xf0) return { kind: "audio", mimeType: "audio/aac", extension: "aac" };
  return null;
}

export function detectUploadedMedia(filePath, allowedKinds = ["image", "video"]) {
  const file = openManagedMedia(path.dirname(filePath), path.basename(filePath));
  try {
    const detected = detectMedia(file.fd);
    const supportedUploads = ["png", "jpg", "gif", "webp", "mp4", "mov", "webm"];
    if (!detected || !allowedKinds.includes(detected.kind) || !supportedUploads.includes(detected.extension)) throw mediaError("文件内容不是受支持的图像或视频", "UNSUPPORTED_MEDIA_TYPE", 415);
    return detected;
  } finally { fs.closeSync(file.fd); }
}

export const MEDIA_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  // Retain the document origin for native media range requests/authentication;
  // scripts remain disabled (allow-scripts is deliberately absent).
  "content-security-policy": "sandbox allow-same-origin; script-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

const UPLOAD_FIELDS = new Set(["localFile", "mimeType", "size", "byteSize", "uploadedAt", "archived", "mediaPath", "role"]);
const isObject = value => value && typeof value === "object" && !Array.isArray(value);

// JSON updates refer to a previously uploaded item by ID. Archive metadata can
// only enter through the server upload path, never through a project save.
export function protectProjectMedia(record, current = {}) {
  const protect = (item, previous) => {
    if (!isObject(item)) return null;
    if (item.id !== undefined) assertProjectIdentifier(item.id);
    const result = Object.fromEntries(Object.entries(item).filter(([key]) => !UPLOAD_FIELDS.has(key)));
    if (isObject(previous) && previous.id === item.id) {
      for (const key of UPLOAD_FIELDS) if (Object.hasOwn(previous, key)) result[key] = previous[key];
    }
    return result;
  };
  const result = { ...record };
  result.source = Object.hasOwn(record, "source") ? protect(record.source, current.source) : current.source || null;
  const previous = new Map((Array.isArray(current.materials) ? current.materials : []).map(item => [item?.id, item]));
  result.materials = Object.hasOwn(record, "materials")
    ? (Array.isArray(record.materials) ? record.materials.map(item => protect(item, previous.get(item?.id))).filter(Boolean) : [])
    : current.materials || [];
  const ids = result.materials.map(item => item.id).filter(id => id !== undefined);
  if (new Set(ids).size !== ids.length || ids.includes("source")) throw mediaError("素材标识重复或使用了保留名称", "INVALID_LONG_VIDEO_ID");
  return result;
}
