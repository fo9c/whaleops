import { aspectRatioLabel } from "../server/shot-timeline-prompt.mjs";
import { enforceRemakeNoSubtitles, sanitizeRemakeVisualText } from "../server/remake-prompt-policy.mjs";

export const REMAKE_VERSION = 2;

export function remakeAnalysisForUse(analysis) {
  if (!analysis) return analysis;
  return {
    ...analysis,
    evidenceWarnings: Array.isArray(analysis.evidenceWarnings) ? analysis.evidenceWarnings.filter(item => typeof item === 'string') : [],
    ...(analysis.replicaPrompt != null ? { replicaPrompt: enforceRemakeNoSubtitles(analysis.replicaPrompt) } : {}),
    ...(analysis.prompt != null ? { prompt: enforceRemakeNoSubtitles(analysis.prompt) } : {}),
    sections: (Array.isArray(analysis.sections) ? analysis.sections : []).filter(section => section && typeof section === 'object').map((section, index) => ({
      ...section,
      title: sanitizeRemakeVisualText(section.title) || `片段 ${index + 1}`,
      visual: sanitizeRemakeVisualText(section.visual),
      prompt: sanitizeRemakeVisualText(section.prompt),
    })),
  };
}

export function effectiveGenerationPrompt(project) {
  return enforceRemakeNoSubtitles(project?.promptOverride ?? generationPrompt(project));
}

// Project records keep the reviewed content and call references. Provider usage
// stays in server audit events, not inside the project document's token filter.
export function revisionForStorage(result) {
  if (!result || typeof result !== "object") return null;
  const fields = ["prompt", "sections", "copyText", "changeSummary", "model", "operationId", "requestId", "providerCallCount", "latencyMs"];
  const safe = Object.fromEntries(fields.filter(key => result[key] !== undefined).map(key => [key, result[key]]));
  return remakeAnalysisForUse(safe);
}

export function replacementChanges(project) {
  const changes = project?.changes || {};
  return {
    product: changes.product?.enabled ? {
      enabled: true,
      description: String(changes.product.description || "").trim(),
      materialId: changes.product.materialId || "",
    } : { enabled: false },
    copy: changes.copy?.enabled ? {
      enabled: true,
      topic: String(changes.copy.topic || "").trim(),
      productName: String(changes.copy.productName || "").trim(),
      text: String(changes.copy.text ?? project.transcript ?? ""),
    } : { enabled: false },
  };
}

export function hasReplacementChanges(project) {
  const { product, copy } = replacementChanges(project);
  return product.enabled || Boolean(copy.enabled && (
    copy.topic || copy.productName || copy.text.trim() !== String(project?.transcript || "").trim()
  ));
}

export function replacementSignature(project) {
  return JSON.stringify({ prompt: project?.basePrompt || "", changes: replacementChanges(project) });
}

// Recognition sees every detected shot. Video generation has a separate ten-image
// limit: cover semantic sections first, then fill gaps with real shot evidence.
export function generationReferences(project, limit = 10) {
  const materials = project?.materials || [];
  const product = replacementChanges(project).product;
  const target = product.enabled && product.materialId
    ? materials.find(item => item.id === product.materialId) : null;
  const frames = (project?.keyframeIds || []).map(id => materials.find(item => item.id === id)).filter(Boolean);
  const capacity = Math.max(0, limit - (target ? 1 : 0));
  const selected = new Map();
  for (const section of project?.analysis?.sections || []) {
    if (selected.size >= capacity) break;
    const candidates = frames.filter(frame => section.shotIds?.includes(frame.id)
      || (frame.time >= section.start && frame.time < section.end));
    const midpoint = (section.start + section.end) / 2;
    const frame = candidates.sort((a, b) => Math.abs(a.time - midpoint) - Math.abs(b.time - midpoint))[0];
    if (frame) selected.set(frame.id, frame);
  }
  while (selected.size < Math.min(capacity, frames.length)) {
    const remaining = frames.filter(frame => !selected.has(frame.id));
    const frame = remaining.sort((a, b) => {
      const distance = item => selected.size ? Math.min(...[...selected.values()].map(other => Math.abs((item.time || 0) - (other.time || 0)))) : -(item.time || 0);
      return distance(b) - distance(a);
    })[0];
    if (!frame) break;
    selected.set(frame.id, frame);
  }
  return [...(target ? [{ ...target, purpose: "product" }] : []),
    ...[...selected.values()].sort((a, b) => a.time - b.time).map(frame => ({ ...frame, purpose: "source" }))];
}

export function outputRatio(project) {
  const selected = project?.settings?.ratio || "adaptive";
  if (selected !== "adaptive") return selected;
  const ratio = aspectRatioLabel(project?.source?.width, project?.source?.height);
  return ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"].includes(ratio) ? ratio : "adaptive";
}

export function generationPrompt(project) {
  const prompt = String(project?.finalPrompt || project?.basePrompt || "").trim();
  if (!prompt) return "";
  const sourceDuration = Number(project?.source?.duration) || 1;
  const duration = Number(project?.settings?.duration) || Math.round(sourceDuration);
  const scale = duration / sourceDuration;
  const ratio = project?.settings?.ratio === "adaptive"
    ? aspectRatioLabel(project.source?.width, project.source?.height) : project.settings?.ratio;
  const seconds = n => String(Math.round(n * 10) / 10);
  const timed = prompt.replace(/【(\d+(?:\.\d+)?)秒[–—-](\d+(?:\.\d+)?)秒】/g,
    (_, start, end) => `【${seconds(Number(start) * scale)}秒–${seconds(Number(end) * scale)}秒】`)
    .replace(/生成一条总时长\s*[\d.]+秒、画幅比例\s*[^\s，。]+\s*的(?:仿制)?视频。/,
      `生成一条总时长 ${duration}秒、画幅比例 ${ratio} 的仿制视频。`);
  const refs = generationReferences(project);
  const product = replacementChanges(project).product;
  const roles = refs.map((item, i) => item.purpose === "product"
    ? `图${i + 1}是本次目标产品的唯一外观参考，保持其形状、结构、颜色和材质；不复制图片上的字幕、贴字和宣传文字层。`
    : `图${i + 1}是原片 ${seconds(item.time || 0)}秒附近的画面，仅参考未修改的人物、场景、构图和动作${product.enabled ? "，不要继承原产品外观" : ""}；忽略画面上的字幕、贴字、标题和水印，不得复制到新视频。`);
  return enforceRemakeNoSubtitles(`${timed}\n\n【生成参考素材】\n${roles.join("\n")}\n${product.enabled && product.description ? `新产品描述：${sanitizeRemakeVisualText(product.description)}\n` : ""}以以上审核后的内容为准，仅替换明确指定的内容，保持未修改的视觉主体、场景、动作与片段顺序；参考图上的后期文字层不属于保留内容。\n【输出设置】\n${duration}秒，${ratio}，${project.settings?.quality || "720P"}。${project.settings?.audio === false ? "不生成音频。" : "生成与审核后文案相匹配的同步音频，口播文案只用于发声。"}`);
}
