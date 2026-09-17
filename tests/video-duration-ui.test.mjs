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
const control = '.video-duration-compact';
const slider = `${control} input[type="range"]`;
const bubble = `${control} .video-duration-value`;
const fixtureRun = {
  id: 'fixture-duration-limit', ownerUserId: 'fixture-duration', taskStatus: 'FAILED',
  model: 'wan3.0-video', region: 'cn-beijing', mode: 'reference',
  prompt: '无付费调用的时长上限测试', createdAt: '2026-09-17T00:00:00.000Z',
  parameters: { duration: 16, resolution: '720P', ratio: 'adaptive', audio: true },
  // Restoring metadata exercises the real upper-limit calculation without
  // fetching media, uploading files or invoking any model endpoint.
  inputMedia: [{ id: 'fixture-reference', type: 'reference_video', name: 'fixture-reference.mp4', durationSeconds: 13.4, size: 100 }],
};
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { VideoGeneration } from '/src/VideoGeneration.jsx';
import '/src/styles.css';
import '/src/video-generation.css';
import '/src/text-tool.css';
import '/src/image-tool.css';
import '/src/asset-library.css';
import '/src/credit-preview.css';
import '/src/video-workspace.css';
import '/src/prompt-editor.css';
import '/src/model-tool-workspace.css';
import '/src/typography-system.css';
import '/src/workspace-scrollbars.css';
import '/src/input-card-heading.css';
import '/src/layout-system.css';
import '/src/upload-dropzone-system.css';
window.__durationNotifications = [];
createRoot(document.getElementById('root')).render(
  <div className="app-shell"><main className="main-shell">
    <VideoGeneration currentUser={{ id: 'fixture-duration', role: 'admin' }} notify={message => window.__durationNotifications.push(message)} openAssets={() => {}}/>
  </main></div>
);
`;

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function visibleBubble(page, visible) {
  await page.waitForFunction((selector, expected) => {
    const node = document.querySelector(selector);
    const style = node && getComputedStyle(node);
    return expected ? style?.visibility === 'visible' && Number(style.opacity) === 1
      : !style || style.visibility === 'hidden' || Number(style.opacity) === 0;
  }, { timeout: 3000 }, bubble, visible);
  assert.equal(await page.$eval(control, node => node.classList.contains('adjusting')), visible,
    'the adjusting class follows the actual interaction, not hover or retained focus');
}

async function snapshot(page) {
  return page.$eval(control, node => {
    const box = element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const input = node.querySelector('input[type="range"]');
    const output = node.querySelector('.video-duration-value');
    return {
      control: box(node), header: box(node.querySelector('header')), slider: box(input),
      bubble: output ? { ...box(output), text: output.textContent, transition: getComputedStyle(output).transitionDuration, whiteSpace: getComputedStyle(output).whiteSpace, lineHeight: getComputedStyle(output).lineHeight } : null,
      value: Number(input.value), disabled: input.disabled,
      min: input.min, max: input.max, ariaMin: input.getAttribute('aria-valuemin'), ariaMax: input.getAttribute('aria-valuemax'),
      ariaText: input.getAttribute('aria-valuetext'), progress: parseFloat(input.style.getPropertyValue('--video-duration-progress')),
      readout: node.querySelector('.video-duration-readout')?.textContent,
      markers: [...node.querySelectorAll('.video-duration-markers small')].map(marker => ({
        ...box(marker), text: marker.textContent, visibility: getComputedStyle(marker).visibility, opacity: getComputedStyle(marker).opacity,
        tick: box(marker.parentElement.querySelector('em')),
      })),
    };
  });
}

async function sliderPoint(page, value) {
  await page.$eval(control, node => node.scrollIntoView({ block: 'center' }));
  await settle(page);
  return page.$eval(slider, (node, target) => {
    const rect = node.getBoundingClientRect();
    const progress = (target - Number(node.min)) / (Number(node.max) - Number(node.min));
    // The visible thumb is 16px; its center travels within the input by 8px.
    return { x: rect.x + 8 + progress * (rect.width - 16), y: rect.y + rect.height / 2 };
  }, value);
}

async function setByKeyboard(page, value) {
  await page.focus(slider);
  await page.keyboard.press('Home');
  for (let current = 2; current < value; current += 1) await page.keyboard.press('ArrowRight');
  assert.equal((await snapshot(page)).value, value, 'native keyboard steps can reach each integer second');
}

async function selectDurationMode(page, label) {
  await page.$eval(`${control} .video-duration-mode-switch`, (node, text) => {
    [...node.querySelectorAll('button')].find(button => button.textContent.trim() === text).click();
  }, label);
  await settle(page);
}

function verifyGeometry(actual, active, baseline) {
  assert.equal(actual.min, '0', 'the visible scale starts at zero');
  assert.equal(actual.max, '30', 'the visible scale remains 30 seconds');
  assert.equal(actual.ariaMin, '2', 'assistive technology receives the actual selectable minimum');
  assert.deepEqual(actual.markers.map(marker => marker.text), ['0s', '5s', '10s', '15s', '20s', '25s', '30s']);
  for (const marker of actual.markers) {
    assert.equal(marker.visibility, 'visible', `${marker.text} remains visible near the thumb`);
    assert.equal(Number(marker.opacity), 1);
    assert.ok(marker.y >= actual.slider.y + actual.slider.height / 2 + 8 - 1, 'labels sit below the small circular thumb');
    assert.ok(marker.x >= actual.control.x - 1 && marker.right <= actual.control.right + 1, 'labels fit within the control');
  }
  if (active) {
    assert.ok(actual.bubble.y >= actual.header.bottom - 1, `bubble does not overlap the header: ${JSON.stringify(actual)}`);
    assert.ok(actual.bubble.bottom <= actual.slider.y + actual.slider.height / 2 - 8 + 1, `bubble sits above the thumb: ${JSON.stringify({ bubble: actual.bubble, slider: actual.slider })}`);
    assert.ok(actual.bubble.x >= actual.control.x - 1 && actual.bubble.right <= actual.control.right + 1, 'bubble fits at both slider endpoints');
    assert.ok(actual.markers.every(marker => actual.bubble.bottom <= marker.y), 'bubble does not cover any tick label');
  }
  if (baseline) assert.ok(Math.abs(actual.control.height - baseline.control.height) < 0.5, 'showing or hiding the bubble never changes layout height');
}

test('video duration uses a zero-to-30 scale with a two-second minimum, temporary bubble and audio row feedback', { skip: !executablePath, timeout: 90000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-video-duration-ui-'));
  const errors = [], writes = [], blocked = [], unexpected = [], evidence = [];
  let browser, vite;
  context.after(async () => {
    if (process.env.JINGYU_TEST_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, 'video-duration-layout.json'), JSON.stringify(evidence, null, 2));
    }
    await browser?.close();
    await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
    plugins: [react(), { name: 'isolated-video-duration-fixture',
      resolveId(id) { if (id === '/__video-duration.jsx') return id; },
      load(id) { if (id === '/__video-duration.jsx') return fixtureModule; },
      configureServer(server) { server.middlewares.use((req, res, next) => {
        const route = new URL(req.url, 'http://localhost').pathname;
        if (route === '/__video-duration.html') {
          void server.transformIndexHtml(route, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__video-duration.jsx"></script></body></html>').then(html => { res.setHeader('content-type', 'text/html'); res.end(html); }).catch(next);
          return;
        }
        if (!route.startsWith('/api/')) return next();
        const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
        if (req.method !== 'GET') { writes.push(`${req.method} ${route}`); res.statusCode = 403; return send({ error: 'Duration fixture forbids all writes and paid calls' }); }
        if (route === '/api/settings/provider') return send({ hasApiKey: false, name: 'Isolated duration fixture' });
        if (route === '/api/credits/pricing') return send({ pricing: [] });
        if (route === '/api/video-runs') return send({ runs: [fixtureRun] });
        if (route === `/api/video-runs/${fixtureRun.id}`) return send(fixtureRun);
        if (route === '/api/assets') return send({ assets: [] });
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
    if (new URL(req.url()).origin === origin || /^(data|blob):/.test(req.url())) void req.continue();
    else { blocked.push(req.url()); void req.abort(); }
  });
  async function reset(width = 1440) {
    await page.setViewport({ width, height: 1000 });
    await page.goto(`${origin}/__video-duration.html`, { waitUntil: 'networkidle0' });
    await page.waitForSelector(slider, { visible: true });
    await page.$eval(control, node => node.scrollIntoView({ block: 'center' }));
    await settle(page);
  }
  async function capture(name) {
    if (!process.env.JINGYU_TEST_ARTIFACT_DIR) return;
    fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
    const node = await page.$('.video-output-card');
    await node.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `video-duration-${name}.png`) });
  }

  await context.test('initial and hover state, drag value and exact pointer-release value', async () => {
    await reset();
    await visibleBubble(page, false);
    const baseline = await snapshot(page);
    await capture('idle');
    assert.match(baseline.readout, /5\s*秒/, 'the fixed value remains readable without opening a bubble');
    verifyGeometry(baseline, false);
    const start = await sliderPoint(page, 5);
    await page.mouse.move(start.x, start.y);
    await visibleBubble(page, false);
    await page.mouse.down();
    await visibleBubble(page, true);
    const destination = await sliderPoint(page, 11);
    await page.mouse.move(destination.x, destination.y, { steps: 6 });
    await visibleBubble(page, true);
    const dragged = await snapshot(page);
    assert.equal(dragged.value, 11, 'the live bubble follows the actual unsnapped drag value');
    assert.match(dragged.bubble.text, /11/);
    verifyGeometry(dragged, true, baseline);
    await page.mouse.up();
    await visibleBubble(page, false);
    const released = await snapshot(page);
    assert.equal(released.value, 11, 'pointer release preserves the exact integer second chosen while dragging');
    assert.match(released.readout, /11\s*秒/);
    verifyGeometry(released, false, baseline);
  });

  await context.test('mouse drag and release preserve 19 and 21 seconds and values beside every major marker', async () => {
    await reset();
    const baseline = await snapshot(page);
    for (const target of [19, 21, 4, 6, 9, 11, 14, 16, 24, 26, 29]) {
      const start = await sliderPoint(page, (await snapshot(page)).value);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await visibleBubble(page, true);
      const destination = await sliderPoint(page, target);
      await page.mouse.move(destination.x, destination.y, { steps: 6 });
      const active = await snapshot(page);
      assert.equal(active.value, target, `dragging can select ${target}s beside a major marker`);
      assert.match(active.bubble.text, new RegExp(`^${target}\\s*秒$`));
      verifyGeometry(active, true, baseline);
      await page.mouse.up();
      await visibleBubble(page, false);
      const released = await snapshot(page);
      assert.equal(released.value, target, `releasing at ${target}s must not snap to a major marker`);
      assert.match(released.readout, new RegExp(`^${target}\\s*秒$`));
      assert.match(released.ariaText, new RegExp(`^${target}\\s*秒$`));
      verifyGeometry(released, false, baseline);
      await page.$eval(slider, node => node.blur());
      assert.equal((await snapshot(page)).value, target, `blur preserves the released ${target}s value`);
    }
  });

  await context.test('zero and one-second pointer positions always retain a two-second selectable minimum', async () => {
    await reset();
    const baseline = await snapshot(page);
    for (const target of [0, 1, 0, 1]) {
      const position = await sliderPoint(page, target);
      await page.mouse.move(position.x, position.y);
      await page.mouse.down();
      await visibleBubble(page, true);
      const active = await snapshot(page);
      assert.equal(active.value, 2, `clicking ${target}s clamps the actual range value to 2s even when state is already 2`);
      assert.match(active.readout, /^2\s*秒$/);
      assert.match(active.ariaText, /^2\s*秒$/);
      verifyGeometry(active, true, baseline);
      await page.mouse.up();
      await visibleBubble(page, false);
      assert.equal((await snapshot(page)).value, 2, 'release cannot restore the invalid native range value');
    }
    await setByKeyboard(page, 5);
    const start = await sliderPoint(page, 5);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (const target of [1, 0, 1, 0]) {
      const position = await sliderPoint(page, target);
      await page.mouse.move(position.x, position.y, { steps: 3 });
      assert.equal((await snapshot(page)).value, 2, `dragging through ${target}s keeps the thumb at 2s`);
    }
    await page.mouse.up();
    await visibleBubble(page, false);
    assert.equal((await snapshot(page)).value, 2);
    await page.focus(slider);
    for (const key of ['Home', 'Home', 'ArrowLeft', 'ArrowLeft']) {
      await page.keyboard.down(key);
      await visibleBubble(page, true);
      assert.equal((await snapshot(page)).value, 2, `${key} remains at 2s when already at the minimum`);
      await page.keyboard.up(key);
      await visibleBubble(page, false);
    }
  });

  await context.test('five and fifteen seconds map to their positions on the zero-based scale', async () => {
    await reset();
    for (const value of [5, 15]) {
      const position = await sliderPoint(page, value);
      await page.mouse.move(position.x, position.y);
      await page.mouse.down();
      await visibleBubble(page, true);
      const actual = await snapshot(page);
      assert.equal(actual.value, value, `${value}s selects the corresponding linear position`);
      assert.ok(Math.abs(actual.progress - value / 30 * 100) < 0.001, 'the filled track uses the zero-based progress');
      const marker = actual.markers.find(entry => entry.text === `${value}s`);
      assert.ok(Math.abs(marker.tick.x + marker.tick.width / 2 - position.x) < 1.5, 'the marker aligns with the native thumb center');
      assert.ok(Math.abs(actual.bubble.x + actual.bubble.width / 2 - position.x) < 1.5, 'the bubble aligns with the chosen second');
      await page.mouse.up();
      await visibleBubble(page, false);
      assert.equal((await snapshot(page)).value, value);
    }
  });

  await context.test('generation audio changes the entire row between pale blue and white', async () => {
    await reset();
    const audioRow = '.video-basic-audio .image-toggle-parameter';
    async function audioState() {
      return page.$eval(audioRow, node => ({
        checked: node.getAttribute('aria-checked'), enabled: node.parentElement.classList.contains('enabled'),
        background: getComputedStyle(node).backgroundColor, border: getComputedStyle(node).borderTopColor,
        switchOn: node.querySelector('i').classList.contains('on'), label: node.querySelector('code').textContent,
      }));
    }
    assert.deepEqual(await audioState(), { checked: 'true', enabled: true, background: 'rgb(242, 245, 255)', border: 'rgb(206, 217, 245)', switchOn: true, label: '生成声音' });
    await page.click(audioRow);
    await settle(page);
    const off = await audioState();
    assert.equal(off.checked, 'false');
    assert.equal(off.enabled, false);
    assert.equal(off.switchOn, false);
    assert.equal(off.background, 'rgb(255, 255, 255)', 'the whole disabled audio row is white');
    assert.notEqual(off.border, 'rgb(206, 217, 245)', 'the inactive row loses its selected border');
    await capture('audio-off');
    await page.click(audioRow);
    await settle(page);
    assert.deepEqual(await audioState(), { checked: 'true', enabled: true, background: 'rgb(242, 245, 255)', border: 'rgb(206, 217, 245)', switchOn: true, label: '生成声音' });
  });

  await context.test('keyboard adjusts one second, cleans up on blur and ignores unrelated keys', async () => {
    await reset();
    await page.focus(slider);
    await page.keyboard.down('ArrowRight');
    await visibleBubble(page, true);
    assert.equal((await snapshot(page)).value, 6);
    await page.keyboard.up('ArrowRight');
    await visibleBubble(page, false);
    assert.equal((await snapshot(page)).value, 6, 'keyup must not snap 6 back to 5');
    await page.keyboard.down('Shift');
    await visibleBubble(page, false);
    await page.keyboard.up('Shift');
    await page.keyboard.down('ArrowRight');
    await visibleBubble(page, true);
    await page.$eval(slider, node => node.blur());
    await visibleBubble(page, false);
    await page.keyboard.up('ArrowRight');
    assert.equal((await snapshot(page)).value, 7, 'blur does not alter the chosen second');
  });

  await context.test('outside release, pointer cancellation, window blur and smart mode close the bubble', async () => {
    await reset();
    for (const ending of ['outside', 'cancel', 'window-blur', 'smart']) {
      await selectDurationMode(page, '固定');
      await setByKeyboard(page, 12);
      const start = await sliderPoint(page, 12);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await visibleBubble(page, true);
      if (ending === 'outside') {
        const bounds = await snapshot(page);
        await page.mouse.move(bounds.control.right + 50, start.y + 90, { steps: 5 });
        await page.mouse.up();
      } else if (ending === 'cancel') {
        await page.$eval(slider, node => node.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1, pointerType: 'mouse' })));
      } else if (ending === 'window-blur') {
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      } else {
        await selectDurationMode(page, '智能');
        assert.equal((await snapshot(page)).disabled, true);
      }
      await visibleBubble(page, false);
      if (ending !== 'outside') await page.mouse.up();
    }
    const before = (await snapshot(page)).value;
    const position = await sliderPoint(page, 22);
    await page.mouse.click(position.x, position.y);
    await visibleBubble(page, false);
    assert.equal((await snapshot(page)).value, before, 'smart duration disables changes to the saved fixed value');
    await selectDurationMode(page, '固定');
    assert.equal((await snapshot(page)).disabled, false);
    await visibleBubble(page, false);
  });

  await context.test('all markers and endpoint bubbles fit at desktop and mobile widths without layout jumps', async () => {
    for (const width of [1440, 1100, 390]) {
      await reset(width);
      const baseline = await snapshot(page);
      verifyGeometry(baseline, false);
      for (const key of ['Home', 'End']) {
        await page.focus(slider);
        await page.keyboard.down(key);
        await visibleBubble(page, true);
        const active = await snapshot(page);
        assert.equal(active.value, key === 'Home' ? 2 : 30);
        evidence.push({ width, key, ...active });
        verifyGeometry(active, true, baseline);
        await page.keyboard.up(key);
        await visibleBubble(page, false);
        verifyGeometry(await snapshot(page), false, baseline);
      }
    }
  });

  await context.test('restored reference video limits output to 16 seconds without shrinking the 30-second scale', async () => {
    await reset();
    await page.$eval('.video-pending-card', node => [...node.querySelectorAll('button')].find(button => button.textContent.includes('再次创作')).click());
    await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('aria-label').includes('16'), {}, slider);
    await page.$eval(control, node => node.scrollIntoView({ block: 'center' }));
    await settle(page);
    await page.focus(slider);
    await page.keyboard.down('End');
    await visibleBubble(page, true);
    assert.equal((await snapshot(page)).value, 16);
    await page.keyboard.up('End');
    await visibleBubble(page, false);
    assert.equal((await snapshot(page)).value, 16, 'the non-marker maximum remains reachable with End');
    assert.equal(await page.$eval(slider, node => node.max), '30');
    assert.equal(await page.$eval(slider, node => node.getAttribute('aria-valuemax')), '16');
    await page.keyboard.press('ArrowRight');
    assert.equal((await snapshot(page)).value, 16);
    const start = await sliderPoint(page, 16);
    await page.mouse.move(start.x - 2, start.y);
    await page.mouse.down();
    const end = await sliderPoint(page, 30);
    await page.mouse.move(end.x, end.y, { steps: 8 });
    assert.equal((await snapshot(page)).value, 16, 'dragging into the disabled part stops at the available duration');
    await page.mouse.up();
    await visibleBubble(page, false);
    assert.equal((await snapshot(page)).value, 16, 'releasing at the maximum does not snap back to a shorter marker');
    verifyGeometry(await snapshot(page), false);
  });

  await context.test('reduced motion keeps bubble feedback immediate', async () => {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await reset();
    await page.focus(slider);
    await page.keyboard.down('ArrowRight');
    await visibleBubble(page, true);
    const active = await snapshot(page);
    assert.ok(active.bubble.transition.split(',').every(value => parseFloat(value) <= 0.001), 'reduced motion disables bubble transitions');
    await page.keyboard.up('ArrowRight');
    await visibleBubble(page, false);
  });
  assert.deepEqual(errors, [], 'the mounted production component has no browser errors');
  assert.deepEqual(writes, [], 'tests never write to an API or invoke paid models');
  assert.deepEqual(blocked, [], 'the isolated fixture makes no external requests');
  assert.deepEqual(unexpected, [], 'all API reads are explicitly covered by in-memory fixtures');
});
