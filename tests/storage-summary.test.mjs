import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { storageSummary } from '../server/storage-summary.mjs';

test('storage inventory classifies actual bytes, preserves files, skips symlinks', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jingyu-storage-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const assets = path.join(root, 'assets');
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, 'video.mp4'), '12345');
  await fs.writeFile(path.join(root, 'db.sqlite'), '123');
  await fs.writeFile(path.join(root, 'db.sqlite-wal'), '12');
  await fs.writeFile(path.join(root, 'config'), '1234');
  await fs.symlink(root, path.join(root, 'loop'));
  const result = await storageSummary({ dataDirectory: root, databasePath: path.join(root, 'db.sqlite'), assetsDirectory: assets });
  assert.deepEqual(result.categories, { database: 5, media: 5, other: 4 });
  assert.equal(result.totalBytes, 14);
  assert.equal(result.fileCount, 4);
  assert.equal(result.skipped, 1);
  assert.equal(await fs.readFile(path.join(assets, 'video.mp4'), 'utf8'), '12345');
});
