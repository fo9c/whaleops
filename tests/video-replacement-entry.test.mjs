import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

test('replacement entry shows inspiration without discarding drafts or polling tasks', { timeout: 60000 }, async t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'replacement-entry-'));
  let browser, vite;
  t.after(async () => { await browser?.close(); await vite?.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
  let refreshes = 0;
  const run = { id: 'fixture-run', mode: 'replacement', taskStatus: 'RUNNING', prompt: '替换素材测试', parameters: {}, createdAt: new Date().toISOString(), inputMedia: [
    { type: 'reference_video', name: '原视频测试.mp4' },
    { type: 'reference_image', name: '目标产品.png', url: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="40" height="40"%3E%3Crect width="40" height="40" fill="blue"/%3E%3C/svg%3E' },
  ] };
  const completed = { ...run, id: 'completed-run', taskStatus: 'SUCCEEDED', videoUrl: 'https://expired.invalid/result.mp4', archivedVideoUrl: '/assets/inspiration/character-swap-dance-result.mp4', inputMedia: [
    { type: 'reference_video', name: '归档原片.mp4', url: '/assets/inspiration/character-swap-dance-source.mp4', mediaPath: '/assets/inspiration/character-swap-dance-source.mp4' },
    run.inputMedia[1],
  ] };
  const legacy = { ...completed, id: 'legacy-run', inputMedia: [{ type: 'reference_video', name: '未归档原片.mp4' }] };
  vite = await createServer({ configFile: false, cacheDir: path.join(scratch, 'vite'), plugins: [react(), {
    name: 'isolated-api', configureServer(server) { server.middlewares.use((req, res, next) => {
      if (!req.url.startsWith('/api/')) return next();
      let value = {};
      if (req.url === '/api/auth/session') value = { authenticated: true, user: { id: 'fixture-user', name: 'Test', role: 'admin', status: 'admin' } };
      if (req.url === '/api/video-runs') value = { runs: [run, completed, legacy] };
      if (req.url === '/api/one-click-remake/inspiration') value = { inspiration: { id: 'fixture-remake-inspiration', title: '同款案例', sourceUrl: '/assets/inspiration/character-swap-dance-source.mp4', resultUrl: '/assets/inspiration/character-swap-dance-result.mp4' } };
      if (req.url === '/api/video-replacement/inspirations') value = { inspirations: [
        { type: 'product', title: '车载香薰 · 产品替换', description: '产品案例', sourceUrl: '/assets/inspiration/character-swap-dance-source.mp4', targetUrl: '/assets/reference-tumbler.png', resultUrl: '/assets/inspiration/character-swap-dance-result.mp4', captions: { source: '产品原视频', target: '产品替换素材', result: '产品模仿视频' } },
        { type: 'scene', title: '室内口播 · 场景替换', description: '场景案例', sourceUrl: '/assets/inspiration/character-swap-dance-source.mp4', targetUrl: '/assets/model-tumbler.png', resultUrl: '/assets/inspiration/character-swap-dance-result.mp4', captions: { source: '场景原视频', target: '场景替换素材', result: '场景模仿视频' } },
      ] };
      if (req.url.startsWith('/api/video-runs/')) { value = req.url.includes(completed.id) ? completed : req.url.includes(legacy.id) ? legacy : run; if (req.url.endsWith('/refresh')) refreshes++; }
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));
    }); },
  }], server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
  await vite.listen();
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox', '--disable-background-networking'] });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', req => req.url().startsWith(origin) || /^(data:|blob:)/.test(req.url()) ? req.continue() : req.abort());
  await page.evaluateOnNewDocument(() => sessionStorage.setItem('yingyan.workspace-session.fixture-user', JSON.stringify({ activeTool: 'replicate' })));
  await page.goto(origin);
  await page.waitForSelector('.replacement-inspiration');
  assert.equal(await page.$('.page-header'), null);
  assert.equal(await page.$$eval('.replacement-inspiration-types button', nodes => nodes.map(node => node.textContent.trim()).join(',')), '人物,产品,场景');
  assert.equal(await page.$('.replacement-inspiration-card-title'), null, 'the duplicate case heading and description are removed');
  assert.deepEqual(await page.$$eval('.replacement-inspiration-control > span', nodes => nodes.map(node => node.textContent.trim())), ['灵感品类', '查看方式']);
  assert.equal(await page.$eval('.replacement-inspiration-toolbar button:nth-of-type(2)', node => node.getAttribute('aria-pressed')), 'true');
  await page.waitForSelector('.replacement-inspiration-comparison .remake-compare-grid');
  await page.click('.replacement-inspiration-types button:nth-child(2)');
  await page.waitForFunction(() => document.querySelector('.replacement-inspiration-types button:nth-child(2)')?.getAttribute('aria-selected') === 'true');
  assert.equal(await page.$eval('.replacement-inspiration-toolbar button:nth-of-type(2)', node => node.getAttribute('aria-pressed')), 'true', 'changing category preserves the chosen view');
  await page.click('.replacement-inspiration-toolbar button:first-of-type');
  await page.waitForSelector('.replacement-inspiration-overview');
  assert.match(await page.$eval('.replacement-inspiration-overview', node => node.textContent), /产品原视频.*产品替换素材.*产品模仿视频/s);
  assert.equal(await page.$eval('.replacement-inspiration-arrow', node => node.textContent.trim()), '', 'the flow indicator has no text badge');
  assert.ok(await page.$('.replacement-inspiration-arrow svg.lucide-chevron-down'), 'the flow indicator is a simple downward chevron');
  await page.click('.replacement-inspiration-toolbar button:nth-child(2)');
  await page.waitForSelector('.replacement-inspiration-comparison .remake-compare-grid');
  assert.equal(await page.$$eval('.replacement-inspiration-comparison video', nodes => nodes.length), 2);
  const originalViewport = page.viewport();
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewport(viewport);
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect.getComputedTiming().iterations === Infinity));
    const controls = await page.$eval('.replacement-inspiration-controls', node => {
      const rect = element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }; };
      const bounds = rect(node), columns = [...node.children].map(rect);
      const buttons = [...node.querySelectorAll('button')].map(button => ({ text: button.textContent, bounds: rect(button), clientWidth: button.clientWidth, scrollWidth: button.scrollWidth }));
      const contained = buttons.every(button => button.bounds.left >= bounds.left - 1 && button.bounds.right <= bounds.right + 1 && button.scrollWidth <= button.clientWidth + 1);
      return { bounds, columns, buttons, contained, widthFits: node.scrollWidth <= node.clientWidth + 1, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth };
    });
    if ((!controls.contained || !controls.widthFits) && process.env.JINGYU_COMPARISON_SCREENSHOT) await page.screenshot({ path: process.env.JINGYU_COMPARISON_SCREENSHOT.replace(/\.png$/, `-${viewport.width}-overflow.png`), fullPage: true });
    assert.ok(controls.contained && controls.widthFits, `inspiration controls remain fully visible at ${viewport.width}px: ${JSON.stringify(controls)}`);
    if (viewport.width === 1440) {
      assert.ok(Math.abs(controls.columns[0].top - controls.columns[1].top) < 1 && controls.columns[0].right <= controls.columns[1].left, 'category and viewing mode form two columns on one desktop row');
    }
    const fitted = await page.$$eval('.replacement-inspiration-comparison video', videos => videos.every(video => {
      const media = video.getBoundingClientRect(), stage = video.parentElement.getBoundingClientRect();
      const style = getComputedStyle(video);
      return Math.abs(media.width - stage.width) < 1 && Math.abs(media.height - stage.height) < 1
        && Math.abs(media.top - stage.top) < 1 && Math.abs(media.left - stage.left) < 1
        && style.objectFit === 'contain' && style.objectPosition === '50% 50%'
        && parseFloat(style.borderTopWidth) === 0;
    }));
    assert.ok(fitted, `comparison videos fill their stages and stay centered at ${viewport.width}px`);
  }
  await page.setViewport({ width: 1440, height: 1000 });
  if (process.env.JINGYU_COMPARISON_SCREENSHOT) {
    await page.waitForFunction(() => [...document.querySelectorAll('.replacement-inspiration-comparison video')].every(video => video.readyState >= 2));
    await (await page.$('.replacement-inspiration-card')).screenshot({ path: process.env.JINGYU_COMPARISON_SCREENSHOT });
  }
  await page.setViewport(originalViewport);
  await page.click('.replacement-inspiration-types button:nth-child(3)');
  await page.waitForFunction(() => document.querySelector('.replacement-inspiration-types button:nth-child(3)')?.getAttribute('aria-selected') === 'true');
  await page.click('.replacement-inspiration-toolbar button:first-of-type');
  await page.waitForSelector('.replacement-inspiration-overview');
  assert.match(await page.$eval('.replacement-inspiration-overview', node => node.textContent), /场景原视频.*场景替换素材.*场景模仿视频/s);
  assert.equal(await page.$eval('.replacement-ai-enabled', node => node.textContent.trim()), '已启用 AI 优化');
  assert.equal(await page.$$eval('.replacement-instruction-actions button', nodes => nodes.length), 0);
  assert.ok(await page.$('.replacement-instruction-card .prompt-editor'), '替换要求复用视频生成的提示词编辑器');
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    await page.setViewport(viewport);
    const promptLayout = await page.$eval('.replacement-instruction-card', card => {
      const editor = card.querySelector('.prompt-editor');
      const input = card.querySelector('.prompt-editor-inline');
      const footer = card.querySelector('.prompt-editor-footer');
      const contentRight = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
      return {
        editorWidth: editor.getBoundingClientRect().width,
        inputWidth: input.getBoundingClientRect().width,
        footerWidth: footer.getBoundingClientRect().width,
        rightOverflow: Math.max(input.getBoundingClientRect().right, footer.getBoundingClientRect().right) - contentRight,
        horizontalScroll: editor.scrollWidth - editor.clientWidth,
        boxSizing: getComputedStyle(input).boxSizing,
      };
    });
    assert.ok(Math.abs(promptLayout.editorWidth - promptLayout.inputWidth) <= 1 && Math.abs(promptLayout.editorWidth - promptLayout.footerWidth) <= 1, `替换提示词输入与底栏在 ${viewport.width}px 保持同宽`);
    assert.ok(promptLayout.rightOverflow <= 1 && promptLayout.horizontalScroll <= 1, `替换提示词在 ${viewport.width}px 不溢出卡片`);
    assert.equal(promptLayout.boxSizing, 'border-box');
  }
  await page.setViewport({ width: 1440, height: 1000 });
  for (const ratio of ['3:4', '9:16', '16:9', '4:3', '1:1']) {
    await page.click('.replacement-preset-field [aria-label="画面比例"]');
    await page.evaluate(ratio => [...document.querySelectorAll('.replacement-preset-menu button')].find(n => n.querySelector('b')?.textContent === ratio).click(), ratio);
    const dimensions = await page.$eval('.replacement-preset-field .ratio-popover-trigger .aspect-ratio-glyph svg', n => { const r = n.getBoundingClientRect(); return [r.width, r.height]; });
    const [w, h] = ratio.split(':').map(Number);
    assert.ok(Math.abs(dimensions[0] / dimensions[1] - w / h) < .01, `${ratio} glyph must retain its real ratio`);
  }
  await page.type('.replacement-instruction-card textarea', '保留测试草稿');
  assert.equal(await page.$$eval('.replacement-type-switch button', nodes => nodes.map(n => n.textContent).join(',')), '人物,产品,场景');
  await page.click('.replacement-type-switch button:nth-child(3)');
  if (process.env.JINGYU_TEST_SCREENSHOT) await (await page.$('.replacement-type-switch')).screenshot({ path: process.env.JINGYU_TEST_SCREENSHOT });
  assert.equal(await page.$eval('.replacement-type-switch button:nth-child(3)', n => n.getAttribute('aria-pressed')), 'true');
  assert.equal(await page.$('.replacement-history'), null);
  await page.click('[aria-controls="replacement-history-panel"]');
  await page.waitForSelector('.replacement-history-item');
  await page.waitForFunction(() => document.querySelector('.replacement-history-thumbnail img')?.naturalWidth > 0);
  assert.match(await page.$eval('.replacement-history-copy b', n => n.textContent), /原视频测试.mp4 → 目标产品.png/);
  await page.click('.replacement-history-item');
  await page.waitForSelector('.replacement-run-detail');
  for (const [width, height] of [[1080, 1920], [1920, 1080], [800, 800]]) {
    await page.$eval('.replacement-preview-stage img', (img, dimensions) => {
      img.src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${dimensions[0]}" height="${dimensions[1]}"><rect width="100%" height="100%" fill="blue"/></svg>`);
    }, [width, height]);
    await page.waitForFunction(width => document.querySelector('.replacement-preview-stage img')?.naturalWidth === width, {}, width);
    const fitted = await page.$eval('.replacement-preview-stage img', img => {
      const media = img.getBoundingClientRect(), stage = img.parentElement.getBoundingClientRect();
      return getComputedStyle(img).objectFit === 'contain' && media.width <= stage.width && media.height <= stage.height && media.top >= stage.top && media.bottom <= stage.bottom;
    });
    assert.ok(fitted, `${width}x${height} preview fits fully inside its stage`);
  }
  assert.equal(await page.$('.replacement-history'), null);
  const nav = async title => page.evaluate(title => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === title)?.click(), title);
  await nav('视频内容替换');
  await page.waitForSelector('.replacement-inspiration');
  assert.equal(await page.$eval('.replacement-inspiration-types button:first-child', n => n.getAttribute('aria-selected')), 'true');
  assert.equal(await page.$eval('.replacement-inspiration-toolbar button:nth-child(2)', n => n.getAttribute('aria-pressed')), 'true', 're-entering replacement resets inspiration to original comparison');
  await page.click('.replacement-inspiration-toolbar button:first-child');
  await page.waitForSelector('.replacement-inspiration-overview');
  await nav('首页'); await nav('视频内容替换');
  await page.waitForSelector('.replacement-inspiration');
  assert.equal(await page.$eval('.replacement-inspiration-toolbar button:nth-child(2)', n => n.getAttribute('aria-pressed')), 'true', 'navigating away and back also defaults to comparison');
  assert.equal(await page.$eval('.replacement-instruction-card textarea', n => n.value), '保留测试草稿');
  assert.equal(await page.$eval('.replacement-type-switch button:nth-child(3)', n => n.getAttribute('aria-pressed')), 'true');
  const before = refreshes;
  await page.waitForFunction(() => !!document.querySelector('.replacement-inspiration'));
  await new Promise(resolve => setTimeout(resolve, 16000));
  assert.ok(refreshes > before, 'background polling continues');
  assert.ok(await page.$('.replacement-inspiration'), 'polling does not steal the view');
  assert.deepEqual(errors, []);
  await page.setViewport({ width: 1440, height: 1000 });
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect.getComputedTiming().iterations === Infinity));
  const headingStyle = () => page.$$eval('.video-workspace-result-header .video-workspace-heading h2', nodes => {
    const el = nodes.find(el => el.getBoundingClientRect().width > 0);
    const style = getComputedStyle(el);
    return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.color];
  });
  const workspaceBox = () => page.$$eval('.video-business-workspace', nodes => {
    const el = nodes.find(el => el.getBoundingClientRect().width > 0);
    const box = el.getBoundingClientRect();
    return [box.x, box.y, box.width, getComputedStyle(el).gridTemplateColumns];
  });
  const introBox = () => page.$$eval('.video-workspace-intro', nodes => { const box = nodes.find(el => el.getBoundingClientRect().width > 0).getBoundingClientRect(); return [box.width, box.height]; });
  const replacementHeading = await headingStyle(), replacementLayout = await workspaceBox(), replacementIntro = await introBox();
  if (process.env.JINGYU_STYLE_SCREENSHOTS) await page.screenshot({ path: `${process.env.JINGYU_STYLE_SCREENSHOTS}-replacement.png` });
  await page.click('[aria-controls="replacement-history-panel"]');
  await page.evaluate(() => [...document.querySelectorAll('.replacement-history-item')].find(el => el.textContent.includes('归档原片.mp4') && !el.textContent.includes('未归档')).click());
  await page.waitForSelector('.replacement-completed-result .remake-single-stage video');
  assert.match(await page.$eval('.replacement-completed-result video', el => el.src), /character-swap-dance-result.mp4$/, 'completed records prefer the local result over expired upstream URLs');
  await page.click('.replacement-completed-result .remake-result-view button:nth-child(2)');
  await page.waitForFunction(() => [...document.querySelectorAll('.replacement-completed-result video')].length === 2 && [...document.querySelectorAll('.replacement-completed-result video')].every(el => el.readyState >= 2));
  await page.select('.replacement-completed-result [aria-label="对比音频来源"]', 'mute');
  await page.click('.replacement-completed-result .remake-compare-play');
  await page.waitForFunction(() => [...document.querySelectorAll('.replacement-completed-result video')].every(el => el.currentTime > .1 && !el.paused));
  await page.click('.replacement-completed-result .remake-compare-play');
  assert.ok(await page.$$eval('.replacement-completed-result video', videos => videos.every(el => el.paused)));
  if (process.env.JINGYU_STYLE_SCREENSHOTS) await page.screenshot({ path: `${process.env.JINGYU_STYLE_SCREENSHOTS}-record.png` });
  await page.click('[aria-controls="replacement-history-panel"]');
  await page.evaluate(() => [...document.querySelectorAll('.replacement-history-item')].find(el => el.textContent.includes('未归档原片.mp4')).click());
  await page.waitForSelector('.replacement-completed-result .remake-compare-unavailable');
  assert.ok(await page.$eval('.replacement-completed-result .remake-result-view button:nth-child(2)', el => el.disabled));
  assert.equal(await page.$$eval('.replacement-completed-result video', videos => videos.length), 1, 'switching records clears the previous comparison');
  await nav('一键做同款');
  await page.waitForSelector('.remake-output', { visible: true });
  await page.waitForSelector('.remake-inspiration .remake-compare-grid', { visible: true });
  assert.equal(await page.$$eval('.remake-inspiration video', videos => videos.length), 2, 'one-click remake keeps its original comparison inspiration');
  assert.equal(await page.$('.remake-inspiration .replacement-inspiration-controls'), null, 'replacement-only controls do not alter one-click remake');
  assert.deepEqual(await headingStyle(), replacementHeading, 'business tools share result title typography');
  assert.deepEqual(await workspaceBox(), replacementLayout, 'tool switching preserves workspace boundaries and columns');
  if (process.env.JINGYU_STYLE_SCREENSHOTS) await page.screenshot({ path: `${process.env.JINGYU_STYLE_SCREENSHOTS}-remake.png` });
  await nav('数字人口播');
  await page.waitForSelector('.dh-intro-card', { visible: true });
  assert.equal(await page.$('.page-header'), null);
  assert.match(await page.$eval('.dh-intro-card', n => n.textContent), /数字人口播/);
  assert.deepEqual(await headingStyle(), replacementHeading);
  assert.deepEqual(await workspaceBox(), replacementLayout);
  assert.deepEqual(await introBox(), replacementIntro, 'intro cards share dimensions');
  if (process.env.JINGYU_STYLE_SCREENSHOTS) await page.screenshot({ path: `${process.env.JINGYU_STYLE_SCREENSHOTS}-digital-human.png` });
  await nav('视频生成');
  const picture = path.join(scratch, 'preview.png');
  fs.writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
  const upload = await page.waitForSelector('input[type="file"][multiple]');
  await upload.uploadFile(picture);
  await page.waitForSelector('.video-direct-media-tile img');
  await page.click('.video-direct-media-tile > button:first-child');
  await page.waitForSelector('.video-reference-lightbox[open]');
  assert.equal(await page.$eval('.video-direct-media-tile > button:first-child img', img => getComputedStyle(img).objectFit), 'contain');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.video-reference-lightbox[open]'));
  const chooser = page.waitForFileChooser();
  await page.click('.video-reference-replace');
  await (await chooser).cancel();
});
