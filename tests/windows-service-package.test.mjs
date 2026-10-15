import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NODE_RUNTIME, inventory, assertInventory, assertChecksum, sourceInventory, scanPayload, writeServiceManifest, verifyServicePackage } from '../scripts/windows-service-package.mjs';

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'whaleops-package-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'source');
  const payload = path.join(directory, 'payload');
  const write = async (relative, value, base = payload) => { await fs.mkdir(path.dirname(path.join(base, relative)), { recursive: true }); await fs.writeFile(path.join(base, relative), value); };
  await write('package.json', '{"name":"fixture"}', root);
  await write('package-lock.json', '{}', root);
  await write('src/App.jsx', 'export default function App() {}', root);
  await write('server/index.mjs', 'export {};', root);
  for (const relative of ['web/index.html', 'runtime/server/index.mjs', 'browser/chrome.exe', 'node.exe', 'launcher.mjs', 'windows-service-paths.mjs', 'desktop-data.cjs', 'desktop-data-recovery.mjs']) await write(relative, relative.endsWith('.mjs') ? 'export {};' : 'fixture');
  const packages = ['puppeteer-core', 'ws', '@puppeteer/browsers'].map(name => ({ name, version: '1.0.0', path: `node_modules/${name}` }));
  for (const pkg of packages) await write(`runtime/${pkg.path}/package.json`, JSON.stringify({ name: pkg.name, version: pkg.version, ...(pkg.name === 'puppeteer-core' ? { dependencies: { '@puppeteer/browsers': '1.0.0' } } : {}) }));
  await write('runtime/runtime-manifest.json', JSON.stringify({ target: 'win32-x64', bundledBrowser: true, packages }));
  return { directory, root, payload, write };
}

test('runtime version and both archive/executable hashes are fixed to reviewed official metadata', () => {
  assert.equal(NODE_RUNTIME.version, '22.23.2');
  assert.match(NODE_RUNTIME.checksumsUrl, /^https:\/\/nodejs\.org\/download\/release\/v22\.23\.2\/SHASUMS256.txt$/);
  assert.match(NODE_RUNTIME.archiveSha256, /^[0-9a-f]{64}$/);
  assert.match(NODE_RUNTIME.executableSha256, /^[0-9a-f]{64}$/);
});
test('checksum rejects a damaged cache and leaves its bytes intact', async t => {
  const { payload } = await fixture(t);
  const file = path.join(payload, 'node.exe');
  const original = await fs.readFile(file);
  await assert.rejects(assertChecksum(file, NODE_RUNTIME.executableSha256), /SHA-256 mismatch/);
  assert.deepEqual(await fs.readFile(file), original);
});
test('inventory rejects symlinks before following external content', async t => {
  const { payload, directory } = await fixture(t);
  await fs.symlink(directory, path.join(payload, 'redirect'));
  await assert.rejects(inventory(payload), /Symlink/);
});
test('minimal API dependency closure is accepted and a dev package is rejected', async t => {
  const { payload, write } = await fixture(t);
  await scanPayload(payload, await inventory(payload));
  const runtime = JSON.parse(await fs.readFile(path.join(payload, 'runtime/runtime-manifest.json'), 'utf8'));
  runtime.packages.push({ name: 'vite', version: '1.0.0', path: 'node_modules/vite' });
  await write('runtime/node_modules/vite/package.json', '{"name":"vite","version":"1.0.0"}');
  await write('runtime/runtime-manifest.json', JSON.stringify(runtime));
  await assert.rejects(scanPayload(payload, await inventory(payload)), /outside the API dependency closure/);
});
test('required runtime dependencies must be present', async t => {
  const { payload, write } = await fixture(t);
  await write('runtime/node_modules/ws/package.json', '{"name":"ws","version":"1.0.0","dependencies":{"missing-package":"1"}}');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Missing runtime dependency/);
});
test('unlisted modules, private keys and customer databases cannot enter a payload', async t => {
  const { payload, write } = await fixture(t);
  await write('runtime/node_modules/extra/index.js', 'export {};');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Undeclared runtime package/);
  await fs.rm(path.join(payload, 'runtime/node_modules/extra'), { recursive: true });
  await write('runtime/server/key.txt', '-----BEGIN PRIVATE KEY-----\nfixture');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Private credential/);
  await fs.rm(path.join(payload, 'runtime/server/key.txt'));
  await write('runtime/server/provider-seed.json', '{}');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Sensitive/);
  await fs.rm(path.join(payload, 'runtime/server/provider-seed.json'));
  await write('runtime/server/credentials.json', '{}');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Sensitive/);
  await fs.rm(path.join(payload, 'runtime/server/credentials.json'));
  await write('runtime/customer.db', 'fixture');
  await assert.rejects(scanPayload(payload, await inventory(payload)), /Sensitive/);
});
test('launcher imports must be explicitly shipped', async t => {
  const { payload, write } = await fixture(t);
  await write('launcher.mjs', "import './not-shipped.mjs';");
  // Static side-effect imports are subject to the same allowlist as from imports.
  await assert.rejects(scanPayload(payload, await inventory(payload)), /allowlist/);
});
test('manifest refuses source drift during preparation', async t => {
  const { root, payload, write } = await fixture(t);
  const sourceFiles = await sourceInventory(root);
  await write('src/App.jsx', 'export default function Changed() {}', root);
  await assert.rejects(writeServiceManifest(payload, root, { sourceFiles }), /Source changed/);
});
test('reuse verifier refuses modified launcher and added unexpected files before runtime use', async t => {
  const { root, payload, write } = await fixture(t);
  await writeServiceManifest(payload, root, { browser: {} });
  await write('launcher.mjs', 'export const changed = true;');
  await assert.rejects(verifyServicePackage(payload, root), /checksum differs for launcher/);
  await write('launcher.mjs', 'export {};');
  await write('unexpected.txt', 'unexpected');
  await assert.rejects(verifyServicePackage(payload, root), /file list differs/);
});
test('reuse verifier refuses current-source changes rather than mixing current launcher into older runtime', async t => {
  const { root, payload, write } = await fixture(t);
  await writeServiceManifest(payload, root, { browser: {} });
  await write('server/index.mjs', 'export const changed = true;', root);
  await assert.rejects(verifyServicePackage(payload, root), /Package source provenance/);
});
test('file lists and byte digests both participate in equality', () => {
  const files = { 'a.js': { size: 1, sha256: 'a' } };
  assert.doesNotThrow(() => assertInventory(files, files, 'fixture'));
  assert.throws(() => assertInventory(files, {}, 'fixture'), /file list/);
  assert.throws(() => assertInventory(files, { 'a.js': { size: 1, sha256: 'b' } }, 'fixture'), /checksum/);
});
