import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const executablePath = [process.env.JINGYU_TEST_BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].filter(Boolean).find(candidate => fs.existsSync(candidate));

// Use the real styles but no application, network, database or model calls.
const surfaceSelectors = [
  '.main-shell', '.text-messages', '.audio-result-scroll', '.audio-history-strip > div',
  '.image-preview-surface', '.video-assets-surface', '.video-preview-surface',
  '.decompose-result-body > main', '.dh-records-scroll', '.dh-review-scroll',
  '.remake-result-scroll', '.replacement-inspiration', '.replacement-run-detail',
  '.shot-result-scroll', '.data-result-surface', '.data-records-rail',
  '.breakdown-result-scroll', '.asset-library-content', '.collection-library-content',
  '.settings-content-panel',
];
const protectedSelectors = [
  'textarea', '.prompt-editor-dialog', '.image-model-menu-list', '.text-model-menu-list',
  '.replacement-history-popover', '.remake-history-menu', '.image-library-picker-content',
  '.asset-detail-info', '.collection-detail-info', '.video-failure-info',
  '.markdown-content pre', '.markdown-table-wrap', '.breakdown-script-result > p',
];

function fixture(selector, index, type) {
  const parts = selector.replaceAll(' > ', ' ').split(' ');
  const inner = parts.pop();
  const tag = inner.startsWith('.') ? 'div' : inner;
  const className = inner.startsWith('.') ? inner.slice(1) : '';
  const content = tag === 'textarea' ? Array(50).fill('内部编辑器滚动\n').join('') : '<div class="fixture-content">滚动内容</div>';
  let html = `<${tag} class="${className} fixture-${type}" data-${type}="${index}" tabindex="0">${content}</${tag}>`;
  for (const parent of parts.reverse()) html = `<div class="${parent.slice(1)}">${html}</div>`;
  return html;
}

test('all result workspaces hide rails without disabling scrolling or changing nested controls', { skip: !executablePath, timeout: 30000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-scrollbar-ui-'));
  let browser;
  context.after(async () => {
    await browser?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: scratch,
    args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: { width: 1440, height: 1000 } });
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => request.abort());
  const sourceStyles = fs.readdirSync(path.join(root, 'src')).filter(name => name.endsWith('.css') && name !== 'workspace-scrollbars.css')
    .map(name => fs.readFileSync(path.join(root, 'src', name), 'utf8')).join('\n');
  await page.setContent(`<style>${sourceStyles}</style><style>
    html, body { height: auto; overflow: auto; }
    .app-shell { display: block; height: auto; padding: 0; }
    .fixture-surface, .fixture-protected {
      position: relative !important; display: block !important; inset: auto !important; flex: none !important;
      width: 240px !important; min-width: 0 !important; max-width: none !important;
      height: 100px !important; min-height: 0 !important; max-height: none !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important;
      overflow: auto !important; scrollbar-width: thin;
    }
    .fixture-content { width: 700px; height: 700px; }
    .fixture-host { margin-bottom: 10px; }
  </style><div class="app-shell">${surfaceSelectors.map((selector, index) => `<div class="fixture-host">${fixture(selector, index, 'surface')}</div>`).join('')}
    <section class="remake-result-scroll">${protectedSelectors.map((selector, index) => fixture(selector, index, 'protected')).join('')}</section>
    <div class="text-input-scroll fixture-surface" data-left><div class="fixture-content"></div></div>
  </div><div class="shot-result-scroll fixture-surface" data-outside><div class="fixture-content"></div></div>`);
  const measureProtected = () => page.$$eval('[data-protected]', nodes => nodes.map(node => ({
    scrollbarWidth: getComputedStyle(node).scrollbarWidth,
    overflow: getComputedStyle(node).overflow,
    webkitDisplay: getComputedStyle(node, '::-webkit-scrollbar').display,
  })));
  const beforeProtected = await measureProtected();
  await page.addStyleTag({ content: fs.readFileSync(path.join(root, 'src/workspace-scrollbars.css'), 'utf8') });
  const result = await page.$$eval('[data-surface]', nodes => nodes.map(node => {
    node.scrollTop = 40; node.scrollLeft = 30;
    return { index: Number(node.dataset.surface), scrollbarWidth: getComputedStyle(node).scrollbarWidth,
      webkitDisplay: getComputedStyle(node, '::-webkit-scrollbar').display,
      overflow: getComputedStyle(node).overflow, scrollTop: node.scrollTop, scrollLeft: node.scrollLeft };
  }));
  assert.equal(result.length, surfaceSelectors.length);
  for (const row of result) {
    const selector = surfaceSelectors[row.index];
    assert.equal(row.scrollbarWidth, 'none', `${selector}: Firefox/modern Chromium rail`);
    assert.equal(row.webkitDisplay, 'none', `${selector}: WebKit rail`);
    assert.equal(row.overflow, 'auto', `${selector}: scrolling remains enabled`);
    assert.equal(row.scrollTop, 40, `${selector}: vertical scrolling remains possible`);
    assert.equal(row.scrollLeft, 30, `${selector}: horizontal scrolling remains possible`);
  }
  assert.deepEqual(await measureProtected(), beforeProtected, 'nested editors, popovers, detail dialogs and long content retain their existing scrollbar styles');
  assert.equal(await page.$eval('[data-left]', node => getComputedStyle(node).scrollbarWidth), 'none', 'existing left-column policy remains intact');
  assert.equal(await page.$eval('[data-outside]', node => getComputedStyle(node).scrollbarWidth), 'thin', 'styles do not leak outside the application shell');

  // Exercise a real wheel event as well as scrollTop, in an isolated browser only.
  const wheelSurface = await page.$('[data-surface="0"]');
  await wheelSurface.evaluate(node => { node.scrollTop = 0; node.scrollLeft = 0; node.scrollIntoView(); });
  await wheelSurface.hover();
  await page.mouse.wheel({ deltaY: 100 });
  await page.waitForFunction(() => document.querySelector('[data-surface="0"]').scrollTop > 0);
});
