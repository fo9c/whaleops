import { Clock3, Sparkles } from "lucide-react";
import { useState } from "react";

// Follow-reference resolves to an explicit integer duration, not provider duration=-1.
export function ReferenceDurationControl({ value, smart, referenceDuration, max = 30, disabled, onChange, compact = false, smartLabel }) {
  const [adjusting, setAdjusting] = useState(false);
  const follow = Math.min(max, Math.max(2, Math.round(referenceDuration || 5)));
  const current = Math.min(max, Math.max(2, Number(value) || follow));
  const progress = compact ? current / 30 * 100 : (current - 2) / 28 * 100;
  const available = compact ? max / 30 * 100 : (max - 2) / 28 * 100;
  const marks = compact ? [0, 5, 10, 15, 20, 25, 30] : [5, 10, 15, 20, 25, 30];
  const updateDuration = event => onChange(Math.max(2, Math.min(max, Number(event.target.value))), false);
  return <div className={`video-duration-control reference-duration-control ${smart ? "smart" : "fixed"}${compact ? " video-duration-compact" : ""}${adjusting && !smart ? " adjusting" : ""}`}>
    <header><span><b>视频时长</b>{compact && <span className="video-duration-readout">{smart && smartLabel ? smartLabel : `${current} 秒`}</span>}</span><div className="video-duration-mode-switch" role="group" aria-label="视频时长方式"><button type="button" disabled={disabled} className={smart ? "active" : ""} aria-pressed={smart} onClick={() => { setAdjusting(false); onChange(follow, true); }}><Sparkles/>智能</button><button type="button" disabled={disabled} className={!smart ? "active" : ""} aria-pressed={!smart} onClick={() => onChange(current, false)}><Clock3/>固定</button></div></header>
    <div className="video-duration-axis" style={{ "--video-duration-available": `${available}%` }}>
      {(!compact || !smart) && <output className="video-duration-value" aria-hidden={compact || undefined} style={compact ? { left: `calc(${progress}% + ${17 - progress * .34}px)` } : { "--video-duration-position": `${progress}%` }}>{compact ? `${current} 秒` : `${current}s`}</output>}
      <input type="range" aria-label={compact ? `固定视频时长，当前最长 ${max} 秒` : "视频时长"} aria-valuetext={`${current} 秒`} aria-valuemin={2} aria-valuemax={max} min={compact ? 0 : 2} max="30" step="1" disabled={disabled || smart} value={current} style={{ "--video-duration-progress": `${progress}%` }} onInput={updateDuration} onChange={updateDuration}
        onPointerDown={event => { if (event.button !== 0 || smart || disabled) return; event.currentTarget.setPointerCapture(event.pointerId); setAdjusting(true); }}
        onPointerUp={() => setAdjusting(false)} onPointerCancel={() => setAdjusting(false)} onLostPointerCapture={() => setAdjusting(false)}
        onKeyDown={event => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) setAdjusting(true); }}
        onKeyUp={() => setAdjusting(false)} onBlur={() => setAdjusting(false)}/>
      {max < 30 && <div className="video-duration-limit-mask" style={{ left: `calc(${available}% + ${compact ? 17 - available * .34 : 19 - available * .38}px)` }} data-reason={`参考与输出合计不能超过 30 秒，当前最多 ${max} 秒`} aria-label={`当前最多 ${max} 秒`}/>}
      <div className="video-duration-markers" aria-hidden="true">{marks.map(n => <i key={n} style={{ left: `${compact ? n / 30 * 100 : (n - 2) / 28 * 100}%` }}><em/><small>{n}s</small></i>)}</div>
    </div>
  </div>;
}
