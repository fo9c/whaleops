import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { consolidateCollectorProfiles, clearCollectorCache } from '../server/collector-profile.mjs';

test('consolidation preserves newest Douyin cookies, removes old profiles, leaves media intact', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-profile-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const root = path.join(data, 'collector-browser-sessions');
  for (const [id, platform, time] of [['a', 'douyin', 100], ['b', 'douyin', 200], ['b', 'xiaohongshu', 300]]) {
    const dir = path.join(root, id.repeat(32), platform, 'Default');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'Cookies'), id);
    fs.utimesSync(path.join(dir, 'Cookies'), time, time);
  }
  const media = path.join(data, 'keep.mp4'); fs.writeFileSync(media, 'media');
  const profile = consolidateCollectorProfiles(root);
  assert.equal(fs.readFileSync(path.join(profile, 'Default/Cookies'), 'utf8'), 'b');
  assert.deepEqual(fs.readdirSync(root), ['workspace']);
  fs.mkdirSync(path.join(profile, 'Default/Cache'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Default/Cache/cache'), 'cache');
  clearCollectorCache(profile);
  assert.equal(fs.existsSync(path.join(profile, 'Default/Cache')), false);
  assert.equal(fs.readFileSync(path.join(profile, 'Default/Cookies'), 'utf8'), 'b');
  assert.equal(fs.readFileSync(media, 'utf8'), 'media');
  assert.equal(consolidateCollectorProfiles(root), profile);
});

test('active legacy browser prevents destructive migration', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-profile-lock-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'a'.repeat(32), 'douyin');
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(`host-${process.pid}`, path.join(dir, 'SingletonLock'));
  assert.throws(() => consolidateCollectorProfiles(root), /关闭旧采集浏览器/);
  assert.equal(fs.existsSync(dir), true);
});
