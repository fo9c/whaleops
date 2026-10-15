function usesDesktopApiBridge() {
  return typeof window !== "undefined" && window.location?.protocol === "file:";
}

// An HTTP renderer (including Electron's Vite preview) uses its own /api
// proxy. Only the installed file renderer needs the desktop loopback bridge.
const initialDesktopApi = usesDesktopApiBridge() ? window.desktopApp?.apiBaseUrl : "";
// Packaged desktop builds bind the API to a random loopback port. Never fall
// back to a fixed port: that can silently target an unrelated service (or a
// port where this app is not listening).
let resolvedDesktopApi = initialDesktopApi || "";
const FALLBACK_API_BASE = initialDesktopApi || "";
const DEVICE_ID_KEY = "whale-ai.device-id";
const SESSION_TOKEN_KEY = "whale-ai.desktop-session-token";
export const AUTH_SESSION_INVALID_EVENT = "whale-ai:auth-session-invalid";

// LAN deployments use plain HTTP, where randomUUID may be unavailable.
// Keep client-side identifiers working with a secure-context-independent
// fallback so submissions do not crash before reaching the API.
export function createClientId(prefix = "") {
  const cryptoApi = typeof crypto !== "undefined" ? crypto : null;
  let id = "";
  if (typeof cryptoApi?.randomUUID === "function") {
    id = cryptoApi.randomUUID();
  } else if (typeof cryptoApi?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  }
  return prefix ? `${prefix}${id}` : id;
}

let volatileDeviceId = "";

export function usesHeaderAuthTransport() {
  return usesDesktopApiBridge();
}

async function ensureApiReady() {
  if (!usesDesktopApiBridge() || !window.desktopApp) return;
  const desktop = window.desktopApp;
  const currentBase = desktop.apiBaseUrl;
  if (currentBase) resolvedDesktopApi = currentBase;
  if (resolvedDesktopApi) return;
  if (typeof desktop.waitForApi !== "function") {
    throw new Error("桌面本地服务桥接未就绪，请重新启动应用");
  }

  let timeoutId;
  try {
    const readyBase = await Promise.race([
      Promise.resolve().then(() => desktop.waitForApi()),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("等待桌面本地服务启动超时，请重试检查或重新启动应用")), 35000);
      }),
    ]);
    const apiBase = typeof readyBase === "string" && readyBase ? readyBase : desktop.apiBaseUrl;
    if (!apiBase) throw new Error("桌面本地服务没有返回连接地址，请重新启动应用");
    const parsed = new URL(apiBase);
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || !parsed.port) {
      throw new Error("桌面本地服务返回了无效的本机连接地址");
    }
    resolvedDesktopApi = parsed.origin;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function currentApiBase() {
  return usesDesktopApiBridge()
    ? (resolvedDesktopApi || window.desktopApp?.apiBaseUrl || FALLBACK_API_BASE)
    : "";
}

function requestUrl(path) {
  const base = currentApiBase();
  if (!base && typeof window !== "undefined" && window.location?.protocol === "file:") {
    throw new Error("桌面本地服务尚未就绪，请重新检查或重新启动应用");
  }
  return /^https?:\/\//i.test(String(path || "")) ? String(path) : `${base}${path}`;
}

function getFallbackSessionToken() {
  if (!usesHeaderAuthTransport()) return "";
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function setFallbackSessionToken(token) {
  if (!usesHeaderAuthTransport()) return;
  try {
    if (token) window.localStorage.setItem(SESSION_TOKEN_KEY, token);
    else window.localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // A file renderer may have storage disabled. The current request can still succeed.
  }
}

function isAuthBootstrapPath(path) {
  const pathname = String(path || "").split("?")[0];
  return pathname === "/api/auth/session" || pathname === "/api/auth/login";
}

function handleUnauthorized(path) {
  setFallbackSessionToken("");
  if (isAuthBootstrapPath(path) || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AUTH_SESSION_INVALID_EVENT, { detail: { path } }));
}

function createDeviceId() {
  return createClientId("web-");
}

export function getDeviceId() {
  if (volatileDeviceId) return volatileDeviceId;
  if (typeof window === "undefined") return createDeviceId();

  try {
    const stored = window.localStorage.getItem(DEVICE_ID_KEY);
    if (stored) {
      volatileDeviceId = stored;
      return stored;
    }
    volatileDeviceId = createDeviceId();
    window.localStorage.setItem(DEVICE_ID_KEY, volatileDeviceId);
    return volatileDeviceId;
  } catch {
    volatileDeviceId = createDeviceId();
    return volatileDeviceId;
  }
}

function requestHeaders(options = {}) {
  const headers = new Headers(options.headers || {});
  const isBinaryBody = typeof Blob !== "undefined" && options.body instanceof Blob;
  const isFormBody = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body != null && !isBinaryBody && !isFormBody && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-Device-ID", getDeviceId());
  if (options.idempotencyKey) {
    headers.set("Idempotency-Key", String(options.idempotencyKey).slice(0, 160));
  }
  if (usesHeaderAuthTransport()) {
    headers.set("X-Auth-Transport", "header");
    const sessionToken = getFallbackSessionToken();
    if (sessionToken) headers.set("X-Session-Token", sessionToken);
  }
  return headers;
}

export async function apiRequest(path, options = {}) {
  await ensureApiReady();
  const { timeoutMs, signal: providedSignal, ...requestOptions } = options;
  const controller = timeoutMs ? new AbortController() : null;
  const timeoutId = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response;
  try {
    response = await fetch(requestUrl(path), {
      ...requestOptions,
      credentials: options.credentials || "include",
      headers: requestHeaders(options),
      ...(providedSignal ? { signal: providedSignal } : controller ? { signal: controller.signal } : {}),
    });
  } catch (error) {
    if (controller?.signal.aborted) {
      const timeoutError = new Error("请求超时，请检查本地服务或网络后重试");
      timeoutError.code = "REQUEST_TIMEOUT";
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) handleUnauthorized(path);
    const refundNotice = payload.creditRefunded === true ? "（本次扣除的积分已退回）" : "";
    const error = new Error(`${payload.error || `请求失败（${response.status}）`}${refundNotice}`);
    error.status = response.status;
    error.payload = payload;
    error.creditRefunded = payload.creditRefunded === true;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(120_000, retryAfter * 1000);
    throw error;
  }
  return payload;
}

export async function uploadBinary(path, blob, headers = {}) {
  await ensureApiReady();
  const response = await fetch(requestUrl(path), {
    method: "POST",
    credentials: "include",
    headers: requestHeaders({ headers, body: blob }),
    body: blob,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) handleUnauthorized(path);
    const refundNotice = payload.creditRefunded === true ? "（本次扣除的积分已退回）" : "";
    const error = new Error(`${payload.error || `上传请求失败（${response.status}）`}${refundNotice}`);
    error.status = response.status;
    error.payload = payload;
    error.creditRefunded = payload.creditRefunded === true;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(120_000, retryAfter * 1000);
    throw error;
  }
  return payload;
}

export async function fetchAuthenticatedMedia(path) {
  await ensureApiReady();
  const response = await fetch(requestUrl(path), {
    credentials: "include",
    headers: requestHeaders(),
  });
  if (!response.ok) {
    if (response.status === 401) handleUnauthorized(path);
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `媒体读取失败（${response.status}）`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return response.blob();
}

export function apiUrl(path) {
  return `${currentApiBase()}${path}`;
}

async function collectorDesktopRequest(method, request) {
  await ensureApiReady();
  if (!usesDesktopApiBridge() || typeof window.desktopApp?.collector?.[method] !== "function") {
    throw new Error("桌面视频读取与保存组件不可用，请更新客户端后重试");
  }
  const sessionToken = getFallbackSessionToken();
  if (!sessionToken) throw new Error("工作台登录已失效，请重新登录后重试");
  try {
    return await window.desktopApp.collector[method]({ ...request, sessionToken, deviceId: getDeviceId() });
  } catch (caught) {
    throw collectorDesktopError(caught);
  }
}

function collectorDesktopError(caught) {
  const message = String(caught?.message || "读取或保存视频失败，请重试")
    .replace(/^Error invoking remote method '[^']+': (?:Error:\s*)?/, "");
  return new Error(message);
}

export function prepareCollectorMediaPreview(localUrl) {
  return collectorDesktopRequest("prepareMedia", { localUrl });
}

export function releaseCollectorMediaPreview(localUrl) {
  return window.desktopApp?.collector?.releaseMedia?.({ localUrl });
}

export function saveCollectedMedia(request) {
  return collectorDesktopRequest("saveMedia", request);
}

export async function revealCollectedMedia(path) {
  if (!usesDesktopApiBridge() || typeof window.desktopApp?.collector?.revealSavedMedia !== "function") {
    throw new Error("当前客户端无法打开保存位置，请在文件管理器中查看上方路径");
  }
  try {
    return await window.desktopApp.collector.revealSavedMedia({ path });
  } catch (caught) {
    throw collectorDesktopError(caught);
  }
}

export async function streamApiRequest(path, body, onEvent, options = {}) {
  await ensureApiReady();
  const response = await fetch(requestUrl(path), {
    method: "POST",
    credentials: "include",
    headers: requestHeaders({ ...options, body }),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) handleUnauthorized(path);
    const refundNotice = payload.creditRefunded === true ? "（本次扣除的积分已退回）" : "";
    const error = new Error(`${payload.error || `请求失败（${response.status}）`}${refundNotice}`);
    error.status = response.status;
    error.payload = payload;
    error.creditRefunded = payload.creditRefunded === true;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(120_000, retryAfter * 1000);
    throw error;
  }
  if (!response.body) throw new Error("当前环境不支持读取流式响应");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || "";
    for (const block of blocks) {
      currentEvent = "message";
      let data = "";
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("event:")) currentEvent = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      onEvent(currentEvent, payload);
      if (currentEvent === "error") throw new Error(payload.error || "流式请求失败");
    }
    if (done) break;
  }
}

export function getProvider() {
  return apiRequest("/api/settings/provider");
}

export function getCredits(limit = 20) {
  return apiRequest(`/api/credits?limit=${encodeURIComponent(limit)}`);
}

export function getCreditPricing() {
  return apiRequest("/api/credits/pricing");
}

export function redeemCreditCode(code) {
  return apiRequest("/api/credits/redeem", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

export function createCreditActivationCode(input) {
  return apiRequest("/api/credits/activation-codes", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getCreditActivationCodes(limit = 100) {
  return apiRequest(`/api/credits/activation-codes?limit=${encodeURIComponent(limit)}`);
}

export function getAuthUsers() {
  return apiRequest("/api/auth/users");
}

export function createAuthUser(name) {
  return apiRequest("/api/auth/users", {
    method: "POST",
    body: JSON.stringify({ name, role: "member" }),
  });
}

export function getAuthSession() {
  // The shell must never remain on the bootstrap "正在确认登录状态" screen
  // when the local API process or a LAN reverse proxy stops responding.
  return apiRequest("/api/auth/session", { timeoutMs: 12_000 });
}

export async function loginWithPassword(password, options = {}) {
  const payload = await apiRequest("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password, ...options }),
    timeoutMs: 15_000,
  });
  if (usesHeaderAuthTransport() && payload?.sessionToken) {
    setFallbackSessionToken(payload.sessionToken);
  }
  return payload;
}

export async function logoutAuthSession() {
  try {
    return await apiRequest("/api/auth/logout", { method: "POST", timeoutMs: 10_000 });
  } finally {
    setFallbackSessionToken("");
  }
}

export function parseCollectorUrl(url, mode = "smart") {
  return apiRequest("/api/collector/parse", {
    method: "POST",
    body: JSON.stringify({ url, mode }),
    timeoutMs: 30_000,
  });
}

export function resolveCollectorVideo(url, mode = "smart") {
  return apiRequest("/api/collector/resolve", {
    method: "POST",
    body: JSON.stringify({ url, mode }),
    timeoutMs: 90_000,
  });
}

export function getCollectorRecords(limit = 50) {
  return apiRequest(`/api/collector/records?limit=${encodeURIComponent(limit)}`);
}

export function saveCollectorRecord(url, result) {
  return apiRequest("/api/collector/records", {
    method: "POST",
    body: JSON.stringify({ url, result }),
  });
}

export function deleteCollectorRecord(id) {
  return apiRequest(`/api/collector/records/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function startCollectorWebLogin(url, mode = "smart") {
  return apiRequest("/api/collector/login/start", {
    method: "POST",
    body: JSON.stringify({ url, mode }),
    timeoutMs: 30_000,
  });
}

export function getCollectorWebLoginStatus(platform, mode = "smart", ensureSession = false) {
  return apiRequest(`/api/collector/login/status?platform=${encodeURIComponent(platform)}&mode=${encodeURIComponent(mode)}&ensure=${ensureSession ? "1" : "0"}`, {
    timeoutMs: 15_000,
  });
}

export function clearCollectorWebLogin(platform, mode = "smart") {
  return apiRequest("/api/collector/login/clear", {
    method: "POST",
    body: JSON.stringify({ platform, mode }),
    timeoutMs: 30_000,
  });
}

export function closeCollectorWebLogin(platform, mode = "smart") {
  return apiRequest("/api/collector/login/close", {
    method: "POST",
    body: JSON.stringify({ platform, mode }),
    timeoutMs: 30_000,
  });
}

// 爆款视频拆解使用独立的持久化接口。拆解内容本身不包含视频二进制，
// 关键帧缩略图仍由渲染器按会话保留，避免把 data URL 写入数据库。
export function getVideoBreakdownRecords(limit = 50) {
  return apiRequest(`/api/video-breakdown/records?limit=${encodeURIComponent(limit)}`);
}

export function saveVideoBreakdownRecord(record, headers = {}) {
  return apiRequest("/api/video-breakdown/records", {
    method: "POST",
    headers,
    body: JSON.stringify(record),
  });
}

export function updateVideoBreakdownRecord(id, record) {
  return apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(record),
  });
}

export function deleteVideoBreakdownRecord(id) {
  return apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

// Audio transcription runs are separate from breakdown records so an
// interrupted browser session can recover an in-flight ASR task by its durable
// run id.  The server scopes both endpoints to the authenticated user.
export function getAudioTranscriptionRuns() {
  return apiRequest("/api/audio-transcription-runs");
}

export function getAudioTranscriptionRun(id) {
  return apiRequest(`/api/audio-transcription-runs/${encodeURIComponent(id)}`);
}

export function getLongVideoProjects(limit = 50) {
  return apiRequest(`/api/long-video/projects?limit=${encodeURIComponent(limit)}`);
}

export function saveLongVideoProject(record) {
  return apiRequest("/api/long-video/projects", {
    method: "POST",
    body: JSON.stringify(record),
  });
}

export function updateLongVideoProject(id, record) {
  return apiRequest(`/api/long-video/projects/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(record),
  });
}

export function deleteLongVideoProject(id) {
  return apiRequest(`/api/long-video/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function uploadLongVideoProjectMedia(id, file, { role = "source", mediaId = "" } = {}) {
  const headers = {
    "Content-Type": file.type || "application/octet-stream",
    "X-Long-Video-Role": encodeURIComponent(role),
    "X-Upload-Name": encodeURIComponent(file.name || "upload.bin"),
    "X-Upload-Size": String(file.size || 0),
  };
  if (mediaId) headers["X-Long-Video-Media-Id"] = encodeURIComponent(mediaId);
  return uploadBinary(`/api/long-video/projects/${encodeURIComponent(id)}/upload`, file, headers);
}
