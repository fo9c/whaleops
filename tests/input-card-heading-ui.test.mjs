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

const fixtureModule = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Video, RefreshCw } from 'lucide-react';
import { InputCardHeading } from '/src/InputCardHeading.jsx';
import '/src/styles.css';
import '/src/typography-system.css';
function Fixture() {
  const [count, setCount] = useState(0);
  return <main className="app-shell" style={{display:'block',padding:16,width:'100%',boxSizing:'border-box'}}>
    <section data-fixture="long" style={{padding:16,maxWidth:398,margin:'0 auto 16px',border:'1px solid #dce1e8',borderRadius:12}}>
      <InputCardHeading icon={Video} title="原视频与替换素材" description="保留原有上传内容、格式、时长和数量限制，这是一段需要在较窄卡片中自然换行的说明。" meta="仅支持 1 个" actions={<button type="button" aria-label="刷新素材" onClick={() => setCount(value => value + 1)}><RefreshCw/>刷新</button>}/>
      <output data-fixture="count">{count}</output>
    </section>
    <section data-fixture="plain" style={{padding:16,maxWidth:398,margin:'0 auto 16px',border:'1px solid #dce1e8',borderRadius:12}}><InputCardHeading title="没有图标的卡片" description="不渲染空白图标底座"/></section>
    <section data-fixture="field" style={{padding:16,maxWidth:398,margin:'0 auto',border:'1px solid #dce1e8',borderRadius:12}}><InputCardHeading number={2} variant="field" title="口播稿" description="输入需要人物完整表达的纯文本"/></section>
  </main>;
}
createRoot(document.getElementById('fixture')).render(<Fixture/>);
`;

const workspaces = [
  { nav: '文本模型调用', root: '.text-tool-layout:not(.image-playground):not(.video-playground)', input: '.text-input-panel', titles: ['参考素材', '用户消息'], advanced: ['模型', '系统消息', '生成参数', '高级兼容参数'], refresh: '刷新模型目录' },
  { nav: '图像生成', root: '.image-playground', input: '.text-input-panel', titles: ['常用输出', '参考图像', '图像提示词'], advanced: ['模型与输出参数', '生成控制', '高级兼容参数'], refresh: '刷新图像模型目录' },
  { nav: '视频生成', root: '.video-playground', input: '.text-input-panel', titles: ['调用模式', '参考素材', '视频提示词', '常用输出'], advanced: ['模型版本', '地域与服务', '生成优化', '高级兼容参数'] },
  { nav: '音频转文字', root: '.audio-tool-layout', input: '.audio-input-panel', titles: ['识别模式', '识别素材'], advanced: ['识别模型', '阿里云百炼参数', '服务商适配'] },
  { nav: '图像提示词拆解', root: '.decompose-workspace', input: '.decompose-input-panel', titles: ['分析图片', '拆解方式'] },
  { nav: '视频内容替换', root: '.video-replacement-workspace', input: '.video-replacement-input', titles: ['原视频', '替换素材', '本次替换要求', '常用输出'], intro: '视频内容替换' },
  { nav: '数字人口播', root: '.dh-workspace', input: '.dh-create-column', titles: ['主体人物', '口播稿', '生成参数'], intro: '数字人口播' },
  { nav: '一键做同款', root: '.remake-workspace', input: '.remake-input', titles: [], intro: '一键做同款' },
];

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.querySelector('.main-shell')?.scrollTo(0, 0);
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function headings(page, selector) {
  return page.$$eval(`${selector} .input-card-heading`, nodes => nodes.filter(node => node.getBoundingClientRect().width > 0).map(node => {
    const box = element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
    };
    const rect = box(node);
    const title = node.querySelector('.input-card-heading-copy h3');
    const copy = node.querySelector('.input-card-heading-copy');
    const description = copy?.querySelector('p');
    const icon = node.querySelector('.input-card-heading-icon');
    const style = getComputedStyle(node);
    return {
      ...rect, text: node.textContent, title: title?.textContent, font: title && getComputedStyle(title).fontSize,
      weight: title && getComputedStyle(title).fontWeight, description: description?.textContent || '',
      descriptionFont: description && getComputedStyle(description).fontSize,
      descriptionOverflow: description ? description.scrollWidth - description.clientWidth : 0,
      icon: icon ? { ...box(icon), text: icon.textContent, background: getComputedStyle(icon).backgroundColor, svg: icon.querySelector('svg') ? box(icon.querySelector('svg')) : null } : null,
      overflow: node.scrollWidth - node.clientWidth,
      copyX: copy && box(copy).x, rowGap: style.rowGap, columnGap: style.columnGap,
      actions: [...node.querySelectorAll('button')].map(button => ({ text: button.textContent, name: button.getAttribute('aria-label'), ...box(button) })),
      outside: [...node.querySelectorAll('.input-card-heading-copy, .input-card-heading-extra, .input-card-heading-icon, button')].filter(child => {
        const childBox = box(child);
        return childBox.width > 0 && (childBox.x < rect.x - 1 || childBox.right > rect.right + 1);
      }).map(child => child.className),
    };
  }));
}

function verifyHeading(heading, width, field = false) {
  assert.ok(heading.title, 'every shared card heading retains a semantic h3 title');
  assert.equal(heading.font, field ? '13px' : '14px', `${heading.title} retains the correct semantic title size`);
  assert.ok(Number(heading.weight) >= 600 && Number(heading.weight) <= 650, `${heading.title} shares compact semibold weight`);
  if (heading.description) assert.equal(heading.descriptionFont, '12px');
  assert.ok(heading.x >= 0 && heading.right <= width + 1, `${heading.title} fits ${width}px viewport`);
  assert.ok(heading.overflow <= 1, `${heading.title} has no horizontal overflow at ${width}px`);
  assert.ok(heading.descriptionOverflow <= 1, 'long descriptions wrap rather than overflowing');
  assert.deepEqual(heading.outside, [], `${heading.title} children remain inside the heading`);
  if (heading.icon?.svg) {
    assert.equal(heading.icon.width, 18, `${heading.title} has a compact icon, not the feature-intro tile`);
    assert.equal(heading.icon.height, 22);
    assert.equal(heading.icon.svg.width, 17);
    assert.equal(heading.icon.svg.height, 17);
    assert.equal(heading.icon.background, 'rgba(0, 0, 0, 0)');
  }
}

async function setStage(page, tool, title) {
  await page.$eval(`${tool.root} ${tool.input}`, (node, label) => {
    const button = [...node.querySelectorAll('.text-input-stage-tabs button, .audio-input-tabs button, [role="tab"]')].find(item => item.textContent.includes(label));
    if (!button) throw new Error(`Cannot find stage ${label}`);
    button.click();
  }, title);
  await settle(page);
}

async function clickDigitalHumanOption(page, text) {
  const options = await page.$$('.dh-output-settings [role="menuitemradio"]');
  const chosen = [];
  for (const option of options) {
    if (await option.evaluate((node, label) => node.textContent.includes(label), text)) {
      chosen.push(option);
      await option.click();
      break;
    }
  }
  assert.equal(chosen.length, 1, `the visible parameter menu exposes a clickable ${text} option`);
}

async function digitalHumanCards(page) {
  return page.$eval('.dh-create-column', column => {
    const rect = node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height }; };
    const panel = column.querySelector('.dh-create-panel'), scroll = column.querySelector('.dh-create-scroll'), footer = panel.querySelector(':scope > footer');
    const panelStyle = getComputedStyle(panel), scrollStyle = getComputedStyle(scroll);
    const cards = [...scroll.querySelectorAll(':scope > .dh-input-card')];
    return {
      column: rect(column), intro: rect(column.querySelector('.video-workspace-intro')), panel: rect(panel), scroll: rect(scroll), footer: rect(footer),
      panelBackground: panelStyle.backgroundColor, panelShadow: panelStyle.boxShadow, panelBorder: ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(panelStyle[`border${side}Width`])),
      scrollPadding: ['Top', 'Right', 'Bottom', 'Left'].map(side => scrollStyle[`padding${side}`]), overflowY: scrollStyle.overflowY, scrollTop: scroll.scrollTop,
      scrollHeight: scroll.scrollHeight, viewportHeight: innerHeight, scrollRail: scrollStyle.scrollbarWidth,
      nestedCards: scroll.querySelectorAll('.dh-input-card .dh-input-card').length,
      overflow: column.scrollWidth - column.clientWidth,
      cards: cards.map(card => { const style = getComputedStyle(card); return { ...rect(card), title: card.querySelector('.input-card-heading h3')?.textContent,
        padding: ['Top', 'Right', 'Bottom', 'Left'].map(side => style[`padding${side}`]), radius: style.borderRadius, background: style.backgroundColor,
      }; }),
    };
  });
}

test('input cards share compact accessible headings while preserving workflow content and actions', { skip: !executablePath, timeout: 90000 }, async context => {
  // This isolated browser can only read in-memory GET fixtures. It never
  // connects the running application, its records, or a paid model endpoint.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-input-card-heading-ui-'));
  const evidence = [], errors = [], writes = [], blocked = [], unexpected = [], reads = [];
  let browser, vite;
  context.after(async () => {
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'input-card-heading-layout.json'), JSON.stringify(evidence, null, 2));
    }
    await browser?.close(); await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-input-card-heading-fixture',
      resolveId(id) { if (id === '/__input-card-heading.jsx') return id; },
      load(id) { if (id === '/__input-card-heading.jsx') return fixtureModule; },
      configureServer(server) { server.middlewares.use((req, res, next) => {
        const route = new URL(req.url, 'http://localhost').pathname;
        if (route === '/__input-card-heading.html') {
          void server.transformIndexHtml(route, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="fixture"></div><script type="module" src="/__input-card-heading.jsx"></script></body></html>').then(html => { res.setHeader('content-type', 'text/html'); res.end(html); }).catch(next);
          return;
        }
        if (!route.startsWith('/api/')) return next();
        const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
        if (req.method !== 'GET') { writes.push(`${req.method} ${route}`); res.statusCode = 403; return send({ error: 'Input heading tests forbid writes and paid calls' }); }
        reads.push(route);
        if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'fixture-input-heading', name: '卡片标题测试', role: 'admin', status: 'admin' } });
        if (route === '/api/settings/provider') return send({ hasApiKey: true, defaultModel: 'fixture-model' });
        if (route === '/api/models') return send({ models: [] });
        if (route === '/api/credits/pricing') return send({ pricing: [] });
        if (route === '/api/conversations') return send({ conversations: [] });
        if (['/api/image-runs', '/api/video-runs', '/api/audio-transcription-runs'].includes(route)) return send({ runs: [] });
        if (route === '/api/assets') return send({ assets: [] });
        if (route === '/api/materials') return send({ materials: [] });
        if (route === '/api/characters') return send({ characters: [] });
        if (route === '/api/tool-templates/audio-transcription') return send({});
        if (route === '/api/digital-human-records') return send({ records: [] });
        if (route === '/api/long-video/projects') return send({ projects: [] });
        if (route === '/api/one-click-remake/inspiration') return send({ inspiration: null });
        if (route === '/api/video-replacement/inspirations') return send({ inspirations: [] });
        unexpected.push(`${req.method} ${route}`); res.statusCode = 404; return send({ error: 'Unknown isolated fixture route' });
      }); },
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
  await page.evaluateOnNewDocument(() => sessionStorage.setItem('yingyan.workspace-session.fixture-input-heading', JSON.stringify({ activeTool: 'text-chat', dataMode: 'resolver' })));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(origin, { waitUntil: 'networkidle0' });
  for (const width of [1440, 1100, 390]) {
    await page.setViewport({ width, height: 1000 });
    let replacementCardBoundary;
    for (const tool of workspaces) {
      await page.click(`.sidebar [aria-label="${tool.nav}"]`);
      await page.waitForSelector(`${tool.root} ${tool.input}`, { visible: true });
      if (tool.advanced) await setStage(page, tool, '基础参数');
      await settle(page);
      const actual = await headings(page, `${tool.root} ${tool.input}`);
      evidence.push({ width, tool: tool.nav, stage: 'basic', headings: actual });
      assert.deepEqual(actual.map(item => item.title), tool.titles, `${tool.nav} retains every original input card title`);
      for (const item of actual) verifyHeading(item, width, tool.nav === '数字人口播' && ['主体人物', '口播稿'].includes(item.title));
      const promptPaddings = await page.$$eval(`${tool.root} .text-input-card:has(> .prompt-editor)`, cards => cards.map(card => getComputedStyle(card).paddingBottom));
      assert.ok(promptPaddings.every(padding => padding === '6px'), 'shared input-card insets preserve the compact prompt footer');
      if (tool.intro) {
        const intro = await page.$eval(`${tool.root} .video-workspace-intro`, node => ({ title: node.querySelector('h2').textContent, iconWidth: node.querySelector('.video-workspace-heading-icon').getBoundingClientRect().width }));
        assert.equal(intro.title, tool.intro);
        assert.equal(intro.iconWidth, 34, 'feature introductions retain their separate visual hierarchy');
      }
      if (tool.nav === '数字人口播') {
        const numbers = await page.$$eval(`${tool.root} .input-card-heading`, nodes => nodes.slice(0, 2).map(node => node.textContent.trim()[0]));
        assert.deepEqual(numbers, ['1', '2'], 'person and script inputs retain their actual ordering');
        const cards = await digitalHumanCards(page);
        evidence.push({ width, tool: tool.nav, cards });
        assert.deepEqual(cards.cards.map(card => card.title), ['主体人物', '口播稿', '生成参数'], 'the three inputs are sibling cards directly on the workspace');
        assert.equal(cards.nestedCards, 0, 'no input card is wrapped inside another input card');
        assert.equal(cards.panelBackground, 'rgba(0, 0, 0, 0)', 'the former enclosing white panel is transparent');
        assert.equal(cards.panelShadow, 'none');
        assert.deepEqual(cards.panelBorder, [0, 0, 0, 0]);
        assert.deepEqual(cards.scrollPadding, ['0px', '0px', '0px', '0px'], 'cards align directly with the feature introduction and footer');
        assert.ok(cards.overflow <= 1 && cards.column.x >= 0 && cards.column.right <= width + 1, 'the card workspace never overflows horizontally');
        cards.cards.forEach((card, index) => {
          assert.deepEqual(card.padding, ['16px', '16px', '16px', '16px']);
          assert.equal(card.radius, '14px', 'independent input cards use the shared surface radius');
          assert.equal(card.background, 'rgb(255, 255, 255)');
          assert.ok(Math.abs(card.x - cards.scroll.x) <= 1 && Math.abs(card.width - cards.scroll.width) <= 1, 'all independent cards fill the same column');
          if (index) assert.ok(Math.abs(card.y - cards.cards[index - 1].bottom - 12) <= 1, 'neighboring input cards retain a consistent 12px workspace gap');
          // The replacement scroll area keeps its pre-existing 2px right inset;
          // the digital-human cards intentionally fill their unpadded column.
          assert.ok(Math.abs(card.x - replacementCardBoundary.x) <= 1 && Math.abs(card.width - replacementCardBoundary.width) <= 2.5, 'digital-human and replacement cards share one column boundary, allowing the existing 2px replacement scroll inset');
        });
        if (width > 980) {
          assert.equal(cards.overflowY, 'auto');
          assert.equal(cards.scrollRail, 'none');
          assert.ok(cards.scrollHeight > cards.scroll.height, 'long input contents retain their own desktop scroll area');
          assert.ok(cards.footer.bottom <= cards.viewportHeight + 1 && cards.intro.y >= 0, 'intro and submit footer are visible in the desktop viewport');
          await page.$eval('.dh-create-scroll', node => { node.scrollTop = node.scrollHeight; });
          const afterScroll = await digitalHumanCards(page);
          assert.ok(afterScroll.scrollTop > 0, 'the content still scrolls after removal of the enclosing frame');
          for (const element of ['intro', 'footer']) assert.ok(Math.abs(afterScroll[element].y - cards[element].y) <= 1 && Math.abs(afterScroll[element].bottom - cards[element].bottom) <= 1, `${element} remains fixed while the independent cards scroll`);
          await page.$eval('.dh-create-scroll', node => { node.scrollTop = 0; });
        }
      }
      if (tool.nav === '一键做同款') {
        assert.match(await page.$eval('.remake-upload', node => node.textContent), /2–30 秒 · 最大 150MB/, 'source upload limits remain unchanged');
        assert.equal(await page.$('.remake-input-title'), null, 'new first step does not repeat the old source title and description');
        assert.doesNotMatch(await page.$eval('.remake-input', node => node.textContent), /识别镜头、文案与原片节奏/);
      }
      if (tool.nav === '视频内容替换') {
        replacementCardBoundary = await page.$eval('.replacement-card', node => ({ x: node.getBoundingClientRect().x, width: node.getBoundingClientRect().width }));
        assert.match(await page.$eval('.replacement-source-dropzone', node => node.textContent), /文件不超过 100MB/, 'replacement upload keeps its own limit');
        assert.match(actual[0].text, /动作与镜头基准/);
        assert.match(actual[0].text, /仅支持 1 个/);
      }
      if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
        await (await page.$(`${tool.root} ${tool.input}`)).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `input-card-${tool.nav}-${width}.png`) });
      }
      if (tool.advanced) {
        await setStage(page, tool, '高级参数');
        const advanced = await headings(page, `${tool.root} ${tool.input}`);
        evidence.push({ width, tool: tool.nav, stage: 'advanced', headings: advanced });
        for (const title of tool.advanced) assert.ok(advanced.some(item => item.title === title), `${tool.nav} keeps ${title}`);
        for (const item of advanced) verifyHeading(item, width);
        if (tool.refresh) {
          const readCount = reads.filter(route => route === '/api/models').length;
          await page.click(`${tool.root} [aria-label="${tool.refresh}"]`);
          await page.waitForFunction(selector => !document.querySelector(selector)?.querySelector('.rotating'), {}, `${tool.root} [aria-label="${tool.refresh}"]`);
          assert.ok(reads.filter(route => route === '/api/models').length > readCount, 'moving model refresh into shared heading preserves its read-only action');
        }
      }
    }
  }
  // Exercise the existing draft controls without ever pressing submission.
  // The chosen image is generated inside this test's temporary directory.
  await page.setViewport({ width: 1440, height: 1000 });
  await page.click('.sidebar [aria-label="数字人口播"]');
  await settle(page);
  assert.equal(await page.$eval('.dh-create-panel > footer > button', node => node.disabled), true, 'empty inputs cannot submit');
  const avatarPath = path.join(scratch, 'fixture-avatar.png');
  fs.writeFileSync(avatarPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
  await (await page.$('.dh-avatar-field input[type="file"]')).uploadFile(avatarPath);
  await page.waitForSelector('.dh-avatar-preview img');
  assert.match(await page.$eval('.dh-avatar-preview', node => node.textContent), /fixture-avatar\.png/);
  const draftScript = '这是隔离测试的口播稿，只检查输入操作，不提交生成。';
  await page.type('.dh-script-field textarea', draftScript);
  assert.equal(await page.$eval('.dh-textarea-shell > small', node => node.textContent), `${draftScript.length}/4000`, 'the existing script counter tracks the unchanged input');
  assert.equal(await page.$eval('.dh-create-panel > footer > button', node => node.disabled), false, 'valid draft inputs still enable the original submit action');
  await page.$eval('.dh-create-scroll', node => { node.scrollTop = node.scrollHeight; });
  await settle(page);
  await page.click('.dh-output-settings [aria-label="视频比例"]');
  await page.waitForSelector('.dh-output-settings [role="menu"]', { visible: true });
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
    await (await page.$('.dh-create-column')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'digital-human-parameters-menu-1440.png') });
  }
  await clickDigitalHumanOption(page, '16:9');
  await page.click('.dh-output-settings [aria-label="视频画质"]');
  await clickDigitalHumanOption(page, '1080P');
  await page.focus('.dh-output-settings input[type="range"]');
  await page.keyboard.press('End');
  await page.click('.dh-audio-setting');
  assert.equal(await page.$eval('.dh-audio-setting', node => node.getAttribute('aria-pressed')), 'false');
  assert.match(await page.$eval('.dh-create-panel > footer > small', node => node.textContent), /16:9.*高清输出.*30 秒分镜.*无声视频/, 'ratio, quality, duration and sound settings retain their original effects');
  await settle(page);
  if (process.env.JINGYU_TEST_ARTIFACT_DIR) await (await page.$('.dh-create-column')).screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'digital-human-parameters-1440.png') });
  await page.click('.dh-avatar-remove');
  assert.equal(await page.$('.dh-avatar-preview'), null, 'avatar removal remains available');
  assert.equal(await page.$eval('.dh-create-panel > footer > button', node => node.disabled), true, 'removing required media disables submission again');
  for (const width of [440, 300]) {
    await page.setViewport({ width, height: 900 });
    await page.goto(`${origin}/__input-card-heading.html`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.input-card-heading');
    await settle(page);
    const actual = await headings(page, 'main');
    evidence.push({ width, fixture: true, headings: actual });
    actual.forEach((item, index) => verifyHeading(item, width, index === 2));
    assert.equal(actual[1].icon, null, 'an iconless card has no decorative placeholder');
    assert.ok(Math.abs(actual[1].copyX - actual[1].x) <= 1, 'iconless copy starts at the normal left edge');
    await page.click('[aria-label="刷新素材"]');
    assert.equal(await page.$eval('[data-fixture="count"]', node => node.textContent), '1', 'heading actions remain interactive');
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `input-heading-fixture-${width}.png`), fullPage: true });
  }
  assert.deepEqual(writes, [], 'heading changes never cause model calls or record writes');
  assert.deepEqual(errors, [], 'all tested workspaces render without runtime errors');
  assert.deepEqual(blocked, [], 'no external service was used');
  assert.deepEqual(unexpected, [], 'all backend dependencies are explicitly mocked');
});
