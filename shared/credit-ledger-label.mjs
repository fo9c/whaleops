const LABELS = {
  'model.text.generate': '文字生成',
  'model.audio.transcribe': '音频转文字',
  'model.audio.realtime.start': '实时听写',
  'model.image.generate': '图像生成',
  'model.image.decompose': '图像提示词拆解',
  'model.video.generate': '视频生成',
  'workflow.video.prompt.decompose': '视频提示词拆解',
  'workflow.one-click-remake': '一键做同款',
  'workflow.digital-human': '数字人口播',
  'model.text.video_replacement_analyze': '视频内容替换',
  'model.text.one_click_remake_analyze': '一键做同款',
  'model.text.one_click_remake_revise': '一键做同款',
};

// Presentation only: never expose raw billing explanations or alter the ledger.
export function creditLedgerLabel(entry) {
  const meta = entry.metadata || {};
  if (meta.source === 'credit_code_deduction') return '扣减码兑换 · 积分扣回';
  if (entry.entryType === 'refund') return '调用退款 · 积分退回';
  if (entry.entryType === 'adjustment' || entry.entryType === 'adjust') return '工作台积分调整';
  if (entry.delta >= 0) {
    if (meta.codeHint || entry.description === '兑换激活码') return '激活码兑换到账';
    if (meta.source === 'initial_balance') return '工作台初始积分';
    return '工作台积分调整';
  }
  const legacyAction = String(entry.description || '').split(' · ')[0];
  const label = LABELS[meta.ruleKey] || LABELS[meta.action] || LABELS[legacyAction];
  return label ? `调用了${label}` : entry.entryType === 'consume' ? '功能使用扣费' : '工作台积分调整';
}
