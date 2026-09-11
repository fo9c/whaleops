export const NO_VISIBLE_TEXT_PROMPT = "画面保持纯视觉呈现；禁止生成任何字幕、标题、价格文字、CTA、品牌水印或其他可读字符。";

const POSITIVE_TEXT_DIRECTION = /(?:出现|显示|呈现|叠加|弹出|浮现|打出|写入|写有|带有)[^。！？；\n]{0,36}(?:字幕|文字|文案|标题|价格|cta|标语|水印|[“\"][^”\"]+[”\"])/i;

export function enforceNoVisibleTextPrompt(value) {
  const source = String(value || "").trim();
  const visualOnly = source
    .split(/(?<=[。！？；\n])/u)
    .filter((part) => !POSITIVE_TEXT_DIRECTION.test(part))
    .join("")
    .trim();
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
  return `${Math.max(0, Number(value) || 0).toFixed(3)}秒`;
}

export function buildTimedReplicaPrompt({ duration, width, height, sections } = {}) {
  const source = Array.isArray(sections) ? sections : [];
  const lines = [
    `生成一条总时长 ${secondsLabel(duration)}、画幅 ${Number(width) || 0}×${Number(height) || 0} 的仿制视频。`,
    "严格保持原视频的人物与商品、场景顺序、构图、画面动作、动作节奏和原始口播文案，不增加原片没有的情节或动作。",
  ];
  for (const section of source) {
    const visual = enforceNoVisibleTextPrompt(section?.prompt || section?.visual || "");
    const spoken = String(section?.spokenText || "").trim();
    lines.push(
      `【${secondsLabel(section?.start)}–${secondsLabel(section?.end)}】${String(section?.title || "片段").trim()}`,
      `画面与动作：${visual}`,
      `口播文案（仅作为声音，不在画面显示）：${spoken ? `“${spoken}”` : "无口播，保持原片环境声或静音"}`,
    );
  }
  lines.push(NO_VISIBLE_TEXT_PROMPT);
  return lines.join("\n");
}
