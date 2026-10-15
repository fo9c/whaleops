import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { NODE_RUNTIME, LAUNCHER_FILES, assertChecksum, sourceInventory, writeServiceManifest, verifyServicePackage } from './windows-service-package.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = path.join(root, 'release');
const stage = path.join(release, 'desktop-stage');
const output = path.join(release, 'whaleops-windows-service');
const allowed = new Set(['--stage-only', '--offline']);
if (process.argv.slice(2).some(arg => !allowed.has(arg))) throw new Error('Usage: node scripts/build-windows-service.mjs [--stage-only] [--offline]');
if (process.env.WHALEOPS_NODE_VERSION && process.env.WHALEOPS_NODE_VERSION !== NODE_RUNTIME.version) throw new Error('WHALEOPS_NODE_VERSION cannot override the reviewed runtime pin');
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || new Error(`${command} failed (${result.status})`);
}
async function regularDirectory(directory) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Expected real build directory: ${directory}`);
}
await fs.mkdir(release, { recursive: true });
await regularDirectory(release);
const nodeZip = path.join(release, `node-v${NODE_RUNTIME.version}-win-x64.zip`);
if (!await fs.lstat(nodeZip).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
  if (process.argv.includes('--offline')) throw new Error(`Pinned Node cache missing: ${nodeZip}; no download attempted`);
  const temporary = `${nodeZip}.${randomUUID()}.download`;
  try {
    run('curl', ['--fail', '--location', '--retry', '2', '--connect-timeout', '20', '--max-time', '600', '--output', temporary, NODE_RUNTIME.sourceUrl]);
    await assertChecksum(temporary, NODE_RUNTIME.archiveSha256);
    await fs.rename(temporary, nodeZip);
  } finally { await fs.rm(temporary, { force: true }); }
}
await assertChecksum(nodeZip, NODE_RUNTIME.archiveSha256);
if (process.argv.includes('--offline')) {
  for (const name of ['chrome-win64.zip', 'chrome-win64/chrome.exe']) await fs.access(path.join(release, 'desktop-browser', name));
}
// This checks archive + every cached browser file, not just chrome.exe existence.
run(process.execPath, ['scripts/prepare-desktop-browser.mjs']);
const sourceFiles = await sourceInventory(root);
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build']);
run(process.execPath, ['scripts/prepare-desktop-build.mjs']);
const temporary = await fs.mkdtemp(path.join(release, 'service-stage-'));
try {
  await fs.cp(path.join(stage, 'runtime'), path.join(temporary, 'runtime'), { recursive: true });
  await fs.cp(path.join(root, 'dist/client'), path.join(temporary, 'web'), { recursive: true });
  await fs.cp(path.join(stage, 'browser'), path.join(temporary, 'browser'), { recursive: true });
  for (const name of LAUNCHER_FILES) await fs.copyFile(path.join(root, name === 'desktop-data.cjs' ? 'electron' : 'scripts', name), path.join(temporary, name === 'windows-service-launcher.mjs' ? 'launcher.mjs' : name));
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'));
  const { Open } = builderRequire('unzipper');
  const archive = await Open.file(nodeZip);
  const entries = archive.files.filter(entry => entry.path === `node-v${NODE_RUNTIME.version}-win-x64/node.exe`);
  if (entries.length !== 1 || entries[0].type === 'Directory') throw new Error('Pinned Node archive has no unique node.exe');
  await fs.writeFile(path.join(temporary, 'node.exe'), await entries[0].buffer());
  await assertChecksum(path.join(temporary, 'node.exe'), NODE_RUNTIME.executableSha256);
  await fs.writeFile(path.join(temporary, 'start-whaleops.cmd'), '@echo off\r\ncd /d "%~dp0"\r\nstart "" /b node.exe launcher.mjs\r\n');
  await fs.writeFile(path.join(temporary, 'start-whaleops.vbs'), ['Set shell = CreateObject("WScript.Shell")', 'Set fso = CreateObject("Scripting.FileSystemObject")', 'scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)', 'shell.Run """" & scriptDir & "\\start-whaleops.cmd"""", 0, False', ''].join('\r\n'));
  await fs.writeFile(path.join(temporary, 'README.txt'), '双击 Whaleops 桌面图标启动本地服务并打开浏览器。数据与安装目录分离；升级和卸载保留数据。\r\n');
  const browser = JSON.parse(await fs.readFile(path.join(release, 'desktop-browser/browser-build-info.json'), 'utf8'));
  await writeServiceManifest(temporary, root, { sourceFiles, browser });
  await verifyServicePackage(temporary, root);
  run(process.execPath, ['scripts/verify-windows-service-runtime.mjs', '--payload', temporary]);
  if (await fs.lstat(output).catch(error => { if (error.code !== 'ENOENT') throw error; })) await regularDirectory(output);
  await fs.rm(output, { recursive: true, force: true });
  await fs.rename(temporary, output);
} finally { await fs.rm(temporary, { recursive: true, force: true }); }
if (!process.argv.includes('--stage-only')) {
  // Installer is the supported delivery; ZIP remains a diagnostic package.
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'));
  const { archive } = builderRequire('app-builder-lib/out/targets/archive');
  const zipPath = path.join(release, 'whaleops-windows-service.zip');
  const temporaryZip = `${zipPath}.${randomUUID()}.tmp`;
  try {
    await archive('zip', temporaryZip, output, { compression: 'normal' });
    await fs.rename(temporaryZip, zipPath);
  } finally { await fs.rm(temporaryZip, { force: true }); }
}
console.log(`Verified Windows service stage ready: ${output}`);
