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
