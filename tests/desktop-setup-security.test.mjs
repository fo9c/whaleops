import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { desktopSetupAuthorized } from '../server/request-security.mjs';

const capability = 'a'.repeat(64);
const desktopEnvironment = { NODE_ENV: 'production', YINGYAN_ALLOW_FILE_ORIGIN: '1', YINGYAN_FILE_ORIGIN_TOKEN: capability };
const nativeHeaders = {
  host: '127.0.0.1:40123', origin: 'null', 'content-type': 'application/json',
  'x-desktop-origin-token': capability, 'x-device-id': 'setup-test-installation',
  'x-auth-transport': 'header', 'user-agent': 'Mozilla/5.0 Electron/44.0.0',
};
const localSocket = { remoteAddress: '127.0.0.1', localPort: 40123 };

test('desktop setup requires the owning native capability, local socket and opaque or omitted Origin', () => {
  const request = { method: 'GET', headers: nativeHeaders, socket: localSocket };
  assert.equal(desktopSetupAuthorized(request, desktopEnvironment), true);
  assert.equal(desktopSetupAuthorized({ ...request, headers: { ...nativeHeaders, origin: undefined } }, desktopEnvironment), true);
  for (const token of [undefined, '', 'b'.repeat(64), 'a'.repeat(63), ['a'.repeat(64)]]) {
    assert.equal(desktopSetupAuthorized({ ...request, headers: { ...nativeHeaders, 'x-desktop-origin-token': token } }, desktopEnvironment), false);
  }
  for (const origin of ['http://127.0.0.1:40123', 'https://allowed.example', 'file://']) {
    assert.equal(desktopSetupAuthorized({ ...request, headers: { ...nativeHeaders, origin } }, { ...desktopEnvironment, YINGYAN_ALLOWED_ORIGINS: origin }), false);
  }
  assert.equal(desktopSetupAuthorized(request, { ...desktopEnvironment, YINGYAN_ALLOW_FILE_ORIGIN: '0' }), false);
  assert.equal(desktopSetupAuthorized({ ...request, method: 'OPTIONS' }, desktopEnvironment), false);
  assert.equal(desktopSetupAuthorized({ ...request, headers: { ...nativeHeaders, host: 'attacker.example:40123' } }, desktopEnvironment), false);
  assert.equal(desktopSetupAuthorized({ ...request, socket: { ...localSocket, remoteAddress: '192.168.1.2' }, headers: { ...nativeHeaders, 'x-forwarded-for': '127.0.0.1' } }, desktopEnvironment), false);
});

test('first-run desktop activation is narrowly scoped, persists a real license and never logs in', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whaleops-desktop-setup-'));
  const pair = crypto.generateKeyPairSync('ed25519');
  const environment = {
    ...desktopEnvironment, YINGYAN_DATA_DIR: directory, YINGYAN_PROVIDER_SEED: '',
    YINGYAN_REQUIRE_APP_LICENSE: '1', YINGYAN_ALLOWED_ORIGINS: '',
    YINGYAN_USER_PASSWORD: 'fixture-workspace-password',
    YINGYAN_LICENSE_PUBLIC_KEY: pair.publicKey.export({ type: 'spki', format: 'pem' }),
  };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  const { handleApi, closeApiResources } = await import('../server/app.mjs');
  const store = await import('../server/store.mjs');
  t.after(async () => {
    await closeApiResources();
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const route = '/api/desktop-setup/software-license';
  async function call(method = 'GET', url = route, body, headers = {}, socket = {}) {
    const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(request, { method, url, headers: { ...nativeHeaders, ...headers }, socket: { ...localSocket, ...socket } });
    const responseHeaders = new Map();
    const response = new EventEmitter();
    Object.assign(response, {
      getHeader: name => responseHeaders.get(name),
      setHeader: (name, value) => responseHeaders.set(name, value),
      writeHead: (status, values) => { response.status = status; response.headersSent = true; for (const [name, value] of Object.entries(values || {})) responseHeaders.set(name, value); },
      end: value => { response.body = String(value || ''); response.writableFinished = true; response.emit('finish'); },
    });
    await handleApi(request, response);
    return { status: response.status, data: response.body ? JSON.parse(response.body) : null, headers: responseHeaders };
  }
  const sign = (options = {}) => {
    const now = Date.now();
    const bytes = Buffer.from(JSON.stringify({ v: 1, kind: 'software', iss: 'jingyu-ai', jti: crypto.randomUUID(), iat: now, exp: now + 3600000, days: 30, ...options }));
    return `WHALE-A1.${bytes.toString('base64url')}.${crypto.sign(null, bytes, pair.privateKey).toString('base64url')}`;
  };
  const initial = await call();
  assert.equal(initial.status, 200);
  assert.equal(initial.data.required, true);
  assert.equal(initial.data.active, false);
  assert.equal(initial.data.setupAllowed, true);
  assert.deepEqual(initial.data, { ...store.getSoftwareLicenseStatus(), setupAllowed: true });
  assert.equal(initial.data.records, undefined);
  assert.equal(store.getDatabaseStats().authSessions, 0);
  const balance = store.getCreditAccount('workspace-user').balance;
  const ledger = store.listCreditLedger('workspace-user');

  for (const headers of [
    { 'x-desktop-origin-token': undefined },
    { origin: undefined, 'x-desktop-origin-token': 'b'.repeat(64) },
    { origin: 'http://127.0.0.1:40123' },
    { host: 'attacker.example:40123' },
  ]) {
    const denied = await call('GET', route, undefined, headers);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.has('set-cookie'), false);
    assert.equal(denied.data.deviceId, undefined);
  }
  assert.equal((await call('GET', route, undefined, { 'x-forwarded-for': '127.0.0.1' }, { remoteAddress: '192.168.1.2' })).status, 403);
  assert.equal((await call('OPTIONS', route)).status, 204);
  assert.equal((await call('GET', `${route}/provider`)).status, 404);
  assert.equal((await call('GET', `${route}/details`)).status, 404);
  assert.equal((await call('POST', `${route}/clear`, { confirm: true })).status, 404);
  for (const ordinary of ['/api/software-license', '/api/settings/provider', '/api/assets']) {
    assert.equal((await call('GET', ordinary)).status, 401, `setup capability must not authenticate ${ordinary}`);
  }
  assert.equal((await call('GET', '/api/admin/users')).status, 403);

  store.saveProvider({ baseUrl: 'https://old.example/v1', apiKey: 'fixture-old-key', defaultModel: 'fixture-model', workspaceId: 'fixture-workspace', name: 'fixture-provider' });
  const originalProvider = store.getProvider({ includeSecret: true });
  for (const body of [null, [], {}, { baseUrl: 'https://new.example/v1' }, { baseUrl: 'http://new.example/v1', apiKey: 'fixture-key' }, { baseUrl: 'https://new.example/v1?x=1', apiKey: 'fixture-key' }]) {
    assert.equal((await call('PUT', `${route}/provider`, body)).status, 400);
  }
  assert.deepEqual(store.getProvider({ includeSecret: true }), originalProvider);
  const secret = 'fixture-key-kept-encrypted-setup';
  const saved = await call('PUT', `${route}/provider`, { baseUrl: ' https://new.example/v1/ ', apiKey: secret, defaultModel: 'ignored', workspaceId: 'ignored' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data, { ok: true });
  const provider = store.getProvider({ includeSecret: true });
  assert.equal(provider.baseUrl, 'https://new.example/v1');
  assert.equal(provider.apiKey, secret);
  assert.equal(provider.defaultModel, originalProvider.defaultModel);
  assert.equal(provider.workspaceId, originalProvider.workspaceId);
  assert.equal(JSON.stringify(store.listAuditEvents({ action: 'provider.activation_setup' })).includes(secret), false);
  for (const filename of fs.readdirSync(directory).filter(name => /^whaleops\.db(?:-|$)/.test(name))) {
    assert.equal(fs.readFileSync(path.join(directory, filename)).includes(Buffer.from(secret)), false, 'provider secret must not be stored as plaintext');
  }

  assert.equal((await call('POST', `${route}/redeem`, { code: 'not-a-code' })).status, 400);
  const wrongDevice = sign({ deviceId: 'WO-WIN-1-' + 'F'.repeat(64) });
  assert.equal((await call('POST', `${route}/redeem`, { code: wrongDevice })).data.code, 'APP_LICENSE_DEVICE_MISMATCH');
  const code = sign(/^WO-(MAC|WIN)-1-[A-F0-9]{64}$/.test(initial.data.deviceId || '') ? { deviceId: initial.data.deviceId } : {});
  const concurrent = await Promise.all([
    call('POST', `${route}/redeem`, { code }),
    call('POST', `${route}/redeem`, { code: sign() }),
  ]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 403]);
  const activated = concurrent.find(result => result.status === 200);
  assert.equal(activated.data.active, true);
  assert.equal(activated.data.setupAllowed, false);
  assert.equal(activated.data.sessionToken, undefined);
  assert.equal(activated.data.user, undefined);
  assert.equal([].concat(activated.headers.get('set-cookie') || []).some(value => value.startsWith('yingyan_session=')), false);
  assert.equal(store.getDatabaseStats().authSessions, 0);
  assert.equal(store.getSoftwareLicenseDetails().records.length, 1);
  assert.equal(store.getCreditAccount('workspace-user').balance, balance);
  assert.deepEqual(store.listCreditLedger('workspace-user'), ledger);
  assert.equal(fs.existsSync(path.join(directory, 'license-signing-private.pem')), false);
  const database = new DatabaseSync(store.storageInfo.databasePath);
  t.after(() => database.close());
  assert.equal(database.prepare('SELECT redeemed_by FROM software_license_redemptions').get().redeemed_by, 'desktop-setup');
  assert.equal((await call()).data.setupAllowed, false);
  for (const [method, endpoint, body] of [
    ['POST', `${route}/redeem`, { code: sign() }],
    ['PUT', `${route}/provider`, { baseUrl: 'https://after.example/v1', apiKey: 'fixture-new-secret' }],
  ]) assert.equal((await call(method, endpoint, body)).data.code, 'DESKTOP_SETUP_CLOSED');
  assert.equal((await call('GET', '/api/software-license')).status, 401);
  assert.equal((await call('GET', '/api/assets')).status, 401);

  const login = await call('POST', '/api/auth/login', { password: environment.YINGYAN_USER_PASSWORD });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.id, 'workspace-user');
  const authenticated = { 'x-session-token': login.data.sessionToken };
  assert.equal((await call('POST', '/api/software-license/redeem', { code: sign() }, authenticated)).status, 200, 'authenticated renewal remains available');
  database.prepare('UPDATE software_license_state SET expires_at = ? WHERE id = 1').run(Date.now() - 1000);
  store.getSoftwareLicenseStatus(Date.now(), true);
  assert.equal((await call()).data.active, false);
  assert.equal((await call()).data.setupAllowed, false, 'expired installations must log in to renew');
  assert.equal((await call('POST', `${route}/redeem`, { code: sign() })).status, 403);
  assert.equal((await call('POST', '/api/software-license/clear', { confirm: true }, authenticated)).status, 200);
  assert.equal((await call()).data.setupAllowed, false, 'clearing a license must not reopen first-run setup');
  assert.equal((await call('PUT', `${route}/provider`, { baseUrl: 'https://after.example/v1', apiKey: 'fixture-new-secret' })).status, 403);
  assert.equal(store.getProvider({ includeSecret: true }).apiKey, secret);
});
