import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('successful recognition and save retry both enter persisted history detail', () => {
  const source = fs.readFileSync(new URL('../src/ShotTimelineWorkspace.jsx', import.meta.url), 'utf8');
  const completion = source.slice(source.indexOf('// Use the exact persisted detail payload'), source.indexOf('notify?.(`已识别'));
  assert.match(completion, /apiRequest\(`/);
  assert.match(completion, /if \(!saved\.record\) throw/);
  assert.match(completion, /setHistoryRecord\(saved\.record\)/);
  assert.match(completion, /recognitionProgress\.complete\(\)/);
  const retry = source.slice(source.indexOf('const retrySave ='), source.indexOf('notify?.("识别结果已保存'));
  assert.match(retry, /setHistoryRecord\(data\.record\)/);
  assert.doesNotMatch(retry, /if \(historyRecord\?\.id === id\) setHistoryRecord/);
});
