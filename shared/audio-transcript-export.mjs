export function timedAudioSegments(run) {
  return (run?.segments || []).filter(s => s.start != null && s.end != null && Number.isFinite(Number(s.start)) && Number.isFinite(Number(s.end)) && Number(s.start) >= 0 && Number(s.end) > Number(s.start) && String(s.text || "").trim());
}

export function subtitleTime(value) {
  const ms = Math.round(Number(value));
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

export function audioTranscriptFile(run, format = "txt") {
  const segments = timedAudioSegments(run);
  if (format === "srt" && !segments.length) throw new Error("当前记录没有可用的时间信息，请导出 TXT 文本。");
  const content = format === "srt"
    ? segments.map((s, i) => `${i + 1}\n${subtitleTime(s.start)} --> ${subtitleTime(s.end)}\n${String(s.text).trim()}`).join("\n\n")
    : segments.length ? segments.map(s => `[${subtitleTime(s.start).replace(",", ".")} – ${subtitleTime(s.end).replace(",", ".")}] ${s.text}`).join("\n") : String(run?.transcriptText || "");
  const name = String(run?.sourceName || "语音识别").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|\r\n]/g, "_");
  return { filename: `${name}.${format}`, content: "\uFEFF" + content + "\n" };
}
