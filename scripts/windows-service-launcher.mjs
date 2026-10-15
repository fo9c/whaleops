import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveServiceDataDirectory, prepareServiceDataDirectory, rollbackServiceDataDirectory } from './windows-service-paths.mjs';

const ownPath = fileURLToPath(import.meta.url);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};
function reply(response, status, message) {
  if (response.destroyed) return;
  if (!response.headersSent) response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' });
  response.end(message);
}
function parsedRequestPath(request) {
  const parsed = new URL(request.url, 'http://127.0.0.1');
  const decoded = decodeURIComponent(parsed.pathname);
  if (decoded.includes('\0') || decoded.includes('\\')) throw new Error('Invalid path');
  return { parsed, decoded };
}
export function serveStatic(webRoot, request, response, decoded) {
  try {
    decoded ??= parsedRequestPath(request).decoded;
    if (!['GET', 'HEAD'].includes(request.method)) return reply(response, 405, 'Method not allowed');
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const candidate = path.resolve(webRoot, relative);
    if (!candidate.startsWith(`${path.resolve(webRoot)}${path.sep}`)) return reply(response, 403, 'Forbidden');
    let file = candidate;
    try { if (!fs.statSync(file).isFile()) file = path.join(webRoot, 'index.html'); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') file = path.join(webRoot, 'index.html'); else throw error; }
    // A bundled symlink must never expose files outside the packaged web directory.
    if (!fs.realpathSync(file).startsWith(`${fs.realpathSync(webRoot)}${path.sep}`)) return reply(response, 403, 'Forbidden');
    const stat = fs.statSync(file);
    const headers = { 'cache-control': 'no-cache', 'content-type': contentTypes[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', 'content-length': stat.size };
    // If-Range needs a validated representation before partial delivery. Sending
    // the complete representation is safe when we do not maintain validators.
    const range = request.method === 'GET' && !request.headers['if-range']
      ? parseStaticRange(request.headers.range, stat.size) : null;
    if (range === false) {
      response.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}`, 'content-length': 0 });
      return response.end();
    }
    if (range) {
      headers['content-range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
      headers['content-length'] = range.end - range.start + 1;
    }
    if (request.method === 'HEAD') { response.writeHead(200, headers); return response.end(); }
    const stream = fs.createReadStream(file, range || {});
    stream.on('error', () => reply(response, 404, 'Not found'));
    stream.on('open', () => {
      if (response.destroyed) return stream.destroy();
      response.writeHead(range ? 206 : 200, headers);
      stream.pipe(response);
    });
    response.on('close', () => stream.destroy());
  } catch (error) { reply(response, error instanceof URIError || error.message === 'Invalid path' ? 400 : 404, 'Invalid request'); }
}
function parseStaticRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) return false;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ([first,last].some(number => number !== null && !Number.isSafeInteger(number))) return false;
  const start = first === null ? Math.max(0, size - last) : first;
  const end = first === null || last === null ? size - 1 : Math.min(last, size - 1);
  return start < size && start <= end ? { start, end } : false;
}
function proxyApi(apiUrl, request, response, parsed) {
  // Never let a request-target authority change the fixed loopback upstream.
  const target = new URL(apiUrl);
  const proxy = http.request({
    hostname: target.hostname, port: target.port, path: `${parsed.pathname}${parsed.search}`, method: request.method,
    headers: { ...request.headers, host: target.host },
  }, upstream => {
    response.writeHead(upstream.statusCode || 502, upstream.headers);
    upstream.on('error', () => response.destroy());
    upstream.pipe(response);
  });
  proxy.on('error', () => reply(response, 502, '本地服务暂不可用，请重新打开 Whaleops。'));
  request.on('aborted', () => proxy.destroy());
  response.on('close', () => proxy.destroy());
  request.pipe(proxy);
}
function registerUiOrigin(child, origin, timeoutMs) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer); child.off('message', onMessage); child.off('exit', onExit);
      error ? reject(error) : resolve();
    };
    const onMessage = message => {
      if (message?.type !== 'whaleops:ui-origin-ready' || message.origin !== origin) return;
      finish(message.ok === true ? null : new Error('本地网页来源注册失败'));
    };
    const onExit = () => finish(new Error('本地服务在网页准备过程中退出'));
    const timer = setTimeout(() => finish(new Error('本地网页来源注册超时')), timeoutMs);
    child.on('message', onMessage); child.once('exit', onExit);
    try { child.send({ type: 'whaleops:register-ui-origin', origin }, error => { if (error) finish(error); }); }
    catch (error) { finish(error); }
  });
}
function waitForApi(child, timeoutMs) {
  return new Promise((resolve, reject) => {
    let output = '';
    const finish = (error, url) => {
      clearTimeout(timeout); child.stdout.off('data', onData); child.off('error', onError); child.off('exit', onExit);
      error ? reject(error) : resolve(url);
    };
    const onData = chunk => {
      output = (output + chunk).slice(-16_000);
      const match = /YINGYAN_API_READY (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (match) finish(null, match[1]);
    };
    const onError = error => finish(error);
    const onExit = (code, signal) => finish(new Error(`本地服务启动失败（${signal ?? code ?? 'unknown'}）`));
    const timeout = setTimeout(() => finish(new Error('本地服务启动超时')), timeoutMs);
    child.stdout.on('data', onData); child.once('error', onError); child.once('exit', onExit);
  });
}
function contactInstance(pipePath, command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipePath);
    let output = '';
    const finish = (error, result) => { socket.destroy(); error ? reject(error) : resolve(result); };
    socket.setTimeout(timeoutMs, () => finish(new Error('已有本地服务未响应，请先使用“停止服务”后重试')));
    socket.on('connect', () => socket.end(`${command}\n`));
    socket.on('data', chunk => { output += chunk; });
    socket.on('end', () => {
      if (!output) return finish(new Error('已有本地服务未能完成请求，请重新打开程序'));
      if (output.startsWith('error:')) return finish(new Error(output.slice(6).trim()));
      const message = output.trim();
      if (message !== 'ok' && (command === 'stop' ? message !== 'stopped' : !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(message))) {
        return finish(new Error('本地服务正在停止或未就绪，请稍后重新打开程序'));
      }
      finish(null, { connected: true, output: output.trim() });
    });
    socket.on('error', error => ['ENOENT', 'ECONNREFUSED'].includes(error.code)
      ? finish(null, { connected: false }) : finish(error));
  });
}
function listen(server, target, host) {
  return new Promise((resolve, reject) => {
    const error = value => { server.off('listening', ready); reject(value); };
    const ready = () => { server.off('error', error); resolve(); };
    server.once('error', error); server.once('listening', ready); server.listen(target, host);
  });
}

export async function startWindowsService(options = {}) {
  const packageRoot = options.packageRoot || path.dirname(ownPath);
  const env = options.env || process.env;
  const args = options.args || process.argv.slice(2);
  if (args.includes('--rollback-data')) {
    const restored = rollbackServiceDataDirectory({ env });
    (options.log || console.error)(`已恢复升级前数据；本次新目录完整保留在 ${restored.backupDirectory}。请重新打开程序。`);
    return { ...restored, restored: true, stopped: true, dataRoot: restored.directory };
  }
  const discovery = resolveServiceDataDirectory({ env });
  // --stop must never copy data or rename a database. A normal launch upgrades
  // one stopped legacy workspace before any new API/database session starts.
  const prepared = args.includes('--stop') ? { ...discovery, directory: discovery.migration?.sourceDirectory || discovery.directory } : prepareServiceDataDirectory({ env, onProgress: message => (options.log || console.error)(message) });
  const { directory: dataRoot, source } = prepared;
  for (const warning of prepared.warnings || []) (options.log || console.error)(warning);
  const pipeId = crypto.createHash('sha256').update(process.platform === 'win32' ? dataRoot.toLowerCase() : dataRoot).digest('hex').slice(0, 24);
  const pipePath = process.platform === 'win32' ? `\\\\.\\pipe\\whaleops-${pipeId}` : path.join(dataRoot, 'service.sock');
  const stopping = args.includes('--stop');
  const startupTimeoutMs = options.startupTimeoutMs || 30_000;
  const stopTimeoutMs = options.stopTimeoutMs || 6_000;
  const commandTimeoutMs = startupTimeoutMs + stopTimeoutMs + 2_000;
  const prior = await contactInstance(pipePath, stopping ? 'stop' : 'open', commandTimeoutMs);
  if (prior.connected || stopping) return { reused: prior.connected, stopped: stopping, dataRoot };
  fs.mkdirSync(dataRoot, { recursive: true });
  const logPath = path.join(dataRoot, 'service.log');
  const log = message => {
    const line = `[${new Date().toISOString()}] ${message}\n`;
    try { fs.appendFileSync(logPath, line); } catch { /* Console remains available if the disk is full. */ }
    (options.log || console.error)(line.trim());
  };
  let browserUrl = '', apiChild, server, closing = false, stopExitCode, stopPromise, resolveReady, readySettled = false;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  const settleReady = value => { if (!readySettled) { readySettled = true; resolveReady(value); } };
  let finishDone;
  const done = new Promise(resolve => { finishDone = resolve; });
  const sockets = new Set();
  const openBrowser = options.openBrowser || (url => {
    if (env.WHALEOPS_OPEN_BROWSER === '0') return;
    spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' }).on('error', error => log(`打开浏览器失败：${error.message}。请访问 ${url}`));
  });
  const open = () => { try { openBrowser(browserUrl); } catch (error) { log(`打开浏览器失败：${error.message}。请访问 ${browserUrl}`); } };
  const stop = (reason = '用户停止服务', exitCode = 0) => {
    if (stopPromise) return stopPromise;
    closing = true; stopExitCode = exitCode; settleReady(null);
    stopPromise = (async () => {
      log(reason);
      if (server?.listening) { server.close(); server.closeAllConnections(); }
      // Keep ownership while the child stops so another launch cannot overlap its database session.
      if (apiChild?.pid && apiChild.exitCode === null && apiChild.signalCode === null) {
        const childStopped = await new Promise(resolve => {
          let settled = false;
          const finish = (stopped = true) => { if (!settled) { settled = true; clearTimeout(timer); clearTimeout(forceTimer); apiChild.off('exit', onExit); resolve(stopped); } };
          const onExit = () => finish(true);
          const killChild = signal => {
            try { return apiChild.kill(signal); }
            catch (error) { log(`终止本地服务失败：${error.message}`); return false; }
          };
          const forceTimer = setTimeout(() => { killChild('SIGKILL'); }, stopTimeoutMs);
          const timer = setTimeout(() => finish(false), stopTimeoutMs + 1_000);
          apiChild.once('exit', onExit);
          try { if (apiChild.connected) apiChild.disconnect(); else killChild(); } catch { killChild(); }
        });
        if (!childStopped) {
          log('本地服务进程仍未退出，保留实例占用；请再次停止或检查系统进程后重试。');
          for (const socket of sockets) if (!socket.destroyed) socket.end('error:本地服务进程仍未退出，停止失败，请查看 service.log\n');
          stopPromise = null;
          return { stopped: false, exitCode: 1 };
        }
      }
      const controlClosed = new Promise(resolve => { if (control.listening) control.close(resolve); else resolve(); });
      for (const socket of sockets) if (!socket.destroyed) {
        socket.end(socket.serviceCommand === 'stop' ? 'stopped\n' : 'error:本地服务正在停止，请稍后重新打开程序\n');
        const timer = setTimeout(() => socket.destroy(), 100); timer.unref();
      }
      await controlClosed;
      for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, onSignal);
      finishDone({ exitCode, reason });
      return { stopped: true, exitCode };
    })();
    return stopPromise;
  };
  const onSignal = () => { void stop(); };
  const control = net.createServer({ allowHalfOpen: true }, socket => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
    socket.setTimeout(commandTimeoutMs, () => socket.destroy());
    let command = '';
    socket.on('error', () => {});
    socket.on('data', chunk => {
      command += chunk;
      if (command.length > 16) return socket.destroy();
    });
    socket.once('end', async () => {
      socket.serviceCommand = command.trim();
      if (command.trim() === 'stop') { await stop(); return; }
      if (command.trim() !== 'open') return socket.end('error:未知服务命令\n');
      const url = await ready;
      if (!url || closing) return socket.end('error:本地服务未能启动，请查看 service.log 后重新打开程序\n');
      open(); socket.end(`${url}\n`);
    });
  });
  try {
    await listen(control, pipePath);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const winner = await contactInstance(pipePath, 'open', commandTimeoutMs);
    if (winner.connected) return { reused: true, stopped: false, dataRoot };
    // A crashed Unix launcher leaves a socket inode; only unlink after connection refusal.
    if (process.platform !== 'win32' && fs.lstatSync(pipePath).isSocket()) { fs.unlinkSync(pipePath); await listen(control, pipePath); }
    else throw new Error('本地服务正在退出，请稍后重新打开程序');
  }
  control.on('error', error => { void stop(`控制通道异常：${error.message}`, 1); });
  if (options.handleSignals !== false) for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, onSignal);
  try {
    log(`启动本地服务；数据目录：${dataRoot}（${source}）`);
    if (closing) return { reused: false, stopped: true, dataRoot, done };
    const bundledBrowser = path.join(packageRoot, 'browser', 'chrome.exe');
    apiChild = (options.spawnChild || spawn)(options.nodeExecutable || process.execPath, [path.join(packageRoot, 'runtime', 'server', 'index.mjs')], {
      cwd: dataRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...env, NODE_ENV: 'production', WHALEOPS_LOCAL_FOLDER_ACCESS: '1', YINGYAN_REQUIRE_APP_LICENSE: '1',
        YINGYAN_TRUST_PROXY: '0', YINGYAN_ALLOWED_ORIGINS: '', YINGYAN_ALLOW_FILE_ORIGIN: '0',
        YINGYAN_API_HOST: '127.0.0.1', YINGYAN_API_PORT: '0', YINGYAN_DATA_DIR: dataRoot,
        ...(fs.existsSync(bundledBrowser) ? { YINGYAN_BROWSER_EXECUTABLE: bundledBrowser } : {}),
      },
    });
    for (const stream of [apiChild.stdout, apiChild.stderr]) stream.on('data', chunk => {
      try { fs.appendFileSync(logPath, chunk); } catch { /* Lifecycle logging still reaches the console. */ }
    });
    apiChild.on('error', error => { if (!closing) void stop(`本地服务进程错误：${error.message}`, 1); });
    apiChild.once('exit', (code, signal) => {
      if (!closing) void stop(`本地服务意外退出（${signal ?? code ?? 'unknown'}）；已关闭网页入口，请重新打开 Whaleops。日志：${logPath}`, 1);
      else if (!stopPromise) void stop('本地服务进程已退出，清理实例占用', stopExitCode ?? 0);
    });
    const apiUrl = await waitForApi(apiChild, startupTimeoutMs);
    if (closing) return { reused: false, stopped: true, dataRoot, done };
    server = http.createServer((request, response) => {
      if (request.headers.host !== `127.0.0.1:${server.address().port}`) return reply(response, 403, 'Forbidden request host');
      let parsed, decoded;
      try { ({ parsed, decoded } = parsedRequestPath(request)); }
      catch { return reply(response, 400, 'Invalid request path'); }
      if (parsed.pathname.startsWith('/api/')) proxyApi(apiUrl, request, response, parsed);
      else serveStatic(path.join(packageRoot, 'web'), request, response, decoded);
    });
    server.on('clientError', (_error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); else socket.destroy(); });
    await listen(server, 0, '127.0.0.1');
    server.on('error', error => { void stop(`网页服务异常：${error.message}`, 1); });
    if (closing) { server.close(); server.closeAllConnections(); return { reused: false, stopped: true, dataRoot, done }; }
    browserUrl = `http://127.0.0.1:${server.address().port}/`;
    await registerUiOrigin(apiChild, new URL(browserUrl).origin, startupTimeoutMs);
    if (closing) return { reused: false, stopped: true, dataRoot, done };
    settleReady(browserUrl);
    (options.onReady || (url => process.stdout.write(`WHALEOPS_SERVICE_READY ${url}\n`)))(browserUrl);
    open();
    return { reused: false, stopped: false, url: browserUrl, dataRoot, logPath, stop, done };
  } catch (error) {
    if (closing && stopExitCode === 0 && (await stopPromise)?.stopped) return { reused: false, stopped: true, dataRoot, done };
    log(`启动失败：${error.message}。日志：${logPath}`);
    await stop('清理启动失败的本地服务', 1);
    throw error;
  }
}

function isMainEntry() {
  try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ownPath); }
  catch { return false; }
}

if (isMainEntry()) {
  try {
    const service = await startWindowsService();
    if (service.done) process.exitCode = (await service.done).exitCode;
  } catch (error) {
    const message = `Whaleops 启动失败：${error.message}`;
    console.error(message);
    // Discovery can fail before a data directory is selected. Preserve that diagnostic separately.
    try {
      if (process.env.APPDATA) { fs.mkdirSync(process.env.APPDATA, { recursive: true }); fs.appendFileSync(path.join(process.env.APPDATA, 'whaleops-launcher-error.log'), `[${new Date().toISOString()}] ${message}\n`); }
    } catch { /* Never hide the original startup error. */ }
    process.exitCode = 1;
  }
}
