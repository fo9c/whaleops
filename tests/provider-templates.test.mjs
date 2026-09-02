import assert from "node:assert/strict";
import test from "node:test";

import {
  audioTranscriptionEndpoint,
  buildAudioModelGroups,
  normalizeAudioParameters,
  PROVIDER_TEMPLATES,
  resolveProviderTemplate,
} from "../server/provider-templates.mjs";

test("detects Bailian without coupling UI to a workspace URL", () => {
  const template = resolveProviderTemplate({ name: "阿里云百炼", baseUrl: "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" });
  assert.equal(template.id, "bailian");
  assert.equal(audioTranscriptionEndpoint({ name: "阿里云百炼", baseUrl: "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" }), "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions");
  assert.equal(audioTranscriptionEndpoint({ baseUrl: "https://example.com/compatible-mode/v1" }), "https://example.com/compatible-mode/v1/audio/transcriptions");
});

test("groups stable file, realtime, and dated ASR models separately", () => {
  const groups = buildAudioModelGroups([
    { id: "qwen3-asr-flash" },
    { id: "qwen3-asr-flash-realtime" },
    { id: "qwen3-asr-flash-realtime-2026-02-10" },
    { id: "qwen-image-3.0" },
  ], PROVIDER_TEMPLATES.bailian);
  assert.deepEqual(groups.map((group) => group.id), ["recommended", "enhanced", "long", "realtime", "compatibility"]);
  assert.equal(groups.find((group) => group.id === "realtime").models[0].fileCompatible, false);
});

test("normalizes only fields declared by the active provider template", () => {
  const values = normalizeAudioParameters({ contextPrompt: "品牌词", language: "zh", enableItn: "true", responseFormat: "json", ignored: "secret" }, PROVIDER_TEMPLATES.bailian);
  assert.deepEqual(values, { context_prompt: "品牌词", language: "zh", enable_itn: "true" });
});
