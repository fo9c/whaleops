import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nextRecognitionPercent,
  recognitionDisplayStage,
  recognitionTimeBudget,
  recordTimingSample,
  SHOT_RECOGNITION_STEPS,
  validTimingSamples,
} from '../src/shot-recognition-progress.js';

test('friendly stages group actual recognition events without adding work', () => {
  assert.equal(SHOT_RECOGNITION_STEPS.length, 3);
  assert.deepEqual(['scanning', 'keyframes', 'transcribing', 'analyzing', 'synthesizing'].map(recognitionDisplayStage), ['local', 'local', 'speech', 'analysis', 'analysis']);
  for (const stage of ['', 'idle', 'failed', 'completed', 'unknown']) assert.equal(recognitionDisplayStage(stage), '');
});

test('time estimates use a workload baseline until real successful timing samples exist', () => {
  const initial = recognitionTimeBudget({ duration: 30, providerCalls: 3 });
  assert.deepEqual(initial, { baselineMs: 85500, expectedMs: 85500, sampleCount: 0 });
  assert.ok(recognitionTimeBudget({ duration: 60, providerCalls: 3 }).expectedMs > initial.expectedMs);
  assert.ok(recognitionTimeBudget({ duration: 30, providerCalls: 5 }).expectedMs > initial.expectedMs);
  assert.equal(recognitionTimeBudget({}, [.5, 1.5]).expectedMs, 45000);
  assert.equal(recognitionTimeBudget({}, [.5, .5]).expectedMs, 22500);
  assert.equal(recognitionTimeBudget({ duration: NaN, providerCalls: NaN }).expectedMs, 45000);
  assert.ok(recognitionTimeBudget({ duration: -100, providerCalls: -5 }, [.2]).expectedMs >= 10000);
});

test('anonymous timing sample history is bounded and rejects invalid storage', () => {
  assert.deepEqual(validTimingSamples(null), []);
  assert.deepEqual(validTimingSamples({ elapsed: 1 }), []);
  assert.deepEqual(validTimingSamples([NaN, Infinity, '1', null, -.5, .1, .2, 1, 5, 6]), [.2, 1, 5]);
  assert.equal(validTimingSamples(Array(12).fill(1)).length, 8);
  assert.deepEqual(recordTimingSample([1], 0, 100), [1]);
  assert.deepEqual(recordTimingSample([1], 100, 0), [1]);
  assert.deepEqual(recordTimingSample([1], Infinity, 100), [1]);
  assert.deepEqual(recordTimingSample([1], 1, 100), [1, .2]);
  assert.deepEqual(recordTimingSample([1], 10000, 100), [1, 5]);
  assert.deepEqual(recordTimingSample([1], 150, 100), [1, 1.5]);
  assert.equal(recordTimingSample(Array(8).fill(1), 150, 100).length, 8);
});

test('estimated percent is monotonic, gradual, and never completes a running task', () => {
  let previous = 0;
  const expectedMs = 60000;
  for (let elapsedMs = 250; elapsedMs <= 600000; elapsedMs += 250) {
    const stage = elapsedMs < 5000 ? 'scanning' : elapsedMs < 10000 ? 'keyframes' : elapsedMs < 20000 ? 'transcribing' : elapsedMs < 60000 ? 'analyzing' : 'synthesizing';
    const percent = nextRecognitionPercent({ elapsedMs, expectedMs, stage, stageProgress: 100, previous, deltaMs: 250 });
    assert.ok(Number.isFinite(percent));
    assert.ok(percent >= previous, 'stage transitions cannot move backwards');
    assert.ok(percent - previous <= 2.00001, 'each 250ms step is smoothed');
    assert.ok(percent < 100 && percent <= 98, 'waiting remains an estimate below completion');
    previous = percent;
  }
  assert.ok(previous > 97);
});

test('progress slows above 90 percent and local stage percentages remain capped', () => {
  const estimate = elapsedMs => nextRecognitionPercent({ elapsedMs, expectedMs: 60000, stage: 'analyzing', previous: 0, deltaMs: 60000 });
  assert.equal(estimate(60000), 90);
  assert.ok(estimate(75000) - estimate(60000) < estimate(30000) - estimate(15000));
  assert.ok(estimate(120000) - estimate(105000) < estimate(75000) - estimate(60000), 'tail continually slows while waiting');
  for (const stage of ['scanning', 'keyframes', 'transcribing']) {
    const percent = nextRecognitionPercent({ elapsedMs: 600000, expectedMs: 60000, stage, stageProgress: 100, previous: 0, deltaMs: 60000 });
    assert.equal(percent, stage === 'transcribing' ? 42 : 24);
  }
  assert.equal(nextRecognitionPercent({ stage: 'unknown', previous: 55 }), 55);
  assert.equal(nextRecognitionPercent({ stage: 'analyzing', previous: 70, elapsedMs: 0, deltaMs: 0 }), 70);
  assert.ok(Number.isFinite(nextRecognitionPercent({ stage: 'analyzing', elapsedMs: NaN, expectedMs: NaN, previous: NaN, deltaMs: NaN })));
});
