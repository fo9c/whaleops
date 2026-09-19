import test from 'node:test';
import assert from 'node:assert/strict';
import { creditLedgerLabel } from '../shared/credit-ledger-label.mjs';

test('friendly labels prioritize workflow and never render pricing internals', () => {
  const entry = { delta: -20, metadata: { action: 'model.video.generate', ruleKey: 'workflow.one-click-remake' }, description: 'model.video.generate · 积分向上取整' };
  const before = JSON.stringify(entry);
  assert.equal(creditLedgerLabel(entry), '调用了一键做同款');
  assert.equal(JSON.stringify(entry), before);
  assert.equal(creditLedgerLabel({ delta: -5, description: 'model.image.generate · 1 张' }), '调用了图像生成');
  assert.equal(creditLedgerLabel({ delta: -5, entryType: 'consume', description: 'unknown.api' }), '功能使用扣费');
  assert.equal(creditLedgerLabel({ delta: -5, entryType: 'adjustment' }), '工作台积分调整');
});
test('grant and refund labels describe the balance change', () => {
  assert.equal(creditLedgerLabel({ delta: 5, entryType: 'refund' }), '调用退款 · 积分退回');
  assert.equal(creditLedgerLabel({ delta: 5, metadata: { codeHint: '••••1234' } }), '激活码兑换到账');
  assert.equal(creditLedgerLabel({ delta: 5, metadata: { source: 'initial_balance' } }), '工作台初始积分');
});
