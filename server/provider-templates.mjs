const AUDIO_EXTENSIONS = ["mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm", "flac", "ogg", "aac"];

const SHORT_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
const SHORT_AUDIO_MAX_DURATION_SECONDS = 5 * 60;
const LONG_AUDIO_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const LONG_AUDIO_MAX_DURATION_SECONDS = 12 * 60 * 60;

const BAILIAN_AUDIO_MODELS = [
  { id: "qwen3-asr-flash" },
  { id: "qwen-audio-3.0-asr-flash" },
  { id: "qwen3-asr-flash-filetrans" },
  { id: "qwen-audio-3.0-asr-flash-filetrans" },
  { id: "qwen3-asr-flash-realtime" },
  { id: "qwen-audio-3.0-asr-flash-streaming" },
];

const BAILIAN_QWEN_ASR_FIELDS = [
  {
    key: "contextPrompt",
    transportName: "context_prompt",
    label: "识别上下文",
    hint: "填写品牌、人名和领域词，帮助模型识别专有名词；不会作为角色提示词。",
    type: "textarea",
    defaultValue: "",
    omitValues: [""],
    maxLength: 1200,
  },
  {
    key: "language",
    transportName: "language",
    label: "识别语言",
    hint: "混合语言保持自动；明确语种时可提高识别稳定性。",
    type: "select",
    defaultValue: "auto",
    omitValues: ["", "auto"],
    options: [
      { value: "auto", label: "自动识别" },
      { value: "zh", label: "中文" },
      { value: "en", label: "英文" },
      { value: "ja", label: "日语" },
      { value: "ko", label: "韩语" },
      { value: "yue", label: "粤语" },
    ],
  },
  {
    key: "enableItn",
    transportName: "enable_itn",
    label: "数字格式转换",
    hint: "开启后将中英文数字表达转换为阿拉伯数字。",
    type: "select",
    defaultValue: "false",
    omitValues: [],
    options: [
      { value: "false", label: "关闭（官方默认）" },
      { value: "true", label: "开启 ITN" },
    ],
  },
];

const COMMON_TRANSCRIPTION_FIELDS = [
  {
    key: "language",
    transportName: "language",
    label: "识别语言",
    hint: "自动识别适合混合语言；明确语言通常更稳定。",
    type: "select",
    defaultValue: "auto",
    omitValues: ["", "auto"],
    options: [
      { value: "auto", label: "自动识别" },
      { value: "zh", label: "中文" },
      { value: "en", label: "英文" },
      { value: "ja", label: "日语" },
      { value: "ko", label: "韩语" },
      { value: "yue", label: "粤语" },
    ],
  },
  {
    key: "responseFormat",
    transportName: "response_format",
    label: "响应格式",
    hint: "JSON 兼容性最好；详细 JSON 可携带时间片段。",
    type: "select",
    defaultValue: "json",
    omitValues: [],
    options: [
      { value: "json", label: "JSON（推荐）" },
      { value: "text", label: "纯文本" },
      { value: "verbose_json", label: "详细 JSON" },
    ],
  },
  {
    key: "prompt",
    transportName: "prompt",
    label: "上下文提示",
    hint: "填写专有名词、人名或品牌词；不会追加隐藏提示。",
    type: "textarea",
    defaultValue: "",
    omitValues: [""],
    maxLength: 1200,
  },
  {
    key: "temperature",
    transportName: "temperature",
    label: "temperature",
    hint: "留空时使用模型默认值。",
    type: "number",
    defaultValue: "",
    omitValues: [""],
    min: 0,
    max: 1,
    step: 0.1,
  },
];

export const PROVIDER_TEMPLATES = {
  bailian: {
    id: "bailian",
    label: "阿里云百炼",
    description: "百炼 OpenAI 兼容接口",
    match(provider = {}) {
      const value = `${provider.name || ""} ${provider.baseUrl || ""}`.toLowerCase();
      return /阿里云|百炼|bailian|dashscope|\.maas\.aliyuncs\.com/.test(value);
    },
    tools: {
      audioTranscription: {
        endpointKind: "bailian-qwen-asr-chat-completions",
        maxBytes: SHORT_AUDIO_MAX_BYTES,
        maxDurationSeconds: SHORT_AUDIO_MAX_DURATION_SECONDS,
        acceptedExtensions: AUDIO_EXTENSIONS,
        acceptedMimeTypes: ["audio/*", "video/mp4", "video/webm"],
        modes: [
          { id: "audio", label: "音频转写", description: "上传音频文件并输出完整文字" },
          { id: "media", label: "音视频转写", description: "从音频或视频文件中识别语音" },
        ],
        advancedFields: BAILIAN_QWEN_ASR_FIELDS,
      },
    },
  },
  openaiCompatible: {
    id: "openai-compatible",
    label: "OpenAI 兼容服务商",
    description: "通用 /audio/transcriptions 接口",
    match() { return true; },
    tools: {
      audioTranscription: {
        endpointKind: "openai-audio-transcriptions",
        maxBytes: 25 * 1024 * 1024,
        acceptedExtensions: AUDIO_EXTENSIONS,
        acceptedMimeTypes: ["audio/*", "video/mp4", "video/webm"],
        modes: [
          { id: "audio", label: "音频转写", description: "上传兼容音频文件并输出文字" },
          { id: "media", label: "音视频转写", description: "服务商支持时可直接提交视频容器" },
        ],
        advancedFields: COMMON_TRANSCRIPTION_FIELDS,
      },
    },
  },
};

export function resolveProviderTemplate(provider = {}) {
  return Object.values(PROVIDER_TEMPLATES).find((template) => template.match(provider)) || PROVIDER_TEMPLATES.openaiCompatible;
}

function isAudioRecognitionModel(model) {
  const id = String(model?.id || "").toLowerCase();
  return Boolean(id) && /(asr|speech[-_/]?to[-_/]?text|transcri|whisper)/.test(id);
}

function isDatedSnapshot(id) {
  return /(?:^|[-_/])20\d{2}(?:[-_/]\d{2}){0,2}(?:$|[-_/])/.test(id);
}

function audioModelMeta(id) {
  const value = id.toLowerCase();
  if (value.includes("qwen3-asr") && value.includes("realtime")) return {
    groupId: "realtime", name: "实时听写与情绪", badge: "实时", description: "麦克风低延迟听写，服务端 VAD 自动断句",
    transport: "bailian-qwen3-realtime", acceptsFile: false, acceptsRealtime: true, supportsVideo: false,
  };
  if (value.includes("streaming")) return {
    groupId: "realtime", name: "实时流式与时间戳", badge: "流式", description: "连续音频流识别，可返回句级与字级时间戳",
    transport: "bailian-dashscope-streaming", acceptsFile: false, acceptsRealtime: true, supportsVideo: false,
  };
  if (value.includes("filetrans")) return {
    groupId: "long", name: value.includes("qwen-audio") ? "复杂长音频转写" : "长录音高性价比",
    badge: "12 小时", description: "异步提交与轮询，单文件最高 2GB / 12 小时",
    transport: "bailian-filetrans", acceptsFile: true, acceptsRealtime: false,
    supportsVideo: value.includes("qwen-audio"), maxBytes: LONG_AUDIO_MAX_BYTES, maxDurationSeconds: LONG_AUDIO_MAX_DURATION_SECONDS,
  };
  if (value.includes("qwen-audio")) return {
    groupId: "enhanced", name: "复杂音频增强", badge: "增强", description: "适合音乐、环境声与更复杂的音频内容",
    transport: "bailian-multimodal-sync", acceptsFile: true, acceptsRealtime: false, supportsVideo: true,
    maxBytes: SHORT_AUDIO_MAX_BYTES, maxDurationSeconds: SHORT_AUDIO_MAX_DURATION_SECONDS,
  };
  if (value.includes("fun-asr")) return { name: "中文语音识别", badge: "中文", description: "适合中文语音与常规录音转写", transport: "openai-file", acceptsFile: true, acceptsRealtime: false, supportsVideo: true };
  if (value.includes("qwen3-asr")) return {
    groupId: "recommended", name: "多语种高性价比", badge: "推荐", description: "5 分钟内短音频的质量、速度与成本均衡选择",
    transport: "bailian-qwen3-sync", acceptsFile: true, acceptsRealtime: false, supportsVideo: true,
    maxBytes: SHORT_AUDIO_MAX_BYTES, maxDurationSeconds: SHORT_AUDIO_MAX_DURATION_SECONDS,
  };
  if (value.includes("whisper")) return { name: "通用语音识别", badge: "兼容", description: "OpenAI 兼容语音转写模型", transport: "openai-file", acceptsFile: true, acceptsRealtime: false, supportsVideo: true };
  return { name: "语音识别模型", badge: "ASR", description: "当前服务商返回的语音识别模型", transport: "openai-file", acceptsFile: true, acceptsRealtime: false, supportsVideo: true };
}

export function buildAudioModelGroups(catalog = [], providerTemplate = PROVIDER_TEMPLATES.openaiCompatible) {
  const sourceCatalog = providerTemplate.id === "bailian"
    ? [...BAILIAN_AUDIO_MODELS, ...catalog]
      .filter((model) => /^qwen/i.test(String(model?.id || "")))
      .filter((model, index, items) => items.findIndex((item) => item.id === model.id) === index)
    : catalog;
  const models = sourceCatalog.filter(isAudioRecognitionModel).map((model) => ({
    id: model.id,
    capabilities: model.capabilities || {},
    ...audioModelProfile(model.id, providerTemplate),
  }));
  const stable = models.filter((model) => !isDatedSnapshot(model.id));
  const snapshots = models.filter((model) => isDatedSnapshot(model.id));
  const recommendedIds = providerTemplate.id === "bailian"
    ? ["qwen3-asr-flash"]
    : stable.filter((model) => model.acceptsFile).slice(0, 4).map((model) => model.id);
  const recommended = recommendedIds.map((id) => stable.find((model) => model.id.toLowerCase() === id)).filter(Boolean);
  const recommendedSet = new Set(recommended.map((model) => model.id));
  const file = stable.filter((model) => model.acceptsFile && !model.groupId && !recommendedSet.has(model.id));
  const enhanced = stable.filter((model) => model.groupId === "enhanced");
  const long = stable.filter((model) => model.groupId === "long");
  const realtime = stable.filter((model) => model.groupId === "realtime");
  const groups = [
    { id: "recommended", label: "推荐", description: "优先用于文件转写", models: recommended },
    { id: "file", label: "文件识别", description: "其他稳定文件模型", models: file },
    { id: "enhanced", label: "复杂音频", description: "音频理解增强型号", models: enhanced },
    { id: "long", label: "长音频", description: "异步文件转写型号", models: long },
    { id: "realtime", label: "实时流式", description: "独立实时会话模型", models: realtime },
    { id: "compatibility", label: "兼容版本", description: "固定日期回归版本", models: snapshots },
  ];
  return groups.filter((group) => group.models.length);
}

export function publicAudioToolTemplate(provider, catalog = []) {
  const providerTemplate = resolveProviderTemplate(provider);
  const tool = providerTemplate.tools.audioTranscription;
  return {
    provider: {
      id: providerTemplate.id,
      label: providerTemplate.label,
      description: providerTemplate.description,
    },
    tool: {
      id: "audio-transcription",
      endpointKind: tool.endpointKind,
      maxBytes: tool.maxBytes,
      maxDurationSeconds: tool.maxDurationSeconds || null,
      acceptedExtensions: tool.acceptedExtensions,
      acceptedMimeTypes: tool.acceptedMimeTypes,
      modes: tool.modes,
      advancedFields: tool.advancedFields,
      modelGroups: buildAudioModelGroups(catalog, providerTemplate),
    },
  };
}

export function audioModelProfile(modelId, providerTemplate = PROVIDER_TEMPLATES.openaiCompatible) {
  const profile = audioModelMeta(String(modelId || ""));
  if (providerTemplate.id !== "bailian") {
    return {
      ...profile,
      transport: "openai-file",
      acceptsFile: true,
      acceptsRealtime: false,
      supportsVideo: true,
      maxBytes: providerTemplate.tools.audioTranscription.maxBytes,
      maxDurationSeconds: providerTemplate.tools.audioTranscription.maxDurationSeconds || null,
    };
  }
  return profile;
}

export function audioTranscriptionEndpoint(provider) {
  const base = String(provider?.baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("服务商 API 地址尚未配置");
  if (resolveProviderTemplate(provider).id === "bailian") {
    if (/\/chat\/completions$/i.test(base)) return base;
    return `${base}/chat/completions`;
  }
  if (/\/audio\/transcriptions$/i.test(base)) return base;
  if (/\/chat\/completions$/i.test(base)) return `${base.replace(/\/chat\/completions$/i, "")}/audio/transcriptions`;
  return `${base}/audio/transcriptions`;
}

export function normalizeAudioParameters(input = {}, template) {
  const result = {};
  for (const field of template.tools.audioTranscription.advancedFields) {
    let value = input[field.key];
    if (typeof value === "string") value = value.trim();
    if (value === undefined || value === null) continue;
    if (field.omitValues?.includes(value)) continue;
    if (field.type === "number") {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) throw new Error(`${field.label} 必须是有效数字`);
      if (numeric < field.min || numeric > field.max) throw new Error(`${field.label} 必须在 ${field.min}–${field.max} 之间`);
      value = numeric;
    }
    if (field.maxLength && String(value).length > field.maxLength) throw new Error(`${field.label}不能超过 ${field.maxLength} 个字符`);
    if (field.options && !field.options.some((option) => option.value === value)) throw new Error(`${field.label}不是当前服务商模板支持的选项`);
    result[field.transportName] = value;
  }
  return result;
}
