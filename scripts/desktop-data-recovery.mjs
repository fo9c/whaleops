import path from 'node:path';
import os from 'node:os';
import desktopData from './desktop-data.cjs';

const args = process.argv.slice(2);
const appData = process.platform === 'win32' ? process.env.APPDATA : process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
try {
  if (args[0] === '--inspect' && args.length === 1) {
    console.log(JSON.stringify(desktopData.resolveDesktopDataDirectory({ appData }), null, 2));
  } else if (args[0] === '--rollback' && args.length === 2 && path.isAbsolute(args[1])) {
    console.log(JSON.stringify(desktopData.rollbackDesktopMigration(args[1]), null, 2));
  } else if (args[0] === '--migrate' && args.length === 3 && args.slice(1).every(value => path.isAbsolute(value))) {
    console.log(JSON.stringify(desktopData.prepareDesktopData({ appData, env: { YINGYAN_DATA_DIR: args[2], WHALEOPS_LEGACY_DATA_DIR: args[1] }, onProgress: message => console.error(message) }), null, 2));
  } else {
    throw new Error('用法：--inspect（只读）；--migrate <旧目录绝对路径> <目标目录绝对路径>；--rollback <目标目录绝对路径>。迁移或恢复前请完全退出所有工作台和采集浏览器。');
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
