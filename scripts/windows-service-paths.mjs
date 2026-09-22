import fs from 'node:fs';
import path from 'node:path';

function canonicalDirectory(directory) {
  let ancestor = directory;
  const missing = [];
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error(`无法读取数据目录：${directory}`);
    missing.unshift(path.basename(ancestor)); ancestor = parent;
  }
  return path.join(fs.realpathSync(ancestor), ...missing);
}

function existingDatabase(directory) {
  const database = path.join(directory, 'yingyan.db');
  try {
    const stat = fs.statSync(database);
    if (!stat.isFile()) throw new Error(`数据文件不是普通文件：${database}`);
    const file = fs.openSync(database, 'r');
    try {
      const header = Buffer.alloc(16);
      if (fs.readSync(file, header, 0, 16, 0) !== 16 || header.toString() !== 'SQLite format 3\0') {
        throw new Error(`已有数据库无法识别，请检查数据目录：${database}`);
      }
    } finally { fs.closeSync(file); }
    return fs.realpathSync(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${database}${suffix}`)) throw new Error(`发现数据库残留但主文件缺失，请检查：${database}`);
    }
    return null;
  }
}

/** Read-only discovery: never copy databases, merge wallets or create directories. */
export function resolveServiceDataDirectory({ env = process.env } = {}) {
  const explicit = env.YINGYAN_DATA_DIR?.trim();
  if (explicit) {
    if (!path.isAbsolute(explicit)) throw new Error('YINGYAN_DATA_DIR 必须是绝对路径');
    const directory = path.resolve(explicit);
    const existing = existingDatabase(directory); // Reject damage, but allow a deliberate fresh directory.
    const canonical = existing || canonicalDirectory(directory);
    return { directory: canonical, source: 'explicit' };
  }
  const appData = env.APPDATA || (env.USERPROFILE ? path.join(env.USERPROFILE, 'AppData', 'Roaming') : null);
  if (!appData || !path.isAbsolute(appData)) {
    throw new Error('无法确定用户数据目录，请设置 APPDATA 或绝对路径 YINGYAN_DATA_DIR');
  }
  const defaultDirectory = canonicalDirectory(path.join(appData, 'whaleops'));
  const current = existingDatabase(defaultDirectory);
  if (current) return { directory: current, source: 'current' };

  const candidates = new Set();
  const legacyDirectories = ['影研 AI', '鲸鱼 AI'].map(name => path.join(appData, name));
  for (const directory of [defaultDirectory, ...legacyDirectories]) {
    const configPath = path.join(directory, 'storage-location.json');
    let config;
    try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error(`旧数据目录配置无法读取：${configPath}；请使用 YINGYAN_DATA_DIR 明确指定数据目录`);
    }
    if (typeof config?.dataDirectory !== 'string' || !path.isAbsolute(config.dataDirectory)) {
      throw new Error(`旧数据目录配置无效：${configPath}；请使用 YINGYAN_DATA_DIR 明确指定数据目录`);
    }
    const configured = existingDatabase(path.resolve(config.dataDirectory));
    if (!configured) throw new Error(`旧配置的数据目录中未找到数据库：${config.dataDirectory}；请检查路径或设置 YINGYAN_DATA_DIR`);
    candidates.add(configured);
  }
  for (const directory of legacyDirectories) {
    const candidate = existingDatabase(directory);
    if (candidate) candidates.add(candidate);
  }
  if (candidates.size > 1) {
    throw new Error(`发现多个旧数据目录，未自动选择：${[...candidates].join('；')}。请使用 YINGYAN_DATA_DIR 指定要继续使用的目录`);
  }
  if (candidates.size === 1) return { directory: [...candidates][0], source: 'legacy' };
  return { directory: defaultDirectory, source: 'new' };
}
