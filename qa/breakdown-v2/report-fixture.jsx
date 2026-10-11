import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BreakdownReport } from "../../src/BreakdownReport.jsx";
import "../../src/styles.css";
import "../../src/data-collection.css";
import "../../src/typography-system.css";
import "../../src/layout-system.css";
import "./report-fixture.css";

const titles = ["反常结果引出疑问", "交代尝试前的情境", "提出第一次判断", "展示原方案的局限", "引入新的实验方式", "解释关键操作条件", "展示第一组对比证据", "回应观众可能的疑问", "补充观察到的差异", "解释结果背后的原因", "指出容易忽略的限制", "转向另一种实际场景", "观察场景变化的影响", "重新检验前面的结论", "展示第二组具体证据", "承接中段转折并修正原先期待", "辨别适用范围与边界", "回扣开场的反常结果", "总结保持有效的条件", "给出可以尝试的方法", "以问题回扣全文而不制造虚假的购买承诺"];
const segments = titles.map((title, index) => ({ id: `section-${index + 1}`, title, start: index * 5, end: (index + 1) * 5, tag: index < 4 ? "疑问" : index < 17 ? "证据" : "回扣", summary: "不得显示的临时摘要", purpose: "不得显示的临时目的" }));
const savedRecord = {
  id: "isolated-report-fixture",
  sourceName: "隔离验收案例（模拟内容）.mp4",
  transcript: "为什么同样的方法，这次的结果却不一样？我们先看第一次尝试，再换一个条件，观察具体发生了什么。后半段的实验不支持把前面的结论推广到所有场景，所以这里重新说明它成立的边界。最后回到开头的问题，用两组对比回应疑问，而不是把反常结果当作普遍承诺。",
  transcriptSource: "asr",
  transcriptSegments: titles.map((title, index) => ({ id: `sentence-${index + 1}`, start: index * 5, end: index * 5 + 4, text: `第${index + 1}句验收口播：${title}。` })),
  segments,
  facts: { breakdownInsights: {
    schemaVersion: 2,
    overview: {
      coreKernel: "先提出反常结果，再用两次条件不同的对比实验解释原因，结尾收回过度泛化的期待。",
      hook: "开场不直接给结论，而是将熟悉的方法与反常的结果并置，让观众产生一个要继续观看才能回答的问题。",
      hookEvidence: [{ quote: "为什么同样的方法，这次的结果却不一样？", sentenceIds: ["sentence-1"] }],
      emotionStages: [{ label: "疑问", description: "熟悉的方法出现反常结果，观众原先的判断被打断。", sectionIds: ["section-1"] }, { label: "期待", description: "第一组实验给出具体线索，观众期待找到可复用的原因。", sectionIds: ["section-7"] }, { label: "重新判断", description: "另一场景改变了结果，转折迫使观众修正原先期待。", sectionIds: ["section-16"] }, { label: "理解", description: "结尾解释成立条件，回扣开场疑问。", sectionIds: ["section-21"] }],
      conversionStages: [],
      conversionAbsenceReason: "本验收案例未设置明确的购买或下单引导，不能从问题回扣推断销售转化机制。",
      contentMechanism: ["开场问题在中段由对比证据逐步回答，而非单独用口头结论填补。", "第二场景的转折修正原先期待，使结尾的适用条件有明确来由。"],
    },
    narrativeStages: [{ label: "提出疑问", description: "反常结果建立全片要回答的问题。", sectionIds: ["section-1"] }, { label: "实验解释", description: "通过两组对比引出条件差异。", sectionIds: ["section-7", "section-15"] }, { label: "修正期待", description: "场景切换使原判断需要补充边界。", sectionIds: ["section-16"] }, { label: "回扣问题", description: "结尾从实际证据归纳成立条件。", sectionIds: ["section-21"] }],
    replication: {
      mustKeep: ["必须完整保留开场问题与结尾回答的对应关系，不能只替换一句有冲突感的文案，却删除观众理解答案需要看到的中段对比证据。这里故意使用较长的建议，检查在桌面和窄屏下是否自然换行、保留编号与固定行距，而不是变成只有开头几字的省略标签。", "保留第二次实验对第一次结论的修正，明确说明适用条件，不把一个条件下观察到的结果写成对所有用户都成立的承诺。"],
      replaceable: ["人物、场景与物件可以替换为新的案例，但两次实验的条件差异、画面顺序与回应疑问的作用应保持清楚。"],
      bonus: ["可以加入更易理解的局部特写，让观众看到条件变化的位置；不能为强化效果编造原片没有提供的数据。"],
    },
    sectionAnalyses: segments.map((section, index) => ({ sectionId: section.id, summary: `画面与口播在第${index + 1}个板块围绕“${section.title}”推进。这里保留足够长的上下文分析，说明它承接的前段问题、当前呈现的证据，以及为何不能只将这一段概括为孤立的操作演示。`, purpose: `在全片从疑问到证据再到边界修正的结构里，本段不是独立信息点，而是通过${index < 7 ? "建立实验条件" : index < 16 ? "回应并修正观众预期" : "回扣前面尚未解释的问题"}推进内容。节奏变化必须由实际画面或文案依据说明，不从分段编号推断镜头切换。` })),
  } },
};

// Explicitly opt in to saved context/advice display coverage. Still simulated,
// with no video, history mutation, model requests or production data access.
if (new URLSearchParams(window.location.search).get("context") === "1") {
  savedRecord.facts.breakdownInsights.replication.avoid = ["不适合把一次条件实验的结果改成面向所有场景的保证，改编也须保留原片的适用边界。"];
  savedRecord.facts.breakdownInsights.sectionAnalyses[0].transition = {
    fromPrevious: "开场直接提出问题，没有上一段。",
    whyNow: "先交代反常结果，让后面的条件对比有明确的解释目标。",
    pacing: "这里的节奏依据是短问题转入解释，不能从静态图猜测语速。",
    toNext: "下一段交代实验条件，以回答开头疑问。",
  };
}

// Opt-in isolated partial state: never reads or updates a real history record.
if (new URLSearchParams(window.location.search).get("partial") === "1") {
  savedRecord.facts.breakdownInsights.reportStatus = "partial";
  savedRecord.facts.breakdownInsights.completeness = { status: "partial", issues: [
    { path: "report.visualEvidence.shot-1.subjects", code: "MISSING_FIELD", message: "部分画面信息未完整解析" },
    { path: "report.sectionAnalyses[1].purpose", code: "MISSING_FIELD", message: "本段讲解目的未完整解析" },
  ] };
  delete savedRecord.facts.breakdownInsights.sectionAnalyses[1].purpose;
}

function Fixture() {
  const [selected, setSelected] = useState("");
  const [focusCount, setFocusCount] = useState(0);
  const [seekCount, setSeekCount] = useState(0);
  const cardRefs = useRef(new Map());
  return <div className="app-shell breakdown-fixture-shell">
    <header className="breakdown-fixture-caption"><h1>爆款拆解报告隔离验收</h1><p>21个模拟板块，不连接业务后端或模型。</p><div>板块定位 <output data-qa="focus-count">{focusCount}</output> 次；口播定位 <output data-qa="seek-count">{seekCount}</output> 次</div></header>
    <main className="video-breakdown-workspace breakdown-fixture-workspace"><div className="video-breakdown-result"><div className="breakdown-result-scroll">
      <BreakdownReport record={savedRecord} highlightedSegmentId={selected} segmentCardRefs={cardRefs} onFocusSegment={(section) => { setSelected(section.id); setFocusCount((count) => count + 1); cardRefs.current.get(section.id)?.scrollIntoView({ block: "nearest", behavior: "auto" }); }} onSeekSegment={() => setSeekCount((count) => count + 1)}/>
    </div></div></main>
  </div>;
}

createRoot(document.getElementById("root")).render(<Fixture/>);
