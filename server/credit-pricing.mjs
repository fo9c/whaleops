import { videoDecompositionPrice } from '../shared/video-decomposition-pricing.mjs';
import { AUDIO_TRANSCRIPTION_RATE, audioTranscriptionPrice } from '../shared/audio-credit-pricing.mjs';
// Product convention: 10 credits represent one CNY. Individual rules are
// product prices rather than a live reflection of temporary provider rebates.
// Rules are resolved once by the backend so every model entry point uses the
// same pricing decision and future changes do not touch tool code.
const MICRO = 1_000_000;

export const CREDIT_SCALE = MICRO;
export const CREDIT_CURRENCY = "CNY";
export const CREDIT_POINTS_PER_YUAN = 10;

const DEFAULT_CREDIT_PRICING_RULES = {
  "model.text.generate": { basePoints: 1, description: "文本模型调用每次1积分", models: {} },
  "model.audio.transcribe": { ...AUDIO_TRANSCRIPTION_RATE, description: "音频/视频转写：基础费5积分，加每分钟0.5积分，向上保留一位小数", models: {} },
  "model.audio.realtime.start": { basePoints: 0.1, perMinutePoints: 0.1, description: "实时听写，结束时长按分钟计费", models: {} },
  "model.image.generate": {
    basePoints: 1,
    qualityMultipliers: { "1K": 1, "2K": 2, auto: 1 },
    description: "图像生成，按输出张数、模型与画质档位计费",
    models: {
      "qwen-image-3.0": { basePoints: 4, qualityMultipliers: { "1K": 1, "2K": 1, auto: 1 } },
    },
  },
  "model.image.decompose": { basePoints: 5, description: "图像提示词拆解，按图片高宽比分为 5 / 10 / 15 / 20 积分", models: {} },
  "workflow.video.prompt.decompose": { basePoints: 20, description: "视频提示词拆解：30秒内20积分，超出每30秒加2积分，包含语音、视觉与文本合成", models: {} },
  "model.video.generate": {
    perSecondPoints: 5,
    qualityMultipliers: { "480P": 1, "720P": 2, "1080P": 3, auto: 2 },
    description: "Wan 3.0 按输入视频与输出视频合计秒数、分辨率计费",
    models: {
      "wan3.0-video-prime": { perSecondPoints: 7.5 },
    },
  },
};

const PRICING_NUMBER_FIELDS = new Set(["basePoints", "perMinutePoints", "perProviderCallPoints", "perSecondPoints"]);

function safePricingNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1_000_000 ? number : fallback;
}

function sanitizeRule(base = {}, override = {}) {
  if (!override || typeof override !== "object" || Array.isArray(override)) return Object.freeze({ ...base });
  const next = { ...base };
  for (const field of PRICING_NUMBER_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(override, field)) next[field] = safePricingNumber(override[field], base[field] ?? 0);
  }
  if (typeof override.description === "string" && override.description.trim()) next.description = override.description.trim().slice(0, 120);
  if (override.qualityMultipliers && typeof override.qualityMultipliers === "object" && !Array.isArray(override.qualityMultipliers)) {
    next.qualityMultipliers = Object.fromEntries(Object.entries({ ...(base.qualityMultipliers || {}), ...override.qualityMultipliers })
      .slice(0, 20).map(([key, value]) => [String(key).slice(0, 24), safePricingNumber(value, base.qualityMultipliers?.[key] ?? 1)]));
  }
  if (override.models && typeof override.models === "object" && !Array.isArray(override.models)) {
    next.models = Object.fromEntries(Object.entries(override.models).slice(0, 100).map(([model, modelRule]) => [
      // Keep model overrides sparse; ruleFor() merges them onto the action
      // defaults so omitting a field never resets another parameter.
      String(model).slice(0, 120), sanitizeRule({}, modelRule),
    ]));
  }
  return Object.freeze(next);
}

function readPricingOverrides() {
  const raw = String(process.env.YINGYAN_CREDIT_PRICING_JSON || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    console.warn("[credits] YINGYAN_CREDIT_PRICING_JSON 无法解析，继续使用默认计价规则");
    return {};
  }
}

const pricingOverrides = readPricingOverrides();
const requestedPricingVersion = String(process.env.YINGYAN_CREDIT_PRICING_VERSION || "").trim();
const requestedPricingSource = String(process.env.YINGYAN_CREDIT_PRICING_SOURCE || "").trim();
export const CREDIT_PRICING_VERSION = (requestedPricingVersion || "text1-audio5-rate-card-2026-09-19").slice(0, 64);
export const CREDIT_PRICING_SOURCE = (requestedPricingSource || (Object.keys(pricingOverrides).length ? "deployment-config" : "product-rate-card")).slice(0, 120);
export const CREDIT_PRICING_RULES = Object.freeze(Object.fromEntries(
  Object.entries(DEFAULT_CREDIT_PRICING_RULES).map(([action, rule]) => [action, sanitizeRule(rule, pricingOverrides[action])]),
));

function ruleFor(action, details = {}) {
  const base = CREDIT_PRICING_RULES[action];
  if (!base) return null;
  const model = String(details.model || "").trim();
  return model && base.models?.[model] ? sanitizeRule(base, base.models[model]) : base;
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function qualityKey(value) {
  const text = String(value || "").toUpperCase().replace(/\s+/g, "");
  if (text.includes("2K") || text.includes("2048")) return "2K";
  if (text.includes("1K") || text.includes("1024")) return "1K";
  if (text.includes("1080")) return "1080P";
  if (text.includes("720")) return "720P";
  if (text.includes("480")) return "480P";
  return "auto";
}

function inputVideoSeconds(details = {}) {
  const explicit = finite(details.inputVideoDuration ?? details.referenceVideoDuration, NaN);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  return (Array.isArray(details.references) ? details.references : []).reduce((total, item) => {
    if (item?.type !== "reference_video") return total;
    const duration = finite(item.durationSeconds, 0);
    return duration > 0 ? total + duration : total;
  }, 0);
}

function pointsResult(ruleKey, points, explanation) {
  const safePoints = Math.max(0, Math.round(points * MICRO) / MICRO);
  return { ruleKey, points: safePoints, amountMicros: Math.round(safePoints * MICRO), currency: CREDIT_CURRENCY, pointsPerYuan: CREDIT_POINTS_PER_YUAN, explanation };
}

export function calculateCreditCost(action, details = {}) {
  if (action === 'workflow.video.prompt.decompose') {
    const price = videoDecompositionPrice(details.duration);
    return pointsResult(action, price.points, price.explanation);
  }
  const rule = ruleFor(action, details);
  if (!rule) return pointsResult(action, 0, "当前操作不计积分");
  if (action === "model.image.generate") {
    const count = Math.max(1, Math.min(10, Math.round(finite(details.n, 1))));
    const quality = qualityKey(details.size || details.quality);
    const multiplier = rule.qualityMultipliers?.[quality] ?? rule.qualityMultipliers?.auto ?? 1;
    return pointsResult(action, rule.basePoints * multiplier * count, `${count} 张 · ${quality === "auto" ? "自动画质" : quality}`);
  }
  if (action === "model.image.decompose") {
    const width = Math.max(1, finite(details.width ?? details.imageWidth, 1));
    const height = Math.max(1, finite(details.height ?? details.imageHeight, 1));
    const ratio = height / width;
    const points = ratio >= 10 ? 20 : ratio >= 6 ? 15 : ratio >= 3 ? 10 : 5;
    return pointsResult(action, points, `图片高宽比 ${ratio.toFixed(2)}，对应 ${points} 积分档`);
  }
  if (action === "model.video.generate") {
    // Smart-duration requests use the provider's inferred length. Until the
    // task reports that length, reserve the same 5-second baseline as the UI
    // default rather than accidentally charging for one second.
    const requestedSeconds = finite(details.duration, 5);
    const outputSeconds = Math.max(1, Math.min(3600, requestedSeconds > 0 ? requestedSeconds : 5));
    const inputSeconds = Math.max(0, Math.min(3600, inputVideoSeconds(details)));
    const seconds = outputSeconds + inputSeconds;
    const quality = qualityKey(details.resolution || details.quality);
    const multiplier = rule.qualityMultipliers?.[quality] ?? 1;
    const durationExplanation = inputSeconds > 0
      ? `输入 ${inputSeconds} 秒 + 输出 ${outputSeconds} 秒`
      : `输出 ${outputSeconds} 秒`;
    return pointsResult(action, Math.ceil(rule.perSecondPoints * seconds * multiplier), `${durationExplanation} · ${quality === "auto" ? "720P" : quality} · 积分向上取整`);
  }
  if (action === "model.audio.transcribe") {
    const price = audioTranscriptionPrice(details, rule);
    return pointsResult(action, price.points, price.explanation);
  }
  if (action === "model.audio.realtime.start") {
    const minutes = Math.max(0, finite(details.durationMs ?? details.sourceDurationMs, 0) / 60_000);
    return pointsResult(action, Math.max(rule.basePoints, minutes * rule.perMinutePoints), minutes ? `${minutes.toFixed(1)} 分钟音频` : "最低计费单位");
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
    qualityMultipliers: rule.qualityMultipliers || null,
    models: Object.keys(rule.models || {}),
    modelOverrides: Object.fromEntries(Object.entries(rule.models || {}).map(([model, override]) => [model, {
      basePoints: override.basePoints ?? null,
      perMinutePoints: override.perMinutePoints ?? null,
      perProviderCallPoints: override.perProviderCallPoints ?? null,
      perSecondPoints: override.perSecondPoints ?? null,
      qualityMultipliers: override.qualityMultipliers || null,
    }])),
    pricingVersion: CREDIT_PRICING_VERSION,
    pricingSource: CREDIT_PRICING_SOURCE,
  }));
}
