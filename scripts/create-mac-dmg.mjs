import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseRoot = path.join(projectRoot, "release");
const outputDirectoryName = process.env.WHALE_MAC_OUTPUT_DIR || "mac-arm64-current";
const dmgName = process.env.WHALE_MAC_DMG_NAME || "Jingyu-AI-0.2.1-arm64.dmg";
if (!/^mac-arm64(?:-[a-z0-9-]+)?$/.test(outputDirectoryName)) {
  throw new Error("WHALE_MAC_OUTPUT_DIR must be a mac-arm64-* directory name");
}
if (!/^Jingyu-AI-[0-9.]+-arm64(?:-[a-z0-9-]+)?\.dmg$/.test(dmgName)) {
  throw new Error("WHALE_MAC_DMG_NAME must be a versioned Jingyu-AI arm64 DMG filename");
}
const outputRoot = path.join(releaseRoot, outputDirectoryName);
const appPath = path.join(outputRoot, "mac-arm64", "whaleops.app");
const outputPath = path.join(outputRoot, dmgName);
const resourcesPath = path.join(appPath, "Contents", "Resources");
const stageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jingyu-mac-dmg-"));

async function requireDirectory(directory) {
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Expected a real build directory: ${directory}`);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
  });
}

try {
  await requireDirectory(releaseRoot);
  await requireDirectory(outputRoot);
  await requireDirectory(appPath);
  await requireDirectory(path.join(resourcesPath, "runtime"));
  if (await fs.access(path.join(resourcesPath, "browser")).then(() => true, () => false)) {
    const browserInfo = await fs.lstat(path.join(resourcesPath, "browser"));
    if (browserInfo.isDirectory() && (await fs.readdir(path.join(resourcesPath, "browser"))).length > 0) {
      throw new Error("The Mac package unexpectedly contains the Windows browser payload");
    }
  }

  await run("ditto", [appPath, path.join(stageRoot, "whaleops.app")]);
  await fs.symlink("/Applications", path.join(stageRoot, "Applications"));
  await run("hdiutil", [
    "create", "-volname", "鲸鱼 AI", "-srcfolder", stageRoot,
    "-ov", "-format", "UDZO", "-imagekey", "zlib-level=9", outputPath,
  ]);
  await run("hdiutil", ["verify", outputPath]);
  const info = await fs.stat(outputPath);
  process.stdout.write(`MAC_DMG_OK: ${outputPath} (${info.size} bytes)\n`);
} finally {
  await fs.rm(stageRoot, { recursive: true, force: true });
}
