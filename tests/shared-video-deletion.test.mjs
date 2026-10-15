import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

test('member deletes visible foreign video records but cannot edit them', async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-video-delete-'));
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  const app = await import('../server/app.mjs');
  const store = await import('../server/store.mjs');
  const server = http.createServer(app.handleApi);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const device = { ...DESKTOP_ORIGIN_HEADERS, 'user-agent': 'Mozilla/5.0 Electron/44.0.0', 'x-auth-transport': 'header', 'x-device-id': 'shared-delete-test' };
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { ...device, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'jingyu123' }) });
    assert.equal(login.status, 200);
    const headers = { ...device, 'x-session-token': (await login.json()).sessionToken, 'content-type': 'application/json' };
    const id = crypto.randomUUID();
    store.createLongVideoProject({ id, ownerUserId: 'admin', record: { workflowType: 'one-click-remake-turbo', title: 'test' } });
    const detail = await fetch(base + '/api/long-video/projects/' + id, { headers });
    const { project } = await detail.json();
    assert.equal(project.viewerReadOnly, true);
    assert.equal(project.viewerCanDelete, true);
    const edit = await fetch(base + '/api/long-video/projects/' + id, { method: 'PUT', headers, body: '{}' });
    assert.ok([403,404].includes(edit.status));
    const routes = ['/api/long-video/projects/' + id];
    for (const ownerUserId of ['admin', 'legacy-owner']) {
      const assetRunId = crypto.randomUUID();
      store.saveVideoRun({ id: assetRunId, ownerUserId, prompt: 'shared video asset', model: 'test', mode: 'text-to-video', region: 'cn', taskId: assetRunId, taskStatus: 'SUCCEEDED', videoUrl: 'https://example.com/test.mp4', createEndpoint: '', queryEndpoint: '' });
      const asset = store.listAssets('video').find(item => item.sourceRunId === assetRunId);
      assert.ok(asset, 'completed video has an asset');
      routes.push('/api/assets/' + asset.id);
    }
    const digitalId = crypto.randomUUID();
    store.createDigitalHumanRecord({ id: digitalId, ownerUserId: 'admin', record: { title: 'test' } });
    routes.push('/api/digital-human-records/' + digitalId);
    const videoId = crypto.randomUUID();
    store.saveVideoRun({ id: videoId, ownerUserId: 'admin', model: 'test', mode: 'text-to-video', region: 'cn', taskId: videoId, taskStatus: 'FAILED', createEndpoint: '', queryEndpoint: '' });
    routes.push('/api/video-runs/' + videoId);
    const collector = store.saveCollectorRecord({ ownerUserId: 'admin', platform: 'douyin', contentId: 'test-delete', sourceUrl: 'https://example.com', canonicalUrl: 'https://example.com', result: {} });
    routes.push('/api/collector/records/' + collector.id);
    const audioRunId = crypto.randomUUID();
    const audioFile = `${audioRunId}.mp4`;
    const audioBytes = Buffer.from('shared breakdown source');
    fs.writeFileSync(path.join(store.storageInfo.audioInputsDirectory, audioFile), audioBytes);
    store.saveAudioTranscriptionRun({
      id: audioRunId,
      ownerUserId: 'admin',
      providerKey: 'test',
      model: 'test-asr',
      mode: 'file-transcription',
      taskStatus: 'completed',
      sourceName: 'test.mp4',
      sourceMimeType: 'video/mp4',
      sourceByteSize: audioBytes.length,
      sourceLocalFile: audioFile,
    });
    const breakdown = store.saveVideoBreakdownRecord({ ownerUserId: 'admin', stableKey: 'shared-delete', sourceName: 'test.mp4', asrRunId: audioRunId });
    const sharedMedia = await fetch(base + `/api/audio-transcription-runs/${audioRunId}/media`, { headers });
    assert.equal(sharedMedia.status, 200);
    assert.deepEqual(Buffer.from(await sharedMedia.arrayBuffer()), audioBytes);

    const privateAudioId = crypto.randomUUID();
    store.saveAudioTranscriptionRun({
      id: privateAudioId,
      ownerUserId: 'admin',
      providerKey: 'test',
      model: 'test-asr',
      mode: 'file-transcription',
      taskStatus: 'completed',
      sourceName: 'private.mp4',
    });
    assert.equal((await fetch(base + `/api/audio-transcription-runs/${privateAudioId}/media`, { headers })).status, 403);
    routes.push('/api/video-breakdown/records/' + breakdown.id);
    for (const route of routes) {
      const unauthenticated = await fetch(base + route, { method: 'DELETE' });
      assert.equal(unauthenticated.status, 401);
      const response = await fetch(base + route, { method: 'DELETE', headers });
      assert.equal(response.status, 200, route + ': ' + await response.text());
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await app.closeApiResources();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
