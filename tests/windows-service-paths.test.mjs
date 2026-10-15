import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveServiceDataDirectory } from '../scripts/windows-service-paths.mjs';

function fixture(t) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-service-paths-'));
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  const database = directory => { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, 'whaleops.db'), Buffer.from('SQLite format 3\0')); return directory; };
  const config = (directory, dataDirectory) => { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, 'storage-location.json'), JSON.stringify({ dataDirectory })); };
  return { appData, database, config, resolve: env => resolveServiceDataDirectory({ env: { APPDATA: appData, ...env } }) };
}

test('new service resolves default directory without creating data', t => {
  const f = fixture(t);
  assert.deepEqual(f.resolve(), { directory: path.join(fs.realpathSync(f.appData), 'whaleops'), source: 'new' });
  assert.deepEqual(fs.readdirSync(f.appData), []);
});
test('existing current database remains authoritative over legacy directories and stale configuration', t => {
  const f = fixture(t), current = f.database(path.join(f.appData, 'whaleops'));
  f.database(path.join(f.appData, '影研 AI')); f.config(path.join(f.appData, '鲸鱼 AI'), '/missing');
  const resolved = f.resolve();
  assert.equal(resolved.directory, fs.realpathSync(current));
  assert.equal(resolved.source, 'current');
  assert.match(resolved.warnings[0], /未合并或覆盖/);
});
test('unique legacy custom database produces a read-only single-source migration plan', t => {
  const f = fixture(t), custom = f.database(path.join(f.appData, 'custom'));
  const before = fs.readFileSync(path.join(custom, 'whaleops.db'));
  f.config(path.join(f.appData, '鲸鱼 AI'), custom);
  const target = path.join(fs.realpathSync(f.appData), 'whaleops');
  assert.deepEqual(f.resolve(), { directory: target, source: 'legacy', migration: { sourceDirectory: fs.realpathSync(custom), sourceDatabase: 'whaleops.db', targetDirectory: target } });
  assert.deepEqual(fs.readFileSync(path.join(custom, 'whaleops.db')), before);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
});
test('legacy brand directory is discovered and duplicate config references are deduplicated', t => {
  const f = fixture(t), legacy = f.database(path.join(f.appData, '影研 AI'));
  f.config(path.join(f.appData, '鲸鱼 AI'), legacy);
  const target = path.join(fs.realpathSync(f.appData), 'whaleops');
  assert.deepEqual(f.resolve(), { directory: target, source: 'legacy', migration: { sourceDirectory: fs.realpathSync(legacy), sourceDatabase: 'whaleops.db', targetDirectory: target } });
});
test('multiple old databases require an explicit choice instead of a new wallet', t => {
  const f = fixture(t), first = f.database(path.join(f.appData, '影研 AI'));
  f.database(path.join(f.appData, '鲸鱼 AI'));
  assert.throws(() => f.resolve(), /多个旧数据目录.*WHALEOPS_LEGACY_DATA_DIR/);
  assert.deepEqual(f.resolve({ YINGYAN_DATA_DIR: first }), { directory: fs.realpathSync(first), source: 'explicit' });
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
});
test('unavailable configured directory and malformed configuration fail clearly', t => {
  const f = fixture(t), old = path.join(f.appData, '鲸鱼 AI');
  f.config(old, path.join(f.appData, 'missing-volume'));
  assert.throws(() => f.resolve(), /未找到数据库/);
  fs.writeFileSync(path.join(old, 'storage-location.json'), '{broken');
  assert.throws(() => f.resolve(), /配置无法读取/);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
});
test('damaged database and orphaned WAL never cause silent fresh initialization', t => {
  const f = fixture(t), current = f.database(path.join(f.appData, 'whaleops'));
  fs.writeFileSync(path.join(current, 'whaleops.db'), 'not sqlite');
  assert.throws(() => f.resolve(), /无法识别/);
  fs.unlinkSync(path.join(current, 'whaleops.db')); fs.writeFileSync(path.join(current, 'whaleops.db-wal'), 'leftover');
  assert.throws(() => f.resolve(), /主文件缺失/);
});
test('explicit path is absolute and missing AppData is reported instead of using install directory', t => {
  const f = fixture(t);
  assert.throws(() => f.resolve({ YINGYAN_DATA_DIR: 'relative' }), /绝对路径/);
  assert.throws(() => resolveServiceDataDirectory({ env: {} }), /无法确定用户数据目录/);
  const selected = path.join(f.appData, 'deliberate-fresh');
  assert.deepEqual(f.resolve({ YINGYAN_DATA_DIR: selected }), { directory: path.join(fs.realpathSync(f.appData), 'deliberate-fresh'), source: 'explicit' });
  assert.equal(fs.existsSync(selected), false);
});
test('explicit symlink aliases resolve to the same data directory for single-instance ownership', t => {
  if (process.platform === 'win32') return t.skip('symlink creation requires host privileges on Windows');
  const f = fixture(t), real = f.database(path.join(f.appData, 'actual')), alias = path.join(f.appData, 'alias');
  fs.symlinkSync(real, alias, 'dir');
  assert.equal(f.resolve({ YINGYAN_DATA_DIR: alias }).directory, f.resolve({ YINGYAN_DATA_DIR: real }).directory);
  assert.equal(f.resolve({ YINGYAN_DATA_DIR: path.join(alias, 'new') }).directory, f.resolve({ YINGYAN_DATA_DIR: path.join(real, 'new') }).directory);
});
