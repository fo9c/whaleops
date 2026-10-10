import { assertBreakdownPayloadCapacity, BREAKDOWN_REPORT_LIMITS, normalizePartialBreakdownReport } from "../shared/video-breakdown-report.mjs";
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
