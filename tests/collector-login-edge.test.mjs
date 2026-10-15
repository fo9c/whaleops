import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const executablePath = process.env.WHALEOPS_LOGIN_TEST_EDGE;
const modulePath = process.env.WHALEOPS_LOGIN_TEST_MODULE;
const { WebDataCollector } = await import(modulePath ? pathToFileURL(modulePath).href : '../server/web-data-collector.mjs');

test('real isolated Edge CDP retains session cookies across visible close, idle, detached page and service restart', {
  skip: !executablePath, timeout: 90000,
}, async t => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-edge-login-'));
  const collector = new WebDataCollector({ dataDirectory, executablePath });
  t.after(async () => { await collector.close(); fs.rmSync(dataDirectory, { recursive: true, force: true }); });
  assert.equal((await collector.status('admin')).authenticated, false);
  assert.equal(collector.sessions.size, 0);
  const visible = await collector.getSession('admin', { create: true, headless: false });
  const cd = await visible.page.target().createCDPSession();
  await cd.send('Network.setCookies', { cookies: [
    { name: 'sessionid', value: 'isolated-test-only', domain: '.douyin.com', path: '/', secure: true, httpOnly: true },
    { name: 'uid_tt', value: 'isolated-user-only', domain: '.douyin.com', path: '/' },
  ] });
  await cd.detach();
  // No request to Douyin is sent and no real account credentials are used.
  const ready = await collector.status('user');
  assert.equal(ready.authenticated, true); assert.equal(ready.windowOpen, true);
  assert.equal(JSON.stringify(ready).includes('isolated-test-only'), false);
  const closed = await collector.closeLogin('user');
  assert.equal(closed.authenticated, true); assert.equal(closed.windowOpen, false);
  assert.equal(visible.browser.connected, false);
  const session = () => collector.sessions.get(collector.sessionKey('admin'));
  await session().page.close();
  assert.equal((await collector.status('admin', { mode: 'traditional' })).authenticated, true);
  assert.equal(session().userDataDir, visible.userDataDir);
  await session().browser.close(); // Manual window/browser closure.
  assert.equal((await collector.status('user')).authenticated, true);
  session().lastActiveAt = 0;
  await collector.closeIdleSessions();
  assert.equal(collector.sessions.size, 0);
  assert.equal((await collector.status('admin')).authenticated, true);
  await collector.close();
  const restarted = new WebDataCollector({ dataDirectory, executablePath });
  try {
    assert.equal((await restarted.status('user')).authenticated, true);
    await restarted.clearLogin('user');
    assert.equal((await restarted.status('admin')).authenticated, false);
    assert.equal(restarted.sessions.size, 0);
  } finally { await restarted.close(); }
});
