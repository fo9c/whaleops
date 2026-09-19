import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/DigitalHumanWorkspace.jsx', import.meta.url), 'utf8');
test('digital human submits native smart duration and preserves fixed duration', () => {
  assert.ok(source.includes('duration: record.settings.smartDuration ? -1 : String(record.settings.storyboardDuration)'));
  assert.ok(source.includes('smartDuration: Boolean(record.settings.smartDuration)'));
  assert.ok(source.includes('storyboardDuration: 10, smartDuration: false'));
});
test('smart duration reaches prompts, pricing and shared controls', () => {
  assert.ok(source.includes('不要指定固定秒数'));
  assert.ok(source.includes('duration: settings.smartDuration ? -1 : settings.storyboardDuration'));
  assert.ok(source.includes('disabled={settings.smartDuration}'));
  assert.ok(source.includes('video-duration-mode-switch'));
  assert.ok(source.includes('video-output-card video-popover-card'));
});
