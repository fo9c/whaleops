import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createShotHistoryStore } from '../server/shot-history-store.mjs';

test('deletion enforces ownership, retains media and cannot resurrect via upload', async () => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-delete-'));
  const store = createShotHistoryStore({ dataDirectory });
  try {
    const id = crypto.randomUUID();
    const media = { localFile: 'sample.mp4', mimeType: 'video/mp4', byteSize: 4 };
    fs.writeFileSync(path.join(store.directory, media.localFile), 'test');
    const input = { id, ownerUserId: 'owner', source: { name: 'sample', duration: 15, width: 640, height: 480 }, media };
    await store.archiveSource(input);
    assert.throws(() => store.remove(id, 'other'), { statusCode: 403 });
    assert.equal(store.list().length, 1);
    const archived = store.get(id);
    store.remove(id, 'owner');
    assert.deepEqual(store.get(id), archived, 'ID lookup remains available for parent archives');
    assert.equal(store.list().length, 0);
    assert.ok(fs.existsSync(path.join(store.directory, media.localFile)));
    await assert.rejects(store.archiveSource(input), { statusCode: 410 });
  } finally {
    store.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
