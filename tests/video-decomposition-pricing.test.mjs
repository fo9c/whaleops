import test from 'node:test';
import assert from 'node:assert/strict';
import { videoDecompositionPrice } from '../shared/video-decomposition-pricing.mjs';
import { calculateCreditCost } from '../server/credit-pricing.mjs';
test('decomposition duration tiers match backend charges', () => {
  for (const [duration, points] of [[.1,20],[13,20],[30,20],[30.01,22],[45,22],[60,22],[60.01,24],[120,26],[180,30],[360,42],[3600,258]]) {
    assert.equal(videoDecompositionPrice(duration).points, points);
    assert.equal(calculateCreditCost('workflow.video.prompt.decompose', {duration}).points, points);
  }
  for (const duration of [0,-1,NaN,Infinity,3601,undefined]) assert.throws(() => videoDecompositionPrice(duration));
});
