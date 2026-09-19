import { useEffect, useState } from "react";
import { videoDecompositionPrice } from "../shared/video-decomposition-pricing.mjs";
import { AUDIO_TRANSCRIPTION_RATE, audioTranscriptionPrice } from "../shared/audio-credit-pricing.mjs";
import { apiRequest } from "./api.js";

const DEFAULT_RULES = [
  { ruleKey: "model.text.generate", basePoints: 1, models: {}, modelOverrides: {} },
  { ruleKey: "model.audio.transcribe", ...AUDIO_TRANSCRIPTION_RATE, models: {}, modelOverrides: {} },
  { ruleKey: "model.audio.realtime.start", basePoints: 0.1, perMinutePoints: 0.1, models: {}, modelOverrides: {} },
  { ruleKey: "model.image.generate", basePoints: 1, qualityMultipliers: { "1K": 1, "2K": 2, auto: 1 }, models: {}, modelOverrides: { "qwen-image-3.0": { basePoints: 4, qualityMultipliers: { "1K": 1, "2K": 1, auto: 1 } } } },
  { ruleKey: "model.image.decompose", basePoints: 5, models: {}, modelOverrides: {} },
  { ruleKey: "workflow.video.prompt.decompose", basePoints: 20, models: {}, modelOverrides: {} },
  { ruleKey: "model.video.generate", perSecondPoints: 5, qualityMultipliers: { "480P": 1, "720P": 2, "1080P": 3, auto: 2 }, models: {}, modelOverrides: { "wan3.0-video-prime": { perSecondPoints: 7.5 } } },
];

let pricingCache = null;
let pricingRequest = null;

function normalizePricing(value) {
  if (!Array.isArray(value)) return DEFAULT_RULES;
  const byKey = new Map(value.filter((item) => item?.ruleKey).map((item) => [item.ruleKey, item]));
  return DEFAULT_RULES.map((fallback) => ({ ...fallback, ...(byKey.get(fallback.ruleKey) || {}) }));
}

export function useCreditPricing() {
  const [pricing, setPricing] = useState(() => pricingCache || DEFAULT_RULES);
  useEffect(() => {
    let active = true;
    if (!pricingRequest) {
      pricingRequest = apiRequest("/api/credits/pricing")
        .then((payload) => normalizePricing(payload?.pricing))
        .catch(() => DEFAULT_RULES)
        .then((next) => { pricingCache = next; return next; });
    }
    pricingRequest.then((next) => { if (active) setPricing(next); });
    return () => { active = false; };
  }, []);
  return pricing;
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

function ruleFor(pricing, action, details) {
  const base = (pricing || []).find((item) => item?.ruleKey === action) || DEFAULT_RULES.find((item) => item.ruleKey === action);
  if (!base) return null;
  const model = String(details?.model || "").trim();
  const override = base.modelOverrides?.[model] || base.models?.[model];
  return override ? { ...base, ...override, qualityMultipliers: { ...(base.qualityMultipliers || {}), ...(override.qualityMultipliers || {}) } } : base;
}

export function estimateCreditCost(pricing, action, details = {}) {
  if (action === 'workflow.video.prompt.decompose') return videoDecompositionPrice(details.duration);
  const rule = ruleFor(pricing, action, details);
  if (!rule) return { points: 0, explanation: "当前操作不计积分" };
  if (action === "model.image.generate") {
    const count = Math.max(1, Math.min(10, Math.round(finite(details.n, 1))));
    const quality = qualityKey(details.size || details.quality);
    const multiplier = rule.qualityMultipliers?.[quality] ?? rule.qualityMultipliers?.auto ?? 1;
    return { points: rule.basePoints * multiplier * count, explanation: `${count} 张 · ${quality === "auto" ? "自动画质" : quality}` };
  }
  if (action === "model.image.decompose") {
    const width = Math.max(1, finite(details.width ?? details.imageWidth, 1));
    const height = Math.max(1, finite(details.height ?? details.imageHeight, 1));
    const ratio = height / width;
    const points = ratio >= 10 ? 20 : ratio >= 6 ? 15 : ratio >= 3 ? 10 : 5;
    return { points, explanation: `图片高宽比 ${ratio.toFixed(2)}，对应 ${points} 积分档` };
  }
  if (action === "model.video.generate") {
    const requestedSeconds = finite(details.duration, 5);
    const outputSeconds = Math.max(1, Math.min(3600, requestedSeconds > 0 ? requestedSeconds : 5));
    const inputSeconds = Math.max(0, Math.min(3600, inputVideoSeconds(details)));
    const seconds = outputSeconds + inputSeconds;
    const quality = qualityKey(details.resolution || details.quality);
    const multiplier = rule.qualityMultipliers?.[quality] ?? 1;
    const durationExplanation = inputSeconds > 0
      ? `输入 ${inputSeconds} 秒 + 输出 ${outputSeconds} 秒`
      : `输出 ${outputSeconds} 秒`;
    return { points: Math.ceil((rule.perSecondPoints || 0) * seconds * multiplier), explanation: `${durationExplanation} · ${quality === "auto" ? "720P" : quality} · 积分向上取整` };
  }
  if (action === "model.audio.transcribe") return audioTranscriptionPrice(details, rule);
  if (action === "model.audio.realtime.start") {
    const minutes = Math.max(0, finite(details.durationMs ?? details.sourceDurationMs, 0) / 60000);
    return { points: Math.max(rule.basePoints || 0, minutes * (rule.perMinutePoints || 0)), explanation: minutes ? `${minutes.toFixed(1)} 分钟音频` : "最低计费单位" };
  }
  return { points: rule.basePoints || 0, explanation: "一次模型调用" };
}

function formatPoints(points) {
  return Number(points || 0).toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

export function CreditCost({ pricing, action, details, minimum = false }) {
  const fetchedPricing = useCreditPricing();
  const resolvedPricing = pricing || fetchedPricing;
  const estimate = estimateCreditCost(resolvedPricing, action, details);
  const label = minimum && estimate.explanation === "最低计费单位" ? "预计最低" : "预计消耗";
  return <small className="submit-credit-cost" title={`按当前计价规则估算：${estimate.explanation}。实际扣费以服务端执行结果为准。`}>{label} {formatPoints(estimate.points)} 积分</small>;
}

export function CreditCostGroup({ pricing, items = [], minimum = false }) {
  const fetchedPricing = useCreditPricing();
  const resolvedPricing = pricing || fetchedPricing;
  const estimates = items.map((item) => estimateCreditCost(resolvedPricing, item.action, item.details));
  const points = estimates.reduce((sum, item) => sum + Number(item.points || 0), 0);
  const explanation = estimates.map((item) => item.explanation).filter(Boolean).join(" + ");
  return <small className="submit-credit-cost" title={`按当前计价规则估算：${explanation}。实际扣费以服务端执行结果为准。`}>{minimum ? "预计最低" : "预计消耗"} {formatPoints(points)} 积分</small>;
}
