import { isIP } from "node:net";
import { timingSafeEqual } from "node:crypto";

const localUiOrigins = new Set();
const developmentOrigins = new Set([
  "http://127.0.0.1:5174",
  "http://localhost:5174",
  "http://[::1]:5174",
]);

function remoteAddress(request) {
  return String(request.socket?.remoteAddress || "").replace(/^::ffff:/, "").toLowerCase();
}

function loopbackAddress(value) {
  return value === "::1" || (isIP(value) === 4 && value.startsWith("127."));
}

function loopbackHost(url) {
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

function httpOrigin(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && url.origin === value ? url : null;
  } catch { return null; }
}

function authority(value, protocol) {
  if (typeof value !== "string" || !value || value.length > 512 || /[\s/@?#\\]/.test(value)) return null;
  try {
    const url = new URL(`${protocol}//${value}`);
    return url.username || url.password || url.pathname !== "/" ? null : url;
  } catch { return null; }
}

function configuredOrigins(env) {
  return new Set(String(env.YINGYAN_ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(value => httpOrigin(value)));
}

function lastForwardedValue(value) {
  return String(value || "").split(",").at(-1)?.trim() || "";
}

function trustedProxy(request, env) {
  if (env.YINGYAN_TRUST_PROXY !== "1") return false;
  const address = remoteAddress(request);
  if (loopbackAddress(address)) return true;
  if (env.YINGYAN_TRUST_PRIVATE_PROXY !== "1" || !isIP(address)) return false;
  return /^10\./.test(address) || /^192\.168\./.test(address)
    || /^172\.(?:1[6-9]|2\d|3[01])\./.test(address) || /^(?:fc|fd)[0-9a-f]{2}:/.test(address);
}

function fileOriginCapability(request, env) {
  const expected = String(env.YINGYAN_FILE_ORIGIN_TOKEN || "");
  if (!/^[a-f0-9]{64}$/.test(expected)) return false;
  // Preflight only returns CORS metadata and never executes an API operation.
  // Chromium does not include capability header values in a preflight request.
  if (request.method === "OPTIONS") return true;
  const provided = request.headers["x-desktop-origin-token"];
  if (typeof provided !== "string" || !/^[a-f0-9]{64}$/.test(provided)) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

// Initial activation is available before workspace login only to the owning
// native file frame. Same-origin web access, a spoofed Electron User-Agent or
// a forwarded loopback address are not substitutes for the instance secret.
export function desktopSetupAuthorized(request, env = process.env) {
  return request.method !== "OPTIONS"
    && env.YINGYAN_ALLOW_FILE_ORIGIN === "1"
    && loopbackAddress(remoteAddress(request))
    && [undefined, "null"].includes(request.headers.origin)
    && fileOriginCapability(request, env)
    && requestOriginPolicy(request, env).allowed;
}

// Only the API's trusted parent IPC channel registers a randomly assigned UI
// port. There is deliberately no HTTP endpoint that can change this list.
export function registerLocalUiOrigin(value) {
  const url = httpOrigin(value);
  if (!url || url.protocol !== "http:" || !loopbackHost(url) || !url.port || localUiOrigins.size >= 8) return false;
  localUiOrigins.add(url.origin);
  return true;
}

export function requestOriginPolicy(request, env = process.env) {
  const isLocal = loopbackAddress(remoteAddress(request));
  const explicit = configuredOrigins(env);
  const localOrigins = new Set(isLocal ? localUiOrigins : []);
  if (isLocal && env.NODE_ENV !== "production") for (const origin of developmentOrigins) localOrigins.add(origin);

  const proxy = trustedProxy(request, env);
  const forwardedProtocol = proxy ? lastForwardedValue(request.headers["x-forwarded-proto"]).toLowerCase() : "";
  const protocol = ["http", "https"].includes(forwardedProtocol)
    ? `${forwardedProtocol}:` : request.socket?.encrypted ? "https:" : "http:";
  const host = authority(request.headers.host, protocol);
  if (!host) return { allowed: false, origin: false };

  const configuredHost = url => [...explicit].some(origin => new URL(origin).host === url.host);
  const actualApiHost = url => isLocal && loopbackHost(url)
    && Number(url.port || (url.protocol === "https:" ? 443 : 80)) === Number(request.socket?.localPort);
  const trustedHost = url => actualApiHost(url) || configuredHost(url);
  const forwardedHost = proxy ? lastForwardedValue(request.headers["x-forwarded-host"]) : "";
  const publicHost = forwardedHost ? authority(forwardedHost, protocol) : host;
  // A forwarded Host remains caller-controlled; proxy trust alone does not
  // authorize its domain. It must match an independently configured origin.
  const publicHostAllowed = publicHost && (trustedHost(publicHost) || localOrigins.has(publicHost.origin));
  if (!(forwardedHost ? publicHostAllowed : trustedHost(host))) return { allowed: false, origin: false };

  const origin = request.headers.origin;
  if (!origin) return { allowed: true, origin: null };
  if (origin === "null") {
    const allowed = isLocal && env.YINGYAN_ALLOW_FILE_ORIGIN === "1" && fileOriginCapability(request, env);
    return { allowed, origin: allowed ? "null" : false };
  }
  const parsed = httpOrigin(origin);
  if (!parsed) return { allowed: false, origin: false };
  const allowed = explicit.has(origin) || localOrigins.has(origin) || origin === publicHost.origin;
  return { allowed, origin: allowed ? origin : false };
}
