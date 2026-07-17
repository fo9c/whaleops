import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  deleteConversation,
  deleteAsset,
  deleteImageRun,
  deleteVideoRun,
  getAsset,
  getConversation,
  getDatabaseStats,
  getImageRun,
  getProvider,
  getVideoRun,
  listAssets,
  listAssetsBySource,
  listImageRuns,
  listConversations,
  listVideoRuns,
  saveExchange,
  saveImageRun,
  saveProvider,
  saveVideoRun,
  storageInfo,
  markAssetLocal,
  updateVideoRun,
} from "./store.mjs";

const MAX_BODY_BYTES = 150 * 1024 * 1024;
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type,x-upload-model,x-upload-region,x-upload-media-type,x-upload-name,x-upload-size",
  "access-control-allow-methods": "GET,PUT,POST,DELETE,OPTIONS",
};

function json(response, status, body) {
  response.writeHead(status, {
    ...CORS_HEADERS,
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function sse(response, event, data) {
  if (response.destroyed || response.writableEnded) return;
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("请求内容超过 150MB 限制");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function validateProvider(input) {
  const baseUrl = input.baseUrl?.trim();
  if (!baseUrl || !/^https:\/\//i.test(baseUrl)) throw new Error("API 地址必须是有效的 HTTPS 地址");
  if (!input.defaultModel?.trim()) throw new Error("请填写默认模型 ID");
}

function inferCapabilities(modelId) {
  const id = modelId.toLowerCase();
  const mediaOnly = /(embedding|tts|asr|speech|(^|[-_/])image($|[-_/])|ocr|realtime|livetranslate)/.test(id);
  const thinkingKnown = /(thinking|qwq|deepseek-r1|qwen3(?:\.|-|$)|qwen3\.[5-9])/.test(id) && !mediaOnly;
  const visionKnown = /(\bvl\b|vl-|omni)/.test(id);
  return {
    chat: !mediaOnly,
    thinking: mediaOnly ? "unsupported" : thinkingKnown ? "optional" : "unknown",
    vision: visionKnown,
  };
}

async function fetchModelCatalog(overrides = {}) {
  const saved = getProvider({ includeSecret: true });
  const provider = {
    ...saved,
    ...overrides,
    apiKey: overrides.apiKey?.trim() || saved.apiKey,
    baseUrl: overrides.baseUrl?.trim().replace(/\/$/, "") || saved.baseUrl,
  };
  if (!provider.apiKey) throw new Error("请先在设置中配置 API Key");
  const response = await fetch(`${provider.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${provider.apiKey}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || payload.message || `模型查询失败（${response.status}）`);
  return (payload.data || []).filter((item) => item?.id).map((item) => ({
    id: item.id,
    ownedBy: item.owned_by || "unknown",
    created: item.created || null,
    capabilities: inferCapabilities(item.id),
  }));
}

function buildUserContent(prompt, attachments) {
  const content = [{ type: "text", text: prompt }];
  for (const attachment of attachments || []) {
    if (attachment.kind === "image" && attachment.dataUrl) {
      content.push({ type: "image_url", image_url: { url: attachment.dataUrl } });
    } else if (attachment.kind === "text" && attachment.content) {
      content.push({ type: "text", text: `[附件 ${attachment.name}]\n${attachment.content}` });
    }
  }
  return content.length === 1 ? prompt : content;
}

function finiteNumber(value, { label = "参数", min = -Infinity, max = Infinity, integer = false } = {}) {
  if (value === "" || value === null || value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} 必须是有效数字`);
  if (number < min || number > max) throw new Error(`${label} 超出当前接口允许范围`);
  if (integer && !Number.isInteger(number)) throw new Error(`${label} 必须是整数`);
  return number;
}

function buildCompletionRequest(input, provider, stream) {
  const prompt = typeof input.prompt === "string" ? input.prompt : "";
  if (!prompt.trim()) throw new Error("请输入 User message");
  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.trim() : "";
  const history = Array.isArray(input.history)
    ? input.history.slice(-20).filter((item) => ["user", "assistant"].includes(item.role) && typeof item.content === "string")
      .map(({ role, content }) => ({ role, content }))
    : [];
  const messages = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    ...history,
    { role: "user", content: buildUserContent(prompt, input.attachments) },
  ];

  const parameters = {};
  const temperature = finiteNumber(input.temperature, { label: "temperature", min: 0, max: 1.999999 });
  const topP = finiteNumber(input.topP, { label: "top_p", min: 0.000001, max: 1 });
  const maxTokens = finiteNumber(input.maxTokens, { label: "max_tokens", min: 1, max: 131072, integer: true });
  const presencePenalty = finiteNumber(input.presencePenalty, { label: "presence_penalty", min: -2, max: 2 });
  const frequencyPenalty = finiteNumber(input.frequencyPenalty, { label: "frequency_penalty", min: -2, max: 2 });
  const seed = finiteNumber(input.seed, { label: "seed", min: 0, max: Number.MAX_SAFE_INTEGER, integer: true });
  if (temperature !== undefined) parameters.temperature = temperature;
  if (topP !== undefined) parameters.top_p = topP;
  if (maxTokens !== undefined) parameters.max_tokens = maxTokens;
  if (presencePenalty !== undefined) parameters.presence_penalty = presencePenalty;
  if (frequencyPenalty !== undefined) parameters.frequency_penalty = frequencyPenalty;
  if (seed !== undefined) parameters.seed = seed;
  if (input.responseFormat === "json_object") parameters.response_format = { type: "json_object" };
  if (Array.isArray(input.stop) && input.stop.filter(Boolean).length) parameters.stop = input.stop.filter(Boolean).slice(0, 4);
  if (input.thinking === "on") {
    parameters.enable_thinking = true;
    const budget = finiteNumber(input.thinkingBudget, { label: "thinking_budget", min: 1, max: 131072, integer: true });
    if (budget !== undefined) parameters.thinking_budget = budget;
  } else if (input.thinking === "off") {
    parameters.enable_thinking = false;
  }

  return {
    prompt,
    systemPrompt,
    parameters,
    payload: {
      model: input.model || provider.defaultModel,
      messages,
      ...parameters,
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    },
  };
}

function upstreamError(payload, status) {
  return new Error(payload?.error?.message || payload?.message || `模型调用失败（${status}）`);
}

function parseExtraParameters(value) {
  if (!value) return {};
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { throw new Error("extra_parameters 必须是有效 JSON"); }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("extra_parameters 必须是 JSON 对象");
  }
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => !["__proto__", "prototype", "constructor"].includes(key)));
}

function resolveImageProtocol(input, provider) {
  if (input.protocol === "bailian-native" || input.protocol === "openai-compatible") return input.protocol;
  try {
    const host = new URL(provider.baseUrl).hostname;
    if (/(^|\.)aliyuncs\.com$/i.test(host) || /dashscope/i.test(host)) return "bailian-native";
  } catch {}
  return "openai-compatible";
}

function bailianImageEndpoint(baseUrl) {
  const url = new URL(baseUrl);
  let pathname = url.pathname.replace(/\/+$/, "");
  if (/\/services\/aigc\/multimodal-generation\/generation$/i.test(pathname)) return url.toString();
  pathname = pathname
    .replace(/\/compatible-mode\/v1$/i, "/api/v1")
    .replace(/(?<!\/api)\/v1$/i, "/api/v1");
  if (!/\/api\/v1$/i.test(pathname)) pathname = `${pathname}/api/v1`;
  url.pathname = `${pathname}/services/aigc/multimodal-generation/generation`.replace(/\/+/g, "/");
  url.search = "";
  url.hash = "";
  return url.toString();
}

function openAIImageEndpoint(baseUrl, hasImages) {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/images/${hasImages ? "edits" : "generations"}`.replace(/\/+/g, "/");
  url.search = "";
  url.hash = "";
  return url.toString();
}

function summarizeDataUrl(value, attachment, index) {
  if (typeof value !== "string" || !value.startsWith("data:")) return value;
  return `<base64 image ${index + 1} omitted · ${attachment?.name || attachment?.type || "image"}>`;
}

function decodeDataUrl(value, fallbackType = "application/octet-stream") {
  const match = typeof value === "string" ? value.match(/^data:([^;,]+)?;base64,(.+)$/s) : null;
  if (!match) throw new Error("参考图必须是有效的 Base64 Data URL");
  return {
    type: match[1] || fallbackType,
    bytes: Buffer.from(match[2], "base64"),
  };
}

function normalizeImageSize(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  if (/^auto$/i.test(raw)) return "auto";
  const match = raw.match(/^(\d{3,4})\s*[x*×]\s*(\d{3,4})$/i);
  if (!match) throw new Error("size 应使用 宽*高 或 宽x高 格式");
  return `${match[1]}*${match[2]}`;
}

function buildImageRequest(input, provider) {
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt) throw new Error("请输入图像提示词");
  const model = typeof input.model === "string" ? input.model.trim() : "";
  if (!model) throw new Error("请输入图像模型 ID");
  const images = Array.isArray(input.images) ? input.images.filter((item) => item?.dataUrl).slice(0, 3) : [];
  if (images.some((item) => Number(item.size) > 10 * 1024 * 1024)) throw new Error("单张参考图不能超过 10MB");

  const protocol = resolveImageProtocol(input, provider);
  const mode = images.length ? "edit" : "generation";
  const extra = parseExtraParameters(input.extraParameters);
  const n = finiteNumber(input.n, { label: "n", min: 1, max: protocol === "bailian-native" ? 6 : 10, integer: true }) ?? 1;
  const seed = finiteNumber(input.seed, { label: "seed", min: 0, max: 2147483647, integer: true });
  const outputCompression = finiteNumber(input.outputCompression, { label: "output_compression", min: 0, max: 100, integer: true });
  const size = normalizeImageSize(input.size);

  if (protocol === "bailian-native") {
    const parameters = { ...extra };
    if (input.negativePrompt?.trim()) parameters.negative_prompt = input.negativePrompt.trim();
    if (size && size !== "auto") parameters.size = size;
    parameters.n = n;
    if (typeof input.promptExtend === "boolean") parameters.prompt_extend = input.promptExtend;
    if (typeof input.watermark === "boolean") parameters.watermark = input.watermark;
    if (seed !== undefined) parameters.seed = seed;
    const content = [
      ...images.map((item) => ({ image: item.dataUrl })),
      { text: prompt },
    ];
    const payload = {
      model,
      input: { messages: [{ role: "user", content }] },
      parameters,
    };
    return {
      prompt,
      model,
      mode,
      protocol,
      images,
      parameters,
      endpoint: bailianImageEndpoint(provider.baseUrl),
      payload,
      inspectedPayload: {
        ...payload,
        input: {
          messages: [{
            role: "user",
            content: content.map((part, index) => part.image
              ? { image: summarizeDataUrl(part.image, images[index], index) }
              : part),
          }],
        },
      },
    };
  }

  const parameters = { ...extra, model, prompt, n };
  if (size) parameters.size = size.replace("*", "x");
  for (const [inputKey, apiKey] of [
    ["quality", "quality"],
    ["background", "background"],
    ["outputFormat", "output_format"],
    ["responseFormat", "response_format"],
    ["moderation", "moderation"],
    ["inputFidelity", "input_fidelity"],
    ["user", "user"],
  ]) {
    if (typeof input[inputKey] === "string" && input[inputKey].trim()) parameters[apiKey] = input[inputKey].trim();
  }
  if (outputCompression !== undefined) parameters.output_compression = outputCompression;
  const mask = input.mask?.dataUrl ? input.mask : null;
  return {
    prompt,
    model,
    mode,
    protocol,
    images,
    mask,
    parameters,
    endpoint: openAIImageEndpoint(provider.baseUrl, images.length > 0),
    payload: parameters,
    inspectedPayload: images.length ? {
      ...parameters,
      image: images.map((item, index) => summarizeDataUrl(item.dataUrl, item, index)),
      ...(mask ? { mask: summarizeDataUrl(mask.dataUrl, mask, 0) } : {}),
    } : parameters,
  };
}

function imageUrlsFrom(payload, outputFormat = "png") {
  const results = [];
  const qwenContent = payload?.output?.choices?.[0]?.message?.content;
  if (Array.isArray(qwenContent)) {
    for (const item of qwenContent) if (item?.image) results.push(item.image);
  }
  if (Array.isArray(payload?.output?.results)) {
    for (const item of payload.output.results) if (item?.url) results.push(item.url);
  }
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      if (item?.url) results.push(item.url);
      else if (item?.b64_json) results.push(`data:image/${outputFormat || "png"};base64,${item.b64_json}`);
    }
  }
  return [...new Set(results)];
}

const ASSET_MAX_BYTES = 250 * 1024 * 1024;
const ASSET_EXTENSIONS = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["video/quicktime", "mov"],
]);

function mediaTypeFromUrl(value, fallback) {
  try {
    const pathname = new URL(value).pathname.toLowerCase();
    if (pathname.endsWith(".webp")) return "image/webp";
    if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
    if (pathname.endsWith(".gif")) return "image/gif";
    if (pathname.endsWith(".webm")) return "video/webm";
    if (pathname.endsWith(".mov")) return "video/quicktime";
    if (pathname.endsWith(".mp4")) return "video/mp4";
  } catch {}
  return fallback;
}

async function archiveAssetRecord(asset) {
  if (!asset) throw new Error("资产不存在");
  if (asset.localFile && fs.existsSync(path.join(storageInfo.assetsDirectory, path.basename(asset.localFile)))) return asset;

  let bytes;
  let mimeType;
  const dataMatch = asset.mediaUrl.match(/^data:([^;,]+)?;base64,(.+)$/s);
  if (dataMatch) {
    mimeType = dataMatch[1] || (asset.kind === "video" ? "video/mp4" : "image/png");
    bytes = Buffer.from(dataMatch[2], "base64");
  } else {
    const parsed = new URL(asset.mediaUrl);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error("当前资产不是可归档的 HTTP 媒体地址");
    const upstream = await fetch(parsed);
    if (!upstream.ok) throw new Error(`媒体归档失败（${upstream.status}）`);
    const declaredBytes = Number(upstream.headers.get("content-length")) || 0;
    if (declaredBytes > ASSET_MAX_BYTES) throw new Error("媒体文件超过 250MB 本地归档上限");
    mimeType = upstream.headers.get("content-type")?.split(";")[0] || mediaTypeFromUrl(asset.mediaUrl, asset.kind === "video" ? "video/mp4" : "image/png");
    bytes = Buffer.from(await upstream.arrayBuffer());
  }
  if (!bytes.length) throw new Error("媒体地址没有返回有效内容");
  if (bytes.length > ASSET_MAX_BYTES) throw new Error("媒体文件超过 250MB 本地归档上限");

  const extension = ASSET_EXTENSIONS.get(mimeType) || (asset.kind === "video" ? "mp4" : "png");
  const localFile = `${asset.id}.${extension}`;
  fs.writeFileSync(path.join(storageInfo.assetsDirectory, localFile), bytes, { mode: 0o600 });
  return markAssetLocal(asset.id, { localFile, mimeType, byteSize: bytes.length });
}

function sendAssetMedia(response, asset) {
  if (!asset?.localFile) return json(response, 404, { error: "资产尚未保存到本地" });
  const safeName = path.basename(asset.localFile);
  const filePath = path.join(storageInfo.assetsDirectory, safeName);
  if (!fs.existsSync(filePath)) return json(response, 404, { error: "本地资产文件不存在" });
  response.writeHead(200, {
    ...CORS_HEADERS,
    "content-type": asset.mimeType || (asset.kind === "video" ? "video/mp4" : "image/png"),
    "content-length": fs.statSync(filePath).size,
    "cache-control": "private, max-age=31536000, immutable",
  });
  fs.createReadStream(filePath).pipe(response);
}

function archiveImageReferences(images, runId) {
  return images.map((item, index) => {
    const metadata = {
      name: item.name || `参考图 ${index + 1}`,
      type: item.type || "image/png",
      size: Number(item.size) || null,
    };
    try {
      const file = decodeDataUrl(item.dataUrl, item.type);
      if (!file.type.startsWith("image/")) throw new Error("参考素材不是图像文件");
      const extension = ASSET_EXTENSIONS.get(file.type) || "png";
      const localFile = `${runId}-reference-${index + 1}.${extension}`;
      fs.writeFileSync(path.join(storageInfo.referencesDirectory, localFile), file.bytes, { mode: 0o600 });
      return { ...metadata, type: file.type, size: metadata.size || file.bytes.length, byteSize: file.bytes.length, localFile };
    } catch (error) {
      console.warn(`[reference] image archive ${index + 1}: ${error.message}`);
      return metadata;
    }
  });
}

function removeArchivedImageReferences(references) {
  for (const reference of references || []) {
    if (!reference.localFile) continue;
    const filePath = path.join(storageInfo.referencesDirectory, path.basename(reference.localFile));
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (error) {
      console.warn(`[reference] rollback cleanup: ${error.message}`);
    }
  }
}

function publicImageRun(run) {
  if (!run) return run;
  return {
    ...run,
    inputImages: (run.inputImages || []).map(({ localFile, ...reference }, index) => ({
      ...reference,
      archived: Boolean(localFile),
      mediaPath: localFile ? `/api/image-runs/${encodeURIComponent(run.id)}/references/${index}` : null,
    })),
  };
}

function sendImageReference(response, run, index) {
  const reference = run?.inputImages?.[index];
  if (!reference?.localFile) return json(response, 404, { error: "这张历史参考图没有本地归档" });
  const filePath = path.join(storageInfo.referencesDirectory, path.basename(reference.localFile));
  if (!fs.existsSync(filePath)) return json(response, 404, { error: "本地参考图文件不存在" });
  response.writeHead(200, {
    ...CORS_HEADERS,
    "content-type": reference.type || "image/png",
    "content-length": fs.statSync(filePath).size,
    "cache-control": "private, max-age=31536000, immutable",
  });
  fs.createReadStream(filePath).pipe(response);
}

async function completeImage(input) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const request = buildImageRequest(input, provider);
  const headers = { Authorization: `Bearer ${provider.apiKey}` };
  let body;
  if (request.protocol === "openai-compatible" && request.images.length) {
    const form = new FormData();
    for (const [key, value] of Object.entries(request.parameters)) {
      if (value === undefined || value === null) continue;
      form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
    request.images.forEach((item, index) => {
      const file = decodeDataUrl(item.dataUrl, item.type);
      form.append("image[]", new Blob([file.bytes], { type: file.type }), item.name || `reference-${index + 1}.png`);
    });
    if (request.mask) {
      const mask = decodeDataUrl(request.mask.dataUrl, request.mask.type);
      form.append("mask", new Blob([mask.bytes], { type: mask.type }), request.mask.name || "mask.png");
    }
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(request.payload);
  }

  const startedAt = Date.now();
  const upstream = await fetch(request.endpoint, { method: "POST", headers, body });
  const payload = await upstream.json().catch(() => ({}));
  if (!upstream.ok) throw upstreamError(payload, upstream.status);
  const resultImages = imageUrlsFrom(payload, request.parameters.output_format);
  if (!resultImages.length) throw new Error("模型调用成功，但响应中没有可显示的图像");
  const latencyMs = Date.now() - startedAt;
  const requestId = requestIdFrom(upstream) || payload.request_id || payload.requestId || null;
  const runId = crypto.randomUUID();
  const inputImages = archiveImageReferences(request.images, runId);
  let storedRun;
  try {
    storedRun = saveImageRun({
      id: runId,
      prompt: request.prompt,
      model: request.model,
      mode: request.mode,
      protocol: request.protocol,
      inputImages,
      request: {
        method: "POST",
        url: request.endpoint,
        headers: { Authorization: "Bearer <saved API key>", "Content-Type": headers["Content-Type"] || "multipart/form-data" },
        body: request.inspectedPayload,
      },
      parameters: request.parameters,
      response: payload,
      resultImages,
      usage: payload.usage || null,
      latencyMs,
      requestId,
    });
  } catch (error) {
    removeArchivedImageReferences(inputImages);
    throw error;
  }
  const run = publicImageRun(storedRun);
  const assets = listAssetsBySource("image", run.id);
  await Promise.allSettled(assets.map((asset) => archiveAssetRecord(asset)));
  return { run, assets: listAssetsBySource("image", run.id) };
}

const VIDEO_REGIONS = new Set([
  "cn-beijing",
  "ap-southeast-1",
  "ap-northeast-1",
  "eu-central-1",
  "us-east-1",
]);
const VIDEO_MEDIA_TYPES = new Set([
  "first_frame",
  "last_frame",
  "reference_image",
  "reference_video",
  "reference_audio",
  "file",
  "link",
]);
const VIDEO_IMAGE_TYPES = new Set(["first_frame", "last_frame", "reference_image"]);

function videoHost(provider, region) {
  if (!VIDEO_REGIONS.has(region)) throw new Error("region 不是 Wan 3.0 支持的地域");
  const workspaceId = provider.workspaceId?.trim();
  if (!workspaceId) throw new Error("请先在设置中配置 Workspace ID");
  return `https://${workspaceId}.${region}.maas.aliyuncs.com`;
}

function videoEndpoints(provider, region) {
  const host = videoHost(provider, region);
  return {
    create: `${host}/api/v1/services/aigc/video-generation/video-synthesis`,
    query: `${host}/api/v1/tasks`,
  };
}

function summarizeVideoMedia(media) {
  return media.map((item, index) => ({
    type: item.type,
    url: item.url.startsWith("data:")
      ? `<base64 image ${index + 1} omitted · ${item.name || item.type}>`
      : item.url,
    ...(item.name ? { name: item.name } : {}),
    ...(item.size ? { size: item.size } : {}),
  }));
}

function buildVideoRequest(input, provider) {
  const model = typeof input.model === "string" ? input.model.trim() : "";
  if (!model) throw new Error("请输入视频模型 ID");
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (prompt.length > 20000) throw new Error("prompt 不能超过 20000 个字符");
  const mode = typeof input.mode === "string" ? input.mode : "text";
  const region = typeof input.region === "string" ? input.region : "cn-beijing";
  const endpoints = videoEndpoints(provider, region);
  const media = (Array.isArray(input.media) ? input.media : [])
    .filter((item) => item?.url?.trim())
    .map((item) => ({
      type: item.type,
      url: item.url.trim(),
      name: typeof item.name === "string" ? item.name : "",
      size: Number(item.size) || 0,
      uploadedModel: typeof item.uploadedModel === "string" ? item.uploadedModel : "",
    }));
  if (!prompt && !media.length) throw new Error("prompt 与 media 至少填写一项");
  for (const item of media) {
    if (!VIDEO_MEDIA_TYPES.has(item.type)) throw new Error(`不支持的 media.type：${item.type}`);
    if (item.url.startsWith("data:") && !VIDEO_IMAGE_TYPES.has(item.type)) {
      throw new Error(`${item.type} 不能直接发送 Base64，请先上传到百炼临时存储`);
    }
    if (item.url.startsWith("data:")) {
      const localImage = decodeUploadDataUrl(item.url, "image/png");
      if (!/^image\/(jpeg|png|bmp|webp)$/i.test(localImage.type)) throw new Error(`${item.type} 的图片格式不受支持`);
      if (localImage.bytes.length > 20 * 1024 * 1024) throw new Error(`${item.type} 不能超过 20MB`);
    }
    if (item.url.startsWith("oss://") && item.uploadedModel && item.uploadedModel !== model) {
      throw new Error(`${item.name || item.type} 的临时 URL 绑定了模型 ${item.uploadedModel}，请按当前模型重新上传`);
    }
  }

  const count = (type) => media.filter((item) => item.type === type).length;
  if (count("first_frame") > 1 || count("last_frame") > 1) throw new Error("首帧和尾帧最多各 1 张");
  if (count("reference_image") > 10) throw new Error("参考图片最多 10 张");
  if (count("reference_video") > 5) throw new Error("参考视频最多 5 个");
  if (count("reference_audio") > 5) throw new Error("参考音频最多 5 个");
  if (count("file") > 1 || count("link") > 1 || (count("file") && count("link"))) {
    throw new Error("文件与网页最多选择一种，且最多 1 个");
  }
  const hasFrame = count("first_frame") || count("last_frame");
  const hasReference = media.some((item) => item.type.startsWith("reference_") || item.type === "file" || item.type === "link");
  if (hasFrame && hasReference) throw new Error("首尾帧模式不能和参考素材、文件或网页混用");
  if (mode === "first" && count("first_frame") !== 1) throw new Error("首帧生视频需要 1 张 first_frame");
  if (mode === "first-last" && (count("first_frame") !== 1 || count("last_frame") !== 1)) {
    throw new Error("首尾帧生视频需要同时提供 first_frame 与 last_frame");
  }
  if ((mode === "edit" || mode === "extend") && !count("reference_video")) {
    throw new Error(`${mode === "extend" ? "视频延长" : "视频编辑"}需要 reference_video`);
  }
  if (mode === "document" && !(count("file") || count("link"))) throw new Error("文件 / 网页模式需要有效素材");

  const extra = parseExtraParameters(input.extraParameters);
  const resolution = ["1080P", "720P", "480P"].includes(input.resolution) ? input.resolution : "1080P";
  let ratio = ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"].includes(input.ratio) ? input.ratio : "adaptive";
  if (mode === "extend") ratio = "adaptive";
  const duration = input.smartDuration
    ? -1
    : finiteNumber(input.duration, { label: "duration", min: 2, max: 30, integer: true }) ?? 5;
  const seed = finiteNumber(input.seed, { label: "seed", min: 0, max: 2147483647, integer: true });
  const parameters = {
    ...extra,
    resolution,
    ratio,
    duration,
    audio: typeof input.audio === "boolean" ? input.audio : true,
    prompt_extend: typeof input.promptExtend === "boolean" ? input.promptExtend : true,
    watermark: typeof input.watermark === "boolean" ? input.watermark : false,
  };
  if (seed !== undefined) parameters.seed = seed;
  const payload = {
    model,
    input: {
      ...(prompt ? { prompt } : {}),
      ...(media.length ? { media: media.map(({ type, url }) => ({ type, url })) } : {}),
    },
    parameters,
  };
  const hasOssMedia = media.some((item) => item.url.startsWith("oss://"));
  return {
    model,
    prompt,
    mode,
    region,
    media,
    parameters,
    payload,
    inspectedPayload: {
      ...payload,
      input: {
        ...payload.input,
        ...(media.length ? { media: summarizeVideoMedia(media).map(({ type, url }) => ({ type, url })) } : {}),
      },
    },
    createEndpoint: endpoints.create,
    queryEndpoint: endpoints.query,
    hasOssMedia,
  };
}

function decodeUploadDataUrl(value, fallbackType = "application/octet-stream") {
  const match = typeof value === "string" ? value.match(/^data:([^;,]+)?;base64,(.+)$/s) : null;
  if (!match) throw new Error("上传内容必须是有效的 Base64 Data URL");
  return { type: match[1] || fallbackType, bytes: Buffer.from(match[2], "base64") };
}

function uploadPolicyBase(region) {
  return region === "cn-beijing" ? "https://dashscope.aliyuncs.com" : "https://dashscope-intl.aliyuncs.com";
}

function decodeUploadHeader(value, fallback = "") {
  if (typeof value !== "string" || !value) return fallback;
  try { return decodeURIComponent(value); } catch { return value; }
}

async function writeUploadToTemporaryFile(request, maxBytes) {
  const temporaryPath = path.join(os.tmpdir(), `yingyan-video-upload-${crypto.randomUUID()}`);
  let receivedBytes = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      receivedBytes += chunk.length;
      if (receivedBytes > maxBytes) return callback(new Error(`当前素材不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB`));
      callback(null, chunk);
    },
  });
  try {
    await pipeline(request, limiter, fs.createWriteStream(temporaryPath, { flags: "wx" }));
    if (!receivedBytes) throw new Error("上传文件为空");
    return { temporaryPath, receivedBytes };
  } catch (error) {
    fs.rmSync(temporaryPath, { force: true });
    throw error;
  }
}

async function uploadVideoAsset(request) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const model = decodeUploadHeader(request.headers["x-upload-model"]).trim();
  if (!model) throw new Error("上传前请填写视频模型 ID");
  const region = decodeUploadHeader(request.headers["x-upload-region"], "cn-beijing");
  if (!VIDEO_REGIONS.has(region)) throw new Error("region 不是 Wan 3.0 支持的地域");
  const name = decodeUploadHeader(request.headers["x-upload-name"], "upload.bin").slice(-180);
  const mediaType = decodeUploadHeader(request.headers["x-upload-media-type"], "file");
  if (!VIDEO_MEDIA_TYPES.has(mediaType) || mediaType === "link") throw new Error("不支持的本地上传类型");
  const maxMb = mediaType === "reference_audio" ? 15 : VIDEO_IMAGE_TYPES.has(mediaType) ? 20 : 100;
  const declaredSize = Number(request.headers["x-upload-size"]) || Number(request.headers["content-length"]) || 0;
  if (declaredSize > maxMb * 1024 * 1024) throw new Error(`当前素材不能超过 ${maxMb}MB`);
  const fileType = typeof request.headers["content-type"] === "string" ? request.headers["content-type"].split(";")[0].trim() : "application/octet-stream";
  const { temporaryPath, receivedBytes } = await writeUploadToTemporaryFile(request, maxMb * 1024 * 1024);

  try {
    const policyUrl = new URL("/api/v1/uploads", uploadPolicyBase(region));
    policyUrl.searchParams.set("action", "getPolicy");
    policyUrl.searchParams.set("model", model);
    const policyResponse = await fetch(policyUrl, {
      headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
    });
    const policyPayload = await policyResponse.json().catch(() => ({}));
    if (!policyResponse.ok) throw upstreamError(policyPayload, policyResponse.status);
    const policy = policyPayload.data;
    if (!policy?.upload_host || !policy?.upload_dir) throw new Error("百炼未返回有效的文件上传凭证");
    if (Number(policy.max_file_size_mb) > 0 && receivedBytes > Number(policy.max_file_size_mb) * 1024 * 1024) {
      throw new Error(`当前模型的临时上传上限为 ${policy.max_file_size_mb}MB`);
    }

    const safeName = name.replace(/[^\p{L}\p{N}._-]+/gu, "_") || "upload.bin";
    const key = `${policy.upload_dir}/${crypto.randomUUID()}-${safeName}`;
    const form = new FormData();
    form.append("OSSAccessKeyId", policy.oss_access_key_id);
    form.append("Signature", policy.signature);
    form.append("policy", policy.policy);
    form.append("x-oss-object-acl", policy.x_oss_object_acl);
    form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite);
    form.append("key", key);
    form.append("success_action_status", "200");
    form.append("file", await fs.openAsBlob(temporaryPath, { type: fileType }), safeName);
    const uploadResponse = await fetch(policy.upload_host, { method: "POST", body: form });
    if (!uploadResponse.ok) {
      const message = await uploadResponse.text().catch(() => "");
      throw new Error(message || `临时文件上传失败（${uploadResponse.status}）`);
    }
    return {
      url: `oss://${key}`,
      name,
      mimeType: fileType,
      size: receivedBytes,
      uploadedModel: model,
      expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    };
  } finally {
    try { fs.rmSync(temporaryPath, { force: true }); } catch (error) {
      console.warn(`[video-upload] temporary cleanup: ${error.message}`);
    }
  }
}

async function createVideoTask(input) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const request = buildVideoRequest(input, provider);
  const headers = {
    Authorization: `Bearer ${provider.apiKey}`,
    "Content-Type": "application/json",
    "X-DashScope-Async": "enable",
    ...(request.hasOssMedia ? { "X-DashScope-OssResourceResolve": "enable" } : {}),
  };
  const startedAt = Date.now();
  const upstream = await fetch(request.createEndpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(request.payload),
  });
  const payload = await upstream.json().catch(() => ({}));
  if (!upstream.ok) throw upstreamError(payload, upstream.status);
  const taskId = payload.output?.task_id;
  if (!taskId) throw new Error("任务创建成功，但响应中没有 task_id");
  const latencyMs = Date.now() - startedAt;
  const requestId = payload.request_id || requestIdFrom(upstream);
  const inspectedHeaders = {
    Authorization: "Bearer <saved API key>",
    "Content-Type": "application/json",
    "X-DashScope-Async": "enable",
    ...(request.hasOssMedia ? { "X-DashScope-OssResourceResolve": "enable" } : {}),
  };
  const run = saveVideoRun({
    prompt: request.prompt,
    model: request.model,
    mode: request.mode,
    region: request.region,
    taskId,
    taskStatus: payload.output?.task_status || "PENDING",
    inputMedia: summarizeVideoMedia(request.media),
    request: { method: "POST", url: request.createEndpoint, headers: inspectedHeaders, body: request.inspectedPayload },
    parameters: request.parameters,
    response: { creation: payload, latest: payload },
    latencyMs,
    requestId,
    createEndpoint: request.createEndpoint,
    queryEndpoint: `${request.queryEndpoint}/${taskId}`,
  });
  return { run };
}

async function refreshVideoTask(id) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const run = getVideoRun(id);
  if (!run) throw new Error("视频调用记录不存在");
  const upstream = await fetch(run.queryEndpoint, {
    headers: { Authorization: `Bearer ${provider.apiKey}` },
  });
  const payload = await upstream.json().catch(() => ({}));
  if (!upstream.ok) throw upstreamError(payload, upstream.status);
  const output = payload.output || {};
  const taskStatus = output.task_status || run.taskStatus;
  const terminal = ["SUCCEEDED", "FAILED", "CANCELED", "UNKNOWN"].includes(taskStatus);
  const latencyMs = terminal ? Math.max(0, Date.now() - new Date(run.createdAt).getTime()) : run.latencyMs;
  const updated = updateVideoRun(id, {
    taskStatus,
    response: { creation: run.response?.creation || run.response?.latest || null, latest: payload },
    videoUrl: output.video_url || run.videoUrl,
    usage: payload.usage || run.usage,
    latencyMs,
    requestId: payload.request_id || requestIdFrom(upstream) || run.requestId,
    errorCode: output.code || payload.code || null,
    errorMessage: output.message || payload.message || null,
  });
  if (updated.videoUrl) {
    const [asset] = listAssetsBySource("video", updated.id);
    if (asset) await archiveAssetRecord(asset).catch((error) => console.warn(`[asset] video archive: ${error.message}`));
  }
  return updated;
}

function requestIdFrom(response) {
  return response.headers.get("x-request-id")
    || response.headers.get("request-id")
    || response.headers.get("x-dashscope-request-id")
    || null;
}

function contentToText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => typeof part === "string" ? part : part?.text || part?.value || "").join("");
}

async function openCompletion(provider, payload) {
  const request = () => fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  let response = await request();
  if (!response.ok && payload.stream_options) {
    const errorPayload = await response.json().catch(() => ({}));
    const message = errorPayload?.error?.message || errorPayload?.message || "";
    if (/stream_options|include_usage/i.test(message)) {
      delete payload.stream_options;
      response = await request();
    } else {
      throw upstreamError(errorPayload, response.status);
    }
  }
  return response;
}

function exchangeMeta(input, request, answer, usage, latencyMs, requestId, response) {
  const attachmentMeta = (input.attachments || []).map(({ name, type, size, kind }) => ({ name, type, size, kind }));
  return saveExchange({
    conversationId: input.conversationId,
    title: request.prompt.trim().slice(0, 28),
    model: request.payload.model,
    systemPrompt: request.systemPrompt,
    prompt: request.prompt,
    attachments: attachmentMeta,
    answer,
    request: request.payload,
    parameters: request.parameters,
    response,
    usage,
    latencyMs,
    requestId,
  });
}

async function completeChat(input) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const request = buildCompletionRequest(input, provider, false);
  const startedAt = Date.now();
  const upstream = await openCompletion(provider, request.payload);
  const payload = await upstream.json().catch(() => ({}));
  if (!upstream.ok) throw upstreamError(payload, upstream.status);
  const answer = contentToText(payload.choices?.[0]?.message?.content);
  if (!answer) throw new Error("模型没有返回可显示的文本");
  const latencyMs = Date.now() - startedAt;
  const requestId = requestIdFrom(upstream);
  const conversation = exchangeMeta(input, request, answer, payload.usage || null, latencyMs, requestId, payload);
  return { conversation, usage: payload.usage || null, latencyMs, requestId, request: request.payload, response: payload };
}

async function streamChat(input, response) {
  const provider = getProvider({ includeSecret: true });
  if (!provider.apiKey) throw new Error("服务商 API Key 尚未配置");
  const request = buildCompletionRequest(input, provider, true);
  const startedAt = Date.now();
  const upstream = await openCompletion(provider, request.payload);
  if (!upstream.ok) {
    const payload = await upstream.json().catch(() => ({}));
    throw upstreamError(payload, upstream.status);
  }

  response.writeHead(200, {
    ...CORS_HEADERS,
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const requestId = requestIdFrom(upstream);
  sse(response, "meta", { request: request.payload, requestId });

  let answer = "";
  let reasoning = "";
  let usage = null;
  const rawChunks = [];
  const reader = upstream.body?.getReader();
  if (!reader) throw new Error("上游服务未返回可读取的流");
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let chunk;
      try { chunk = JSON.parse(data); } catch { continue; }
      rawChunks.push(chunk);
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices?.[0]?.delta || {};
      const text = contentToText(delta.content);
      const thought = contentToText(delta.reasoning_content || delta.reasoning);
      if (text) {
        answer += text;
        sse(response, "delta", { content: text });
      }
      if (thought) {
        reasoning += thought;
        sse(response, "reasoning", { content: thought });
      }
    }
    if (done) break;
  }

  if (!answer) throw new Error("模型流已结束，但没有返回正文内容");
  const latencyMs = Date.now() - startedAt;
  const responseSummary = { answer, reasoning: reasoning || null, chunks: rawChunks.length };
  const conversation = exchangeMeta(input, request, answer, usage, latencyMs, requestId, responseSummary);
  const assistant = conversation.messages.at(-1);
  sse(response, "done", {
    conversationId: conversation.id,
    message: assistant,
    usage,
    latencyMs,
    requestId,
    reasoning: reasoning || null,
    rawChunkCount: rawChunks.length,
  });
  response.end();
}

export async function handleApi(request, response) {
  if (request.method === "OPTIONS") return json(response, 204, {});
  const url = new URL(request.url, "http://127.0.0.1");

  try {
    if (request.method === "GET" && url.pathname === "/api/health") {
      return json(response, 200, { ok: true, database: storageInfo.databasePath, stats: getDatabaseStats() });
    }
    if (request.method === "GET" && url.pathname === "/api/settings/provider") {
      return json(response, 200, getProvider());
    }
    if (request.method === "PUT" && url.pathname === "/api/settings/provider") {
      const body = await readBody(request);
      validateProvider(body);
      return json(response, 200, saveProvider(body));
    }
    if (request.method === "POST" && url.pathname === "/api/settings/provider/test") {
      const candidate = await readBody(request);
      const models = await fetchModelCatalog(candidate);
      const provider = { ...getProvider(), ...candidate };
      return json(response, 200, {
        ok: true,
        modelCount: models.length,
        defaultModelAvailable: models.some((model) => model.id === provider.defaultModel),
      });
    }
    if (request.method === "GET" && url.pathname === "/api/models") {
      return json(response, 200, { models: await fetchModelCatalog() });
    }
    if (request.method === "GET" && url.pathname === "/api/conversations") {
      return json(response, 200, { conversations: listConversations() });
    }
    if (request.method === "GET" && url.pathname === "/api/image-runs") {
      return json(response, 200, { runs: listImageRuns() });
    }
    if (request.method === "GET" && /^\/api\/image-runs\/[^/]+\/references\/\d+$/.test(url.pathname)) {
      const parts = url.pathname.split("/");
      const run = getImageRun(decodeURIComponent(parts[3]));
      return sendImageReference(response, run, Number(parts[5]));
    }
    if (request.method === "GET" && url.pathname === "/api/video-runs") {
      return json(response, 200, { runs: listVideoRuns() });
    }
    if (request.method === "GET" && url.pathname === "/api/assets") {
      return json(response, 200, { assets: listAssets(url.searchParams.get("kind") || "all") });
    }
    if (request.method === "GET" && /^\/api\/assets\/[^/]+\/media$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split("/").at(-2));
      return sendAssetMedia(response, getAsset(id));
    }
    if (request.method === "POST" && /^\/api\/assets\/[^/]+\/archive$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split("/").at(-2));
      const asset = getAsset(id);
      return asset
        ? json(response, 200, await archiveAssetRecord(asset))
        : json(response, 404, { error: "资产不存在" });
    }
    if (request.method === "DELETE" && /^\/api\/assets\/[^/]+$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      const deleted = deleteAsset(id);
      return deleted
        ? json(response, 200, { ok: true, id, kind: deleted.kind, localFileRemoved: deleted.localFileRemoved })
        : json(response, 404, { error: "资产不存在" });
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/assets/")) {
      const asset = getAsset(decodeURIComponent(url.pathname.split("/").pop()));
      return asset ? json(response, 200, asset) : json(response, 404, { error: "资产不存在" });
    }
    if (request.method === "POST" && url.pathname === "/api/videos/upload") {
      return json(response, 200, await uploadVideoAsset(request));
    }
    if (request.method === "POST" && url.pathname === "/api/videos/tasks") {
      return json(response, 200, await createVideoTask(await readBody(request)));
    }
    if (request.method === "POST" && /^\/api\/video-runs\/[^/]+\/refresh$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split("/").at(-2));
      return json(response, 200, await refreshVideoTask(id));
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/api/video-runs/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      return deleteVideoRun(id)
        ? json(response, 200, { ok: true, id })
        : json(response, 404, { error: "视频调用记录不存在" });
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/video-runs/")) {
      const run = getVideoRun(decodeURIComponent(url.pathname.split("/").pop()));
      return run ? json(response, 200, run) : json(response, 404, { error: "视频调用记录不存在" });
    }
    if (request.method === "POST" && url.pathname === "/api/images/generate") {
      return json(response, 200, await completeImage(await readBody(request)));
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/api/image-runs/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      return deleteImageRun(id)
        ? json(response, 200, { ok: true, id })
        : json(response, 404, { error: "图像调用记录不存在" });
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/image-runs/")) {
      const run = getImageRun(decodeURIComponent(url.pathname.split("/").pop()));
      return run ? json(response, 200, publicImageRun(run)) : json(response, 404, { error: "图像调用记录不存在" });
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/api/conversations/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop());
      return deleteConversation(id)
        ? json(response, 200, { ok: true, id })
        : json(response, 404, { error: "对话不存在" });
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/conversations/")) {
      const conversation = getConversation(decodeURIComponent(url.pathname.split("/").pop()));
      return conversation ? json(response, 200, conversation) : json(response, 404, { error: "对话不存在" });
    }
    if (request.method === "POST" && url.pathname === "/api/chat/stream") {
      return await streamChat(await readBody(request), response);
    }
    if (request.method === "POST" && url.pathname === "/api/chat") {
      return json(response, 200, await completeChat(await readBody(request)));
    }
    return json(response, 404, { error: "接口不存在" });
  } catch (error) {
    console.error(`[api] ${request.method} ${url.pathname}:`, error.message);
    if (response.headersSent) {
      sse(response, "error", { error: error.message || "流式请求处理失败" });
      return response.end();
    }
    return json(response, 400, { error: error.message || "请求处理失败" });
  }
}
