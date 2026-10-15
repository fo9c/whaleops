const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");

function runtimeEnvironment({ packaged, dataDirectory, databaseName = 'whaleops.db', databaseOpenMode = 'default', browserExecutable, port = 0, requireAppLicense = true, fileOriginToken }) {
  if (!['whaleops.db', 'yingyan.db'].includes(databaseName)) throw new Error('不支持的数据文件名称');
  if (!['default', 'existing', 'create'].includes(databaseOpenMode)) throw new Error('无效的数据库打开方式');
  const env = { ...process.env };
  // An installed app must not inherit another checkout's paths, seed keys or
  // Node hooks. OS proxy settings and certificate configuration stay intact.
  if (packaged) {
    for (const key of Object.keys(env)) {
      if (/^(YINGYAN_|ELECTRON_)/.test(key) || ["NODE_PATH", "NODE_OPTIONS"].includes(key)) delete env[key];
    }
    env.NODE_ENV = "production";
    // The packaged desktop build must always present the software activation
    // gate on a clean data directory; never inherit a development override.
    env.YINGYAN_REQUIRE_APP_LICENSE = requireAppLicense ? "1" : "0";
  }
  // The main process injects this per-instance capability into requests from
  // the trusted file frame; it is never exposed to renderer JS or persisted.
  env.YINGYAN_ALLOW_FILE_ORIGIN = fileOriginToken ? "1" : "0";
  if (fileOriginToken) env.YINGYAN_FILE_ORIGIN_TOKEN = fileOriginToken;
  else delete env.YINGYAN_FILE_ORIGIN_TOKEN;
  return {
    ...env,
    ELECTRON_RUN_AS_NODE: "1",
    YINGYAN_API_HOST: "127.0.0.1",
    YINGYAN_API_PORT: String(port),
    YINGYAN_DATA_DIR: dataDirectory,
    YINGYAN_DATABASE_FILENAME: databaseName,
    YINGYAN_DATABASE_OPEN_MODE: databaseOpenMode,
    ...(browserExecutable ? { YINGYAN_BROWSER_EXECUTABLE: browserExecutable } : {}),
  };
}

function healthCheck(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(`${url}/api/health`, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("error", reject);
      response.on("end", () => {
        try {
          if (response.statusCode !== 200 || JSON.parse(body).ok !== true) throw new Error("内置服务健康检查失败");
          resolve();
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(3000, () => request.destroy(new Error("内置服务健康检查超时")));
    request.on("error", reject);
  });
}

async function launchLocalApi({ executable, serverPath, dataDirectory, databaseName = 'whaleops.db', databaseOpenMode = 'default', logDirectory = dataDirectory, browserExecutable, packaged = false, port = 0, timeoutMs = 30000, requireAppLicense = true, fileOriginToken }) {
  if (!fs.existsSync(serverPath)) throw new Error("程序中的本地服务文件缺失，请重新下载完整程序");
  if (browserExecutable && !fs.existsSync(browserExecutable)) throw new Error("程序中的采集浏览器缺失，请重新下载完整程序");
  if (databaseOpenMode !== 'existing') fs.mkdirSync(dataDirectory, { recursive: true });
  fs.mkdirSync(logDirectory, { recursive: true });
  const logPath = path.join(logDirectory, "desktop-api.log");
  if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) fs.renameSync(logPath, `${logPath}.previous`);
  const log = fs.createWriteStream(logPath, { flags: "a" });
  // An unwritable diagnostics file must not turn a child-process error into
  // an unhandled stream error in the desktop shell.
  log.on("error", () => {});
  log.write(`\n[${new Date().toISOString()}] Starting bundled API\n`);
  const child = spawn(executable, [serverPath], {
    cwd: dataDirectory,
    env: runtimeEnvironment({ packaged, dataDirectory, databaseName, databaseOpenMode, browserExecutable, port, requireAppLicense, fileOriginToken }),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let diagnostic = "";
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.stderr.on("data", (chunk) => { diagnostic = (diagnostic + chunk).slice(-5000); });
  child.once("close", () => log.end());
  let stopping;
  const stop = () => {
    if (stopping) return stopping;
    stopping = new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const timer = setTimeout(() => { child.kill(); resolve(); }, 7000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      if (child.connected) child.disconnect();
      else child.kill();
    });
    return stopping;
  };
  try {
    const url = await new Promise((resolve, reject) => {
      let output = "";
      let settled = false;
      const finish = (error, address) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        child.stdout.off("data", onOutput);
        child.off("error", onError);
        child.off("exit", onExit);
        if (error) reject(error); else resolve(address);
      };
      const onError = (error) => finish(error);
      const onExit = (code) => finish(new Error(`内置服务启动退出（${code ?? "unknown"}）`));
      const onOutput = (chunk) => {
        output = (output + chunk).slice(-8192);
        const match = /YINGYAN_API_READY (http:\/\/127\.0\.0\.1:(\d+))\r?\n/.exec(output);
        if (match && Number(match[2]) > 0) finish(null, match[1]);
      };
      const timeout = setTimeout(() => finish(new Error("内置服务启动超时")), timeoutMs);
      child.stdout.on("data", onOutput);
      child.once("error", onError);
      child.once("exit", onExit);
    });
    await healthCheck(url);
    return { url, child, stop, logPath };
  } catch (error) {
    await stop();
    const details = diagnostic.replace(/(?:sk-[\w.\-]+|Bearer\s+\S+)/gi, "[redacted]").trim();
    throw new Error(`${error.message}${details ? `\n\n${details}` : ""}\n\n日志：${logPath}`);
  }
}

module.exports = { launchLocalApi, runtimeEnvironment };
