import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import electron from 'electron';
import puppeteer from 'puppeteer-core';

const project = fileURLToPath(new URL('..', import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function dbValue(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try { return database.prepare('SELECT value FROM isolated_records').get().value; }
  finally { database.close(); }
}
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-optional-storage-')));
  const appData = path.join(root, 'appData'), runtime = path.join(root, 'runtime');
  const resources = process.env.WHALEOPS_STORAGE_TEST_RESOURCES || '';
  let application;
  fs.mkdirSync(appData);
  const instances = [];
  t.after(async () => {
    for (const instance of instances.toReversed()) await instance.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (resources) {
    assert.equal(path.isAbsolute(resources), true, 'WHALEOPS_STORAGE_TEST_RESOURCES must be an absolute resources directory');
    const archive = path.join(resources, 'app.asar');
    assert.equal(fs.statSync(archive).isFile(), true, 'packaged app.asar must be a regular file');
    application = path.join(root, 'app.asar');
    // Keep the archive intact: extracting it would not prove that the storage
    // worker and its SQLite dependencies load through Electron's ASAR support.
    fs.copyFileSync(archive, application);
    const unpacked = `${archive}.unpacked`;
    if (fs.existsSync(unpacked)) fs.cpSync(unpacked, `${application}.unpacked`, { recursive: true, dereference: true });
    fs.cpSync(path.join(resources, 'runtime'), runtime, { recursive: true, dereference: true });
    assert.equal(fs.existsSync(path.join(runtime, 'node_modules')), true, 'artifact runtime must include its own dependencies');
    const assertNoSymlinks = directory => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false, 'isolated artifact must not depend on checkout symlinks');
        if (entry.isDirectory()) assertNoSymlinks(path.join(directory, entry.name));
      }
    };
    assertNoSymlinks(runtime);
    if (fs.existsSync(`${application}.unpacked`)) assertNoSymlinks(`${application}.unpacked`);
  } else {
    // Default mode deliberately runs copied current source, not an installer.
    application = path.join(root, 'app'); fs.mkdirSync(application);
    fs.cpSync(path.join(project, 'electron'), path.join(application, 'electron'), { recursive: true });
    fs.cpSync(path.join(project, 'dist/client'), path.join(application, 'dist/client'), { recursive: true });
    fs.copyFileSync(path.join(project, 'package.json'), path.join(application, 'package.json'));
    fs.mkdirSync(runtime);
    fs.cpSync(path.join(project, 'server'), path.join(runtime, 'server'), { recursive: true });
    fs.cpSync(path.join(project, 'shared'), path.join(runtime, 'shared'), { recursive: true });
    fs.symlinkSync(path.join(project, 'node_modules'), path.join(runtime, 'node_modules'), 'dir');
  }
  const create = name => {
    const directory = path.join(appData, name); fs.mkdirSync(directory);
    const database = new DatabaseSync(path.join(directory, 'yingyan.db'));
    database.exec('CREATE TABLE isolated_records(value TEXT);');
    database.prepare('INSERT INTO isolated_records VALUES (?)').run(`retained-${name}`);
    database.close(); fs.writeFileSync(path.join(directory, 'original-media.txt'), `media-${name}`);
    return directory;
  };
  return { root, appData, application, runtime, create, instances };
}
async function screenshot(instance, name) {
  const directory = process.env.WHALEOPS_STORAGE_TEST_QA_DIR;
  if (!directory) return;
  assert.equal(path.isAbsolute(directory), true, 'WHALEOPS_STORAGE_TEST_QA_DIR must be an absolute directory');
  fs.mkdirSync(directory, { recursive: true });
  await instance.page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true });
}
async function launch(f, args = []) {
  // A packaged executable loads its own bundle, while the default host
  // Electron loads the intact copied ASAR/source supplied as an argument.
  const executable = process.env.WHALEOPS_STORAGE_TEST_ELECTRON || electron;
  assert.equal(path.isAbsolute(executable), true, 'WHALEOPS_STORAGE_TEST_ELECTRON must be an absolute executable path');
  const child = spawn(executable, [f.application, '--remote-debugging-port=0', ...args], {
    cwd: f.root, env: { ...process.env, ELECTRON_SMOKE: '1', ELECTRON_SMOKE_MANUAL: '1',
      ELECTRON_SMOKE_STORAGE_FLOW: '1', ELECTRON_SMOKE_APP_DATA_DIR: f.appData,
      ELECTRON_SMOKE_DATA_DIR: path.join(f.root, 'unused-smoke-data'),
      ELECTRON_SMOKE_RUNTIME_DIR: f.runtime, ELECTRON_RENDERER_URL: '', ELECTRON_API_EXTERNAL: '0',
      WHALEOPS_LEGACY_DATA_DIR: '', YINGYAN_DATA_DIR: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '', browser, page;
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const deadline = Date.now() + 20000;
  try {
    let match;
    while (!(match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(output))) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Electron did not open isolated test window: ${output.slice(-2000)}`);
      await pause(50);
    }
    browser = await puppeteer.connect({ browserWSEndpoint: match[1] });
    while (!page) {
      page = (await browser.pages()).find(candidate => candidate.url().startsWith('file:'));
      if (Date.now() > deadline) throw new Error('isolated file renderer not available');
      if (!page) await pause(50);
    }
    await page.waitForSelector('.auth-account-panel');
    await page.waitForFunction(() => document.querySelector('.auth-data-entry') && !document.body.textContent.includes('正在连接本机服务'));
    const instance = { child, browser, page, output: () => output, stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const apiUrl = await page.evaluate(async () => {
          const snapshot = await window.desktopApp.storage.getInfo();
          return snapshot.running ? window.desktopApp.waitForApi() : '';
        });
        await page.evaluate(() => window.close()).catch(() => {});
        let timer;
        await Promise.race([
          child.exitCode === null && child.signalCode === null ? once(child, 'exit') : Promise.resolve(),
          new Promise(resolve => { timer = setTimeout(resolve, 10000); }),
        ]).finally(() => clearTimeout(timer));
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); throw new Error('isolated Electron did not cleanly exit'); }
        if (apiUrl) {
          const address = new URL(apiUrl);
          const reachable = await new Promise((resolve, reject) => {
            const socket = createConnection({ host: address.hostname, port: Number(address.port) });
            const timeout = setTimeout(() => { socket.destroy(); reject(new Error('isolated backend shutdown check timed out')); }, 2000);
            const finish = value => { clearTimeout(timeout); socket.destroy(); resolve(value); };
            socket.once('connect', () => finish(true)); socket.once('error', () => finish(false));
          });
          assert.equal(reachable, false, 'owned isolated backend remained running after window close');
        }
      }
      await browser.disconnect();
    } };
    f.instances.push(instance);
    return instance;
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL'); await once(child, 'exit');
    }
    await browser?.disconnect(); throw error;
  }
}
async function clickText(page, label) {
  const clicked = await page.evaluate(label => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label);
    if (!button || button.disabled) return false;
    button.click(); return true;
  }, label);
  assert.equal(clicked, true, `usable button missing: ${label}`);
}
async function waitForLogin(instance, timeout = 20000) {
  try { await instance.page.waitForFunction(() => document.querySelector('.auth-submit')?.disabled === false, { timeout }); }
  catch (error) {
    const visible = await instance.page.$eval('body', element => element.textContent);
    const snapshot = await instance.page.evaluate(() => window.desktopApp.storage.getInfo());
    throw new Error(`${error.message}\nIsolated UI: ${visible}\nState: ${JSON.stringify(snapshot)}\n${instance.output().slice(-2500)}`);
  }
}

test('conflict opens login, cancelling keeps data intact, and selecting old data works without migration', async t => {
  const f = fixture(t), first = f.create('影研 AI'), second = f.create('鲸鱼 AI');
  const before = fs.readFileSync(path.join(first, 'yingyan.db'));
  const instance = await launch(f); t.after(() => instance.stop());
  const { page } = instance;
  assert.equal(await page.$eval('h1', el => el.textContent), '工作台登录');
  assert.equal(await page.$eval('.auth-submit', el => el.disabled), true);
  let info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.status, 'needs-selection'); assert.equal(info.running, false);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  await clickText(page, '管理数据目录'); await page.waitForSelector('.desktop-data-candidates');
  await screenshot(instance, 'storage-conflict-selection');
  await page.click('.desktop-data-candidate input');
  await clickText(page, '使用这份数据（不迁移）');
  await clickText(page, '取消'); await clickText(page, '返回');
  assert.deepEqual(fs.readFileSync(path.join(first, 'yingyan.db')), before);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  await clickText(page, '管理数据目录'); await page.waitForSelector('.desktop-data-candidates');
  await page.click('.desktop-data-candidate input');
  await clickText(page, '使用这份数据（不迁移）'); await clickText(page, '确认使用');
  await waitForLogin(instance);
  info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.dataDirectory, first); assert.equal(info.databaseName, 'yingyan.db'); assert.equal(info.running, true);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  assert.equal(dbValue(path.join(first, 'yingyan.db')), 'retained-影研 AI');
  assert.equal(dbValue(path.join(second, 'yingyan.db')), 'retained-鲸鱼 AI');
  assert.equal(fs.existsSync(path.join(first, 'whaleops.db')), false);
  await screenshot(instance, 'storage-use-existing-success');
  await page.type('input[type=password]', 'jingyu123'); await clickText(page, '登录');
  await page.waitForFunction(() => !document.querySelector('.password-field'), { timeout: 15000 });
  assert.match(await page.$eval('body', el => el.textContent), /激活|授权/);
  await page.waitForSelector('.license-actions');
  await clickText(page, '退出登录'); await waitForLogin(instance);
  await instance.stop();
  const restarted = await launch(f); t.after(() => restarted.stop());
  const retained = await restarted.page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(retained.dataDirectory, first); assert.equal(retained.running, true);
  assert.equal(dbValue(path.join(first, 'yingyan.db')), 'retained-影研 AI');
  await restarted.stop();
  const maintenance = await launch(f, ['--manage-data']);
  assert.equal((await maintenance.page.evaluate(() => window.desktopApp.storage.getInfo())).running, false);
  await clickText(maintenance.page, '继续使用当前数据'); await waitForLogin(maintenance);
  assert.equal((await maintenance.page.evaluate(() => window.desktopApp.storage.getInfo())).dataDirectory, first);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
});

test('a clean install opens login without creating data until explicit confirmation', async t => {
  const f = fixture(t), instance = await launch(f); t.after(() => instance.stop());
  const { page } = instance;
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  await clickText(page, '管理数据目录'); await page.waitForSelector('.desktop-data-tools');
  await page.waitForFunction(() => document.body.textContent.includes('尚未发现已有工作台'));
  await screenshot(instance, 'storage-clean-install-options');
  await clickText(page, '创建新工作台'); await clickText(page, '取消');
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  await clickText(page, '创建新工作台'); await clickText(page, '确认创建');
  await waitForLogin(instance);
  const info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.databaseName, 'whaleops.db'); assert.equal(info.running, true);
  assert.equal(fs.existsSync(path.join(f.appData, '.whaleops-desktop/desktop-api.log')), true);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops/desktop-api.log')), false);
  await screenshot(instance, 'storage-create-success');
});

test('explicit migration from optional login panel preserves original and media', async t => {
  const f = fixture(t), first = f.create('影研 AI'); f.create('鲸鱼 AI');
  const instance = await launch(f); t.after(() => instance.stop());
  const { page } = instance;
  await clickText(page, '管理数据目录'); await page.waitForSelector('.desktop-data-candidates');
  await page.click('.desktop-data-candidate input');
  await clickText(page, '备份并迁移到默认目录');
  await screenshot(instance, 'storage-migration-confirmation');
  await clickText(page, '确认备份并迁移');
  await waitForLogin(instance, 25000);
  const info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.dataDirectory, path.join(f.appData, 'whaleops'));
  assert.equal(info.databaseName, 'whaleops.db');
  assert.equal(dbValue(path.join(info.dataDirectory, 'whaleops.db')), 'retained-影研 AI');
  assert.equal(dbValue(path.join(first, 'yingyan.db')), 'retained-影研 AI');
  assert.equal(fs.readFileSync(path.join(info.dataDirectory, 'original-media.txt'), 'utf8'), 'media-影研 AI');
  assert.equal(fs.readdirSync(f.appData).filter(name => name.startsWith('whaleops.migration-backup-')).length, 1);
  await screenshot(instance, 'storage-migration-success');
  await assert.rejects(page.evaluate(id => window.desktopApp.storage.apply({ id, action: 'use' }), info.candidates[0].id), /运行中的工作台/);
});
