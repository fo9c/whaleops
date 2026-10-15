import { isIP } from "node:net";

export function localPreviewApiPort(env = process.env) {
  const value = String(env.YINGYAN_API_PORT || "8234");
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("本地预览 API 端口无效");
  }
  return port;
}

function ownPreviewRequest(request) {
  try {
    const protocol = request.socket.encrypted ? "https:" : "http:";
    const host = request.headers.host;
    if (typeof host !== "string" || /[\s/@?#\\]/.test(host)) return false;
    const page = new URL(`${protocol}//${host}`);
    const hostname = page.hostname.replace(/^\[|\]$/g, "");
    const allowedHost = isIP(hostname) || hostname === "localhost"
      || hostname.endsWith(".localhost") || hostname === "terminal.local";
    const port = Number(page.port || (protocol === "https:" ? 443 : 80));
    if (!allowedHost || port !== request.socket.localPort) return false;
    const origin = request.headers.origin;
    return origin === undefined || origin === page.origin;
  } catch { return false; }
}

export function localPreviewApiGuard() {
  const installGuard = server => {
    server.middlewares.use((request, response, next) => {
      if (!/^\/api(?:\/|\?|$)/.test(request.url || "") || ownPreviewRequest(request)) return next();
      response.writeHead(403, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: "该请求不属于当前本地预览页面" }));
    });
  };
  return {
    name: "local-preview-api",
    configureServer: installGuard,
    configurePreviewServer: installGuard,
  };
}

export function localPreviewApiProxy(env = process.env) {
  const target = `http://127.0.0.1:${localPreviewApiPort(env)}`;
  return {
    target,
    changeOrigin: true,
    xfwd: false,
    configure(proxy) {
      proxy.on("proxyReq", (outgoing, request) => {
        // This is a same-origin development gateway. Never forward a caller's
        // proxy authority, desktop capability, or opaque origin to the API.
        for (const name of outgoing.getHeaderNames()) {
          if (name === "forwarded" || name.startsWith("x-forwarded-") || name === "x-desktop-origin-token") outgoing.removeHeader(name);
        }
        if (request.headers.origin !== undefined && ownPreviewRequest(request)) outgoing.setHeader("origin", target);
      });
    },
  };
}
