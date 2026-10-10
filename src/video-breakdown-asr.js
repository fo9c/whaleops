// Pure helpers for the video-breakdown ASR path.  Keeping timestamp handling
// outside the React component makes the provider boundary explicit and lets
// us exercise the unit conversions without a browser or an uploaded file.
import { BREAKDOWN_REPORT_LIMITS, assertBreakdownPayloadCapacity } from "../shared/video-breakdown-report.mjs";

const MILLISECOND_KEYS = new Set([
  "start_ms",
  "end_ms",
  "begin_ms",
  "finish_ms",
  "startMs",
  "endMs",
  "beginMs",
  "finishMs",
  "begin_time",
  "end_time",
  "start_time_ms",
  "end_time_ms",
]);

const SECOND_KEYS = new Set([
  "start_seconds",
  "end_seconds",
  "startSeconds",
  "endSeconds",
]);

const START_KEYS = ["start", "begin", "from", "startTime", "beginTime", "start_time"];
const END_KEYS = ["end", "finish", "to", "endTime", "finishTime", "end_time"];

function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizedUnit(value) {
  const unit = String(value || "").trim().toLowerCase();
  if (!unit) return null;
  if (["ms", "msec", "msecs", "millisecond", "milliseconds"].includes(unit)) return "ms";
  if (["s", "sec", "secs", "second", "seconds"].includes(unit)) return "s";
  return null;
}

function itemUnit(item) {
  if (!item || typeof item !== "object") return null;
  for (const key of ["timeUnit", "time_unit", "timestampUnit", "timestamp_unit", "unit"]) {
    const unit = normalizedUnit(item[key]);
    if (unit) return unit;
  }
  return null;
}

function readExplicit(item, keys) {
  if (!item || typeof item !== "object") return null;
  for (const key of keys) {
    const value = finiteNumber(item[key]);
    if (value != null) return { value, unit: "ms" };
  }
  return null;
}

function readExplicitSeconds(item, keys) {
  if (!item || typeof item !== "object") return null;
  for (const key of keys) {
    const value = finiteNumber(item[key]);
    if (value != null) return { value, unit: "s" };
  }
  return null;
}

function readGeneric(item, keys, unit) {
  if (!item || typeof item !== "object") return null;
  for (const key of keys) {
    // Explicit-unit fields are handled first and must not be shadowed by a
    // generic `start`/`end` field from the same provider payload.
    if (MILLISECOND_KEYS.has(key) || SECOND_KEYS.has(key)) continue;
    const value = finiteNumber(item[key]);
    if (value != null) return { value, unit };
  }
  return null;
}

function genericRawValues(source) {
  const values = [];
  source.forEach((item) => {
    if (!item || typeof item !== "object") return;
    [...START_KEYS, ...END_KEYS].forEach((key) => {
      if (MILLISECOND_KEYS.has(key) || SECOND_KEYS.has(key)) return;
      const value = finiteNumber(item[key]);
      if (value != null) values.push(Math.abs(value));
    });
  });
  return values;
}

function inferGenericScale(source, durationSeconds) {
  const values = genericRawValues(source);
  if (!values.length) return 1;
  const maximum = Math.max(...values);
  const duration = finiteNumber(durationSeconds);
  if (duration != null && duration > 0) {
    // A millisecond payload can contain only the first short sentence of a
    // long recording (for example end=1000 on a 10-minute video).  Comparing
    // with the actual media duration catches that case; an absolute `>=1000`
    // check does not.  The small guard avoids treating a mildly out-of-range
    // seconds value on a short clip as milliseconds.
    if (maximum >= 100 && maximum > Math.max(10, duration * 1.25)) return 0.001;
    return 1;
  }
  // Without media metadata there is no reliable way to distinguish tiny
  // second values from millisecond values.  Use a conservative threshold;
  // explicit Filetrans fields still carry their own unit and do not depend on
  // this fallback.
  return maximum >= 1000 ? 0.001 : 1;
}

function readTimestamp(item, side, genericScale) {
  const explicitKeys = side === "start"
    ? ["start_ms", "begin_ms", "startMs", "beginMs", "begin_time", "start_time_ms"]
    : ["end_ms", "finish_ms", "endMs", "finishMs", "end_time", "end_time_ms"];
  const secondsKeys = side === "start" ? ["start_seconds", "startSeconds"] : ["end_seconds", "endSeconds"];
  const explicit = readExplicit(item, explicitKeys) || readExplicitSeconds(item, secondsKeys);
  if (explicit) return explicit.value * (explicit.unit === "ms" ? 0.001 : 1);
  const hasExplicitMillisecondField = item && typeof item === "object"
    && Object.keys(item).some((key) => MILLISECOND_KEYS.has(key));
  const unit = itemUnit(item) || (hasExplicitMillisecondField ? "ms" : (genericScale === 0.001 ? "ms" : "s"));
  const generic = readGeneric(item, side === "start" ? START_KEYS : END_KEYS, unit);
  if (!generic) return null;
  return generic.value * (generic.unit === "ms" ? 0.001 : 1);
}

function segmentText(item) {
  if (!item || typeof item !== "object") return "";
  const candidates = [
    item.text,
    item.sentence,
    item.content,
    item.transcript,
    item.output?.text,
    item.sentence?.text,
    item.content?.text,
  ];
  for (const value of candidates) {
    if (typeof value === "string" || typeof value === "number") {
      const text = String(value).trim();
      if (text) return text;
    }
  }
  return "";
}

function roundTimestamp(value) {
  // Preserve millisecond-level boundaries.  The previous tenth-second
  // rounding made adjacent short utterances collapse to the same timestamp.
  return Math.round(value * 1000) / 1000;
}

/**
 * Convert provider ASR segments into the seconds-based shape used by the
 * breakdown timeline.
 *
 * Bailian Filetrans uses `begin_time`/`end_time` in milliseconds.  Some
 * adapters expose `start`/`end` in seconds, while older records may contain
 * those generic fields in milliseconds.  Explicit field names and an
 * evidence-based fallback keep all three forms compatible.
 */
export function normalizeTranscriptSegments(speechSegments, durationSeconds = 0) {
  const source = Array.isArray(speechSegments) ? speechSegments : [];
  if (!source.length) return [];
  assertBreakdownPayloadCapacity(source);
  if (source.length > BREAKDOWN_REPORT_LIMITS.maxSentences) {
    throw Object.assign(new Error("视频文案超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
  }
  const transcriptChars = source.reduce((total, item) => total + segmentText(item).length, 0);
  if (transcriptChars > BREAKDOWN_REPORT_LIMITS.maxTranscriptChars
    || source.some((item) => segmentText(item).length > BREAKDOWN_REPORT_LIMITS.maxTextChars)) {
    throw Object.assign(new Error("视频文案超过单次拆解容量，请分段后重试"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
  }
  const parsedDuration = finiteNumber(durationSeconds);
  const duration = parsedDuration != null && parsedDuration > 0 ? parsedDuration : null;
  const genericScale = inferGenericScale(source, duration);

  return source.map((item, index) => {
    const rawStart = readTimestamp(item, "start", genericScale);
    const rawEnd = readTimestamp(item, "end", genericScale);
    const unclampedStart = rawStart != null ? rawStart : 0;
    const unclampedEnd = rawEnd != null ? rawEnd : unclampedStart;
    const boundedStart = duration == null
      ? Math.max(0, unclampedStart)
      : Math.max(0, Math.min(duration, unclampedStart));
    const boundedEnd = duration == null
      ? Math.max(boundedStart, unclampedEnd)
      : Math.max(boundedStart, Math.min(duration, unclampedEnd));
    // Round for a readable millisecond timeline, then clamp once more. A
    // duration such as 1.2345s would otherwise round its final boundary up to
    // 1.235s and make the segment appear to extend beyond the media.
    const roundedStart = roundTimestamp(boundedStart);
    const start = duration == null ? roundedStart : Math.min(duration, roundedStart);
    const roundedEnd = roundTimestamp(Math.max(start, boundedEnd));
    const end = duration == null ? Math.max(start, roundedEnd) : Math.min(duration, Math.max(start, roundedEnd));
    const text = segmentText(item);
    const id = String(item?.id || `transcript-${index + 1}`);
    if (id.length > 160) {
      throw Object.assign(new Error("语音句子标识超过拆解容量，请重新识别"), { code: "BREAKDOWN_REPORT_INVALID", statusCode: 422 });
    }
    return {
      id,
      start,
      end,
      text,
      // Make normalization idempotent.  A normalized timeline may pass
      // through `segmentTranscript` again; without an explicit seconds marker
      // a legitimate 100-second utterance in a long recording could be
      // mistaken for milliseconds by the fallback heuristic.
      timeUnit: "s",
      estimated: item?.estimated == null ? false : Boolean(item.estimated),
      ...(item?.speakerId != null || item?.speaker_id != null
        ? { speakerId: String(item.speakerId ?? item.speaker_id).slice(0, 80) }
        : {}),
    };
  }).filter((item) => item.text && item.end > item.start)
    // Providers normally return chronological sentences, but a retry or
    // multi-channel merge can reorder them. Keep the timeline monotonic by
    // start time while preserving legitimate overlapping speaker intervals.
    .sort((left, right) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id));
}

const SECTION_TRANSITION_PATTERN = /^(?:接下来|下面|然后|但是|不过|所以|因此|同时|另外|另一方面|反过来|最后|总结|第[一二三四五六七八九十\d]+|现在|那么|至于)/u;

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function fallbackSectionRanges(speech) {
  if (!speech.length) return [];
  if (speech.length === 1) return [{ startIndex: 0, endIndex: 0 }];
  const gaps = speech.slice(0, -1)
    .map((item, index) => Math.max(0, speech[index + 1].start - item.end))
    .filter((gap) => gap > 0);
  const pauseBoundary = Math.max(1.2, median(gaps) * 2.5);
  const ranges = [];
  let startIndex = 0;
  for (let index = 0; index < speech.length - 1; index += 1) {
    const next = speech[index + 1];
    const gap = Math.max(0, next.start - speech[index].end);
    const sentenceCount = index - startIndex + 1;
    const sectionDuration = speech[index].end - speech[startIndex].start;
    const hasLongPause = gap >= pauseBoundary;
    const hasSemanticTurn = sentenceCount >= 2
      && sectionDuration >= 4
      && SECTION_TRANSITION_PATTERN.test(String(next.text || "").trim());
    if (!hasLongPause && !hasSemanticTurn) continue;
    ranges.push({ startIndex, endIndex: index });
    startIndex = index + 1;
  }
  ranges.push({ startIndex, endIndex: speech.length - 1 });

  // A tiny isolated sentence is usually a transcription fragment, not a
  // meaningful content board. Merge it with its neighbour instead of
  // exposing one card per ASR sentence.
  return ranges.reduce((result, range) => {
    const duration = speech[range.endIndex].end - speech[range.startIndex].start;
    const sentenceCount = range.endIndex - range.startIndex + 1;
    if (result.length && sentenceCount === 1 && duration < 2.5) {
      result[result.length - 1].endIndex = range.endIndex;
    } else {
      result.push({ ...range });
    }
    return result;
  }, []);
}

function validatedSectionRanges(sectionProposals, sentenceCount) {
  const source = Array.isArray(sectionProposals) ? sectionProposals : [];
  if (!source.length || sentenceCount <= 0) return null;
  const ranges = [];
  let expectedStart = 1;
  for (const proposal of source) {
    if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) return null;
    const startSentenceIndex = Number(proposal.startSentenceIndex ?? proposal.start_sentence_index);
    const endSentenceIndex = Number(proposal.endSentenceIndex ?? proposal.end_sentence_index);
    if (!Number.isInteger(startSentenceIndex) || !Number.isInteger(endSentenceIndex)
      || startSentenceIndex !== expectedStart || endSentenceIndex < startSentenceIndex
      || endSentenceIndex > sentenceCount) return null;
    ranges.push({ startIndex: startSentenceIndex - 1, endIndex: endSentenceIndex - 1, proposal });
    expectedStart = endSentenceIndex + 1;
  }
  return expectedStart === sentenceCount + 1 ? ranges : null;
}

/**
 * Convert sentence-level ASR timestamps into content-level sections.
 *
 * The model is allowed to group sentence indexes, but never invent seconds.
 * Every final boundary is mapped back to the first and last real ASR
 * sentence. Invalid, overlapping, incomplete or out-of-order model output is
 * discarded and replaced by a conservative pause/topic-turn grouping.
 */
export function buildTranscriptSections(speechSegments, sectionProposals = [], durationSeconds = 0) {
  const speech = normalizeTranscriptSegments(speechSegments, durationSeconds);
  if (!speech.length) return [];
  const proposed = validatedSectionRanges(sectionProposals, speech.length);
  const ranges = proposed || fallbackSectionRanges(speech);
  return ranges.map((range, index) => {
    const proposal = range.proposal || {};
    const first = speech[range.startIndex];
    const last = speech[range.endIndex];
    const summary = speech.slice(range.startIndex, range.endIndex + 1)
      .map((item) => String(item.text || "").trim())
      .filter(Boolean)
      .join("");
    return {
      id: `section-${range.startIndex + 1}-${range.endIndex + 1}-${Math.round(first.start * 1000)}`,
      start: first.start,
      end: last.end,
      startSentenceIndex: range.startIndex + 1,
      endSentenceIndex: range.endIndex + 1,
      sentenceIds: speech.slice(range.startIndex, range.endIndex + 1).map((item) => item.id),
      title: String(proposal.title || `内容板块 ${String(index + 1).padStart(2, "0")}`).trim().slice(0, 80),
      tag: String(proposal.tag || "内容").trim().slice(0, 16),
      summary: String(proposal.summary || summary || "待人工补充").trim(),
      purpose: String(proposal.purpose || "待 AI 结合上下文补充板块作用").trim(),
      boundarySource: proposed ? "asr+semantic-model" : "asr+semantic-fallback",
    };
  }).filter((section) => section.end > section.start);
}

const ANALYZED_SEGMENT_FIELDS = ["title", "tag", "summary", "purpose"];

/**
 * Merge a delayed text-model response into the latest employee-edited
 * timeline.  Only fields that still equal the completion-time baseline are
 * replaced; a curator's edit made while the model was running always wins.
 */
export function mergeAnalyzedSegments(currentSegments, baselineSegments, analyzedSegments) {
  const current = Array.isArray(currentSegments) ? currentSegments : [];
  const baseline = new Map((Array.isArray(baselineSegments) ? baselineSegments : [])
    .filter((item) => item?.id)
    .map((item) => [String(item.id), item]));
  const analyzed = new Map((Array.isArray(analyzedSegments) ? analyzedSegments : [])
    .filter((item) => item?.id)
    .map((item) => [String(item.id), item]));
  if (!current.length) return Array.isArray(analyzedSegments) ? analyzedSegments : [];
  return current.map((item) => {
    const next = analyzed.get(String(item?.id));
    const original = baseline.get(String(item?.id));
    if (!next || !original) return item;
    const merged = { ...item };
    ANALYZED_SEGMENT_FIELDS.forEach((field) => {
      const currentValue = item?.[field] == null ? "" : String(item[field]);
      const baselineValue = original?.[field] == null ? "" : String(original[field]);
      if (currentValue === baselineValue && next[field] != null && String(next[field]).trim()) merged[field] = next[field];
    });
    return merged;
  });
}
