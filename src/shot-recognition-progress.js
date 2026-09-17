// Presentation estimates only. These values never drive recognition, billing,
// task completion, or the order in which the underlying work runs.
export const SHOT_RECOGNITION_STEPS = [
  ["local", "本地处理", "准备视频并提取关键画面"],
  ["speech", "文案识别", "识别口播，保留原片表达"],
  ["analysis", "画面分析与提示词整理", "理解视频内容，生成可复用的仿制提示词"],
];

export const SHOT_RECOGNITION_LABELS = {
  local: "本地处理中",
  speech: "文案识别中",
  analysis: "正在分析与整理提示词",
};

export function recognitionDisplayStage(stage) {
  if (["scanning", "keyframes"].includes(stage)) return "local";
  if (stage === "transcribing") return "speech";
  if (["analyzing", "synthesizing"].includes(stage)) return "analysis";
  return "";
}

const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function validTimingSamples(samples) {
  return (Array.isArray(samples) ? samples : []).filter(value => typeof value === "number" && Number.isFinite(value) && value >= .2 && value <= 5).slice(-8);
}

export function recognitionTimeBudget({ duration = 0, providerCalls = 1 } = {}, samples = []) {
  // Initial heuristic, not a claim of measured provider speed. Successful runs
  // in this browser tab calibrate it using a workload-normalized mean.
  const baselineMs = Math.max(45000, 12000 + Math.max(0, finite(duration)) * 650 + Math.max(1, finite(providerCalls, 1)) * 18000);
  const recent = validTimingSamples(samples);
  const scale = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : 1;
  return { baselineMs, expectedMs: Math.max(10000, baselineMs * scale), sampleCount: recent.length };
}

export function recordTimingSample(samples, elapsedMs, baselineMs) {
  const recent = validTimingSamples(samples);
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || !Number.isFinite(baselineMs) || baselineMs <= 0) return recent;
  return [...recent, clamp(elapsedMs / baselineMs, .2, 5)].slice(-8);
}

export function nextRecognitionPercent({ elapsedMs, expectedMs, stage, stageProgress = 0, previous = 0, deltaMs = 250 }) {
  const group = recognitionDisplayStage(stage);
  const prior = clamp(finite(previous), 0, 98);
  if (!group) return prior;
  const ratio = Math.max(0, finite(elapsedMs)) / Math.max(1, finite(expectedMs, 60000));
  // Reach about 90% at the estimate, then approach (but never exceed) 98%.
  const timed = ratio <= 1 ? 90 * (1 - (1 - ratio) ** 1.6) : 90 + 8 * (1 - Math.exp(-(ratio - 1) / 1.5));
  const local = stage === "scanning" ? clamp(finite(stageProgress), 0, 100) * .18
    : stage === "keyframes" ? 18 + clamp(finite(stageProgress), 0, 100) * .06 : 0;
  const floor = group === "analysis" ? 42 : group === "speech" ? 24 : local;
  const ceiling = group === "local" ? 24 : group === "speech" ? 42 : 98;
  const target = Math.min(ceiling, Math.max(floor, timed));
  // Stage transitions can change the target, but not cause a jarring jump or
  // backwards progress. A stage's 100 is never a whole-task 100.
  return Math.max(prior, Math.min(target, prior + Math.max(0, finite(deltaMs)) * .008));
}
