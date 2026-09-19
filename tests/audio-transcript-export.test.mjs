import test from "node:test";
import assert from "node:assert/strict";
import { audioTranscriptFile, timedAudioSegments } from "../shared/audio-transcript-export.mjs";
test("exports genuine millisecond timestamps as SRT including hour boundaries", () => {
  const run = { sourceName: "录音.mp3", segments: [{ start: 3599123, end: 3600456, text: "你好" }] };
  const file = audioTranscriptFile(run, "srt");
  assert.equal(file.filename, "录音.srt");
  assert.match(file.content, /00:59:59,123 --> 01:00:00,456\n你好/);
});
test("does not invent timing for plain text or missing boundaries", () => {
  const run = { transcriptText: "完整正文", segments: [{ start: null, end: 2000, text: "片段" }] };
  assert.equal(timedAudioSegments(run).length, 0);
  assert.match(audioTranscriptFile(run).content, /完整正文/);
  assert.throws(() => audioTranscriptFile(run, "srt"), /时间信息/);
});
