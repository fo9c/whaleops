import { spawn } from "node:child_process";
import electronExecutable from "electron";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (process.platform === "darwin" && process.env.ELECTRON_FORCE_GUI_SMOKE !== "1") {
  const requiredFiles = [
    "electron/main.cjs",
    "electron/preload.cjs",
    "dist/client/index.html",
    "dist/server/index.js",
  ];
  const missing = requiredFiles.filter((file) => !fs.existsSync(path.join(root, file)));
  if (missing.length) {
    process.stderr.write(`ELECTRON_PREFLIGHT_FAILED missing: ${missing.join(", ")}\n`);
    process.exit(1);
  }
  process.stdout.write("ELECTRON_PREFLIGHT_OK macOS GUI launch skipped; set ELECTRON_FORCE_GUI_SMOKE=1 to opt in.\n");
  process.exit(0);
}

const child = spawn(electronExecutable, [root], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    ELECTRON_SMOKE: "1",
    YINGYAN_API_PORT: "8788",
    YINGYAN_API_URL: "http://127.0.0.1:8788",
  },
});

const timeout = setTimeout(() => {
  child.kill();
  process.stderr.write("Electron smoke test timed out.\n");
  process.exit(1);
}, 30000);

child.on("exit", (code) => {
  clearTimeout(timeout);
  process.exit(code ?? 1);
});
