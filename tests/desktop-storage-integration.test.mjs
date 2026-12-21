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
import crypto from 'node:crypto';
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
    await page.waitForFunction(() => {
      const panel = document.querySelector('.desktop-startup-panel, .license-panel, .auth-account-panel');
      return panel && panel.getAttribute('aria-busy') !== 'true' && !document.body.textContent.includes('正在连接本机服务');
    });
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

async function waitForActivation(instance, timeout = 20000) {
  await instance.page.waitForSelector('.license-panel #software-license-code', { timeout });
  assert.equal(await instance.page.$('input[autocomplete="current-password"]'), null, 'first activation must not be preceded by a password form');
}

async function checkNarrowGate(instance, name, actionSelector) {
  const { page } = instance;
  const original = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio }));
  try {
    for (const height of [640, 480]) {
      await page.setViewport({ width: 390, height });
      const layout = await page.evaluate(selector => {
        const button = document.querySelector(selector);
        button.focus({ preventScroll: true });
        button.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const rect = button.getBoundingClientRect();
        return {
          documentFits: document.documentElement.scrollWidth <= innerWidth + 1,
          bodyFits: document.body.scrollWidth <= innerWidth + 1,
          labelFits: button.scrollWidth <= button.clientWidth + 1,
          actionReachable: rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.left >= 0 && rect.right <= innerWidth + 1,
          actionEnabled: !button.disabled,
        };
      }, actionSelector);
      assert.deepEqual(layout, { documentFits: true, bodyFits: true, labelFits: true, actionReachable: true, actionEnabled: true }, `${name} must remain usable at 390×${height}`);
      await screenshot(instance, `${name}-narrow${height === 480 ? '-short' : ''}`);
    }
  } finally {
    await page.setViewport(original);
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.auth-screen')?.scrollTo(0, 0); });
  }
}

async function activateFixture(instance) {
  await waitForActivation(instance);
  const info = await instance.page.evaluate(() => window.desktopApp.storage.getInfo());
  const pair = crypto.generateKeyPairSync('ed25519');
  // Trust only this isolated test issuer. Never use or distribute a real signing
  // key; the private key stays in this process and all files live under fixture().
  fs.writeFileSync(path.join(info.dataDirectory, 'license-signing-public.pem'), pair.publicKey.export({ type: 'spki', format: 'pem' }));
  const deviceId = await instance.page.$eval('.license-device code', element => element.textContent.trim());
  assert.match(deviceId, /^WO-(MAC|WIN)-1-[A-F0-9]{64}$/);
  const now = Date.now();
  const bytes = Buffer.from(JSON.stringify({ v: 1, kind: 'software', iss: 'jingyu-ai', jti: crypto.randomUUID(), iat: now, exp: now + 3600000, days: 1, deviceId }));
  const code = `WHALE-A1.${bytes.toString('base64url')}.${crypto.sign(null, bytes, pair.privateKey).toString('base64url')}`;
  await instance.page.type('#software-license-code', code);
  await instance.page.click('.license-primary');
  await waitForLogin(instance);
  assert.equal(await instance.page.$('.license-panel'), null);
  assert.equal(await instance.page.$eval('input[type=password]', element => element.value), '');
  assert.equal(await instance.page.$eval('h1', element => element.textContent), '工作台登录');
  const db = new DatabaseSync(path.join(info.dataDirectory, info.databaseName), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM software_license_redemptions').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM auth_sessions').get().count, 0, 'activation must not create or reuse an authenticated session');
  } finally { db.close(); }
}

test('conflict opens setup, cancelling keeps data intact, and selecting old data works without migration', async t => {
  const f = fixture(t), first = f.create('影研 AI'), second = f.create('鲸鱼 AI');
  const before = fs.readFileSync(path.join(first, 'yingyan.db'));
  const instance = await launch(f); t.after(() => instance.stop());
  const { page } = instance;
  assert.equal(await page.$('input[type=password]'), null);
  assert.equal(await page.$('.auth-submit'), null);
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
  await waitForActivation(instance);
  info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.dataDirectory, first); assert.equal(info.databaseName, 'yingyan.db'); assert.equal(info.running, true);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  assert.equal(dbValue(path.join(first, 'yingyan.db')), 'retained-影研 AI');
  assert.equal(dbValue(path.join(second, 'yingyan.db')), 'retained-鲸鱼 AI');
  assert.equal(fs.existsSync(path.join(first, 'whaleops.db')), false);
  await screenshot(instance, 'storage-use-existing-success');
  await activateFixture(instance);
  await instance.stop();
  const restarted = await launch(f); t.after(() => restarted.stop());
  await waitForLogin(restarted);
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

test('a clean install explicitly creates data, activates before login and retains activation after restart', async t => {
  const f = fixture(t), instance = await launch(f); t.after(() => instance.stop());
  const { page } = instance;
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  assert.equal(await page.$eval('.desktop-startup-panel h1', element => element.textContent), '首次设置');
  assert.equal(await page.$('input[type=password]'), null);
  assert.equal(await page.$('.auth-submit'), null);
  assert.equal(await page.$eval('[data-action="create-workspace"]', element => element.disabled), false);
  await screenshot(instance, 'storage-first-run');
  await checkNarrowGate(instance, 'storage-first-run', '[data-action="create-workspace"]');
  await clickText(page, '选择已有工作台'); await page.waitForSelector('.desktop-data-tools');
  await page.waitForFunction(() => document.body.textContent.includes('尚未发现已有工作台'));
  await screenshot(instance, 'storage-clean-install-options');
  await clickText(page, '创建新工作台'); await clickText(page, '取消');
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops')), false);
  await clickText(page, '返回');
  await clickText(page, '创建工作台并继续');
  await waitForActivation(instance);
  const info = await page.evaluate(() => window.desktopApp.storage.getInfo());
  assert.equal(info.databaseName, 'whaleops.db'); assert.equal(info.running, true);
  assert.equal(fs.existsSync(path.join(f.appData, '.whaleops-desktop/desktop-api.log')), true);
  assert.equal(fs.existsSync(path.join(f.appData, 'whaleops/desktop-api.log')), false);
  assert.equal(fs.existsSync(path.join(info.dataDirectory, 'license-signing-private.pem')), false, 'checking a fresh license must not generate a signing private key');
  await screenshot(instance, 'storage-create-activation');
  await checkNarrowGate(instance, 'storage-create-activation', '.license-primary');
  await activateFixture(instance);
  await screenshot(instance, 'storage-create-success');
  await instance.stop();
  const restarted = await launch(f);
  await waitForLogin(restarted);
  assert.equal(await restarted.page.$('.license-panel'), null);
  assert.equal((await restarted.page.evaluate(() => window.desktopApp.storage.getInfo())).dataDirectory, info.dataDirectory);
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
  await waitForActivation(instance, 25000);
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
