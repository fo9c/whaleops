// Shared by the one-click-remake renderer and its server submission boundary.
// This is intentionally separate from source OCR evidence and spoken copy.
export const REMAKE_NO_SUBTITLES_PROMPT = "纯画面约定：口播文案仅通过声音呈现；全片禁止生成字幕、贴字、屏幕标题、价格文案和水印；不要复制或继承原视频关键帧及参考图片上的字幕、贴字和叠加文字；商品本体真实印刷的品牌、商标与包装标识可以保留。";

const LEGACY_NO_VISIBLE_TEXT_PROMPT = "全片统一约定：口播只通过声音呈现，画面禁止生成字幕、标题、价格文字、CTA、品牌水印或其他可读字符。";
const SPEECH_LABEL = "(?:口播文案|口播台词|配音文案|配音台词|旁白文案|旁白台词|口播|配音|旁白|台词|解说词|对白|spoken\\s*text|voice\\s*over|narration|dialogue)";
const QUOTED_TEXT = '(?:“[^”]*”|「[^」]*」|『[^』]*』|"(?:[^"\\\\]|\\\\.)*"|\'[^\']*\')';

function protectSpeech(value) {
  const saved = [];
  const save = (speech) => {
    const token = `\uE000${saved.length}\uE001`;
    saved.push(speech);
    return token;
  };
  // Protect quoted speech first, so an instruction following it is still filtered.
  let text = value.replace(new RegExp(`${SPEECH_LABEL}\\s*[：:]\\s*${QUOTED_TEXT}`, "giu"), save);
  text = text.replace(new RegExp(`(?:说(?:道|着)?|念(?:出|道)?|讲(?:道)?|口播|配音|旁白)\\s*[：:]?\\s*${QUOTED_TEXT}`, "gu"), save);
  // Structured prompts also use an unquoted spoken-copy line. Do not rewrite it.
  text = text.replace(new RegExp(`(?:^|\\n)[ \\t]*${SPEECH_LABEL}\\s*[：:][^\\n]*`, "giu"), save);
  return { text, restore: (result) => result.replace(/\uE000(\d+)\uE001/gu, (_, index) => saved[Number(index)] ?? "") };
}

// Keep quoted on-screen copy inside its visual clause, even when it contains commas.
function clauses(value) {
  const result = [];
  const quotes = new Map([["“", "”"], ["「", "」"], ["『", "』"], ['"', '"'], ["'", "'"]]);
  let closing = "";
  let current = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    current += character;
    if (closing) {
      if (character === closing) closing = "";
    } else if (quotes.has(character) && !(character === "'" && /[A-Za-z]/u.test(value[index - 1] || "") && /[A-Za-z]/u.test(value[index + 1] || ""))) closing = quotes.get(character);
    else if (/[，,。！？!?；;\n]/u.test(character) || (character === "." && !(/\d/u.test(value[index - 1] || "") && /\d/u.test(value[index + 1] || "")))) {
      result.push(current);
      current = "";
    }
  }
  if (current) result.push(current);
  return result;
}

function isExplicitOverlayExclusion(value) {
  // Retain material-specific exclusions: the generic policy must not erase the
  // link between a particular reference image and the overlays to ignore.
  // Do not read "不要删除字幕" or double negatives as an exclusion.
  const exclude = /(?<!不|不能|不要|不得|不应|不许|禁止|并非|不是)(?:(?:不(?:得|要|应|许|可|能)?|不允许|禁止|避免|切勿|无需)(?:复制|继承|生成|添加|叠加|显示|呈现|保留|复刻|出现|带有|包含)|忽略|去除|删除|移除|去掉|剔除)/gu;
  if (!exclude.test(value)) return false;
  const remaining = value.replace(exclude, "");
  // Conflicting affirmative directions in that same clause are not exempt.
  return !/(?:出现|显示|呈现|叠加|弹出|浮现|打出|加入|加上|添加|生成|保留|同步|复制|复刻|使用|配上)[^。！？；\n]{0,24}(?:字幕|贴字|叠字|文字|标题|水印|文案|花字|弹幕|角标)/u.test(remaining)
    && !/(?:不要|不得|不能|禁止|不许)(?:删除|移除|去掉|去除|忽略)[^。！？；\n]{0,18}(?:字幕|贴字|文字|标题|水印)/u.test(remaining);
}

function hasOverlayDirection(value) {
  // A subtitle-editing product is not itself a subtitle overlay.
  const text = value.replace(/字幕(?:软件|编辑器|工具|功能|识别服务|翻译软件)/gu, "产品");
  // The old broad ban on all characters would also forbid legitimate packaging.
  if (/(?:禁止|不得|不能|不要|不允许)[^。！？；\n]{0,12}(?:任何文字|所有文字|可读字符|品牌标识|商标)/u.test(text)) return true;
  if (isExplicitOverlayExclusion(text)) return false;
  if (/(?:字幕|贴字|叠字|叠加文字|花字|弹幕|水印|角标|片头标题|片尾标题|大标题|价格文案|价格文字|促销文案|营销文案|引导文案)/u.test(text)) return true;
  if (/\b(?:subtitles?|captions?|watermarks?|lower[ -]thirds?|on[ -]?screen\s+(?:text|titles?|copy|graphics?)|text\s+overlays?)\b/iu.test(text)) return true;
  if (/(?:屏幕|屏显|画面|视频|片头|片尾|顶部|底部|上方|下方|中央|角落)[^。！？；\n]{0,18}(?:文字|标题|文案|标语|大字|小字|白字|黄字|黑字|价格标签)/u.test(text)) return true;
  if (/(?:出现|显示|呈现|叠加|弹出|浮现|打出|加入|加上|添加|生成|保留|同步|复制|复刻|使用|配上)[^。！？；\n]{0,18}(?:屏幕字|标题|文字动画|文字特效|价格标签|促销标语)/u.test(text)) return true;
  return false;
}

/** Remove visual overlay directions without changing dialogue or OCR source data. */
export function sanitizeRemakeVisualText(value) {
  const source = String(value ?? "").trim();
  if (!source) return "";
  const withoutPolicies = source.split(REMAKE_NO_SUBTITLES_PROMPT).join("").split(LEGACY_NO_VISIBLE_TEXT_PROMPT).join("");
  const speech = protectSpeech(withoutPolicies);
  const filtered = clauses(speech.text).map((part) => {
    if (!hasOverlayDirection(part)) return part;
    // A hand-edited clause can mix spoken copy and an overlay instruction with
    // no separating comma. Remove the visual direction, never the spoken span.
    const spoken = part.match(/\uE000\d+\uE001/gu);
    return spoken ? `${spoken.join(" ")}${part.match(/[，,。！？!?；;\n]$/u)?.[0] || ""}` : "";
  }).join("")
    .replace(/^[ \t]*[，,；;]+[ \t]*/gmu, "")
    .replace(/[，,；;]+(?=[。！？!?])/gu, "")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/^[\s，,；;]+|[\s，,；;]+$/gu, "");
  return speech.restore(filtered).trim();
}

/** Apply the same no-overlay rule to recognition, revision, edits and submission. */
export function enforceRemakeNoSubtitles(value) {
  if (!String(value ?? "").trim()) return "";
  const clean = sanitizeRemakeVisualText(value);
  return clean ? `${clean}\n${REMAKE_NO_SUBTITLES_PROMPT}` : REMAKE_NO_SUBTITLES_PROMPT;
}
