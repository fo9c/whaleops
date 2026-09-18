import test from 'node:test';
import assert from 'node:assert/strict';
import { remakePrice } from '../server/remake-pricing.mjs';

test('remake pricing rounds seconds up before pricing in five-point increments', () => {
  for (const [duration, seconds, points] of [[10,10,120],[13.1,14,160],[13.9,14,160],[15,15,170],[21.9,22,240],[23.78,24,260],[30,30,320]]) {
    assert.deepEqual(remakePrice(duration), {seconds,points,basePoints:20,pointsPerYuan:10});
    assert.equal(points % 5, 0);
  }
  for (const duration of [0,-1,31,Infinity,NaN]) assert.throws(() => remakePrice(duration));
});
