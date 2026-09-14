import test from 'node:test';
import assert from 'node:assert/strict';
import { videoRecreationMode } from '../src/video-recreation-mode.js';
test('business tasks restore reference mode rather than an unsupported selector value', () => {
  for (const mode of ['one-click-remake', 'replacement', 'text', 'unknown']) {
    assert.equal(videoRecreationMode({ mode, inputMedia: [{ type: 'reference_image' }] }), 'reference');
  }
});
test('native intent and frame/document types are preserved', () => {
  for (const mode of ['first', 'first-last', 'reference', 'edit', 'extend', 'document', 'text']) assert.equal(videoRecreationMode({ mode }), mode);
  assert.equal(videoRecreationMode({ inputMedia: [{type:'first_frame'}, {type:'last_frame'}] }), 'first-last');
  assert.equal(videoRecreationMode({ inputMedia: [{type:'file'}] }), 'document');
});
