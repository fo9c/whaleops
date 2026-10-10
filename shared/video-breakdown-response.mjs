// Only normalize unambiguous response shapes. Never infer evidence IDs, time
// boundaries or conclusions from a filename, list position or a fuzzy match.
export function normalizeBreakdownModelResponse(value, stage) {
  if (stage === "visual" && Array.isArray(value)) {
    value = { frames: value.flatMap(item => Array.isArray(item?.frames) ? item.frames : [item]) };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const result = { ...value };
  if (stage === "visual" && Array.isArray(result.frames)) {
    result.frames = result.frames.map(frame => {
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) return frame;
      return { ...frame, subjects: Array.isArray(frame.subjects) ? frame.subjects.map(subject =>
        typeof subject === "string" ? subject : subject && typeof subject === "object"
          && typeof subject.description === "string" ? subject.description : subject) : frame.subjects };
    });
  }
  if (Array.isArray(result.sectionAnalyses)) {
    result.sectionAnalyses = result.sectionAnalyses.map(detail => {
      if (!detail || typeof detail !== "object" || Array.isArray(detail)) return detail;
      // A supplied canonical field wins, even if invalid. The alias must not
      // hide contradictory or foreign references from evidence validation.
      return detail.evidence === undefined && detail.evidenceRefs !== undefined
        ? { ...detail, evidence: detail.evidenceRefs } : detail;
    });
  }
  return result;
}

function usable(value) {
  return typeof value === "string" ? Boolean(value.trim()) : value != null;
}

// Inputs here must already have passed evidence validation. Keep original
// conclusions and fill only holes; a repair cannot erase good earlier work.
export function fillBreakdownResponseGaps(original, repaired, { missingPaths } = {}, path = "") {
  // An empty mechanism is valid only with a concrete absence reason. When
  // neither was returned, the validator reports the missing reason; allow
  // a verified repair to supply the mechanism instead of inventing absence.
  const absencePath = {
    "overview.hookEvidence": "overview.hookEvidenceAbsenceReason",
    "overview.emotionStages": "overview.emotionAbsenceReason",
    "overview.conversionStages": "overview.conversionAbsenceReason",
  }[path];
  const needsValue = () => !missingPaths || missingPaths.some(item => {
    const normalized = item.replace(/^report\./u, "");
    if (absencePath === normalized) return true;
    return normalized === path || normalized.startsWith(`${path}.`) || normalized.startsWith(`${path}[`);
  });
  if (Array.isArray(original)) {
    if (missingPaths && !needsValue()) return original;
    if (!original.length) return needsValue() ? repaired ?? original : original;
    if (!Array.isArray(repaired)) return original;
    const keyOf = item => item?.sectionId ?? item?.id ?? (Array.isArray(item?.sectionIds) && item.sectionIds.length ? JSON.stringify(item.sectionIds) : undefined);
    if (original.every(item => typeof keyOf(item) === "string")) {
      const existing = new Set(original.map(keyOf));
      return [...original.map((item, index) => fillBreakdownResponseGaps(item, repaired.find(other => keyOf(other) === keyOf(item)), { missingPaths },
        item?.sectionId ? `${path}.${item.sectionId}` : `${path}[${index}]`)),
        ...repaired.filter(item => typeof keyOf(item) === "string" && !existing.has(keyOf(item)))];
    }
    return original;
  }
  if (original && typeof original === "object") {
    const result = { ...original };
    for (const [key, value] of Object.entries(repaired && typeof repaired === "object" ? repaired : {})) {
      if (["completeness", "reportStatus"].includes(key)) continue;
      result[key] = fillBreakdownResponseGaps(original[key], value, { missingPaths }, path ? `${path}.${key}` : key);
    }
    delete result.completeness;
    delete result.reportStatus;
    return result;
  }
  return usable(original) ? original : repaired;
}
