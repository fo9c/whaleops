export const REMAKE_PRICING_VERSION = 'remake-10-per-second-plus-20-v1';
export function remakePrice(duration) {
  const value = Number(duration);
  if (!Number.isFinite(value) || value <= 0 || value > 30) throw new Error('同款计费时长须为 0–30 秒之间的有效时长');
  const seconds = Math.ceil(value);
  return { seconds, points: Math.ceil((seconds * 10 + 20) / 5) * 5, basePoints: 20, pointsPerYuan: 10 };
}
