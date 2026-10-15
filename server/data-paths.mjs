import os from 'node:os';
import path from 'node:path';

export const DATABASE_FILENAME = 'whaleops.db';
// Only the desktop's validated, explicitly selected legacy workspace may keep
// its original filename. No arbitrary path/filename or missing-file fallback.
export function databaseFilename(env = process.env) {
  const selected = env.YINGYAN_DATABASE_FILENAME;
  if (!selected) return DATABASE_FILENAME;
  if (![DATABASE_FILENAME, 'yingyan.db'].includes(selected)) throw new Error('不支持的数据文件名称');
  return selected;
}
export function defaultDataDirectory(env = process.env, platform = process.platform) {
  if (env.YINGYAN_DATA_DIR) return path.resolve(env.YINGYAN_DATA_DIR);
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'whaleops');
  if (platform === 'win32') return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'whaleops');
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'whaleops');
}
