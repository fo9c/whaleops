import test from "node:test";
import assert from "node:assert/strict";
import { alignTranscriptToShots, detectShotBoundaries, formatShotTimeline, limitShotBoundaries, representativeFrameTime, selectTimelineAsrModel, shotAnalysisCallCount, shotScanRate } from "../src/shot-timeline.js";

test("uses dense sampling for short video and adaptive sampling for long video", () => {
  assert.equal(shotScanRate(30), 8);
  assert.equal(shotScanRate(180), 4);
  assert.equal(shotScanRate(600), 2);
});

test("prefers a video-capable timestamped Filetrans model", () => {
  const selected = selectTimelineAsrModel([
    { id: "qwen3-asr-flash", transport: "bailian-qwen3-sync", supportsVideo: true },
    { id: "qwen3-asr-flash-filetrans", transport: "bailian-filetrans", supportsVideo: false },
    { id: "qwen-audio-3.0-asr-flash-filetrans", transport: "bailian-filetrans", supportsVideo: true },
  ]);
  assert.equal(selected.id, "qwen-audio-3.0-asr-flash-filetrans");
});

test("detects local visual peaks without inventing evenly spaced cuts", () => {
  const samples = Array.from({ length: 81 }, (_, index) => ({ time: index / 4, difference: .012 + (index % 3) * .002 }));
  samples[20].difference = .31;
  samples[48].difference = .27;
  assert.deepEqual(detectShotBoundaries(samples, 20), [0, 5, 12, 20]);
});

test("aligns timestamped speech with overlapping shot intervals", () => {
  const shots = alignTranscriptToShots([0, 2, 5], [
    { start: .4, end: 1.8, text: "第一句" },
    { start: 1.9, end: 3.2, text: "跨镜句" },
    { start: 3.4, end: 4.7, text: "第三句" },
  ]);
  assert.equal(shots[0].text, "第一句跨镜句");
  assert.equal(shots[1].text, "跨镜句第三句");
  assert.match(formatShotTimeline(shots), /00:02\.000 --> 00:05\.000/);
});

test("selects a stable representative time inside each real shot", () => {
  assert.equal(representativeFrameTime(2, 6, 10), 4);
  assert.equal(representativeFrameTime(9.96, 10, 10), 9.98);
});

test("caps excessive cuts by keeping the strongest visual boundaries", () => {
  const boundaries = [0, 1, 2, 3, 4, 5];
  const samples = boundaries.map((time, index) => ({ time, difference: index === 2 ? .4 : index === 4 ? .3 : .1 }));
  assert.deepEqual(limitShotBoundaries(boundaries, samples, 3), [0, 2, 4, 5]);
});

test("batches ten representative frames per visual call plus one synthesis call", () => {
  assert.equal(shotAnalysisCallCount(0), 0);
  assert.equal(shotAnalysisCallCount(1), 2);
  assert.equal(shotAnalysisCallCount(10), 2);
  assert.equal(shotAnalysisCallCount(16), 3);
});
