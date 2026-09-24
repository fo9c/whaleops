import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Desktop packaging uses this generated application directory, never the
// development package.json. Only the API's runtime dependency closure is copied.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulesRoot = path.join(projectRoot, "node_modules");
const browserSource = path.join(projectRoot, "release", "desktop-browser", "chrome-win64");
const argumentsList = process.argv.slice(2);
let skipBrowser = false;
let stageName = "desktop-stage";
let target = "win32-x64";
for (let index = 0; index < argumentsList.length; index += 1) {
  const argument = argumentsList[index];
  if (argument === "--skip-browser") skipBrowser = true;
  else if (argument === "--stage-name" && argumentsList[index + 1]) stageName = argumentsList[++index];
  else if (argument === "--target" && argumentsList[index + 1]) target = argumentsList[++index];
  else throw new Error(`Unknown or incomplete argument: ${argument}`);
}
if (!/^desktop-stage(?:-[a-z0-9-]+)?$/.test(stageName)) throw new Error("Stage name must be desktop-stage or a desktop-stage-* name");
if (!/^(?:win32-x64|darwin-arm64)$/.test(target)) throw new Error("Supported desktop targets are win32-x64 and darwin-arm64");
if (target === "darwin-arm64" && !skipBrowser) throw new Error("macOS staging must not include the Windows collection browser");
const stageRoot = path.join(projectRoot, "release", stageName);

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function requireDirectory(directory) {
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Expected a real directory: ${directory}`);
}

async function readPackage(directory) {
  return JSON.parse(await fs.readFile(path.join(directory, "package.json"), "utf8"));
}

function runtimeFileFilter(source, packageRoot) {
  const relative = path.relative(packageRoot, source);
  const segments = relative.split(path.sep);
  if (segments.some(segment => ["node_modules", ".git", ".github", ".husky", "test", "tests", "__tests__", "docs", "examples", "coverage"].includes(segment))) return false;
  const filename = path.basename(source);
  if (/\.(?:map|tsbuildinfo)$/.test(filename) || /\.d\.[cm]?ts$/.test(filename)) return false;
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(filename)) return false;
  if (/^(?:README|CHANGELOG|HISTORY|CONTRIBUTING)(?:\.|$)/i.test(filename)) return false;
  // Keep license/notice files and all executable JS, JSON, WASM and other
  // runtime assets. In particular, do not assume a package's src/ is unused.
  return true;
}

async function resolveDependency(name, importerDirectory, { optional = false } = {}) {
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) throw new Error(`Invalid package name: ${name}`);
  let directory = importerDirectory;
  while (inside(projectRoot, directory)) {
    const candidate = path.join(directory, "node_modules", ...name.split("/"));
    if (await exists(path.join(candidate, "package.json"))) {
      const realCandidate = await fs.realpath(candidate);
      if (!inside(modulesRoot, realCandidate)) throw new Error(`Runtime dependency resolves outside project node_modules: ${name}`);
      // Preserve the installed lookup position, including nested dependencies.
      return candidate;
    }
    if (directory === projectRoot) break;
    directory = path.dirname(directory);
  }
  if (optional) return null;
  throw new Error(`Missing runtime dependency ${name}, required by ${importerDirectory}`);
}

async function collectRuntimeDependencies() {
  const packages = new Map();
  async function visit(packageDirectory) {
    if (packages.has(packageDirectory)) return;
    const metadata = await readPackage(packageDirectory);
    const relative = path.relative(projectRoot, packageDirectory);
    if (!relative.startsWith(`node_modules${path.sep}`)) throw new Error(`Unexpected dependency path: ${relative}`);
    packages.set(packageDirectory, { name: metadata.name, version: metadata.version, path: relative.split(path.sep).join("/") });
    const dependencies = { ...metadata.dependencies, ...metadata.optionalDependencies };
    for (const name of Object.keys(dependencies).sort()) {
      const dependencyDirectory = await resolveDependency(name, packageDirectory, {
        optional: Object.hasOwn(metadata.optionalDependencies || {}, name),
      });
      if (dependencyDirectory) await visit(dependencyDirectory);
    }
    for (const name of Object.keys(metadata.peerDependencies || {}).sort()) {
      if (Object.hasOwn(dependencies, name)) continue;
      const dependencyDirectory = await resolveDependency(name, packageDirectory, {
        optional: metadata.peerDependenciesMeta?.[name]?.optional === true,
      });
      if (dependencyDirectory) await visit(dependencyDirectory);
    }
  }
  for (const name of ["puppeteer-core", "ws"]) await visit(await resolveDependency(name, projectRoot));
  return packages;
}

const applicationPackage = await readPackage(projectRoot);
for (const directory of ["electron", "dist/client", "server", "shared"]) {
  await requireDirectory(path.join(projectRoot, directory));
}
if (!skipBrowser) {
  await requireDirectory(browserSource);
  if (!await exists(path.join(browserSource, "chrome.exe"))) {
    throw new Error("Bundled Windows browser is missing chrome.exe in release/desktop-browser/chrome-win64");
  }
}
const runtimePackages = await collectRuntimeDependencies();

// Only this exact generated directory is replaceable. Refuse redirected output
// roots before removing anything, so a symlink cannot turn cleanup into a delete
// of user data or a different checkout.
await fs.mkdir(path.join(projectRoot, "release"), { recursive: true });
await requireDirectory(path.join(projectRoot, "release"));
if (await exists(stageRoot)) await requireDirectory(stageRoot);
if (stageRoot !== path.join(projectRoot, "release", stageName)) throw new Error("Unsafe desktop staging path");
await fs.rm(stageRoot, { recursive: true, force: true });
const appRoot = path.join(stageRoot, "app");
const runtimeRoot = path.join(stageRoot, "runtime");
await fs.mkdir(appRoot, { recursive: true });
await fs.mkdir(runtimeRoot, { recursive: true });

for (const directory of ["electron", "dist/client"]) {
  await fs.cp(path.join(projectRoot, directory), path.join(appRoot, directory), {
    recursive: true,
    filter: source => !source.endsWith(".map"),
  });
}
const desktopPackage = {
  name: applicationPackage.name,
  version: applicationPackage.version,
  description: applicationPackage.description,
  private: true,
  type: "module",
  main: "electron/main.cjs",
};
await fs.writeFile(path.join(appRoot, "package.json"), `${JSON.stringify(desktopPackage, null, 2)}\n`);
await fs.writeFile(path.join(runtimeRoot, "package.json"), `${JSON.stringify({ name: `${applicationPackage.name}-runtime`, version: applicationPackage.version, private: true, type: "module" }, null, 2)}\n`);

for (const directory of ["server", "shared"]) {
  await fs.cp(path.join(projectRoot, directory), path.join(runtimeRoot, directory), {
    recursive: true,
    filter: source => !source.endsWith(".map"),
  });
}
for (const [packageDirectory, metadata] of [...runtimePackages.entries()].sort((left, right) => left[1].path.localeCompare(right[1].path, "en"))) {
  await fs.cp(packageDirectory, path.join(runtimeRoot, ...metadata.path.split("/")), {
    recursive: true,
    dereference: true,
    filter: source => runtimeFileFilter(source, packageDirectory),
  });
}
if (!skipBrowser) {
  await fs.cp(browserSource, path.join(stageRoot, "browser"), { recursive: true });
}
const manifest = {
  name: applicationPackage.name,
  version: applicationPackage.version,
  target,
  bundledBrowser: !skipBrowser,
  packages: [...runtimePackages.values()].sort((left, right) => left.path.localeCompare(right.path, "en")),
};
await fs.writeFile(path.join(runtimeRoot, "runtime-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(`Desktop stage ready: ${stageRoot}\n`);
process.stdout.write(`Runtime packages: ${manifest.packages.length}; bundled browser: ${manifest.bundledBrowser ? "yes" : "no (internal verification only)"}\n`);
