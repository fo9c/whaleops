import { spawn } from "node:child_process";
import electronExecutable from "electron";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeExecutable = process.execPath;
const viteExecutable = path.join(root, "node_modules", "vite", "bin", "vite.js");
const rendererUrl = "http://127.0.0.1:5175";
const apiPort = process.env.YINGYAN_API_PORT || "8234";
if (!/^\d+$/.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535) {
  throw new Error("YINGYAN_API_PORT must be an available local port between 1 and 65535.");
}
const apiUrl = `http://127.0.0.1:${apiPort}`;
const reuseApi = await fetch(`${apiUrl}/api/health`, { signal: AbortSignal.timeout(2000) })
  .then(response => response.ok).catch(() => false);
if (reuseApi) console.log(`复用本机 ${apiPort} 后端；仅启动 Electron 前端预览，不另开数据库服务。`);

const api = reuseApi ? null : spawn(nodeExecutable, [path.join(root, "server", "index.mjs")], {
  cwd: root,
  env: { ...process.env, YINGYAN_API_HOST: "127.0.0.1", YINGYAN_API_PORT: apiPort },
  stdio: "inherit",
});

const vite = spawn(nodeExecutable, [viteExecutable, "--host", "127.0.0.1", "--port", "5175", "--strictPort"], {
  cwd: root,
  env: { ...process.env, YINGYAN_API_PORT: apiPort },
  stdio: "inherit",
});

let electron;
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  electron?.kill();
  vite.kill();
  api?.kill();
  process.exit(code);
}

for (const [label, child] of [["本地服务", api], ["前端预览", vite]]) {
  child?.on("error", error => {
    console.error(`${label}启动失败：${error.message}`);
    stop(1);
  });
  child?.on("exit", code => { if (!stopping) stop(code || 1); });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));

async function waitForUrl(url, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      // The process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`${label}启动超时。`);
}

try {
  await Promise.all([
    waitForUrl(`${apiUrl}/api/health`, "本地服务"),
    waitForUrl(rendererUrl, "前端预览"),
  ]);
  electron = spawn(electronExecutable, [root], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      ELECTRON_RENDERER_URL: rendererUrl,
      ELECTRON_API_EXTERNAL: "1",
      YINGYAN_API_URL: apiUrl,
    },
  });
  electron.on("error", error => {
    console.error(`Electron 启动失败：${error.message}`);
    stop(1);
  });
  electron.on("exit", (code) => stop(code ?? 0));
} catch (error) {
  console.error(error.message || error);
  stop(1);
}
