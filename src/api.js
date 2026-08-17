const desktopApi = typeof window !== "undefined" ? window.desktopApp?.apiBaseUrl : "";
const API_BASE = desktopApi || (typeof location !== "undefined" && location.protocol === "file:" ? "http://127.0.0.1:8787" : "");
const DEVICE_ID_KEY = "whale-ai.device-id";
const SESSION_TOKEN_KEY = "whale-ai.desktop-session-token";
export const AUTH_SESSION_INVALID_EVENT = "whale-ai:auth-session-invalid";

let volatileDeviceId = "";

export function usesHeaderAuthTransport() {
  if (typeof window === "undefined") return false;
  return window.location?.protocol === "file:" || Boolean(window.desktopApp?.apiBaseUrl);
}

function requestUrl(path) {
  return /^https?:\/\//i.test(String(path || "")) ? String(path) : `${API_BASE}${path}`;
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
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `web-${crypto.randomUUID()}`;
  }
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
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
  if (usesHeaderAuthTransport()) {
    headers.set("X-Auth-Transport", "header");
    const sessionToken = getFallbackSessionToken();
    if (sessionToken) headers.set("X-Session-Token", sessionToken);
  }
  return headers;
}

export async function apiRequest(path, options = {}) {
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
    const error = new Error(payload.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.payload = payload;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(120_000, retryAfter * 1000);
    throw error;
  }
  return payload;
}

export async function uploadBinary(path, blob, headers = {}) {
  const response = await fetch(requestUrl(path), {
    method: "POST",
    credentials: "include",
    headers: requestHeaders({ headers, body: blob }),
    body: blob,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) handleUnauthorized(path);
    const error = new Error(payload.error || `上传请求失败（${response.status}）`);
    error.status = response.status;
    error.payload = payload;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(120_000, retryAfter * 1000);
    throw error;
  }
  return payload;
}

export async function fetchAuthenticatedMedia(path) {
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
  return `${API_BASE}${path}`;
}

export async function streamApiRequest(path, body, onEvent) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: requestHeaders({ body }),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) handleUnauthorized(path);
    const error = new Error(payload.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.payload = payload;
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
  return apiRequest("/api/auth/session");
}

export async function loginWithPassword(password) {
  const payload = await apiRequest("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
  if (usesHeaderAuthTransport() && payload?.sessionToken) {
    setFallbackSessionToken(payload.sessionToken);
  }
  return payload;
}

export async function logoutAuthSession() {
  try {
    return await apiRequest("/api/auth/logout", { method: "POST" });
  } finally {
    setFallbackSessionToken("");
  }
}

export function parseCollectorUrl(url) {
  return apiRequest("/api/collector/parse", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export function resolveCollectorVideo(url) {
  return apiRequest("/api/collector/resolve", {
    method: "POST",
    body: JSON.stringify({ url }),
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

export function startCollectorWebLogin(url) {
  return apiRequest("/api/collector/login/start", {
    method: "POST",
    body: JSON.stringify({ url }),
    timeoutMs: 30_000,
  });
}

export function getCollectorWebLoginStatus(platform) {
  return apiRequest(`/api/collector/login/status?platform=${encodeURIComponent(platform)}`);
}

// 爆款视频拆解使用独立的持久化接口。拆解内容本身不包含视频二进制，
// 关键帧缩略图仍由渲染器按会话保留，避免把 data URL 写入数据库。
export function getVideoBreakdownRecords(limit = 50) {
  return apiRequest(`/api/video-breakdown/records?limit=${encodeURIComponent(limit)}`);
}

export function saveVideoBreakdownRecord(record) {
  return apiRequest("/api/video-breakdown/records", {
    method: "POST",
    body: JSON.stringify(record),
  });
}

export function updateVideoBreakdownRecord(id, record) {
  return apiRequest(`/api/video-breakdown/records/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(record),
  });
}

export function getKnowledgeEntries({ limit = 100, status = "" } = {}) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (status) query.set("status", status);
  return apiRequest(`/api/video-breakdown/knowledge?${query.toString()}`);
}

export function saveKnowledgeEntry(entry) {
  return apiRequest("/api/video-breakdown/knowledge", {
    method: "POST",
    body: JSON.stringify(entry),
  });
}

export function updateKnowledgeEntryStatus(id, status) {
  return apiRequest(`/api/video-breakdown/knowledge/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}
