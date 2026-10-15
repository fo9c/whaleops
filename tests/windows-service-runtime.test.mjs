import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startWindowsService } from '../scripts/windows-service-launcher.mjs';

const normalRuntime = `
import fs from 'node:fs';
import http from 'node:http';
fs.appendFileSync('starts.log', 'started\\n');
const server = http.createServer((req, res) => {
  if (req.url === '/api/crash') { res.end('exiting'); setTimeout(() => process.exit(7), 20); return; }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, requireLicense: process.env.YINGYAN_REQUIRE_APP_LICENSE,
    host: process.env.YINGYAN_API_HOST, origin: process.env.YINGYAN_ALLOWED_ORIGINS,
    trustProxy: process.env.YINGYAN_TRUST_PROXY, requestHost: req.headers.host, apiAuthority: '127.0.0.1:' + server.address().port }));
});
server.listen(0, '127.0.0.1', () => console.log('YINGYAN_API_READY http://127.0.0.1:' + server.address().port));
process.on('message', message => {
  if (message.type === 'whaleops:register-ui-origin') process.send({ type: 'whaleops:ui-origin-ready', origin: message.origin, ok: true });
});
process.on('disconnect', () => { server.closeAllConnections(); server.close(() => process.exit(0)); });
`;
async function fixture(t, runtime = normalRuntime) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-runtime-'));
  const packageRoot = path.join(root, 'package'), dataRoot = path.join(root, 'data');
  await fs.mkdir(path.join(packageRoot, 'runtime/server'), { recursive: true });
  await fs.mkdir(path.join(packageRoot, 'web'), { recursive: true });
  await fs.writeFile(path.join(packageRoot, 'runtime/server/index.mjs'), runtime);
  await fs.writeFile(path.join(packageRoot, 'web/index.html'), '<!doctype html><title>Fixture</title>');
  const opened = [], instances = [];
  const options = { packageRoot, env: { YINGYAN_DATA_DIR: dataRoot, WHALEOPS_OPEN_BROWSER: '0', YINGYAN_REQUIRE_APP_LICENSE: '0', YINGYAN_TRUST_PROXY: '1', YINGYAN_ALLOWED_ORIGINS: '*' }, args: [],
    handleSignals: false, log() {}, onReady() {}, openBrowser: url => opened.push(url), startupTimeoutMs: 2_000, stopTimeoutMs: 300 };
  const start = async extra => { const service = await startWindowsService({ ...options, ...extra }); instances.push(service); return service; };
  t.after(async () => { await Promise.all(instances.map(service => service.stop?.())); await fs.rm(root, { recursive: true, force: true }); });
  return { root, packageRoot, dataRoot, opened, start, options };
}
function request(url, requestedPath) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.get({ hostname: target.hostname, port: target.port, path: requestedPath, agent: false }, res => {
      let body = ''; res.on('data', chunk => { body += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.setTimeout(2_000, () => req.destroy(new Error('request timeout'))); req.on('error', reject);
  });
}

test('malformed URL returns 400 and frontend/API remain available with forced local security settings', { timeout: 10_000 }, async t => {
  const f = await fixture(t), service = await f.start();
  assert.equal((await request(service.url, '/%E0%A4%A')).status, 400);
  assert.equal((await request(service.url, '/api/%')).status, 400);
  assert.equal((await request(service.url, '/')).status, 200);
  const result = await request(service.url, '/api/health');
  assert.equal(result.status, 200);
  const data = JSON.parse(result.body);
  assert.equal(data.requireLicense, '1'); assert.equal(data.host, '127.0.0.1'); assert.equal(data.origin, ''); assert.equal(data.trustProxy, '0');
  assert.equal(data.requestHost, data.apiAuthority);
  assert.equal((await request(service.url, '/..%2foutside')).status, 403);
});
test('concurrent launches reuse one backend and stop releases the control channel before returning', { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const services = await Promise.all([f.start(), f.start()]);
  assert.equal(services.filter(service => service.reused).length, 1);
  const primary = services.find(service => !service.reused);
  assert.equal((await fs.readFile(path.join(f.dataRoot, 'starts.log'), 'utf8')).trim().split('\n').length, 1);
  assert.equal(f.opened.length, 2);
  const stopped = await f.start({ args: ['--stop'] });
  assert.equal(stopped.stopped, true);
  assert.equal((await primary.done).exitCode, 0);
  await assert.rejects(request(primary.url, '/'));
  const restarted = await f.start(); assert.equal(restarted.reused, false);
  assert.equal((await request(restarted.url, '/api/health')).status, 200);
});
test('backend unexpected exit closes frontend and ownership so a new desktop launch recovers', { timeout: 10_000 }, async t => {
  const f = await fixture(t), service = await f.start();
  assert.equal((await request(service.url, '/api/crash')).status, 200);
  assert.equal((await service.done).exitCode, 1);
  await assert.rejects(request(service.url, '/'));
  assert.match(await fs.readFile(path.join(f.dataRoot, 'service.log'), 'utf8'), /意外退出.*7/);
  const restarted = await f.start();
  assert.equal(restarted.reused, false); assert.equal((await request(restarted.url, '/')).status, 200);
});
test('startup failure removes ownership and retry can start successfully', { timeout: 10_000 }, async t => {
  const f = await fixture(t, "console.error('fixture startup rejection'); process.exit(3);");
  await assert.rejects(f.start(), /启动失败/);
  await fs.writeFile(path.join(f.packageRoot, 'runtime/server/index.mjs'), normalRuntime);
  const service = await f.start(); assert.equal((await request(service.url, '/')).status, 200);
});
test('startup timeout kills an unresponsive child and releases its single-instance ownership', { timeout: 10_000 }, async t => {
  const f = await fixture(t, "process.on('disconnect', () => {}); setInterval(() => {}, 1000);");
  await assert.rejects(f.start({ startupTimeoutMs: 100, stopTimeoutMs: 100 }), /启动超时/);
  await fs.writeFile(path.join(f.packageRoot, 'runtime/server/index.mjs'), normalRuntime);
  const service = await f.start(); assert.equal((await request(service.url, '/')).status, 200);
});
test('stop when not running is read-only and does not create a new data directory', { timeout: 10_000 }, async t => {
  const f = await fixture(t), stopped = await f.start({ args: ['--stop'] });
  assert.equal(stopped.reused, false); assert.equal(stopped.stopped, true);
  await assert.rejects(fs.stat(f.dataRoot), { code: 'ENOENT' });
});
test('stop during startup cancels readiness, exits cleanly and allows the next launch', { timeout: 10_000 }, async t => {
  const slowRuntime = `
import fs from 'node:fs';
fs.appendFileSync('starts.log', 'started\\n');
const timer = setTimeout(() => {}, 5000);
process.on('disconnect', () => { clearTimeout(timer); process.exit(0); });
`;
  const f = await fixture(t, slowRuntime);
  const starting = f.start();
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fs.stat(path.join(f.dataRoot, 'starts.log')).catch(() => null)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const stopped = await f.start({ args: ['--stop'] });
  const startup = await starting;
  assert.equal(stopped.stopped, true); assert.equal(startup.stopped, true);
  assert.equal((await startup.done).exitCode, 0);
  assert.equal(f.opened.length, 0);
  await fs.writeFile(path.join(f.packageRoot, 'runtime/server/index.mjs'), normalRuntime);
  const restarted = await f.start(); assert.equal(restarted.reused, false);
});
test('open while stopping is rejected and cannot overlap the old backend', { timeout: 10_000 }, async t => {
  const runtime = normalRuntime.replace("server.closeAllConnections(); server.close(() => process.exit(0));", "setTimeout(() => { server.closeAllConnections(); server.close(() => process.exit(0)); }, 150);");
  const f = await fixture(t, runtime), service = await f.start();
  const stopping = service.stop();
  await assert.rejects(f.start(), /未能启动|正在停止/);
  await stopping;
  assert.equal((await fs.readFile(path.join(f.dataRoot, 'starts.log'), 'utf8')).trim().split('\n').length, 1);
  assert.equal((await service.done).exitCode, 0);
});
test('failed process termination reports a stop error and retains ownership until the child actually exits', { timeout: 10_000 }, async t => {
  const runtime = normalRuntime.replace("server.closeAllConnections(); server.close(() => process.exit(0));", "/* Fixture deliberately ignores disconnect. */");
  const f = await fixture(t, runtime);
  let terminate;
  const service = await f.start({ stopTimeoutMs: 50, spawnChild(...args) {
    const child = spawn(...args); terminate = child.kill.bind(child); child.kill = () => { throw new Error('fixture termination denied'); }; return child;
  } });
  try {
    await assert.rejects(f.start({ args: ['--stop'] }), /停止失败/);
    await assert.rejects(f.start(), /未能启动|正在停止/);
    assert.equal((await fs.readFile(path.join(f.dataRoot, 'starts.log'), 'utf8')).trim().split('\n').length, 1);
  } finally { terminate('SIGKILL'); await service.done; }
  const restarted = await f.start(); assert.equal(restarted.reused, false);
});
test('packaged CLI starts when invoked through a symlinked parent directory', { timeout: 10_000 }, async t => {
  if (process.platform === 'win32') return t.skip('symlink creation requires host privileges on Windows');
  const f = await fixture(t);
  const scripts = path.dirname(fileURLToPath(new URL('../scripts/windows-service-launcher.mjs', import.meta.url)));
  await fs.copyFile(path.join(scripts, 'windows-service-launcher.mjs'), path.join(f.packageRoot, 'launcher.mjs'));
  await fs.copyFile(path.join(scripts, 'windows-service-paths.mjs'), path.join(f.packageRoot, 'windows-service-paths.mjs'));
  await fs.copyFile(path.join(scripts, '../electron/desktop-data.cjs'), path.join(f.packageRoot, 'desktop-data.cjs'));
  await fs.copyFile(path.join(scripts, 'desktop-data-recovery.mjs'), path.join(f.packageRoot, 'desktop-data-recovery.mjs'));
  const alias = path.join(f.root, 'package-alias'); await fs.symlink(f.packageRoot, alias, 'dir');
  const child = spawn(process.execPath, [path.join(alias, 'launcher.mjs')], { env: f.options.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  t.after(async () => { child.kill(); await exit; });
  let output = '', errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`CLI readiness timeout: ${errors}`)), 3000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`CLI exited before ready: ${code}; ${errors}`)); });
    child.stdout.on('data', chunk => { output += chunk; const ready = /WHALEOPS_SERVICE_READY (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output); if (ready) { clearTimeout(timer); resolve(ready[1]); } });
  });
  assert.equal((await request(url, '/')).status, 200);
  await f.start({ args: ['--stop'] });
  assert.equal((await exit).code, 0);
});
