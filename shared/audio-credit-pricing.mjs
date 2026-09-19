export const AUDIO_TRANSCRIPTION_RATE = { basePoints: 5, perMinutePoints: 0.5 };

// Shared by the preview and settlement; do not round duration to whole minutes.
export function audioTranscriptionPrice(details = {}, rule = AUDIO_TRANSCRIPTION_RATE) {
  const duration = Number(details.durationMs ?? details.sourceDurationMs);
  const minutes = Number.isFinite(duration) ? Math.max(0, duration) / 60_000 : 0;
  const raw = (rule.basePoints ?? 5) + minutes * (rule.perMinutePoints ?? 0.5);
  const points = Math.ceil(raw * 10 - Number.EPSILON * Math.max(1, raw * 10)) / 10;
  return { points, explanation: `${rule.basePoints ?? 5} 积分基础费 + ${minutes.toFixed(1)} 分钟 × ${rule.perMinutePoints ?? 0.5} 积分/分钟 · 向上保留一位小数` };
}
