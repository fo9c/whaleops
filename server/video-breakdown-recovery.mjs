import { isDeepStrictEqual } from "node:util";
import {
  assertBreakdownPayloadCapacity,
  BREAKDOWN_REPORT_LIMITS,
  normalizePartialBreakdownReport,
  validateBreakdownPlan,
  validateBreakdownReport,
} from "../shared/video-breakdown-report.mjs";
import { fillBreakdownResponseGaps, normalizeBreakdownModelResponse } from "../shared/video-breakdown-response.mjs";

export const BREAKDOWN_RECOVERY_LIMITS = Object.freeze({ maxRuns: 80, maxExchangeBytes: 4_000_000, maxTotalBytes: 24_000_000, maxPromptChars: 600_000 });
const ownObject = value => value && typeof value === "object" && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const nonempty = value => typeof value === "string" && Boolean(value.trim());
const sameNumber = (left, right) => typeof left === "number" && typeof right === "number" && Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) < .000001;
const sameIds = (left, right) => Array.isArray(left) && Array.isArray(right) && left.length === right.length && new Set(left).size === left.length && left.every((id, index) => id === right[index]);
const setIds = (left, right) => Array.isArray(left) && Array.isArray(right) && left.length === right.length && new Set(left).size === left.length && left.every(id => right.includes(id));
const error = (code, message, statusCode = 422) => Object.assign(new Error(message), { code, statusCode });

export const BREAKDOWN_ARCHIVE_RESTORE_CODES = Object.freeze({
  invalidRequest: "BREAKDOWN_ARCHIVE_RESTORE_INVALID_REQUEST",
  runMismatch: "BREAKDOWN_ARCHIVE_RESTORE_RUN_MISMATCH",
  notInterrupted: "BREAKDOWN_ARCHIVE_RESTORE_NOT_INTERRUPTED",
  busy: "BREAKDOWN_ARCHIVE_RESTORE_BUSY",
  released: "BREAKDOWN_ARCHIVE_RESTORE_RELEASED",
  evidenceUnavailable: "BREAKDOWN_ARCHIVE_RESTORE_EVIDENCE_UNAVAILABLE",
  evidenceConflict: "BREAKDOWN_ARCHIVE_RESTORE_EVIDENCE_CONFLICT",
  incomplete: "BREAKDOWN_ARCHIVE_RESTORE_INCOMPLETE",
});

// Read a single JSON envelope directly after a trusted marker. Brackets in
// quoted transcript text, escaped quotes and nested arrays are not boundaries.
export function extractPromptJson(prompt, marker, offset = 0) {
  if (typeof prompt !== "string" || prompt.length > BREAKDOWN_RECOVERY_LIMITS.maxPromptChars) return null;
  const position = prompt.indexOf(marker, offset);
  if (position < 0) return null;
  let start = position + marker.length;
  while (/\s/u.test(prompt[start] || "") && start < prompt.length) start += 1;
  if (!["{", "["].includes(prompt[start])) return null;
  const stack = [];
  let quoted = false, escaped = false;
  for (let index = start; index < prompt.length; index += 1) {
    const character = prompt[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === "{" || character === "[") stack.push(character);
    else if (character === "}" || character === "]") {
      if (stack.pop() !== (character === "}" ? "{" : "[")) return null;
      if (!stack.length) {
        try { return JSON.parse(prompt.slice(start, index + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function promptOf(run) {
  const messages = run.request?.messages;
  const user = Array.isArray(messages) ? messages.filter(item => item?.role === "user").at(-1)?.content : undefined;
  if (typeof user === "string") return user;
  if (Array.isArray(user)) return user.filter(item => typeof item?.text === "string").map(item => item.text).join("\n");
  return typeof run.prompt === "string" ? run.prompt : "";
}

function responseOf(run) {
  const content = run.response?.choices?.[0]?.message?.content ?? run.answer;
  if (typeof content === "string") {
    try { return JSON.parse(content.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "")); } catch { return null; }
  }
  return ownObject(content) || Array.isArray(content) ? content : null;
}

function validEvidence(value, record, report) {
  if (!ownObject(value) || !sameNumber(value.video?.duration, report.coverage.duration)) return null;
  const speech = record.transcriptSegments || [];
  if (!sameIds(value.sentences?.map(item => item?.id), report.coverage.sentenceIds) || value.sentences.length !== speech.length) return null;
  if (value.sentences.some((item, index) => item.text !== speech[index].text || !sameNumber(item.start, speech[index].start) || !sameNumber(item.end, speech[index].end))) return null;
  const shots = value.shots;
  if (!Array.isArray(shots) || shots.length > BREAKDOWN_REPORT_LIMITS.maxEvidenceShots || !setIds(shots.map(item => item?.id), report.coverage.shotIds)) return null;
  if (shots.some(item => !nonempty(item.id) || ![item.start, item.end, item.time].every(number => typeof number === "number" && Number.isFinite(number))
    || item.start < 0 || item.end <= item.start || item.end > report.coverage.duration + .000001 || item.time < item.start || item.time > item.end)) return null;
  return shots.map(item => pick(item, ["id", "start", "end", "time", "boundarySource"]));
}

function evidenceFromPrompt(prompt, record, report) {
  for (const marker of ["完整证据和前后文：", "完整证据："]) {
    let offset = 0;
    while (offset < prompt.length) {
      const position = prompt.indexOf(marker, offset);
      if (position < 0) break;
      const shots = validEvidence(extractPromptJson(prompt, marker, offset), record, report);
      if (shots) return shots;
      offset = position + marker.length;
    }
  }
  return null;
}

function safeOverview(value, sectionIds) {
  if (!ownObject(value)) return undefined;
  // Pending synthesis is a model reference, not a place to return arbitrary
  // nested provider data under a known key. Keep typed schema leaves only;
  // preserve their exact IDs for the evidence validator rather than clean up
  // an invalid reference list into an apparently valid assertion.
  const stringKeys = ["coreKernel", "hook", "hookEvidenceAbsenceReason", "emotionAbsenceReason", "conversionAbsenceReason", "emotionalDriver", "conversionMechanism"];
  const result = Object.fromEntries(stringKeys.filter(key => typeof value[key] === "string").map(key => [key, value[key]]));
  const strings = items => Array.isArray(items) && items.every(item => typeof item === "string");
  if (strings(value.contentMechanism)) result.contentMechanism = value.contentMechanism;
  if (Array.isArray(value.hookEvidence)) result.hookEvidence = value.hookEvidence
    .filter(item => ownObject(item) && typeof item.quote === "string" && strings(item.sentenceIds))
    .map(item => pick(item, ["quote", "sentenceIds"]));
  for (const key of ["emotionStages", "conversionStages"]) if (Array.isArray(value[key])) {
    result[key] = value[key].filter(item => ownObject(item) && typeof item.label === "string" && typeof item.description === "string" && strings(item.sectionIds))
      .map(item => pick(item, ["label", "description", "sectionIds"]));
    if (sectionIds) result[key] = result[key].filter(item => Array.isArray(item.sectionIds) && item.sectionIds.length && item.sectionIds.every(id => sectionIds.includes(id)));
  }
  return result;
}

function safeDetail(value) {
  if (!ownObject(value)) return value;
  const result = pick(value, ["sectionId", "summary", "purpose"]);
  if (ownObject(value.transition)) result.transition = pick(value.transition, ["fromPrevious", "whyNow", "pacing", "toNext"]);
  if (ownObject(value.evidence)) result.evidence = pick(value.evidence, ["sentenceIds", "shotIds"]);
  return result;
}

function canonicalPath(path, report, segments) {
  let result = String(path || "").replace(/^report\./u, "");
  for (const [index, section] of segments.entries()) result = result.replace(`sectionAnalyses.${section.id}`, `sectionAnalyses[${index}]`);
  for (const [index, frame] of (report.visualEvidence || []).entries()) result = result.replace(`visualEvidence.${frame.id}`, `visualEvidence[${index}]`);
  return result;
}

function fieldPath(path) {
  return /^(?:overview|narrativeStages|replication|sectionAnalyses|visualEvidence)(?:\.|\[|$)/u.test(path);
}

function completeDetail(detail) {
  return nonempty(detail?.summary) && nonempty(detail?.purpose) && ["fromPrevious", "whyNow", "pacing", "toNext"].every(key => nonempty(detail.transition?.[key]));
}

function completeFrame(frame) {
  return nonempty(frame?.scene) && nonempty(frame?.visualPurpose) && ["subjects", "actions", "visibleText", "uncertainties"].every(key => Array.isArray(frame[key]));
}

function countRestored(original, recovered) {
  let count = 0;
  const strings = (before, after) => {
    if (nonempty(after) && !nonempty(before)) count += 1;
    else if (Array.isArray(after)) after.forEach((item, index) => strings(Array.isArray(before) ? before[index] : undefined, item));
    else if (ownObject(after)) for (const [key, value] of Object.entries(after)) if (!/^(?:id|sectionId|sectionIds|sentenceIds|shotIds|time)$/u.test(key)) strings(before?.[key], value);
  };
  strings(original.overview, recovered.overview);
  strings(original.replication, recovered.replication);
  strings(original.narrativeStages, recovered.narrativeStages);
  for (const key of ["visualEvidence", "sectionAnalyses"]) {
    const idKey = key === "visualEvidence" ? "id" : "sectionId";
    for (const item of recovered[key] || []) strings(original[key]?.find(old => old[idKey] === item[idKey]), item);
  }
  return count;
}

function promptJsonValues(prompt, markers) {
  const values = [];
  for (const marker of markers) {
    let offset = 0;
    while (offset < prompt.length) {
      const position = prompt.indexOf(marker, offset);
      if (position < 0) break;
      const value = extractPromptJson(prompt, marker, offset);
      if (value != null && !values.some(entry => isDeepStrictEqual(entry, value))) values.push(value);
      offset = position + marker.length;
    }
  }
  return values;
}

function exactArchiveEvidence(value, record) {
  if (!ownObject(value) || !ownObject(value.video) || !sameNumber(value.video.duration, record.facts?.duration)) return null;
  for (const key of ["width", "height"]) {
    if (Number.isFinite(record.facts?.[key]) && !sameNumber(value.video[key], record.facts[key])) return null;
  }
  const speech = record.transcriptSegments || record.facts?.transcriptSegments || [];
  if (!Array.isArray(value.sentences) || value.sentences.length !== speech.length) return null;
  if (value.sentences.some((item, index) => item?.id !== speech[index]?.id || item?.text !== speech[index]?.text
    || !sameNumber(item?.start, speech[index]?.start) || !sameNumber(item?.end, speech[index]?.end))) return null;
  if (!Array.isArray(value.shots) || !value.shots.length || value.shots.length > BREAKDOWN_REPORT_LIMITS.maxEvidenceShots) return null;
  const shotIds = new Set();
  for (const shot of value.shots) {
    if (!nonempty(shot?.id) || shotIds.has(shot.id) || !nonempty(shot.boundarySource)
      || typeof shot.hasFrame !== "boolean" || ![shot.start, shot.end, shot.time].every(Number.isFinite)
      || shot.start < 0 || shot.end <= shot.start || shot.end > value.video.duration + .000001
      || shot.time < shot.start || shot.time > shot.end) return null;
    shotIds.add(shot.id);
  }
  if (!Array.isArray(value.visualEvidence) || !Array.isArray(value.analysisIssues)) return null;
  const visualIds = new Set();
  for (const frame of value.visualEvidence) {
    if (!nonempty(frame?.id) || !shotIds.has(frame.id) || visualIds.has(frame.id) || !nonempty(frame.scene) || !nonempty(frame.visualPurpose)
      || !["subjects", "actions", "visibleText", "uncertainties"].every(key => Array.isArray(frame[key]) && frame[key].every(nonempty))) return null;
    visualIds.add(frame.id);
  }
  return clone(value);
}

const measuredShot = shot => pick(shot, ["id", "start", "end", "time", "boundarySource", "hasFrame"]);
const visualFrame = frame => pick(frame, ["id", "time", "scene", "subjects", "actions", "visibleText", "visualPurpose", "uncertainties"]);

function verifyArchivedVisualEvidence(evidence, exchanges, until) {
  const shots = new Map(evidence.shots.map(shot => [shot.id, shot]));
  const frames = new Map();
  const seenMetadata = new Set();
  for (const run of exchanges) {
    if (Date.parse(run.createdAt) > until) continue;
    const metadataCandidates = promptJsonValues(run.prompt, ["\u672c\u6279\u9644\u4ef6ID\u4e0e\u4f4d\u7f6e\u4e25\u683c\u4e00\u4e00\u5bf9\u5e94\uff1a"]);
    if (!metadataCandidates.length) continue;
    const metadata = metadataCandidates[0];
    if (!Array.isArray(metadata) || !metadata.length || metadataCandidates.some(item => !isDeepStrictEqual(item, metadata))) {
      throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f52\u6863\u753b\u9762\u6279\u6b21\u5305\u542b\u51b2\u7a81\u7684\u6d4b\u91cf\u4fe1\u606f");
    }
    const ids = new Set();
    for (const item of metadata) {
      const measured = shots.get(item?.id);
      if (!measured || ids.has(item.id) || !isDeepStrictEqual(measuredShot(item), measuredShot(measured))) {
        throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f52\u6863\u753b\u9762\u6279\u6b21\u4e0e\u5f53\u524d\u539f\u7247\u6d4b\u91cf\u4e0d\u4e00\u81f4");
      }
      ids.add(item.id);
      seenMetadata.add(item.id);
    }
    const raw = responseOf(run);
    const normalized = normalizeBreakdownModelResponse(raw, "visual");
    if (!Array.isArray(normalized?.frames)) continue;
    const responseIds = normalized.frames.map(frame => frame?.id);
    if (!sameIds(responseIds, metadata.map(item => item.id))) continue;
    for (const frame of normalized.frames) {
      if (!nonempty(frame.scene) || !nonempty(frame.visualPurpose)
        || !["subjects", "actions", "visibleText", "uncertainties"].every(key => Array.isArray(frame[key]) && frame[key].every(nonempty))) continue;
      frames.set(frame.id, visualFrame({ ...frame, time: shots.get(frame.id).time }));
    }
  }
  const expectedIds = evidence.shots.filter(shot => shot.hasFrame).map(shot => shot.id);
  if (!sameIds([...seenMetadata], expectedIds) || !sameIds(evidence.visualEvidence.map(frame => frame.id), expectedIds)) return false;
  return evidence.visualEvidence.every(frame => isDeepStrictEqual(visualFrame(frame), frames.get(frame.id)));
}

const PLAN_FIELDS = ["id", "start", "end", "title", "tag", "sentenceIds", "shotIds", "startSentenceIndex", "endSentenceIndex", "startBoundaryId", "endBoundaryId", "boundarySource"];
const SEGMENT_FIELDS = [...PLAN_FIELDS, "representativeFrameTime", "evidenceUnavailableReason"];

function verifiedArchiveSegments(structure, plan, evidence) {
  if (!Array.isArray(structure) || structure.length !== plan.length) return null;
  const shots = new Map(evidence.shots.map(shot => [shot.id, shot]));
  const result = [];
  for (const [index, planned] of plan.entries()) {
    const section = structure[index];
    if (!ownObject(section) || section.id !== planned.id) return null;
    for (const key of PLAN_FIELDS.filter(key => key !== "shotIds")) {
      if (!isDeepStrictEqual(section[key], planned[key])) return null;
    }
    let expectedShotIds = planned.shotIds;
    if (!expectedShotIds.length) {
      const recoveredId = `evidence-${planned.id}`;
      const recovered = shots.get(recoveredId);
      if (!recovered || !sameNumber(recovered.start, planned.start) || !sameNumber(recovered.end, planned.end)
        || !sameNumber(recovered.time, (planned.start + planned.end) / 2) || recovered.boundarySource !== "local-section-recapture") return null;
      expectedShotIds = [recoveredId];
    }
    if (!sameIds(section.shotIds, expectedShotIds)) return null;
    const selected = expectedShotIds.map(id => shots.get(id)).filter(Boolean)
      .sort((left, right) => Number(Boolean(right.hasFrame)) - Number(Boolean(left.hasFrame))
        || Math.abs(left.time - (planned.start + planned.end) / 2) - Math.abs(right.time - (planned.start + planned.end) / 2))[0];
    if (!selected || !sameNumber(section.representativeFrameTime, selected.time)) return null;
    const unavailable = selected.hasFrame ? "" : "\u6b64\u677f\u5757\u672a\u83b7\u5f97\u53ef\u7528\u753b\u9762\u8bc1\u636e\uff0c\u4ec5\u6839\u636e\u5df2\u6709\u8bc1\u636e\u5206\u6790\uff0c\u4e0d\u80fd\u786e\u8ba4\u5177\u4f53\u753b\u9762\u52a8\u4f5c";
    if (section.evidenceUnavailableReason !== unavailable) return null;
    result.push(pick(section, SEGMENT_FIELDS));
  }
  return result;
}

/**
 * Rebuild a terminal archive solely from this run's already-paid, server-side
 * exchanges. Unlike partial repair, this starts from no saved report and may
 * return only a fully validated schema-v2 result. It never writes or calls a
 * provider; the store owns lifecycle/CAS authorization.
 */
export function rebuildInterruptedVideoBreakdownArchive({ record, runs = [], analysisRunId } = {}) {
  const runId = String(analysisRunId || "").trim();
  if (!runId || runId.length > 160) throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.invalidRequest, "\u5f52\u6863\u6062\u590d\u7684\u5206\u6790\u4efb\u52a1 ID \u65e0\u6548", 400);
  if (!record?.id || String(record.facts?.analysisRunId || "") !== runId) {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.runMismatch, "\u5f53\u524d\u8bb0\u5f55\u5df2\u5207\u6362\u5230\u5176\u4ed6\u5206\u6790\u4efb\u52a1", 409);
  }
  if (record.executionState === "active") throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.busy, "\u5f53\u524d\u62c6\u89e3\u4efb\u52a1\u4ecd\u5728\u6267\u884c", 409);
  if (record.analysisStatus !== "failed" || record.analysisStage !== "failed" || record.analysisErrorCode !== "BREAKDOWN_ANALYSIS_INTERRUPTED") {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.notInterrupted, "\u53ea\u80fd\u6062\u590d\u5df2\u4e2d\u65ad\u7684\u7ec8\u6001\u62c6\u89e3\u5f52\u6863", 409);
  }
  // This path exists only for the narrow crash window where every paid model
  // exchange was archived but the first report write never happened. A saved
  // report or any saved segment can contain user-reviewed/manual content and
  // must stay on the ordinary partial-recovery path instead of being replaced.
  if (record.facts?.breakdownInsights != null || !Array.isArray(record.segments) || record.segments.length !== 0) {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.notInterrupted, "\u5f53\u524d\u8bb0\u5f55\u5df2\u6709\u5f52\u6863\u62a5\u544a\u6216\u9010\u6bb5\u5185\u5bb9\uff0c\u4e0d\u80fd\u4ece\u7a7a\u7ed3\u679c\u6062\u590d\u5165\u53e3\u8986\u76d6", 409);
  }
  if (!Array.isArray(runs) || runs.length > BREAKDOWN_RECOVERY_LIMITS.maxRuns) throw error("BREAKDOWN_RECOVERY_CAPACITY", "\u5f52\u6863\u4ea4\u6362\u6570\u91cf\u8d85\u8fc7\u5b89\u5168\u6062\u590d\u5bb9\u91cf");
  const startedAt = Date.parse(record.facts?.analysisStartedAt);
  const endedAt = Date.parse(record.updatedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || endedAt < startedAt) {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable, "\u5f53\u524d\u4efb\u52a1\u7f3a\u5c11\u53ef\u6838\u5bf9\u7684\u5f52\u6863\u65f6\u95f4\u8303\u56f4");
  }
  let totalBytes = 0;
  const exchanges = [];
  for (const run of runs) {
    const createdAt = Date.parse(run?.createdAt);
    if (!Number.isFinite(createdAt) || createdAt < startedAt || createdAt > endedAt || run.workflowType !== "video-breakdown"
      || run.parentRecordId !== record.id || run.analysisRunId && run.analysisRunId !== runId) continue;
    const bytes = new TextEncoder().encode(JSON.stringify(run)).byteLength;
    totalBytes += bytes;
    if (bytes > BREAKDOWN_RECOVERY_LIMITS.maxExchangeBytes || totalBytes > BREAKDOWN_RECOVERY_LIMITS.maxTotalBytes) {
      throw error("BREAKDOWN_RECOVERY_CAPACITY", "\u5f52\u6863\u4ea4\u6362\u5185\u5bb9\u8d85\u8fc7\u5b89\u5168\u6062\u590d\u5bb9\u91cf");
    }
    const prompt = promptOf(run);
    if (prompt.length > BREAKDOWN_RECOVERY_LIMITS.maxPromptChars) throw error("BREAKDOWN_RECOVERY_CAPACITY", "\u5f52\u6863\u8bc1\u636e\u6587\u672c\u8d85\u8fc7\u5b89\u5168\u6062\u590d\u5bb9\u91cf");
    exchanges.push({ ...run, prompt, createdAt: run.createdAt });
  }
  exchanges.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || String(left.id).localeCompare(String(right.id)));
  if (!exchanges.length) throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable, "\u5f53\u524d\u4efb\u52a1\u6ca1\u6709\u53ef\u6838\u5bf9\u7684\u6a21\u578b\u4ea4\u6362\u5f52\u6863");

  const plans = [];
  for (const run of exchanges) {
    const raw = responseOf(run);
    if (!ownObject(raw) || !Array.isArray(raw.sections)) continue;
    for (const candidate of promptJsonValues(run.prompt, ["\u5b8c\u6574\u8bc1\u636e\uff1a"])) {
      const evidence = exactArchiveEvidence(candidate, record);
      if (!evidence) continue;
      try {
        const plan = validateBreakdownPlan(raw, { sentences: record.transcriptSegments || [], shots: evidence.shots, duration: record.facts.duration });
        if (!verifyArchivedVisualEvidence(evidence, exchanges, Date.parse(run.createdAt))) continue;
        plans.push({ plan, evidence, at: Date.parse(run.createdAt) });
      } catch (cause) {
        // A malformed planning candidate may be ignored, but a verified
        // archive conflict is a property of the evidence set itself. Never
        // relabel that conflict as merely missing evidence and then select a
        // more convenient candidate from the same time window.
        if (cause?.code === BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict || cause?.code === "BREAKDOWN_RECOVERY_CAPACITY") throw cause;
      }
    }
  }
  if (!plans.length) throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable, "\u672a\u627e\u5230\u4e0e\u5f53\u524d\u539f\u7247\u5b8c\u5168\u4e00\u81f4\u7684\u89c4\u5212\u8bc1\u636e");
  if (plans.some(candidate => !isDeepStrictEqual(candidate.plan, plans[0].plan) || !isDeepStrictEqual(candidate.evidence, plans[0].evidence))) {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f53\u524d\u4efb\u52a1\u5f52\u6863\u4e2d\u5305\u542b\u51b2\u7a81\u7684\u89c4\u5212\u6216\u539f\u7247\u8bc1\u636e");
  }

  const trustedRuns = [];
  for (const run of exchanges) {
    const raw = normalizeBreakdownModelResponse(responseOf(run), "context");
    if (!ownObject(raw) || !["overview", "narrativeStages", "replication", "sectionAnalyses"].some(key => raw[key] !== undefined)) continue;
    const evidences = promptJsonValues(run.prompt, ["\u5b8c\u6574\u8bc1\u636e\u548c\u524d\u540e\u6587\uff1a", "\u5b8c\u6574\u8bc1\u636e\uff1a"]).map(value => exactArchiveEvidence(value, record)).filter(Boolean);
    const structures = promptJsonValues(run.prompt, ["\u6574\u7247\u7ed3\u6784\uff1a", "\u5b8c\u6574\u7ed3\u6784\uff1a"]);
    const batches = promptJsonValues(run.prompt, ["\u672c\u6279\u677f\u5757\uff1a"]);
    const matches = [];
    for (const evidence of evidences) for (const structure of structures) for (const planned of plans) {
      const segments = verifiedArchiveSegments(structure, planned.plan, evidence);
      if (!segments || !verifyArchivedVisualEvidence(evidence, exchanges, Date.parse(run.createdAt))) continue;
      if (evidence.analysisIssues.length) continue;
      const batch = batches.find(items => Array.isArray(items) && items.every((item, index) => isDeepStrictEqual(item, structure[structure.findIndex(section => section.id === items[0]?.id) + index]))) || null;
      if (batches.length && !batch) continue;
      const permitted = new Set((batch || structure).map(item => item.id));
      if (Array.isArray(raw.sectionAnalyses) && raw.sectionAnalyses.some(item => !permitted.has(item?.sectionId))) continue;
      matches.push({ evidence, segments });
    }
    if (!matches.length) {
      if (evidences.length && structures.length) {
        throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f53\u524d\u4efb\u52a1\u7684\u5206\u6790\u8bf7\u6c42\u4e0e\u5df2\u6838\u9a8c\u89c4\u5212\u6216\u6d4b\u91cf\u8bc1\u636e\u51b2\u7a81");
      }
      continue;
    }
    const first = matches[0];
    if (matches.some(match => !isDeepStrictEqual(match.evidence, first.evidence) || !isDeepStrictEqual(match.segments, first.segments))) {
      throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f53\u524d\u4efb\u52a1\u5f52\u6863\u4e2d\u5305\u542b\u51b2\u7a81\u7684\u7ed3\u6784\u6216\u6d4b\u91cf\u8bc1\u636e");
    }
    trustedRuns.push({ run, raw, ...first });
  }
  if (!trustedRuns.length) throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceUnavailable, "\u672a\u627e\u5230\u4e0e\u539f\u59cb\u89c4\u5212\u53ca\u6d4b\u91cf\u4e00\u81f4\u7684\u5b8c\u6574\u5206\u6790\u5f52\u6863");
  const firstTrusted = trustedRuns[0];
  if (trustedRuns.some(item => !isDeepStrictEqual(item.evidence, firstTrusted.evidence) || !isDeepStrictEqual(item.segments, firstTrusted.segments))) {
    throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.evidenceConflict, "\u5f53\u524d\u4efb\u52a1\u5f52\u6863\u4e2d\u5305\u542b\u51b2\u7a81\u7684\u5b8c\u6574\u8bc1\u636e");
  }

  const segments = firstTrusted.segments;
  const evidence = firstTrusted.evidence;
  const reportContext = { segments, transcriptSegments: record.transcriptSegments || [] };
  const fixedArchiveFields = {
    schemaVersion: 2,
    reportStatus: "complete",
    analysisRunId: runId,
    analysisSource: "asr+visual+context-model",
    coverage: {
      duration: record.facts.duration,
      sectionIds: segments.map(item => item.id),
      sentenceIds: (record.transcriptSegments || []).map(item => item.id),
      shotIds: evidence.shots.map(item => item.id),
    },
    visualEvidence: evidence.visualEvidence.map(visualFrame),
  };
  let recoveredReport = normalizePartialBreakdownReport(fixedArchiveFields, reportContext);
  let completeReport = null;
  for (const { raw } of trustedRuns) {
    try {
      // Validate each archived response before it can contribute content. Then
      // replay repair semantics exactly as the live pipeline does: an already
      // verified value wins, while later responses may only fill diagnosed
      // gaps. This prevents a repair response from rewriting valid analysis.
      const contribution = normalizePartialBreakdownReport({
        ...fixedArchiveFields,
        ...(ownObject(raw.overview) ? { overview: safeOverview(raw.overview, fixedArchiveFields.coverage.sectionIds) } : {}),
        ...(Array.isArray(raw.narrativeStages) ? { narrativeStages: raw.narrativeStages } : {}),
        ...(ownObject(raw.replication) ? { replication: raw.replication } : {}),
        ...(Array.isArray(raw.sectionAnalyses) ? { sectionAnalyses: raw.sectionAnalyses.map(safeDetail) } : {}),
      }, reportContext);
      const missingPaths = (recoveredReport.completeness?.issues || []).flatMap(item => {
        const indexed = canonicalPath(item.path, recoveredReport, segments);
        const identified = indexed.replace(/sectionAnalyses\[(\d+)\]/u, (match, index) => segments[Number(index)]
          ? `sectionAnalyses.${segments[Number(index)].id}`
          : match);
        return [item.path, indexed, identified];
      });
      const merged = fillBreakdownResponseGaps(recoveredReport, contribution, { missingPaths });
      delete merged.completeness;
      recoveredReport = normalizePartialBreakdownReport({ ...merged, ...fixedArchiveFields }, reportContext);
      if (recoveredReport.reportStatus === "complete" && !recoveredReport.completeness?.issues?.length) {
        completeReport = validateBreakdownReport(recoveredReport, reportContext);
      }
    } catch { /* Keep scanning later repair responses from this same archive. */ }
  }
  if (!completeReport) throw error(BREAKDOWN_ARCHIVE_RESTORE_CODES.incomplete, "\u5df2\u5f52\u6863\u7684\u6a21\u578b\u7ed3\u679c\u4ecd\u7f3a\u5c11\u53ef\u6838\u5bf9\u7684\u5fc5\u586b\u5185\u5bb9");
  const detailsById = new Map(completeReport.sectionAnalyses.map(item => [item.sectionId, item]));
  const restoredSegments = segments.map(section => ({ ...section, ...pick(detailsById.get(section.id), ["summary", "purpose", "transition", "evidence"]) }));
  return {
    record: {
      ...record,
      facts: { ...record.facts, breakdownInsights: completeReport },
      segments: restoredSegments,
      analysisStatus: "ready",
      analysisStage: "ready",
      analysisErrorCode: null,
      analysisErrorMessage: null,
    },
    sourceShots: evidence.shots.map(measuredShot),
    recoveredFields: countRestored({}, completeReport),
    exchangeCount: exchanges.length,
  };
}

/** Free deterministic recovery from one archive's already-paid exchanges.
 * This function never reads media, contacts a provider or writes a record. */
export function recoverVideoBreakdownRecord({ record, runs = [] } = {}) {
  if (!record?.id || record.executionState === "active") throw error("BREAKDOWN_RECOVERY_BUSY", "当前拆解任务仍在执行，暂不能恢复归档", 409);
  const original = record.facts?.breakdownInsights;
  const runId = record.facts?.analysisRunId;
  const start = Date.parse(record.facts?.analysisStartedAt);
  const end = Date.parse(record.updatedAt);
  if (!nonempty(runId) || original?.schemaVersion !== 2 || original.analysisRunId !== runId || !Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw error("BREAKDOWN_RECOVERY_RUN_UNAVAILABLE", "此记录缺少可验证的当前分析任务范围，不能跨任务恢复");
  }
  if (!Array.isArray(runs) || runs.length > BREAKDOWN_RECOVERY_LIMITS.maxRuns) throw error("BREAKDOWN_RECOVERY_CAPACITY", "归档交换数量超过安全恢复容量");
  const context = { segments: record.segments || [], transcriptSegments: record.transcriptSegments || [] };
  const base = normalizePartialBreakdownReport(original, context);
  const oldIssues = base.completeness?.issues || [];
  let recovered = clone(base), sourceShots = null, pendingOverview, totalBytes = 0;
  const exchanges = [];
  for (const run of runs) {
    const createdAt = Date.parse(run?.createdAt);
    if (!Number.isFinite(createdAt) || createdAt < start || createdAt > end || run.workflowType !== "video-breakdown" || run.parentRecordId !== record.id
      || run.analysisRunId && run.analysisRunId !== runId) continue;
    const bytes = new TextEncoder().encode(JSON.stringify(run)).byteLength;
    totalBytes += bytes;
    if (bytes > BREAKDOWN_RECOVERY_LIMITS.maxExchangeBytes || totalBytes > BREAKDOWN_RECOVERY_LIMITS.maxTotalBytes) throw error("BREAKDOWN_RECOVERY_CAPACITY", "归档交换内容超过安全恢复容量");
    const prompt = promptOf(run);
    if (prompt.length > BREAKDOWN_RECOVERY_LIMITS.maxPromptChars) throw error("BREAKDOWN_RECOVERY_CAPACITY", "归档证据文本超过安全恢复容量");
    const measured = evidenceFromPrompt(prompt, record, base);
    if (measured) {
      if (sourceShots && JSON.stringify(sourceShots) !== JSON.stringify(measured)) throw error("BREAKDOWN_RECOVERY_EVIDENCE_CONFLICT", "当前归档包含冲突的测量证据，未采用任何推测结果");
      sourceShots = measured;
    }
    exchanges.push({ ...run, prompt, measured });
  }
  if (!sourceShots) return { record, sourceShots: [], recoveredFields: 0, sourceShotsUnavailableReason: "当前分析归档中没有与原片文稿及覆盖范围一致的完整测量证据，不能从分镜或文件名拼造时间" };
  const measuredById = new Map(sourceShots.map(item => [item.id, item]));
  const batchGroups = { visual: [], context: [] };
  const visualLists = ["subjects", "actions", "visibleText", "uncertainties"];
  const verifiedVisualLists = new Set();
  const visualListGapPaths = new Set();
  const visualListIssues = new Map();
  for (const frame of base.visualEvidence || []) for (const key of visualLists) {
    const path = `visualEvidence.${frame.id}.${key}`;
    const knownIssue = oldIssues.find(item => canonicalPath(item.path, base, context.segments) === canonicalPath(path, base, context.segments));
    if (Array.isArray(frame[key]) && !knownIssue) verifiedVisualLists.add(path);
    else if (knownIssue) { visualListGapPaths.add(path); visualListIssues.set(path, { ...knownIssue, path }); }
  }
  for (const run of exchanges.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))) {
    const raw = responseOf(run);
    if (!raw) continue;
    const isVisual = Array.isArray(raw) || Array.isArray(raw.frames);
    if (!isVisual && !run.measured) continue;
    const adapted = normalizeBreakdownModelResponse(raw, isVisual ? "visual" : "context");
    const fields = {};
    if (isVisual) {
      const metadata = extractPromptJson(run.prompt, "本批附件ID与位置严格一一对应：");
      if (!Array.isArray(metadata) || !metadata.length || metadata.some(item => {
        const known = measuredById.get(item?.id);
        return !known || !["start", "end", "time"].every(key => sameNumber(item[key], known[key]));
      })) continue;
      const permitted = new Set(metadata.map(item => item.id));
      fields.visualEvidence = (adapted.frames || []).filter(frame => permitted.has(frame?.id)).map(frame => {
        for (const key of visualLists) {
          const path = `visualEvidence.${frame.id}.${key}`;
          if (Array.isArray(frame[key]) && frame[key].every(nonempty)) {
            verifiedVisualLists.add(path);
            visualListIssues.delete(path);
          } else if (!verifiedVisualLists.has(path)) {
            visualListGapPaths.add(path);
            visualListIssues.set(path, { path, code: Array.isArray(frame[key]) ? "invalid_list_item" : "missing_list",
              message: "原分析中的此画面识别列表仍缺失或格式异常，未将缺项推断为空观察结果" });
          }
        }
        return { ...pick(frame, ["id", "scene", "subjects", "actions", "visibleText", "visualPurpose", "uncertainties"]), time: measuredById.get(frame.id).time };
      });
      const group = metadata.map(item => item.id);
      if (!batchGroups.visual.some(item => sameIds(item, group))) batchGroups.visual.push(group);
    } else {
      if (ownObject(adapted.overview)) {
        pendingOverview = safeOverview(adapted.overview);
        fields.overview = safeOverview(adapted.overview, base.coverage.sectionIds);
      }
      if (Array.isArray(adapted.narrativeStages)) fields.narrativeStages = adapted.narrativeStages.map(item => pick(item, ["label", "description", "sectionIds"]));
      if (ownObject(adapted.replication)) fields.replication = pick(adapted.replication, ["mustKeep", "replaceable", "bonus", "avoid"]);
      if (Array.isArray(adapted.sectionAnalyses)) fields.sectionAnalyses = adapted.sectionAnalyses.map(safeDetail);
      const batch = extractPromptJson(run.prompt, "本批板块：");
      if (Array.isArray(batch) && batch.length && batch.every(item => base.coverage.sectionIds.includes(item?.id))) {
        const group = batch.map(item => item.id);
        if (!batchGroups.context.some(item => sameIds(item, group))) batchGroups.context.push(group);
      }
    }
    try {
      const candidate = { ...recovered, ...fields, reportStatus: "complete" };
      delete candidate.completeness;
      assertBreakdownPayloadCapacity(candidate, { maxBytes: BREAKDOWN_REPORT_LIMITS.maxReportBytes });
      const verified = normalizePartialBreakdownReport(candidate, context);
      const missingPaths = [...[...oldIssues, ...[...visualListGapPaths].map(path => ({ path }))].flatMap(item => {
        const indexed = canonicalPath(item.path, recovered, context.segments);
        const identified = indexed.replace(/sectionAnalyses\[(\d+)\]/u, (match, index) => context.segments[Number(index)] ? `sectionAnalyses.${context.segments[Number(index)].id}` : match);
        return [item.path, indexed, identified];
      }), "visualEvidence", "sectionAnalyses"];
      recovered = fillBreakdownResponseGaps(recovered, verified, { missingPaths });
      recovered.reportStatus = "complete";
      delete recovered.completeness;
      recovered = normalizePartialBreakdownReport(recovered, context);
    } catch (cause) {
      // A single malformed old output is not permission to use foreign IDs or
      // erase the archive. Capacity violations remain explicit, not truncated.
      if (/容量|超出/u.test(cause.message || "")) throw error("BREAKDOWN_RECOVERY_CAPACITY", "部分归档分析超过安全恢复容量");
    }
  }
  const freshIssues = [...(recovered.completeness?.issues || []), ...visualListIssues.values()];
  const allFrames = base.coverage.shotIds.every(id => completeFrame(recovered.visualEvidence?.find(frame => frame.id === id)));
  const allDetails = base.coverage.sectionIds.every(id => completeDetail(recovered.sectionAnalyses?.find(detail => detail.sectionId === id)));
  const unresolved = oldIssues.filter(item => {
    const path = canonicalPath(item.path, recovered, context.segments);
    if (fieldPath(path)) return freshIssues.some(other => {
      const otherPath = canonicalPath(other.path, recovered, context.segments);
      return path === otherPath || path.startsWith(`${otherPath}.`) || otherPath.startsWith(`${path}.`) || path.startsWith(`${otherPath}[`) || otherPath.startsWith(`${path}[`);
    });
    const batch = /^(visual|context)\.batch-(\d+)$/u.exec(path);
    if (batch) {
      const group = batchGroups[batch[1]][Number(batch[2]) - 1];
      if (!group) return true;
      return batch[1] === "visual" ? !group.every(id => completeFrame(recovered.visualEvidence?.find(frame => frame.id === id))) : !group.every(id => completeDetail(recovered.sectionAnalyses?.find(detail => detail.sectionId === id)));
    }
    if (/^visual(?:\.repair)?$/u.test(path)) return !allFrames;
    if (/^context(?:\.repair)?$/u.test(path)) return !allDetails;
    if (path === "synthesis" || path === "synthesis.repair") return freshIssues.some(other => /^(?:report\.)?(overview|narrativeStages|replication)(?:\.|\[|$)/u.test(other.path));
    return true;
  });
  const combinedIssues = [...freshIssues, ...unresolved];
  recovered.reportStatus = combinedIssues.length ? "partial" : "complete";
  if (combinedIssues.length) recovered.completeness = { status: "partial", issues: combinedIssues };
  else delete recovered.completeness;
  recovered = normalizePartialBreakdownReport(recovered, context);
  const recoveredRecord = { ...record, facts: { ...record.facts, breakdownInsights: recovered }, segments: context.segments.map(segment => {
    const detail = recovered.sectionAnalyses.find(item => item.sectionId === segment.id);
    if (!detail) return segment;
    const filled = { ...segment };
    for (const key of ["summary", "purpose", "transition", "evidence"]) if (filled[key] == null || typeof filled[key] === "string" && !filled[key].trim()) filled[key] = detail[key];
    return filled;
  }) };
  const overviewIncomplete = recovered.completeness?.issues?.some(item => /^(?:report\.)?overview(?:\.|\[|$)/u.test(item.path));
  return { record: recoveredRecord, sourceShots, recoveredFields: countRestored(base, recovered), ...(overviewIncomplete && pendingOverview ? { pendingOverview } : {}) };
}
