export const VIDEO_DECOMPOSITION_PRICING_VERSION = 'video-decompose-20-plus-2-per-30s-v1';
export function videoDecompositionPrice(duration) {
  const seconds = Number(duration);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) throw new Error('视频拆解计费需要有效的原视频时长（0–3600 秒）');
  const extraUnits = Math.ceil(Math.max(seconds - 30, 0) / 30);
  const points = 20 + extraUnits * 2;
  return { points, seconds, extraUnits, pointsPerYuan: 10, pricingVersion: VIDEO_DECOMPOSITION_PRICING_VERSION, explanation: `视频提示词拆解 · ${seconds} 秒 · 30 秒内 20 积分，超出每 30 秒加 2 积分 · 共 ${points} 积分` };
}
