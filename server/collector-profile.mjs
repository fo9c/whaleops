import fs from 'node:fs';
import path from 'node:path';

export const SHARED_COLLECTOR_OWNER = 'workspace';
export const COLLECTOR_CACHE_ARGS = ['--disk-cache-size=33554432', '--media-cache-size=16777216'];
const CACHE_PATHS = ['Default/Cache', 'Default/Code Cache', 'Default/GPUCache', 'ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'component_crx_cache', 'ProvenanceData'];

export function legacyCollectorProfiles(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && /^[a-f0-9]{32}$/.test(e.name)).flatMap(e =>
    ['douyin', 'xiaohongshu'].map(platform => ({ platform, directory: path.join(root, e.name, platform) }))
      .filter(item => fs.existsSync(item.directory) && fs.lstatSync(item.directory).isDirectory() && !fs.lstatSync(item.directory).isSymbolicLink()));
}

export function consolidateCollectorProfiles(root) {
  if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw new Error('采集资料目录不能为符号链接');
  const legacy = legacyCollectorProfiles(root);
  const target = path.join(root, SHARED_COLLECTOR_OWNER, 'douyin');
  for (const directory of [path.dirname(target), target]) {
    if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw new Error('采集资料目录不能为符号链接');
  }
  // A live lock is never overridden. Callers must close verified owned browsers first.
  for (const { directory } of legacy) {
    const lock = path.join(directory, 'SingletonLock');
    try {
      const pid = Number(fs.readlinkSync(lock).match(/-(\d+)$/)?.[1]);
      if (!pid) throw new Error('无法确认采集浏览器是否已关闭');
      let alive = true;
      try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
      if (alive) throw new Error('请先关闭旧采集浏览器，再合并登录资料');
    } catch (error) { if (!['ENOENT', 'EINVAL'].includes(error.code)) throw error; }
  }
  const cookieTime = directory => Math.max(0, ...['Default/Cookies', 'Default/Network/Cookies'].map(file => {
    try { return fs.statSync(path.join(directory, file)).mtimeMs; } catch { return 0; }
  }));
  if (!fs.existsSync(target)) {
    const selected = legacy.filter(item => item.platform === 'douyin').sort((a, b) => cookieTime(b.directory) - cookieTime(a.directory))[0];
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (selected) fs.renameSync(selected.directory, target);
    else fs.mkdirSync(target, { mode: 0o700 });
  }
  for (const { directory } of legacy) {
    fs.rmSync(directory, { recursive: true, force: true });
    try { fs.rmdirSync(path.dirname(directory)); } catch {}
  }
  return target;
}

export function clearCollectorCache(profile) {
  // Called only after the owned browser has closed, or before it is launched.
  // Cookies, Local Storage, IndexedDB and credentials are deliberately retained.
  if (!fs.existsSync(profile) || fs.lstatSync(profile).isSymbolicLink()) return;
  for (const relative of CACHE_PATHS) {
    const parts = relative.split('/');
    let target = profile;
    let safe = true;
    for (const part of parts) {
      target = path.join(target, part);
      if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) { safe = false; break; }
    }
    if (safe) fs.rmSync(target, { recursive: true, force: true });
  }
}
