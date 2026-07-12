import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeExecutable = process.execPath;
const viteExecutable = path.join(root, "node_modules", "vite", "bin", "vite.js");
const electronExecutable = path.join(root, "node_modules", "electron", "dist", "electron.exe");
const rendererUrl = "http://127.0.0.1:5175";

const vite = spawn(nodeExecutable, [viteExecutable, "--host", "127.0.0.1", "--port", "5175", "--strictPort"], {
  cwd: root,
  stdio: "inherit",
});

async function waitForRenderer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(rendererUrl);
      if (response.ok) return;
    } catch {
      // The local renderer is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Electron renderer did not start in time.");
}

let electron;

try {
  await waitForRenderer();
  electron = spawn(electronExecutable, [root], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RENDERER_URL: rendererUrl },
  });
  electron.on("exit", (code) => {
    vite.kill();
    process.exit(code ?? 0);
  });
} catch (error) {
  vite.kill();
  throw error;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    electron?.kill();
    vite.kill();
    process.exit(0);
  });
}
