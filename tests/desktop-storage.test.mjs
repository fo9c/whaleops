import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import desktopStorage from '../electron/desktop-storage.cjs';
import desktopData from '../electron/desktop-data.cjs';

const { discoverDesktopStorage, inspectDesktopStorageDirectory, saveDesktopStorageChoice, migrationOptionsForSelection } = desktopStorage;

function fixture(t) {
  const appData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-storage-test-')));
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  const target = path.join(appData, 'whaleops');
  const configFile = path.join(appData, '.whaleops-desktop', 'storage-choice.json');
  const createDatabase = (name, databaseName = 'yingyan.db') => {
    const directory = path.join(appData, name);
    fs.mkdirSync(directory, { recursive: true });
    const database = new DatabaseSync(path.join(directory, databaseName));
    database.exec('CREATE TABLE retained (id TEXT PRIMARY KEY, value TEXT);');
    database.prepare('INSERT INTO retained VALUES (?, ?)').run('fixture', 'isolated workspace data');
    database.close();
    fs.writeFileSync(path.join(directory, 'retained.txt'), 'isolated customer content');
    return directory;
  };
  const writeJson = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  return { appData, target, configFile, createDatabase, writeJson };
}

function tree(directory) {
  const result = {};
  const visit = (file, relative) => {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) result[relative] = { link: fs.readlinkSync(file) };
    else if (stat.isDirectory()) {
      result[relative] = { directory: true };
      for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name), path.join(relative, name));
    } else result[relative] = { size: stat.size, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
  };
  visit(directory, '');
  return result;
}

test('a new installation reports the known default without creating it', t => {
  const { appData, target, configFile } = fixture(t);
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData, configFile });
  assert.equal(result.status, 'new');
  assert.equal(result.dataDirectory, target);
  assert.equal(result.targetDirectory, target);
  assert.equal(result.databaseName, null);
  assert.equal(result.canManage, true);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(tree(appData), before);
  assert.equal(fs.existsSync(target), false);
});

test('a unique legacy workspace is reused in place without renaming or copying', t => {
  const { appData, target, createDatabase } = fixture(t);
  const source = createDatabase('影研 AI');
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'ready');
  assert.equal(result.source, 'legacy');
  assert.equal(result.dataDirectory, source);
  assert.equal(result.databaseName, 'yingyan.db');
  assert.equal(result.targetDirectory, target);
  assert.equal(result.candidates[0].byteSize, fs.statSync(path.join(source, 'yingyan.db')).size);
  assert.deepEqual(tree(appData), before);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(path.join(source, 'whaleops.db')), false);
});

test('multiple supported legacy workspaces require selection and cause no writes', t => {
  const { appData, target, createDatabase } = fixture(t);
  const first = createDatabase('影研 AI'), second = createDatabase('鲸鱼 AI', 'whaleops.db');
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'needs-selection');
  assert.equal(result.dataDirectory, '');
  assert.equal(result.databaseName, null);
  assert.deepEqual(result.candidates.map(item => item.directory), [first, second]);
  assert.equal(new Set(result.candidates.map(item => item.id)).size, 2);
  assert.deepEqual(discoverDesktopStorage({ appData }).candidates.map(item => item.id), result.candidates.map(item => item.id));
  assert.deepEqual(tree(appData), before);
  assert.equal(fs.existsSync(target), false);
});

test('legacy storage-location configurations contribute custom directories without opening SQLite', t => {
  const { appData, createDatabase, writeJson } = fixture(t);
  const source = createDatabase('external-old-data');
  writeJson(path.join(appData, '影研 AI', 'storage-location.json'), { dataDirectory: source });
  // A regular sidecar with arbitrary bytes would fail if discovery opened the
  // SQLite database. Discovery only validates the main header and file types.
  fs.writeFileSync(path.join(source, 'yingyan.db-wal'), 'header-only discovery fixture');
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, source);
  assert.equal(result.source, 'legacy');
  assert.deepEqual(tree(appData), before);
});

test('an existing current default wins over ambiguous legacy data', t => {
  const { appData, target, createDatabase } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  createDatabase('影研 AI'); createDatabase('鲸鱼 AI');
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, target);
  assert.equal(result.databaseName, 'whaleops.db');
  assert.equal(result.source, 'current');
  assert.equal(result.candidates.length, 3);
});

test('a current storage-location configuration preserves the custom active workspace', t => {
  const { appData, target, createDatabase, writeJson } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  const selected = createDatabase('custom-workspace', 'whaleops.db');
  writeJson(path.join(target, 'storage-location.json'), { dataDirectory: selected });
  createDatabase('影研 AI');
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, selected);
  assert.equal(result.source, 'configured');
});

test('saved explicit choice wins, including a legacy name, without modifying either business directory', t => {
  const { appData, target, configFile, createDatabase } = fixture(t);
  const legacy = createDatabase('影研 AI');
  createDatabase('whaleops', 'whaleops.db'); createDatabase('鲸鱼 AI');
  const beforeSource = tree(legacy), beforeTarget = tree(target);
  const saved = saveDesktopStorageChoice({ configFile, directory: legacy, databaseName: 'yingyan.db' });
  assert.equal(saved.directory, legacy);
  const choice = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  assert.equal(choice.schema, 1);
  assert.equal(choice.dataDirectory, legacy);
  assert.equal(choice.databaseName, 'yingyan.db');
  assert.equal(typeof choice.savedAt, 'string');
  const result = discoverDesktopStorage({ appData, configFile, env: { YINGYAN_DATA_DIR: target } });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, legacy);
  assert.equal(result.databaseName, 'yingyan.db');
  assert.equal(result.source, 'choice');
  assert.deepEqual(tree(legacy), beforeSource);
  assert.deepEqual(tree(target), beforeTarget);
  assert.deepEqual(fs.readdirSync(path.dirname(configFile)), ['storage-choice.json']);
});

test('explicit environment selection uses the existing source and never initializes an empty directory', t => {
  const { appData, target, createDatabase } = fixture(t);
  const source = createDatabase('custom-old');
  const result = discoverDesktopStorage({ appData, env: { WHALEOPS_LEGACY_DATA_DIR: source, YINGYAN_DATA_DIR: target } });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, source);
  assert.equal(result.source, 'explicit');
  const empty = discoverDesktopStorage({ appData, env: { YINGYAN_DATA_DIR: path.join(appData, 'empty') } });
  assert.equal(empty.status, 'error');
  assert.equal(empty.dataDirectory, '');
  assert.equal(fs.existsSync(path.join(appData, 'empty')), false);
});

test('a malformed current configuration blocks fallback even when the default database is valid', t => {
  const { appData, target, createDatabase } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  fs.writeFileSync(path.join(target, 'storage-location.json'), '{invalid');
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /配置无法读取/);
  assert.deepEqual(tree(appData), before);
});

test('a missing configured database blocks new default initialization', t => {
  const { appData, target, writeJson } = fixture(t);
  writeJson(path.join(target, 'storage-location.json'), { dataDirectory: path.join(appData, 'offline-disk') });
  const before = tree(appData);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /未找到数据库/);
  assert.deepEqual(tree(appData), before);
});

test('malformed or missing saved choices never fall back to another existing workspace', t => {
  const { appData, configFile, createDatabase, writeJson } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  writeJson(configFile, { schema: 1, dataDirectory: path.join(appData, 'missing-choice'), databaseName: 'yingyan.db' });
  let result = discoverDesktopStorage({ appData, configFile });
  assert.equal(result.status, 'error'); assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /未找到数据库/);
  fs.writeFileSync(configFile, '{bad JSON');
  result = discoverDesktopStorage({ appData, configFile });
  assert.equal(result.status, 'error'); assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /所选数据目录配置无法读取/);
});

test('a saved choice whose database name changed must be selected again', t => {
  const { appData, configFile, createDatabase, writeJson } = fixture(t);
  const source = createDatabase('old-choice', 'whaleops.db');
  writeJson(configFile, { schema: 1, dataDirectory: source, databaseName: 'yingyan.db' });
  const result = discoverDesktopStorage({ appData, configFile });
  assert.equal(result.status, 'error');
  assert.match(result.issues.join('\n'), /数据库已变更/);
});

test('JSON null is an invalid configuration rather than an absent configuration', t => {
  const { appData, target, configFile, createDatabase, writeJson } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  writeJson(path.join(target, 'storage-location.json'), null);
  let result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.equal(result.dataDirectory, '');
  fs.unlinkSync(path.join(target, 'storage-location.json'));
  writeJson(configFile, null);
  result = discoverDesktopStorage({ appData, configFile });
  assert.equal(result.status, 'error');
  assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /所选数据目录配置无效/);
});

test('picker validation rejects missing, empty, relative and invalid SQLite directories', t => {
  const { appData, configFile } = fixture(t);
  const empty = path.join(appData, 'empty'); fs.mkdirSync(empty);
  assert.throws(() => inspectDesktopStorageDirectory(path.join(appData, 'missing')), /未找到数据库/);
  assert.throws(() => inspectDesktopStorageDirectory(empty), /未找到数据库/);
  assert.throws(() => inspectDesktopStorageDirectory('relative-path'), /绝对路径/);
  fs.writeFileSync(path.join(empty, 'whaleops.db'), 'this is not SQLite');
  assert.throws(() => inspectDesktopStorageDirectory(empty), /无法识别/);
  assert.throws(() => saveDesktopStorageChoice({ configFile, directory: empty, databaseName: 'whaleops.db' }), /无法识别/);
  assert.equal(fs.existsSync(configFile), false);
});

test('mixed database names are rejected in default and selected directories', t => {
  const { appData, target, configFile, createDatabase } = fixture(t);
  createDatabase('whaleops', 'whaleops.db'); createDatabase('whaleops', 'yingyan.db');
  const before = tree(appData);
  assert.throws(() => inspectDesktopStorageDirectory(target), /同一目录存在两个数据库/);
  assert.throws(() => saveDesktopStorageChoice({ configFile, directory: target, databaseName: 'whaleops.db' }), /同一目录存在两个数据库/);
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.match(result.candidates[0].problem, /两个数据库/);
  assert.deepEqual(tree(appData), before);
});

test('default directories with unrecognized existing contents are not treated as empty new workspaces', t => {
  const { appData, target } = fixture(t);
  fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'customer-data.txt'), 'retained');
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.match(result.issues.join('\n'), /已有内容但没有可识别数据库/);
});

test('interrupted migration records and locks are reported without recovery writes', t => {
  const { appData, target, configFile, createDatabase } = fixture(t);
  const source = createDatabase('影研 AI');
  for (const suffix of ['.migration.json', '.migration.lock']) {
    const interrupted = `${source}${suffix}`;
    fs.writeFileSync(interrupted, 'fixture-only interrupted state');
    const before = tree(appData);
    assert.throws(() => inspectDesktopStorageDirectory(source), /未完成的数据迁移记录/);
    const result = discoverDesktopStorage({ appData });
    assert.equal(result.status, 'error');
    assert.match(result.issues.join('\n'), /未完成的数据迁移记录/);
    assert.deepEqual(tree(appData), before);
    fs.unlinkSync(interrupted);
  }
  saveDesktopStorageChoice({ configFile, directory: source, databaseName: 'yingyan.db' });
  fs.writeFileSync(`${target}.migration.json`, 'fixture-only interrupted target');
  assert.equal(discoverDesktopStorage({ appData }).status, 'error');
  assert.equal(discoverDesktopStorage({ appData, configFile }).status, 'error');
  assert.throws(() => migrationOptionsForSelection({ appData, directory: source }), /未完成的数据迁移记录/);
  assert.equal(fs.existsSync(target), false);
});

test('orphaned database sidecars are rejected rather than initializing an empty database', t => {
  const { appData, target } = fixture(t);
  fs.mkdirSync(target);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = path.join(target, `whaleops.db${suffix}`);
    fs.writeFileSync(sidecar, 'orphan fixture');
    const result = discoverDesktopStorage({ appData });
    assert.equal(result.status, 'error');
    assert.match(result.issues.join('\n'), /残留但主文件缺失/);
    fs.unlinkSync(sidecar);
  }
});

test('directory, database and database-sidecar symlinks are rejected', t => {
  if (process.platform === 'win32') return t.skip('symbolic-link privilege is not guaranteed on Windows');
  const { appData, createDatabase } = fixture(t);
  const source = createDatabase('real-source');
  const linkedDirectory = path.join(appData, 'linked-source');
  fs.symlinkSync(source, linkedDirectory, 'dir');
  assert.throws(() => inspectDesktopStorageDirectory(linkedDirectory), /符号链接/);
  const linkedDatabase = path.join(appData, 'linked-db'); fs.mkdirSync(linkedDatabase);
  fs.symlinkSync(path.join(source, 'yingyan.db'), path.join(linkedDatabase, 'yingyan.db'));
  assert.throws(() => inspectDesktopStorageDirectory(linkedDatabase), /不是普通文件/);
  fs.symlinkSync(path.join(source, 'retained.txt'), path.join(source, 'yingyan.db-wal'));
  assert.throws(() => inspectDesktopStorageDirectory(source), /伴随文件不是普通文件/);
});

test('a non-directory default target and scan access errors remain visible', t => {
  const { appData, target, createDatabase } = fixture(t);
  fs.writeFileSync(target, 'not a directory');
  let result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.match(result.issues.join('\n'), /不是文件夹/);
  fs.unlinkSync(target);
  createDatabase('鲸鱼 AI');
  const original = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', function (file, ...args) {
    if (file === path.join(appData, '影研 AI')) throw Object.assign(new Error('fixture EACCES while scanning old directory'), { code: 'EACCES' });
    return original.call(fs, file, ...args);
  });
  result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'error');
  assert.equal(result.dataDirectory, '');
  assert.match(result.issues.join('\n'), /fixture EACCES/);
  assert.match(result.candidates.find(item => item.directory === path.join(appData, '影研 AI')).problem, /fixture EACCES/);
});

test('an active current workspace remains usable while unrelated scan errors are shown', t => {
  const { appData, target, createDatabase } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  fs.mkdirSync(path.join(appData, '影研 AI'));
  fs.writeFileSync(path.join(appData, '影研 AI', 'yingyan.db'), 'invalid legacy fixture');
  const result = discoverDesktopStorage({ appData });
  assert.equal(result.status, 'ready');
  assert.equal(result.dataDirectory, target);
  assert.match(result.issues.join('\n'), /无法识别/);
});

test('choice saving checks the actual database name and rejects configuration inside business data', t => {
  const { configFile, createDatabase } = fixture(t);
  const source = createDatabase('selected');
  const before = tree(source);
  assert.throws(() => saveDesktopStorageChoice({ configFile, directory: source, databaseName: 'whaleops.db' }), /实际数据库不一致/);
  assert.throws(() => saveDesktopStorageChoice({ configFile: path.join(source, 'storage-choice.json'), directory: source, databaseName: 'yingyan.db' }), /业务数据目录之外/);
  assert.equal(fs.existsSync(configFile), false);
  assert.deepEqual(tree(source), before);
});

test('saving revalidates after setting up the separate choice directory and preserves an old choice on failure', t => {
  const { configFile, createDatabase, writeJson } = fixture(t);
  const source = createDatabase('selected');
  writeJson(configFile, { retain: 'previous choice' });
  const original = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', function (directory, ...args) {
    const result = original.call(fs, directory, ...args);
    if (directory === path.dirname(configFile)) fs.renameSync(path.join(source, 'yingyan.db'), path.join(source, 'moved.db'));
    return result;
  });
  assert.throws(() => saveDesktopStorageChoice({ configFile, directory: source, databaseName: 'yingyan.db' }), /未找到数据库/);
  assert.deepEqual(JSON.parse(fs.readFileSync(configFile, 'utf8')), { retain: 'previous choice' });
  assert.deepEqual(fs.readdirSync(path.dirname(configFile)), ['storage-choice.json']);
});

test('migration refuses an unrelated populated current target before the old resolver can shortcut', t => {
  const { appData, target, createDatabase } = fixture(t);
  const source = createDatabase('影研 AI'); createDatabase('whaleops', 'whaleops.db');
  const before = tree(appData);
  assert.throws(() => migrationOptionsForSelection({ appData, directory: source, targetDirectory: target }), /目标已存在数据库/);
  assert.deepEqual(tree(appData), before);
});

test('same-path current database migration is a no-op without writing any files', t => {
  const { appData, target, createDatabase } = fixture(t);
  createDatabase('whaleops', 'whaleops.db');
  const before = tree(appData);
  const options = migrationOptionsForSelection({ appData, directory: target, targetDirectory: target });
  const result = desktopData.prepareDesktopData(options);
  assert.equal(result.directory, target);
  assert.equal(result.migration, undefined);
  assert.deepEqual(tree(appData), before);
});

test('explicit migration options produce the selected source plan without writes', t => {
  const { appData, target, createDatabase } = fixture(t);
  const first = createDatabase('影研 AI'); createDatabase('鲸鱼 AI');
  const before = tree(appData);
  const options = migrationOptionsForSelection({ appData, directory: first });
  assert.deepEqual(options, { appData, env: { YINGYAN_DATA_DIR: target, WHALEOPS_LEGACY_DATA_DIR: first } });
  const plan = desktopData.resolveDesktopDataDirectory(options);
  assert.deepEqual(plan.migration, { sourceDirectory: first, sourceDatabase: 'yingyan.db', targetDirectory: target });
  assert.deepEqual(tree(appData), before);
});

test('migration leaves unknown target-content validation to prepareDesktopData', t => {
  const { appData, target, createDatabase } = fixture(t);
  const source = createDatabase('影研 AI');
  fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'do-not-overwrite.txt'), 'fixture customer content');
  const before = tree(appData);
  const options = migrationOptionsForSelection({ appData, directory: source });
  assert.throws(() => desktopData.prepareDesktopData({ ...options, checkSourceStopped() {} }), /新目录已有未识别数据/);
  assert.deepEqual(tree(appData), before);
});

test('migration rejects nested directories and invalid source without creating a target', t => {
  const { appData, target, createDatabase } = fixture(t);
  const source = createDatabase('影研 AI');
  assert.throws(() => migrationOptionsForSelection({ appData, directory: source, targetDirectory: path.join(source, 'child') }), /互相嵌套/);
  assert.throws(() => migrationOptionsForSelection({ appData, directory: path.join(appData, 'empty'), targetDirectory: target }), /未找到数据库/);
  assert.equal(fs.existsSync(target), false);
});
