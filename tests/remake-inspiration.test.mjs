import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { publishRemakeInspiration, readRemakeInspiration, publicRemakeInspiration } from '../server/remake-inspiration.mjs';

test('inspiration copies are authenticated, independent and expose only the selected pair', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-remake-inspiration-'));
  const previousDirectory = process.env.YINGYAN_DATA_DIR, previousPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  process.env.YINGYAN_ADMIN_PASSWORD = 'inspiration-test-password';
  const { handleApi, closeApiResources } = await import('../server/app.mjs');
  const server = http.createServer(handleApi);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = globalThis.fetch;
  let externalCalls = 0;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith(`${base}/`)) { externalCalls++; throw new Error('External calls forbidden in inspiration tests'); }
    return originalFetch(url, options);
  };
  context.after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve)); await closeApiResources();
    fs.rmSync(directory, { recursive: true, force: true });
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previousDirectory;
    if (previousPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD; else process.env.YINGYAN_ADMIN_PASSWORD = previousPassword;
  });
  const device = { ...DESKTOP_ORIGIN_HEADERS, 'user-agent': 'Mozilla/5.0 Electron/44.0.0', 'x-auth-transport': 'header', 'x-device-id': 'inspiration-test' };
  const login = async input => {
    const response = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...device, 'content-type': 'application/json' }, body: JSON.stringify(input) });
    assert.equal(response.status, 200);
    const account = await response.json();
    return { ...device, 'content-type': 'application/json', 'x-session-token': account.sessionToken };
  };
  const adminHeaders = await login({ admin: true, password: 'inspiration-test-password' });
  const memberHeaders = await login({ password: 'jingyu123' });
  const request = (route, headers = memberHeaders) => fetch(`${base}${route}`, { headers });
  const route = '/api/one-click-remake/inspiration';
  assert.equal((await request(route, {})).status, 401);
  assert.deepEqual(await (await request(route)).json(), { inspiration: null });

  const sourcePath = path.join(directory, 'original.mp4'), resultPath = path.join(directory, 'result.mp4');
  fs.writeFileSync(sourcePath, 'original-video-bytes'); fs.writeFileSync(resultPath, 'generated-video-bytes');
  const example = publishRemakeInspiration({ dataDirectory: directory, sourcePath, resultPath, title: '测试案例', origin: { projectId: 'private-production', ownerUserId: 'admin' } });
  const privateRecord = await fetch(`${base}/api/long-video/projects`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ id: 'private-production', title: 'Private record', workflowType: 'one-click-remake-turbo' }) });
  assert.equal(privateRecord.status, 201);
  // Removing source fixtures models later record/asset deletion, not user data.
  fs.unlinkSync(sourcePath); fs.unlinkSync(resultPath);
  assert.equal(readRemakeInspiration(directory).id, example.id);
  const publicResult = await (await request(route)).json();
  assert.deepEqual(publicResult.inspiration, publicRemakeInspiration(example));
  assert.deepEqual(Object.keys(publicResult.inspiration).sort(), ['id', 'resultUrl', 'sourceUrl', 'title']);
  assert.equal(JSON.stringify(publicResult).includes('private-production'), false);
  const sharedProjects = (await (await request('/api/long-video/projects')).json()).projects;
  assert.equal(sharedProjects.length, 1, 'video project history is shared with the workspace account');
  assert.equal(sharedProjects[0].id, 'private-production');
  assert.equal(sharedProjects[0].viewerReadOnly, false);
  assert.equal((await request('/api/long-video/projects/private-production/media/source')).status, 404, 'a record without an archived source cannot advertise missing media');
  for (const [role, bytes] of [['source', 'original-video-bytes'], ['result', 'generated-video-bytes']]) {
    const mediaUrl = publicResult.inspiration[`${role}Url`];
    assert.equal((await request(mediaUrl, {})).status, 401);
    const media = await request(mediaUrl);
    assert.equal(media.status, 200); assert.equal(await media.text(), bytes);
    assert.equal(media.headers.get('content-type'), 'video/mp4');
    assert.match(media.headers.get('cache-control'), /private/);
    const part = await request(mediaUrl, { ...memberHeaders, range: 'bytes=2-6' });
    assert.equal(part.status, 206); assert.equal(await part.text(), bytes.slice(2, 7));
    assert.equal((await request(mediaUrl, { ...memberHeaders, range: 'bytes=9999-' })).status, 416);
  }
  assert.equal((await request(`${route}/unknown/source`)).status, 404);
  assert.equal((await request(`${route}/${example.id}/other`)).status, 404);
  assert.equal((await request(`${route}/${example.id}/%2e%2e%2fsource`)).status, 404);
  const manifestPath = path.join(directory, 'remake-inspiration/current.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, source: { localFile: '../original.mp4' } }));
  assert.equal(readRemakeInspiration(directory), null, 'invalid filenames cannot escape the archive');
  fs.writeFileSync(manifestPath, '{broken');
  assert.deepEqual(await (await request(route)).json(), { inspiration: null });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  fs.unlinkSync(path.join(directory, 'remake-inspiration', manifest.source.localFile));
  assert.equal(readRemakeInspiration(directory), null, 'missing bytes are not advertised as playable');
  assert.equal((await request(publicResult.inspiration.sourceUrl)).status, 404);
  fs.writeFileSync(sourcePath, 'next-source'); fs.writeFileSync(resultPath, 'next-result');
  const next = publishRemakeInspiration({ dataDirectory: directory, sourcePath, resultPath });
  assert.notEqual(next.id, example.id);
  assert.equal((await request(publicResult.inspiration.resultUrl)).status, 404, 'an old example URL cannot serve a new example');
  assert.equal(await (await request(next.result.mediaPath)).text(), 'next-result');
  assert.equal(externalCalls, 0, 'reading inspiration never calls a provider or downloads remote media');
});
