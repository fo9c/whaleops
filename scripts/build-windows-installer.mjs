import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const payload = path.join(root, 'release/whaleops-windows-service');
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw result.error || new Error(`${command} failed: ${result.status}`);
}
if (!process.argv.includes('--reuse-stage')) run(process.execPath, ['scripts/build-windows-service.mjs']);
await fs.copyFile(path.join(root, 'scripts/windows-service-launcher.mjs'), path.join(payload, 'launcher.mjs'));
await fs.cp(path.join(root, 'release/desktop-browser/chrome-win64'), path.join(payload, 'browser'), { recursive: true });
const cache = path.join(os.homedir(), 'Library/Caches/electron-builder/nsis-3.0.4.1');
const children = await fs.readdir(cache);
const nsis = process.env.NSISDIR || path.join(cache, children.find(name => name.startsWith('nsis-')) || '');
const compiler = path.join(nsis, 'mac/makensis');
const icon = `-DICON=${path.join(root, 'build-assets/icon.ico')}`;
run(compiler, [`-DOUTPUT=${payload}`, icon, 'scripts/windows-launcher.nsi'], { ...process.env, NSISDIR: nsis });
run(compiler, [`-DOUTPUT=${path.join(root, 'release')}`, `-DPAYLOAD=${payload}`, icon, 'scripts/windows-installer.nsi'], { ...process.env, NSISDIR: nsis });
