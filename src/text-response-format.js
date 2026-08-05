export function formatJsonResponse(value = "") {
  const trimmed = String(value).trim().replace(/^\uFEFF/, "");
  if (!trimmed) return null;
  const candidate = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (!candidate.startsWith("{") && !candidate.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== "object") return null;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return null;
  }
}
