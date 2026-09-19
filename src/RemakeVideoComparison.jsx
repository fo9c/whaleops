import { GlassVideo } from "./GlassVideo.jsx";
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Columns2, Film, LoaderCircle, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import { createComparisonPlayback } from './remake-video-playback.js';
import './remake-video-comparison.css';

const clock = time => `${Math.floor((time || 0) / 60)}:${String(Math.floor((time || 0) % 60)).padStart(2, '0')}`;
const INITIAL = {playing:false, waiting:false, error:'', duration:0, time:0, ready:false};

function SynchronizedPair({ sourceUrl, resultUrl, active, resultCaption }) {
  const source = useRef(null), result = useRef(null), controller = useRef(null);
  const [state, setState] = useState(INITIAL);
  const [audio, setAudio] = useState('result');
  useEffect(() => {
    setState(INITIAL);
    const transport = createComparisonPlayback(source.current, result.current, setState);
    controller.current = transport;
    const hide = () => { if (document.hidden) transport.pause(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); transport.dispose(); controller.current = null; };
  }, [sourceUrl, resultUrl]);
  useEffect(() => { if (!active) controller.current?.pause(); }, [active]);
  return <>
    <div className="remake-compare-grid">
      <figure><figcaption><span>原视频</span><small>动作与节奏参考</small></figcaption><div className="remake-compare-stage"><GlassVideo aria-label="对比原视频" ref={source} src={sourceUrl} muted={audio !== 'source'} playsInline preload="auto"/></div></figure>
      <figure><figcaption><span>生成视频</span><small>{resultCaption}</small></figcaption><div className="remake-compare-stage"><GlassVideo aria-label="对比生成视频" ref={result} src={resultUrl} muted={audio !== 'result'} playsInline preload="auto"/></div></figure>
    </div>
    <div className="remake-compare-controls">
      <div className="remake-compare-transport"><button type="button" className="remake-compare-play" disabled={!state.ready && !state.error && !state.waiting} onClick={() => state.playing || state.waiting ? controller.current?.pause() : controller.current?.play()}>{state.waiting ? <LoaderCircle className="rotating"/> : state.playing ? <Pause/> : <Play/>}{state.waiting ? '取消等待' : state.playing ? '同步暂停' : state.error ? '重试播放' : '同步播放'}</button><button type="button" className="remake-compare-restart" aria-label="同步回到开头" title="回到开头" disabled={!state.ready} onClick={() => { controller.current?.pause(); controller.current?.seek(0); }}><RotateCcw/></button><output>{clock(state.time)} / {clock(state.duration)}</output><label className="remake-compare-audio"><Volume2 aria-hidden="true"/><span className="remake-compare-audio-field"><select aria-label="对比音频来源" value={audio} onChange={event => setAudio(event.target.value)}><option value="result">成片声音</option><option value="source">原片声音</option><option value="mute">全部静音</option></select><ChevronDown aria-hidden="true"/></span></label></div>
      <input className="remake-compare-progress" style={{ '--playback-progress': `${state.duration > 0 ? Math.min(100, Math.max(0, state.time / state.duration * 100)) : 0}%` }} type="range" aria-label="同步播放进度" min="0" max={state.duration || 0} step="0.1" disabled={!state.ready} value={state.time} onChange={event => controller.current?.seek(event.target.value)}/>
      <p className={state.error || state.waiting ? 'remake-compare-feedback' : 'remake-compare-hint'} aria-live="polite">{state.error || (state.waiting ? '正在等待两段视频就绪…' : '同一时间点对齐 · 播放至较短视频结束 · 仅播放所选音轨')}</p>
    </div>
  </>;
}

export function RemakeVideoComparison({ sourceUrl, resultUrl, active = true, autoPlay = false, initialCompare = false, forcedView = '', showHeader = true, statusLabel = '视频已完成', resultCaption = '本次同款结果', loading = false }) {
  const [localCompare, setLocalCompare] = useState(initialCompare);
  const compare = forcedView === 'compare' ? true : forcedView === 'result' ? false : localCompare;
  const single = useRef(null);
  useEffect(() => { if (!active) single.current?.pause(); }, [active]);
  useEffect(() => {
    const video = single.current;
    return () => { video?.pause(); };
  }, [compare, resultUrl]);
  return <section className={`remake-video-review ${showHeader ? '' : 'without-review-header'}`} aria-label="成片查看与对比">
    {showHeader && <header><div className="remake-result-status"><span className="remake-result-dot"/>{statusLabel}</div><div className="remake-result-view" role="group" aria-label="结果查看方式"><button type="button" aria-pressed={!compare} onClick={() => setLocalCompare(false)}><Film/>仅看成片</button><button type="button" disabled={!sourceUrl} title={!sourceUrl ? '原视频未归档，无法对比' : '并排查看原片与成片'} aria-pressed={compare} onClick={() => setLocalCompare(true)}><Columns2/>原片对比</button></div></header>}
    {compare && (sourceUrl || loading) ? <SynchronizedPair sourceUrl={sourceUrl || undefined} resultUrl={resultUrl || undefined} active={active && !loading} resultCaption={resultCaption}/> : <div className="remake-single-stage"><GlassVideo ref={single} src={resultUrl || undefined} controls muted autoPlay={autoPlay && active} playsInline preload="metadata" aria-label="生成视频预览"/></div>}
    {!sourceUrl && !loading && <p className="remake-compare-unavailable">原视频未归档或正在加载，暂时只能查看成片。</p>}
  </section>;
}
