import assert from "node:assert/strict";
import test from "node:test";
import { TASK_MODELS, imageDecomposeModels } from "../shared/task-model-routing.mjs";

test("task model routing separates pure text from visual analysis", () => {
  assert.deepEqual(imageDecomposeModels("fast"), {
    visionModel: "qwen3-vl-flash",
    textModel: "qwen3.8-flash",
  });
  assert.deepEqual(imageDecomposeModels("precise"), {
    visionModel: "qwen3-vl-plus",
    textModel: "qwen3.8-flash",
  });
  assert.match(TASK_MODELS.visionQuality, /-vl-/);
  assert.doesNotMatch(TASK_MODELS.textQuality, /(?:-vl-|-omni-)/);
  assert.doesNotMatch(TASK_MODELS.textStandard, /(?:-vl-|-omni-)/);
});
