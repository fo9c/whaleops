import test from "node:test";
import assert from "node:assert/strict";
import { selectSmartAudioModel, SHORT_AUDIO_MODEL, LONG_AUDIO_MODEL, isSmartAudioModel } from "../shared/audio-recognition-mode.mjs";

test("smart audio always uses timestamped file transcription regardless of size or duration", () => {
  assert.equal(selectSmartAudioModel({ byteSize: 10 * 1024 * 1024, durationMs: 300000 }), LONG_AUDIO_MODEL);
  assert.equal(selectSmartAudioModel({ byteSize: 10 * 1024 * 1024 + 1, durationMs: 1000 }), LONG_AUDIO_MODEL);
  assert.equal(selectSmartAudioModel({ byteSize: 100, durationMs: 300001 }), LONG_AUDIO_MODEL);
  assert.equal(selectSmartAudioModel({ byteSize: 100, durationMs: 1000 }), LONG_AUDIO_MODEL);
  assert.equal(selectSmartAudioModel(), LONG_AUDIO_MODEL);
});
test("provider limits determine routing and complex mode is excluded", () => {
  assert.equal(selectSmartAudioModel({ byteSize: 101, shortModel: { maxBytes: 100, maxDurationSeconds: 5 } }), LONG_AUDIO_MODEL);
  assert.equal(isSmartAudioModel("qwen-audio-3.0-asr-flash"), false);
  assert.equal(isSmartAudioModel(LONG_AUDIO_MODEL), true);
});
