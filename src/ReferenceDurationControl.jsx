import { Clock3, Sparkles } from "lucide-react";

// Follow-reference resolves to an explicit integer duration, not provider duration=-1.
export function ReferenceDurationControl({ value, smart, referenceDuration, max = 30, disabled, onChange }) {
  const follow = Math.min(max, Math.max(2, Math.round(referenceDuration || 5)));
  const current = Math.min(max, Math.max(2, Number(value) || follow));
  const progress = (current - 2) / Math.max(1, max - 2) * 100;
  const marks = [...new Set([2, ...[5, 10, 15, 20, 25, 30].filter(n => n < max), max])];
  return <div className={`video-duration-control reference-duration-control ${smart ? "smart" : "fixed"}`}>
    <header><span><b>视频时长</b></span><div className="video-duration-mode-switch" role="group" aria-label="视频时长方式"><button type="button" disabled={disabled} className={smart ? "active" : ""} aria-pressed={smart} onClick={() => onChange(follow, true)}><Sparkles/>智能</button><button type="button" disabled={disabled} className={!smart ? "active" : ""} aria-pressed={!smart} onClick={() => onChange(current, false)}><Clock3/>固定</button></div></header>
    {smart ? <p className="reference-duration-hint">跟随原视频 · {referenceDuration > 0 ? `${follow} 秒` : "上传后自动匹配"}</p> : <div className="video-duration-axis"><output className="video-duration-value" style={{ "--video-duration-position": `${progress}%` }}>{current}s</output><input type="range" aria-label="视频时长" min="2" max={max} step="1" disabled={disabled} value={current} style={{ "--video-duration-progress": `${progress}%` }} onChange={event => onChange(Number(event.target.value), false)}/><div className="reference-duration-marks">{marks.map(n => <small key={n} style={{ left: `${(n - 2) / Math.max(1, max - 2) * 100}%` }}>{n}s</small>)}</div></div>}
  </div>;
}
