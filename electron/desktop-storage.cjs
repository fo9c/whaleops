// Electron storage discovery is deliberately separate from migration. Merely
// starting the app or opening the storage panel never opens SQLite or copies,
// renames, creates, or merges a business data directory.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CURRENT_DB = 'whaleops.db';
const LEGACY_DB = 'yingyan.db';
const DATABASE_NAMES = [CURRENT_DB, LEGACY_DB];
const SIDECARS = ['-wal', '-shm', '-journal'];
const LEGACY_DIRECTORIES = ['影研 AI', '鲸鱼 AI'];
const SQLITE_HEADER = Buffer.from('SQLite format 3\0');
const equalPath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const pathKey = directory => process.platform === 'win32' ? directory.toLowerCase() : directory;
const fail = message => new Error(`${message}；未新建空数据库，也未迁移或合并任何数据库。`);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
};

function optionalStat(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function absolutePath(value, label) {
  if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value.trim())) throw fail(`${label}必须是绝对路径`);
  return path.resolve(value.trim());
}

function canonicalDirectory(directory) {
  const absolute = absolutePath(directory, '数据目录');
  const stat = optionalStat(absolute);
  if (stat?.isSymbolicLink()) throw fail(`数据目录是符号链接，未使用：${absolute}`);
  if (stat && !stat.isDirectory()) throw fail(`数据目录不是文件夹：${absolute}`);
  let ancestor = absolute;
  const missing = [];
  while (!optionalStat(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw fail(`无法读取数据目录：${absolute}`);
    missing.unshift(path.basename(ancestor));
    ancestor = parent;
  }
  // realpath only resolves the existing ancestors; no directory is created.
  return path.join(fs.realpathSync(ancestor), ...missing);
}

function assertNoInterruptedMigration(directory) {
  for (const suffix of ['.migration.json', '.migration.lock']) {
    const file = `${directory}${suffix}`;
    if (optionalStat(file)) throw fail(`发现未完成的数据迁移记录，请先检查或恢复：${file}`);
  }
}

function databaseInDirectory(directory) {
  const canonical = canonicalDirectory(directory);
  assertNoInterruptedMigration(canonical);
  const directoryStat = optionalStat(canonical);
  if (!directoryStat) return null;
  const found = [];
  for (const databaseName of DATABASE_NAMES) {
    const file = path.join(canonical, databaseName);
    const stat = optionalStat(file);
    for (const suffix of SIDECARS) {
      const sidecar = `${file}${suffix}`;
      const sidecarStat = optionalStat(sidecar);
      if (!sidecarStat) continue;
      if (!sidecarStat.isFile() || sidecarStat.isSymbolicLink()) throw fail(`数据库伴随文件不是普通文件：${sidecar}`);
      if (!stat) throw fail(`发现数据库残留但主文件缺失：${file}`);
    }
    if (!stat) continue;
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail(`数据库不是普通文件：${file}`);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened = fs.fstatSync(fd);
      const header = Buffer.alloc(SQLITE_HEADER.length);
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino
        || fs.readSync(fd, header, 0, header.length, 0) !== header.length || !header.equals(SQLITE_HEADER)) {
        throw fail(`已有数据库无法识别或读取期间发生变化：${file}`);
      }
      found.push({ directory: canonical, databaseName, byteSize: opened.size });
    } finally { fs.closeSync(fd); }
  }
  if (found.length > 1) throw fail(`同一目录存在两个数据库，请先明确保留哪一个：${canonical}`);
  return found[0] || null;
}

/** Validate a picker/explicit choice. An empty folder is never a new workspace
 * choice: only discovery's known default can represent a new installation. */
function inspectDesktopStorageDirectory(directory) {
  const result = databaseInDirectory(directory);
  if (!result) throw fail(`所选目录中未找到数据库：${directory}；请选择包含 ${CURRENT_DB} 或 ${LEGACY_DB} 的数据目录`);
  return result;
}

function readJsonConfiguration(file, label) {
  const stat = optionalStat(file);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink()) throw fail(`${label}不是普通文件：${file}`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw fail(`${label}无法读取：${file}（${error.code || 'JSON 格式错误'}）`); }
}

function configuredDirectory(directory) {
  const file = path.join(directory, 'storage-location.json');
  const configuration = readJsonConfiguration(file, '数据目录配置');
  if (configuration === undefined) return null;
  const selected = absolutePath(configuration?.dataDirectory, `数据目录配置 ${file} 中的路径`);
  return inspectDesktopStorageDirectory(selected);
}

function candidateId(directory, databaseName) {
  return crypto.createHash('sha256').update(`${pathKey(directory)}\0${databaseName || ''}`).digest('hex').slice(0, 24);
}

/** Return a serializable, read-only snapshot for startup and the storage UI. */
function discoverDesktopStorage({ appData, env = {}, configFile } = {}) {
  const snapshot = { status: 'error', dataDirectory: '', databaseName: null, targetDirectory: '', candidates: [], issues: [], canManage: true };
  const candidates = new Map();
  let authoritative, authoritySource, defaultDatabase, defaultConfigured, scanFailed = false, defaultConfigurationFailed = false;
  const problem = error => {
    const message = error?.message || String(error);
    if (!snapshot.issues.includes(message)) snapshot.issues.push(message);
    return message;
  };
  const add = (info, label) => {
    if (!info) return;
    const key = pathKey(info.directory);
    if (!candidates.has(key) || candidates.get(key).problem) candidates.set(key, { id: candidateId(info.directory, info.databaseName), ...info, label });
  };
  const scan = (directory, label, reader = databaseInDirectory) => {
    try { const info = reader(directory); add(info, label); return info; }
    catch (error) {
      scanFailed = true;
      if (equalPath(path.resolve(directory), snapshot.targetDirectory) && reader === configuredDirectory) defaultConfigurationFailed = true;
      const message = problem(error), absolute = path.resolve(directory);
      if (!candidates.has(pathKey(absolute))) candidates.set(pathKey(absolute), { id: candidateId(absolute, null), directory: absolute, databaseName: null, byteSize: 0, label, problem: message });
      return null;
    }
  };
  const finish = () => { snapshot.candidates = [...candidates.values()]; return snapshot; };
  try {
    const root = absolutePath(appData, '应用数据目录');
    snapshot.targetDirectory = canonicalDirectory(path.join(root, 'whaleops'));
    // An interrupted switch can refer to the retained legacy source as well
    // as the target. Do not resume either workspace before recovery is clear.
    assertNoInterruptedMigration(snapshot.targetDirectory);
    // This file lives outside business directories and records only a user
    // action. It is authoritative even when older/default folders still exist.
    if (configFile !== undefined) {
      const choiceFile = absolutePath(configFile, '所选数据目录配置文件');
      const choice = readJsonConfiguration(choiceFile, '所选数据目录配置');
      if (choice !== undefined) {
        if (choice?.schema !== 1 || !DATABASE_NAMES.includes(choice?.databaseName)) throw fail(`所选数据目录配置无效：${choiceFile}`);
        authoritative = inspectDesktopStorageDirectory(absolutePath(choice.dataDirectory, '所选数据目录配置中的路径'));
        if (authoritative.databaseName !== choice.databaseName) throw fail(`所选数据目录的数据库已变更，请重新选择：${authoritative.directory}`);
        authoritySource = 'choice'; add(authoritative, '已选择的数据目录');
      }
    }
    if (!authoritative) {
      const legacyChoice = env.WHALEOPS_LEGACY_DATA_DIR;
      const explicitChoice = env.YINGYAN_DATA_DIR;
      const selected = typeof legacyChoice === 'string' && legacyChoice.trim() ? legacyChoice : explicitChoice;
      if (selected !== undefined && selected !== '') {
        authoritative = inspectDesktopStorageDirectory(absolutePath(selected, '指定数据目录'));
        authoritySource = 'explicit'; add(authoritative, '指定的数据目录');
      }
    }
    defaultDatabase = scan(snapshot.targetDirectory, '默认数据目录');
    defaultConfigured = scan(snapshot.targetDirectory, '已配置的数据目录', configuredDirectory);
    for (const name of LEGACY_DIRECTORIES) {
      const directory = path.join(root, name);
      scan(directory, `旧版数据 · ${name}`);
      scan(directory, `旧版配置 · ${name}`, configuredDirectory);
    }
    // A current/configured workspace remains usable when an unrelated old
    // directory has a problem. The problem stays visible in the snapshot.
    const active = authoritative || (!defaultConfigurationFailed && (defaultConfigured || (defaultDatabase?.databaseName === CURRENT_DB ? defaultDatabase : null)));
    if (active) {
      snapshot.status = 'ready'; snapshot.dataDirectory = active.directory; snapshot.databaseName = active.databaseName;
      snapshot.source = authoritySource || (defaultConfigured ? 'configured' : 'current');
      return finish();
    }
    if (scanFailed) return finish();
    const valid = [...candidates.values()].filter(candidate => !candidate.problem);
    if (valid.length > 1) { snapshot.status = 'needs-selection'; return finish(); }
    if (valid.length === 1) {
      snapshot.status = 'ready'; snapshot.dataDirectory = valid[0].directory; snapshot.databaseName = valid[0].databaseName; snapshot.source = 'legacy';
      return finish();
    }
    if (optionalStat(snapshot.targetDirectory)) {
      const unexpected = fs.readdirSync(snapshot.targetDirectory).filter(name => name !== '.DS_Store');
      if (unexpected.length) throw fail(`默认数据目录已有内容但没有可识别数据库，请检查：${snapshot.targetDirectory}`);
    }
    snapshot.status = 'new'; snapshot.dataDirectory = snapshot.targetDirectory; snapshot.source = 'new';
    return finish();
  } catch (error) { problem(error); return finish(); }
}

/** Save only after validating again; this writes the separate desktop choice
 * file, never a storage-location.json or database inside the selected folder. */
function saveDesktopStorageChoice({ configFile, directory, databaseName } = {}) {
  const requestedFile = absolutePath(configFile, '所选数据目录配置文件');
  const parent = canonicalDirectory(path.dirname(requestedFile));
  const file = path.join(parent, path.basename(requestedFile));
  let info = inspectDesktopStorageDirectory(directory);
  if (!DATABASE_NAMES.includes(databaseName) || info.databaseName !== databaseName) throw fail('所选数据库名称与目录中的实际数据库不一致');
  if (inside(info.directory, file)) throw fail('所选数据目录配置必须保存在业务数据目录之外');
  const existing = optionalStat(file);
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw fail(`所选数据目录配置不是普通文件：${file}`);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  info = inspectDesktopStorageDirectory(info.directory);
  if (info.databaseName !== databaseName) throw fail('保存前数据库发生变化，请重新选择数据目录');
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, `${JSON.stringify({ schema: 1, dataDirectory: info.directory, databaseName, savedAt: new Date().toISOString() }, null, 2)}\n`);
    fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, file);
    return info;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (optionalStat(temporary)) fs.unlinkSync(temporary);
  }
}

/** Validate both ends before invoking the existing migration implementation.
 * Its early current-target shortcut must never hide an unrelated source. */
function migrationOptionsForSelection({ appData, directory, targetDirectory } = {}) {
  const root = absolutePath(appData, '应用数据目录');
  const source = inspectDesktopStorageDirectory(directory);
  const target = canonicalDirectory(targetDirectory || path.join(root, 'whaleops'));
  assertNoInterruptedMigration(target);
  const current = databaseInDirectory(target);
  if (!equalPath(source.directory, target) && current) throw fail(`迁移目标已存在数据库，不能用所选数据覆盖：${target}`);
  if (!equalPath(source.directory, target) && (inside(source.directory, target) || inside(target, source.directory))) throw fail('所选目录与迁移目标互相嵌套，不能安全迁移');
  // Revalidation here is header-only. prepareDesktopData subsequently checks
  // stopped processes, full integrity, target content, backup, and all files.
  return { appData: root, env: { YINGYAN_DATA_DIR: target, WHALEOPS_LEGACY_DATA_DIR: source.directory } };
}

module.exports = { discoverDesktopStorage, inspectDesktopStorageDirectory, saveDesktopStorageChoice, migrationOptionsForSelection };
