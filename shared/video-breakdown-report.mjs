// The same lossless report contract is used before publication and before
// persistence. Invalid/incomplete model output must not turn into a completed
// report merely because a legacy sanitizer was able to shorten it.
export const BREAKDOWN_REPORT_LIMITS = Object.freeze({
  maxSections: 120,
  maxShots: 120,
  maxEvidenceShots: 240,
  maxSentences: 2000,
  maxTranscriptChars: 160_000,
  maxTextChars: 64_000,
  maxReportBytes: 2_000_000,
  maxPayloadBytes: 4_000_000,
});

function invalid(path, message) {
  throw Object.assign(new Error(`拆解报告不完整：${path} ${message}`), {
    code: "BREAKDOWN_REPORT_INVALID",
    statusCode: 422,
    path,
  });
}

function object(value, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(path, "必须为对象");
  return value;
}

function text(value, path, { optional = false, max = BREAKDOWN_REPORT_LIMITS.maxTextChars } = {}) {
  if (optional && (value == null || value === "")) return "";
  if (typeof value !== "string" || !value.trim()) invalid(path, "缺少有效文本");
  if (value.length > max) invalid(path, `超出 ${max} 字符容量，请分批处理`);
  return value;
}

function list(value, path, maximum, minimum = 0) {
  if (!Array.isArray(value) || value.length < minimum) invalid(path, "缺少有效列表");
  if (value.length > maximum) invalid(path, `超出 ${maximum} 项容量，请分批处理`);
  return value;
}

function stringList(value, path, maximum, minimum = 0) {
  return list(value, path, maximum, minimum).map((item, index) => text(item, `${path}[${index}]`));
}

function sameIds(actual, expected, path, { ordered = false } = {}) {
  const values = stringList(actual, path, 5000);
  if (new Set(values).size !== values.length || values.length !== expected.length
    || (ordered ? values.some((id, index) => id !== expected[index]) : values.some((id) => !expected.includes(id)))) {
    invalid(path, "证据覆盖不完整、重复或顺序错误");
  }
  return values;
}

function knownIds(value, known, path, minimum = 0) {
  const values = stringList(value, path, 5000, minimum);
  if (new Set(values).size !== values.length || values.some((id) => !known.has(id))) invalid(path, "引用了未知或重复的证据");
  return values;
}

function finiteTime(value, path) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) invalid(path, "不是有效的本地测量时间");
  return value;
}

// Guard the complete payload before any privacy sanitizer. The guard accepts
// optional undefined object properties, but rejects non-JSON values and cycles.
// It never replaces excess content with a silently shortened success result.
export function assertBreakdownPayloadCapacity(value, { maxBytes = BREAKDOWN_REPORT_LIMITS.maxPayloadBytes } = {}) {
  const active = new Set();
  const walk = (candidate, path, depth) => {
    if (depth > 24) invalid(path, "嵌套层级超过容量");
    if (candidate == null || typeof candidate === "boolean" || typeof candidate === "undefined") return;
    if (typeof candidate === "number") {
      if (!Number.isFinite(candidate)) invalid(path, "包含非有限数值");
      return;
    }
    if (typeof candidate === "string") {
      if (candidate.length > 1_000_000) invalid(path, "文本超出容量");
      return;
    }
    if (typeof candidate !== "object") invalid(path, "不是可归档的数据");
    if (active.has(candidate)) invalid(path, "包含循环引用");
    active.add(candidate);
    if (Array.isArray(candidate)) {
      if (candidate.length > 5000) invalid(path, "列表超出容量");
      candidate.forEach((item, index) => walk(item, `${path}[${index}]`, depth + 1));
    } else {
      const entries = Object.entries(candidate);
      if (entries.length > 300) invalid(path, "对象字段超出容量");
      entries.forEach(([key, item]) => walk(item, `${path}.${key}`, depth + 1));
    }
    active.delete(candidate);
  };
  walk(value, "payload", 0);
  let serialized;
  try { serialized = JSON.stringify(value); } catch { invalid("payload", "无法序列化"); }
  if (typeof serialized !== "string" || new TextEncoder().encode(serialized).byteLength > maxBytes) invalid("payload", "归档内容超出容量，请减少输入或分批处理");
  return value;
}

function sentenceEvidence(sentences) {
  const source = list(sentences, "transcriptSegments", BREAKDOWN_REPORT_LIMITS.maxSentences);
  const ids = new Set();
  let charCount = 0;
  source.forEach((sentence, index) => {
    object(sentence, `transcriptSegments[${index}]`);
    const id = text(sentence.id, `transcriptSegments[${index}].id`, { max: 160 });
    if (ids.has(id)) invalid("transcriptSegments", "句子标识重复");
    ids.add(id);
    const content = text(sentence.text, `transcriptSegments[${index}].text`);
    charCount += content.length;
    const start = finiteTime(sentence.start, `transcriptSegments[${index}].start`);
    const end = finiteTime(sentence.end, `transcriptSegments[${index}].end`);
    if (end <= start) invalid("transcriptSegments", "句子时间范围无效");
    if (index > 0 && start < source[index - 1].start) invalid("transcriptSegments", "句子顺序错误");
  });
  if (charCount > BREAKDOWN_REPORT_LIMITS.maxTranscriptChars) invalid("transcriptSegments", "完整文案超出容量，请分批处理");
  return source;
}

/** Map a model's evidence IDs to local times; never accept model-made seconds. */
export function validateBreakdownPlan(plan, { sentences = [], shots = [], duration } = {}) {
  object(plan, "plan");
  assertBreakdownPayloadCapacity(plan);
  const speech = sentenceEvidence(sentences);
  const videoDuration = finiteTime(duration, "duration");
  if (videoDuration <= 0) invalid("duration", "必须大于零");
  const shotList = list(shots, "shots", BREAKDOWN_REPORT_LIMITS.maxShots);
  const boundaries = new Map([["video:start", 0], ["video:end", videoDuration]]);
  const shotIds = new Set();
  shotList.forEach((shot, index) => {
    object(shot, `shots[${index}]`);
    const id = text(shot.id, `shots[${index}].id`, { max: 160 });
    if (shotIds.has(id)) invalid("shots", "画面证据标识重复");
    shotIds.add(id);
    const start = finiteTime(shot.start ?? shot.time, `shots[${index}].start`);
    const end = finiteTime(shot.end ?? shot.time, `shots[${index}].end`);
    if (end < start || end > videoDuration) invalid("shots", "画面证据越过视频范围");
    if (shot.time != null && (finiteTime(shot.time, `shots[${index}].time`) < start || shot.time > end)) invalid("shots", "抓帧时间不在本地画面范围内");
    boundaries.set(`${id}:start`, start);
    boundaries.set(`${id}:end`, end);
  });
  const proposals = list(plan.sections, "plan.sections", BREAKDOWN_REPORT_LIMITS.maxSections, 1);
  const sectionIds = new Set();
  const readSide = (proposal, side, path) => {
    if (Object.hasOwn(proposal, side) || Object.hasOwn(proposal, `${side}Seconds`)) invalid(path, "不得提供模型编写的秒数");
    const index = proposal[`${side}SentenceIndex`];
    const boundaryId = proposal[`${side}BoundaryId`];
    if (index != null && boundaryId != null) invalid(path, "一句边界只可引用一种证据");
    if (index != null) {
      if (!Number.isInteger(index) || index < 1 || index > speech.length) invalid(path, "引用了不存在的句子索引");
      return { time: speech[index - 1][side], sentenceIndex: index };
    }
    if (typeof boundaryId !== "string" || !boundaries.has(boundaryId)) invalid(path, "引用了不存在的本地边界");
    return { time: boundaries.get(boundaryId), boundaryId };
  };
  const raw = proposals.map((proposal, index) => {
    object(proposal, `plan.sections[${index}]`);
    const id = proposal.id == null ? `section-${index + 1}` : text(proposal.id, `plan.sections[${index}].id`, { max: 160 });
    if (sectionIds.has(id)) invalid("plan.sections", "板块标识重复");
    sectionIds.add(id);
    const start = readSide(proposal, "start", `plan.sections[${index}].start`);
    const end = readSide(proposal, "end", `plan.sections[${index}].end`);
    if (end.time <= start.time || end.time > videoDuration) invalid("plan.sections", "板块时间范围无效");
    if (start.sentenceIndex && end.sentenceIndex && end.sentenceIndex < start.sentenceIndex) invalid("plan.sections", "句子范围倒序");
    return { proposal, id, start, end };
  });
  raw.forEach((section, index) => {
    if (index === 0) return;
    const previous = raw[index - 1];
    // Adjacent speakers may overlap in a real ASR response. Their evidence
    // still belongs to distinct sentence-index ranges, while the display
    // boundary is the next section's measured start.
    const adjacentSpeech = previous.end.sentenceIndex && section.start.sentenceIndex
      && previous.end.sentenceIndex < section.start.sentenceIndex;
    if (section.start.time <= previous.start.time || (section.start.time < previous.end.time && !adjacentSpeech)) invalid("plan.sections", "板块重叠或倒序");
  });
  const assignments = new Map();
  const result = raw.map((section, index) => {
    const start = index === 0 ? 0 : section.start.time;
    const end = index === raw.length - 1 ? videoDuration : raw[index + 1].start.time;
    if (end <= start) invalid("plan.sections", "板块没有可展示的时长");
    const matching = speech.filter((sentence, sentenceIndex) => {
      const oneBased = sentenceIndex + 1;
      const beginsInRange = section.start.sentenceIndex != null
        ? oneBased >= section.start.sentenceIndex
        : (sentence.start + sentence.end) / 2 >= start;
      const endsInRange = section.end.sentenceIndex != null
        ? oneBased <= section.end.sentenceIndex
        : (sentence.start + sentence.end) / 2 < end || (index === raw.length - 1 && (sentence.start + sentence.end) / 2 === end);
      return beginsInRange && endsInRange;
    });
    matching.forEach((sentence) => {
      if (assignments.has(sentence.id)) invalid("plan.sections", "同一句口播被重复分配");
      assignments.set(sentence.id, section.id);
    });
    const associatedShots = shotList.filter((shot) => {
      const measuredTime = shot.time ?? ((shot.start + shot.end) / 2);
      return measuredTime >= start && (measuredTime < end || index === raw.length - 1 && measuredTime === end);
    }).map((shot) => shot.id);
    return {
      id: section.id, start, end,
      title: text(section.proposal.title, `plan.sections[${index}].title`, { max: 320 }),
      tag: text(section.proposal.tag, `plan.sections[${index}].tag`, { optional: true, max: 80 }) || "内容",
      sentenceIds: matching.map((sentence) => sentence.id),
      shotIds: associatedShots,
      ...(section.start.sentenceIndex != null ? { startSentenceIndex: section.start.sentenceIndex } : { startBoundaryId: section.start.boundaryId }),
      ...(section.end.sentenceIndex != null ? { endSentenceIndex: section.end.sentenceIndex } : { endBoundaryId: section.end.boundaryId }),
      boundarySource: section.start.sentenceIndex != null || section.end.sentenceIndex != null ? "asr+semantic-model" : "local-visual+semantic-model",
    };
  });
  if (assignments.size !== speech.length) invalid("plan.sections", "部分原片文案没有归属板块");
  return result;
}

// Local timeline, task identity and evidence coverage remain mandatory even
// when optional model analysis is only partly available.
function validateReportStructure(report, { segments = [], transcriptSegments = [] } = {}) {
  object(report, "report");
  assertBreakdownPayloadCapacity(report, { maxBytes: BREAKDOWN_REPORT_LIMITS.maxReportBytes });
  if (report.schemaVersion !== 2 || !["complete", "partial"].includes(report.reportStatus)) invalid("report", "尚未形成可归档的版本2报告");
  text(report.analysisRunId, "report.analysisRunId", { max: 160 });
  const sectionList = list(segments, "segments", BREAKDOWN_REPORT_LIMITS.maxSections, 1);
  const sectionIds = sectionList.map((segment, index) => text(segment?.id, `segments[${index}].id`, { max: 160 }));
  const sectionSet = new Set(sectionIds);
  if (sectionSet.size !== sectionIds.length) invalid("segments", "板块标识重复");
  const speech = sentenceEvidence(transcriptSegments);
  const sentenceIds = speech.map((sentence) => sentence.id);
  const sentenceSet = new Set(sentenceIds);
  const shotIds = [...new Set(sectionList.flatMap((segment) => stringList(segment.shotIds || [], "segments.shotIds", BREAKDOWN_REPORT_LIMITS.maxEvidenceShots)))];
  if (shotIds.length > BREAKDOWN_REPORT_LIMITS.maxEvidenceShots) invalid("segments.shotIds", "画面证据超出容量");
  const coverage = object(report.coverage, "report.coverage");
  const duration = finiteTime(coverage.duration, "report.coverage.duration");
  if (!duration) invalid("report.coverage.duration", "缺少视频时长");
  sectionList.forEach((segment, index) => {
    const start = finiteTime(segment.start, `segments[${index}].start`);
    const end = finiteTime(segment.end, `segments[${index}].end`);
    if (end <= start || end > duration + 0.001 || (index === 0 && start !== 0)
      || index > 0 && Math.abs(start - sectionList[index - 1].end) > 0.001) invalid("segments", "剧情板块未完整连续覆盖视频");
  });
  if (Math.abs(sectionList.at(-1).end - duration) > 0.001) invalid("segments", "缺少视频结尾覆盖");
  sameIds(coverage.sectionIds, sectionIds, "report.coverage.sectionIds", { ordered: true });
  sameIds(coverage.sentenceIds, sentenceIds, "report.coverage.sentenceIds", { ordered: true });
  sameIds(coverage.shotIds, shotIds, "report.coverage.shotIds");
  const assigned = sectionList.flatMap((segment, index) => knownIds(segment.sentenceIds || [], sentenceSet, `segments[${index}].sentenceIds`));
  sameIds(assigned, sentenceIds, "segments.sentenceIds", { ordered: true });
  sectionList.forEach((segment, index) => {
    (segment.sentenceIds || []).forEach((id) => {
      const sentence = speech.find((item) => item.id === id);
      if (sentence.end <= segment.start || sentence.start >= segment.end) invalid(`segments[${index}].sentenceIds`, "口播证据不在对应板块的时间范围内");
    });
  });
  return { sectionList, sectionIds, sectionSet, speech, sentenceSet, shotIds, duration };
}

/** Validate a canonical report; partial reports must be explicitly normalized. */
export function validateBreakdownReport(report, context = {}) {
  const { sectionList, sectionIds, sectionSet, speech, sentenceSet } = validateReportStructure(report, context);
  if (report.reportStatus === "partial") {
    const completeness = object(report.completeness, "report.completeness");
    if (completeness.status !== "partial" || !Array.isArray(completeness.issues) || !completeness.issues.length) invalid("report.completeness", "部分结果必须注明未完成的内容");
    const normalized = normalizePartialBreakdownReport(report, context);
    if (JSON.stringify(normalized) !== JSON.stringify(report)) invalid("report", "部分结果尚未完成安全归一化");
    return normalized;
  }
  if (report.completeness?.issues?.length || report.completeness?.status === "partial") invalid("report.completeness", "不能将存在缺项的报告标记为完整");
  const stages = (value, path, { minimum = 0, complete = false } = {}) => {
    const source = list(value, path, BREAKDOWN_REPORT_LIMITS.maxSections, minimum);
    const references = [];
    let previousStageStart = -1;
    source.forEach((stage, index) => {
      object(stage, `${path}[${index}]`);
      text(stage.label, `${path}[${index}].label`, { max: 320 });
      text(stage.description, `${path}[${index}].description`);
      const linked = knownIds(stage.sectionIds, sectionSet, `${path}[${index}].sectionIds`, 1);
      if (linked.some((id, position) => position > 0 && sectionIds.indexOf(id) < sectionIds.indexOf(linked[position - 1]))) invalid(path, "阶段内部顺序错误");
      const stageStart = sectionIds.indexOf(linked[0]);
      if (stageStart < previousStageStart) invalid(path, "阶段推进顺序错误");
      previousStageStart = stageStart;
      references.push(...linked);
    });
    if (complete) sameIds(references, sectionIds, `${path}.sectionIds`, { ordered: true });
    return source;
  };
  const overview = object(report.overview, "report.overview");
  text(overview.coreKernel, "report.overview.coreKernel");
  // Retained for old archives only. New full analysis uses narrativeStages;
  // omitting this retired field must not require a paid completion request.
  if (overview.contentMechanism !== undefined) stringList(overview.contentMechanism, "report.overview.contentMechanism", 120);
  text(overview.hook, "report.overview.hook");
  const hooks = list(overview.hookEvidence, "report.overview.hookEvidence", 120);
  hooks.forEach((item, index) => {
    object(item, `report.overview.hookEvidence[${index}]`);
    const quote = text(item.quote, `report.overview.hookEvidence[${index}].quote`);
    const evidenceIds = knownIds(item.sentenceIds, sentenceSet, `report.overview.hookEvidence[${index}].sentenceIds`, 1);
    const original = evidenceIds.map((id) => speech.find((sentence) => sentence.id === id).text).join("").replace(/\s+/gu, "");
    if (!original.includes(quote.replace(/\s+/gu, ""))) invalid("report.overview.hookEvidence", "引用文案与原句不一致");
  });
  if (!hooks.length) text(overview.hookEvidenceAbsenceReason, "report.overview.hookEvidenceAbsenceReason");
  if (!stages(overview.emotionStages, "report.overview.emotionStages").length) text(overview.emotionAbsenceReason, "report.overview.emotionAbsenceReason");
  if (!stages(overview.conversionStages, "report.overview.conversionStages").length) text(overview.conversionAbsenceReason, "report.overview.conversionAbsenceReason");
  stages(report.narrativeStages, "report.narrativeStages", { minimum: 1, complete: true });
  const replication = object(report.replication, "report.replication");
  for (const key of ["mustKeep", "replaceable", "bonus", "avoid"]) stringList(replication[key], `report.replication.${key}`, 120, key === "mustKeep" ? 1 : 0);
  const analyses = list(report.sectionAnalyses, "report.sectionAnalyses", BREAKDOWN_REPORT_LIMITS.maxSections, 1);
  sameIds(analyses.map((item) => item?.sectionId), sectionIds, "report.sectionAnalyses.sectionId", { ordered: true });
  analyses.forEach((item, index) => {
    object(item, `report.sectionAnalyses[${index}]`);
    text(item.summary, `report.sectionAnalyses[${index}].summary`);
    text(item.purpose, `report.sectionAnalyses[${index}].purpose`);
    const evidence = object(item.evidence, `report.sectionAnalyses[${index}].evidence`);
    const linkedSentences = knownIds(evidence.sentenceIds, new Set(sectionList[index].sentenceIds || []), `report.sectionAnalyses[${index}].evidence.sentenceIds`);
    const linkedShots = knownIds(evidence.shotIds, new Set(sectionList[index].shotIds || []), `report.sectionAnalyses[${index}].evidence.shotIds`);
    if (!linkedSentences.length && !linkedShots.length) {
      // Explicit absence is different from an omitted evidence field. A silent
      // section whose frame could not be recovered may retain its measured
      // position, but cannot pretend to have a grounded visual conclusion.
      if (sectionList[index].sentenceIds?.length) invalid(`report.sectionAnalyses[${index}].evidence`, "未关联已有的口播证据");
      text(sectionList[index].evidenceUnavailableReason, `segments[${index}].evidenceUnavailableReason`);
    }
    object(item.transition, `report.sectionAnalyses[${index}].transition`);
    for (const key of ["fromPrevious", "whyNow", "pacing", "toNext"]) {
      text(item.transition[key], `report.sectionAnalyses[${index}].transition.${key}`);
    }
  });
  return JSON.parse(JSON.stringify(report));
}

/**
 * Keep the usable model response without turning omissions into conclusions.
 * Only analysis fields are recoverable: measured coverage, IDs, capacity and
 * task identity are still fatal. The result is idempotent and can be archived
 * by validateBreakdownReport; incompleteness is never labelled complete.
 */
export function normalizePartialBreakdownReport(report, context = {}) {
  const { sectionList, sectionIds, sectionSet, speech, sentenceSet, shotIds, duration } = validateReportStructure(report, context);
  const result = JSON.parse(JSON.stringify(report));
  const issues = [];
  const issueKeys = new Set();
  const addIssue = (path, code, message, diagnostic = {}) => {
    const key = `${path}:${code}`;
    if (!issueKeys.has(key)) {
      issueKeys.add(key);
      issues.push({ path, code, message, ...diagnostic });
    }
  };
  if (report.completeness != null) {
    const incoming = object(report.completeness, "report.completeness");
    if (!["complete", "partial"].includes(incoming.status)) invalid("report.completeness.status", "状态无效");
    list(incoming.issues, "report.completeness.issues", 5000).forEach((entry, index) => {
      object(entry, `report.completeness.issues[${index}]`);
      const httpStatus = Number(entry.httpStatus);
      const errorCode = typeof entry.errorCode === "string" && /^[a-z0-9_-]{1,100}$/i.test(entry.errorCode) ? entry.errorCode : undefined;
      const issuePath = text(entry.path, `report.completeness.issues[${index}].path`, { max: 320 });
      const issueCode = text(entry.code, `report.completeness.issues[${index}].code`, { max: 120 });
      const issueMessage = text(entry.message, `report.completeness.issues[${index}].message`, { max: 2000 });
      // An old normalizer materialized absent contentMechanism as [] and left
      // a required-field issue. Retire that requirement, not invalid legacy
      // values or unrelated evidence/provider failures.
      let retainedIssueCode = issueCode;
      if (issuePath === "report.overview.contentMechanism" && issueCode.toUpperCase() === "MISSING_FIELD") {
        const legacyValue = report.overview?.contentMechanism;
        if (legacyValue === undefined || Array.isArray(legacyValue) && !legacyValue.length) return;
        // Invalid supplied values remain incomplete after normalization to [];
        // distinguish them from the obsolete minimum-length requirement.
        if (!Array.isArray(legacyValue)) retainedIssueCode = "INVALID_LEGACY_FIELD";
      }
      addIssue(issuePath, retainedIssueCode, issueMessage, {
          ...(Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? { httpStatus } : {}),
          ...(errorCode ? { errorCode } : {}),
        });
    });
  }
  const isObject = value => value && typeof value === "object" && !Array.isArray(value);
  const readObject = (value, path) => {
    if (!isObject(value)) {
      addIssue(path, "MISSING_FIELD", "本项分析未返回有效内容，其他已解析内容已保留。");
      return {};
    }
    return value;
  };
  const readText = (value, path, { required = true, max = BREAKDOWN_REPORT_LIMITS.maxTextChars } = {}) => {
    if (typeof value === "string" && value.trim()) return text(value, path, { max });
    if (required || value != null && value !== "") addIssue(path, "MISSING_FIELD", "本项分析未返回有效内容，其他已解析内容已保留。");
    return undefined;
  };
  const readArray = (value, path, maximum = 120) => {
    if (!Array.isArray(value)) {
      addIssue(path, "MISSING_FIELD", "本项分析列表未完整返回，其他已解析内容已保留。");
      return [];
    }
    return list(value, path, maximum);
  };
  const readStrings = (value, path, maximum = 120, minimum = 0) => {
    const clean = readArray(value, path, maximum).flatMap((item, index) => {
      const content = readText(item, `${path}[${index}]`);
      return content === undefined ? [] : [content];
    });
    if (clean.length < minimum) addIssue(path, "MISSING_FIELD", "本项分析未返回有效内容，其他已解析内容已保留。");
    return clean;
  };
  const readIds = (value, known, path, minimum = 0) => {
    const used = new Set();
    const clean = readArray(value, path, 5000).filter((id, index) => {
      if (typeof id !== "string" || !known.has(id) || used.has(id)) {
        addIssue(`${path}[${index}]`, "INVALID_REFERENCE", "部分证据关联未能核对，已移除无法确认的关联。");
        return false;
      }
      used.add(id);
      return true;
    });
    if (clean.length < minimum) addIssue(path, "MISSING_FIELD", "本项未获得可核对的证据关联。");
    return clean;
  };
  const assignText = (target, source, key, path, options) => {
    const content = readText(source[key], `${path}.${key}`, options);
    if (content === undefined) delete target[key];
    else target[key] = content;
  };
  const readStages = (value, path, { complete = false } = {}) => {
    const clean = readArray(value, path, BREAKDOWN_REPORT_LIMITS.maxSections).flatMap((entry, index) => {
      const firstLinkedId = Array.isArray(entry?.sectionIds) && sectionIds.find(id => entry.sectionIds.includes(id));
      const itemPath = firstLinkedId ? `${path}.${firstLinkedId}` : `${path}[${index}]`;
      const source = readObject(entry, itemPath);
      const label = readText(source.label, `${itemPath}.label`, { max: 320 });
      const description = readText(source.description, `${itemPath}.description`);
      const linked = readIds(source.sectionIds, sectionSet, `${itemPath}.sectionIds`, 1);
      if (!linked.length || label === undefined && description === undefined) return [];
      const sorted = [...linked].sort((a, b) => sectionIds.indexOf(a) - sectionIds.indexOf(b));
      if (sorted.some((id, position) => linked[position] !== id)) addIssue(`${itemPath}.sectionIds`, "INVALID_REFERENCE", "部分阶段关联顺序已按视频内容重新排列。");
      const output = { ...source, sectionIds: sorted };
      if (label === undefined) delete output.label; else output.label = label;
      if (description === undefined) delete output.description; else output.description = description;
      return [output];
    });
    const sorted = [...clean].sort((a, b) => sectionIds.indexOf(a.sectionIds[0]) - sectionIds.indexOf(b.sectionIds[0]));
    if (sorted.some((stage, index) => stage !== clean[index])) addIssue(path, "INVALID_REFERENCE", "部分阶段顺序已按视频内容重新排列。");
    const references = sorted.flatMap(item => item.sectionIds);
    if (complete && (references.length !== sectionIds.length || references.some((id, index) => id !== sectionIds[index]))) {
      addIssue(`${path}.sectionIds`, "INCOMPLETE_COVERAGE", "剧情阶段链尚未覆盖全部板块，已保留能够确认的阶段。");
    }
    return sorted;
  };

  const overview = readObject(report.overview, "report.overview");
  result.overview = { ...overview };
  for (const key of ["coreKernel", "hook"]) assignText(result.overview, overview, key, "report.overview");
  if (overview.contentMechanism === undefined) delete result.overview.contentMechanism;
  else if (Array.isArray(overview.contentMechanism)) result.overview.contentMechanism = readStrings(overview.contentMechanism, "report.overview.contentMechanism", 120);
  else {
    result.overview.contentMechanism = [];
    addIssue("report.overview.contentMechanism", "INVALID_LEGACY_FIELD", "旧版分析字段类型无效，其他已解析内容已保留。");
  }
  result.overview.hookEvidence = readArray(overview.hookEvidence, "report.overview.hookEvidence").flatMap((entry, index) => {
    const path = `report.overview.hookEvidence[${index}]`;
    const source = readObject(entry, path);
    const quote = readText(source.quote, `${path}.quote`);
    const evidenceIds = readIds(source.sentenceIds, sentenceSet, `${path}.sentenceIds`, 1);
    if (!quote || !evidenceIds.length) return [];
    const original = evidenceIds.map(id => speech.find(sentence => sentence.id === id).text).join("").replace(/\s+/gu, "");
    if (!original.includes(quote.replace(/\s+/gu, ""))) {
      addIssue(path, "INVALID_REFERENCE", "部分引用文案无法与原片转写核对，已隐藏无法确认的原文。");
      return [];
    }
    return [{ ...source, quote, sentenceIds: evidenceIds }];
  });
  assignText(result.overview, overview, "hookEvidenceAbsenceReason", "report.overview", { required: !result.overview.hookEvidence.length });
  for (const [key, absenceKey] of [["emotionStages", "emotionAbsenceReason"], ["conversionStages", "conversionAbsenceReason"]]) {
    result.overview[key] = readStages(overview[key], `report.overview.${key}`);
    assignText(result.overview, overview, absenceKey, "report.overview", { required: !result.overview[key].length });
  }
  result.narrativeStages = readStages(report.narrativeStages, "report.narrativeStages", { complete: true });
  const replication = readObject(report.replication, "report.replication");
  result.replication = { ...replication };
  for (const key of ["mustKeep", "replaceable", "bonus", "avoid"]) result.replication[key] = readStrings(replication[key], `report.replication.${key}`, 120, key === "mustKeep" ? 1 : 0);

  const detailsById = new Map();
  readArray(report.sectionAnalyses, "report.sectionAnalyses", BREAKDOWN_REPORT_LIMITS.maxSections).forEach((entry, index) => {
    const canonicalIndex = sectionIds.indexOf(entry?.sectionId);
    const path = `report.sectionAnalyses[${canonicalIndex < 0 ? index : canonicalIndex}]`;
    const source = readObject(entry, path);
    if (!sectionSet.has(source.sectionId) || detailsById.has(source.sectionId)) {
      addIssue(`${path}.sectionId`, "INVALID_REFERENCE", "部分板块分析关联无效，已保留其他板块的真实解析。");
      return;
    }
    const output = { ...source };
    for (const key of ["summary", "purpose"]) assignText(output, source, key, path);
    const section = sectionList.find(item => item.id === source.sectionId);
    const evidence = readObject(source.evidence, `${path}.evidence`);
    const hasForeignEvidence = ["sentenceIds", "shotIds"].some(key => Array.isArray(evidence[key])
      && evidence[key].some(id => !(section[key] || []).includes(id)));
    output.evidence = { ...evidence,
      sentenceIds: readIds(evidence.sentenceIds, new Set(section.sentenceIds || []), `${path}.evidence.sentenceIds`),
      shotIds: readIds(evidence.shotIds, new Set(section.shotIds || []), `${path}.evidence.shotIds`),
    };
    if (!output.evidence.sentenceIds.length && !output.evidence.shotIds.length) {
      if (section.sentenceIds?.length || !section.evidenceUnavailableReason) addIssue(`${path}.evidence`, "MISSING_FIELD", "本段分析尚未关联可核对的原片证据。");
    }
    const transition = readObject(source.transition, `${path}.transition`);
    output.transition = { ...transition };
    for (const key of ["fromPrevious", "whyNow", "pacing", "toNext"]) assignText(output.transition, transition, key, `${path}.transition`);
    if (hasForeignEvidence || !output.evidence.sentenceIds.length && !output.evidence.shotIds.length
      && (section.sentenceIds?.length || section.shotIds?.length)) {
      // Foreign references may support claims unrelated to the valid IDs;
      // zero links likewise cannot ground a local section. Retain the section
      // position and verified links, not the unsupported conclusions.
      for (const key of ["summary", "purpose"]) {
        delete output[key];
        addIssue(`${path}.${key}`, "MISSING_FIELD", "本段结论未能关联原片证据，已隐藏无法确认的分析。");
      }
      output.transition = {};
      for (const key of ["fromPrevious", "whyNow", "pacing", "toNext"]) addIssue(`${path}.transition.${key}`, "MISSING_FIELD", "本段上下文未能关联原片证据，已隐藏无法确认的分析。");
    }
    detailsById.set(source.sectionId, output);
  });
  result.sectionAnalyses = sectionIds.flatMap(id => {
    if (detailsById.has(id)) return [detailsById.get(id)];
    addIssue(`report.sectionAnalyses[${sectionIds.indexOf(id)}]`, "MISSING_SECTION", "部分剧情板块未返回详细分析，时间轴和其他板块已保留。");
    return [];
  });

  if (report.visualEvidence != null) {
    const permitted = new Set(shotIds);
    const used = new Set();
    result.visualEvidence = readArray(report.visualEvidence, "report.visualEvidence", BREAKDOWN_REPORT_LIMITS.maxEvidenceShots).flatMap((entry, index) => {
      const path = permitted.has(entry?.id) ? `report.visualEvidence.${entry.id}` : `report.visualEvidence[${index}]`;
      const source = readObject(entry, path);
      if (!permitted.has(source.id) || used.has(source.id)) {
        addIssue(`${path}.id`, "INVALID_REFERENCE", "部分画面证据关联无效，已保留其他能够确认的画面。");
        return [];
      }
      used.add(source.id);
      const output = { ...source };
      for (const key of ["scene", "visualPurpose"]) assignText(output, source, key, path);
      for (const key of ["subjects", "actions", "visibleText", "uncertainties"]) output[key] = readStrings(source[key], `${path}.${key}`);
      if (source.time != null && (typeof source.time !== "number" || !Number.isFinite(source.time) || source.time < 0 || source.time > duration)) {
        delete output.time;
        addIssue(`${path}.time`, "INVALID_REFERENCE", "部分画面时间无法核对，已移除该时间标记。");
      }
      return [output];
    });
  }

  const hasUsableContent = result.overview.coreKernel || result.overview.hook || result.overview.contentMechanism?.length
    || result.narrativeStages.length || ["mustKeep", "replaceable", "bonus", "avoid"].some(key => result.replication[key].length)
    || result.sectionAnalyses.some(item => item.summary || item.purpose || ["fromPrevious", "whyNow", "pacing", "toNext"].some(key => item.transition[key]))
    || result.visualEvidence?.some(item => item.scene || item.visualPurpose || item.subjects?.length || item.actions?.length || item.visibleText?.length)
    || sectionList.some(item => typeof item.title === "string" && item.title.trim() && /semantic-model/.test(item.boundarySource || ""))
    || speech.length > 0 && sectionList.some(item => item.boundarySource === "local-evidence-envelope")
      && issues.some(item => item.code.toUpperCase() === "PLANNING_UNAVAILABLE");
  if (!hasUsableContent) invalid("report", "没有可展示的真实分析内容");
  if (issues.length) {
    result.reportStatus = "partial";
    result.completeness = { status: "partial", issues };
  } else {
    result.reportStatus = "complete";
    // Preserve the established complete-report shape (including no metadata).
    if (report.completeness == null) delete result.completeness;
    else result.completeness = { status: "complete", issues: [] };
    validateBreakdownReport(result, context);
  }
  assertBreakdownPayloadCapacity(result, { maxBytes: BREAKDOWN_REPORT_LIMITS.maxReportBytes });
  return JSON.parse(JSON.stringify(result));
}
