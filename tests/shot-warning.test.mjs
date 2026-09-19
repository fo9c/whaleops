import test from 'node:test';
import assert from 'node:assert/strict';
import { readableShotWarning } from '../src/shot-warning.js';

test('no words provider warning is readable in old and new records', () => {
  for (const value of ['ASR_RESPONSE_HAVE_NO_WORDS', '语音证据不可用：ASR_RESPONSE_HAVE_NO_WORDS']) {
    assert.equal(readableShotWarning(value), '未识别到可转写的人声语音，本次未提取到口播文案');
  }
  assert.equal(readableShotWarning('网络请求失败'), '网络请求失败');
  assert.equal(readableShotWarning(null), '');
});
