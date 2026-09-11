function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function shotScanRate(durationSeconds) {
  const duration = Number(durationSeconds) || 0;
  if (duration <= 120) return 8;
  if (duration <= 300) return 4;
  return 2;
}

export function selectTimelineAsrModel(models) {
  const source = Array.isArray(models) ? models : [];
  return source.find(item => item?.transport === "bailian-filetrans" && item.supportsVideo !== false)
    || source.find(item => item?.acceptsFile !== false && item?.supportsVideo !== false)
    || null;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function detectShotBoundaries(samples, durationSeconds) {
  const duration = Math.max(0, Number(durationSeconds) || 0);
  const source = (Array.isArray(samples) ? samples : [])
    .filter((item) => Number.isFinite(item?.time) && Number.isFinite(item?.difference))
    .sort((left, right) => left.time - right.time);
  if (!source.length || duration <= 0) return [0, duration].filter((value, index, values) => index === 0 || value !== values[index - 1]);

  const scores = source.slice(1).map((item) => item.difference);
  const center = median(scores);
  const deviation = median(scores.map((value) => Math.abs(value - center)));
  // The absolute floor rejects ordinary subject/camera motion; the adaptive
  // threshold keeps low-contrast cuts discoverable in visually quiet clips.
  const threshold = clamp(Math.max(.105, center + Math.max(.035, deviation * 4.2)), .105, .34);
  const candidates = source.slice(1, -1).filter((item, index) => {
    const previous = source[index]?.difference ?? 0;
    const next = source[index + 2]?.difference ?? 0;
    return item.difference >= threshold && item.difference >= previous && item.difference >= next;
  });
  const merged = [];
  for (const item of candidates) {
    const prior = merged.at(-1);
    if (prior && item.time - prior.time < .32) {
      if (item.difference > prior.difference) merged[merged.length - 1] = item;
    } else {
      merged.push(item);
    }
  }
  return [0, ...merged.map((item) => clamp(item.time, 0, duration)), duration]
    .filter((value, index, values) => index === 0 || value - values[index - 1] >= .08)
    .map((value) => Math.round(value * 1000) / 1000);
}

export function limitShotBoundaries(boundaries, samples, maxShots = 120) {
  const cuts = (Array.isArray(boundaries) ? boundaries : []).filter(Number.isFinite);
  const limit = Math.max(1, Math.floor(Number(maxShots) || 120));
  if (cuts.length <= limit + 1) return cuts;
  const scores = new Map((Array.isArray(samples) ? samples : []).map(item => [Number(item.time), Number(item.difference) || 0]));
  const ranked = cuts.slice(1, -1)
    .map(time => ({ time, score: scores.get(time) || 0 }))
    .sort((left, right) => right.score - left.score)
    .slice(0, limit - 1)
    .sort((left, right) => left.time - right.time);
  return [cuts[0], ...ranked.map(item => item.time), cuts.at(-1)];
}

export function alignTranscriptToShots(boundaries, transcriptSegments = []) {
  const cuts = Array.isArray(boundaries) ? boundaries : [];
  const speech = Array.isArray(transcriptSegments) ? transcriptSegments : [];
  return cuts.slice(0, -1).map((start, index) => {
    const end = cuts[index + 1];
    const text = speech.filter((item) => Number(item.end) > start && Number(item.start) < end)
      .map((item) => String(item.text || "").trim()).filter(Boolean).join("");
    return { id: `shot-${index + 1}`, index: index + 1, start, end, text, transcript: text };
  });
}

export function representativeFrameTime(startSeconds, endSeconds, durationSeconds) {
  const duration = Math.max(0, Number(durationSeconds) || 0);
  const start = clamp(Number(startSeconds) || 0, 0, duration);
  const end = clamp(Number(endSeconds) || start, start, duration);
  const inset = Math.min(.08, Math.max(0, (end - start) * .12));
  return Math.round(clamp((start + end) / 2, start + inset, Math.max(start + inset, end - inset)) * 1000) / 1000;
}

export function shotAnalysisCallCount(frameCount, batchSize = 10) {
  const frames = Math.max(0, Math.floor(Number(frameCount) || 0));
  const size = Math.max(1, Math.floor(Number(batchSize) || 10));
  return frames ? Math.ceil(frames / size) + 1 : 0;
}

export function formatTimelineTime(value) {
  const totalMs = Math.max(0, Math.round((Number(value) || 0) * 1000));
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor(totalMs % 60000 / 1000);
  const milliseconds = totalMs % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
}

export function formatShotTimeline(shots) {
  return (Array.isArray(shots) ? shots : []).map((shot) =>
    `镜头 ${String(shot.index).padStart(2, "0")}  ${formatTimelineTime(shot.start)} --> ${formatTimelineTime(shot.end)}\n${shot.text || "[无口播 / 未识别到语音]"}`,
  ).join("\n\n");
}
