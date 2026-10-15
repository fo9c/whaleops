const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const MAX_MEDIA_BYTES = 1024 * 1024 * 1024;
const MEDIA_TYPES = Object.freeze({ "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" });

function collectorMediaReference(value, { allowLegacy = true } = {}) {
  const text = typeof value === "string" ? value : "";
  const api = /^\/api\/collector\/media\/([a-f0-9]{64})$/.exec(text);
  const legacy = allowLegacy ? /^yingyan-media:\/\/asset\/([a-f0-9]{64})\.(mp4|webm|mov)$/.exec(text) : null;
  const id = api?.[1] || legacy?.[1];
  if (!id) throw new Error("视频地址不属于本程序的采集记录");
  return { id, mediaPath: `/api/collector/media/${id}`, extension: legacy?.[2] || null };
}

function collectorMediaFileName(value, extension = "mp4") {
  const raw = typeof value === "string" ? value.trim() : "";
  let name = raw && !/[\\/:*?"<>|\x00-\x1f]/.test(raw) ? raw : "提取视频";
  name = name.replace(/\.(?:mp4|webm|mov)$/i, "").replace(/^[. ]+|[. ]+$/g, "");
  if (!name || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = "提取视频";
  let shortened = "";
  for (const character of name) {
    if (Buffer.byteLength(shortened + character, "utf8") > 220) break;
    shortened += character;
  }
  return `${shortened || "提取视频"}.${MEDIA_TYPES[`video/${extension}`] || (["mp4", "webm", "mov"].includes(extension) ? extension : "mp4")}`;
}

function validRange(value) {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string" || !/^bytes=(\d*)-(\d*)$/.test(value)) throw new Error("视频范围请求无效");
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(value);
  if ((!first && !last) || (first && !Number.isSafeInteger(Number(first))) || (last && !Number.isSafeInteger(Number(last)))) throw new Error("视频范围请求无效");
  if ((first && last && Number(last) < Number(first)) || (!first && Number(last) <= 0)) throw new Error("视频范围请求无效");
  return value;
}

function responseMediaInfo(response) {
  const mimeType = String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  const extension = MEDIA_TYPES[mimeType];
  if (!extension) throw new Error("采集文件不是受支持的视频，请检查原始文件");
  const rawLength = response.headers.get("content-length");
  const bytes = rawLength == null ? null : Number(rawLength);
  if (bytes != null && (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_MEDIA_BYTES)) throw new Error("视频文件体积无效或超过 1 GB");
  const contentRange = response.headers.get("content-range");
  let totalBytes = bytes;
  let rangeStart = null, rangeEnd = null;
  if (response.status === 206) {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange || "");
    if (!match) throw new Error("视频服务器返回了无效的范围数据");
    const [start, end, total] = match.slice(1).map(Number);
    if (![start, end, total].every(Number.isSafeInteger) || start < 0 || end < start || end >= total || total > MAX_MEDIA_BYTES || (bytes != null && bytes !== end - start + 1)) throw new Error("视频范围长度不完整");
    totalBytes = total;
    rangeStart = start; rangeEnd = end;
  }
  if (totalBytes != null && totalBytes <= 0) throw new Error("视频文件为空，请重新采集");
  return { mimeType, extension, bytes, totalBytes, rangeStart, rangeEnd };
}

async function requestCollectorMedia({ localUrl, apiBaseUrl, originToken, sessionToken, deviceId, method = "GET", range, fetchImpl = fetch, timeoutMs = 120000, signal }) {
  const reference = collectorMediaReference(localUrl);
  let base;
  try { base = new URL(apiBaseUrl); } catch { throw new Error("本机服务尚未就绪，请重试"); }
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new Error("本机服务地址无效");
  if (!/^[a-f0-9]{64}$/.test(String(originToken || ""))) throw new Error("本机服务验证未就绪");
  if (typeof sessionToken !== "string" || !/^[A-Za-z0-9._~-]{1,1024}$/.test(sessionToken)) throw new Error("工作台登录状态已失效，请重新登录");
  if (typeof deviceId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(deviceId)) throw new Error("工作台设备验证已失效，请重新登录");
  if (!["GET", "HEAD"].includes(method)) throw new Error("视频请求方式无效");
  const requestedRange = validRange(range);
  const headers = { Origin: "null", "X-Desktop-Origin-Token": originToken, "X-Auth-Transport": "header", "X-Session-Token": sessionToken, "X-Device-ID": deviceId, "Accept-Encoding": "identity" };
  if (requestedRange) headers.Range = requestedRange;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  requestSignal.throwIfAborted();
  const response = await fetchImpl(`${base.origin}${reference.mediaPath}`, { method, headers, redirect: "error", signal: requestSignal });
  if (![200, 206].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    const message = response.status === 401 ? "工作台登录已失效，请重新登录" : response.status === 404 ? "采集视频文件不存在，请重新采集" : `读取采集视频失败（HTTP ${response.status}）`;
    const error = new Error(message); error.status = response.status; throw error;
  }
  try {
    if (!requestedRange && response.status !== 200) throw new Error("服务器仅返回部分视频，无法保存完整文件");
    const info = responseMediaInfo(response);
    if (response.status === 206) {
      const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(requestedRange);
      const expectedStart = first ? Number(first) : Math.max(0, info.totalBytes - Number(last));
      const expectedEnd = first && last ? Math.min(Number(last), info.totalBytes - 1) : info.totalBytes - 1;
      if (info.rangeStart !== expectedStart || info.rangeEnd !== expectedEnd) throw new Error("视频服务器返回的范围与请求不一致");
    }
    if (method === "GET" && !response.body) throw new Error("视频文件没有可读取的内容");
    return { response, info, reference };
  } catch (error) { await response.body?.cancel().catch(() => {}); throw error; }
}

async function fileDigest(filePath, signal) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath, { signal })) hash.update(chunk);
  return hash.digest("hex");
}

async function saveCollectorMediaToPath(options) {
  const destinationPath = options.destinationPath;
  if (typeof destinationPath !== "string" || !path.isAbsolute(destinationPath)) throw new Error("请选择有效的保存位置");
  const destination = path.resolve(destinationPath);
  const { response, info } = await requestCollectorMedia(options);
  const temporaryPath = path.join(path.dirname(destination), `.whaleops-video-${randomBytes(16).toString("hex")}.partial`);
  let received = 0;
  let temporaryOwned = false;
  let handle;
  const streamHash = createHash("sha256");
  const limiter = new Transform({ transform(chunk, _encoding, done) {
    received += chunk.length;
    if (received > MAX_MEDIA_BYTES) return done(new Error("视频文件超过 1 GB"));
    streamHash.update(chunk); done(null, chunk);
  } });
  try {
    options.signal?.throwIfAborted();
    handle = await fs.promises.open(temporaryPath, "wx", 0o600);
    temporaryOwned = true;
    await pipeline(Readable.fromWeb(response.body), limiter, handle.createWriteStream(), options.signal ? { signal: options.signal } : {});
    if (received <= 0 || (info.bytes != null && info.bytes !== received)) throw new Error("视频文件传输不完整，请重试");
    const digest = streamHash.digest("hex");
    const temporaryStats = await fs.promises.lstat(temporaryPath);
    if (!temporaryStats.isFile() || temporaryStats.size !== received || await fileDigest(temporaryPath, options.signal) !== digest) throw new Error("视频临时文件校验失败，未保存");
    options.signal?.throwIfAborted();
    await fs.promises.rename(temporaryPath, destination);
    temporaryOwned = false;
    const finalStats = await fs.promises.lstat(destination);
    if (!finalStats.isFile() || finalStats.size !== received || await fileDigest(destination, options.signal) !== digest) throw new Error("视频保存后的文件校验失败，请检查保存位置");
    return { ok: true, state: "saved", saved: true, path: destination, bytes: received };
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  } finally {
    await handle?.close().catch(() => {});
    if (temporaryOwned) await fs.promises.unlink(temporaryPath).catch(() => {});
  }
}

module.exports = { MAX_MEDIA_BYTES, collectorMediaReference, collectorMediaFileName, validRange, requestCollectorMedia, saveCollectorMediaToPath };
