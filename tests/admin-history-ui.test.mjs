import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executablePath = [process.env.JINGYU_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium'].filter(Boolean).find(p => fs.existsSync(p));

test('shared histories expose editing and deletion without saving merely on view, and preserve distinct original records', { skip: !executablePath, timeout: 60000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-admin-history-ui-'));
  let browser, vite;
  context.after(async () => { await browser?.close(); await vite?.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const writes = [], errors = [], blocked = [];
  const foreign = { ownerUserId: 'workspace-user', ownerDisplayName: '工作台用户', viewerReadOnly: false, viewerCanDelete: true };
  const conversations = Array.from({ length: 9 }, (_, i) => ({ ...foreign, id: `text-${i}`, title: `成员历史${i}`, model: 'test', updatedAt: '2026-09-16' }));
  const breakdowns = ['甲', '乙'].map((name, i) => ({ ...foreign, id: `breakdown-${i}`, ownerUserId: `member-${i}`, ownerDisplayName: `成员${name}`, stableKey: 'same.mp4:10:100', sourceName: 'same.mp4', transcript: `成员${name}独立文案`, segments: [{ id: 'part', start: 0, end: 1, title: `成员${name}独立剧情`, summary: `成员${name}独立文案` }], facts: { duration: 1, width: 16, height: 9 }, analysisStage: 'ready', updatedAt: '2026-09-16' }));
  const digital = { ...foreign, id: 'digital-a', title: '成员口播历史', status: 'rules-review', script: '已保存口播稿', rules: {}, settings: {}, createdAt: '2026-09-16' };
  const audio = Array.from({ length: 10 }, (_, i) => ({ ...foreign, id: `audio-${i}`, sourceName: `录音${i}`, taskStatus: 'completed', transcriptText: `转写${i}`, model: 'test', createdAt: '2026-09-16' }));
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'), plugins: [react(), { name: 'admin-history-fixture', configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const route = new URL(req.url, 'http://localhost').pathname;
      if (!route.startsWith('/api/')) return next();
      const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
      if (req.method !== 'GET') { writes.push(`${req.method} ${route}`); res.statusCode = 403; return send({ error: 'Fixture forbids writes' }); }
      if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'admin', name: 'Admin', role: 'admin', status: 'admin' } });
      if (route === '/api/settings/provider') return send({ hasApiKey: false, defaultModel: 'test' });
      if (route === '/api/models') return send({ models: [] });
      if (route === '/api/credits/pricing') return send({ pricing: [] });
      if (route === '/api/conversations') return send({ conversations });
      if (route.startsWith('/api/conversations/')) return send({ ...conversations.find(c => route.endsWith(c.id)), messages: [{ role: 'user', content: '成员的问题' }, { role: 'assistant', content: '成员的回答' }], runs: [] });
      if (route === '/api/video-breakdown/records') return send({ records: breakdowns });
      if (route === '/api/video-breakdown/knowledge') return send({ entries: [] });
      if (route === '/api/digital-human-records') return send({ records: [digital] });
      if (route === '/api/audio-transcription-runs') return send({ runs: audio });
      if (route === '/api/collector/records') return send({ records: [] });
      if (route.startsWith('/api/collector/login')) return send({ authenticated: false });
      if (route === '/api/tool-templates/audio-transcription') return send({});
      res.statusCode = 404; send({ error: `Unknown fixture ${route}` });
    });
  } }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
  await new Promise(resolve => vite.httpServer.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(origin) || /^(data|blob):/.test(req.url())) req.continue();
    else { blocked.push(req.url()); req.abort(); }
  });
  await page.evaluateOnNewDocument(() => {
    if (!sessionStorage.getItem('yingyan.workspace-session.admin')) sessionStorage.setItem('yingyan.workspace-session.admin', JSON.stringify({ activeTool: 'text-chat', dataMode: 'resolver' }));
  });
  await page.goto(origin, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.text-history-strip button');
  assert.equal(await page.$$eval('.text-history-strip button', n => n.length), 9, 'history must not be clipped to the first six entries');
  await page.click('.text-history-strip button');
  await page.waitForFunction(() => document.querySelector('.text-messages')?.textContent.includes('成员的回答'));
  assert.equal(await page.$eval('[aria-label="删除对话"]', n => n.disabled), false);
  const openTool = async (group, tool) => {
    if (await page.$eval(`[aria-label="${group}"]`, n => n.getAttribute('aria-expanded') !== 'true')) await page.click(`[aria-label="${group}"]`);
    await page.waitForFunction(label => !document.querySelector(`[aria-label="${label}"]`)?.closest('[inert]'), {}, tool);
    await page.click(`[aria-label="${tool}"]`);
  };
  await openTool('视频工具', '数字人口播');
  await page.waitForSelector('.dh-records-head .dh-filter-tabs button:last-child');
  await page.click('.dh-records-head .dh-filter-tabs button:last-child');
  await page.waitForSelector('.dh-record-row');
  await page.click('.dh-record-row');
  await page.waitForSelector('.dh-detail-page');
  assert.doesNotMatch(await page.$eval('.dh-detail-primary-actions', n => n.textContent), /只读查看/);
  assert.equal(await page.$$eval('.dh-rule-fields button', n => n.every(b => !b.disabled)), true);
  assert.ok(await page.$('.dh-delete-record'));
  await openTool('文字工具', '音频转文字');
  await page.waitForSelector('.audio-history-strip button');
  assert.equal(await page.$$eval('.audio-history-strip button', n => n.length), 10);
  await page.click('.audio-history-strip button');
  assert.equal(await page.$eval('.audio-result-head button', n => n.disabled), false);
  await openTool('数据工具', '爆款视频拆解');
  await page.waitForSelector('.breakdown-history-menu summary', { timeout: 5000 }).catch(async error => {
    throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.$eval('body', n => n.innerText)}`);
  });
  await page.click('.breakdown-history-menu summary');
  assert.equal(await page.$$eval('[aria-label="爆款视频拆解记录"] button', n => n.length), 2, 'same stableKey under two owners must remain two histories');
  await page.$$eval('[aria-label="爆款视频拆解记录"] button', n => n[1].click());
  await page.waitForFunction(() => document.querySelector('.video-breakdown-result')?.textContent.includes('成员乙独立文案'));
  assert.equal(await page.$eval('.breakdown-delete-record', n => n.disabled), false);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.breakdown-history-menu summary');
  assert.equal(await page.$$eval('[aria-label="爆款视频拆解记录"] button', n => n.length), 2);
  assert.deepEqual(writes, [], 'opening histories and reloading must never migrate foreign records, charge models or persist edits');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
});
