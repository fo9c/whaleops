// Presentation only: retain original provider diagnostics in saved records.
export function readableShotWarning(value) {
  return String(value || "").replace(
    /(?:语音证据不可用[：:]\s*)?ASR_RESPONSE_HAVE_NO_WORDS/g,
    "未识别到可转写的人声语音，本次未提取到口播文案",
  );
}
