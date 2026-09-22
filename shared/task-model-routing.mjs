// Fixed task routing keeps pure-text work away from multimodal models while
// allowing each workflow to choose the quality/cost tier it actually needs.
export const TASK_MODELS = Object.freeze({
  textStandard: "qwen3.8-flash",
  textQuality: "qwen3.8-flash",
  textFallback: "qwen3.8-max",
  visionFast: "qwen3-vl-flash",
  visionQuality: "qwen3-vl-plus",
});

export function imageDecomposeModels(depth = "fast") {
  return depth === "precise"
    ? { visionModel: TASK_MODELS.visionQuality, textModel: TASK_MODELS.textQuality }
    : { visionModel: TASK_MODELS.visionFast, textModel: TASK_MODELS.textStandard };
}
