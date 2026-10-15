import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openWorkspaceDatabase } from '../server/workspace-database.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-database-open-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'workspace');
  const seed = (databaseName = 'whaleops.db', selectedDirectory = directory) => {
    fs.mkdirSync(selectedDirectory, { recursive: true });
    const file = path.join(selectedDirectory, databaseName), database = new DatabaseSync(file);
    database.exec('CREATE TABLE retained (id TEXT PRIMARY KEY, value TEXT NOT NULL);');
    database.prepare('INSERT INTO retained VALUES (?, ?)').run('fixture', 'isolated original content');
    database.close();
    return file;
  };
  return { root, directory, seed };
}

function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function retained(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try { return database.prepare('SELECT value FROM retained WHERE id = ?').get('fixture').value; }
  finally { database.close(); }
}
const existing = (directory, databaseName = 'whaleops.db') => openWorkspaceDatabase({ dataDirectory: directory, databaseName, openMode: 'existing' });
const create = directory => openWorkspaceDatabase({ dataDirectory: directory, openMode: 'create' });

test('existing mode opens the real current database without touching its bytes', t => {
  const { directory, seed } = fixture(t), file = seed(), before = hash(file);
  const database = existing(directory);
  assert.equal(database.prepare('SELECT value FROM retained').get().value, 'isolated original content');
  database.close();
  assert.equal(hash(file), before);
  assert.deepEqual(fs.readdirSync(directory), ['whaleops.db']);
});

test('existing legacy mode preserves yingyan.db and never creates whaleops.db', t => {
  const { directory, seed } = fixture(t), file = seed('yingyan.db'), before = hash(file);
  const database = existing(directory, 'yingyan.db');
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM retained').get().count, 1);
  database.close();
  assert.equal(hash(file), before);
  assert.deepEqual(fs.readdirSync(directory), ['yingyan.db']);
});

test('legacy default mode also requires an existing database', t => {
  const { directory } = fixture(t);
  assert.throws(() => openWorkspaceDatabase({ dataDirectory: directory, databaseName: 'yingyan.db' }), /缺失或不是普通文件/);
  assert.equal(fs.existsSync(directory), false);
});

test('missing current or legacy selections never create either directory or database', t => {
  const { directory } = fixture(t);
  for (const databaseName of ['whaleops.db', 'yingyan.db']) assert.throws(() => existing(directory, databaseName), /缺失或不是普通文件/);
  assert.equal(fs.existsSync(directory), false);
  fs.mkdirSync(directory);
  assert.throws(() => existing(directory), /缺失或不是普通文件/);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('existing current disappearance between header validation and SQLite open cannot create an empty DB', t => {
  const { directory, seed } = fixture(t), file = seed();
  const originalClose = fs.closeSync;
  let removed = false;
  t.mock.method(fs, 'closeSync', function (fd) {
    const result = originalClose.call(fs, fd);
    if (!removed) { removed = true; fs.unlinkSync(file); }
    return result;
  });
  assert.throws(() => existing(directory));
  assert.equal(removed, true);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('existing file replacement during opening is rejected and the opened SQLite handle is closed', t => {
  const { directory, seed } = fixture(t), file = seed();
  const originalClose = fs.closeSync, originalDatabaseClose = DatabaseSync.prototype.close;
  let replaced = false;
  const closed = [];
  t.mock.method(DatabaseSync.prototype, 'close', function () { closed.push(this); return originalDatabaseClose.call(this); });
  t.mock.method(fs, 'closeSync', function (fd) {
    const result = originalClose.call(fs, fd);
    if (!replaced) {
      replaced = true; fs.renameSync(file, `${file}.retained-original`); seed();
    }
    return result;
  });
  assert.throws(() => existing(directory), /选定数据库已变更/);
  assert.ok(closed.length >= 2);
  assert.throws(() => closed.at(-1).prepare('SELECT 1'), /not open|closed/i);
  assert.equal(retained(file), 'isolated original content');
  assert.equal(retained(`${file}.retained-original`), 'isolated original content');
});

test('a post-open validation error closes SQLite instead of leaking the connection', t => {
  const { directory, seed } = fixture(t), file = seed();
  const originalStat = fs.lstatSync, originalDatabaseClose = DatabaseSync.prototype.close;
  let checks = 0, closed;
  t.mock.method(DatabaseSync.prototype, 'close', function () { closed = this; return originalDatabaseClose.call(this); });
  t.mock.method(fs, 'lstatSync', function (value, ...args) {
    if (value === file && ++checks === 5) throw Object.assign(new Error('fixture post-open EACCES'), { code: 'EACCES' });
    return originalStat.call(fs, value, ...args);
  });
  assert.throws(() => existing(directory), /fixture post-open EACCES/);
  assert.ok(closed);
  assert.throws(() => closed.prepare('SELECT 1'), /not open|closed/i);
});

test('SQLite file URIs preserve spaces, Unicode and URL metacharacters in selected paths', t => {
  const { root, seed } = fixture(t), directory = path.join(root, '工作台 with space # ? %');
  seed('yingyan.db', directory);
  const database = existing(directory, 'yingyan.db');
  assert.equal(database.prepare('SELECT value FROM retained').get().value, 'isolated original content');
  const name = database.prepare('PRAGMA database_list').get().file;
  database.close();
  assert.equal(fs.realpathSync(name), path.join(directory, 'yingyan.db'));
  assert.deepEqual(fs.readdirSync(directory), ['yingyan.db']);
});

test('an explicit new workspace is exclusively created and can persist data', t => {
  const { directory } = fixture(t);
  const database = create(directory);
  database.exec('CREATE TABLE created (value TEXT); INSERT INTO created VALUES (\'fixture\');');
  database.close();
  assert.deepEqual(fs.readdirSync(directory), ['whaleops.db']);
  const reopened = existing(directory);
  assert.equal(reopened.prepare('SELECT value FROM created').get().value, 'fixture');
  reopened.close();
});

test('new workspace creation refuses a preexisting DB, legacy DB or unrecognized content', t => {
  const { root, directory, seed } = fixture(t);
  const current = seed(), before = hash(current);
  assert.throws(() => create(directory), /已有内容/);
  assert.equal(hash(current), before);
  const legacyDirectory = path.join(root, 'legacy'), legacy = seed('yingyan.db', legacyDirectory), legacyBefore = hash(legacy);
  assert.throws(() => create(legacyDirectory), /另一份数据库/);
  assert.equal(hash(legacy), legacyBefore);
  const nonempty = path.join(root, 'nonempty'); fs.mkdirSync(nonempty); fs.writeFileSync(path.join(nonempty, 'customer.txt'), 'retain this');
  assert.throws(() => create(nonempty), /已有内容/);
  assert.deepEqual(fs.readdirSync(nonempty), ['customer.txt']);
});

test('a current DB appearing after the empty scan is preserved and exclusive create refuses it', t => {
  const { directory, seed } = fixture(t);
  fs.mkdirSync(directory);
  const originalOpen = fs.openSync;
  let appeared = false, before;
  t.mock.method(fs, 'openSync', function (file, flags, ...args) {
    if (flags === 'wx' && !appeared) { appeared = true; before = hash(seed()); }
    return originalOpen.call(fs, file, flags, ...args);
  });
  assert.throws(() => create(directory), /EEXIST/);
  assert.equal(appeared, true);
  assert.equal(hash(path.join(directory, 'whaleops.db')), before);
});

test('a legacy DB appearing during reservation is preserved and only our empty reservation is removed', t => {
  const { directory, seed } = fixture(t);
  fs.mkdirSync(directory);
  const originalOpen = fs.openSync;
  let appeared = false, before;
  t.mock.method(fs, 'openSync', function (file, flags, ...args) {
    if (flags === 'wx' && !appeared) { appeared = true; before = hash(seed('yingyan.db')); }
    return originalOpen.call(fs, file, flags, ...args);
  });
  assert.throws(() => create(directory), /另一份数据库/);
  assert.deepEqual(fs.readdirSync(directory), ['yingyan.db']);
  assert.equal(hash(path.join(directory, 'yingyan.db')), before);
});

test('late sidecars or unknown files prevent initialization and are never removed', t => {
  const { root } = fixture(t);
  for (const entry of ['whaleops.db-wal', 'customer.txt']) {
    const directory = path.join(root, entry.replaceAll('.', '-')); fs.mkdirSync(directory);
    const originalOpen = fs.openSync;
    const mock = t.mock.method(fs, 'openSync', function (file, flags, ...args) {
      const fd = originalOpen.call(fs, file, flags, ...args);
      if (flags === 'wx') fs.writeFileSync(path.join(directory, entry), 'late fixture content');
      return fd;
    });
    assert.throws(() => create(directory), /已有内容/);
    mock.mock.restore();
    assert.deepEqual(fs.readdirSync(directory), [entry]);
    assert.equal(fs.readFileSync(path.join(directory, entry), 'utf8'), 'late fixture content');
  }
});

test('external initialization of our reserved inode is rejected without deleting that database', t => {
  const { directory } = fixture(t);
  fs.mkdirSync(directory);
  const originalOpen = fs.openSync;
  let initialized = false;
  t.mock.method(fs, 'openSync', function (file, flags, ...args) {
    const fd = originalOpen.call(fs, file, flags, ...args);
    if (flags === 'wx' && !initialized) {
      initialized = true;
      const other = new DatabaseSync(file);
      other.exec('CREATE TABLE other_owner (value TEXT); INSERT INTO other_owner VALUES (\'retained\');'); other.close();
    }
    return fd;
  });
  assert.throws(() => create(directory), /预留文件已变更/);
  const check = new DatabaseSync(path.join(directory, 'whaleops.db'), { readOnly: true });
  assert.equal(check.prepare('SELECT value FROM other_owner').get().value, 'retained'); check.close();
});

test('an error after opening a new DB closes both SQLite and the reservation before cleanup', t => {
  const { directory } = fixture(t);
  fs.mkdirSync(directory);
  const originalStat = fs.lstatSync, originalClose = fs.closeSync, originalDatabaseClose = DatabaseSync.prototype.close;
  let directoryChecks = 0, closedDatabase;
  const closedFiles = [];
  t.mock.method(DatabaseSync.prototype, 'close', function () { closedDatabase = this; return originalDatabaseClose.call(this); });
  t.mock.method(fs, 'closeSync', function (fd) { closedFiles.push(fd); return originalClose.call(fs, fd); });
  t.mock.method(fs, 'lstatSync', function (file, ...args) {
    if (file === directory && ++directoryChecks === 3) throw new Error('fixture directory changed after SQLite open');
    return originalStat.call(fs, file, ...args);
  });
  assert.throws(() => create(directory), /fixture directory changed/);
  assert.ok(closedDatabase);
  assert.throws(() => closedDatabase.prepare('SELECT 1'), /not open|closed/i);
  assert.equal(closedFiles.length, 1);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('mixed databases, invalid headers and orphan sidecars never open or create a workspace', t => {
  const { root, directory, seed } = fixture(t);
  seed(); seed('yingyan.db');
  assert.throws(() => existing(directory), /另一份数据库/);
  const invalid = path.join(root, 'invalid'); fs.mkdirSync(invalid); fs.writeFileSync(path.join(invalid, 'whaleops.db'), 'not SQLite');
  assert.throws(() => existing(invalid), /无法识别/);
  for (const name of ['whaleops.db', 'yingyan.db']) for (const suffix of ['-wal', '-shm', '-journal']) {
    const orphan = path.join(root, `${name}${suffix}`); fs.mkdirSync(orphan); fs.writeFileSync(path.join(orphan, `${name}${suffix}`), 'orphan fixture');
    assert.throws(() => create(orphan), /伴随文件无法确认/);
    assert.deepEqual(fs.readdirSync(orphan), [`${name}${suffix}`]);
  }
});

test('directory, DB and sidecar symlinks are rejected without touching their destinations', t => {
  if (process.platform === 'win32') return t.skip('symbolic-link privilege is not guaranteed');
  const { root, directory, seed } = fixture(t), file = seed(), before = hash(file);
  const alias = path.join(root, 'alias'); fs.symlinkSync(directory, alias, 'dir');
  assert.throws(() => existing(alias), /不是普通文件夹/);
  const dbAlias = path.join(root, 'database-alias'); fs.mkdirSync(dbAlias); fs.symlinkSync(file, path.join(dbAlias, 'whaleops.db'));
  assert.throws(() => existing(dbAlias), /不是普通文件/);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const link = `${file}${suffix}`; fs.symlinkSync(file, link);
    assert.throws(() => existing(directory), /伴随文件无法确认/);
    fs.unlinkSync(link);
  }
  assert.equal(hash(file), before);
});

test('interrupted migration state blocks every open mode before creating files', t => {
  const { directory } = fixture(t);
  for (const suffix of ['.migration.json', '.migration.lock']) {
    const interrupted = `${directory}${suffix}`; fs.writeFileSync(interrupted, 'fixture interrupted migration');
    for (const openMode of ['default', 'existing', 'create']) assert.throws(() => openWorkspaceDatabase({ dataDirectory: directory, openMode }), /未完成的数据迁移记录/);
    assert.equal(fs.existsSync(directory), false); fs.unlinkSync(interrupted);
  }
});

test('invalid names, modes and nonabsolute paths are rejected before any write', t => {
  const { directory } = fixture(t);
  for (const databaseName of ['../other.db', '/tmp/other.db', 'other.db']) assert.throws(() => openWorkspaceDatabase({ dataDirectory: directory, databaseName }), /无效/);
  assert.throws(() => openWorkspaceDatabase({ dataDirectory: directory, openMode: 'other' }), /无效/);
  assert.throws(() => openWorkspaceDatabase({ dataDirectory: 'relative' }), /绝对路径/);
  assert.throws(() => openWorkspaceDatabase(), /绝对路径/);
  assert.throws(() => openWorkspaceDatabase({ dataDirectory: directory, databaseName: 'yingyan.db', openMode: 'create' }), /不能新建旧名称/);
  assert.equal(fs.existsSync(directory), false);
});

test('default service mode can initialize current data and preserves an existing current file', t => {
  const { directory } = fixture(t);
  const database = openWorkspaceDatabase({ dataDirectory: directory });
  database.exec('CREATE TABLE retained (id TEXT PRIMARY KEY, value TEXT); INSERT INTO retained VALUES (\'fixture\', \'isolated original content\');'); database.close();
  const file = path.join(directory, 'whaleops.db'), before = hash(file);
  const reopened = openWorkspaceDatabase({ dataDirectory: directory }); reopened.close();
  assert.equal(hash(file), before);
});

test('the actual store initializes an isolated selected legacy DB without branching to whaleops.db', t => {
  const { directory, seed } = fixture(t), file = seed('yingyan.db');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import("./server/store.mjs"); process.stdout.write("ISOLATED_STORE_READY");'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1', YINGYAN_DATA_DIR: directory, YINGYAN_DATABASE_FILENAME: 'yingyan.db', YINGYAN_DATABASE_OPEN_MODE: 'existing', YINGYAN_REQUIRE_APP_LICENSE: '0', NODE_ENV: 'test' },
    encoding: 'utf8', timeout: 20000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ISOLATED_STORE_READY/);
  assert.equal(retained(file), 'isolated original content');
  assert.equal(fs.existsSync(path.join(directory, 'whaleops.db')), false);
  assert.equal(fs.existsSync(path.join(directory, 'whaleops.db-wal')), false);
});

test('the actual store refuses a missing selected current DB before creating business subfolders', t => {
  const { directory } = fixture(t);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import("./server/store.mjs");'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1', YINGYAN_DATA_DIR: directory, YINGYAN_DATABASE_FILENAME: 'whaleops.db', YINGYAN_DATABASE_OPEN_MODE: 'existing', NODE_ENV: 'test' },
    encoding: 'utf8', timeout: 20000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /缺失或不是普通文件/);
  assert.equal(fs.existsSync(directory), false);
});
