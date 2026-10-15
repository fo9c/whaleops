import { validateBreakdownReport } from "../shared/video-breakdown-report.mjs";

function publicationError(code, message, extras = {}) {
  return Object.assign(new Error(message), { code, ...extras });
}

function unwrapRecord(value) {
  return value?.record ?? value;
}

function validateReadyRecord(record, expectedRunId) {
  if (!record || record.analysisStatus !== "ready" || record.analysisStage !== "ready") {
    throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "拆解报告尚未完整归档，请重试保存");
  }
  const report = record.facts?.breakdownInsights;
  if (!report || report.analysisRunId !== expectedRunId || record.facts?.analysisRunId !== expectedRunId) {
    throw publicationError("BREAKDOWN_ANALYSIS_STALE", "归档报告与本次分析任务不一致，请查看最新任务");
  }
  validateBreakdownReport(report, { segments: record.segments, transcriptSegments: record.transcriptSegments });
  const duration = Number(record.facts.duration);
  if (!Number.isFinite(duration) || duration <= 0 || Math.abs(duration - report.coverage.duration) > .001) {
    throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "归档报告尚未完整覆盖原视频，请重试保存");
  }
  return record;
}

/**
 * Publication is a save-and-read barrier, never a merge with the temporary
 * analysis state. The returned object is exactly the validated archive detail,
 * so fresh completion and history use the same fields and media references.
 * A caller may retry this operation without running the analysis again.
 */
export async function saveCanonicalBreakdownReport({ record, saveRecord, readRecord, isCurrent = () => true }) {
  const check = () => {
    if (!isCurrent()) throw publicationError("STALE_ANALYSIS", "分析来源已切换或记录已删除，本次结果未发布");
  };
  check();
  if (typeof saveRecord !== "function" || typeof readRecord !== "function") {
    throw publicationError("BREAKDOWN_PUBLICATION_UNAVAILABLE", "拆解记录保存服务不可用");
  }
  const runId = record?.facts?.breakdownInsights?.analysisRunId;
  if (!runId) throw publicationError("BREAKDOWN_REPORT_INVALID", "缺少本次完整拆解报告");
  validateReadyRecord(record, runId);
  let savedId;
  try {
    check();
    const saved = unwrapRecord(await saveRecord(record));
    check();
    savedId = typeof saved?.id === "string" ? saved.id : "";
    if (!savedId) throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "保存服务未返回拆解记录标识，请重试保存");
  } catch (error) {
    check();
    throw Object.assign(error, { publicationStage: "save" });
  }
  try {
    check();
    const canonical = unwrapRecord(await readRecord(savedId));
    check();
    if (!canonical || canonical.id !== savedId) throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "尚未读取到已保存的拆解记录，请重试保存");
    validateReadyRecord(canonical, runId);
    check();
    return canonical;
  } catch (error) {
    check();
    throw Object.assign(error, { publicationStage: "read", savedRecordId: savedId });
  }
}

/** Restore an interrupted archive from server-owned exchanges only. The
 * browser sends an identity, never report data, and publishes only a verified
 * read-back of the same record/run. Retrying cannot launch analysis work. */
export async function restoreCanonicalBreakdownArchive({ recordId, analysisRunId, restoreArchive, readRecord, isCurrent = () => true }) {
  const check = () => {
    if (!isCurrent()) throw publicationError("STALE_ANALYSIS", "记录已切换，本次恢复结果未发布");
  };
  const validate = value => {
    const record = unwrapRecord(value);
    if (record?.id !== recordId) throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "尚未读取到本次恢复的记录，请重试恢复");
    validateReadyRecord(record, analysisRunId);
    if (record.facts.breakdownInsights.reportStatus !== "complete") {
      throw publicationError("BREAKDOWN_ARCHIVE_INCOMPLETE", "原始分析尚不能恢复为完整报告，未采用推测内容");
    }
    return record;
  };
  check();
  if (!recordId || !analysisRunId || typeof restoreArchive !== "function" || typeof readRecord !== "function") {
    throw publicationError("BREAKDOWN_PUBLICATION_UNAVAILABLE", "此记录缺少可验证的归档恢复入口");
  }
  try {
    const restored = await restoreArchive({ recordId, analysisRunId });
    check();
    validate(restored);
  } catch (error) {
    check();
    throw Object.assign(error, { publicationStage: "restore" });
  }
  try {
    const canonical = await readRecord(recordId);
    check();
    return validate(canonical);
  } catch (error) {
    check();
    throw Object.assign(error, { publicationStage: "read", savedRecordId: recordId });
  }
}
