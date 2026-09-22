import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = root;
const runtimeRoot = path.join(packageRoot, "runtime");
const webRoot = path.join(packageRoot, "web");
const nodeExecutable = process.execPath;
const dataRoot = path.join(process.env.APPDATA || path.join(process.env.USERPROFILE || packageRoot, "AppData", "Roaming"), "whaleops");
fs.mkdirSync(dataRoot, { recursive: true });
const bundledBrowser = path.join(packageRoot, 'browser', 'chrome.exe');
// Installed browser-service builds require activation even with a fresh database.
process.env.YINGYAN_REQUIRE_APP_LICENSE = '1';
if (fs.existsSync(bundledBrowser)) process.env.YINGYAN_BROWSER_EXECUTABLE = bundledBrowser;

// Per-user single instance; control traffic stays on a local named pipe.
const pipeId = crypto.createHash('sha256').update(dataRoot).digest('hex').slice(0, 24);
const pipePath = process.platform === 'win32' ? `\\\\.\\pipe\\whaleops-${pipeId}` : path.join(dataRoot, 'service.sock');
const stopping = process.argv.includes('--stop');
const existing = await new Promise(resolve => {
  const socket = net.connect(pipePath);
  socket.setTimeout(10000, () => { socket.destroy(); resolve(false); });
  socket.on('connect', () => socket.end(stopping ? 'stop' : 'open'));
  socket.on('error', () => resolve(false));
  socket.on('data', () => resolve(true));
});
if (existing || stopping) process.exit(0);
let browserUrl = '';
let shutdown = () => {};
function openBrowser() {
  if (!browserUrl) return;
  spawn('explorer.exe', [browserUrl], { windowsHide: true, stdio: 'ignore' }).on('error', error => console.error(error.message));
}
const control = net.createServer({ allowHalfOpen: true }, socket => socket.once('data', data => {
  if (String(data) === 'stop') { shutdown(() => socket.end('ok')); }
  else { openBrowser(); socket.end('ok'); }
}));
await new Promise((resolve, reject) => { control.once('error', reject); control.listen(pipePath, resolve); });

function waitForApi(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error("本地服务启动超时")), 30_000);
    const finish = (error, url) => { clearTimeout(timeout); error ? reject(error) : resolve(url); };
    child.stdout.on("data", chunk => {
      output = (output + chunk).slice(-16_000);
      const match = /YINGYAN_API_READY (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (match) finish(null, match[1]);
    });
    child.once("error", finish);
    child.once("exit", code => finish(new Error(`本地服务启动失败（${code ?? "unknown"}）`)));
  });
}

function serveStatic(request, response) {
  const requested = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
  const relative = requested === "/" ? "index.html" : requested.replace(/^\/+/, "");
  const candidate = path.resolve(webRoot, relative);
  const file = candidate.startsWith(`${webRoot}${path.sep}`) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    ? candidate : path.join(webRoot, "index.html");
  const stream = fs.createReadStream(file);
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  };
  const contentType = contentTypes[path.extname(file).toLowerCase()] || "application/octet-stream";
  stream.on("error", () => { response.writeHead(404); response.end("Not found"); });
  stream.on("open", () => response.writeHead(200, { "cache-control": "no-cache", "content-type": contentType }));
  stream.pipe(response);
}

function proxyApi(apiUrl, request, response) {
  const target = new URL(request.url, `${apiUrl}/`);
  const proxy = http.request({
    hostname: target.hostname,
    port: target.port,
    path: `${target.pathname}${target.search}`,
    method: request.method,
    // Keep the browser-facing authority so backend same-origin checks compare
    // against the public local port, not the private API port.
    headers: { ...request.headers, host: `127.0.0.1:${request.socket.localPort}` },
  }, upstream => {
    response.writeHead(upstream.statusCode || 502, upstream.headers);
    upstream.pipe(response);
  });
  proxy.on("error", error => { if (!response.headersSent) response.writeHead(502); response.end(error.message); });
  request.pipe(proxy);
}

const apiChild = spawn(nodeExecutable, [path.join(runtimeRoot, "server", "index.mjs")], {
  cwd: dataRoot,
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe", "ipc"],
  env: { ...process.env, NODE_ENV: "production", WHALEOPS_LOCAL_FOLDER_ACCESS: "1", YINGYAN_TRUST_PROXY: "0", YINGYAN_ALLOWED_ORIGINS: "", YINGYAN_ALLOW_FILE_ORIGIN: "0", YINGYAN_API_HOST: "127.0.0.1", YINGYAN_API_PORT: "0", YINGYAN_DATA_DIR: dataRoot },
});
apiChild.stdout.pipe(fs.createWriteStream(path.join(dataRoot, "service.log"), { flags: "a" }));
apiChild.stderr.pipe(fs.createWriteStream(path.join(dataRoot, "service.log"), { flags: "a" }));

try {
  const apiUrl = await waitForApi(apiChild);
  const server = http.createServer((request, response) => request.url?.startsWith("/api/")
    ? proxyApi(apiUrl, request, response)
    : serveStatic(request, response));
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}/`;
    browserUrl = url;
    openBrowser();
  });
  const stop = (done) => { server.close(); control.close(); apiChild.once('exit', () => { if (typeof done === 'function') done(); }); if (apiChild.connected) apiChild.disconnect(); };
  shutdown = stop;
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (error) {
  console.error(error.message);
  apiChild.kill();
  control.close();
  process.exitCode = 1;
}
