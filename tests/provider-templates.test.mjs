import assert from "node:assert/strict";
import test from "node:test";

import {
  audioTranscriptionEndpoint,
  audioModelProfile,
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
  assert.equal(groups.find((group) => group.id === "realtime").models[0].acceptsRealtime, true);
  assert.equal(groups.find((group) => group.id === "long").models[0].maxBytes, 2 * 1024 * 1024 * 1024);
});

test("links Bailian model families to their real transports and limits", () => {
  const short = audioModelProfile("qwen3-asr-flash", PROVIDER_TEMPLATES.bailian);
  const long = audioModelProfile("qwen3-asr-flash-filetrans", PROVIDER_TEMPLATES.bailian);
  const realtime = audioModelProfile("qwen3-asr-flash-realtime", PROVIDER_TEMPLATES.bailian);
  assert.deepEqual({ transport: short.transport, maxBytes: short.maxBytes, maxDurationSeconds: short.maxDurationSeconds }, {
    transport: "bailian-qwen3-sync", maxBytes: 10 * 1024 * 1024, maxDurationSeconds: 300,
  });
  assert.deepEqual({ transport: long.transport, maxBytes: long.maxBytes, maxDurationSeconds: long.maxDurationSeconds }, {
    transport: "bailian-filetrans", maxBytes: 2 * 1024 * 1024 * 1024, maxDurationSeconds: 43200,
  });
  assert.equal(realtime.transport, "bailian-qwen3-realtime");
  assert.equal(realtime.acceptsFile, false);
});

test("normalizes only fields declared by the active provider template", () => {
  const values = normalizeAudioParameters({ contextPrompt: "品牌词", language: "zh", enableItn: "true", responseFormat: "json", ignored: "secret" }, PROVIDER_TEMPLATES.bailian);
  assert.deepEqual(values, { context_prompt: "品牌词", language: "zh", enable_itn: "true" });
});
