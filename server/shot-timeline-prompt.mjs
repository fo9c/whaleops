export const NO_VISIBLE_TEXT_PROMPT = "全片统一约定：口播只通过声音呈现，画面禁止生成字幕、标题、价格文字、CTA、品牌水印或其他可读字符。";

const POSITIVE_TEXT_DIRECTION = /(?:出现|显示|呈现|叠加|弹出|浮现|打出|写入|写有|带有)[^。！？；\n]{0,36}(?:字幕|文字|文案|标题|价格|cta|标语|水印|[“\"][^”\"]+[”\"])/i;

export function removePositiveTextDirections(value) {
  const source = String(value || "").trim();
  return source
    .split(/(?<=[。！？；\n])/u)
    .filter((part) => !POSITIVE_TEXT_DIRECTION.test(part))
    .join("")
    .trim();
}

const CHINESE_VISUAL_TERM_REPLACEMENTS = [
  [/depth[\s-]+of[\s-]+field/gi, "景深"],
  [/tracking[\s-]+shot/gi, "跟拍镜头"],
  [/medium[\s-]+shot/gi, "中景"],
  [/close[\s-]+up/gi, "特写"],
  [/wide[\s-]+shot/gi, "全景"],
  [/slow[\s-]+motion/gi, "慢动作"],
  [/soft[\s-]+light/gi, "柔光"],
  [/warm[\s-]+tone/gi, "暖色调"],
  [/high[\s-]+angle/gi, "俯拍"],
  [/low[\s-]+angle/gi, "仰拍"],
  [/push[\s-]+in/gi, "推镜头"],
  [/handheld/gi, "手持摄影"],
  [/cinematic/gi, "电影感"],
  [/bokeh/gi, "背景虚化"],
  [/pan/gi, "摇镜头"],
  [/tilt/gi, "俯仰镜头"],
];

export function normalizeChineseVisualPrompt(value) {
  let normalized = removePositiveTextDirections(value);
  for (const [pattern, replacement] of CHINESE_VISUAL_TERM_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  normalized = normalized
    .replace(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "$1")
    .replace(/\s*([，。！？；：、])\s*/gu, "$1")
    .replace(/([，。！？；：、])\1+/gu, "$1")
    .replace(/^[\s,.;:!?，。！？；：、-]+|[\s,;:，；：、-]+$/gu, "")
    .trim();
  return normalized || "严格按照该时间段的原视频画面与动作复刻";
}

export function enforceNoVisibleTextPrompt(value) {
  const visualOnly = removePositiveTextDirections(value);
  if (!visualOnly) return NO_VISIBLE_TEXT_PROMPT;
  if (visualOnly.includes(NO_VISIBLE_TEXT_PROMPT)) return visualOnly;
  return `${visualOnly.replace(/[；;\s]+$/u, "")}；${NO_VISIBLE_TEXT_PROMPT}`;
}

export function enforceNoVisibleTextNegative(value) {
  const source = Array.isArray(value)
    ? value.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 39)
    : [];
  const fixed = "任何字幕、标题、价格文字、CTA、品牌水印或其他可读字符";
  return source.some((item) => item === fixed) ? source : [...source, fixed];
}

function secondsLabel(value) {
  const rounded = Math.round(Math.max(0, Number(value) || 0) * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}秒`;
}

function greatestCommonDivisor(left, right) {
  let a = Math.abs(Math.round(left));
  let b = Math.abs(Math.round(right));
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

export function aspectRatioLabel(width, height) {
  const resolvedWidth = Math.max(0, Math.round(Number(width) || 0));
  const resolvedHeight = Math.max(0, Math.round(Number(height) || 0));
  if (!resolvedWidth || !resolvedHeight) return "自适应比例";
  const divisor = greatestCommonDivisor(resolvedWidth, resolvedHeight);
  return `${resolvedWidth / divisor}:${resolvedHeight / divisor}`;
}

export function buildTimedReplicaPrompt({ duration, width, height, sections } = {}) {
  const source = Array.isArray(sections) ? sections : [];
  const lines = [
    `生成一条总时长 ${secondsLabel(duration)}、画幅比例 ${aspectRatioLabel(width, height)} 的仿制视频。`,
    "严格保持原视频的人物与商品、场景顺序、构图、画面动作、动作节奏和原始口播文案，不增加原片没有的情节或动作。",
    NO_VISIBLE_TEXT_PROMPT,
  ];
  for (const section of source) {
    const visual = normalizeChineseVisualPrompt(section?.prompt || section?.visual || "");
    const spoken = String(section?.spokenText || "").trim();
    lines.push(
      `【${secondsLabel(section?.start)}–${secondsLabel(section?.end)}】${String(section?.title || "片段").trim()}`,
      `画面与动作：${visual}`,
      `口播文案：${spoken ? `“${spoken}”` : "无口播，保持原片环境声或静音"}`,
    );
  }
  return lines.join("\n");
}
