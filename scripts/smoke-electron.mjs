import { spawn } from "node:child_process";
import electronExecutable from "electron";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
