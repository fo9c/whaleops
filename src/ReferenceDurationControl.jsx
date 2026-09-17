import { Clock3, Sparkles } from "lucide-react";

// Follow-reference resolves to an explicit integer duration, not provider duration=-1.
export function ReferenceDurationControl({ value, smart, referenceDuration, max = 30, disabled, onChange }) {
  const follow = Math.min(max, Math.max(2, Math.round(referenceDuration || 5)));
  const current = Math.min(max, Math.max(2, Number(value) || follow));
  const progress = (current - 2) / 28 * 100;
  const available = (max - 2) / 28 * 100;
  const marks = [5, 10, 15, 20, 25, 30];
  return <div className={`video-duration-control reference-duration-control ${smart ? "smart" : "fixed"}`}>
    <header><span><b>视频时长</b></span><div className="video-duration-mode-switch" role="group" aria-label="视频时长方式"><button type="button" disabled={disabled} className={smart ? "active" : ""} aria-pressed={smart} onClick={() => onChange(follow, true)}><Sparkles/>智能</button><button type="button" disabled={disabled} className={!smart ? "active" : ""} aria-pressed={!smart} onClick={() => onChange(current, false)}><Clock3/>固定</button></div></header>
    <div className="video-duration-axis" style={{ "--video-duration-available": `${available}%` }}>
      <output className="video-duration-value" style={{ "--video-duration-position": `${progress}%` }}>{current}s</output>
      <input type="range" aria-label="视频时长" aria-valuemax={max} min="2" max="30" step="1" disabled={disabled || smart} value={current} style={{ "--video-duration-progress": `${progress}%` }} onChange={event => onChange(Math.min(max, Number(event.target.value)), false)}/>
      {max < 30 && <div className="video-duration-limit-mask" style={{ left: `calc(${available}% + ${19 - available * .38}px)` }} data-reason={`参考与输出合计不能超过 30 秒，当前最多 ${max} 秒`} aria-label={`当前最多 ${max} 秒`}/>}
      <div className="video-duration-markers" aria-hidden="true">{marks.map(n => <i key={n} style={{ left: `${(n - 2) / 28 * 100}%` }}><em/><small>{n}s</small></i>)}</div>
    </div>
  </div>;
}
