import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { writeServiceManifest, verifyServicePackage, sha256 } from './windows-service-package.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const payload = path.join(root, 'release/whaleops-windows-service');
if (process.argv.slice(2).some(arg => arg !== '--reuse-stage')) throw new Error('Usage: node scripts/build-windows-installer.mjs [--reuse-stage]');
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || new Error(`${command} failed: ${result.status}`);
}
if (!process.argv.includes('--reuse-stage')) run(process.execPath, ['scripts/build-windows-service.mjs', '--stage-only']);
// Never copy current launchers into an old stage. Refuse changed sources,
// altered files, undeclared dependencies or missing pins before compiling.
run(process.execPath, ['scripts/verify-windows-service.mjs', '--payload', payload]);
run(process.execPath, ['scripts/verify-windows-service-runtime.mjs', '--payload', payload]);
const manifest = await verifyServicePackage(payload, root);
let nsis = process.env.NSISDIR;
if (!nsis) {
  const cache = path.join(os.homedir(), 'Library/Caches/electron-builder/nsis-3.0.4.1');
  const children = await fs.readdir(cache);
  const directory = children.find(name => name.startsWith('nsis-'));
  if (!directory) throw new Error('NSIS compiler not found; set NSISDIR explicitly');
  nsis = path.join(cache, directory);
}
const compiler = path.join(nsis, process.platform === 'win32' ? 'Bin/makensis.exe' : process.platform === 'darwin' ? 'mac/makensis' : 'linux/makensis');
const icon = `-DICON=${path.join(root, 'build-assets/icon.ico')}`;
run(compiler, [`-DOUTPUT=${payload}`, icon, 'scripts/windows-launcher.nsi'], { ...process.env, NSISDIR: nsis });
await writeServiceManifest(payload, root, { sourceFiles: manifest.sourceFiles, browser: manifest.browser, generatedLauncher: true });
await verifyServicePackage(payload, root);
run(compiler, [`-DOUTPUT=${path.join(root, 'release')}`, `-DPAYLOAD=${payload}`, icon, 'scripts/windows-installer.nsi'], { ...process.env, NSISDIR: nsis });

const installer = path.join(root, 'release/Whaleops-Setup.exe');
await fs.writeFile(`${installer}.sha256`, `${await sha256(installer)}  Whaleops-Setup.exe\n`);
console.log(`Installer and SHA-256 sidecar ready: ${installer}`);
