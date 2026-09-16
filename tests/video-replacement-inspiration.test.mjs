import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  publicVideoReplacementInspirations,
  publishVideoReplacementInspirations,
  readVideoReplacementInspirations,
  videoReplacementInspirationDirectory,
} from '../server/video-replacement-inspiration.mjs';

test('replacement inspiration owns private copies independent from production records', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-replacement-inspiration-'));
  try {
    const fixtures = {};
    for (const type of ['product', 'scene']) {
      fixtures[type] = {};
      for (const [role, extension] of [['source', 'mp4'], ['target', 'png'], ['result', 'mp4']]) {
        const file = path.join(directory, `${type}-${role}.${extension}`);
        fs.writeFileSync(file, `${type}-${role}-bytes`);
        fixtures[type][`${role}Path`] = file;
      }
      fixtures[type].title = `${type} title`;
      fixtures[type].origin = { videoRunId: `${type}-private-run` };
    }
    const published = publishVideoReplacementInspirations({ dataDirectory: directory, cases: fixtures });
    for (const example of Object.values(fixtures)) {
      fs.unlinkSync(example.sourcePath);
      fs.unlinkSync(example.targetPath);
      fs.unlinkSync(example.resultPath);
    }
    const restored = readVideoReplacementInspirations(directory);
    assert.equal(restored.id, published.id);
    const publicCases = publicVideoReplacementInspirations(restored);
    assert.deepEqual(publicCases.map(item => item.type), ['product', 'scene']);
    assert.ok(publicCases.every(item => item.sourceUrl.startsWith('/api/video-replacement/inspirations/')));
    assert.ok(publicCases.every(item => !('origin' in item)));
    const storedFiles = fs.readdirSync(videoReplacementInspirationDirectory(directory));
    assert.equal(storedFiles.filter(file => /\.(?:mp4|png)$/.test(file)).length, 6);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
