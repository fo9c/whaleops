export const SHORT_AUDIO_MODEL = "qwen3-asr-flash";
export const LONG_AUDIO_MODEL = "qwen-audio-3.0-asr-flash-filetrans";

export function isSmartAudioModel(model) {
  return model === SHORT_AUDIO_MODEL || model === LONG_AUDIO_MODEL;
}

export function selectSmartAudioModel() {
  return LONG_AUDIO_MODEL;
}
