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

const shotSteps = [
  ['local', '本地处理', '准备视频并提取关键画面'],
  ['speech', '文案识别', '识别口播，保留原片表达'],
  ['analysis', '画面分析与提示词整理', '理解视频内容，生成可复用的仿制提示词'],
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
import { SourceVideoPreview } from '/src/SourceVideoPreview.jsx';
import { ReferenceDurationControl } from '/src/ReferenceDurationControl.jsx';
import '/src/video-generation.css';
import '/src/styles.css';
import '/src/video-workspace.css';
const steps = ${JSON.stringify(remakeSteps)};
function Fixture() {
  const [phase, setPhase] = useState('idle');
  const [duration, setDuration] = useState(13);
  const [smart, setSmart] = useState(true);
  return <main className="video-business-workspace" style={{width:'min(360px, calc(100vw - 40px))',margin:'20px auto'}}>
    <div style={{display:'flex',gap:8}}><button onClick={() => setPhase('idle')}>空闲状态</button><button onClick={() => setPhase('mixed')}>部分完成</button><button onClick={() => setPhase('done')}>全部完成</button></div>
    <RecognitionPipeline steps={steps} activeStep={phase === 'mixed' ? 'transcribing' : ''} completedSteps={phase === 'done' ? steps.map(step => step[0]) : phase === 'mixed' ? ['scanning','keyframes','transcribing'] : []} progress={37}/>
    <SourceVideoPreview name={'长文件名预览'.repeat(30) + '.mp4'} duration={13.43} width={1080} height={1920} onReupload={() => { window.reuploads = (window.reuploads || 0) + 1; }}/>
    <ReferenceDurationControl value={duration} smart={smart} referenceDuration={13.43} max={16} onChange={(value, mode) => { setDuration(value); setSmart(mode); }}/>
  </main>;
}
createRoot(document.getElementById('fixture')).render(<Fixture/>);
`;
const progressFixtureModule = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ShotRecognitionProgress } from '/src/ShotRecognitionProgress.jsx';
import { useShotRecognitionProgress } from '/src/useShotRecognitionProgress.js';
import '/src/styles.css';
import '/src/video-workspace.css';
let now = 1000, nextId = 1;
const intervals = new Map();
Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
window.setInterval = (callback, delay) => { const id = nextId++; intervals.set(id, {callback, delay, next: now + delay}); return id; };
window.clearInterval = id => intervals.delete(id);
window.__shotClock = {
  advance(ms) {
    const end = now + ms;
    while (intervals.size) {
      const next = Math.min(...[...intervals.values()].map(timer => timer.next));
      if (next > end) break;
      now = next;
      for (const timer of [...intervals.values()]) if (timer.next === next) { timer.next += timer.delay; timer.callback(); }
    }
    now = end;
  },
  active: () => intervals.size,
};
function ProgressFixture() {
  const progress = useShotRecognitionProgress();
  window.__shotProgress = progress;
  return <><ShotRecognitionProgress state={progress.state}/><output data-test="state">{JSON.stringify(progress.state)}</output></>;
}
function Fixture() {
  const [mounted, setMounted] = useState(true);
  return <main className="video-business-workspace" style={{width:'min(360px, calc(100vw - 40px))',margin:'20px auto'}}>
    <button onClick={() => setMounted(value => !value)}>挂载切换</button>
    {mounted && <ProgressFixture/>}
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

function verifyPipeline(actual, expected, width, friendly = false) {
  assert.match(actual.headerText, friendly ? /识别流程/ : /识别链路/);
  assert.match(actual.headerText, friendly ? /3 个步骤/ : /不是平均切分/);
  assert.equal(actual.headerFont, '15px');
  assert.equal(actual.listTag, 'OL');
  assert.deepEqual(actual.stepTags, expected.map(() => 'LI'));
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
    assert.equal(step.titleFont, '13px');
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
      resolveId(id) { if (['/__recognition-fixture.jsx', '/__shot-progress-fixture.jsx'].includes(id)) return id; },
      load(id) { if (id === '/__recognition-fixture.jsx') return fixtureModule; if (id === '/__shot-progress-fixture.jsx') return progressFixtureModule; },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const route = new URL(req.url, 'http://localhost').pathname;
          if (['/__recognition-fixture.html', '/__shot-progress-fixture.html'].includes(route)) {
            void server.transformIndexHtml(route, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="fixture"></div><script type="module" src="${route.replace('.html', '.jsx')}"></script></body></html>`).then(html => { res.setHeader('content-type', 'text/html'); res.end(html); }).catch(next);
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
    { nav: '视频提示词拆解', root: '.shot-test-workspace', selector: '.shot-test-workspace .recognition-pipeline', steps: shotSteps, name: 'shot' },
    { nav: '一键做同款', root: '.remake-workspace', selector: '.remake-workspace .recognition-pipeline', steps: shotSteps, name: 'remake' },
  ];
  for (const width of [1440, 1100, 390]) {
    await page.setViewport({ width, height: 1000 });
    const measurements = [];
    const intros = [];
    for (const workflow of workflows) {
      await page.click(`.sidebar [aria-label="${workflow.nav}"]`);
      await page.waitForSelector(workflow.selector, { visible: true });
      await settle(page);
      const actual = await pipelineLayout(page, workflow.selector);
      evidence.push({ width, workflow: workflow.name, ...actual });
      measurements.push(actual);
      verifyPipeline(actual, workflow.steps, width, true);
      assert.equal(await page.$eval(`${workflow.root} [role="progressbar"]`, node => node.getAttribute('aria-valuenow')), '0', 'both new workflows begin with an honest idle estimate');
      assert.doesNotMatch(await page.$eval(`${workflow.root} .shot-recognition-progress`, node => node.textContent), /点击下方按钮后开始识别/, 'the redundant idle hint is removed from both tools');
      const intro = await page.$eval(`${workflow.root} .video-workspace-intro`, node => {
        const style = getComputedStyle(node), title = node.querySelector('h2'), description = node.querySelector('p'), icon = node.querySelector('.video-workspace-heading-icon');
        return { title: title.textContent, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
          iconWidth: icon.getBoundingClientRect().width, titleFont: getComputedStyle(title).fontSize, descriptionFont: getComputedStyle(description).fontSize,
          padding: ['Top', 'Right', 'Bottom', 'Left'].map(side => style[`padding${side}`]), radius: style.borderRadius, minHeight: style.minHeight,
        };
      });
      assert.equal(intro.title, workflow.nav);
      assert.equal(intro.iconWidth, 34);
      intros.push(intro);
      if (workflow.name === 'remake') {
        const steps = await page.$eval('.remake-steps', node => {
          const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
          return { left: rect.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), right: rect.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
            overflow: node.scrollWidth - node.clientWidth,
            buttons: [...node.querySelectorAll('button')].map(button => { const box = button.getBoundingClientRect(); return { left: box.left, right: box.right, width: box.width,
              contentFits: [...button.children].every(child => { const content = child.getBoundingClientRect(); return content.left >= box.left - 1 && content.right <= box.right + 1; }),
            }; }),
          };
        });
        assert.equal(steps.buttons.length, 3);
        assert.ok(Math.abs(steps.buttons[0].left - steps.left) <= 1 && Math.abs(steps.buttons.at(-1).right - steps.right) <= 1, `three steps fill the available row at ${width}px`);
        assert.ok(steps.overflow <= 1 && steps.buttons.every(button => Math.abs(button.width - steps.buttons[0].width) <= 1 && button.contentFits), `steps have equal widths and readable content at ${width}px: ${JSON.stringify(steps)}`);
        assert.equal(await page.$('.remake-input-title'), null, 'the creation upload step does not repeat the source heading');
        if (width > 980) {
          const initialViewport = await page.$eval('.remake-create-column', node => {
            const intro = node.querySelector('.video-workspace-intro').getBoundingClientRect(), track = node.querySelector('.shot-progress-track').getBoundingClientRect(), submit = node.querySelector('.remake-submit').getBoundingClientRect(), output = document.querySelector('.remake-output').getBoundingClientRect();
            return { introTop: intro.top, trackBottom: track.bottom, submitTop: submit.top, submitBottom: submit.bottom, outputTop: output.top, outputRight: output.right, height: innerHeight };
          });
          assert.ok(initialViewport.introTop >= 0 && initialViewport.submitBottom <= initialViewport.height + 1, 'desktop feature introduction and fixed submit button are visible on entry');
          assert.ok(initialViewport.trackBottom <= initialViewport.submitTop, 'empty-state progress fits above the fixed submit area');
          assert.ok(Math.abs(initialViewport.introTop - initialViewport.outputTop) <= 1 && initialViewport.outputRight <= width + 1, 'desktop input and result columns remain aligned inside the viewport');
        }
      }
      if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
        await (await page.$(workflow.selector)).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `recognition-pipeline-${workflow.name}-${width}.png`) });
        if (workflow.name === 'remake') await (await page.$('.remake-create-column')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `remake-create-column-${width}.png`) });
      }
    }
    assert.ok(Math.abs(measurements[0].width - measurements[1].width) <= 1, `both tools use the same pipeline column width at ${width}px`);
    assert.deepEqual(measurements[0].padding, measurements[1].padding, 'both tools use identical unframed padding');
    assert.equal(measurements[0].headerHeight, measurements[1].headerHeight, 'both tools use the same pipeline header anatomy');
    for (const property of ['width', 'minHeight', 'iconWidth', 'titleFont', 'descriptionFont', 'padding', 'radius', ...(width > 980 ? ['height'] : [])]) assert.deepEqual(intros[1][property], intros[0][property], `both feature intros share ${property} at ${width}px`);
  }

  // Actual local preview/replacement, with all model and persistence writes
  // still forbidden by the fixture. Long Chinese and unbroken names must fit.
  const videoPath = path.join(scratch, `${'长文件名的视频提示词拆解预览测试'.repeat(4)}.mp4`);
  execFileSync(process.env.JINGYU_TEST_FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=steelblue:s=160x90:r=12:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath]);
  const otherVideoPath = path.join(scratch, `${'A1B2C3D4'.repeat(20)}.mp4`);
  fs.copyFileSync(videoPath, otherVideoPath);
  await page.click('.sidebar [aria-label="视频提示词拆解"]');
  await (await page.$('.shot-test-input input[type="file"]')).uploadFile(videoPath);
  await page.waitForFunction(() => document.querySelector('.shot-video-card video')?.readyState >= 1);
  for (const width of [1440, 1100, 390]) {
    await page.setViewport({ width, height: 1000 });
    await settle(page);
    const layout = await page.$eval('.shot-video-card', card => {
      const name = card.querySelector('.shot-video-name'), facts = card.querySelector('.shot-video-facts'), button = card.querySelector('.shot-video-reupload'), meta = card.querySelector('.shot-video-meta');
      const rect = node => { const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width }; };
      return { card: rect(card), name: rect(name), facts: rect(facts), button: rect(button), meta: rect(meta), title: name.title, factsText: facts.textContent, buttonText: button.textContent,
        fonts: [name, facts, button].map(node => getComputedStyle(node).fontSize), ellipsis: getComputedStyle(name).textOverflow, whiteSpace: getComputedStyle(name).whiteSpace,
        nameClipped: name.scrollWidth > name.clientWidth, overflow: card.scrollWidth - card.clientWidth, iconCount: meta.querySelectorAll('svg').length, uploadIcon: !!button.querySelector('.lucide-cloud-upload'), fit: getComputedStyle(card.querySelector('video')).objectFit,
        videoRatio: card.querySelector('video').getBoundingClientRect().width / card.querySelector('video').getBoundingClientRect().height, videoBackground: getComputedStyle(card.querySelector('video')).backgroundColor };
    });
    evidence.push({ width, preview: layout });
    assert.equal(layout.title, path.basename(videoPath));
    assert.match(layout.factsText, /2\.00 秒 · 160×90/);
    assert.deepEqual(layout.fonts, ['13px', '12px', '13px']);
    assert.equal(layout.ellipsis, 'ellipsis'); assert.equal(layout.whiteSpace, 'nowrap'); assert.equal(layout.nameClipped, true);
    assert.ok(layout.name.width > 0 && layout.facts.x - layout.name.right >= 11.5, 'the filename cannot touch or squeeze the right-hand metadata');
    assert.ok(layout.facts.right <= layout.meta.right + 1 && layout.card.right <= width + 1 && layout.overflow <= 1, 'even narrow previews remain contained');
    assert.ok(Math.abs(layout.button.x - layout.meta.x) <= 1 && Math.abs(layout.button.width - layout.meta.width) <= 1, 'reupload fills the row beneath both metadata columns');
    assert.equal(layout.buttonText, '重新上传'); assert.equal(layout.uploadIcon, true); assert.equal(layout.iconCount, 0); assert.equal(layout.fit, 'contain');
    assert.ok(Math.abs(layout.videoRatio - 4 / 3) < 0.01, 'preview stage stays 4:3 at every viewport');
    assert.equal(layout.videoBackground, 'rgb(0, 0, 0)', 'other video ratios use black padding');
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.shot-video-card')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `shot-source-preview-${width}.png`) });
  }
  await page.setViewport({ width: 1440, height: 1000 });
  const sourceBefore = await page.$eval('.shot-video-card video', node => node.src);
  let [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.shot-video-reupload')]);
  await chooser.cancel();
  assert.equal(await page.$eval('.shot-video-card video', node => node.src), sourceBefore, 'cancel is not deletion');
  [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.shot-video-reupload')]);
  await chooser.accept([videoPath]);
  await page.waitForFunction(old => document.querySelector('.shot-video-card video')?.src !== old && document.querySelector('.shot-video-card video')?.readyState >= 1, {}, sourceBefore);
  [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.shot-video-reupload')]);
  await chooser.accept([otherVideoPath]);
  await page.waitForFunction(name => document.querySelector('.shot-video-name')?.title === name && document.querySelector('.shot-video-card video')?.readyState >= 1, {}, path.basename(otherVideoPath));
  assert.equal(await page.$eval('.shot-recognition-progress', node => node.dataset.status), 'idle', 'reupload never starts recognition');
  assert.equal(await page.$eval('.shot-test-input input[type="file"]', node => node.value), '', 'same-file replacement remains possible');

  // Render only the shared UI in a virtual Vite page to validate active/done
  // states without uploading media, creating records or invoking any models.
  await page.setViewport({ width: 620, height: 900 });
  await page.goto(`${origin}/__recognition-fixture.html`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.recognition-pipeline');
  for (const width of [1440, 1100, 390]) {
    await page.setViewport({ width, height: 1000 });
    const preview = await page.$eval('.source-video-preview', card => {
      const video = card.querySelector('video').getBoundingClientRect(), name = card.querySelector('.source-video-name'), facts = card.querySelector('.source-video-facts'), button = card.querySelector('button');
      return { ratio: video.width / video.height, gap: facts.getBoundingClientRect().left - name.getBoundingClientRect().right, clipped: name.scrollWidth > name.clientWidth, fit: getComputedStyle(card.querySelector('video')).objectFit, facts: facts.textContent, fonts: [name, facts, button].map(node => getComputedStyle(node).fontSize) };
    });
    assert.ok(Math.abs(preview.ratio - 4 / 3) < .01);
    assert.ok(preview.gap >= 11.5 && preview.clipped);
    assert.equal(preview.fit, 'contain');
    assert.equal(preview.facts, '13.43 秒 · 1080×1920');
    assert.deepEqual(preview.fonts, ['13px', '12px', '13px']);
  }
  await page.click('.source-video-name');
  assert.equal(await page.evaluate(() => window.reuploads || 0), 0);
  await page.click('.source-video-reupload');
  assert.equal(await page.evaluate(() => window.reuploads), 1);
  await page.setViewport({ width: 620, height: 900 });
  await settle(page);
  assert.equal(await page.$eval('.reference-duration-control input', node => node.disabled), true);
  assert.equal(await page.$eval('.reference-duration-control output', node => node.textContent), '13s');
  await page.$eval('.reference-duration-control button:last-child', node => node.click());
  assert.equal(await page.$eval('.reference-duration-control input', node => node.step), '1');
  assert.equal(await page.$eval('.reference-duration-control input', node => node.max), '30');
  assert.equal(await page.$eval('.reference-duration-control input', node => node.getAttribute('aria-valuemax')), '16');
  await page.$eval('.reference-duration-control button:first-child', node => node.click());
  assert.equal(await page.$eval('.reference-duration-control input', node => node.disabled), true);
  verifyPipeline(await pipelineLayout(page, '.recognition-pipeline'), remakeSteps, 620);
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '部分完成').click());
  let states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'done', 'active', 'idle', 'idle']);
  assert.deepEqual(states.steps.map(step => step.current), [null, null, 'step', null, null]);
  assert.deepEqual(states.steps.map(step => step.hasCheck), [true, true, false, false, false]);
  assert.deepEqual(states.steps.map(step => step.hasSpinner), [false, false, true, false, false]);
  assert.equal(states.steps[2].detail, `${remakeSteps[2][2]} · 37%`, 'only the active row displays progress');
  assert.equal(states.steps[0].detail, remakeSteps[0][2]);
  assert.equal(states.steps[2].markerText, '', 'active has spinner instead of stale step number');
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.recognition-pipeline')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'recognition-pipeline-active.png') });
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '全部完成').click());
  states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'done', 'done', 'done', 'done']);
  assert.ok(states.steps.every(step => step.hasCheck && !step.hasSpinner && step.current === null));
  assert.ok(states.steps.every(step => !step.detail.includes('%')), 'completed steps do not retain a live progress percentage');
  await page.$$eval('button', nodes => nodes.find(node => node.textContent === '空闲状态').click());
  verifyPipeline(await pipelineLayout(page, '.recognition-pipeline'), remakeSteps, 620);

  // Isolate the estimate hook from all models and APIs. The manual clock makes
  // long-running, retry, completion and unmount behavior deterministic.
  await page.goto(`${origin}/__shot-progress-fixture.html`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('[data-test="state"]');
  const state = () => page.$eval('[data-test="state"]', node => JSON.parse(node.textContent));
  const act = async (method, ...args) => {
    await page.evaluate(({ method, args }) => window.__shotProgress[method](...args), { method, args });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  const advance = async ms => {
    await page.evaluate(ms => window.__shotClock.advance(ms), ms);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  const timers = () => page.evaluate(() => window.__shotClock.active());
  verifyPipeline(await pipelineLayout(page, '.recognition-pipeline'), shotSteps, 620, true);
  assert.equal((await state()).percent, 0);
  assert.equal(await timers(), 0);
  await act('start', { duration: 30, providerCalls: 3 });
  assert.equal(await timers(), 1);
  await advance(6000);
  assert.ok((await state()).percent > 0);
  states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['active', 'idle', 'idle']);
  assert.equal(states.steps[0].title, '本地处理中');
  assert.ok(states.steps.every(step => !step.detail.includes('%')), 'friendly steps do not expose local percentages');
  await act('report', 'keyframes', 100);
  await advance(3000);
  assert.ok((await state()).percent <= 24, 'local completion cannot overstate overall progress');
  await act('report', 'transcribing', 100);
  await advance(5000);
  states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'active', 'idle']);
  assert.equal(states.steps[1].title, '文案识别中');
  assert.ok((await state()).percent <= 42 && (await state()).status === 'running', 'ASR 100 is not task completion');
  await act('report', 'analyzing', 20);
  await advance(150000);
  const delayed = await state();
  assert.ok(delayed.percent > 90 && delayed.percent < 98);
  assert.equal(delayed.status, 'running');
  assert.match(await page.$eval('.shot-progress-hint', node => node.textContent), /仍在处理中/);
  assert.match(await page.$eval('[role="progressbar"]', node => node.getAttribute('aria-valuetext')), /预计.*不代表实际完成比例/);
  const activeStyles = await page.$eval('.shot-progress-track > span', node => ({
    transition: getComputedStyle(node).transitionDuration,
    sheen: getComputedStyle(node, '::after').animationName,
  }));
  assert.equal(activeStyles.transition, '0.3s');
  assert.equal(activeStyles.sheen, 'shot-progress-sheen');
  await settle(page);
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.shot-recognition-progress')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'shot-recognition-estimate-delayed.png') });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const reducedStyles = await page.$eval('.shot-progress-track > span', node => ({ transition: getComputedStyle(node).transitionDuration, sheen: getComputedStyle(node, '::after').animationName, spinner: getComputedStyle(document.querySelector('.recognition-pipeline-spinner')).animationName }));
  assert.ok(parseFloat(reducedStyles.transition) <= .00001, 'global reduced-motion contract permits only an imperceptible transition');
  assert.equal(reducedStyles.sheen, 'none');
  assert.equal(reducedStyles.spinner, 'none');
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await act('fail');
  const failed = await state();
  assert.equal(failed.status, 'failed');
  assert.equal(await timers(), 0);
  await advance(60000);
  assert.deepEqual(await state(), failed, 'failure stops animated progress');
  states = await pipelineLayout(page, '.recognition-pipeline');
  assert.deepEqual(states.steps.map(step => step.state), ['done', 'done', 'failed']);
  assert.ok(states.steps.every(step => !step.hasSpinner), 'failure cannot leave a loading spinner');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('jingyu.shot-recognition-timing.v1')), null, 'failed calls do not bias successful timing averages');
  await settle(page);
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.shot-recognition-progress')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'shot-recognition-estimate-failed.png') });
  await act('start', { duration: 30, providerCalls: 3 });
  assert.equal((await state()).percent, 0, 'retry starts from zero');
  assert.equal(await timers(), 1);
  await advance(6000);
  await act('reset');
  assert.deepEqual(await state(), { status: 'idle', stage: '', percent: 0, sampleCount: 0 }, 'new-file reset clears display state');
  assert.equal(await timers(), 0);
  await act('report', 'synthesizing', 100);
  await act('complete');
  assert.equal((await state()).status, 'idle', 'late report/completion cannot revive a reset run');
  await act('start', { duration: 30, providerCalls: 3 });
  await advance(1000);
  await act('start', { duration: 30, providerCalls: 3 });
  assert.equal(await timers(), 1, 'repeated start does not leak timers');
  await act('report', 'synthesizing', 100);
  await advance(180000);
  assert.ok((await state()).percent < 100);
  await act('complete');
  assert.equal((await state()).percent, 100, 'only explicit successful completion reaches 100');
  assert.equal((await state()).status, 'completed');
  assert.equal(await timers(), 0);
  assert.equal(await page.$eval('[role="progressbar"]', node => node.getAttribute('aria-valuenow')), '100');
  assert.equal((await page.evaluate(() => JSON.parse(sessionStorage.getItem('jingyu.shot-recognition-timing.v1')))).length, 1);
  assert.ok((await pipelineLayout(page, '.recognition-pipeline')).steps.every(step => step.hasCheck && !step.hasSpinner));
  await act('start', { duration: 30, providerCalls: 3 });
  assert.equal((await state()).sampleCount, 1, 'future runs use bounded successful duration samples');
  assert.match(await page.$eval('.shot-progress-hint', node => node.textContent), /参考近期处理耗时/);
  await page.click('button');
  assert.equal(await timers(), 0, 'unmount cleans up the interval');
  await advance(60000);
  assert.equal(await page.$('.shot-recognition-progress'), null);
  await page.click('button');
  assert.equal((await state()).status, 'idle', 'mounting a new workspace does not restore stale progress');
  assert.deepEqual(writes, [], 'navigation, layout and UI-state checks must not charge or save anything');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(unexpected, []);
});
