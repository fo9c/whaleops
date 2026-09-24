import { spawn } from "node:child_process";
import electronExecutable from "electron";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stageName = process.env.ELECTRON_SMOKE_STAGE_NAME || "desktop-stage";
if (!/^desktop-stage(?:-[a-z0-9-]+)?$/.test(stageName)) {
  throw new Error("ELECTRON_SMOKE_STAGE_NAME must be desktop-stage or a desktop-stage-* name");
}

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

// Exercise the staged artifact outside this checkout: no accidental fallback
// to development node_modules and no writes to the user's real desktop data.
const isolated = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-desktop-ui-"));
const stage = path.join(root, "release", stageName);
fs.cpSync(path.join(stage, "app"), path.join(isolated, "app"), { recursive: true });
fs.cpSync(path.join(stage, "runtime"), path.join(isolated, "runtime"), { recursive: true });
const smokeAppDataDirectory = path.join(isolated, "app-data");
fs.mkdirSync(smokeAppDataDirectory, { recursive: true });

const smokeEnvironment = {
  ...process.env,
  ELECTRON_SMOKE: "1",
  ELECTRON_SMOKE_DATA_DIR: path.join(isolated, "user-data"),
  ELECTRON_SMOKE_APP_DATA_DIR: smokeAppDataDirectory,
  ELECTRON_SMOKE_RUNTIME_DIR: path.join(isolated, "runtime"),
  ELECTRON_SMOKE_REPORT_DIR: process.env.ELECTRON_SMOKE_REPORT_DIR || path.join(root, "qa", "desktop-0.2.1"),
  // A clean staged data directory is expected to stop at the software
  // activation gate. Callers that seed an activated database can explicitly
  // set this to 0 and exercise the workspace login path instead.
  ELECTRON_SMOKE_EXPECT_ACTIVATION: process.env.ELECTRON_SMOKE_EXPECT_ACTIVATION || "1",
  ELECTRON_API_EXTERNAL: "0",
  ELECTRON_RENDERER_URL: "",
};

const child = spawn(electronExecutable, [path.join(isolated, "app")], {
  cwd: isolated,
  stdio: "inherit",
  env: smokeEnvironment,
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
