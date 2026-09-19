import test from 'node:test';
import assert from 'node:assert/strict';
import { audioTranscriptionPrice } from '../shared/audio-credit-pricing.mjs';
import { calculateCreditCost } from '../server/credit-pricing.mjs';

test('audio preview and settlement share additive base fee, linear rate and upward tenth rounding', () => {
  for (const [ms, expected] of [[0,5],[60_000,5.5],[120_000,6],[120_001,6.1],[132_000,6.1],[300_000,7.5],[600_000,10],[1_800_000,20],[3_600_000,35],[381_733.2,8.2]]) {
    for (const model of ['qwen3-asr-flash','qwen-audio-3.0-asr-flash-filetrans','qwen-audio-3.0-asr-flash']) {
      const details = { durationMs: ms, model };
      assert.equal(audioTranscriptionPrice(details).points, expected);
      assert.equal(calculateCreditCost('model.audio.transcribe', details).points, expected);
    }
  }
  assert.equal(audioTranscriptionPrice({sourceDurationMs: 300_000}).points, 7.5);
  assert.equal(audioTranscriptionPrice({durationMs: NaN}).points, 5);
  assert.equal(calculateCreditCost('model.audio.realtime.start', {durationMs: 600_000}).points, 1);
});
