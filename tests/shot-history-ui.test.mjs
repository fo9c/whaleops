import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executablePath = [process.env.JINGYU_TEST_BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].filter(Boolean).find(candidate => fs.existsSync(candidate));
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const transcript = '保留这句原始口播，不得改写。';
const newPrompt = '新生成的原始完整提示词\n0—1 秒：完整展示产品，口播保持原文。';
const menu = '.shot-history-menu';
const prompt = '.shot-prompt-card pre.prompt-content-surface';
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ShotTimelineWorkspace } from '/src/ShotTimelineWorkspace.jsx';
import '/src/styles.css';
import '/src/video-workspace.css';
import '/src/typography-system.css';
import '/src/upload-dropzone-system.css';
window.fixtureNotifications = [];
createRoot(document.getElementById('root')).render(
  <main className="main-shell shot-timeline-main" style={{width:'100%',height:'100%',margin:0,padding:18}}>
    <ShotTimelineWorkspace notify={text => window.fixtureNotifications.push(text)} openSettings={() => {}}/>
  </main>
);
`;

function analysisFor(text, shots = [{ id: 'shot-1', start: 0, end: 1, transcript }]) {
  return { summary: `已保存的结构：${text.split('\n')[0]}`, replicaPrompt: text, frameCount: shots.length,
    providerCallCount: 2, evidenceWarnings: ['画面中的细小包装字无法可靠辨认。'], negativePrompt: ['不添加字幕'],
    sections: [{ id: 'section-1', title: '产品展示', start: 0, end: 1, shotIds: shots.map(shot => shot.id),
      visual: '固定机位完整展示蓝色产品', spokenText: transcript, onScreenText: ['真实包装标识'], prompt: '保留原始产品与机位。' }],
    analyzedShots: shots.map(shot => ({ ...shot, subject: '蓝色产品', scene: '白色桌面', action: '缓慢展示', onScreenText: ['真实包装标识'] })),
  };
}

function savedRecord(id, label, owner = 'other-owner') {
  const text = `${label}保存的完整提示词\n历史原文，保持\n原始换行。`;
  return { id, ownerUserId: owner, owner: { id: owner, name: owner === 'other-owner' ? '历史成员' : '当前成员' },
    status: 'completed', createdAt: '2026-09-17T02:00:00.000Z', updatedAt: '2026-09-17T02:01:00.000Z',
    source: { name: `${label}${'历史视频文件名'.repeat(8)}.mp4`, url: `/api/fixture-media/${id}.mp4`, duration: 1, width: 160, height: 90 },
    prompt: text, transcript, transcriptSegments: [{ start: .1, end: .8, text: transcript }],
    warning: '这条历史记录的语音证据有一处不清晰。', scanRate: 4, transcriptionRunId: 'saved-asr',
    shots: [{ id: 'shot-1', index: 1, start: 0, end: 1, time: .5, text: transcript, frame: pixel }],
    analysis: analysisFor(text), ownerDisplayName: owner === 'other-owner' ? '历史成员' : '当前成员',
    viewerReadOnly: owner !== 'fixture-user', canEdit: owner === 'fixture-user', canDelete: false,
  };
}

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function clickText(page, selector, value) {
  const buttons = await page.$$(selector);
  for (const button of buttons) {
    if (await button.evaluate((node, text) => node.textContent.includes(text) && !node.disabled, value)) {
      await button.click();
      return;
    }
  }
  throw new Error(`Missing enabled ${selector} with text ${value}`);
}

async function openHistory(page) {
  if (!await page.$(menu)) await page.click('button[aria-label="拆解记录"]');
  await page.waitForSelector(menu, { visible: true });
}

async function selectRecord(page, id) {
  await openHistory(page);
  await page.click(`.shot-history-item[data-record-id="${id}"]`);
  await page.waitForSelector(menu, { hidden: true });
}

test('shot history replays saved evidence without paid calls and preserves the current draft', { skip: !executablePath, timeout: 120000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-shot-history-ui-'));
  const videoPath = path.join(scratch, '尚未保存的本地草稿.mp4');
  const records = new Map([['record-a', savedRecord('record-a', '记录甲')], ['record-b', savedRecord('record-b', '记录乙')]]);
  const requests = [], writes = [], errors = [], blocked = [], unexpected = [], evidence = [];
  const heldDetails = new Map(), detailFailures = new Map();
  let browser, vite, listFixture = null, listFailures = 0, archiveFailures = 0, analysisArchiveFailures = 0, retrySaveFailures = 0, heldId = '', lastCreatedId = '';
  context.after(async () => {
    for (const release of heldDetails.values()) release();
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'shot-history-layout.json'), JSON.stringify(evidence, null, 2));
    }
    await browser?.close(); await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  execFileSync(process.env.JINGYU_TEST_FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=c=steelblue:s=160x90:r=12:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath]);
  const videoBytes = fs.readFileSync(videoPath);
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-shot-history-fixture',
      resolveId(id) { if (id === '/__shot-history.jsx') return id; },
      load(id) { if (id === '/__shot-history.jsx') return fixtureModule; },
      configureServer(server) { server.middlewares.use((req, res, next) => {
        const requestUrl = new URL(req.url, 'http://localhost');
        const route = requestUrl.pathname;
        if (route === '/__shot-history.html') {
          void server.transformIndexHtml(route, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__shot-history.jsx"></script></body></html>')
            .then(html => { res.setHeader('content-type', 'text/html'); res.end(html); }).catch(next);
          return;
        }
        if (!route.startsWith('/api/')) return next();
        requests.push(`${req.method} ${route}${requestUrl.search}`);
        const send = (value, status = 200) => { if (res.destroyed) return; res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
        if (req.method === 'GET') {
          if (route === '/api/settings/provider') return send({ hasApiKey: true, defaultModel: 'fixture-model' });
          if (route === '/api/credits/pricing') return send({ pricing: [] });
          if (route === '/api/tool-templates/audio-transcription') return send({ tool: { modelGroups: [] } });
          if (route.startsWith('/api/fixture-media/')) { res.setHeader('content-type', 'video/mp4'); return res.end(videoBytes); }
          if (route === '/api/shot-timeline/records') {
            if (listFailures-- > 0) return send({ error: '测试记录列表暂时无法读取' }, 503);
            const offset = Number(requestUrl.searchParams.get('offset')) || 0;
            const limit = Number(requestUrl.searchParams.get('limit')) || 200;
            return send({ records: (listFixture || [...records.values()].reverse()).slice(offset, offset + limit) });
          }
          const id = route.match(/^\/api\/shot-timeline\/records\/([^/]+)$/)?.[1];
          if (id) {
            if ((detailFailures.get(id) || 0) > 0) { detailFailures.set(id, detailFailures.get(id) - 1); return send({ error: '测试详情暂时无法读取' }, 503); }
            const respond = () => send({ record: records.get(id) || listFixture?.find(record => record.id === id) });
            if (id === heldId) { heldDetails.set(id, respond); return; }
            return respond();
          }
        }
        const retryId = route.match(/^\/api\/shot-timeline\/records\/([^/]+)\/retry-save$/)?.[1];
        if (req.method === 'POST' && retryId) {
          writes.push({ route });
          if (retrySaveFailures-- > 0) return send({ error: '测试保存重试仍失败，请保留当前结果' }, 503);
          const record = { ...records.get(retryId), status: 'completed', archiveError: '' };
          records.set(retryId, record);
          return send({ record });
        }
        if (req.method === 'POST' && ['/api/shot-timeline/records', '/api/audio/transcriptions', '/api/shot-timeline/analyze'].includes(route)) {
          const chunks = [];
          req.on('data', chunk => chunks.push(chunk));
          req.on('end', () => {
            const body = Buffer.concat(chunks);
            writes.push({ route, headers: { ...req.headers }, bytes: body.length, body: route.endsWith('/analyze') ? JSON.parse(body) : null });
            if (route === '/api/shot-timeline/records') {
              if (archiveFailures-- > 0) return send({ error: '测试原视频保存失败，未开始识别' }, 503);
              const id = req.headers['x-record-id'];
              assert.ok(id, 'source upload supplies an idempotent archive ID');
              assert.equal(body.equals(videoBytes), true, 'archive receives the original binary video');
              const record = { ...savedRecord(id, '新记录', 'fixture-user'), status: 'pending', analysis: null, prompt: '', shots: [],
                source: { name: decodeURIComponent(req.headers['x-video-name']), url: `/api/fixture-media/${id}.mp4`, duration: 1, width: 160, height: 90 } };
              records.set(id, record); lastCreatedId = id;
              return send({ record });
            }
            if (route === '/api/audio/transcriptions') return send({ run: { id: 'fixture-asr', taskStatus: 'completed', transcriptText: transcript, segments: [{ start: .1, end: .8, text: transcript }] } });
            const payload = JSON.parse(body);
            assert.ok(records.has(payload.recordId), 'analysis targets a source already archived by this fixture');
            const analysis = analysisFor(newPrompt, payload.shots);
            const archiveError = analysisArchiveFailures-- > 0 ? '测试识别已完成，但结果归档暂时失败' : '';
            records.set(payload.recordId, { ...records.get(payload.recordId), status: archiveError ? 'analyzing' : 'completed', archiveError, analysis, prompt: newPrompt,
              shots: payload.shots, transcript: payload.transcript, transcriptSegments: payload.transcriptSegments,
              warning: payload.warning, scanRate: payload.scanRate, transcriptionRunId: payload.transcriptionRunId });
            send({ ...analysis, ...(archiveError ? { archiveError } : {}) });
          });
          return;
        }
        unexpected.push(`${req.method} ${route}`);
        send({ error: 'Unknown isolated fixture route; real backend and external models are forbidden' }, 403);
      }); },
    }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
  await new Promise((resolve, reject) => { vite.httpServer.once('error', reject); vite.httpServer.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update'] });
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => { errors.push(error.message); context.diagnostic(error.stack || error.message); });
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(origin) || /^(data|blob):/.test(req.url())) void req.continue();
    else { blocked.push(req.url()); void req.abort(); }
  });
  await page.evaluateOnNewDocument(() => {
    window.fixtureCopied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.fixtureCopied.push(value); } } });
    window.fixtureIntervals = 0;
    const original = window.setInterval;
    window.setInterval = (...args) => { window.fixtureIntervals += 1; return original(...args); };
  });
  const reset = async () => {
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${origin}/__shot-history.html`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('button[aria-label="拆解记录"]');
  };
  const waitPrompt = async expected => page.waitForFunction((selector, text) => document.querySelector(selector)?.textContent === text, {}, prompt, expected);

  await context.test('shared saved records restore source, exact prompt, timestamps, warnings and evidence without starting recognition', async () => {
    await reset();
    assert.equal(await page.$(prompt), null, 'initial entry does not auto-select a historical record');
    const intervals = await page.evaluate(() => window.fixtureIntervals);
    await selectRecord(page, 'record-a');
    await waitPrompt(records.get('record-a').prompt);
    assert.match(await page.$eval('.shot-history-note', node => node.textContent), /只读/);
    assert.equal(await page.$('.shot-test-workspace textarea'), null, 'historical prompts are read-only');
    assert.equal(await page.$('.shot-test-workspace [role="progressbar"]'), null, 'replay does not show estimated progress');
    assert.equal(await page.$('.shot-recognize'), null, 'replay does not expose a paid recognition action');
    assert.match(await page.$eval('.shot-video-card video', node => node.src), /record-a\.mp4$/);
    assert.match(await page.$eval('.shot-evidence-warning', node => node.textContent), /细小包装字无法可靠辨认/);
    assert.match(await page.$eval('.shot-test-workspace', node => node.textContent), /语音证据有一处不清晰/);
    await page.click('.shot-transcript summary');
    assert.match(await page.$eval('.shot-transcript', node => node.textContent), /保留这句原始口播/);
    assert.match(await page.$eval('.shot-transcript', node => node.textContent), /0[.:]1.*0[.:]8/s);
    await page.click('.shot-evidence > button');
    assert.equal(await page.$$eval('.shot-evidence-grid img', nodes => nodes.length), 1);
    assert.match(await page.$eval('.shot-evidence-grid', node => node.textContent), /蓝色产品.*真实包装标识/s);
    await clickText(page, '.shot-prompt-card button', '复制');
    assert.equal(await page.evaluate(() => window.fixtureCopied.at(-1)), records.get('record-a').prompt);
    assert.equal(await page.evaluate(() => window.fixtureIntervals), intervals, 'history never starts a progress timer');
    assert.deepEqual(writes, []);
  });

  await context.test('history popup fits desktop and mobile and closes with Escape or an outside pointer', async () => {
    for (const width of [1440, 1100, 390]) {
      await page.setViewport({ width, height: 1000 });
      await openHistory(page);
      await settle(page);
      const layout = await page.$eval(menu, node => {
        const box = node.getBoundingClientRect();
        return { x: box.x, right: box.right, top: box.top, bottom: box.bottom, width: box.width, overflow: node.scrollWidth - node.clientWidth,
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          rows: [...node.querySelectorAll('.shot-history-item')].map(row => ({ text: row.textContent, hasThumbnail: Boolean(row.querySelector('img')), overflow: row.scrollWidth - row.clientWidth })) };
      });
      evidence.push({ viewportWidth: width, ...layout });
      assert.ok(layout.x >= 0 && layout.right <= width + 1, `history menu fits the ${width}px viewport`);
      assert.ok(layout.top >= 0 && layout.bottom <= 1001, 'the entire popup remains reachable inside the viewport');
      assert.ok(layout.overflow <= 1 && layout.pageOverflow <= 1, 'long filenames never widen the menu or viewport');
      assert.ok(layout.rows.length >= 2 && layout.rows.every(row => row.overflow <= 1));
      assert.ok(layout.rows.every(row => row.hasThumbnail), 'saved evidence supplies genuine history thumbnails');
      if (process.env.JINGYU_TEST_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `shot-history-${width}.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await page.waitForSelector(menu, { hidden: true });
      await openHistory(page);
      await page.mouse.click(2, 2);
      await page.waitForSelector(menu, { hidden: true });
    }
    assert.deepEqual(writes, []);
  });

  await context.test('list and detail failures offer read-only retries and a late detail cannot replace the latest selection', async () => {
    listFailures = 2;
    await reset();
    await openHistory(page);
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('测试记录列表暂时无法读取'), {}, menu);
    await clickText(page, `${menu} button`, '重试');
    await page.waitForSelector('.shot-history-item[data-record-id="record-a"]');
    heldId = 'record-a';
    await selectRecord(page, 'record-a');
    await page.waitForFunction(() => document.querySelector('.shot-detail-feedback')?.textContent.includes('读取'));
    assert.ok(heldDetails.has('record-a'));
    await selectRecord(page, 'record-b');
    await waitPrompt(records.get('record-b').prompt);
    heldId = '';
    heldDetails.get('record-a')(); heldDetails.delete('record-a');
    await settle(page);
    assert.equal(await page.$eval(prompt, node => node.textContent), records.get('record-b').prompt);
    assert.match(await page.$eval('.shot-video-card video', node => node.src), /record-b\.mp4$/);
    detailFailures.set('record-a', 1);
    await selectRecord(page, 'record-a');
    await page.waitForFunction(() => document.querySelector('.shot-detail-feedback')?.textContent.includes('测试详情暂时无法读取'));
    await clickText(page, '.shot-detail-feedback button', '重试读取');
    await waitPrompt(records.get('record-a').prompt);
    assert.deepEqual(writes, [], 'retrying saved lists or details only sends GET requests');
  });

  await context.test('explicit recognition archives the binary source before paid endpoints and passes the same record ID with evidence', async () => {
    await reset();
    await (await page.$('.shot-test-input input[type="file"]')).uploadFile(videoPath);
    await page.waitForFunction(() => document.querySelector('.shot-video-card video')?.readyState >= 1);
    assert.deepEqual(writes, [], 'file selection only reads metadata');
    archiveFailures = 1;
    await page.click('.shot-recognize');
    await page.waitForFunction(() => document.querySelector('.shot-warning')?.textContent.includes('测试原视频保存失败'));
    assert.deepEqual(writes.map(item => item.route), ['/api/shot-timeline/records'], 'archive failure never reaches ASR or visual models');
    await page.click('.shot-recognize');
    await page.waitForFunction(text => document.querySelector('.shot-prompt-card textarea')?.value === text, { timeout: 25000 }, newPrompt);
    assert.deepEqual(writes.map(item => item.route), ['/api/shot-timeline/records', '/api/shot-timeline/records', '/api/audio/transcriptions', '/api/shot-timeline/analyze']);
    assert.equal(writes[0].headers['x-record-id'], writes[1].headers['x-record-id'], 'source-save retry reuses its ID');
    const analysis = writes.at(-1).body;
    assert.equal(analysis.recordId, lastCreatedId);
    assert.equal(analysis.transcriptionRunId, 'fixture-asr');
    assert.equal(analysis.transcript, transcript);
    assert.equal(analysis.transcriptSegments.length, 1);
    assert.ok(analysis.shots.length > 0 && analysis.shots.every(shot => shot.frame.startsWith('data:image/') && Number.isFinite(shot.time)));
    assert.equal(await page.$eval('.shot-recognition-progress', node => node.dataset.status), 'completed');
  });

  await context.test('history visits preserve an edited local draft and refresh recovers the persisted original without another call', async () => {
    const edit = `${newPrompt}\n仅在当前草稿里添加的修改。`;
    const draftSource = await page.$eval('.shot-video-card video', node => node.src);
    await page.$eval('.shot-prompt-card textarea', (node, text) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(node, text);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    }, edit);
    await page.waitForFunction(text => document.querySelector('.shot-prompt-card textarea')?.value === text, {}, edit);
    const writeCount = writes.length;
    await selectRecord(page, 'record-a');
    await waitPrompt(records.get('record-a').prompt);
    await clickText(page, '.shot-history-note button', '返回当前拆解');
    await page.waitForFunction(text => document.querySelector('.shot-prompt-card textarea')?.value === text, {}, edit);
    assert.equal(await page.$eval('.shot-video-card video', node => node.src), draftSource);
    assert.equal(writes.length, writeCount);
    await page.reload({ waitUntil: 'networkidle0' });
    await selectRecord(page, lastCreatedId);
    await waitPrompt(newPrompt);
    assert.equal(await page.$('.shot-test-workspace [role="progressbar"]'), null);
    assert.equal(writes.length, writeCount, 'refresh and replay never repeat model or archive POSTs');
  });

  await context.test('a result archive failure keeps evidence visible and retry-save never repeats ASR or visual analysis', async () => {
    await reset();
    await (await page.$('.shot-test-input input[type="file"]')).uploadFile(videoPath);
    await page.waitForFunction(() => document.querySelector('.shot-video-card video')?.readyState >= 1);
    analysisArchiveFailures = 1;
    await page.click('.shot-recognize');
    await page.waitForFunction(() => document.querySelector('.shot-save-warning')?.textContent.includes('测试识别已完成'), { timeout: 25000 });
    assert.equal(await page.$eval('.shot-prompt-card textarea', node => node.value), newPrompt);
    assert.match(await page.$eval('.shot-prompt-card header', node => node.textContent), /等待保存/);
    assert.doesNotMatch(await page.$eval('.shot-prompt-card header', node => node.textContent), /原始结果已保存/);
    assert.equal(await page.$eval('.shot-recognition-progress', node => node.dataset.status), 'failed');
    assert.notEqual(await page.$eval('[role="progressbar"]', node => node.getAttribute('aria-valuenow')), '100');
    const writeCount = writes.length;
    const intervals = await page.evaluate(() => window.fixtureIntervals);
    const paidCalls = writes.filter(item => ['/api/audio/transcriptions', '/api/shot-timeline/analyze'].includes(item.route)).length;
    retrySaveFailures = 1;
    await clickText(page, '.shot-save-warning button', '重试保存结果');
    await page.waitForFunction(() => document.querySelector('.shot-save-warning')?.textContent.includes('测试保存重试仍失败'));
    assert.equal(await page.$eval('.shot-prompt-card textarea', node => node.value), newPrompt, 'failed save retries retain model output');
    await clickText(page, '.shot-save-warning button', '重试保存结果');
    await page.waitForSelector('.shot-save-warning', { hidden: true });
    await page.waitForFunction(() => document.querySelector('.shot-recognition-progress')?.dataset.status === 'completed');
    assert.equal(await page.$eval('[role="progressbar"]', node => node.getAttribute('aria-valuenow')), '100', 'only successful result archival completes the estimate');
    await settle(page);
    assert.equal(await page.evaluate(() => window.fixtureIntervals), intervals, 'saved completion is static, without a new progress timer');
    assert.deepEqual(writes.slice(writeCount).map(item => item.route), Array(2).fill(`/api/shot-timeline/records/${lastCreatedId}/retry-save`));
    assert.equal(writes.filter(item => ['/api/audio/transcriptions', '/api/shot-timeline/analyze'].includes(item.route)).length, paidCalls);
    assert.equal(records.get(lastCreatedId).status, 'completed');
    await page.reload({ waitUntil: 'networkidle0' });
    await selectRecord(page, lastCreatedId);
    await waitPrompt(newPrompt);
    assert.equal(await page.$('.shot-save-warning'), null);
    assert.equal(await page.$('.shot-test-workspace [role="progressbar"]'), null);
  });

  await context.test('a failed source archive on re-recognition never redirects the retry to the previous completed record', async () => {
    await reset();
    await (await page.$('.shot-test-input input[type="file"]')).uploadFile(videoPath);
    await page.waitForFunction(() => document.querySelector('.shot-video-card video')?.readyState >= 1);
    await page.click('.shot-recognize');
    await page.waitForFunction(text => document.querySelector('.shot-prompt-card textarea')?.value === text, { timeout: 25000 }, newPrompt);
    const oldRecordId = lastCreatedId;
    const writeCount = writes.length;
    const requestCount = requests.length;
    archiveFailures = 2;
    await page.click('.shot-recognize');
    await page.waitForFunction(() => document.querySelector('.shot-warning')?.textContent.includes('测试原视频保存失败'));
    assert.doesNotMatch(await page.$eval('.shot-recognize', node => node.textContent), /读取已保存记录/);
    assert.equal(await page.$('.shot-history-note'), null);
    await page.click('.shot-recognize');
    await page.waitForFunction(() => document.querySelector('.shot-warning')?.textContent.includes('测试原视频保存失败'));
    assert.deepEqual(writes.slice(writeCount).map(item => item.route), Array(2).fill('/api/shot-timeline/records'));
    assert.notEqual(writes[writeCount].headers['x-record-id'], oldRecordId, 're-recognition allocates a fresh source archive ID');
    assert.equal(writes[writeCount].headers['x-record-id'], writes[writeCount + 1].headers['x-record-id'], 'failed source retries reuse the new archive ID');
    assert.equal(requests.slice(requestCount).includes(`GET /api/shot-timeline/records/${oldRecordId}`), false, 'no stale completed record is read during the new archive retry');
  });

  await context.test('201 saved records use GET-only pagination and refreshing returns to the first 200 records', async () => {
    listFixture = Array.from({ length: 201 }, (_, index) => savedRecord(`page-${index}`, `分页记录${index}`));
    const writeCount = writes.length;
    const requestCount = requests.length;
    await reset();
    await openHistory(page);
    await page.waitForFunction(() => document.querySelectorAll('.shot-history-item').length === 200);
    assert.equal(await page.$eval('.shot-history-toggle small', node => node.textContent), '200+');
    await page.click('.shot-history-more');
    await page.waitForFunction(() => document.querySelectorAll('.shot-history-item').length === 201);
    assert.equal(await page.$eval('.shot-history-toggle small', node => node.textContent), '201');
    assert.equal(await page.$('.shot-history-more'), null);
    assert.ok(requests.slice(requestCount).includes('GET /api/shot-timeline/records?limit=200&offset=200'));
    assert.equal(await page.$$eval('.shot-history-item', nodes => new Set(nodes.map(node => node.dataset.recordId)).size), 201);
    await clickText(page, '.shot-history-menu-head button', '刷新列表');
    await page.waitForFunction(() => document.querySelectorAll('.shot-history-item').length === 200);
    assert.equal(await page.$eval('.shot-history-toggle small', node => node.textContent), '200+');
    assert.equal(await page.$('.shot-history-item[data-record-id="page-200"]'), null, 'refresh discards appended pages');
    await page.click('.shot-history-more');
    await page.waitForSelector('.shot-history-item[data-record-id="page-200"]');
    await selectRecord(page, 'page-200');
    await waitPrompt(listFixture[200].prompt);
    assert.equal(writes.length, writeCount);
    assert.ok(requests.slice(requestCount).every(request => request.startsWith('GET ')), 'pagination, refresh and selecting the older result are read-only');
    listFixture = null;
  });

  assert.deepEqual(errors, [], 'browser has no uncaught application errors');
  assert.deepEqual(unexpected, [], 'all API traffic remains inside the isolated fixture contract');
  assert.deepEqual(blocked, [], 'the fixture never attempts external requests');
  assert.ok(requests.some(item => item.startsWith('GET /api/fixture-media/')), 'history really requests its archived source');
});
