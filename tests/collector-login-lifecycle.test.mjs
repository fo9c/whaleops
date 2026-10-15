import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { WebDataCollector } from '../server/web-data-collector.mjs';
import { CollectorLoginState, restorableDouyinCookies } from '../server/collector-login-state.mjs';

const target = { platform: 'douyin', contentId: '7668625180025249899', canonicalUrl: 'https://www.douyin.com/video/7668625180025249899' };
const loginCookies = value => [
  { name: 'sessionid', value, domain: '.douyin.com', path: '/', httpOnly: true, secure: true, expires: -1 },
  { name: 'uid_tt', value: 'fixture-user', domain: '.douyin.com', path: '/', expires: -1 },
];

class Page extends EventEmitter {
  constructor(browser) { super(); this.browser = browser; this.closed = false; this.urlValue = 'about:blank'; this.detached = false; }
  isClosed() { return this.closed; }
  mainFrame() { return { detached: this.detached }; }
  url() { return this.urlValue; }
  async setCacheEnabled() {}
  async setUserAgent() {}
  async setRequestInterception(value) { this.interception = value; }
  async close() { this.closed = true; this.emit('close'); }
  target() { return { createCDPSession: async () => ({
    send: async (method, payload) => {
      if (method === 'Network.getAllCookies') {
        if (this.browser.fixture.failCookies) throw new Error('Target closed');
        if (this.closed) throw new Error('Target closed');
        return { cookies: this.browser.cookies };
      }
      if (method === 'Network.setCookies') { this.browser.cookies = payload.cookies; return {}; }
      return {};
    }, detach: async () => {},
  }) }; }
  async goto(url) {
    if (this.failGoto) throw new Error("Attempted to use detached Frame 'fixture'.");
    this.urlValue = url;
    if (url.includes('/video/') && !this.browser.fixture.rejectLogin) this.emit('response', {
      url: () => `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${target.contentId}`,
      status: () => 200,
      json: async () => ({ aweme_detail: { aweme_id: target.contentId, desc: 'fixture', author: { nickname: 'fixture' },
        video: { play_addr: { url_list: ['https://v3-web.douyinvod.com/fixture.mp4'] } } } }),
    });
  }
  async evaluate(fn) {
    const source = String(fn);
    if (source.includes('parseRenderData')) return {
      pageTitle: 'isolated fixture', pageDescription: '', detailFound: !this.browser.fixture.rejectLogin && !this.browser.fixture.apiOnly,
      loginPromptDetected: this.browser.fixture.rejectLogin, challengeDetected: false,
      metadata: this.browser.fixture.rejectLogin || this.browser.fixture.apiOnly ? null : { id: target.contentId, title: 'fixture', author: { nickname: 'fixture' }, downloadAllowed: false },
      mediaCandidates: [{ url: 'https://v3-web.douyinvod.com/fixture.mp4', codec: 'h264', container: 'mp4', source: 'play' }],
    };
    if (source.includes('__DOUYIN_LOGIN_QR_PROBE__')) return { qrCode: 'data:image/png;base64,Zml4dHVyZQ==', challengeDetected: Boolean(this.browser.fixture.challenge) };
    if (source.includes('document.body')) return { qr: '', scanned: false, expired: false };
    return true;
  }
}

function fixture(t) {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-login-lifecycle-'));
  const state = { launches: [], persisted: [], failCookies: false, rejectLogin: false };
  const collector = new WebDataCollector({ dataDirectory, executablePath: process.execPath,
    launch: async options => {
      const browser = new EventEmitter();
      Object.assign(browser, { fixture: state, connected: true, cookies: [...state.persisted], allPages: [],
        newPage: async () => { const page = new Page(browser); browser.allPages.push(page); return page; },
        pages: async () => browser.allPages.filter(page => !page.closed), userAgent: async () => 'Chrome/140',
        close: async () => {
          if (state.failClose) throw new Error('close failed');
          state.persisted = browser.cookies.filter(cookie => cookie.expires > 0);
          browser.allPages.forEach(page => { page.closed = true; });
          browser.connected = false; browser.emit('disconnected');
        },
      });
      state.launches.push({ options, browser });
      return browser;
    },
    lookup: async () => [{ address: '1.1.1.1', family: 4 }],
    fetchImpl: async () => new Response(new Uint8Array([0, 1, 2, 3]), { headers: { 'content-type': 'video/mp4', 'content-length': '4' } }),
  });
  t.after(async () => { state.failClose = false; state.failCookies = false; await collector.close(); fs.rmSync(dataDirectory, { recursive: true, force: true }); });
  return { collector, state, dataDirectory, session: () => collector.sessions.get(collector.sessionKey('admin')) };
}

async function loggedIn(t) {
  const f = fixture(t);
  await f.collector.startLogin('admin', target);
  f.session().browser.cookies = loginCookies('fixture-secret');
  assert.equal((await f.collector.status('user')).authenticated, true);
  return f;
}

test('entering or parsing without saved login never opens a visible blank browser', async t => {
  const { collector, state } = fixture(t);
  assert.equal((await collector.status('admin')).state, 'login_required');
  assert.equal(state.launches.length, 0);
  await assert.rejects(collector.resolve('admin', target), { code: 'login_required' });
  assert.equal(state.launches.length, 0);
  const login = await collector.startLogin('admin', target);
  assert.equal(login.state, 'qr_ready');
  assert.equal(state.launches[0].options.headless, false);
  assert.equal(state.launches[0].browser.allPages.at(-1).url(), 'https://www.douyin.com/');
});

test('close login switches to background and session cookies survive repeated collection and mode switches', async t => {
  const f = await loggedIn(t);
  const firstPage = f.session().page;
  const closed = await f.collector.closeLogin('user');
  assert.equal(closed.authenticated, true);
  assert.equal(closed.windowOpen, false);
  assert.equal(closed.windowClosed, true);
  assert.equal(firstPage.closed, true);
  assert.equal(f.session().headless, true);
  for (const mode of ['smart', 'traditional', 'smart']) {
    assert.equal((await f.collector.status('admin', { mode })).authenticated, true);
    assert.equal((await f.collector.resolve('user', target, { mode })).code, 'VIDEO_ARCHIVED');
  }
  assert.equal(f.state.launches.length, 2);
  const publicJson = JSON.stringify(closed);
  assert.equal(publicJson.includes('fixture-secret'), false);
  const encrypted = fs.readFileSync(f.collector.loginState.filePath);
  assert.equal(encrypted.includes(Buffer.from('fixture-secret')), false);
  assert.equal(fs.statSync(f.collector.loginState.filePath).mode & 0o777, 0o600);
});

test('idle close and service restart recover saved login silently, without a visible window', async t => {
  const f = await loggedIn(t);
  const dir = f.session().userDataDir;
  f.session().lastActiveAt = 0;
  await f.collector.closeIdleSessions();
  assert.equal(f.collector.sessions.size, 0);
  assert.equal((await f.collector.status('admin')).authenticated, true);
  assert.equal(f.session().userDataDir, dir);
  await f.collector.close();
  assert.equal((await f.collector.status('user')).authenticated, true);
  assert.equal(f.state.launches.at(-1).options.headless, true);
});

test('manually closing a page or replacing its frame recovers in the same browser/profile', async t => {
  const f = await loggedIn(t);
  const browser = f.session().browser;
  await f.session().page.close();
  assert.equal((await f.collector.status('admin')).authenticated, true);
  f.session().page.detached = true;
  assert.equal((await f.collector.status('user')).authenticated, true);
  assert.equal(f.session().browser, browser);
  assert.equal(f.state.launches.length, 1);
});

test('detached navigation replaces the old page instead of retrying the same object', async t => {
  const f = await loggedIn(t);
  await f.collector.closeLogin('admin');
  const stale = f.session().page;
  stale.failGoto = true;
  f.state.apiOnly = true;
  const result = await f.collector.resolve('admin', target);
  assert.equal(result.code, 'VIDEO_ARCHIVED');
  assert.notEqual(f.session().page, stale);
  assert.equal(stale.closed, true);
  assert.equal(f.session().page.interception, true);
  assert.equal(f.session().page.listenerCount('response'), 1);
});

test('interactive login frame recovery preserves disabled interception', async t => {
  const f = fixture(t);
  await f.collector.startLogin('admin', target);
  const stale = f.session().page;
  stale.failGoto = true;
  await f.collector.startLogin('user', target);
  assert.notEqual(f.session().page, stale);
  assert.equal(f.session().page.interception, false);
  assert.equal(f.session().requestInterceptionEnabled, false);
});

test('cookie inspection failure does not erase saved login or become login_required', async t => {
  const f = await loggedIn(t);
  const snapshot = fs.readFileSync(f.collector.loginState.filePath);
  f.state.failCookies = true;
  await assert.rejects(f.collector.status('admin'), { code: 'login_status_unavailable' });
  assert.equal(f.session().state, 'authenticated');
  assert.deepEqual(fs.readFileSync(f.collector.loginState.filePath), snapshot);
  f.state.failCookies = false;
  assert.equal((await f.collector.status('user')).authenticated, true);
});

test('close failure reports failure, retains the live session, and retry succeeds', async t => {
  const f = await loggedIn(t);
  const session = f.session();
  f.state.failClose = true;
  await assert.rejects(f.collector.closeLogin('admin'), { code: 'login_window_close_failed' });
  assert.equal(f.session(), session);
  f.state.failClose = false;
  assert.equal((await f.collector.closeLogin('admin')).authenticated, true);
});

test('concurrent close, status and repeat collection share one workspace queue', async t => {
  const f = await loggedIn(t);
  const [closed, status, result] = await Promise.all([
    f.collector.closeLogin('user'), f.collector.status('admin'), f.collector.resolve('user', target),
  ]);
  assert.equal(closed.authenticated, true); assert.equal(status.authenticated, true);
  assert.equal(result.code, 'VIDEO_ARCHIVED'); assert.equal(f.state.launches.length, 2);
});

test('confirmed platform logout is not restored from snapshot; changed login credentials work', async t => {
  const f = await loggedIn(t);
  f.state.rejectLogin = true;
  await assert.rejects(f.collector.resolve('admin', target, { mode: 'traditional' }), { code: 'login_required' });
  assert.equal((await f.collector.status('admin')).authenticated, false);
  await f.collector.startLogin('admin', target);
  assert.equal(f.session().headless, false);
  f.session().browser.cookies = loginCookies('fixture-new-secret');
  f.state.rejectLogin = false;
  assert.equal((await f.collector.status('admin')).authenticated, true);
});

test('explicit reset clears both profile and encrypted snapshot, never collected files', async t => {
  const f = await loggedIn(t);
  const media = path.join(f.dataDirectory, 'collector-media', 'fixture.mp4');
  fs.writeFileSync(media, 'fixture');
  await Promise.all([f.collector.clearLogin('user'), f.collector.status('admin')]);
  assert.equal(f.collector.loginState.read().length, 0);
  assert.equal(f.collector.sessions.size, 0);
  assert.equal(fs.readFileSync(media, 'utf8'), 'fixture');
});

test('verification is not dismissed just because cookies remain, then becomes ready after the user verifies', async t => {
  const f = await loggedIn(t);
  await f.collector.closeLogin('admin');
  f.session().state = 'challenge_required';
  assert.equal((await f.collector.status('user')).state, 'challenge_required');
  assert.equal((await f.collector.status('user')).authenticated, false);
  f.state.challenge = true;
  await assert.rejects(f.collector.startLogin('admin', target), { code: 'challenge_required' });
  assert.equal(f.session().headless, false);
  assert.equal((await f.collector.status('user')).authenticated, false);
  f.state.challenge = false;
  assert.equal((await f.collector.status('user')).authenticated, true);
});

test('early browser initialization failure closes the unregistered window', async t => {
  for (const method of ['pages', 'newPage', 'userAgent']) {
    const f = fixture(t);
    const launch = f.collector.launch;
    f.collector.launch = async options => {
      const browser = await launch(options);
      browser[method] = async () => { throw new Error('fixture initialization failure'); };
      return browser;
    };
    await assert.rejects(f.collector.startLogin('admin', target), { code: 'browser_session_unavailable' });
    assert.equal(f.state.launches[0].browser.connected, false);
    assert.equal(f.collector.sessions.size, 0);
  }
});

test('encrypted login state rejects tampering, expired cookies, third-party domains and stale snapshots', t => {
  const f = fixture(t);
  const profile = path.join(f.collector.sessionsDirectory, 'workspace', 'douyin');
  fs.mkdirSync(profile, { recursive: true });
  const state = new CollectorLoginState(f.collector.sessionsDirectory, profile);
  state.save(loginCookies('not-plaintext'));
  assert.equal(state.read().length, 2);
  const sidCookies = loginCookies('rejected').map(cookie => ({ ...cookie, name: cookie.name === 'sessionid' ? 'sid_guard' : cookie.name }));
  state.save(sidCookies, Date.now(), true);
  assert.equal(state.isRejected(sidCookies), true);
  assert.equal(state.isRejected([...sidCookies, { ...sidCookies[0], domain: '.iesdouyin.com', value: 'unrelated-change' }]), true);
  assert.equal(state.isRejected(sidCookies.map(cookie => ({ ...cookie, value: `${cookie.value}-new` }))), false);
  state.save(loginCookies('not-plaintext'));
  assert.equal(restorableDouyinCookies([{ ...loginCookies('x')[0], domain: '.evil.example' }]).length, 0);
  assert.equal(restorableDouyinCookies([{ ...loginCookies('x')[0], expires: 1 }]).length, 0);
  assert.equal(state.read(Date.now() + 8 * 86400000).length, 0);
  const broken = fs.readFileSync(state.filePath); broken[30] ^= 1; fs.writeFileSync(state.filePath, broken);
  assert.equal(state.read().length, 0);
});
