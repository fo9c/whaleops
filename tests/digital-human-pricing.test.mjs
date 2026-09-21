import test from 'node:test';
import assert from 'node:assert/strict';
import { digitalHumanPrice } from '../shared/digital-human-pricing.mjs';
test('digital human base ten plus quality rate and rounded-up seconds', () => {
  for (const [seconds, prices] of [[5,[35,60,85]],[10,[60,110,160]],[13.9,[80,150,220]],[30,[160,310,460]]]) {
    ['480P','720P','1080P'].forEach((quality,index) => assert.equal(digitalHumanPrice(seconds,quality),prices[index]));
  }
});
