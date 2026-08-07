// Credits are expressed as RMB-equivalent points. One point currently equals
// one CNY; the rules are centralized here so pricing can be adjusted without
// touching individual tool workspaces.
const MICRO = 1_000_000;

export const CREDIT_SCALE = MICRO;
export const CREDIT_CURRENCY = "CNY";
export const CREDIT_POINTS_PER_YUAN = 1;

export const CREDIT_PRICING_RULES = Object.freeze({
  "model.text.generate": Object.freeze({
    basePoints: 0.1,
    description: "文本模型调用基准",
  }),
  "model.audio.transcribe": Object.freeze({
    basePoints: 0.1,
    perMinutePoints: 0.1,
    description: "音频/视频转写，按分钟计费并设最低值",
  }),
  "model.audio.realtime.start": Object.freeze({
    basePoints: 0.1,
    perMinutePoints: 0.1,
    description: "实时听写，结束时长按分钟计费",
  }),
  "model.image.generate": Object.freeze({
    basePoints: 1,
    qualityMultipliers: Object.freeze({ "1K": 1, "2K": 2, auto: 1 }),
    description: "图像生成，按输出张数与画质档位计费",
  }),
  "model.image.decompose": Object.freeze({
    perProviderCallPoints: 0.5,
    description: "图片拆解，每次视觉模型调用计费",
  }),
  "model.video.generate": Object.freeze({
    perSecondPoints: 0.2,
    qualityMultipliers: Object.freeze({ "720P": 1, "1080P": 2, "2K": 3 }),
    description: "视频生成，按输出秒数与分辨率计费",
  }),
});

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function qualityKey(value) {
  const text = String(value || "").toUpperCase().replace(/\s+/g, "");
  if (text.includes("2K") || text.includes("2048")) return "2K";
  if (text.includes("1080")) return "1080P";
  if (text.includes("720")) return "720P";
  return "auto";
}

function pointsResult(ruleKey, points, explanation) {
  const safePoints = Math.max(0, Math.round(points * MICRO) / MICRO);
  return {
    ruleKey,
    points: safePoints,
    amountMicros: Math.round(safePoints * MICRO),
    currency: CREDIT_CURRENCY,
    pointsPerYuan: CREDIT_POINTS_PER_YUAN,
    explanation,
  };
}

export function calculateCreditCost(action, details = {}) {
  const rule = CREDIT_PRICING_RULES[action];
  if (!rule) return pointsResult(action, 0, "当前操作不计积分");

  if (action === "model.image.generate") {
    const count = Math.max(1, Math.min(10, Math.round(finite(details.n, 1))));
    const quality = qualityKey(details.size || details.quality);
    const multiplier = rule.qualityMultipliers[quality] || rule.qualityMultipliers.auto;
    return pointsResult(action, rule.basePoints * multiplier * count, `${count} 张 · ${quality === "auto" ? "自动画质" : quality}`);
  }

  if (action === "model.image.decompose") {
    const calls = Math.max(1, Math.min(24, Math.round(finite(details.providerCallCount || details.estimatedProviderCalls, 1))));
    return pointsResult(action, rule.perProviderCallPoints * calls, `${calls} 次视觉模型调用`);
  }

  if (action === "model.video.generate") {
    const seconds = Math.max(1, Math.min(3600, finite(details.duration, 5)));
    const quality = qualityKey(details.resolution || details.quality);
    const multiplier = rule.qualityMultipliers[quality] || 1;
    return pointsResult(action, rule.perSecondPoints * seconds * multiplier, `${seconds} 秒 · ${quality === "auto" ? "标准画质" : quality}`);
  }

  if (action === "model.audio.transcribe" || action === "model.audio.realtime.start") {
    const minutes = Math.max(0, finite(details.durationMs ?? details.sourceDurationMs, 0) / 60_000);
    const points = Math.max(rule.basePoints, minutes * rule.perMinutePoints);
    return pointsResult(action, points, minutes ? `${minutes.toFixed(1)} 分钟音频` : "最低计费单位");
  }

  return pointsResult(action, rule.basePoints, "一次模型调用");
}

export function publicCreditPricing() {
  return Object.entries(CREDIT_PRICING_RULES).map(([ruleKey, rule]) => ({
    ruleKey,
    description: rule.description,
    basePoints: rule.basePoints ?? null,
    perMinutePoints: rule.perMinutePoints ?? null,
    perProviderCallPoints: rule.perProviderCallPoints ?? null,
    perSecondPoints: rule.perSecondPoints ?? null,
  }));
}
