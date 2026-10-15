import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import desktopData from '../electron/desktop-data.cjs';
import { startWindowsService } from '../scripts/windows-service-launcher.mjs';

const { prepareDesktopData, resolveDesktopDataDirectory, rollbackDesktopMigration } = desktopData;
function fixture(t, { name = '影研 AI', databaseName = 'yingyan.db' } = {}) {
  const appData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-migration-test-')));
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));
  const source = path.join(appData, name), target = path.join(appData, 'whaleops');
  fs.mkdirSync(source);
  const write = (relative, value) => { fs.mkdirSync(path.dirname(path.join(source, relative)), { recursive: true }); fs.writeFileSync(path.join(source, relative), value); };
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update('fixture-private-value'), cipher.final()]);
  write('local-secret.key', key); write('license-signing-private.pem', 'fixture-only-private-material'); write('license-signing-public.pem', 'fixture-only-public-material');
  write('assets/retained.mp4', 'fixture-media');
  write('collector-browser-sessions/workspace/douyin/Default/Cookies', 'fixture-cookie-store');
  write('collector-browser-sessions/workspace/douyin/Default/Local Storage/data', 'fixture-browser-storage');
  write('extra-customer-file.txt', 'unknown customer files are preserved');
  const databaseFile = path.join(source, databaseName), database = new DatabaseSync(databaseFile);
  database.exec(`CREATE TABLE assets (id TEXT PRIMARY KEY, local_file TEXT, metadata_json TEXT, prompt TEXT, request_json TEXT);
    CREATE TABLE workspace_credit_account (id INTEGER PRIMARY KEY, balance_micros INTEGER, migration_version TEXT);
    CREATE TABLE credit_ledger (id TEXT PRIMARY KEY, delta_micros INTEGER, metadata_json TEXT);
    CREATE TABLE provider_configs (id INTEGER PRIMARY KEY, api_key_cipher TEXT, api_key_iv TEXT, api_key_tag TEXT);
    CREATE TABLE software_license_state (id INTEGER PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE software_license_redemptions (id TEXT PRIMARY KEY, days INTEGER NOT NULL, redeemed_by TEXT NOT NULL, redeemed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE software_license_device (id INTEGER PRIMARY KEY, device_id TEXT NOT NULL);
    CREATE TABLE credit_redemptions (id TEXT PRIMARY KEY, code_id TEXT, user_id TEXT, amount_micros INTEGER, redeemed_at TEXT);
    CREATE TABLE auth_sessions (id TEXT PRIMARY KEY, opaque_value TEXT);`);
  const absolute = path.join(source, 'assets', 'retained.mp4');
  database.prepare('INSERT INTO assets VALUES (?,?,?,?,?)').run('retained', absolute, JSON.stringify({ nested: { localFile: absolute }, external: { localFile: path.join(appData, 'external.mp4') }, mediaPath: '/api/assets/retained/media', text: absolute }), absolute, JSON.stringify({ localFile: absolute }));
  database.prepare('INSERT INTO workspace_credit_account VALUES (1,?,?)').run(321123456, 'existing');
  database.prepare('INSERT INTO credit_ledger VALUES (?,?,?)').run('charge-original', -4000000, JSON.stringify({ localFile: absolute }));
  database.prepare('INSERT INTO provider_configs VALUES (1,?,?,?)').run(ciphertext.toString('base64'), iv.toString('base64'), cipher.getAuthTag().toString('base64'));
  database.prepare('INSERT INTO software_license_state VALUES (1,?)').run(1900000000000);
  database.prepare('INSERT INTO software_license_redemptions VALUES (?,?,?,?,?)').run('fixture-existing-code', 365, 'workspace-user', 1800000000000, 1900000000000);
  database.prepare('INSERT INTO software_license_device VALUES (1,?)').run(`WO-MAC-1-${'A'.repeat(64)}`);
  database.prepare('INSERT INTO credit_redemptions VALUES (?,?,?,?,?)').run('fixture-credits-used', 'fixture-credit-code', 'workspace-user', 10000000, '2026-01-01');
  database.prepare('INSERT INTO auth_sessions VALUES (?,?)').run('existing-session', 'fixture-session');
  database.close();
  return { appData, source, target, databaseFile, write, options: { appData, env: {} }, absolute };
}
function rows(file, table) {
  const database = new DatabaseSync(file, { readOnly: true });
  try { return database.prepare(`SELECT * FROM ${table}`).all(); } finally { database.close(); }
}
test('another target database appearing during backup is preserved and never selected', t => {
  const f = fixture(t);
  const sourceBefore = fs.readFileSync(f.databaseFile);
  assert.throws(() => prepareDesktopData({ ...f.options, checkSourceStopped: () => {}, afterPhase: phase => {
    if (phase !== 'validated') return;
    fs.mkdirSync(f.target);
    const other = new DatabaseSync(path.join(f.target, 'whaleops.db'));
    other.exec("CREATE TABLE separate_workspace (value TEXT); INSERT INTO separate_workspace VALUES ('unrelated target data');");
    other.close();
  } }), /目标目录发生变化/);
  assert.deepEqual(rows(path.join(f.target, 'whaleops.db'), 'separate_workspace').map(row => row.value), ['unrelated target data']);
  assert.deepEqual(fs.readFileSync(f.databaseFile), sourceBefore);
  assert.equal(fs.existsSync(path.join(f.target, 'desktop-data-migration.json')), false);
});
function verifyPreserved(f, result) {
  const targetDatabase = path.join(result.directory, 'whaleops.db');
  for (const table of ['workspace_credit_account', 'credit_ledger', 'provider_configs', 'software_license_state', 'software_license_redemptions', 'software_license_device', 'credit_redemptions', 'auth_sessions']) {
    assert.deepEqual(rows(targetDatabase, table), rows(path.join(result.migration.backupDirectory, 'original', path.basename(f.databaseFile)), table));
  }
  for (const relative of ['local-secret.key', 'license-signing-private.pem', 'license-signing-public.pem', 'assets/retained.mp4', 'collector-browser-sessions/workspace/douyin/Default/Cookies', 'collector-browser-sessions/workspace/douyin/Default/Local Storage/data', 'extra-customer-file.txt']) {
    assert.deepEqual(fs.readFileSync(path.join(result.directory, relative)), fs.readFileSync(path.join(result.migration.backupDirectory, 'original', relative)));
  }
  const config = rows(targetDatabase, 'provider_configs')[0];
  const decipher = crypto.createDecipheriv('aes-256-gcm', fs.readFileSync(path.join(result.directory, 'local-secret.key')), Buffer.from(config.api_key_iv, 'base64'));
  decipher.setAuthTag(Buffer.from(config.api_key_tag, 'base64'));
  assert.equal(Buffer.concat([decipher.update(Buffer.from(config.api_key_cipher, 'base64')), decipher.final()]).toString(), 'fixture-private-value');
  const asset = rows(targetDatabase, 'assets')[0], metadata = JSON.parse(asset.metadata_json);
  assert.equal(asset.local_file, path.join(result.directory, 'assets/retained.mp4'));
  assert.equal(metadata.nested.localFile, asset.local_file);
  assert.equal(metadata.external.localFile, path.join(f.appData, 'external.mp4'));
  assert.equal(metadata.text, f.absolute); assert.equal(asset.prompt, f.absolute);
  assert.equal(asset.request_json, JSON.stringify({ localFile: f.absolute }));
  assert.equal(metadata.mediaPath, '/api/assets/retained/media');
}

test('a single old workspace preserves wallet, bills, activation, sessions, encryption and all files', t => {
  const f = fixture(t), before = fs.readFileSync(f.databaseFile);
  const result = prepareDesktopData(f.options);
  assert.equal(result.source, 'migrated'); assert.equal(result.directory, f.target);
  assert.deepEqual(fs.readFileSync(f.databaseFile), before);
  verifyPreserved(f, result);
  assert.equal(fs.existsSync(path.join(f.target, 'yingyan.db')), false);
  const after = fs.readFileSync(path.join(f.target, 'whaleops.db'));
  assert.deepEqual(prepareDesktopData(f.options), { directory: f.target, source: 'current' });
  assert.deepEqual(fs.readFileSync(path.join(f.target, 'whaleops.db')), after);
});
test('an old database already in whaleops upgrades atomically and keeps its complete original directory', t => {
  const f = fixture(t, { name: 'whaleops' }), result = prepareDesktopData(f.options);
  assert.equal(result.directory, f.target); verifyPreserved(f, result);
  assert.equal(fs.existsSync(path.join(result.migration.backupDirectory, 'target-before/yingyan.db')), true);
  const rolledBack = rollbackDesktopMigration(f.target);
  assert.equal(rolledBack.rolledBack, true);
  assert.equal(fs.existsSync(path.join(f.target, 'yingyan.db')), true);
  assert.equal(fs.existsSync(path.join(result.migration.backupDirectory, 'reverted-target/whaleops.db')), true);
});
test('legacy custom storage is migrated once while a current custom storage setting is reused', t => {
  const f = fixture(t, { name: 'custom-data' });
  fs.mkdirSync(path.join(f.appData, '影研 AI')); fs.writeFileSync(path.join(f.appData, '影研 AI/storage-location.json'), JSON.stringify({ dataDirectory: f.source }));
  const result = prepareDesktopData(f.options); verifyPreserved(f, result);
  const currentCustom = path.join(f.appData, 'current-custom'); fs.mkdirSync(currentCustom);
  fs.copyFileSync(path.join(f.target, 'whaleops.db'), path.join(currentCustom, 'whaleops.db'));
  fs.renameSync(f.target, path.join(f.appData, 'preserved-current'));
  fs.mkdirSync(f.target); fs.writeFileSync(path.join(f.target, 'storage-location.json'), JSON.stringify({ dataDirectory: currentCustom }));
  assert.deepEqual(resolveDesktopDataDirectory(f.options), { directory: currentCustom, source: 'configured' });
});
test('existing current data wins over another old wallet and two old sources require selection', t => {
  const f = fixture(t), second = path.join(f.appData, '鲸鱼 AI'); fs.mkdirSync(second); fs.copyFileSync(f.databaseFile, path.join(second, 'yingyan.db'));
  assert.throws(() => prepareDesktopData(f.options), /多个旧数据目录/);
  assert.equal(fs.existsSync(f.target), false);
  const selected = prepareDesktopData({ ...f.options, env: { WHALEOPS_LEGACY_DATA_DIR: f.source } });
  assert.equal(selected.source, 'migrated');
  const preserved = prepareDesktopData(f.options);
  assert.equal(preserved.source, 'current'); assert.match(preserved.warnings[0], /鲸鱼 AI.*未合并/);
});
test('a target containing unknown files is protected rather than overwritten', t => {
  const f = fixture(t); fs.mkdirSync(f.target); fs.writeFileSync(path.join(f.target, 'local-secret.key'), 'different-existing-key');
  assert.throws(() => prepareDesktopData(f.options), /新目录已有未识别数据/);
  assert.equal(fs.readFileSync(path.join(f.target, 'local-secret.key'), 'utf8'), 'different-existing-key');
  assert.equal(fs.existsSync(path.join(f.target, 'whaleops.db')), false);
});
test('a live old database is rejected before making a backup', t => {
  const f = fixture(t), openDatabase = new DatabaseSync(f.databaseFile);
  try { assert.throws(() => prepareDesktopData(f.options), /仍被程序打开|仍在运行/); }
  finally { openDatabase.close(); }
  assert.equal(fs.existsSync(f.target), false);
  assert.equal(fs.readdirSync(f.appData).some(name => name.includes('migration-backup')), false);
});
test('a writer starting after the stop check cannot be copied without the SQLite lock', t => {
  const f = fixture(t), openDatabase = new DatabaseSync(f.databaseFile);
  openDatabase.exec('BEGIN IMMEDIATE');
  try { assert.throws(() => prepareDesktopData({ ...f.options, checkSourceStopped() {} }), /locked/); }
  finally { openDatabase.exec('ROLLBACK'); openDatabase.close(); }
  assert.equal(fs.existsSync(f.target), false);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
});
test('a committed WAL surviving a crash is included in the validated migrated database', t => {
  const f = fixture(t);
  const processResult = spawnSync(process.execPath, ['-e', `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.env.FIXTURE_DB);db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE workspace_credit_account SET balance_micros=987654321');process.exit(0);`], { env: { ...process.env, FIXTURE_DB: f.databaseFile }, encoding: 'utf8' });
  assert.equal(processResult.status, 0); assert.equal(fs.existsSync(`${f.databaseFile}-wal`), true);
  const result = prepareDesktopData(f.options);
  assert.equal(rows(path.join(result.directory, 'whaleops.db'), 'workspace_credit_account')[0].balance_micros, 987654321);
  assert.equal(fs.existsSync(path.join(result.migration.backupDirectory, 'original/yingyan.db-wal')), true);
});
test('migration never raw-reads its locked WAL index but preserves committed WAL and unrelated SHM files', t => {
  const f = fixture(t);
  const writer = spawnSync(process.execPath, ['-e', `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.env.FIXTURE_DB);db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE workspace_credit_account SET balance_micros=777123456');process.exit(0);`], { env: { ...process.env, FIXTURE_DB: f.databaseFile }, encoding: 'utf8' });
  assert.equal(writer.status, 0);
  f.write('other/yingyan.db-shm', 'unrelated file must not be omitted');
  const shm = `${f.databaseFile}-shm`;
  assert.ok(fs.existsSync(shm));
  const originalOpen = fs.openSync, originalRead = fs.readSync, originalClose = fs.closeSync;
  const paths = new Map();
  let blockedReads = 0;
  fs.openSync = function(file, ...args) { const fd = originalOpen.call(this, file, ...args); paths.set(fd, String(file)); return fd; };
  fs.readSync = function(fd, ...args) {
    if (paths.get(fd) === shm) { blockedReads++; const error = new Error('simulated Windows byte lock'); error.code = 'EBUSY'; error.syscall = 'read'; throw error; }
    return originalRead.call(this, fd, ...args);
  };
  fs.closeSync = function(fd) { paths.delete(fd); return originalClose.call(this, fd); };
  let result;
  try { result = prepareDesktopData(f.options); }
  finally { fs.openSync = originalOpen; fs.readSync = originalRead; fs.closeSync = originalClose; }
  assert.equal(blockedReads, 0);
  assert.equal(rows(path.join(result.directory, 'whaleops.db'), 'workspace_credit_account')[0].balance_micros, 777123456);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 777123456);
  const original = path.join(result.migration.backupDirectory, 'original');
  assert.ok(fs.existsSync(path.join(original, 'yingyan.db-wal')));
  assert.equal(fs.existsSync(path.join(original, 'yingyan.db-shm')), false);
  assert.equal(fs.readFileSync(path.join(original, 'other/yingyan.db-shm'), 'utf8'), 'unrelated file must not be omitted');
  const manifest = JSON.parse(fs.readFileSync(path.join(result.migration.backupDirectory, 'manifest.json'), 'utf8'));
  assert.ok(manifest.sourceFiles['yingyan.db']);
  assert.ok(manifest.sourceFiles['yingyan.db-wal']);
  assert.equal(manifest.sourceFiles['yingyan.db-shm'], undefined);
  assert.deepEqual(manifest.regenerableExcluded, ['yingyan.db-shm']);
});
test('an unrelated locked file fails with its exact path and does not claim a verified backup', t => {
  const f = fixture(t); f.write('other/locked-shm', 'protected unknown file');
  const lockedFile = path.join(f.source, 'other/locked-shm');
  const originalOpen = fs.openSync, originalRead = fs.readSync, originalClose = fs.closeSync;
  const paths = new Map();
  fs.openSync = function(file, ...args) { const fd = originalOpen.call(this, file, ...args); paths.set(fd, String(file)); return fd; };
  fs.readSync = function(fd, ...args) {
    if (paths.get(fd) === lockedFile) { const error = new Error('EBUSY: resource busy or locked, read'); error.code = 'EBUSY'; error.syscall = 'read'; throw error; }
    return originalRead.call(this, fd, ...args);
  };
  fs.closeSync = function(fd) { paths.delete(fd); return originalClose.call(this, fd); };
  try {
    assert.throws(() => prepareDesktopData(f.options), error => {
      assert.match(error.message, /阶段：校验原目录文件/);
      assert.match(error.message, /备份未完成/);
      assert.ok(error.message.includes(lockedFile));
      assert.ok(!error.message.includes('已校验的完整备份'));
      return true;
    });
  } finally { fs.openSync = originalOpen; fs.readSync = originalRead; fs.closeSync = originalClose; }
  assert.equal(fs.readFileSync(lockedFile, 'utf8'), 'protected unknown file');
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
  assert.equal(fs.existsSync(f.target), false);
});
test('a selected database SHM symlink is refused before SQLite can follow it', t => {
  if (process.platform === 'win32') return t.skip('symlink creation requires Windows host privileges');
  const f = fixture(t);
  fs.symlinkSync(path.join(f.appData, 'absent-outside-file'), `${f.databaseFile}-shm`);
  assert.throws(() => prepareDesktopData({ ...f.options, checkSourceStopped() {} }), /伴随文件不是普通文件/);
  assert.equal(fs.existsSync(f.target), false);
  assert.equal(fs.existsSync(path.join(f.appData, 'absent-outside-file')), false);
});
for (const failure of ['backed-up', 'target-preserved', 'installed']) test(`failure at ${failure} restores the old directory and keeps every backup`, t => {
  const f = fixture(t, { name: 'whaleops' });
  assert.throws(() => prepareDesktopData({ ...f.options, afterPhase(phase) { if (phase === failure) throw new Error('fixture disk error'); } }), /fixture disk error.*已恢复升级前目录/);
  assert.equal(fs.existsSync(f.databaseFile), true);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
  assert.equal(fs.existsSync(path.join(f.target, 'whaleops.db')), false);
  assert.equal(fs.existsSync(`${f.target}.migration.json`), false);
  const backup = fs.readdirSync(f.appData).find(name => name.includes('migration-backup-'));
  assert.equal(fs.existsSync(path.join(f.appData, backup, 'original/local-secret.key')), true);
});
test('a source file changing while copied rejects migration and keeps the changed source intact', t => {
  const f = fixture(t);
  assert.throws(() => prepareDesktopData({ ...f.options, afterPhase(phase) { if (phase === 'backed-up') f.write('assets/retained.mp4', 'fixture concurrent update'); } }), /旧数据发生变化/);
  assert.equal(fs.readFileSync(path.join(f.source, 'assets/retained.mp4'), 'utf8'), 'fixture concurrent update');
  assert.equal(fs.existsSync(f.target), false);
});
test('unexpected SQLite triggers cannot change the wallet while relocating media', t => {
  const f = fixture(t), database = new DatabaseSync(f.databaseFile);
  database.exec('CREATE TRIGGER unexpected_side_effect AFTER UPDATE ON assets BEGIN UPDATE workspace_credit_account SET balance_micros=0; END;');
  database.close();
  assert.throws(() => prepareDesktopData(f.options), /受保护的业务数据.*workspace_credit_account/);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
  assert.equal(fs.existsSync(f.target), false);
});
test('a process crash during directory switching requires explicit recovery and preserves the source', t => {
  const f = fixture(t, { name: 'whaleops' });
  const core = path.resolve('electron/desktop-data.cjs');
  const result = spawnSync(process.execPath, ['-e', `const {prepareDesktopData}=require(process.env.FIXTURE_CORE);prepareDesktopData({appData:process.env.FIXTURE_APPDATA,env:{},afterPhase(phase){if(phase==='target-preserved') process.exit(19);}});`], { env: { ...process.env, FIXTURE_CORE: core, FIXTURE_APPDATA: f.appData }, encoding: 'utf8' });
  assert.equal(result.status, 19, result.stderr);
  assert.throws(() => resolveDesktopDataDirectory(f.options), /上次数据升级中断/);
  assert.equal(fs.existsSync(f.target), false);
  rollbackDesktopMigration(f.target);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
  assert.equal(fs.existsSync(`${f.target}.migration.lock`), false);
  assert.equal(prepareDesktopData(f.options).source, 'migrated');
});
test('symlinks and nested directories cannot pull external files into a migration', t => {
  if (process.platform === 'win32') return t.skip('symlink creation requires Windows host privileges');
  const f = fixture(t);
  fs.symlinkSync(path.join(f.appData, 'unrelated-secret'), path.join(f.source, 'redirect'));
  assert.throws(() => prepareDesktopData(f.options), /符号链接/);
  assert.equal(fs.existsSync(f.target), false);
  fs.unlinkSync(path.join(f.source, 'redirect'));
  assert.throws(() => prepareDesktopData({ ...f.options, env: { YINGYAN_DATA_DIR: path.join(f.source, 'nested'), WHALEOPS_LEGACY_DATA_DIR: f.source } }), /互相嵌套/);
});
test('stale Chromium singleton IPC links are not followed or reused while login data is preserved', t => {
  if (process.platform === 'win32') return t.skip('symlink creation requires Windows host privileges');
  const f = fixture(t);
  fs.symlinkSync('old-host-999999', path.join(f.source, 'collector-browser-sessions/workspace/douyin/SingletonLock'));
  const result = prepareDesktopData(f.options);
  verifyPreserved(f, result);
  assert.equal(fs.existsSync(path.join(f.target, 'collector-browser-sessions/workspace/douyin/SingletonLock')), false);
  assert.equal(fs.lstatSync(path.join(f.source, 'collector-browser-sessions/workspace/douyin/SingletonLock')).isSymbolicLink(), true);
});
test('the launcher starts from migrated data, reuses one service and supports explicit rollback', { timeout: 15_000 }, async t => {
  const f = fixture(t), packageRoot = path.join(f.appData, 'package');
  fs.mkdirSync(path.join(packageRoot, 'runtime/server'), { recursive: true }); fs.mkdirSync(path.join(packageRoot, 'web'));
  fs.writeFileSync(path.join(packageRoot, 'web/index.html'), '<html><title>fixture</title></html>');
  fs.writeFileSync(path.join(packageRoot, 'runtime/server/index.mjs'), `
    import http from 'node:http'; import path from 'node:path'; import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(path.join(process.env.YINGYAN_DATA_DIR, 'whaleops.db'), {readOnly:true});
    const server = http.createServer((req,res) => res.end(JSON.stringify(db.prepare('SELECT balance_micros FROM workspace_credit_account WHERE id=1').get())));
    server.listen(0,'127.0.0.1',()=>console.log('YINGYAN_API_READY http://127.0.0.1:'+server.address().port));
    process.on('message',m=>{if(m.type==='whaleops:register-ui-origin')process.send({type:'whaleops:ui-origin-ready',origin:m.origin,ok:true});});
    process.on('disconnect',()=>{db.close();server.closeAllConnections();server.close(()=>process.exit(0));});
  `);
  const options = { packageRoot, env: { APPDATA: f.appData, WHALEOPS_OPEN_BROWSER: '0' }, args: [], log() {}, onReady() {}, handleSignals: false, startupTimeoutMs: 3000, stopTimeoutMs: 500 };
  const service = await startWindowsService(options);
  try {
    assert.equal(service.dataRoot, f.target);
    const health = await (await fetch(`${service.url}api/health`)).json(); assert.equal(health.balance_micros, 321123456);
    const repeated = await startWindowsService(options); assert.equal(repeated.reused, true);
    assert.equal(fs.existsSync(f.databaseFile), true);
  } finally { await service.stop(); }
  const restored = await startWindowsService({ ...options, args: ['--rollback-data'] });
  assert.equal(restored.restored, true); assert.equal(fs.existsSync(path.join(f.target, 'whaleops.db')), false);
  assert.equal(rows(f.databaseFile, 'workspace_credit_account')[0].balance_micros, 321123456);
});
