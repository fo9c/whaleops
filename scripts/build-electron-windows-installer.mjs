import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await import("../package.json", { with: { type: "json" } }).then((module) => JSON.stringify(module.default)));
const suffix = packageJson.version.replace(/[^0-9A-Za-z-]+/g, "-");
const stageName = `desktop-stage-win-electron-nsis-${suffix}`;
const outputName = `win-electron-nsis-${suffix}`;
const env = {
  ...process.env,
  WHALE_WIN_ELECTRON_STAGE_NAME: stageName,
  WHALE_WIN_ELECTRON_OUTPUT_DIR: outputName,
};

async function runStep(command, args, options = {}) {
  process.stdout.write(`\n> ${command} ${args.join(" ")}\n`);
  const result = await run(command, args, { cwd: root, env, maxBuffer: 20 * 1024 * 1024, ...options });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

await runStep(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"]);
await runStep(process.execPath, ["scripts/prepare-desktop-build.mjs", "--stage-name", stageName, "--target", "win32-x64"]);
const electronBuilder = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "electron-builder.cmd" : "electron-builder");
await runStep(electronBuilder, ["--win", "nsis", "--x64", "--config", "electron-builder.win-electron-nsis.cjs", "--publish", "never"]);
process.stdout.write(`\nElectron Windows NSIS installer ready in release/${outputName}/\n`);
