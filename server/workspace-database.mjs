import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const names = ['whaleops.db', 'yingyan.db'];
const sidecars = ['-wal', '-shm', '-journal'];
function stat(file) {
  try { return fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function sameFile(first, second) {
  return Boolean(first && second && first.dev === second.dev && first.ino === second.ino);
}
function validateFile(file) {
  const value = stat(file);
  if (!value?.isFile() || value.isSymbolicLink()) throw new Error('选定数据库已缺失或不是普通文件；未创建空库，请重新选择数据目录。');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd), header = Buffer.alloc(16);
    if (!sameFile(opened, value) || fs.readSync(fd, header, 0, 16, 0) !== 16 || header.toString() !== 'SQLite format 3\0') throw new Error('选定数据库已变更或无法识别；未创建空库。');
    return opened;
  } finally { fs.closeSync(fd); }
}

function validateDirectory(dataDirectory, expected) {
  const value = stat(dataDirectory);
  if (value && (!value.isDirectory() || value.isSymbolicLink())) throw new Error('数据目录不是普通文件夹');
  if (expected && !sameFile(value, expected)) throw new Error('数据目录已变更，未继续打开数据库');
  return value;
}

function validateLayout(dataDirectory, databaseName) {
  for (const suffix of ['.migration.json', '.migration.lock']) {
    if (stat(`${dataDirectory}${suffix}`)) throw new Error('发现未完成的数据迁移记录，请先恢复；未新建或打开数据库');
  }
  for (const name of names) {
    const main = stat(path.join(dataDirectory, name));
    if (main && (!main.isFile() || main.isSymbolicLink())) throw new Error('数据库不是普通文件');
    for (const suffix of sidecars) {
      const value = stat(path.join(dataDirectory, `${name}${suffix}`));
      if (value && (!main || !value.isFile() || value.isSymbolicLink())) throw new Error('数据库伴随文件无法确认，未新建或打开数据库');
    }
  }
  if (stat(path.join(dataDirectory, names.find(name => name !== databaseName)))) throw new Error('发现另一份数据库；未合并或新建空库，请先选择数据。');
}

function assertEmptyDirectory(dataDirectory, allowed = []) {
  if (fs.readdirSync(dataDirectory).some(name => name !== '.DS_Store' && !allowed.includes(name))) throw new Error('默认目录已有内容，不能创建空工作台');
}

// An installed desktop may either open the chosen existing DB without SQLite's
// CREATE flag, or exclusively create a new DB after an explicit UI action.
export function openWorkspaceDatabase({ dataDirectory, databaseName = 'whaleops.db', openMode = 'default' } = {}) {
  if (!names.includes(databaseName) || !['default', 'existing', 'create'].includes(openMode)) throw new Error('无效的数据库打开方式');
  if (typeof dataDirectory !== 'string' || !dataDirectory || !path.isAbsolute(dataDirectory)) throw new Error('数据目录必须是绝对路径');
  dataDirectory = path.resolve(dataDirectory);
  const file = path.join(dataDirectory, databaseName);
  if (openMode === 'default' && databaseName === 'yingyan.db') openMode = 'existing';
  let directoryStat = validateDirectory(dataDirectory);
  validateLayout(dataDirectory, databaseName);
  if (openMode === 'default') {
    // Existing current workspaces also use SQLite's no-CREATE mode. Default
    // initialization remains available for the web/development service.
    if (stat(file)) return openWorkspaceDatabase({ dataDirectory, databaseName, openMode: 'existing' });
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    return new DatabaseSync(file);
  }
  let reservation, claimed, database, before;
  if (openMode === 'existing') before = validateFile(file);
  else {
    if (databaseName !== 'whaleops.db') throw new Error('不能新建旧名称数据库');
    fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    directoryStat = validateDirectory(dataDirectory, directoryStat);
    validateLayout(dataDirectory, databaseName);
    assertEmptyDirectory(dataDirectory);
    // wx refuses a database appearing after discovery instead of selecting it.
    reservation = fs.openSync(file, 'wx', 0o600);
  }
  try {
    if (reservation !== undefined) {
      claimed = fs.fstatSync(reservation);
      // Recheck all names after claiming the new file. A legacy database or
      // sidecar can appear between the initial scan and our exclusive open.
      validateLayout(dataDirectory, databaseName);
      assertEmptyDirectory(dataDirectory, [databaseName]);
      if (claimed.size !== 0 || !sameFile(stat(file), claimed)) throw new Error('新数据库预留文件已变更，未继续初始化');
    }
    const uri = pathToFileURL(file); uri.search = 'mode=rw';
    database = new DatabaseSync(uri.href);
    const opened = stat(file);
    validateDirectory(dataDirectory, directoryStat);
    validateLayout(dataDirectory, databaseName);
    if (reservation !== undefined) {
      if (!opened?.isFile() || opened.isSymbolicLink() || !sameFile(opened, claimed) || fs.fstatSync(reservation).size !== 0) throw new Error('新数据库预留文件已变更，未继续初始化');
      assertEmptyDirectory(dataDirectory, [databaseName]);
      fs.closeSync(reservation); reservation = undefined;
    } else if (!sameFile(validateFile(file), before)) throw new Error('选定数据库已变更，未继续打开');
    return database;
  } catch (error) {
    try { database?.close(); } catch {}
    if (reservation !== undefined) {
      try { fs.closeSync(reservation); } catch {}
      // Remove only our still-empty, unchanged reservation. A replacement or
      // externally initialized database is preserved for explicit inspection.
      try {
        const current = stat(file);
        if (current?.isFile() && !current.isSymbolicLink() && current.size === 0 && sameFile(current, claimed)) fs.unlinkSync(file);
      } catch {}
    }
    throw error;
  }
}
