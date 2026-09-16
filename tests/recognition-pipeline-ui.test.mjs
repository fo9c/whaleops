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
const executablePath = [process.env.JINGYU_TEST_BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].filter(Boolean).find(candidate => fs.existsSync(candidate));

const shotSteps = [
  ['scanning', '真实镜头检测', '逐次比较相邻画面变化'],
  ['keyframes', '逐镜关键帧', '每个镜头至少提取 1 张代表画面'],
  ['transcribing', '时间码语音', '保留原话，不平均分配无时间码全文'],
  ['analyzing', '视觉与 OCR', '人物、商品、动作、场景、构图、字幕'],
  ['synthesizing', '大片段提示词', '按语义合并为 3–5 个主要片段'],
];
const remakeSteps = [
  ['scanning', '检测镜头变化', '根据真实切镜定位内容画面'],
  ['keyframes', '提取逐镜证据', '为每个镜头保留代表画面'],
  ['transcribing', '识别原片文案', '语音转写与真实时间码对齐'],
  ['analyzing', '分析画面与文字', '人物、商品、场景、动作与字幕'],
  ['synthesizing', '整理仿制提示词', '合并主要片段，保留原片节奏'],
];
const fixtureModule = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RecognitionPipeline } from '/src/RecognitionPipeline.jsx';
import '/src/styles.css';
import '/src/video-workspace.css';
const steps = ${JSON.stringify(shotSteps)};
function Fixture() {
  const [phase, setPhase] = useState('idle');
  return <main className="video-business-workspace" style={{width:'min(360px, calc(100vw - 40px))',margin:'20px auto'}}>
    <div style={{display:'flex',gap:8}}><button onClick={() => setPhase('idle')}>空闲状态</button><button onClick={() => setPhase('mixed')}>部分完成</button><button onClick={() => setPhase('done')}>全部完成</button></div>
    <RecognitionPipeline steps={steps} activeStep={phase === 'mixed' ? 'transcribing' : ''} completedSteps={phase === 'done' ? steps.map(step => step[0]) : phase === 'mixed' ? ['scanning','keyframes','transcribing'] : []} progress={37}/>
  </main>;
}
createRoot(document.getElementById('fixture')).render(<Fixture/>);
`;

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function pipelineLayout(page, selector) {
  return page.$eval(selector, node => {
    const rect = element => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
    };
    const style = getComputedStyle(node);
    const header = node.querySelector('.recognition-pipeline-header');
    const headerTitle = header.querySelector('b, h2, h3, strong');
    const outer = rect(node);
    const boundary = rect(node.parentElement);
    const steps = [...node.querySelectorAll('.recognition-pipeline-step')].map(step => {
      const marker = step.querySelector('.recognition-pipeline-marker');
      const title = step.querySelector('.recognition-pipeline-title');
      const detail = step.querySelector('.recognition-pipeline-detail');
      const copy = step.querySelector('.recognition-pipeline-copy');
      return {
        ...rect(step), state: step.dataset.state, current: step.getAttribute('aria-current'),
        minHeight: getComputedStyle(step).minHeight, title: title.textContent, detail: detail.textContent,
        titleFont: getComputedStyle(title).fontSize, detailFont: getComputedStyle(detail).fontSize,
        marker: rect(marker), markerText: marker.textContent.trim(),
        hasSpinner: Boolean(marker.querySelector('.recognition-pipeline-spinner')),
        hasCheck: Boolean(marker.querySelector('svg.lucide-check')),
        copy: rect(copy), detailOverflow: detail.scrollWidth - detail.clientWidth,
      };
    });
    const childrenOutside = [...node.querySelectorAll('.recognition-pipeline-header, .recognition-pipeline-marker, .recognition-pipeline-copy')].filter(child => {
      const box = rect(child);
      return box.x < outer.x - 1 || box.right > outer.right + 1;
    }).map(child => child.className);
    return {
      ...outer, boundary, headerText: header.textContent, headerFont: getComputedStyle(headerTitle).fontSize,
      headerHeight: rect(header).height, listTag: node.querySelector('.recognition-pipeline-steps').tagName,
      stepTags: [...node.querySelectorAll('.recognition-pipeline-step')].map(step => step.tagName),
      border: ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(style['border' + side + 'Width'])),
      background: style.backgroundColor, backgroundImage: style.backgroundImage, shadow: style.boxShadow,
      padding: ['Top', 'Right', 'Bottom', 'Left'].map(side => style['padding' + side]),
      overflow: node.scrollWidth - node.clientWidth,
      childrenOutside, steps,
    };
  });
}

function verifyPipeline(actual, expected, width) {
  assert.match(actual.headerText, /识别链路/);
  assert.match(actual.headerText, /不是平均切分/);
  assert.equal(actual.headerFont, '15px');
  assert.equal(actual.listTag, 'OL');
  assert.deepEqual(actual.stepTags, ['LI', 'LI', 'LI', 'LI', 'LI']);
  assert.deepEqual(actual.border, [0, 0, 0, 0], 'pipeline itself has no enclosing frame');
  assert.equal(actual.background, 'rgba(0, 0, 0, 0)');
  assert.equal(actual.backgroundImage, 'none');
  assert.equal(actual.shadow, 'none');
  assert.ok(actual.x >= actual.boundary.x - 1 && actual.right <= actual.boundary.right + 1, `pipeline stays inside its input panel at ${width}px`);
  assert.ok(actual.x >= 0 && actual.right <= width + 1, `pipeline fits viewport at ${width}px`);
  assert.ok(actual.overflow <= 1, `pipeline never overflows horizontally at ${width}px`);
  assert.deepEqual(actual.childrenOutside, []);
  actual.steps.forEach((step, index) => {
    assert.equal(step.title, expected[index][1], 'existing workflow step titles are preserved');
    assert.equal(step.detail, expected[index][2], 'existing evidence explanation is preserved');
    assert.equal(step.titleFont, '14px');
    assert.equal(step.detailFont, '12px');
    assert.ok(step.height >= 54 && parseFloat(step.minHeight) >= 54);
    assert.equal(step.marker.width, 26);
    assert.equal(step.marker.height, 26);
    assert.equal(step.state, 'idle');
    assert.equal(step.current, null, 'idle rows do not announce a current step');
    assert.equal(step.markerText, String(index + 1));
    assert.equal(step.hasSpinner, false);
    assert.equal(step.hasCheck, false);
    assert.ok(step.detailOverflow <= 1, 'long evidence explanations wrap within the copy column');
  });
}

test('shared recognition pipeline stays unframed, readable and state-correct in both workflows', { skip: !executablePath, timeout: 90000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-recognition-pipeline-ui-'));
  const writes = [], errors = [], blocked = [], unexpected = [], evidence = [];
  let browser, vite;
  context.after(async () => {
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'recognition-pipeline-layout.json'), JSON.stringify(evidence, null, 2));
    }
    await browser?.close(); await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-recognition-pipeline-fixture',
      resolveId(id) { if (id === '/__recognition-fixture.jsx') return id; },
      load(id) { if (id === '/__recognition-fixture.jsx') return fixtureModule; },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const route = new URL(req.url, 'http://localhost').pathname;
          if (route === '/__recognition-fixture.html') {
            void server.transformIndexHtml(route, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="fixture"></div><script type="module" src="/__recognition-fixture.jsx"></script></body></html>').then(html => { res.setHeader('content-type', 'text/html'); res.end(html); }).catch(next);
            return;
          }
          if (!route.startsWith('/api/')) return next();
          const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
          if (req.method !== 'GET') { writes.push(`${req.method} ${route}`); res.statusCode = 403; return send({ error: 'Recognition UI fixture forbids all writes and paid calls' }); }
          if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'fixture-pipeline', name: '识别流程测试', role: 'admin', status: 'admin' } });
          if (route === '/api/settings/provider') return send({ hasApiKey: true, defaultModel: 'fixture-model' });
          if (route === '/api/credits/pricing') return send({ pricing: [] });
          if (route === '/api/tool-templates/audio-transcription') return send({ tool: { modelGroups: [] } });
          if (route === '/api/long-video/projects') return send({ projects: [] });
          if (route === '/api/one-click-remake/inspiration') return send({ inspiration: null });
          unexpected.push(`${req.method} ${route}`); res.statusCode = 404; return send({ error: 'Unknown isolated fixture route' });
        });
      },
    }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
  await new Promise((resolve, reject) => { vite.httpServer.once('error', reject); vite.httpServer.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update'] });
  const page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(origin) || /^(data|blob):/.test(req.url())) void req.continue();
    else { blocked.push(req.url()); void req.abort(); }
  });
  await page.evaluateOnNewDocument(() => sessionStorage.setItem('yingyan.workspace-session.fixture-pipeline', JSON.stringify({ activeTool: 'shot-timeline-test', dataMode: 'resolver' })));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(origin, { waitUntil: 'networkidle0' });
  const workflows = [
    { nav: '视频提示词拆解', selector: '.shot-test-workspace .recognition-pipeline', steps: shotSteps, name: 'shot' },
    { nav: '一键做同款', selector: '.remake-workspace .recognition-pipeline', steps: remakeSteps, name: 'remake' },
  ];
  for (const width of [1440, 1100, 390]) {
    await page.setViewport({ width, height: 1000 });
    const measurements = [];
    for (const workflow of workflows) {
      await page.click(`.sidebar [aria-label="${workflow.nav}"]`);
      await page.waitForSelector(workflow.selector, { visible: true });
      await settle(page);
      const actual = await pipelineLayout(page, workflow.selector);
      evidence.push({ width, workflow: workflow.name, ...actual });
      measurements.push(actual);
      verifyPipeline(actual, workflow.steps, width);
      if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
        await (await page.$(workflow.selector)).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `recognition-pipeline-${workflow.name}-${width}.png`) });
      }
    }
    assert.ok(Math.abs(measurements[0].width - measurements[1].width) <= 1, `both tools use the same pipeline column width at ${width}px`);
    assert.deepEqual(measurements[0].padding, measurements[1].padding, 'both tools use identical unframed padding');
    assert.equal(measurements[0].headerHeight, measurements[1].headerHeight, 'both tools use the same pipeline header anatomy');
  }

  // Render only the shared UI in a virtual Vite page to validate active/done
  // states without uploading media, creating records or invoking any models.
  await page.setViewport({ width: 620, height: 900 });
  await page.goto(`${origin}/__recognition-fixture.html`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.recognition-pipeline');
  await settle(page);
  verifyPipeline(await pipelineLayout(page, '.recognition-pipeline'), shotSteps, 620);
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '部分完成').click());
  let states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'done', 'active', 'idle', 'idle']);
  assert.deepEqual(states.steps.map(step => step.current), [null, null, 'step', null, null]);
  assert.deepEqual(states.steps.map(step => step.hasCheck), [true, true, false, false, false]);
  assert.deepEqual(states.steps.map(step => step.hasSpinner), [false, false, true, false, false]);
  assert.equal(states.steps[2].detail, `${shotSteps[2][2]} · 37%`, 'only the active row displays progress');
  assert.equal(states.steps[0].detail, shotSteps[0][2]);
  assert.equal(states.steps[2].markerText, '', 'active has spinner instead of stale step number');
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.recognition-pipeline')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'recognition-pipeline-active.png') });
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '全部完成').click());
  states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'done', 'done', 'done', 'done']);
  assert.ok(states.steps.every(step => step.hasCheck && !step.hasSpinner && step.current === null));
  assert.ok(states.steps.every(step => !step.detail.includes('%')), 'completed steps do not retain a live progress percentage');
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '空闲状态').click());
  verifyPipeline(await pipelineLayout(page, '.recognition-pipeline'), shotSteps, 620);
  assert.deepEqual(writes, [], 'navigation, layout and UI-state checks must not charge or save anything');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(unexpected, []);
});
