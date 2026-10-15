import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--payload') throw new Error('Usage: node scripts/verify-windows-service-runtime.mjs --payload path');
const source = path.resolve(args[1]);
const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'whaleops-service-runtime-')));
const payload = path.join(fixture, 'package');
const data = path.join(fixture, 'customer-data');
const password = randomUUID();
const adminPassword = randomUUID();
const cookies = new Map();
let child;
let url;
let passed = false;
const check = (condition, message) => { if (!condition) throw new Error(message); };
function rememberCookies(response) {
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(';')[0];
    const separator = pair.indexOf('=');
    cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
}
async function request(route, { method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(`${url.replace(/\/$/, '')}${route}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Origin: new URL(url).origin, 'User-Agent': 'WhaleopsServiceRuntimeVerifier', Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  rememberCookies(response);
  check(response.status === status, `${method} ${route}: expected HTTP ${status}, received ${response.status}`);
  return response;
}
async function start() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(?:YINGYAN_|WHALEOPS_|OPENAI_|DASHSCOPE_|ELECTRON_)/.test(key)) delete env[key];
  Object.assign(env, { NODE_ENV: 'production', YINGYAN_DATA_DIR: data, YINGYAN_REQUIRE_APP_LICENSE: '1', YINGYAN_USER_PASSWORD: password, YINGYAN_ADMIN_PASSWORD: adminPassword, WHALEOPS_OPEN_BROWSER: '0' });
  child = spawn(process.platform === 'win32' ? path.join(payload, 'node.exe') : process.execPath, [path.join(payload, 'launcher.mjs')], { cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Service readiness timed out')), 35_000);
    child.stdout.on('data', chunk => {
      output = (output + chunk).slice(-12000);
      const match = /WHALEOPS_SERVICE_READY (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    // Do not print raw server output: failures can contain private request data.
    child.stderr.resume();
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Service exited before readiness (${code})`)); });
  });
}
async function stop() {
  if (!child) return;
  const current = child;
  if (current.exitCode === null && current.signalCode === null) {
    const exited = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { current.kill('SIGKILL'); reject(new Error('Service did not stop in time')); }, 10_000);
      current.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    current.kill('SIGTERM');
    await exited;
  }
  child = null;
  if (url) {
    const address = new URL(url);
    const listening = await new Promise((resolve, reject) => {
      const socket = createConnection({ host: address.hostname, port: Number(address.port) });
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('Port shutdown check timed out')); }, 2000);
      socket.once('connect', () => { clearTimeout(timer); socket.destroy(); resolve(true); });
      socket.once('error', error => { clearTimeout(timer); socket.destroy(); error.code === 'ECONNREFUSED' ? resolve(false) : reject(error); });
    });
    check(!listening, 'Service proxy remained alive after shutdown');
  }
}
try {
  check(!fixture.startsWith(`${root}${path.sep}`), 'Verification must run outside the source checkout');
  await fs.mkdir(payload);
  for (const name of ['runtime', 'web', 'launcher.mjs', 'windows-service-paths.mjs', 'desktop-data.cjs', 'desktop-data-recovery.mjs']) await fs.cp(path.join(source, name), path.join(payload, name), { recursive: true });
  if (process.platform === 'win32') await fs.copyFile(path.join(source, 'node.exe'), path.join(payload, 'node.exe'));
  // Browser startup/collection needs Windows QA; this test makes no browser or model requests.
  await start();
  check((await (await request('/api/health')).json()).ok, 'Health check failed');
  check((await (await request('/')).text()).includes('<html'), 'Packaged web entry did not load');
  check((await (await request('/api/auth/session')).json()).authenticated === false, 'Fresh service unexpectedly authenticated');
  await request('/api/auth/local-admin-shortcut', { method: 'POST', body: {}, status: 403 });
  const member = await (await request('/api/auth/login', { method: 'POST', body: { password } })).json();
  check(member.authenticated && member.user?.id === 'workspace-user', 'Explicit fixture member login failed');
  const license = await (await request('/api/software-license')).json();
  check(license.required === true && license.active === false, 'Fresh installed runtime must require activation');
  const denied = await (await request('/api/assets', { status: 403 })).json();
  check(denied.code === 'APP_LICENSE_REQUIRED', 'Business route did not retain the license gate');
  await request('/api/software-license/provider', { method: 'PUT', body: { baseUrl: 'https://127.0.0.1:1/isolated-runtime-check', apiKey: `fixture-${randomUUID()}` } });
  const admin = await (await request('/api/auth/login', { method: 'POST', body: { admin: true, password: adminPassword } })).json();
  check(admin.authenticated && admin.user?.role === 'admin', 'Explicit fixture administrator login failed');
  const health = await (await request('/api/health')).json();
  check(path.resolve(health.database || '') === path.join(data, 'whaleops.db'), 'Runtime database escaped isolated data directory');
  await stop();
  check((await fs.stat(path.join(data, 'whaleops.db'))).size > 0, 'Runtime did not persist SQLite');
  await start();
  const restored = await (await request('/api/auth/session')).json();
  check(restored.authenticated && restored.user?.role === 'admin', 'Session did not persist across service restart');
  const restoredLicense = await (await request('/api/software-license')).json();
  check(restoredLicense.required === true && restoredLicense.active === false, 'Restart bypassed activation');
  await request('/api/assets', { status: 403 });
  await stop();
  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(path.join(data, 'whaleops.db'), { readOnly: true });
  try {
    const config = database.prepare('SELECT base_url, api_key_cipher FROM provider_configs WHERE id=1').get();
    check(config?.base_url === 'https://127.0.0.1:1/isolated-runtime-check' && !!config.api_key_cipher, 'Activation configuration did not persist encrypted');
  } finally { database.close(); }
  passed = true;
  console.log(`SERVICE_RUNTIME_OK: isolated payload web/API startup, random loopback port, explicit fixture logins, mandatory activation, SQLite/config/session persistence, restart and shutdown passed on ${process.platform}/${process.arch}.`);
  console.log('No external provider calls. Windows installer and bundled Windows browser execution require native Windows acceptance.');
} catch (error) {
  console.error(`SERVICE_RUNTIME_FAILED: ${error.message}\nIsolated diagnostics: ${fixture}`);
  process.exitCode = 1;
} finally {
  try { await stop(); } catch (error) { console.error(`Cleanup failed: ${error.message}`); process.exitCode = 1; passed = false; }
  if (passed) await fs.rm(fixture, { recursive: true, force: true });
}
