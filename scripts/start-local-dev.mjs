import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { localPreviewApiPort } from "./local-preview-api.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeExecutable = process.execPath;
const viteExecutable = path.join(root, "node_modules", "vite", "bin", "vite.js");
const lanMode = process.argv.includes("--lan");
const uiHost = lanMode ? "0.0.0.0" : "127.0.0.1";

// Keep the API process un-watched by default. Node's native recursive watcher can
// exhaust the macOS per-process file-descriptor limit in this media-heavy
// workspace before Vite has a chance to start. Renderer hot reload remains
// available through Vite; opt back into API watching explicitly when needed.
const apiArgs = process.env.YINGYAN_API_WATCH === "1"
  ? ["--watch", path.join(root, "server", "index.mjs")]
  : [path.join(root, "server", "index.mjs")];

const apiPort = localPreviewApiPort();
const reuseApi = await fetch(`http://127.0.0.1:${apiPort}/api/health`, { signal: AbortSignal.timeout(2000) })
  .then(response => response.ok).catch(() => false);
if (reuseApi) console.log(`复用本机 ${apiPort} 后端；仅启动前端预览，不另开数据库服务。`);
const api = reuseApi ? null : spawn(nodeExecutable, apiArgs, {
  cwd: root,
  env: {
    ...process.env,
    YINGYAN_ALLOW_SYNTHETIC_DNS: process.env.YINGYAN_ALLOW_SYNTHETIC_DNS || "1",
    ...(lanMode ? { YINGYAN_TRUST_PROXY: "1" } : {}),
  },
  stdio: "inherit",
});
const vite = spawn(nodeExecutable, [viteExecutable, "--host", uiHost, "--port", "5174", "--strictPort"], {
  cwd: root,
  stdio: "inherit",
});

function stop(code = 0) {
  api?.kill();
  vite.kill();
  process.exit(code);
}

api?.on("exit", (code) => code && stop(code));
vite.on("exit", (code) => stop(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
