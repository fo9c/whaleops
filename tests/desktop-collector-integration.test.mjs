import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createConnection } from 'node:net';
import puppeteer from 'puppeteer-core';
import { CollectorLoginState } from '../server/collector-login-state.mjs';

const require = createRequire(import.meta.url);
const { launchLocalApi } = require('../electron/local-api.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const appBundle = process.env.WHALEOPS_COLLECTOR_TEST_APP;
const qaDirectory = process.env.WHALEOPS_COLLECTOR_TEST_QA_DIR;
const expectOldFailure = process.env.WHALEOPS_COLLECTOR_EXPECT_OLD_FAILURE === '1';
const checkLogin = process.env.WHALEOPS_COLLECTOR_LOGIN_CHECK === '1';
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function clickText(page, label) {
  const clicked = await page.evaluate(label => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label && button.getClientRects().length);
    if (!button || button.disabled) return false;
    button.click(); return true;
  }, label);
  assert.equal(clicked, true, `usable button missing: ${label}`);
}

test('installed Mac file renderer plays modern/legacy archives and saves independently through a real native panel', {
  skip: !appBundle || process.platform !== 'darwin', timeout: 300000,
}, async t => {
  assert.equal(path.isAbsolute(appBundle), true);
  if (qaDirectory) { assert.equal(path.isAbsolute(qaDirectory), true); fs.mkdirSync(qaDirectory, { recursive: true }); }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-collector-installed-')));
  const application = path.join(root, 'whaleops.app');
  // macOS framework bundles require their original relative symlink layout.
  // Dereferencing Versions/Current breaks ICU discovery in helper processes.
  execFileSync('/usr/bin/ditto', [appBundle, application]);
  const resources = path.join(application, 'Contents/Resources');
  const runtime = path.join(resources, 'runtime');
  const executable = path.join(application, 'Contents/MacOS/whaleops');
  const dataDirectory = path.join(root, 'business-data');
  const exportDirectory = path.join(root, 'exported');
  fs.mkdirSync(exportDirectory);
  if (checkLogin) {
    const profileRoot = path.join(dataDirectory, 'collector-browser-sessions');
    const profile = path.join(profileRoot, 'workspace', 'douyin');
    fs.mkdirSync(profile, { recursive: true });
    new CollectorLoginState(profileRoot, profile).save([
      { name: 'sessionid', value: 'packaged-isolated-test-only', domain: '.douyin.com', path: '/', secure: true, expires: -1 },
      { name: 'uid_tt', value: 'packaged-user-only', domain: '.douyin.com', path: '/', expires: -1 },
    ]);
  }
  let fixtureApi, child, browser, page, apiUrl = '', output = '';
  t.after(async () => {
    await fixtureApi?.stop();
    if (child && child.exitCode === null && child.signalCode === null) {
      await page?.evaluate(() => window.close()).catch(() => {});
      await Promise.race([once(child, 'exit'), pause(10000)]);
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); }
    }
    await browser?.disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const capability = randomBytes(32).toString('hex');
  fixtureApi = await launchLocalApi({ executable, serverPath: path.join(runtime, 'server/index.mjs'), dataDirectory,
    packaged: true, requireAppLicense: false, fileOriginToken: capability });
  const loginResponse = await fetch(`${fixtureApi.url}/api/auth/login`, { method: 'POST', headers: {
    Origin: 'null', 'X-Desktop-Origin-Token': capability, 'X-Auth-Transport': 'header', 'X-Device-ID': 'packaged-collector-fixture', 'content-type': 'application/json',
  }, body: JSON.stringify({ password: 'jingyu123' }) });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(typeof login.sessionToken, 'string');
  const headers = { Origin: 'null', 'X-Desktop-Origin-Token': capability, 'X-Auth-Transport': 'header', 'X-Device-ID': 'packaged-collector-fixture',
    'X-Session-Token': login.sessionToken, 'content-type': 'application/json' };
  const ownerKey = createHash('sha256').update(login.user.id).digest('hex').slice(0, 32);
  const mediaDirectory = path.join(dataDirectory, 'collector-media');
  fs.mkdirSync(path.join(mediaDirectory, ownerKey), { recursive: true });
  const assets = {};
  for (const [id, width, height, legacy] of [['a', 320, 568, false], ['b', 640, 1136, false], ['c', 320, 568, true], ['d', 640, 1136, true]]) {
    const mediaId = id.repeat(64);
    const file = path.join(legacy ? mediaDirectory : path.join(mediaDirectory, ownerKey), `${mediaId}.mp4`);
    execFileSync(process.env.WHALEOPS_TEST_FFMPEG || '/opt/homebrew/bin/ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=24`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-movflags', '+faststart', file,
    ]);
    assets[id] = { id: mediaId, localUrl: legacy ? `yingyan-media://asset/${mediaId}.mp4` : `/api/collector/media/${mediaId}`,
      fileName: `${mediaId}.mp4`, mimeType: 'video/mp4', bytes: fs.statSync(file).size,
      quality: { width, height, codec: 'h264' }, file };
  }
  const records = [];
  for (const [name, contentId, preview, download] of [
    ['现代归档验收测试', '7668625180025249899', assets.a, assets.b],
    ['旧版归档验收测试', '7615519456950029413', assets.c, assets.d],
  ]) {
    const response = await fetch(`${fixtureApi.url}/api/collector/records`, { method: 'POST', headers, body: JSON.stringify({
      url: `https://www.douyin.com/video/${contentId}`, result: { ok: true, state: 'resolved',
        metadata: { id: contentId, title: name, description: '合成测试片，用于安装包预览和另存验收，不含真实客户数据。',
          author: { nickname: '安装包隔离测试' }, durationMs: 2000, width: 320, height: 568 },
        localAsset: preview, downloadAsset: download },
    }) });
    assert.equal(response.status, 201); records.push((await response.json()).record);
  }
  const mediaUrl = `${fixtureApi.url}/api/collector/media/${assets.a.id}`;
  const head = await fetch(mediaUrl, { method: 'HEAD', headers });
  if (!expectOldFailure) {
    assert.equal(head.status, 200); assert.equal(head.headers.get('content-type'), 'video/mp4');
    assert.equal(Number(head.headers.get('content-length')), assets.a.bytes); assert.equal((await head.arrayBuffer()).byteLength, 0);
  }
  const partial = await fetch(mediaUrl, { headers: { ...headers, Range: 'bytes=0-15' } });
  assert.equal(partial.status, 206); assert.equal((await partial.arrayBuffer()).byteLength, 16);
  assert.equal((await fetch(mediaUrl, { method: 'HEAD', headers: { Origin: 'null', 'X-Desktop-Origin-Token': capability } })).status, 401);
  await fixtureApi.stop(); fixtureApi = null;
  // This license exists only in the generated disposable fixture. The release
  // still uses its ordinary activation gate and never receives a bypass.
  const database = new DatabaseSync(path.join(dataDirectory, 'whaleops.db'));
  database.prepare('INSERT INTO software_license_state VALUES (1, ?)').run(Date.now() + 86400000);
  database.close();
  child = spawn(executable, ['--remote-debugging-port=0'], { cwd: root, env: {
    ...process.env, ELECTRON_SMOKE: '1', ELECTRON_SMOKE_MANUAL: '1', ELECTRON_SMOKE_STORAGE_FLOW: '0',
    ELECTRON_SMOKE_APP_DATA_DIR: path.join(root, 'shell-data'), ELECTRON_SMOKE_DATA_DIR: dataDirectory,
    ELECTRON_SMOKE_RUNTIME_DIR: runtime, ELECTRON_RENDERER_URL: '', ELECTRON_API_EXTERNAL: '0',
    WHALEOPS_LEGACY_DATA_DIR: '', YINGYAN_DATA_DIR: '',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(`PACKAGED_FIXTURE_APP: ${application}`);
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const deadline = Date.now() + 25000;
  let endpoint;
  while (!(endpoint = /DevTools listening on (ws:\/\/[^\s]+)/.exec(output)?.[1])) {
    if (child.exitCode !== null || child.signalCode !== null || Date.now() > deadline) throw new Error(`packaged app failed to start: ${output.slice(-2000)}`);
    await pause(50);
  }
  browser = await puppeteer.connect({ browserWSEndpoint: endpoint, defaultViewport: null });
  try {
    const target = await browser.waitForTarget(target => target.type() === 'page' && target.url().startsWith('file:'), { timeout: 60000 });
    page = await target.page();
  } catch {
    throw new Error(`packaged file renderer missing: ${JSON.stringify(browser.targets().map(target => ({ type: target.type(), url: target.url() })))}\n${output.slice(-3500)}\n${fs.existsSync(path.join(dataDirectory, 'desktop-renderer.log')) ? fs.readFileSync(path.join(dataDirectory, 'desktop-renderer.log'), 'utf8').slice(-3500) : ''}`);
  }
  const failures = [], mediaResponses = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => {
    if (response.url().startsWith('yingyan-media://preview/')) mediaResponses.push({ status: response.status(), headers: response.headers() });
  });
  await page.waitForSelector('input[type=password]');
  await page.waitForFunction(() => document.querySelector('.auth-submit')?.disabled === false);
  await page.type('input[type=password]', 'jingyu123'); await clickText(page, '登录');
  await page.waitForFunction(() => !document.querySelector('.auth-account-panel'));
  apiUrl = await page.evaluate(() => window.desktopApp.waitForApi());
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === '数据工具' && button.getClientRects().length));
  await clickText(page, '数据工具'); await clickText(page, '视频采集');
  await page.waitForSelector('.data-records-rail > button');
  let loginCheck = null;
  if (checkLogin) {
    const loggedIn = () => page.waitForFunction(() => document.querySelector('.data-login-state')?.textContent === '已登录', { timeout: 20000, polling: 100 });
    await loggedIn();
    await clickText(page, '爆款视频拆解'); await clickText(page, '视频采集');
    await loggedIn();
    await clickText(page, '首页'); await clickText(page, '视频采集');
    await loggedIn();
    if (qaDirectory) await page.screenshot({ path: path.join(qaDirectory, 'packaged-login-return.png'), fullPage: true });
    // Render the confirmation/closing/error cycle with controlled API replies.
    // Real Edge profile recovery above uses the packaged backend; this subcase
    // deliberately does not fetch Douyin or use a real account.
    const calls = [];
    let needsLogin = true;
    await page.setRequestInterception(true);
    const intercept = async request => {
      const url = new URL(request.url());
      let body, status = 200;
      const access = { state: 'authenticated', authenticated: true, windowOpen: false, platform: 'douyin', platformLabel: '抖音' };
      if (url.pathname === '/api/collector/parse') body = { platform: 'douyin', platformLabel: '抖音', contentId: '7668625180025249899', canonicalUrl: 'https://www.douyin.com/video/7668625180025249899', access: { ...access, authenticated: false, state: 'login_required' } };
      else if (url.pathname === '/api/collector/resolve') {
        calls.push('resolve');
        if (needsLogin) { status = 428; body = { code: 'login_required', error: 'fixture requires login' }; }
        else body = { ok: true, ...records[0].result, record: records[0] };
      } else if (url.pathname === '/api/collector/login/start') { calls.push('start'); body = access; }
      else if (url.pathname === '/api/collector/login/close') { calls.push('close'); needsLogin = false; body = { ...access, windowClosed: true }; }
      if (body) await request.respond({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': 'null', 'Access-Control-Allow-Credentials': 'true' }, body: JSON.stringify(body) });
      else await request.continue();
    };
    page.on('request', intercept);
    await clickText(page, '开始采集');
    await page.waitForSelector('.data-login-dialog');
    await clickText(page, '打开抖音登录窗口');
    await page.waitForFunction(() => document.querySelector('.data-login-dialog')?.textContent.includes('关闭登录窗口并继续采集'), { polling: 100 });
    assert.deepEqual(calls, ['resolve', 'start']);
    if (qaDirectory) await page.screenshot({ path: path.join(qaDirectory, 'packaged-login-confirmation.png'), fullPage: true });
    await clickText(page, '关闭登录窗口并继续采集');
    await page.waitForFunction(() => !document.querySelector('.data-login-dialog'), { polling: 100 });
    await page.waitForSelector('.data-video-result');
    assert.deepEqual(calls, ['resolve', 'start', 'close', 'resolve']);
    page.off('request', intercept); await page.setRequestInterception(false);
    await clickText(page, '首页'); await clickText(page, '视频采集'); await loggedIn();
    loginCheck = { restoredByPackagedBackend: true, routeReturns: 3, confirmationRequiresUser: true, closeBeforeResolve: true, mockedCollectionOnly: true };
  }
  if (expectOldFailure) {
    await page.evaluate(() => [...document.querySelectorAll('.data-records-rail > button')].find(button => button.textContent.includes('现代归档')).click());
    await page.waitForSelector('.data-video-result');
    await pause(1500);
    const oldPreview = await page.evaluate(() => ({
      title: document.querySelector('.data-result-title')?.textContent,
      hasPlayer: Boolean(document.querySelector('.data-media-stage > video')),
      playerSource: document.querySelector('.data-media-stage > video')?.currentSrc || '',
      readyState: document.querySelector('.data-media-stage > video')?.readyState || 0,
      mediaError: document.querySelector('.data-media-stage > video')?.error?.code || null,
      downloadDisabled: [...document.querySelectorAll('.data-result-actions button')].find(button => button.textContent.trim() === '下载视频')?.disabled,
      unavailable: document.querySelector('.data-media-unavailable')?.textContent,
    }));
    assert.ok(oldPreview.readyState < 2, 'original package should not decode this archived video');
    assert.match(oldPreview.title, /现代归档验收测试/);
    if (qaDirectory) {
      await page.screenshot({ path: path.join(qaDirectory, 'original-v4-3-media-failure.png'), fullPage: true });
      fs.writeFileSync(path.join(qaDirectory, 'original-v4-3-result.json'), `${JSON.stringify({ renderer: 'file:', originalPackage: true, backendGet: 206, backendHead: head.status, ...oldPreview }, null, 2)}\n`);
    }
    return;
  }
  const result = { renderer: 'file:', outsideCheckout: true, sourceRecords: 2, backendHead: 200, backendRange: 206, unauthorizedHead: 401, loginCheck, playback: [], failures };
  for (const [name, asset] of [['现代归档验收测试', assets.a], ['旧版归档验收测试', assets.c]]) {
    await page.evaluate(name => [...document.querySelectorAll('.data-records-rail > button')].find(button => button.textContent.includes(name)).click(), name);
    await page.waitForFunction(() => { const video = document.querySelector('.data-media-stage > video'); return video?.readyState >= 2 && video.videoWidth > 0; }, { timeout: 15000 });
    const details = await page.evaluate(async () => {
      const video = document.querySelector('.data-media-stage > video'); video.muted = true;
      await video.play(); await new Promise(resolve => setTimeout(resolve, 450)); video.pause();
      return { readyState: video.readyState, width: video.videoWidth, height: video.videoHeight, duration: video.duration,
        time: video.currentTime, source: video.currentSrc, error: video.error?.code || null };
    });
    assert.match(details.source, /^yingyan-media:\/\/preview\/[a-f0-9]{32}$/); assert.equal(details.width, 320);
    assert.equal(details.height, 568); assert.ok(details.time > 0); assert.equal(details.error, null);
    result.playback.push({ name, ...details, source: 'opaque native preview handle', bytes: asset.bytes });
  }
  await page.evaluate(() => [...document.querySelectorAll('.data-records-rail > button')].find(button => button.textContent.includes('现代归档')).click());
  await page.waitForFunction(() => document.querySelector('.data-media-stage > video')?.readyState >= 2);
  if (qaDirectory) await page.screenshot({ path: path.join(qaDirectory, 'packaged-playback.png'), fullPage: true });
  // Only the synthetic preview is made temporarily unavailable. The separate
  // highest-quality download archive stays intact, like the customer symptom.
  await page.evaluate(() => [...document.querySelectorAll('.data-records-rail > button')].find(button => button.textContent.includes('旧版归档')).click());
  fs.renameSync(assets.a.file, `${assets.a.file}.unavailable`);
  await page.evaluate(() => [...document.querySelectorAll('.data-records-rail > button')].find(button => button.textContent.includes('现代归档')).click());
  await page.waitForSelector('.data-media-feedback[role=alert]');
  assert.match(await page.$eval('.data-media-feedback', element => element.textContent), /文件不存在/);
  assert.equal(await page.$eval('.data-result-actions button.primary', element => element.disabled), false);
  result.previewFailure = 'missing preview has explicit error; archived highest-quality download remains enabled';
  if (qaDirectory) await page.screenshot({ path: path.join(qaDirectory, 'packaged-preview-error.png'), fullPage: true });
  await clickText(page, '下载视频');
  console.log(`NATIVE_SAVE_DIALOG: save to ${path.join(exportDirectory, '原生保存验收.mp4')}`);
  await page.waitForSelector('.data-save-outcome span[title]', { timeout: 120000 });
  const savedPath = await page.$eval('.data-save-outcome span[title]', element => element.textContent);
  assert.equal(path.dirname(savedPath), exportDirectory);
  assert.equal(fs.statSync(savedPath).size, assets.b.bytes);
  assert.equal(digest(savedPath), digest(assets.b.file), 'download must save highest-quality archive, not preview');
  result.saved = { bytes: fs.statSync(savedPath).size, sha256: digest(savedPath), highestQuality: true, nativePanel: true, fileName: path.basename(savedPath) };
  await clickText(page, '在 Finder 中显示');
  result.finderReveal = true;
  if (qaDirectory) await page.screenshot({ path: path.join(qaDirectory, 'packaged-native-save.png'), fullPage: true });
  await clickText(page, '下载视频');
  console.log('NATIVE_SAVE_CANCEL: cancel the second native save panel');
  // Finder can cover the app after Reveal. RAF polling stops in an occluded
  // Electron renderer; timer polling observes the settled state regardless.
  await page.waitForFunction(() => [...document.querySelectorAll('.data-result-actions button')].some(button => button.textContent.trim() === '下载视频' && !button.disabled), { timeout: 120000, polling: 100 });
  assert.equal(await page.$('.data-save-outcome span[title]'), null);
  assert.equal(fs.readdirSync(exportDirectory).length, 1);
  result.cancellation = 'no success notice and no additional file';
  fs.renameSync(`${assets.a.file}.unavailable`, assets.a.file);
  await clickText(page, '重试预览');
  await page.waitForFunction(() => document.querySelector('.data-media-stage > video')?.readyState >= 2, { timeout: 15000, polling: 100 });
  assert.equal(await page.$('.data-media-feedback'), null);
  result.previewRetry = 'restored archive loads successfully without re-collecting';
  result.mediaResponses = mediaResponses.map(({ status, headers }) => ({ status, contentType: headers['content-type'], contentRange: headers['content-range'] }));
  assert.ok(mediaResponses.some(response => response.status === 206));
  assert.deepEqual(failures, []);
  await page.evaluate(() => window.close());
  await Promise.race([once(child, 'exit'), pause(10000)]);
  assert.notEqual(child.exitCode, null, 'owned test app should exit normally');
  const address = new URL(apiUrl);
  const reachable = await new Promise(resolve => {
    const socket = createConnection({ host: address.hostname, port: Number(address.port) });
    const timer = setTimeout(() => { socket.destroy(); resolve(true); }, 2000);
    socket.once('connect', () => { clearTimeout(timer); socket.destroy(); resolve(true); });
    socket.once('error', () => { clearTimeout(timer); resolve(false); });
  });
  assert.equal(reachable, false); result.ownedBackendStopped = true;
  if (qaDirectory) fs.writeFileSync(path.join(qaDirectory, 'packaged-collector-result.json'), `${JSON.stringify(result, null, 2)}\n`);
});
