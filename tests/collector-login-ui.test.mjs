import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Run the real collection handlers/effects with a tiny deterministic hook host.
// No browser, application backend, profile, Cookie store or database is opened.
const source = fs.readFileSync(new URL("../src/DataCollection.jsx", import.meta.url), "utf8");
const start = source.indexOf("export function DataCollection(");
const end = source.indexOf("  const downloadVideo = async () =>", start);
assert.ok(start >= 0 && end > start);
const component = source.slice(start, end).replace("export function", "function") + `
  return { platformLoginStatus, status, loginDialog, loginAction, error,
    queryLoginStatus, openLoginDialog, startLogin, dismissLoginDialog,
    continueAfterLogin, refreshPlatformLoginStatus, clearLoginAndRelogin,
    runExtraction, setCollectorMode };
}`;
const target = { platform: "douyin", platformLabel: "抖音", state: "valid", contentId: "7668625180025249899", canonicalUrl: "https://www.douyin.com/video/7668625180025249899" };
const loggedIn = { ok: true, platform: "douyin", state: "authenticated", authenticated: true };
const loggedOut = { ok: true, platform: "douyin", state: "login_required", authenticated: false };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

function fixture(overrides = {}, initialProps = {}) {
  const cells = [], effects = [], timers = new Map(), events = new Map(), calls = [], notifications = [];
  let cursor = 0, scheduled = false, disposed = false, timerId = 0, output;
  const props = { active: true, mode: "resolver", currentUser: { id: "ui-fixture" }, entryVersion: 0, notify: message => notifications.push(message), ...initialProps };
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const schedule = () => {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; if (!disposed) render(); });
  };
  const listeners = surface => ({
    addEventListener(name, callback) { const key = `${surface}:${name}`; if (!events.has(key)) events.set(key, new Set()); events.get(key).add(callback); },
    removeEventListener(name, callback) { events.get(`${surface}:${name}`)?.delete(callback); },
  });
  const api = (name, fallback) => async (...args) => {
    calls.push(name);
    return (overrides[name] || fallback)(...args);
  };
  const sandbox = {
    console, Promise, SAMPLE_URL: target.canonicalUrl,
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(callback) { callback(); return 1; },
    window: { ...listeners("window"), sessionStorage: { getItem: () => null, setItem() {} } },
    document: { ...listeners("document"), visibilityState: "visible" },
    useState(initial) {
      const index = cursor++;
      if (!cells[index]) cells[index] = { value: typeof initial === "function" ? initial() : initial };
      return [cells[index].value, value => {
        const next = typeof value === "function" ? value(cells[index].value) : value;
        if (!Object.is(next, cells[index].value)) { cells[index].value = next; schedule(); }
      }];
    },
    useRef(initial) { const index = cursor++; if (!cells[index]) cells[index] = { current: initial }; return cells[index]; },
    useMemo(create, dependencies) { const index = cursor++; if (!cells[index] || !same(cells[index].dependencies, dependencies)) cells[index] = { dependencies, value: create() }; return cells[index].value; },
    useCallback(callback, dependencies) { return sandbox.useMemo(() => callback, dependencies); },
    useEffect(effect, dependencies) {
      const index = cursor++;
      if (!cells[index] || !same(cells[index].dependencies, dependencies)) {
        const previous = cells[index];
        const cell = { dependencies, cleanup: previous?.cleanup };
        cells[index] = cell;
        effects.push(() => { cell.cleanup?.(); cell.cleanup = effect(); });
      }
    },
    identifyUrl: () => target,
    normalizedResult: value => value,
    useRecordNavigation() {},
    withClientTimeout: value => value,
    getCollectorRecords: async () => ({ records: [] }),
    getCollectorWebLoginStatus: api("status", async () => loggedOut),
    startCollectorWebLogin: api("start", async () => loggedIn),
    closeCollectorWebLogin: api("close", async () => ({ ...loggedIn, windowClosed: true })),
    clearCollectorWebLogin: api("clear", async () => ({ ...loggedOut, state: "login_cleared" })),
    parseCollectorUrl: api("parse", async () => ({ ...target, access: loggedOut })),
    resolveCollectorVideo: api("resolve", async () => ({ ok: true, title: "UI fixture video" })),
  };
  vm.createContext(sandbox);
  vm.runInContext(component, sandbox);
  const render = () => {
    cursor = 0;
    output = sandbox.DataCollection(props);
    while (effects.length) effects.shift()();
  };
  render();
  return {
    calls, notifications,
    get current() { return output; },
    async settle() { for (let index = 0; index < 16; index++) await Promise.resolve(); },
    update(values) { Object.assign(props, values); render(); },
    event(surface, name) { for (const callback of events.get(`${surface}:${name}`) || []) callback(); },
    async poll() { const pending = [...timers.values()]; timers.clear(); for (const callback of pending) await callback(); },
    dispose() { disposed = true; for (const cell of cells) cell?.cleanup?.(); timers.clear(); },
  };
}

test("inactive routes do not probe; entry and focus share one live request and discard old results", async context => {
  const first = deferred(), next = deferred();
  let count = 0;
  const ui = fixture({ status: () => ++count === 1 ? first.promise : next.promise }, { active: false });
  context.after(() => ui.dispose());
  await ui.settle();
  assert.equal(count, 0);
  ui.update({ active: true, entryVersion: 1 });
  ui.event("window", "focus");
  ui.event("document", "visibilitychange");
  assert.equal(count, 1, "parallel focus/entry checks are deduplicated");
  ui.update({ active: false });
  ui.update({ active: true, entryVersion: 2 });
  assert.equal(count, 2);
  next.resolve(loggedIn);
  await ui.settle();
  first.resolve(loggedOut);
  await ui.settle();
  assert.equal(ui.current.platformLoginStatus.state, "authenticated");
});

test("login success waits for explicit continuation, then closes before extraction", async context => {
  const closing = deferred();
  const ui = fixture({ close: () => closing.promise });
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "authenticated_ready");
  assert.equal(ui.calls.includes("resolve"), false, "no automatic extraction after login");
  const continuing = ui.current.continueAfterLogin();
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "closing");
  assert.equal(ui.calls.includes("resolve"), false, "extraction cannot precede the confirmed window close");
  closing.resolve({ ...loggedIn, windowClosed: true });
  await continuing;
  await ui.settle();
  assert.deepEqual(ui.calls.filter(value => ["start", "close", "resolve"].includes(value)), ["start", "close", "resolve"]);
  assert.equal(ui.current.status, "result");
  assert.equal(ui.current.loginDialog, null);
  assert.equal(ui.current.platformLoginStatus.authenticated, true);
});

test("failed close does not extract or claim closure; extraction failure ends processing", async context => {
  let closeFails = true;
  const ui = fixture({
    close: async () => { if (closeFails) throw new Error("窗口关闭失败，请重试"); return { ...loggedIn, windowClosed: true }; },
    resolve: async () => { throw new Error("未找到可验证视频，请检查链接"); },
  });
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  await ui.current.continueAfterLogin();
  await ui.settle();
  assert.equal(ui.current.status, "error");
  assert.equal(ui.current.loginDialog.windowOpened, true);
  assert.equal(ui.calls.includes("resolve"), false);
  closeFails = false;
  await ui.current.continueAfterLogin();
  await ui.settle();
  assert.equal(ui.current.status, "error");
  assert.match(ui.current.error.message, /未找到可验证视频/);
  assert.equal(ui.current.loginDialog, null);
  assert.equal(ui.current.loginAction, "");
});

test("cancel closes the visible window without clearing credentials or extracting", async context => {
  const ui = fixture();
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.dismissLoginDialog();
  await ui.settle();
  assert.equal(ui.calls.includes("close"), false, "dismiss before open has nothing to close");
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  await ui.current.dismissLoginDialog();
  await ui.settle();
  assert.equal(ui.current.loginDialog, null);
  assert.equal(ui.current.platformLoginStatus.authenticated, true);
  assert.deepEqual(ui.calls.filter(value => ["close", "clear", "resolve"].includes(value)), ["close"]);
});

test("clearing/relogin invalidates an older status response and preserves explicit confirmation", async context => {
  const stale = deferred();
  const ui = fixture({ status: () => stale.promise });
  context.after(() => ui.dispose());
  await ui.current.clearLoginAndRelogin();
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "authenticated_ready");
  stale.resolve(loggedOut);
  await ui.settle();
  assert.equal(ui.current.platformLoginStatus.authenticated, true);
  assert.equal(ui.current.loginDialog.mode, "authenticated_ready");
  assert.equal(ui.calls.includes("resolve"), false);
});

test("returning from Edge checks login without reopening or automatically closing the dialog", async context => {
  let status = loggedOut;
  const ui = fixture({ start: async () => ({ ...loggedOut, state: "browser_open" }), status: async () => status });
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "browser_login");
  status = loggedIn;
  ui.event("window", "focus");
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "authenticated_ready");
  assert.equal(ui.calls.filter(value => value === "start").length, 1);
  assert.equal(ui.calls.includes("close"), false);
  assert.equal(ui.calls.includes("resolve"), false);
});

test("failed, unknown and pending-verification checks do not report logged out", async context => {
  let state = { state: "challenge_required", authenticated: false };
  const ui = fixture({ status: async () => { if (state instanceof Error) throw state; return state; } });
  context.after(() => ui.dispose());
  await ui.settle();
  await ui.current.refreshPlatformLoginStatus();
  assert.match(ui.notifications.at(-1), /安全验证/);
  state = null;
  await ui.current.refreshPlatformLoginStatus();
  await ui.settle();
  assert.equal(ui.current.platformLoginStatus.state, "unknown");
  assert.doesNotMatch(ui.notifications.at(-1), /未登录/);
  state = new Error("会话暂不可达，请重新检测");
  await ui.current.refreshPlatformLoginStatus();
  await ui.settle();
  assert.equal(ui.current.platformLoginStatus.state, "error");
  assert.doesNotMatch(ui.notifications.at(-1), /未登录/);
});

test("login polling survives verification and pauses while the feature is inactive", async context => {
  let state = loggedOut;
  const ui = fixture({ start: async () => ({ ...loggedOut, state: "browser_open" }), status: async () => state });
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  state = { ...loggedOut, state: "challenge_required" };
  await ui.poll();
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "verification");
  ui.update({ active: false });
  const count = ui.calls.filter(value => value === "status").length;
  await ui.poll();
  assert.equal(ui.calls.filter(value => value === "status").length, count);
  state = loggedIn;
  ui.update({ active: true, entryVersion: 2 });
  await ui.settle();
  assert.equal(ui.current.loginDialog.mode, "authenticated_ready");
  assert.equal(ui.calls.includes("resolve"), false);
});

test("repeated polling failures keep a recoverable dialog instead of inventing QR expiry", async context => {
  let failure = false;
  const ui = fixture({
    start: async () => ({ ...loggedOut, state: "browser_open" }),
    status: async () => { if (failure) throw new Error("登录状态查询超时"); return loggedOut; },
  });
  context.after(() => ui.dispose());
  await ui.settle();
  ui.current.openLoginDialog(target);
  await ui.settle();
  await ui.current.startLogin();
  await ui.settle();
  failure = true;
  for (let index = 0; index < 3; index++) { await ui.poll(); await ui.settle(); }
  assert.equal(ui.current.platformLoginStatus.state, "error");
  assert.equal(ui.current.loginDialog.mode, "browser_login");
  assert.match(ui.current.loginDialog.statusMessage, /检测登录状态/);
  const count = ui.calls.filter(value => value === "status").length;
  await ui.poll();
  assert.equal(ui.calls.filter(value => value === "status").length, count, "failed polling stops instead of retrying forever");
});

test("route wiring and status feedback retain accessible in-place UI", () => {
  const app = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /<DataCollection active=\{isData\}/);
  assert.match(source, /className=\{`data-login-state [^\n]+role="status" aria-live="polite"/);
  assert.match(source, /dialog=\{active \? loginDialog : null\}/);
  assert.doesNotMatch(component, /qr_expired|desktopApp\?\.collector/);
});
