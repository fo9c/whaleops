import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Exercise the actual browser merge without mounting the media workspace.
const source = readFileSync(new URL('../src/DataCollection.jsx', import.meta.url), 'utf8');
const mergeSource = source.slice(source.indexOf('function breakdownRecordKey('), source.indexOf('function normalizeKnowledgeEntry('));
const merge = new Function(`${mergeSource}; return mergeBreakdownThumbnails;`)();

test('shared histories keep distinct records for the same file across owners', () => {
  const records = ['admin', 'workspace-user', 'legacy'].map((ownerUserId, index) => ({
    id: `record-${index}`, ownerUserId, stableKey: 'same.mp4:100:123',
    transcript: `transcript-${index}`, segments: [],
  }));
  const result = merge(records, []);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(item => item.id), records.map(item => item.id));
  assert.deepEqual(result.map(item => item.transcript), records.map(item => item.transcript));
});

test('different records from one owner are not merged by source file', () => {
  const result = merge([
    { id: 'first', ownerUserId: 'admin', stableKey: 'same.mp4' },
    { id: 'second', ownerUserId: 'admin', stableKey: 'same.mp4' },
  ], []);
  assert.equal(result.length, 2);
});

test('local edits of one shared record retain its server owner and thumbnails', () => {
  const result = merge([
    { id: 'record', ownerUserId: 'old-user', ownerDisplayName: '原创建者', stableKey: 'source', updatedAt: '2026-09-18T01:00:00Z', segments: [{ id: 'shot', title: '旧标题' }] },
  ], [
    { id: 'record', ownerUserId: 'admin', stableKey: 'source', updatedAt: '2026-09-18T02:00:00Z', segments: [{ id: 'shot', title: '新标题', thumbnail: 'local-preview' }] },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].ownerUserId, 'old-user');
  assert.equal(result[0].ownerDisplayName, '原创建者');
  assert.equal(result[0].segments[0].title, '新标题');
  assert.equal(result[0].segments[0].thumbnail, 'local-preview');
});
