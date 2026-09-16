import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const browserPath = [process.env.JINGYU_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
const record = (id, ownerUserId, sourceName) => ({ id, ownerUserId, sourceName, stableKey: 'same-source-key', createdAt: '2026-09-15T01:00:00Z', updatedAt: '2026-09-16T01:00:00Z', analysisStatus: 'ready', analysisStage: 'ready', facts: { duration: 10, width: 100, height: 100, transcriptSource: 'asr' }, transcript: '测试口播', segments: [{ id: 's1', title: '测试片段', start: 0, end: 10, summary: '测试内容' }] });

test('breakdown delete UI: admin confirmation, failure recovery, cache safety and member visibility', { skip: !browserPath, timeout: 60000 }, async context => {
  // Isolated fixture only: no application backend, real records or model calls.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-breakdown-ui-'));
  let browser, vite;
  context.after(async () => { await browser?.close(); await vite?.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const state = { user: { id: 'admin', role: 'admin', name: 'Admin', status: 'admin' }, failDelete: false, exposeForeign: false };
  const records = new Map([['foreign', record('foreign', 'member', '成员案例.mp4')], ['own', record('own', 'admin', '管理员案例.mp4')]]);
  const deleted = new Map([['stale', 'admin']]), writes = [], unexpected = [];
  vite = await createServer({ root: process.cwd(), configFile: false, cacheDir: path.join(scratch, '.vite'), plugins: [react(), { name: 'isolated-breakdown-api', configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const route = new URL(req.url, 'http://127.0.0.1').pathname;
      if (!route.startsWith('/api/')) return next();
      const send = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (req.method !== 'GET') writes.push({ method: req.method, route });
      if (route === '/api/auth/session') return send({ authenticated: true, user: state.user });
      if (route === '/api/settings/provider') return send({ hasApiKey: false });
      if (route === '/api/tool-templates/audio-transcription') return send({ tool: { modelGroups: [] } });
      if (route === '/api/credits/pricing') return send({ pricing: [] });
      if (route === '/api/collector/records') return send({ records: [] });
      if (route === '/api/video-breakdown/records' && req.method === 'GET') return send({ records: [...records.values()].filter(item => state.user.role === 'admin' || state.exposeForeign || item.ownerUserId === state.user.id).map(item => ({ ...item, viewerReadOnly: item.ownerUserId !== state.user.id, ownerDisplayName: item.ownerUserId === 'admin' ? 'Admin' : '成员甲' })), deletedRecordIds: [...deleted].filter(([, owner]) => owner === state.user.id).map(([id]) => id) });
      if (route.startsWith('/api/video-breakdown/records/') && req.method === 'DELETE') {
        if (state.failDelete) return send({ error: '测试删除拒绝' }, 403);
        const id = route.split('/').at(-1), current = records.get(id);
        if (!current) return send({ error: 'not found' }, 404);
        deleted.set(id, current.ownerUserId); records.delete(id); return send({ ok: true, id });
      }
      unexpected.push(`${req.method} ${route}`); send({ error: 'No model or unexpected API calls permitted' }, 501);
    });
  } }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
  await new Promise((resolve, reject) => { vite.httpServer.once('error', reject); vite.httpServer.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking'] });
  const page = await browser.newPage(), errors = [];
  await page.setViewport({ width: 1500, height: 1000 });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', req => req.url().startsWith(origin) || /^(data:|blob:)/.test(req.url()) ? req.continue() : req.abort());
  await page.evaluateOnNewDocument(stale => {
    for (const id of ['admin', 'member']) sessionStorage.setItem(`yingyan.workspace-session.${id}`, JSON.stringify({ activeTool: 'data-collect', dataMode: 'breakdown' }));
    if (!localStorage.getItem('test-seeded')) { localStorage.setItem('yingyan.video-breakdown.records:admin', JSON.stringify([stale])); localStorage.setItem('test-seeded', '1'); }
  }, record('stale', 'admin', '已删除旧缓存.mp4'));
  await page.goto(origin, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.breakdown-delete-record');
  await page.setViewport({ width: 650, height: 900 });
  assert.ok(await page.$eval('.breakdown-delete-record', node => { const button = node.getBoundingClientRect(), header = node.closest('header').getBoundingClientRect(); return button.right <= innerWidth && button.left >= header.left && button.right <= header.right; }), 'delete action remains visible in narrow previews');
  await page.setViewport({ width: 1500, height: 1000 });
  assert.match(await page.$eval('.data-ai-breakdown-button', n => n.textContent), /他人记录/);
  assert.equal(await page.$eval('.data-ai-breakdown-button', n => n.disabled), true, 'admin cannot re-analyze foreign records');
  assert.equal(writes.length, 0, 'deleted local cache is filtered before migration');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('yingyan.video-breakdown.records:admin')).some(item => item.id === 'stale')), false);
  // Put an administrator-owned media marker under the same source key.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('yingyan-video-breakdown-media', 2);
    request.onsuccess = () => { const db = request.result; const tx = db.transaction('videos', 'readwrite'); tx.objectStore('videos').put({ sentinel: 'own-cache' }, 'admin:same-source-key'); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = reject; };
    request.onerror = reject;
  }));
  let confirmation = '';
  page.once('dialog', dialog => { confirmation = dialog.message(); return dialog.dismiss(); });
  await page.click('.breakdown-delete-record');
  assert.match(confirmation, /成员甲/); assert.match(confirmation, /保留服务器原视频归档/);
  assert.equal(writes.length, 0, 'canceling confirmation never sends DELETE');
  state.failDelete = true;
  page.once('dialog', dialog => dialog.accept()); await page.click('.breakdown-delete-record');
  await page.waitForFunction(() => !document.querySelector('.breakdown-delete-record')?.disabled);
  assert.ok(records.has('foreign'), 'failed deletion leaves the record visible');
  assert.equal(await page.$$eval('.breakdown-history-menu nav button', nodes => nodes.length), 2);
  state.failDelete = false;
  page.once('dialog', dialog => dialog.accept()); await page.click('.breakdown-delete-record');
  await page.waitForFunction(() => document.querySelectorAll('.breakdown-history-menu nav button').length === 1);
  assert.equal(records.has('foreign'), false);
  const cached = await page.evaluate(() => new Promise(resolve => { const request = indexedDB.open('yingyan-video-breakdown-media', 2); request.onsuccess = () => { const db = request.result; const get = db.transaction('videos').objectStore('videos').get('admin:same-source-key'); get.onsuccess = () => { db.close(); resolve(get.result); }; }; }));
  assert.deepEqual(cached, { sentinel: 'own-cache' }, 'foreign deletion does not remove admin media with the same stable key');
  page.once('dialog', dialog => dialog.accept()); await page.click('.breakdown-delete-record');
  await page.waitForSelector('.breakdown-empty');
  assert.match(await page.$eval('.breakdown-empty', n => n.textContent), /等待视频素材/);
  assert.equal(records.size, 0);
  records.set('member-own', record('member-own', 'member', '本人案例.mp4'));
  state.user = { id: 'member', role: 'member', name: '成员甲', status: 'active' };
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.breakdown-delete-record');
  page.once('dialog', dialog => dialog.accept()); await page.click('.breakdown-delete-record');
  await page.waitForFunction(() => !document.querySelector('.breakdown-delete-record'));
  assert.equal(records.size, 0, 'member retains own deletion action');
  records.set('other', record('other', 'another-member', '他人案例.mp4')); state.exposeForeign = true;
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelector('.data-ai-breakdown-button')?.textContent.includes('他人记录'));
  assert.equal(await page.$('.breakdown-delete-record'), null, 'even a foreign history response exposes no member delete action');
  assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
});
