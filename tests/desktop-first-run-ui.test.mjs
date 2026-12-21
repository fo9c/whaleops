import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

// These tests execute the actual first-run components with mocked API/storage
// boundaries. No real data directory, browser profile, password or key is used.
function createGate({ storage, protocol = 'file:', apiRequest = async () => ({}), session = async () => ({ authenticated: false }), logout = async () => {} } = {}) {
  const components = new Map(), modules = new Map(), effects = [], calls = [], listeners = new Map(), timers = new Set();
  let frame, tree;
  const slot = initialize => {
    const index = frame.cursor++;
    if (!(index in frame.slots)) frame.slots[index] = initialize();
    return [frame.slots, index];
  };
  const react = {
    useState(initial) {
      const [slots, index] = slot(() => typeof initial === 'function' ? initial() : initial);
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(value) { const [slots, index] = slot(() => ({ current: value })); return slots[index]; },
    useMemo(compute, deps) {
      const [slots, index] = slot(() => null), previous = slots[index];
      if (!previous || !deps || deps.some((value, at) => !Object.is(value, previous.deps[at]))) slots[index] = { value: compute(), deps };
      return slots[index].value;
    },
    useEffect(effect, deps) {
      const [slots, index] = slot(() => null), previous = slots[index];
      if (!previous || !deps || deps.some((value, at) => !Object.is(value, previous.deps[at]))) {
        slots[index] = { deps, effect, cleanup: previous?.cleanup };
        effects.push(() => { previous?.cleanup?.(); slots[index].cleanup = effect(); });
      }
    },
    useId() { const [slots, index] = slot(() => 'test-id'); return slots[index]; },
  };
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  const api = {
    AUTH_SESSION_INVALID_EVENT: 'test-session-invalid',
    apiRequest: async (route, options) => { calls.push({ kind: 'api', route, options }); return apiRequest(route, options); },
    getAuthSession: async () => { calls.push({ kind: 'session' }); return session(); },
    logoutAuthSession: async () => { calls.push({ kind: 'logout' }); await logout(); },
    loginWithPassword: async (password, options) => { calls.push({ kind: 'login', password, options }); return { user: { id: 'workspace-user', role: 'member' } }; },
  };
  const browser = {
    location: { protocol, hostname: protocol === 'file:' ? '' : '127.0.0.1' },
    desktopApp: storage ? { storage } : undefined,
    matchMedia: () => ({ matches: true }),
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
  };
  function load(name) {
    if (modules.has(name)) return modules.get(name);
    const source = readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
    const compiled = transformSync(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic', target: 'node22' }).code;
    const module = { exports: {} };
    vm.runInNewContext(compiled, {
      module, exports: module.exports, window: browser,
      navigator: { clipboard: { writeText: async () => {} } },
      setInterval: callback => { timers.add(callback); return callback; }, clearInterval: callback => timers.delete(callback), setTimeout: () => 1, clearTimeout() {}, Intl,
      require(dependency) {
        if (dependency === 'react') return react;
        if (dependency === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (dependency === 'lucide-react') return new Proxy({}, { get: (_, key) => `icon-${String(key)}` });
        if (dependency === './api.js') return api;
        if (dependency.endsWith('.css')) return {};
        if (dependency === './SettingsPage.jsx') return { ProviderAdminPanel: () => jsx('provider-admin', {}) };
        if (dependency === './DesktopDataManager.jsx') return { DesktopDataManager: props => jsx('data-manager', props) };
        if (['./AppLicenseGate.jsx', './DesktopStartupPanel.jsx', './ActivationProviderSetup.jsx'].includes(dependency)) return load(dependency.slice(2));
        throw new Error(`Unexpected dependency: ${dependency}`);
      },
    });
    modules.set(name, module.exports);
    return module.exports;
  }
  const { AuthGate } = load('AuthGate.jsx');
  function resolve(node, key = 'root') {
    if (Array.isArray(node)) return node.map((child, index) => resolve(child, `${key}.${index}`));
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') {
      const identity = `${key}:${node.type.name}`;
      if (!components.has(identity)) components.set(identity, { slots: [], cursor: 0 });
      const prior = frame; frame = components.get(identity); frame.cursor = 0;
      const child = node.type(node.props); frame = prior;
      return resolve(child, identity);
    }
    return { ...node, props: { ...node.props, children: resolve(node.props.children, key) } };
  }
  function render() {
    tree = resolve(jsx(AuthGate, { children: () => jsx('workspace-home', {}) }));
    effects.splice(0).forEach(effect => effect());
    return tree;
  }
  function walk(node, predicate, found = []) {
    if (Array.isArray(node)) node.forEach(child => walk(child, predicate, found));
    else if (node && typeof node === 'object') { if (predicate(node)) found.push(node); walk(node.props.children, predicate, found); }
    return found;
  }
  const text = node => Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  render();
  return {
    calls, render,
    replayRootEffects() {
      const root = [...components.entries()].find(([name]) => name === 'root:AuthGate')[1];
      const registered = root.slots.filter(value => typeof value?.effect === 'function');
      registered.forEach(value => value.cleanup?.());
      registered.forEach(value => { value.cleanup = value.effect(); });
    },
    async poll() { await Promise.all([...timers].map(callback => callback())); },
    emit(name, detail) { listeners.get(name)?.({ detail }); },
    async flush() { for (let i = 0; i < 12; i++) { await Promise.resolve(); render(); } },
    text: () => text(tree),
    find: predicate => walk(tree, predicate),
    one(predicate) { const found = walk(tree, predicate); assert.equal(found.length, 1, `Expected one element, found ${found.length}`); return found[0]; },
    button(label) { return this.one(node => node.type === 'button' && text(node) === label); },
  };
}

const empty = () => ({ status: 'new', canManage: true, canApply: true, running: false, candidates: [], dataDirectory: '/isolated/whaleops', targetDirectory: '/isolated/whaleops' });
const ready = () => ({ ...empty(), status: 'ready', running: true, canApply: false });
const inactive = () => ({ required: true, active: false, setupAllowed: true, deviceId: `WO-MAC-1-${'A'.repeat(64)}` });
const isLogin = node => node.type === 'input' && node.props.autoComplete === 'current-password';
const hasClass = name => node => String(node.props.className || '').split(' ').includes(name);

test('fresh file installation has an explicit create action and no disabled password form', async () => {
  const applications = [];
  const gate = createGate({ storage: { getInfo: async () => empty(), apply: async value => { applications.push(value); return ready(); } }, apiRequest: async () => inactive() });
  await gate.flush();
  assert.match(gate.text(), /首次设置/);
  assert.equal(gate.find(isLogin).length, 0);
  assert.equal(applications.length, 0);
  assert.deepEqual(gate.calls, []);
  assert.equal(gate.button('创建工作台并继续').props.disabled, false);
  await gate.button('创建工作台并继续').props.onClick();
  await gate.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(applications)), [{ action: 'create' }]);
  assert.match(gate.text(), /激活鲸鱼 AI/);
  assert.equal(gate.find(isLogin).length, 0);
  assert.ok(gate.calls.some(call => call.route === '/api/desktop-setup/software-license'));
  assert.equal(gate.calls.some(call => call.kind === 'login'), false);
});

test('first activation uses the desktop setup endpoint and returns to a blank enabled password form', async () => {
  let activated = false;
  const gate = createGate({ storage: { getInfo: async () => ready(), apply() {} }, apiRequest: async (route, options) => {
    if (route.endsWith('/redeem')) { assert.equal(options.method, 'POST'); assert.deepEqual(JSON.parse(options.body), { code: 'test-software-code' }); activated = true; }
    return activated ? { ...inactive(), active: true, setupAllowed: false } : inactive();
  } });
  await gate.flush();
  gate.one(node => node.type === 'textarea' && node.props.id === 'software-license-code').props.onChange({ target: { value: 'test-software-code' } });
  gate.render();
  await gate.one(node => node.type === 'form' && hasClass('license-panel')(node)).props.onSubmit({ preventDefault() {} });
  await gate.flush();
  assert.equal(gate.one(isLogin).props.value, '');
  assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
  assert.match(gate.text(), /工作台登录/);
  assert.ok(gate.calls.some(call => call.route === '/api/desktop-setup/software-license/redeem'));
  assert.equal(gate.calls.some(call => call.kind === 'login'), false);
  assert.equal(gate.find(node => node.type === 'workspace-home').length, 0);
});

test('existing valid and expired workspaces both retain password login rather than unauthenticated renewal', async () => {
  for (const active of [true, false]) {
    const gate = createGate({ storage: { getInfo: async () => ready(), apply() {} }, apiRequest: async () => ({ ...inactive(), active, setupAllowed: false }) });
    await gate.flush();
    assert.equal(gate.find(isLogin).length, 1);
    assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
    assert.equal(gate.find(node => node.type === 'textarea' && node.props.id === 'software-license-code').length, 0);
  }
});

test('a storage inspection error gives a working retry which refreshes the actual snapshot', async () => {
  let attempts = 0;
  const gate = createGate({ storage: { getInfo: async () => { if (++attempts === 1) throw new Error('测试服务未就绪'); return ready(); }, apply() {} }, apiRequest: async () => ({ ...inactive(), active: true, setupAllowed: false }) });
  await gate.flush();
  assert.match(gate.text(), /测试服务未就绪/);
  assert.equal(gate.find(isLogin).length, 0);
  await gate.one(node => node.props['data-action'] === 'retry-startup').props.onClick();
  await gate.flush();
  assert.equal(attempts, 2);
  assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
});

test('creation failure never starts password login or repeats creation during retry inspection', async () => {
  let applications = 0, inspections = 0;
  const gate = createGate({ storage: { getInfo: async () => { inspections++; return empty(); }, apply: async () => { applications++; throw new Error('目标目录已有数据'); } } });
  await gate.flush();
  await gate.button('创建工作台并继续').props.onClick();
  await gate.flush();
  assert.match(gate.text(), /目标目录已有数据/);
  assert.equal(gate.find(isLogin).length, 0);
  await gate.one(node => node.props['data-action'] === 'retry-startup').props.onClick();
  await gate.flush();
  assert.equal(applications, 1);
  assert.ok(inspections >= 2);
});

test('ambiguous old data never offers creation or silently applies a candidate', async () => {
  let applications = 0;
  const gate = createGate({ storage: { getInfo: async () => ({ ...empty(), status: 'needs-selection', candidates: [{ id: 'one' }, { id: 'two' }] }), apply: async () => { applications++; } } });
  await gate.flush();
  assert.equal(gate.find(node => node.props['data-action'] === 'create-workspace').length, 0);
  assert.equal(gate.find(isLogin).length, 0);
  gate.button('管理数据目录').props.onClick();
  await gate.flush();
  assert.equal(gate.find(node => node.type === 'data-manager').length, 1);
  assert.equal(applications, 0);
  assert.equal(gate.calls.length, 0);
});

test('HTTP development pages ignore the desktop storage bridge and retain web session login', async () => {
  const gate = createGate({ protocol: 'http:', storage: { getInfo: async () => { throw new Error('desktop bridge must not be used'); }, apply() {} } });
  await gate.flush();
  assert.equal(gate.find(isLogin).length, 1);
  assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
  assert.equal(gate.calls.filter(call => call.kind === 'session').length, 1);
  assert.equal(gate.calls.some(call => call.route?.startsWith('/api/desktop-setup/')), false);
});

test('double-clicking creation does not send duplicate storage mutations', async () => {
  let finish, count = 0;
  const gate = createGate({ storage: { getInfo: async () => empty(), apply: () => { count++; return new Promise(resolve => { finish = resolve; }); } }, apiRequest: async () => inactive() });
  await gate.flush();
  const create = gate.button('创建工作台并继续').props.onClick;
  const first = create();
  await create();
  await gate.flush();
  assert.equal(count, 1);
  assert.equal(gate.one(node => node.props['data-action'] === 'create-workspace').props.disabled, true);
  finish(ready());
  await first;
  await gate.flush();
  assert.match(gate.text(), /激活鲸鱼 AI/);
});

test('a license-status connection error can be retried without creating or replacing data', async () => {
  let attempts = 0, mutations = 0;
  const gate = createGate({ storage: { getInfo: async () => ready(), apply: () => { mutations++; } }, apiRequest: async () => { if (++attempts === 1) throw new Error('本机授权状态读取失败'); return inactive(); } });
  await gate.flush();
  assert.match(gate.text(), /本机授权状态读取失败/);
  assert.equal(gate.find(isLogin).length, 0);
  await gate.one(node => node.props['data-action'] === 'retry-startup').props.onClick();
  await gate.flush();
  assert.equal(attempts, 2);
  assert.equal(mutations, 0);
  assert.match(gate.text(), /激活鲸鱼 AI/);
});

test('renewal polling and license events cannot enter the workspace while redeeming or logging out', async () => {
  let active = false, finishRedeem, finishLogout;
  const gate = createGate({
    protocol: 'http:',
    session: async () => ({ authenticated: true, user: { id: 'workspace-user', role: 'member' } }),
    logout: () => new Promise(resolve => { finishLogout = resolve; }),
    apiRequest: async route => {
      if (route.endsWith('/redeem')) { active = true; return new Promise(resolve => { finishRedeem = resolve; }); }
      return { ...inactive(), active, setupAllowed: false };
    },
  });
  await gate.flush();
  const textarea = () => gate.one(node => node.type === 'textarea' && node.props.id === 'software-license-code');
  textarea().props.onChange({ target: { value: 'test-renewal-code' } });
  gate.render();
  const redeem = gate.one(node => node.type === 'form' && hasClass('license-panel')(node)).props.onSubmit({ preventDefault() {} });
  await gate.flush();
  await gate.poll();
  gate.emit('whaleops:license-changed', { ...inactive(), active: true });
  await gate.flush();
  assert.equal(gate.find(node => node.type === 'workspace-home').length, 0);
  assert.equal(textarea().props.disabled, true);
  finishRedeem({ ...inactive(), active: true });
  await gate.flush();
  assert.equal(typeof finishLogout, 'function');
  await gate.poll();
  gate.emit('whaleops:license-changed', { ...inactive(), active: true });
  await gate.flush();
  assert.equal(gate.find(node => node.type === 'workspace-home').length, 0);
  finishLogout();
  await redeem;
  await gate.flush();
  assert.equal(gate.find(isLogin).length, 1);
  assert.equal(gate.calls.some(call => call.kind === 'login'), false);
});

test('lost first-activation responses recover by status query without redeeming twice', async () => {
  for (const failure of [
    new Error('响应丢失'),
    Object.assign(new Error('网关错误'), { status: 503 }),
    Object.assign(new Error('初始激活已完成'), { status: 403, payload: { code: 'DESKTOP_SETUP_CLOSED' } }),
  ]) {
    let active = false, posts = 0;
    const gate = createGate({ storage: { getInfo: async () => ready(), apply() {} }, apiRequest: async (route, options) => {
      if (route.endsWith('/redeem')) { assert.equal(options.method, 'POST'); posts++; active = true; throw failure; }
      return { ...inactive(), active, setupAllowed: !active };
    } });
    await gate.flush();
    gate.one(node => node.type === 'textarea').props.onChange({ target: { value: 'test-recoverable-code' } });
    gate.render();
    await gate.one(node => node.type === 'form' && hasClass('license-panel')(node)).props.onSubmit({ preventDefault() {} });
    await gate.flush();
    assert.equal(posts, 1, 'status recovery must never send a second redemption request');
    assert.equal(gate.one(isLogin).props.value, '');
    assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
    assert.equal(gate.calls.some(call => call.kind === 'login'), false);
    assert.ok(gate.calls.filter(call => call.route === '/api/desktop-setup/software-license').length >= 2);
  }
});

test('an unavailable redemption status exposes a read-only check and returns to login once verified', async () => {
  let active = false, reads = 0, posts = 0;
  const gate = createGate({ storage: { getInfo: async () => ready(), apply() {} }, apiRequest: async route => {
    if (route.endsWith('/redeem')) { posts++; active = true; throw new Error('兑换响应丢失'); }
    if (++reads === 2) throw new Error('查询暂不可用');
    return { ...inactive(), active, setupAllowed: !active };
  } });
  await gate.flush();
  gate.one(node => node.type === 'textarea').props.onChange({ target: { value: 'test-uncertain-code' } });
  gate.render();
  await gate.one(node => node.type === 'form' && hasClass('license-panel')(node)).props.onSubmit({ preventDefault() {} });
  await gate.flush();
  assert.equal(posts, 1);
  assert.equal(reads, 2);
  assert.equal(gate.find(isLogin).length, 0);
  assert.match(gate.text(), /兑换响应丢失/);
  await gate.button('重新检查激活状态').props.onClick();
  await gate.flush();
  assert.equal(posts, 1);
  assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
  assert.equal(gate.calls.some(call => call.kind === 'login'), false);
});

test('a definitive invalid-code response stays editable without automatic retry or status recovery', async () => {
  let reads = 0, posts = 0;
  const gate = createGate({ storage: { getInfo: async () => ready(), apply() {} }, apiRequest: async route => {
    if (route.endsWith('/redeem')) { posts++; throw Object.assign(new Error('激活码签名无效'), { status: 400 }); }
    reads++; return inactive();
  } });
  await gate.flush();
  gate.one(node => node.type === 'textarea').props.onChange({ target: { value: 'test-invalid-code' } });
  gate.render();
  await gate.one(node => node.type === 'form' && hasClass('license-panel')(node)).props.onSubmit({ preventDefault() {} });
  await gate.flush();
  assert.equal(posts, 1);
  assert.equal(reads, 1);
  assert.equal(gate.find(isLogin).length, 0);
  assert.equal(gate.one(node => node.type === 'textarea').props.value, 'test-invalid-code');
  assert.equal(gate.one(node => node.type === 'textarea').props.disabled, false);
  assert.equal(gate.find(hasClass('license-check-status')).length, 0);
  assert.match(gate.text(), /激活码签名无效/);
});

test('StrictMode effect replay ignores late old storage snapshots and old inspection failures', async () => {
  for (const lateFailure of [false, true]) {
    let reads = 0, finishOld, failOld;
    const gate = createGate({ storage: {
      getInfo: () => {
        if (++reads === 1) return new Promise((resolve, reject) => { finishOld = resolve; failOld = reject; });
        return Promise.resolve(ready());
      },
      apply() {},
    }, apiRequest: async () => ({ ...inactive(), active: true, setupAllowed: false }) });
    gate.replayRootEffects();
    await gate.flush();
    assert.equal(reads, 2);
    assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
    if (lateFailure) failOld(new Error('上一次读取已过期'));
    else finishOld(empty());
    await gate.flush();
    assert.equal(gate.one(hasClass('auth-submit')).props.disabled, false);
    assert.equal(gate.find(hasClass('desktop-startup-panel')).length, 0);
    assert.equal(gate.calls.filter(call => call.route === '/api/desktop-setup/software-license').length, 1);
    assert.doesNotMatch(gate.text(), /上一次读取已过期/);
  }
});
