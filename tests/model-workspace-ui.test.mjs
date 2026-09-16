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

const tools = [
  { nav: '文本模型调用', title: '对话记录', name: 'text' },
  { nav: '图像生成', title: '图像记录', name: 'image' },
  { nav: '视频生成', title: '视频记录', name: 'video' },
];

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.querySelector('.main-shell').scrollTop = 0;
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function layout(page) {
  return page.evaluate(() => {
    const root = [...document.querySelectorAll('.model-tool-workspace')].find(node => node.getBoundingClientRect().width > 0);
    const left = root.querySelector(':scope > .text-input-panel');
    const result = root.querySelector(':scope > .text-conversation-panel');
    const header = result.querySelector('.model-result-header');
    const title = header.querySelector('h2');
    const summary = header.querySelector('.model-result-summary');
    const actions = header.querySelector('.model-result-actions');
    const inputScroll = left.querySelector('.text-input-scroll');
    const rect = node => {
      const box = node.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
    };
    const headerBox = rect(header);
    const rootBox = rect(root);
    const outOfBounds = [...header.querySelectorAll('button, h2, .model-result-summary, .model-result-actions')].filter(node => {
      const box = rect(node);
      return box.width > 0 && (box.x < headerBox.x - 1 || box.right > headerBox.right + 1 || box.y < headerBox.y - 1 || box.bottom > headerBox.bottom + 1);
    }).map(node => ({ tag: node.tagName, className: node.className, text: node.textContent, ...rect(node) }));
    const workspaceOutOfBounds = [...root.querySelectorAll('*')].filter(node => {
      const box = rect(node);
      return box.width > 0 && (box.x < rootBox.x - 1 || box.right > rootBox.right + 1);
    }).slice(0, 12).map(node => ({ tag: node.tagName, className: node.className, text: node.textContent?.trim().slice(0, 80), ...rect(node), ownOverflow: node.scrollWidth - node.clientWidth }));
    const videoAudio = root.querySelector('.video-basic-audio');
    return {
      root: rootBox, left: rect(left), result: rect(result), header: headerBox,
      summary: rect(summary), actions: rect(actions),
      titleText: title.textContent.trim(), titleFont: getComputedStyle(title).fontSize,
      summaryFont: getComputedStyle(summary).fontSize,
      columns: getComputedStyle(root).gridTemplateColumns,
      gap: parseFloat(getComputedStyle(root).columnGap),
      resultMinHeight: parseFloat(getComputedStyle(result).minHeight),
      resultContentWidth: result.clientWidth,
      inputScrollbar: getComputedStyle(inputScroll).scrollbarWidth,
      headerOverflow: header.scrollWidth - header.clientWidth,
      actionsOverflow: actions.scrollWidth - actions.clientWidth,
      workspaceOverflow: root.scrollWidth - root.clientWidth,
      outOfBounds, workspaceOutOfBounds,
      videoAudio: videoAudio ? {
        box: rect(videoAudio), grid: getComputedStyle(videoAudio).gridTemplateColumns,
        parentBox: rect(videoAudio.parentElement), parentDisplay: getComputedStyle(videoAudio.parentElement).display,
      } : null,
      viewportWidth: innerWidth,
    };
  });
}

function close(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) <= 1, `${message}: expected ${expected}, got ${actual}`);
}

async function changeStage(page, name) {
  await page.evaluate(stage => {
    const root = [...document.querySelectorAll('.model-tool-workspace')].find(node => node.getBoundingClientRect().width > 0);
    [...root.querySelectorAll('.text-input-stage-tabs button')].find(node => node.textContent.includes(stage)).click();
  }, name);
  await settle(page);
}

async function parameterTypography(page) {
  return page.evaluate(() => {
    const root = [...document.querySelectorAll('.model-tool-workspace')].find(node => node.getBoundingClientRect().width > 0);
    const rows = [...root.querySelectorAll('.developer-parameter')].filter(node => node.getBoundingClientRect().width > 0);
    return rows.map(row => {
      const label = row.querySelector(':scope > span');
      const code = label?.querySelector('code');
      const hint = label?.querySelector('small');
      const field = row.querySelector(':scope > input, :scope > select');
      return {
        name: code?.textContent || '', hintText: hint?.textContent || '',
        code: code ? getComputedStyle(code).fontSize : null,
        hint: hint ? getComputedStyle(hint).fontSize : null,
        hintWhiteSpace: hint ? getComputedStyle(hint).whiteSpace : null,
        field: field ? getComputedStyle(field).fontSize : null,
        labelOverflow: label ? label.scrollWidth - label.clientWidth : 0,
      };
    });
  });
}

test('model tools keep unified columns and result headers across desktop and narrow viewports', { skip: !executablePath, timeout: 90000 }, async context => {
  // In-memory GET fixtures are the only backend here. Never connect a live
  // browser, open the product database or allow generation/record writes.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-model-workspace-ui-'));
  const evidence = [];
  let browser, vite;
  context.after(async () => {
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'model-workspace-layout.json'), JSON.stringify(evidence, null, 2));
    }
    await browser?.close();
    await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const writes = [], errors = [], blocked = [], unexpected = [];
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-model-layout-fixture', configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const route = new URL(req.url, 'http://localhost').pathname;
        if (!route.startsWith('/api/')) return next();
        const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
        if (req.method !== 'GET') { writes.push(`${req.method} ${route}`); res.statusCode = 403; return send({ error: 'Layout tests forbid writes and paid calls' }); }
        if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'fixture-layout', name: '布局测试', role: 'admin', status: 'admin' } });
        if (route === '/api/settings/provider') return send({ hasApiKey: true, name: '测试服务商', defaultModel: 'fixture-model' });
        if (route === '/api/models') return send({ models: [] });
        if (route === '/api/credits/pricing') return send({ pricing: [] });
        if (route === '/api/conversations') return send({ conversations: [] });
        if (route === '/api/image-runs' || route === '/api/video-runs') return send({ runs: [] });
        if (route === '/api/assets') return send({ assets: [] });
        if (route === '/api/materials') return send({ materials: [] });
        if (route === '/api/characters') return send({ characters: [] });
        unexpected.push(`${req.method} ${route}`); res.statusCode = 404; return send({ error: 'Unknown isolated fixture route' });
      });
    } }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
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
  await page.evaluateOnNewDocument(() => sessionStorage.setItem('yingyan.workspace-session.fixture-layout', JSON.stringify({ activeTool: 'text-chat', dataMode: 'resolver' })));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(origin, { waitUntil: 'networkidle0' });
  for (const width of [1440, 1180, 1024, 900, 390]) {
    await page.setViewport({ width, height: 1000 });
    const desktop = width > 900;
    const measurements = [];
    for (const tool of tools) {
      await page.click(`.sidebar [aria-label="${tool.nav}"]`);
      await page.waitForFunction(title => [...document.querySelectorAll('.model-tool-workspace')].some(node => node.getBoundingClientRect().width > 0 && node.querySelector('.model-result-header h2')?.textContent.trim() === title), {}, tool.title);
      await changeStage(page, '基础参数');
      const basic = await layout(page);
      evidence.push({ width, tool: tool.name, stage: 'basic', ...basic });
      measurements.push(basic);
      assert.equal(basic.titleText, tool.title);
      assert.equal(basic.titleFont, '15px', `${tool.name} result heading shares 15px type`);
      assert.equal(basic.summaryFont, '12px', `${tool.name} metadata shares 12px type`);
      assert.equal(basic.inputScrollbar, 'none', `${tool.name} input remains scrollable without a visible rail`);
      close(basic.gap, 14, `${width}px ${tool.name} workspace gap`);
      assert.ok(basic.root.x >= 0 && basic.root.right <= width + 1, `${tool.name} workspace remains inside the ${width}px viewport`);
      assert.ok(basic.headerOverflow <= 1, `${tool.name} header does not overflow at ${width}px`);
      assert.ok(basic.actionsOverflow <= 1, `${tool.name} header controls do not overflow at ${width}px`);
      assert.ok(basic.workspaceOverflow <= 1, `${tool.name} workspace does not scroll horizontally at ${width}px: ${JSON.stringify({ out: basic.workspaceOutOfBounds, videoAudio: basic.videoAudio, root: basic.root, left: basic.left })}`);
      assert.deepEqual(basic.outOfBounds, [], `${tool.name} header content fits at ${width}px`);
      close(basic.header.height, basic.resultContentWidth <= 640 ? 92 : 64, `${width}px ${tool.name} header height responds to result column width`);
      if (desktop) {
        close(basic.left.width, width > 1180 ? 430 : 380, `${width}px ${tool.name} fixed input column`);
        close(basic.left.y, basic.result.y, `${tool.name} desktop columns align at the top`);
        close(basic.result.x - basic.left.right, 14, `${tool.name} actual desktop column gap`);
        assert.ok(basic.result.right <= width + 1);
      } else {
        close(basic.left.width, basic.root.width, `${tool.name} narrow input uses full width`);
        close(basic.result.width, basic.root.width, `${tool.name} narrow result uses full width`);
        close(basic.left.x, basic.result.x, `${tool.name} narrow columns share one left edge`);
        assert.ok(basic.result.y >= basic.left.bottom + 13, `${tool.name} narrow result stacks after input`);
        assert.ok(basic.result.height >= 660 && basic.resultMinHeight >= 660, `${tool.name} stacked result keeps a usable minimum height`);
      }

      if (process.env.JINGYU_TEST_ARTIFACT_DIR && (width === 1440 || width === 390)) {
        fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
        if (width === 1440) await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `model-workspace-${tool.name}-${width}.png`), fullPage: true });
        else {
          const header = await page.evaluateHandle(() => [...document.querySelectorAll('.model-result-header')].find(node => node.getBoundingClientRect().width > 0));
          await header.asElement().screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `model-workspace-${tool.name}-${width}-header.png`) });
        }
      }
      await changeStage(page, '高级参数');
      const advanced = await layout(page);
      const parameterType = await parameterTypography(page);
      evidence.push({ width, tool: tool.name, stage: 'advanced', ...advanced });
      for (const property of ['x', 'y', 'width']) close(advanced.root[property], basic.root[property], `${tool.name} stage change preserves workspace ${property} at ${width}px`);
      for (const property of ['x', 'width']) {
        close(advanced.left[property], basic.left[property], `${tool.name} stage change preserves input ${property}`);
        close(advanced.result[property], basic.result[property], `${tool.name} stage change preserves result ${property}`);
      }
      if (desktop) {
        close(advanced.root.height, basic.root.height, `${tool.name} desktop stage change preserves workspace height`);
        close(advanced.result.y, basic.result.y, `${tool.name} desktop stage change preserves header top`);
      }
      close(advanced.header.height, basic.header.height, `${tool.name} stage change preserves header height`);
      assert.deepEqual(advanced.outOfBounds, [], `${tool.name} advanced-stage header content fits`);
      assert.ok(advanced.workspaceOverflow <= 1, `${tool.name} advanced stage does not cause horizontal overflow at ${width}px: ${JSON.stringify(advanced.workspaceOutOfBounds)}`);
      assert.equal(advanced.inputScrollbar, 'none', `${tool.name} advanced input hides its visual scrollbar`);
      assert.ok(parameterType.length > 0, `${tool.name} advanced stage exposes technical parameters`);
      for (const row of parameterType) {
        assert.equal(row.code, '11.5px', `${tool.name} parameter names use the compact technical label size`);
        assert.equal(row.hint, '10.5px', `${tool.name} parameter hints stay one level below labels`);
        assert.equal(row.hintWhiteSpace, 'nowrap', `${tool.name} parameter hints do not wrap into tall labels`);
        assert.equal(row.field, '12px', `${tool.name} technical inputs match their parameter names`);
        assert.ok(row.labelOverflow <= 1, `${tool.name} ${row.name}/${row.hintText} technical label row fits without horizontal overflow (overflow ${row.labelOverflow}px at ${width}px)`);
      }
      await changeStage(page, '基础参数');
    }
    const reference = measurements[0];
    for (const [index, current] of measurements.entries()) {
      const name = tools[index].name;
      for (const box of ['root', 'left', 'result', 'header']) {
        for (const property of desktop ? ['x', 'y', 'width'] : ['x', 'width']) close(current[box][property], reference[box][property], `${width}px ${name}/${tools[0].name} shared ${box} ${property}`);
      }
      close(current.header.height, reference.header.height, `${width}px all result headers share height`);
    }
  }
  assert.deepEqual(writes, [], 'layout navigation and stage changes make no writes or paid calls');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(unexpected, []);
});
