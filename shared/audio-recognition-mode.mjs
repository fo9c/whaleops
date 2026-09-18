export const SHORT_AUDIO_MODEL = "qwen3-asr-flash";
export const LONG_AUDIO_MODEL = "qwen-audio-3.0-asr-flash-filetrans";

export function isSmartAudioModel(model) {
  return model === SHORT_AUDIO_MODEL || model === LONG_AUDIO_MODEL;
}

export function selectSmartAudioModel({ byteSize = 0, durationMs = null, shortModel } = {}) {
  const maxBytes = shortModel?.maxBytes || 10 * 1024 * 1024;
  const maxDuration = (shortModel?.maxDurationSeconds || 300) * 1000;
  return byteSize > maxBytes || durationMs > maxDuration ? LONG_AUDIO_MODEL : SHORT_AUDIO_MODEL;
}
