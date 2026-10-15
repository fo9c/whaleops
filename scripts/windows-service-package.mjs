import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Official Node.js release metadata, checked 2026-09-22. Changing the version
// requires reviewing both hashes from this exact HTTPS release endpoint.
export const NODE_RUNTIME = Object.freeze({
  version: '22.23.2',
  sourceUrl: 'https://nodejs.org/download/release/v22.23.2/node-v22.23.2-win-x64.zip',
  checksumsUrl: 'https://nodejs.org/download/release/v22.23.2/SHASUMS256.txt',
  archiveSha256: '1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97',
  executableSha256: '0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4',
});
export const LAUNCHER_FILES = ['windows-service-launcher.mjs', 'windows-service-paths.mjs', 'desktop-data.cjs', 'desktop-data-recovery.mjs'];
export const MANIFEST_NAME = 'service-manifest.json';
const SOURCE_INPUTS = ['package.json', 'package-lock.json', 'index.html', 'vite.config.mjs', 'src', 'public', 'server', 'shared', 'electron', 'scripts', 'build-assets/icon.ico'];
const ROOT_FILES = new Set(['node.exe', 'launcher.mjs', 'windows-service-paths.mjs', 'desktop-data.cjs', 'desktop-data-recovery.mjs', 'start-whaleops.cmd', 'start-whaleops.vbs', 'README.txt', MANIFEST_NAME, 'Whaleops.exe']);
const SENSITIVE_NAME = /(?:^|\/)(?:\.env(?:\..*)?|\.git|data|\.data|provider-seed\.json|credentials(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|[^/]*\.(?:sqlite|sqlite3|db|pem|key|p12|pfx)(?:-wal|-shm)?)(?:\/|$)/i;
const SECRET_TEXT = /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|\b(?:sk-[a-zA-Z0-9_-]{24,}|AKIA[A-Z0-9]{16})\b/;
export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function assertChecksum(file, expected) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Expected regular file: ${file}`);
  if (await sha256(file) !== expected) throw new Error(`SHA-256 mismatch: ${file}; preserved for inspection`);
}
export async function inventory(directory, { exclude = [] } = {}) {
  const result = {};
  async function visit(relative) {
    if (exclude.includes(relative)) return;
    const current = path.join(directory, relative);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Symlink is not allowed: ${current}`);
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(current)).sort()) await visit(relative ? `${relative}/${name}` : name);
    } else if (stat.isFile()) result[relative] = { size: stat.size, sha256: await sha256(current) };
    else throw new Error(`Non-regular package entry: ${current}`);
  }
  await visit('');
  return result;
}
export function assertInventory(actual, expected, label) {
  if (JSON.stringify(Object.keys(actual).sort()) !== JSON.stringify(Object.keys(expected || {}).sort())) throw new Error(`${label}: file list differs; rebuild the stage`);
  for (const file of Object.keys(actual)) {
    if (actual[file].sha256 !== expected[file].sha256 || actual[file].size !== expected[file].size) throw new Error(`${label}: checksum differs for ${file}; rebuild the stage`);
  }
}
export async function sourceInventory(root) {
  const result = {};
  for (const relative of SOURCE_INPUTS) {
    const file = path.join(root, relative);
    const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!stat) continue;
    if (stat.isSymbolicLink()) throw new Error(`Source input cannot be symlink: ${relative}`);
    if (stat.isDirectory()) {
      const entries = await inventory(file);
      for (const [name, digest] of Object.entries(entries)) result[`${relative}/${name}`] = digest;
    } else result[relative] = { size: stat.size, sha256: await sha256(file) };
  }
  if (!result['package.json'] || !result['package-lock.json']) throw new Error('Missing source package or lockfile');
  return result;
}
export async function scanPayload(payload, files) {
  for (const relative of Object.keys(files)) {
    const top = relative.split('/')[0];
    if (!['runtime', 'web', 'browser'].includes(top) && !ROOT_FILES.has(relative)) throw new Error(`Unexpected package file: ${relative}`);
    if (SENSITIVE_NAME.test(relative)) throw new Error(`Sensitive/runtime-data file forbidden in package: ${relative}`);
    if (top === 'runtime' && !/^runtime\/(?:server\/|shared\/|node_modules\/|package\.json$|runtime-manifest\.json$)/.test(relative)) throw new Error(`Unexpected runtime file: ${relative}`);
    if (/\.(?:[cm]?js|json|html|css|txt)$/i.test(relative)) {
      if (SECRET_TEXT.test(await fs.readFile(path.join(payload, relative), 'utf8'))) throw new Error(`Private credential pattern detected in ${relative}`);
    }
  }
  const runtimeManifest = JSON.parse(await fs.readFile(path.join(payload, 'runtime/runtime-manifest.json'), 'utf8'));
  if (runtimeManifest.target !== 'win32-x64' || runtimeManifest.bundledBrowser !== true) throw new Error('Runtime manifest must require bundled Windows browser');
  const packages = runtimeManifest.packages;
  if (!Array.isArray(packages) || !packages.length) throw new Error('Missing runtime dependency closure');
  const locations = new Map();
  for (const pkg of packages) {
    if (!/^(?:node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:\/node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)*$/i.test(pkg.path)) throw new Error('Invalid runtime dependency path');
    if (locations.has(pkg.path)) throw new Error(`Duplicate runtime package: ${pkg.path}`);
    const metadata = JSON.parse(await fs.readFile(path.join(payload, 'runtime', pkg.path, 'package.json'), 'utf8'));
    if (metadata.name !== pkg.name || metadata.version !== pkg.version) throw new Error(`Runtime dependency identity mismatch: ${pkg.path}`);
    locations.set(pkg.path, metadata);
  }
  function resolvePackage(name, from) {
    for (let dir = from; ; dir = path.posix.dirname(dir)) {
      const target = `${dir && dir !== '.' ? `${dir}/` : ''}node_modules/${name}`;
      if (locations.has(target)) return target;
      if (!dir || dir === '.') return null;
    }
  }
  const visited = new Set();
  function visit(location) {
    if (!location) throw new Error('Missing required runtime dependency');
    if (visited.has(location)) return;
    visited.add(location);
    const meta = locations.get(location);
    const dependencies = { ...meta.dependencies, ...meta.optionalDependencies, ...meta.peerDependencies };
    for (const name of Object.keys(dependencies)) {
      const resolved = resolvePackage(name, location);
      const optional = Object.hasOwn(meta.optionalDependencies || {}, name) || meta.peerDependenciesMeta?.[name]?.optional === true;
      if (!resolved && optional) continue;
      if (!resolved) throw new Error(`Missing runtime dependency ${name} required by ${meta.name}`);
      visit(resolved);
    }
  }
  visit(resolvePackage('puppeteer-core', '')); visit(resolvePackage('ws', ''));
  if (visited.size !== locations.size) throw new Error('Runtime contains packages outside the API dependency closure');
  for (const relative of Object.keys(files).filter(name => name.startsWith('runtime/node_modules/'))) {
    const directory = relative.replace(/\/[^/]+$/, '');
    const boundary = relative.lastIndexOf('/node_modules/');
    const packagePrefix = relative.slice(0, boundary + '/node_modules/'.length);
    const remaining = relative.slice(packagePrefix.length).split('/');
    const packageName = remaining[0].startsWith('@') ? remaining.slice(0, 2).join('/') : remaining[0];
    if (!locations.has(`${packagePrefix}${packageName}`.slice('runtime/'.length)) || directory === 'runtime/node_modules') throw new Error(`Undeclared runtime package file: ${relative}`);
  }
  for (const required of ['web/index.html', 'runtime/server/index.mjs', 'browser/chrome.exe', 'node.exe', 'launcher.mjs', 'windows-service-paths.mjs', 'desktop-data.cjs', 'desktop-data-recovery.mjs']) {
    if (!files[required]) throw new Error(`Missing package file: ${required}`);
  }
  for (const [source, destination] of LAUNCHER_FILES.map(name => [name, name === 'windows-service-launcher.mjs' ? 'launcher.mjs' : name])) {
    const text = await fs.readFile(path.join(payload, destination), 'utf8');
    for (const [, specifier] of text.matchAll(/(?:from\s*|import\s*(?:\(\s*)?)\s*['"]([^'"]+)['"]/g)) {
      if (!specifier.startsWith('node:') && !LAUNCHER_FILES.includes(specifier.replace(/^\.\//, ''))) throw new Error(`Launcher import is not in payload allowlist: ${source} -> ${specifier}`);
    }
    for (const [, specifier] of text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (!specifier.startsWith('node:') && !LAUNCHER_FILES.includes(specifier.replace(/^\.\//, ''))) throw new Error(`Launcher require is not in payload allowlist: ${source} -> ${specifier}`);
    }
  }
  return runtimeManifest;
}
export async function writeServiceManifest(payload, root, { sourceFiles, browser, generatedLauncher = false } = {}) {
  const files = await inventory(payload, { exclude: [MANIFEST_NAME] });
  await scanPayload(payload, files);
  if (generatedLauncher !== Boolean(files['Whaleops.exe'])) throw new Error('Generated launcher state does not match payload');
  const currentSources = await sourceInventory(root);
  if (sourceFiles) assertInventory(currentSources, sourceFiles, 'Source changed during package preparation');
  const manifest = { schema: 1, target: 'win32-x64-browser-service', createdAt: new Date().toISOString(), node: NODE_RUNTIME, browser, generatedLauncher, sourceFiles: currentSources, files };
  await fs.writeFile(path.join(payload, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
export async function verifyServicePackage(payload, root) {
  const manifest = JSON.parse(await fs.readFile(path.join(payload, MANIFEST_NAME), 'utf8'));
  if (manifest.schema !== 1 || manifest.target !== 'win32-x64-browser-service') throw new Error('Missing or unsupported service package manifest; rebuild the stage');
  assertInventory(await sourceInventory(root), manifest.sourceFiles, 'Package source provenance');
  const files = await inventory(payload, { exclude: [MANIFEST_NAME] });
  assertInventory(files, manifest.files, 'Service package integrity');
  if (manifest.generatedLauncher !== Boolean(files['Whaleops.exe'])) throw new Error('Generated launcher state does not match manifest');
  const runtime = await scanPayload(payload, files);
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  for (const pkg of runtime.packages) {
    const locked = lock.packages?.[pkg.path];
    if (!locked || locked.version !== pkg.version) throw new Error(`Runtime dependency differs from source lockfile: ${pkg.path}`);
  }
  if (JSON.stringify(manifest.node) !== JSON.stringify(NODE_RUNTIME)) throw new Error('Node runtime pin differs; rebuild the stage');
  await assertChecksum(path.join(payload, 'node.exe'), NODE_RUNTIME.executableSha256);
  const browserInfo = JSON.parse(await fs.readFile(path.join(root, 'release/desktop-browser/browser-build-info.json'), 'utf8'));
  if (JSON.stringify(manifest.browser) !== JSON.stringify(browserInfo)) throw new Error('Browser pin differs; rebuild the stage');
  assertInventory(await inventory(path.join(payload, 'browser')), await inventory(path.join(root, 'release/desktop-browser/chrome-win64')), 'Bundled browser');
  assertInventory(await inventory(path.join(payload, 'web')), await inventory(path.join(root, 'dist/client')), 'Bundled web build');
  for (const directory of ['server', 'shared']) assertInventory(await inventory(path.join(payload, 'runtime', directory)), await inventory(path.join(root, directory)), `Bundled ${directory}`);
  for (const name of LAUNCHER_FILES) await assertChecksum(path.join(payload, name === 'windows-service-launcher.mjs' ? 'launcher.mjs' : name), await sha256(path.join(root, name === 'desktop-data.cjs' ? 'electron' : 'scripts', name)));
  return manifest;
}
