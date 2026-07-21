import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeExecutable = process.execPath;
const viteExecutable = path.join(root, "node_modules", "vite", "bin", "vite.js");
const lanMode = process.argv.includes("--lan");
const uiHost = lanMode ? "0.0.0.0" : "127.0.0.1";

const api = spawn(nodeExecutable, ["--watch", path.join(root, "server", "index.mjs")], {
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
  api.kill();
  vite.kill();
  process.exit(code);
}

api.on("exit", (code) => code && stop(code));
vite.on("exit", (code) => stop(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
