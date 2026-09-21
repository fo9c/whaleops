const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { listPackage } = require("@electron/asar");

module.exports = async ({ appOutDir, electronPlatformName }) => {
  const resources = path.join(appOutDir, "resources");
  if (electronPlatformName !== "win32") return;
  const entries = listPackage(path.join(resources, "app.asar"));
  const unexpected = entries.filter(entry => !/^\/(?:dist(?:\/|$)|electron(?:\/|$)|package\.json$)/.test(entry));
  if (unexpected.length) throw new Error(`Desktop archive contains unexpected build inputs: ${unexpected.slice(0, 8).join(", ")}`);
  const runtime = path.join(resources, "runtime");
  const manifest = JSON.parse(fs.readFileSync(path.join(runtime, "runtime-manifest.json"), "utf8"));
  if (!manifest.bundledBrowser) throw new Error("Desktop archive must include its collection browser");
  if (!fs.existsSync(path.join(resources, "browser", "chrome.exe"))) throw new Error("Missing bundled Windows browser");
  for (const entry of manifest.packages) {
    if (!fs.existsSync(path.join(runtime, entry.path, "package.json"))) throw new Error(`Missing runtime package ${entry.name}`);
  }
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const location = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Desktop runtime must not depend on external symlinks");
    return entry.isDirectory() ? walk(location) : [location];
  });
  const forbidden = walk(runtime).filter(file => /(?:^|[\\/])(?:\.env[^\\/]*|provider-seed\.json|yingyan\.db(?:-wal|-shm)?|\.data|\.git)(?:[\\/]|$)/.test(file));
  if (forbidden.length) throw new Error("Personal configuration or runtime data found in desktop artifact");
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "verify-desktop-runtime.mjs"), "--resources", resources], { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`Packaged runtime verification failed (${code})`)));
  });
  process.stdout.write(`DESKTOP_PACKAGE_OK: renderer-only ASAR, ${manifest.packages.length} runtime packages, bundled Windows browser, isolated artifact checks passed.\n`);
};
