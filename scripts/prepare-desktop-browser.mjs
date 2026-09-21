import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// This is a build-time download only. The installed application always uses
// the browser copied into its own resources; it never downloads a browser.
const VERSION = "152.0.7977.54";
const SHA256 = "91850065e6b80bba0c752e17a150fe1b9e39bba51ed705640c1273f565950dda";
const SOURCE_URL = `https://storage.googleapis.com/chrome-for-testing-public/${VERSION}/win64/chrome-win64.zip`;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseRoot = path.join(projectRoot, "release");
const browserRoot = path.join(releaseRoot, "desktop-browser");
const archivePath = path.join(browserRoot, "chrome-win64.zip");
const browserDirectory = path.join(browserRoot, "chrome-win64");
const executablePath = path.join(browserDirectory, "chrome.exe");
const require = createRequire(import.meta.url);
// Use electron-builder's existing pure-JavaScript ZIP reader on every build
// host, including Windows. No system unzip or extra 7-Zip installation needed.
const builderRequire = createRequire(require.resolve("app-builder-lib/package.json"));
const { Open } = builderRequire("unzipper");

if (process.argv.length > 2) throw new Error("prepare-desktop-browser.mjs does not accept arguments");

async function exists(file) {
  try { await fsp.lstat(file); return true; } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function ensureRealDirectory(directory) {
  if (!await exists(directory)) await fsp.mkdir(directory);
  const stat = await fsp.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Expected a real build directory: ${directory}`);
}

async function streamHash(stream) {
  const hash = createHash("sha256");
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("hex");
}

async function assertArchive(file) {
  const stat = await fsp.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Expected a regular archive file: ${file}`);
  const actual = await streamHash(fs.createReadStream(file));
  if (actual !== SHA256) {
    throw new Error(`Chrome archive SHA-256 mismatch. Expected ${SHA256}, received ${actual}. The existing file was preserved: ${file}`);
  }
}

function download(file) {
  return new Promise((resolve, reject) => {
    // curl honors the builder's standard proxy environment variables, unlike
    // older Node fetch implementations. Arguments are passed without a shell.
    const child = spawn("curl", [
      "--fail", "--location", "--retry", "2", "--connect-timeout", "20",
      "--max-time", "600", "--output", file, SOURCE_URL,
    ], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
    child.once("error", error => reject(new Error(`Unable to download the build-time browser with curl: ${error.message}`)));
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Browser download failed (${signal || code})`));
    });
  });
}

function checkedEntryPath(entry) {
  const value = entry.path.replace(/\\/g, "/");
  if (!value.startsWith("chrome-win64/") || value.includes("\0") || path.posix.isAbsolute(value)
    || value.split("/").some(segment => segment === ".." || segment.includes(":"))) {
    throw new Error(`Unexpected path in browser archive: ${entry.path}`);
  }
  return value;
}

async function validateBrowser(directory, entries) {
  const expected = new Map(entries.filter(entry => entry.type !== "Directory")
    .map(entry => [checkedEntryPath(entry).slice("chrome-win64/".length), entry]));
  async function inspect(relative = "") {
    const current = path.join(directory, relative);
    const stat = await fsp.lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Unexpected browser symlink: ${current}`);
    if (stat.isDirectory()) {
      for (const name of await fsp.readdir(current)) await inspect(path.join(relative, name));
      return;
    }
    const entry = expected.get(relative.split(path.sep).join("/"));
    if (!stat.isFile() || !entry || stat.size !== entry.uncompressedSize) {
      throw new Error(`Browser cache differs from the pinned archive; existing files were preserved: ${current}`);
    }
    const [fileHash, archiveHash] = await Promise.all([
      streamHash(fs.createReadStream(current)), streamHash(entry.stream()),
    ]);
    if (fileHash !== archiveHash) throw new Error(`Browser file checksum mismatch; existing files were preserved: ${current}`);
    expected.delete(relative.split(path.sep).join("/"));
  }
  await inspect();
  if (expected.size) throw new Error(`Browser cache is incomplete; missing ${[...expected.keys()].slice(0, 5).join(", ")}`);
}

await ensureRealDirectory(releaseRoot);
await ensureRealDirectory(browserRoot);
if (!await exists(archivePath)) {
  const temporaryArchive = path.join(browserRoot, `chrome-win64.${randomUUID()}.download`);
  try {
    process.stdout.write(`Downloading pinned Windows browser ${VERSION} for packaging\n`);
    await download(temporaryArchive);
    await assertArchive(temporaryArchive);
    // Do not overwrite a cache another build may have finished meanwhile.
    if (!await exists(archivePath)) await fsp.rename(temporaryArchive, archivePath);
  } finally {
    await fsp.rm(temporaryArchive, { force: true });
  }
}
await assertArchive(archivePath);
const archive = await Open.file(archivePath);
for (const entry of archive.files) checkedEntryPath(entry);
if (!archive.files.some(entry => entry.path === "chrome-win64/chrome.exe")) throw new Error("Pinned browser archive is missing chrome.exe");

if (!await exists(browserDirectory)) {
  const temporaryDirectory = await fsp.mkdtemp(path.join(browserRoot, "browser-extract-"));
  try {
    await archive.extract({ path: temporaryDirectory, concurrency: 4 });
    await validateBrowser(path.join(temporaryDirectory, "chrome-win64"), archive.files);
    await fsp.rename(path.join(temporaryDirectory, "chrome-win64"), browserDirectory);
  } finally {
    // Only the fresh temporary extraction directory owned by this invocation.
    await fsp.rm(temporaryDirectory, { recursive: true, force: true });
  }
} else {
  await validateBrowser(browserDirectory, archive.files);
}
const executable = await fsp.open(executablePath, "r");
try {
  const signature = Buffer.alloc(2);
  await executable.read(signature, 0, 2, 0);
  if (signature.toString("ascii") !== "MZ") throw new Error("Bundled chrome.exe is not a Windows executable");
} finally { await executable.close(); }

await fsp.writeFile(path.join(browserRoot, "browser-build-info.json"), `${JSON.stringify({
  name: "Chrome for Testing", version: VERSION, platform: "win64", sourceUrl: SOURCE_URL,
  sha256: SHA256, archive: "chrome-win64.zip", executable: "chrome-win64/chrome.exe",
}, null, 2)}\n`);
process.stdout.write(`Verified bundled Windows Chrome ${VERSION}: ${executablePath}\n`);
