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

const inline = label => `textarea.prompt-editor-inline[aria-label="${label}"]`;
const expand = label => `.prompt-editor-expand[aria-label="展开编辑${label}"]`;
const dialog = label => `.prompt-editor-dialog[aria-label="${label}展开编辑"][open]`;
const expanded = label => `.prompt-editor-expanded-input[aria-label="${label}大窗口编辑"]`;

async function replaceText(page, selector, value) {
  const input = await page.waitForSelector(selector, { visible: true });
  await input.focus();
  await input.evaluate(node => node.select());
  await page.keyboard.sendCharacter(value);
}

async function dimensions(page, selector) {
  return page.$eval(selector, node => ({
    height: node.getBoundingClientRect().height,
    width: node.getBoundingClientRect().width,
    scrollHeight: node.scrollHeight,
    clientHeight: node.clientHeight,
    overflowY: getComputedStyle(node).overflowY,
  }));
}

async function finishEditing(page, label) {
  await page.$eval(dialog(label), node => [...node.querySelectorAll('button')].find(button => button.textContent.includes('完成编辑')).click());
  await page.waitForSelector(dialog(label), { hidden: true });
  assert.equal(await page.$eval(expand(label), node => document.activeElement === node), true, 'closing restores focus to the expand button');
}

async function openAnimatedEditor(page, label) {
  const previousStarts = await page.evaluate(label => window.__promptEditorAnimations.filter(event => event.label === `${label}展开编辑` && !event.pseudoElement).length, label);
  await page.click(expand(label));
  await page.waitForSelector(dialog(label), { visible: true });
  await page.waitForFunction((label, previous) => window.__promptEditorAnimations.filter(event => event.label === `${label}展开编辑` && !event.pseudoElement).length > previous, {}, label, previousStarts);
  const motion = await page.$eval(dialog(label), node => {
    const style = getComputedStyle(node);
    const backdrop = getComputedStyle(node, '::backdrop');
    const enter = node.getAnimations().find(animation => animation.animationName === 'prompt-editor-enter');
    return {
      name: style.animationName, duration: style.animationDuration,
      backdropName: backdrop.animationName, backdropDuration: backdrop.animationDuration,
      frames: enter?.effect.getKeyframes().map(frame => ({ opacity: frame.opacity, transform: frame.transform })),
    };
  });
  assert.equal(motion.name, 'prompt-editor-enter');
  assert.equal(motion.duration, '0.18s');
  assert.equal(motion.backdropName, 'prompt-editor-backdrop-enter');
  assert.equal(motion.backdropDuration, '0.16s');
  assert.equal(motion.frames?.[0].opacity, '0');
  assert.match(motion.frames?.[0].transform || '', /translateY\(6px\).*scale\(0\.99\)/);
  assert.equal(motion.frames?.at(-1).opacity, '1');
  assert.equal(motion.frames?.at(-1).transform, 'none');
  // Every open, including repeated opens of the same dialog, must restart the
  // animation. Measure geometry only after its real animation finishes.
  await page.$eval(dialog(label), async node => {
    await Promise.all(node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
  });
}

test('prompt editors auto-grow and offer synchronized, keyboard-safe large editing across model tools', { skip: !executablePath, timeout: 90000 }, async context => {
  // Isolated browser + in-memory API fixture: no live session, SQLite, model
  // invocation or saved user prompt is accessed by this regression check.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-prompt-editor-ui-'));
  let browser, vite;
  context.after(async () => {
    await browser?.close();
    await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const writes = [], errors = [], blocked = [], unexpected = [];
  vite = await createServer({
    root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-prompt-editor-fixture', configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const route = new URL(req.url, 'http://localhost').pathname;
        if (!route.startsWith('/api/')) return next();
        const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
        if (req.method !== 'GET') {
          writes.push(`${req.method} ${route}`);
          res.statusCode = 403;
          return send({ error: 'Prompt editing fixture forbids all writes and paid calls' });
        }
        if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'fixture-editor', name: '提示词测试', role: 'admin', status: 'admin' } });
        if (route === '/api/settings/provider') return send({ hasApiKey: true, defaultModel: 'fixture-model' });
        if (route === '/api/models') return send({ models: [] });
        if (route === '/api/credits/pricing') return send({ pricing: [] });
        if (route === '/api/conversations') return send({ conversations: [] });
        if (route === '/api/image-runs' || route === '/api/video-runs') return send({ runs: [] });
        if (route === '/api/assets') return send({ assets: [] });
        if (route === '/api/materials') return send({ materials: [] });
        if (route === '/api/characters') return send({ characters: [] });
        unexpected.push(`${req.method} ${route}`);
        res.statusCode = 404;
        return send({ error: 'Unknown isolated fixture route' });
      });
    } }],
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error',
  });
  await new Promise((resolve, reject) => {
    vite.httpServer.once('error', reject);
    vite.httpServer.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(origin) || /^(data|blob):/.test(req.url())) void req.continue();
    else { blocked.push(req.url()); void req.abort(); }
  });
  await page.evaluateOnNewDocument(() => {
    sessionStorage.setItem('yingyan.workspace-session.fixture-editor', JSON.stringify({ activeTool: 'text-chat', dataMode: 'resolver' }));
    window.__promptEditorAnimations = [];
    document.addEventListener('animationstart', event => {
      if (event.target.matches?.('.prompt-editor-dialog')) window.__promptEditorAnimations.push({ label: event.target.getAttribute('aria-label'), name: event.animationName, pseudoElement: event.pseudoElement });
    });
  });
  await page.goto(origin, { waitUntil: 'networkidle0' });

  const cases = [
    { label: '用户消息', nav: '文本模型调用', minHeight: 150, countLimit: 8000 },
    { label: '系统消息', nav: '文本模型调用', minHeight: 98, countLimit: 4000, advanced: true },
    { label: '图像提示词', nav: '图像生成', minHeight: 164 },
    { label: '视频提示词', nav: '视频生成', minHeight: 154, countLimit: 20000 },
  ];
  for (const entry of cases) {
    const { label, minHeight } = entry;
    await page.click(`.global-sidebar [aria-label="${entry.nav}"], .sidebar [aria-label="${entry.nav}"]`);
    if (entry.advanced) await page.$eval('.text-input-stage-tabs', node => [...node.querySelectorAll('button')].find(button => button.textContent.includes('高级参数')).click());
    await page.waitForSelector(inline(label), { visible: true });
    await replaceText(page, inline(label), '简短提示词');
    await page.waitForFunction((selector, min) => {
      const height = document.querySelector(selector).getBoundingClientRect().height;
      return height >= min && height <= min + 8;
    }, {}, inline(label), minHeight);
    const small = await dimensions(page, inline(label));
    assert.ok(small.height >= minHeight, `${label} keeps its minimum usable height: ${JSON.stringify(small)}`);
    const footerLayout = await page.$eval(expand(label), button => {
      const footer = button.closest('.prompt-editor-footer');
      const counter = footer.querySelector('.prompt-editor-count');
      const count = counter.getBoundingClientRect();
      const action = button.getBoundingClientRect();
      const row = footer.getBoundingClientRect();
      const style = getComputedStyle(button);
      const card = button.closest('.text-input-card');
      return {
        centerDifference: Math.abs(count.top + count.height / 2 - action.top - action.height / 2),
        leftInset: count.left - row.left,
        rightInset: row.right - action.right,
        height: row.height,
        marginTop: parseFloat(getComputedStyle(footer).marginTop),
        borders: ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(style[`border${side}Width`])),
        background: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        shadow: style.boxShadow,
        hints: footer.querySelectorAll('.prompt-editor-hint').length,
        counter: counter.textContent.replace(/\s/g, ''),
        cardBottomPadding: parseFloat(getComputedStyle(card).paddingBottom),
        footerBottomGap: card.getBoundingClientRect().bottom - row.bottom,
      };
    });
    assert.ok(footerLayout.centerDifference <= 1, `${label} counter and expand action share one vertically centered row`);
    assert.ok(Math.abs(footerLayout.leftInset) <= 1, `${label} counter aligns with the footer's left edge`);
    assert.ok(Math.abs(footerLayout.rightInset) <= 1, `${label} expand action aligns with the footer's right edge`);
    assert.ok(footerLayout.height <= 24, `${label} keeps a compact footer no taller than 24px`);
    assert.ok(footerLayout.marginTop <= 6, `${label} footer stays close to the input`);
    assert.equal(footerLayout.cardBottomPadding, 6, `${label} card trims excess blank space under its footer`);
    assert.ok(footerLayout.footerBottomGap >= 0 && footerLayout.footerBottomGap <= 7, `${label} actual footer-to-card-bottom gap is at most 7px`);
    assert.deepEqual(footerLayout.borders, [0, 0, 0, 0], `${label} expand action has no framed border`);
    assert.equal(footerLayout.background, 'rgba(0, 0, 0, 0)', `${label} expand action has no filled background`);
    assert.equal(footerLayout.backgroundImage, 'none');
    assert.equal(footerLayout.shadow, 'none');
    assert.equal(footerLayout.hints, 0, `${label} omits removed footer hints`);
    assert.equal(footerLayout.counter, entry.countLimit ? `5/${entry.countLimit}` : '5', 'keep known counter limits without inventing an image limit or adding a characters suffix');
    if (label === '图像提示词') {
      assert.equal(await page.$$eval('button', nodes => nodes.some(node => node.textContent.trim() === '填入基础商品图测试提示词')), false, 'the removed image test-fill shortcut is absent');
    }
    if (process.env.JINGYU_TEST_ARTIFACT_DIR && ['图像提示词', '视频提示词'].includes(label)) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      const field = await page.$(inline(label));
      const card = (await field.evaluateHandle(node => node.closest('.text-input-card'))).asElement();
      await card.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `prompt-editor-inline-${label === '图像提示词' ? 'image' : 'video'}.png`) });
    }
    const long = Array.from({ length: 80 }, (_, i) => `第 ${i + 1} 段：保持主体一致，完整描述画面、动作与光线，不生成字幕。`).join('\n');
    await replaceText(page, inline(label), long);
    await page.waitForFunction((selector, min) => document.querySelector(selector).getBoundingClientRect().height > min + 60, {}, inline(label), minHeight);
    const grown = await dimensions(page, inline(label));
    assert.ok(grown.height <= 440, `${label} caps inline growth to preserve workspace access`);
    assert.ok(grown.scrollHeight > grown.clientHeight, `${label} keeps very long content scrollable`);
    assert.match(grown.overflowY, /auto|scroll/);

    await openAnimatedEditor(page, label);
    assert.equal(await page.$eval(expanded(label), node => node.value), long);
    assert.equal(await page.$eval(expanded(label), node => document.activeElement === node), true, 'large editor receives focus');
    assert.equal(await page.$eval(dialog(label), node => node.tagName), 'DIALOG');
    assert.ok((await dimensions(page, expanded(label))).width > grown.width, 'desktop dialog offers a wider writing space');

    const updated = `${long}\n大窗口修改，关闭后必须保留。`;
    await replaceText(page, expanded(label), updated);
    assert.equal(await page.$eval(inline(label), node => node.value), updated, 'both editors share the same live value');
    await page.keyboard.down('Control');
    await page.keyboard.press('Enter');
    await page.keyboard.up('Control');
    await page.keyboard.down('Meta');
    await page.keyboard.press('Enter');
    await page.keyboard.up('Meta');
    assert.deepEqual(writes, [], 'large-editor shortcuts must never submit model calls');
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await page.$eval(dialog(label), node => node.contains(document.activeElement) || document.activeElement === document.body), true, 'native modal cannot tab into an underlying workspace control');
    }
    const retained = await page.$eval(expanded(label), node => node.value);
    await page.keyboard.press('Escape');
    await page.waitForSelector(dialog(label), { hidden: true });
    assert.equal(await page.$eval(inline(label), node => node.value), retained, 'Escape closes without dropping edits');
    assert.equal(await page.$eval(expand(label), node => document.activeElement === node), true);

    await openAnimatedEditor(page, label);
    await replaceText(page, expanded(label), `${label}完成编辑后的内容`);
    await finishEditing(page, label);
    await page.waitForFunction((selector, min) => document.querySelector(selector).getBoundingClientRect().height <= min + 8, {}, inline(label), minHeight);
    assert.equal(await page.$eval(inline(label), node => node.value), `${label}完成编辑后的内容`, 'shorter text shrinks inline field again');

    await openAnimatedEditor(page, label);
    await replaceText(page, expanded(label), `${label}点击外侧保留内容`);
    await page.mouse.click(2, 2);
    await page.waitForSelector(dialog(label), { hidden: true });
    assert.equal(await page.$eval(inline(label), node => node.value), `${label}点击外侧保留内容`);
    if (label === '用户消息' || label === '系统消息') {
      assert.equal(await page.$eval(inline(label), node => node.maxLength), -1, 'existing display-only text counters must not become new length restrictions');
    }
    if (label === '图像提示词') {
      await openAnimatedEditor(page, label);
      await page.$eval(expanded(label), node => {
        const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), char => char.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'prompt-pasted.png', { type: 'image/png' }));
        node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => document.querySelectorAll('.image-reference-grid article').length === 1);
      assert.equal(await page.$eval('.image-reference-grid img', node => node.src.startsWith('data:image/')), true, 'pasted image stays a local reference');
      await finishEditing(page, label);
    }
  }

  assert.equal(await page.$eval(inline('视频提示词'), node => node.maxLength), 20000);
  await openAnimatedEditor(page, '视频提示词');
  assert.equal(await page.$eval(expanded('视频提示词'), node => node.maxLength), 20000);
  await replaceText(page, expanded('视频提示词'), '完整描述主体、镜头和光线。\n'.repeat(35));
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'prompt-editor-expanded.png'), fullPage: true });
  }
  // Viewport changes are confined to this isolated browser, never a user tab.
  await page.setViewport({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const box = document.querySelector('.prompt-editor-dialog[open]')?.getBoundingClientRect();
    return box && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
  });
  const mobile = await page.$eval(dialog('视频提示词'), node => {
    const box = node.getBoundingClientRect();
    return { width: box.width, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth };
  });
  assert.ok(mobile.scrollWidth <= mobile.clientWidth + 1, 'mobile dialog has no horizontal overflow');
  await finishEditing(page, '视频提示词');
  await page.setViewport({ width: 1440, height: 1000 });
  const wrapping = '主体位于画面中心，保持自然光线和产品细节。'.repeat(12);
  await replaceText(page, inline('视频提示词'), wrapping);
  const before = await dimensions(page, inline('视频提示词'));
  await page.setViewport({ width: 1100, height: 1000 });
  await page.waitForFunction((selector, width) => document.querySelector(selector).getBoundingClientRect().width < width - 10, {}, inline('视频提示词'), before.width);
  await page.waitForFunction((selector, height) => document.querySelector(selector).getBoundingClientRect().height > height, {}, inline('视频提示词'), before.height);

  await replaceText(page, inline('视频提示词'), '切换功能前保留的短提示词');
  const visibleBeforeHide = await dimensions(page, inline('视频提示词'));
  await openAnimatedEditor(page, '视频提示词');
  await replaceText(page, expanded('视频提示词'), '大窗口编辑后切换功能，内容继续保留');
  // A native modal intentionally blocks ordinary clicks outside it. Dispatch a
  // route change directly to exercise externally triggered navigation instead.
  await page.$eval('.sidebar [aria-label="图像生成"]', node => node.click());
  await page.waitForSelector(dialog('视频提示词'), { hidden: true });
  await page.waitForFunction(selector => document.querySelector(selector).getBoundingClientRect().width === 0, {}, inline('视频提示词'));
  assert.equal(await page.$eval(inline('视频提示词'), node => node.value), '大窗口编辑后切换功能，内容继续保留', 'route hiding closes the portal without dropping the edited prompt');
  await page.click('.sidebar [aria-label="视频生成"]');
  await page.waitForSelector(inline('视频提示词'), { visible: true });
  assert.equal(await page.$eval(inline('视频提示词'), node => node.value), '大窗口编辑后切换功能，内容继续保留');
  assert.equal(await page.$eval(expand('视频提示词'), node => node.getAttribute('aria-expanded')), 'false', 'returning does not reopen a stale native dialog');

  await page.click('.sidebar [aria-label="图像生成"]');
  await page.waitForFunction(selector => document.querySelector(selector).getBoundingClientRect().width === 0, {}, inline('视频提示词'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const hiddenUpdate = '隐藏期间恢复的长提示词，保持同一输入内容。\n'.repeat(70);
  await page.$eval(inline('视频提示词'), (node, value) => {
    // Simulate an application draft/recreation update while its retained route
    // is hidden; use the native setter so React receives a genuine value change.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, hiddenUpdate);
  assert.equal(await page.$eval(expanded('视频提示词'), node => node.value), hiddenUpdate, 'hidden update reaches the shared controlled value');
  await page.click('.sidebar [aria-label="视频生成"]');
  await page.waitForFunction((selector, height) => document.querySelector(selector).getBoundingClientRect().height > height + 60, {}, inline('视频提示词'), visibleBeforeHide.height);
  const visibleAgain = await dimensions(page, inline('视频提示词'));
  assert.equal(visibleAgain.width, visibleBeforeHide.width, 'returning to exactly the same width still recalculates height');
  assert.ok(visibleAgain.height <= 440 && visibleAgain.scrollHeight > visibleAgain.clientHeight, 'restored long prompt is bounded and scrollable');
  assert.equal(await page.$eval(inline('视频提示词'), node => node.value), hiddenUpdate);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.click(expand('视频提示词'));
  await page.waitForSelector(dialog('视频提示词'), { visible: true });
  const reduced = await page.$eval(dialog('视频提示词'), node => ({
    dialog: getComputedStyle(node).animationName,
    backdrop: getComputedStyle(node, '::backdrop').animationName,
    animations: node.getAnimations({ subtree: true }).filter(animation => ['prompt-editor-enter', 'prompt-editor-backdrop-enter'].includes(animation.animationName)).length,
  }));
  assert.deepEqual(reduced, { dialog: 'none', backdrop: 'none', animations: 0 }, 'reduced-motion preference disables both entrance animations');
  assert.equal(await page.$eval(expanded('视频提示词'), node => document.activeElement === node), true);
  await replaceText(page, expanded('视频提示词'), '减少动态效果时编辑也保持实时同步');
  await page.keyboard.press('Escape');
  await page.waitForSelector(dialog('视频提示词'), { hidden: true });
  assert.equal(await page.$eval(inline('视频提示词'), node => node.value), '减少动态效果时编辑也保持实时同步');
  assert.equal(await page.$eval(expand('视频提示词'), node => document.activeElement === node), true, 'reduced motion preserves Escape and focus restoration');
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await openAnimatedEditor(page, '视频提示词');
  await finishEditing(page, '视频提示词');
  assert.deepEqual(writes, [], 'all editing, paste, navigation and resizing stays local');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(unexpected, []);
});
