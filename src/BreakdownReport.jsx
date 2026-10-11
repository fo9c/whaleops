import { useEffect, useRef } from "react";
import { AlertCircle, ArrowRight, AudioLines, Eye, ListTree, PlayCircle, RefreshCw, Target, TrendingUp, Workflow } from "lucide-react";
import "./breakdown-report.css";

function clock(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function lines(value) {
  const values = Array.isArray(value) ? value : text(value).split(/\n+/u);
  return values.map(text).filter(Boolean);
}

function ReportHeading({ icon: Icon, children, metadata }) {
  return <header className="breakdown-report-heading">
    <div><Icon aria-hidden="true"/><h2>{children}</h2></div>
    {metadata && <small>{metadata}</small>}
  </header>;
}

function StageChain({ stages, label }) {
  const savedStages = Array.isArray(stages) ? stages.filter((stage) => text(stage?.label) || text(stage?.description)) : [];
  if (!savedStages.length) return null;
  return <ol className="breakdown-stage-chain" aria-label={label}>
    {savedStages.map((stage, index) => <li key={`${index}-${stage.label || ""}`}>
      <span className="breakdown-stage-copy">
        {text(stage.label) && <b>{stage.label}</b>}
        {text(stage.description) && <span>（{stage.description}）</span>}
      </span>
      {index < savedStages.length - 1 && <ArrowRight className="breakdown-stage-arrow" aria-hidden="true"/>}
    </li>)}
  </ol>;
}

function CoreTimelineOutline({ segments, unavailable }) {
  if (unavailable || !segments.length) return null;
  const scrollWithKeyboard = (event) => {
    if (event.target !== event.currentTarget || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const region = event.currentTarget;
    const maximum = Math.max(0, region.scrollWidth - region.clientWidth);
    if (!maximum) return;
    const page = Math.max(80, region.clientWidth * 0.75);
    const positions = { ArrowLeft: region.scrollLeft - 80, ArrowRight: region.scrollLeft + 80, PageUp: region.scrollLeft - page, PageDown: region.scrollLeft + page, Home: 0, End: maximum };
    if (!(event.key in positions)) return;
    event.preventDefault();
    region.scrollTo({ left: Math.max(0, Math.min(maximum, positions[event.key])), behavior: "auto" });
  };
  return <div className="breakdown-core-timeline-outline" tabIndex={0} role="region" aria-label="剧情推进标题链" onKeyDown={scrollWithKeyboard}>
    <ol className="breakdown-core-title-chain" aria-label="剧情推进阶段">
      {segments.map((segment, index) => <li key={segment.id || index}>
        <span className="breakdown-core-title">{text(segment.title) || `内容板块 ${index + 1}`}</span>
        {index < segments.length - 1 && <ArrowRight className="breakdown-stage-arrow" aria-hidden="true"/>}
      </li>)}
    </ol>
  </div>;
}

function FullNarrativeAnalysis({ stages, partial }) {
  const savedStages = Array.isArray(stages) ? stages.filter((stage) => text(stage?.label) || text(stage?.description)) : [];
  if (!savedStages.length) return partial ? <MissingAnalysis partial reason="剧情推进阶段尚未完整返回，可补齐缺项；原有结果已保留"/> : <p className="breakdown-full-analysis-empty">此记录未保存剧情推进阶段</p>;
  return <ol className="breakdown-full-analysis-stages" aria-label="全文剧情推进阶段">
    {savedStages.map((stage, index) => <li key={`${index}-${stage.label || ""}`}>
      {text(stage.label) && <h3>{stage.label}</h3>}
      {text(stage.description) && <p>{stage.description}</p>}
    </li>)}
  </ol>;
}

function MissingAnalysis({ partial, reason }) {
  return partial ? <p className="breakdown-missing-analysis">{reason || "本项分析尚未完整返回，可补齐缺项；不代表原视频没有相关内容"}</p> : null;
}

function NumberedAdvice({ title, items, partial }) {
  const savedItems = lines(items);
  return <section className="breakdown-replication-list" aria-label={title}>
    <h3>{title}</h3>
    {savedItems.length > 0 && <ol>{savedItems.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ol>}
    {!savedItems.length && (partial ? <MissingAnalysis partial/> : <p className="breakdown-advice-empty">此记录未保存本项建议</p>)}
  </section>;
}

function SectionContext({ transition }) {
  const entries = [["fromPrevious", "承接前文"], ["whyNow", "此处作用"], ["pacing", "节奏变化"], ["toNext", "引出后文"]]
    .filter(([key]) => text(transition?.[key]));
  if (!entries.length) return null;
  return <details className="breakdown-section-context" open>
    <summary>前后承接与节奏</summary>
    <dl>{entries.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{transition[key]}</dd></div>)}</dl>
  </details>;
}

function SavedVisualEvidence({ frames }) {
  const usable = frames.filter((frame) => text(frame.scene) || text(frame.visualPurpose) || [frame.subjects, frame.actions, frame.visibleText].some((value) => lines(value).length));
  if (!usable.length) return null;
  return <section className="breakdown-saved-visual" aria-label="已解析的关键帧信息">
    <h4>已解析的关键帧信息</h4>
    {usable.map((frame) => <div key={frame.id}>
      {text(frame.scene) && <p>{frame.scene}</p>}
      {lines(frame.subjects).length > 0 && <p>画面主体：{lines(frame.subjects).join("、")}</p>}
      {lines(frame.actions).length > 0 && <p>可见状态：{lines(frame.actions).join("；")}</p>}
      {lines(frame.visibleText).length > 0 && <p>画面文字：{lines(frame.visibleText).join("；")}</p>}
      {text(frame.visualPurpose) && <p>{frame.visualPurpose}</p>}
    </div>)}
  </section>;
}

// Keep continuous scrolling outside React state. Moving the range thumb must
// not re-render the report or disturb the source video's playback.
function NarrativeTimeline({ segments, highlightedSegmentId, onFocusSegment }) {
  const trackRef = useRef(null);
  const sliderRef = useRef(null);
  const controlRef = useRef(null);
  const buttonRefs = useRef(new Map());

  useEffect(() => {
    const track = trackRef.current;
    const slider = sliderRef.current;
    const control = controlRef.current;
    if (!track || !slider || !control) return undefined;
    const synchronize = () => {
      const distance = Math.max(0, track.scrollWidth - track.clientWidth);
      const ratio = distance > 0 ? Math.min(1, Math.max(0, track.scrollLeft / distance)) : 0;
      control.hidden = distance <= 1;
      slider.disabled = distance <= 1;
      slider.value = String(Math.round(ratio * 1000));
      slider.setAttribute("aria-valuetext", `时间轴浏览位置 ${Math.round(ratio * 100)}%`);
      slider.style.setProperty("--timeline-scroll-ratio", `${ratio * 100}%`);
    };
    track.addEventListener("scroll", synchronize, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(synchronize) : null;
    observer?.observe(track);
    if (track.firstElementChild) observer?.observe(track.firstElementChild);
    synchronize();
    return () => { track.removeEventListener("scroll", synchronize); observer?.disconnect(); };
  }, [segments]);

  useEffect(() => {
    const track = trackRef.current;
    const button = buttonRefs.current.get(highlightedSegmentId);
    if (!track || !button) return;
    const trackBounds = track.getBoundingClientRect();
    const buttonBounds = button.getBoundingClientRect();
    const padding = 8;
    let left = track.scrollLeft;
    if (buttonBounds.left < trackBounds.left + padding) left += buttonBounds.left - trackBounds.left - padding;
    else if (buttonBounds.right > trackBounds.right - padding) left += buttonBounds.right - trackBounds.right + padding;
    else return;
    const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left, behavior: reduceMotion ? "auto" : "smooth" });
  }, [highlightedSegmentId, segments]);

  const scrollFromRange = (event) => {
    const track = trackRef.current;
    if (!track) return;
    const distance = Math.max(0, track.scrollWidth - track.clientWidth);
    track.scrollTo({ left: (Number(event.currentTarget.value) / 1000) * distance, behavior: "auto" });
  };
  const handleKeyboard = (event) => {
    if (event.target !== event.currentTarget) return;
    const track = trackRef.current;
    if (!track) return;
    const distance = Math.max(0, track.scrollWidth - track.clientWidth);
    const movements = { ArrowLeft: -176, ArrowRight: 176, PageUp: -track.clientWidth, PageDown: track.clientWidth };
    let left;
    if (event.key === "Home") left = 0;
    else if (event.key === "End") left = distance;
    else if (Object.hasOwn(movements, event.key)) left = track.scrollLeft + movements[event.key];
    else return;
    event.preventDefault();
    track.scrollTo({ left: Math.max(0, Math.min(distance, left)), behavior: "auto" });
  };

  return <div className="breakdown-narrative-timeline">
    <nav ref={trackRef} className="breakdown-timeline-bar" aria-label="可横向浏览的剧情时间轴" tabIndex={0} onKeyDown={handleKeyboard}>
      <div className="breakdown-timeline-track">
        {segments.map((segment, index) => <button
          type="button"
          className={highlightedSegmentId === segment.id ? "active" : ""}
          aria-current={highlightedSegmentId === segment.id ? "true" : undefined}
          key={segment.id || index}
          ref={(node) => { if (node) buttonRefs.current.set(segment.id, node); else buttonRefs.current.delete(segment.id); }}
          title={`播放 ${clock(segment.start)} - ${clock(segment.end)}`}
          onClick={() => onFocusSegment?.(segment)}
        ><span>{text(segment.title) || `内容板块 ${index + 1}`}</span><time>{clock(segment.start)} - {clock(segment.end)}</time></button>)}
      </div>
    </nav>
    <div ref={controlRef} className="breakdown-timeline-scroll-control" hidden>
      <input ref={sliderRef} type="range" name="narrative-timeline-scroll" min="0" max="1000" step="1" defaultValue="0" aria-label="横向浏览剧情时间轴" onInput={scrollFromRange}/>
    </div>
  </div>;
}

/** Display only the canonical saved report; missing history fields stay absent. */
export function BreakdownReport({ record, segments = record?.segments || [], highlightedSegmentId, onFocusSegment, onSeekSegment, segmentCardRefs, onRepair, repairing = false, repairMessage, repairDisabled = false }) {
  const reportRef = useRef(null);
  const repairFocusRef = useRef(false);
  const wasRepairingRef = useRef(false);
  useEffect(() => {
    if (wasRepairingRef.current && !repairing && repairFocusRef.current) {
      const focused = document.activeElement;
      // Completion can remove the repair button. Keep keyboard users in the
      // report, without stealing focus if they moved to another control.
      if (focused === document.body || !focused?.isConnected) reportRef.current?.focus({ preventScroll: true });
      repairFocusRef.current = false;
    }
    wasRepairingRef.current = repairing;
  }, [repairing]);
  if (!record) return null;
  const insights = record.facts?.breakdownInsights || {};
  const overview = insights.overview || {};
  const replication = insights.replication || {};
  const isV2 = Number(insights.schemaVersion) >= 2;
  const partial = isV2 && insights.reportStatus === "partial";
  const hasMissingPath = (...paths) => partial && (insights.completeness?.issues || []).some((issue) => paths.some((path) => issue.path === path || issue.path?.startsWith(`${path}.`) || issue.path?.startsWith(`${path}[`)));
  const adviceMissing = (key) => hasMissingPath(`report.replication.${key}`) || (partial && (insights.completeness?.issues || []).some((issue) => issue.path === "report.replication"));
  const planningUnavailable = partial && insights.completeness?.issues?.some((issue) => issue.code?.toLowerCase() === "planning_unavailable");
  const visualEvidence = Array.isArray(insights.visualEvidence) ? insights.visualEvidence : [];
  const sectionAnalyses = new Map((Array.isArray(insights.sectionAnalyses) ? insights.sectionAnalyses : []).map((section) => [section.sectionId, section]));
  const transcript = text(record.transcript);
  const transcriptSegments = Array.isArray(record.transcriptSegments) ? record.transcriptSegments : Array.isArray(record.facts?.transcriptSegments) ? record.facts.transcriptSegments : [];
  const transcriptSource = record.transcriptSource || record.facts?.transcriptSource;
  const sourceLabel = transcriptSource === "asr" ? "真实语音识别结果" : transcriptSource === "local" ? "本地预览（未转写）" : transcriptSource === "unknown" ? "历史转写" : "";
  const hookEvidence = Array.isArray(overview.hookEvidence) ? overview.hookEvidence.filter((item) => text(item?.quote)) : [];
  const missingReason = (field) => {
    const issues = insights.completeness?.issues || [];
    const requestFailure = issues.find(item => item.code === "batch_unavailable" && /^(?:synthesis|context)(?:\.|$)/u.test(item.path));
    if (requestFailure) return requestFailure.httpStatus === 429 ? "模型请求被限流，尚未获得完整分析；原有结果已保留"
      : "模型请求或补齐未完成，尚未获得完整分析；原有结果已保留";
    const unlinked = issues.some(item => item.path?.includes(field) && /sectionIds/u.test(item.path));
    return unlinked ? "分析未关联到可核对的视频板块，需补齐证据关联" : undefined;
  };

  return <section ref={reportRef} tabIndex={-1} className="breakdown-insight-report breakdown-report-v2-display" aria-label="视频拆解报告">
    {partial && <section className="breakdown-partial-notice" role="status" aria-live="polite">
      <AlertCircle aria-hidden="true"/>
      <div><h2>部分内容未完整解析</h2><p>{planningUnavailable ? "剧情分段尚未解析，已保留原片口播与可用画面信息，未补造剧情结论。" : "已保留可用结果。补齐会先恢复已有分析，再核对缺失项，不重新转写或扫描视频；模型调用按实际计费。"}</p>
        {onRepair && !planningUnavailable && <button type="button" className="breakdown-repair-action" disabled={repairing || repairDisabled} onClick={(event) => { repairFocusRef.current = event.currentTarget === document.activeElement; onRepair(); }}><RefreshCw aria-hidden="true"/>{repairing ? "正在补齐缺项…" : "补齐缺项"}</button>}
        {text(repairMessage) && <p role="status" aria-live="polite">{repairMessage}</p>}
      </div>
    </section>}
    <section className="breakdown-core-card" aria-label="最小内核">
      <ReportHeading icon={Target}>最小内核</ReportHeading>
      {text(overview.coreKernel) && <p>{overview.coreKernel}</p>}
      {!text(overview.coreKernel) && <MissingAnalysis partial={partial}/>}
      <CoreTimelineOutline segments={segments} unavailable={planningUnavailable}/>
      {(planningUnavailable || !segments.length) && <MissingAnalysis partial={partial} reason="剧情结构尚未完整返回，已保留其他解析内容"/>}
    </section>

    <section className="breakdown-overview breakdown-script-result" aria-label="完整脚本与文案">
      <ReportHeading icon={AudioLines} metadata={transcript ? [sourceLabel, `${transcript.length} 字`].filter(Boolean).join(" · ") : ""}>完整脚本 / 文案</ReportHeading>
      {transcript && <p tabIndex={0}>{transcript}</p>}
      {transcriptSegments.length > 0 && <div className="breakdown-transcript-timeline" aria-label="逐句口播时间码" tabIndex={0}>
        {transcriptSegments.map((item, index) => <button type="button" key={item.id || `${item.start}-${index}`} onClick={() => onSeekSegment?.(item)} title="定位到这句口播"><time>{clock(item.start)} - {clock(item.end)}</time><span>{item.text}</span></button>)}
      </div>}
    </section>

    <section className="breakdown-strength-card" aria-label="强成立爆款要点总览">
      <ReportHeading icon={TrendingUp}>强成立爆款要点总览</ReportHeading>
      <div className="breakdown-strength-grid">
        <article><h3>脚本钩子</h3>{text(overview.hook) && <p>{overview.hook}</p>}
          {!text(overview.hook) && <MissingAnalysis partial={partial}/>}
          {hookEvidence.length > 0 && <div className="breakdown-hook-evidence" aria-label="钩子原文证据"><span>原文证据</span>{hookEvidence.map((item, index) => <blockquote key={index}>{item.quote}</blockquote>)}</div>}
          {text(overview.hookEvidenceAbsenceReason) && <p className="breakdown-evidence-absence">{overview.hookEvidenceAbsenceReason}</p>}
        </article>
        <article><h3>情绪驱动</h3><StageChain stages={overview.emotionStages} label="情绪驱动阶段"/>
          {!overview.emotionStages?.length && text(isV2 ? overview.emotionAbsenceReason : overview.emotionalDriver) && <p>{isV2 ? overview.emotionAbsenceReason : overview.emotionalDriver}</p>}
          {!overview.emotionStages?.length && !text(overview.emotionAbsenceReason) && <MissingAnalysis partial={partial} reason={missingReason("emotionStages")}/>}
        </article>
        <article><h3>转化机制</h3><StageChain stages={overview.conversionStages} label="转化机制阶段"/>
          {!overview.conversionStages?.length && text(isV2 ? overview.conversionAbsenceReason : overview.conversionMechanism) && <p>{isV2 ? overview.conversionAbsenceReason : overview.conversionMechanism}</p>}
          {!overview.conversionStages?.length && !text(overview.conversionAbsenceReason) && <MissingAnalysis partial={partial} reason={missingReason("conversionStages")}/>}
        </article>
      </div>
      <div className="breakdown-keep-lines">
        <NumberedAdvice title="必须保留" items={replication.mustKeep} partial={adviceMissing("mustKeep")}/>
        <NumberedAdvice title="可替换" items={replication.replaceable} partial={adviceMissing("replaceable")}/>
        <NumberedAdvice title="加分建议" items={replication.bonus} partial={adviceMissing("bonus")}/>
        <NumberedAdvice title="不适合项" items={replication.avoid} partial={adviceMissing("avoid")}/>
      </div>
    </section>

    <section className="breakdown-mechanism-card breakdown-full-analysis-card" aria-label="全文完整解析">
      <ReportHeading icon={Workflow}>全文完整解析</ReportHeading>
      <FullNarrativeAnalysis stages={insights.narrativeStages} partial={partial}/>
    </section>

    <section className="breakdown-story-analysis" aria-label="剧情结构解析">
      <ReportHeading icon={ListTree} metadata={segments.length ? `${segments.length} 个内容板块` : ""}>剧情结构解析</ReportHeading>
      {segments.length > 0 && <NarrativeTimeline segments={segments} highlightedSegmentId={highlightedSegmentId} onFocusSegment={onFocusSegment}/>}
      <div className="breakdown-segment-list">{segments.map((segment, index) => {
        const savedAnalysis = isV2 ? sectionAnalyses.get(segment.id) || {} : segment;
        return <article
          className={`breakdown-segment-card ${highlightedSegmentId === segment.id ? "is-highlighted" : ""}`}
          key={segment.id || index}
          ref={(node) => { if (node) segmentCardRefs?.current?.set(segment.id, node); else segmentCardRefs?.current?.delete(segment.id); }}
        >
          <button type="button" className="breakdown-segment-visual" onClick={() => onFocusSegment?.(segment)} aria-label={`播放内容板块 ${index + 1}：${text(segment.title)}`}>
            {segment.thumbnail ? <img src={segment.thumbnail} alt={`第 ${index + 1} 段证据帧`} width="116" height="116" loading="lazy"/> : <span><Eye aria-hidden="true"/></span>}
            <b>{String(index + 1).padStart(2, "0")}</b><small>{clock(segment.start)} - {clock(segment.end)}</small><i><PlayCircle aria-hidden="true"/></i>
          </button>
          <div className="breakdown-segment-main" tabIndex={0} role="region" aria-label={`内容板块 ${index + 1} 分析：${text(segment.title) || `内容板块 ${index + 1}`}`}>
            <header><h3>{text(segment.title) || `内容板块 ${index + 1}`}</h3>{text(segment.tag) && <span>{segment.tag}</span>}</header>
            <div className="breakdown-segment-copy"><span>画面 / 口播摘要</span>{text(savedAnalysis.summary) ? <p>{savedAnalysis.summary}</p> : <MissingAnalysis partial={partial}/>}</div>
            {partial && !text(savedAnalysis.summary) && <SavedVisualEvidence frames={visualEvidence.filter((frame) => segment.shotIds?.includes(frame.id))}/>}
            <div className="breakdown-segment-purpose"><span>讲解目的</span>{text(savedAnalysis.purpose) ? <p>{savedAnalysis.purpose}</p> : <MissingAnalysis partial={partial}/>}</div>
            <SectionContext transition={savedAnalysis.transition}/>
          </div>
        </article>;
      })}</div>
    </section>
  </section>;
}
