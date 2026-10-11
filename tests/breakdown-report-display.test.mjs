import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../src/BreakdownReport.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/breakdown-report.css", import.meta.url), "utf8");
const compiled = transformSync(source, { loader: "jsx", format: "cjs", jsx: "automatic", target: "node22" }).code;

function loadComponent(overrides = {}) {
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require(name) {
      if (name === "./breakdown-report.css") return {};
      if (overrides.modules?.[name]) return overrides.modules[name];
      return require(name);
    },
    ...overrides.globals,
  });
  return module.exports.BreakdownReport;
}

const BreakdownReport = loadComponent();
const makeSegments = (count = 21) => Array.from({ length: count }, (_, index) => ({
  id: `part-${index + 1}`,
  title: `第${index + 1}个有足够上下文的剧情板块完整标题`,
  start: index * 3,
  end: (index + 1) * 3,
  summary: "旧分段摘要不能覆盖新版分析",
  purpose: "旧分段目的不能覆盖新版分析",
}));
const record = () => ({
  id: "canonical-report",
  transcript: "这是原视频中的真实转写文案，保持原顺序。",
  transcriptSource: "asr",
  transcriptSegments: [{ id: "sentence-1", start: 0, end: 3, text: "这是第一句真实口播。" }],
  segments: makeSegments(),
  facts: {
    breakdownInsights: {
      schemaVersion: 2,
      overview: {
        coreKernel: "用真实对比建立核心论点。",
        hook: "开头用反常结果建立悬念，而非直接宣称成功。",
        hookEvidence: [{ quote: "为什么这次尝试和以前不一样？", sentenceIds: ["sentence-1"] }],
        emotionStages: [{ label: "疑问", description: "开场提出反常结果。", sectionIds: ["part-1"] }, { label: "理解", description: "后半段用具体过程解释变化。", sectionIds: ["part-21"] }],
        conversionStages: [],
        conversionAbsenceReason: "原视频没有明确行动或购买引导。",
        contentMechanism: ["对比证据回应开头疑问。"],
      },
      narrativeStages: [{ label: "提出问题", description: "建立全片待回答的疑问。", sectionIds: ["part-1"] }, { label: "回答问题", description: "结尾回扣并给出解释。", sectionIds: ["part-21"] }],
      replication: {
        mustKeep: ["必须保留这一段长建议：" + "真实证据与上下文关系要完整保留，".repeat(100)],
        replaceable: ["可替换人物与场景，但不能改写原片证据。"],
        bonus: ["加分项是用更清楚的对比解释原理。"],
      },
      sectionAnalyses: makeSegments().map((section) => ({ sectionId: section.id, summary: `新版摘要 ${section.id}：承接前段问题并解释画面变化。`, purpose: `新版目的 ${section.id}：从全片问题推进到证据与回答。` })),
    },
  },
});

test("canonical v2 report displays complete stages, advice and 21 uncompressed timeline titles", () => {
  const saved = record();
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.ok(html.includes(saved.facts.breakdownInsights.replication.mustKeep[0]), "long advice is not truncated in presentation");
  assert.match(html, /提出问题/);
  assert.match(html, /建立全片待回答的疑问/);
  assert.match(html, /开头用反常结果建立悬念/);
  assert.match(html, /原文证据/);
  assert.match(html, /为什么这次尝试和以前不一样/);
  assert.match(html, /原视频没有明确行动或购买引导/);
  assert.match(html, /新版摘要 part-21/);
  assert.match(html, /新版目的 part-21/);
  assert.doesNotMatch(html, /旧分段摘要不能覆盖|旧分段目的不能覆盖|连续镜头|关键帧已捕获|置信度/);
  for (const section of saved.segments) assert.ok(html.includes(section.title));
  const order = ["最小内核", "完整脚本与文案", "强成立爆款要点总览", "全文完整解析", "剧情结构解析"].map((label) => html.indexOf(`aria-label="${label}"`));
  assert.ok(order.every(index => index >= 0), "every requested report section is present");
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(html, /aria-label="横向浏览剧情时间轴"/);
  assert.match(css, /min-width: 160px/);
  assert.match(css, /flex: 0 0 176px/);
  assert.match(css, /line-height: 22px/);
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis|-webkit-line-clamp|translateY/);
});

test("the numbered top outline, single top timeline and bottom detail cards use the same saved segments in order", () => {
  const saved = record();
  const before = JSON.stringify(saved);
  const clock = value => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  for (const segments of [saved.segments, saved.segments.slice(3, 7)]) {
    const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved, segments }));
    const core = html.slice(html.indexOf('aria-label="最小内核"'), html.indexOf('aria-label="完整脚本与文案"'));
    const story = html.slice(html.indexOf('aria-label="剧情结构解析"'));
    const outline = core.match(/<section class="breakdown-narrative-outline" aria-label="剧情推进阶段">([\s\S]*?)<\/section>/u)?.[1];
    assert.ok(outline, "the numbered outline belongs to the top core card");
    assert.match(outline, /<ol>/u, "native ordered-list semantics provide the numbering");
    const rows = [...outline.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gu)].map(match => match[1]);
    const timeline = core.slice(core.indexOf('class="breakdown-narrative-timeline"'));
    const timelineEntries = [...timeline.matchAll(/<span>([^<]+)<\/span><time>([^<]+)<\/time>/gu)];
    const cards = [...story.matchAll(/<article class="breakdown-segment-card[^"]*"[^>]*>([\s\S]*?)<\/article>/gu)].map(match => match[1]);
    assert.equal(rows.length, segments.length);
    assert.equal(timelineEntries.length, segments.length);
    assert.equal(cards.length, segments.length);
    for (const [index, segment] of segments.entries()) {
      const range = `${clock(segment.start)} - ${clock(segment.end)}`;
      assert.ok(rows[index].includes(`<span>${segment.title}</span>`));
      assert.ok(rows[index].includes(`<time>${range}</time>`));
      assert.equal(timelineEntries[index][1], segment.title);
      assert.equal(timelineEntries[index][2], range);
      assert.ok(cards[index].includes(`<h3>${segment.title}</h3>`));
      assert.ok(cards[index].includes(`<small>${range}</small>`));
    }
    assert.equal((html.match(/class="breakdown-narrative-timeline"/gu) || []).length, 1);
    assert.equal((html.match(/aria-label="可横向浏览的剧情时间轴"/gu) || []).length, 1);
    assert.ok(core.indexOf('class="breakdown-narrative-outline"') < core.indexOf('class="breakdown-narrative-timeline"'));
    assert.doesNotMatch(core, /breakdown-stage-chain|提出问题|回答问题|建立全片待回答的疑问/u);
    assert.doesNotMatch(story, /breakdown-narrative-timeline|breakdown-narrative-outline/u);
  }
  assert.equal(JSON.stringify(saved), before, "display must not regroup or alter the saved report data");
});

test("full core prose, detailed narrative stages and content mechanisms move intact into full analysis while emotion and conversion chains remain", () => {
  const saved = record();
  const insights = saved.facts.breakdownInsights;
  insights.overview.coreKernel = "完整内核解释必须保留原片的具体条件与论点。".repeat(180);
  insights.narrativeStages[0].description = "这一阶段的完整解释说明原片提出的问题与可核对证据。".repeat(130);
  insights.narrativeStages[1].description = "结尾阶段完整解释如何回答前文而不作无依据的承诺。".repeat(140);
  insights.overview.contentMechanism = ["第一条成立逻辑围绕真实对比证据。".repeat(100), "第二条成立逻辑围绕前后问题的对应关系。".repeat(110)];
  insights.overview.conversionStages = [{ label: "核对条件", description: "先解释可比较的适用范围。", sectionIds: ["part-1"] }, { label: "给出下一步", description: "结尾提供原片保存的行动方向。", sectionIds: ["part-21"] }];
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  const core = html.slice(html.indexOf('aria-label="最小内核"'), html.indexOf('aria-label="完整脚本与文案"'));
  const full = html.slice(html.indexOf('aria-label="全文完整解析"'), html.indexOf('aria-label="剧情结构解析"'));
  assert.match(full, /<h2>全文完整解析<\/h2>/u);
  assert.match(full, /class="breakdown-full-analysis-core"/u);
  assert.match(full, /class="breakdown-narrative-analysis" aria-label="剧情推进完整解析"/u);
  assert.match(full, /class="breakdown-content-mechanism" aria-label="内核成立逻辑"/u);
  for (const content of [insights.overview.coreKernel, ...insights.narrativeStages.flatMap(stage => [stage.label, stage.description]), ...insights.overview.contentMechanism]) {
    assert.ok(full.includes(content), "saved full-analysis prose is not shortened or replaced");
    assert.ok(!core.includes(content), "full-analysis prose is no longer in the compact top outline");
    assert.equal(html.split(content).length - 1, 1, "full prose is not duplicated elsewhere");
  }
  assert.doesNotMatch(full, /breakdown-stage-chain|breakdown-stage-arrow/u);
  assert.doesNotMatch(html, /class="breakdown-stage-chain" aria-label="剧情推进阶段"|aria-label="内核成立方式"/u);
  assert.match(html, /class="breakdown-stage-chain" aria-label="情绪驱动阶段"/u);
  assert.match(html, /class="breakdown-stage-chain" aria-label="转化机制阶段"/u);
  assert.equal((html.match(/class="breakdown-stage-chain"/gu) || []).length, 2);
  assert.equal(JSON.stringify(saved), before, "moving display sections cannot change the archived data");
});

test("legacy report retains only archived content and leaves new fields absent", () => {
  const saved = { transcript: "旧版真实文案", segments: [{ id: "old", title: "旧版板块", start: 0, end: 5, summary: "旧版摘要", purpose: "旧版讲解目的" }], facts: { breakdownInsights: { schemaVersion: 1, overview: { coreKernel: "旧内核", hook: "旧钩子", emotionalDriver: "旧情绪原文", conversionMechanism: "旧转化原文" }, replication: { mustKeep: ["旧保留建议"] } } } };
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  for (const item of ["旧内核", "旧钩子", "旧情绪原文", "旧转化原文", "旧版摘要", "旧版讲解目的", "旧保留建议"]) assert.ok(html.includes(item));
  assert.doesNotMatch(html, /等待 AI|未提取到|未识别到|连续镜头|置信度|提出问题|回答问题/);
  assert.match(html, /class="breakdown-narrative-outline" aria-label="剧情推进阶段"/u);
  assert.equal((html.match(/class="breakdown-narrative-timeline"/gu) || []).length, 1);
  const core = html.slice(html.indexOf('aria-label="最小内核"'), html.indexOf('aria-label="完整脚本与文案"'));
  const full = html.slice(html.indexOf('aria-label="全文完整解析"'), html.indexOf('aria-label="剧情结构解析"'));
  assert.ok(core.includes("旧版板块"));
  assert.ok(!core.includes("旧内核"));
  assert.ok(full.includes("旧内核"));
  assert.doesNotMatch(full, /breakdown-narrative-analysis/u, "missing legacy stage descriptions are not invented");
  assert.equal(JSON.stringify(saved), before);
  const empty = renderToStaticMarkup(createElement(BreakdownReport, { record: { segments: [], facts: {} } }));
  assert.doesNotMatch(empty, /等待 AI|未提取到|未识别到|阶段一|转化引导/);
  assert.match(empty, /此记录未保存剧情分段/u);
  assert.doesNotMatch(empty, /breakdown-narrative-outline|breakdown-narrative-timeline|breakdown-narrative-analysis/u);
  assert.equal(renderToStaticMarkup(createElement(BreakdownReport, { record: null })), "");
});

test("saved replication advice is displayed in four independent categories without rewriting the report", () => {
  const saved = record();
  const advice = saved.facts.breakdownInsights.replication;
  advice.avoid = ["不适合把原片的条件性结论改写成保证销量的承诺。"];
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  for (const [title, key] of [["必须保留", "mustKeep"], ["可替换", "replaceable"], ["加分建议", "bonus"], ["不适合项", "avoid"]]) {
    const panel = html.match(new RegExp(`<section class="breakdown-replication-list" aria-label="${title}">([\\s\\S]*?)</section>`, "u"))?.[1];
    assert.ok(panel, `${title} has its own reading panel`);
    for (const text of advice[key]) assert.ok(panel.includes(text));
    for (const [otherKey, items] of Object.entries(advice)) if (otherKey !== key) for (const text of items) assert.ok(!panel.includes(text), `${title} does not merge ${otherKey}`);
  }
  assert.equal(JSON.stringify(saved), before, "display cannot rewrite or enrich archived content");
});

test("story analysis shows saved contextual reasoning, and does not invent absent transitions", () => {
  const saved = record();
  saved.facts.breakdownInsights.sectionAnalyses[0].transition = {
    fromPrevious: "用开头真实的价格对比承接观众疑问。",
    whyNow: "先说明比较条件，后面的参数才不会被误解。",
    pacing: "原口播在这里从短问题转入较长解释。",
    toNext: "为下一段验证过程明确可比较的前提。",
  };
  saved.facts.breakdownInsights.sectionAnalyses[1].transition = { whyNow: "这一段仅保存了此处作用。" };
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.equal((html.match(/class="breakdown-section-context"/gu) || []).length, 2);
  for (const label of ["承接前文", "此处作用", "节奏变化", "引出后文"]) assert.ok(html.includes(`<dt>${label}</dt>`));
  for (const text of Object.values(saved.facts.breakdownInsights.sectionAnalyses[0].transition)) assert.ok(html.includes(text));
  assert.equal((html.match(/<dt>承接前文<\/dt>/gu) || []).length, 1);
  assert.equal((html.match(/<dt>此处作用<\/dt>/gu) || []).length, 2);
  assert.match(html, /<summary>前后承接与节奏<\/summary>/u);
  assert.doesNotMatch(html, /旧分段摘要不能覆盖|旧分段目的不能覆盖/u);
  assert.equal(JSON.stringify(saved), before);
});

test("empty saved advice stays honest and a missing category does not mark its siblings as incomplete", () => {
  const saved = record();
  const insights = saved.facts.breakdownInsights;
  insights.replication = { mustKeep: ["保留原片真实的对比关系。"], replaceable: [], bonus: [], avoid: [] };
  let html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.equal((html.match(/此记录未保存本项建议/gu) || []).length, 3);
  insights.reportStatus = "partial";
  insights.completeness = { status: "partial", issues: [{ path: "report.replication.bonus[0]", code: "missing", message: "加分建议未返回" }] };
  html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.equal((html.match(/此记录未保存本项建议/gu) || []).length, 2);
  assert.equal((html.match(/本项分析尚未完整返回，可补齐缺项/gu) || []).length, 1);
  assert.doesNotMatch(html, /没有可替换|无不适合项|一定能爆款|加快节奏并强化CTA/u);
});

test("visual-only hook displays its archived evidence absence reason", () => {
  const saved = record();
  saved.facts.breakdownInsights.overview.hookEvidence = [];
  saved.facts.breakdownInsights.overview.hookEvidenceAbsenceReason = "开场钩子由画面建立，未找到可引用的口播原句。";
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.match(html, /开场钩子由画面建立，未找到可引用的口播原句/);
  assert.doesNotMatch(html, /hookAbsenceReason/);
});

test("equal-height story cards keep their full analysis in named keyboard-readable regions", () => {
  const saved = record();
  const longPurpose = "完整保留讲解目的，不按卡片高度删减。".repeat(200);
  saved.facts.breakdownInsights.sectionAnalyses[0].purpose = longPurpose;
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.ok(html.includes(longPurpose));
  assert.equal((html.match(/class="breakdown-segment-main" tabindex="0" role="region" aria-label="内容板块/gu) || []).length, saved.segments.length);
  assert.match(css, /\.breakdown-segment-card \{[^}]*height: 236px;[^}]*grid-template-rows: minmax\(0, 1fr\)/u);
  assert.match(css, /\.breakdown-segment-main \{[^}]*min-height: 0;[^}]*overflow-y: auto/u);
  assert.match(css, /\.breakdown-segment-main > \* \{ flex-shrink: 0;/u);
  assert.match(css, /\.breakdown-strength-grid \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);[^}]*gap: 8px;/u);
  assert.match(css, /\.breakdown-strength-grid > article \{[^}]*border: 1px solid/u);
});

test("partial reports keep usable analysis and mark missing content without exposing internal errors", () => {
  const saved = record();
  const insights = saved.facts.breakdownInsights;
  insights.reportStatus = "partial";
  insights.completeness = { status: "partial", issues: [{ path: "report.visualEvidence[0].subjects", code: "MODEL_FIELD_MISSING", message: "画面主体信息未完整解析" }, { path: "report.sectionAnalyses[1].purpose", code: "MODEL_FIELD_MISSING", message: "讲解目的未完整解析" }] };
  delete insights.sectionAnalyses[1].purpose;
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.match(html, /部分内容未完整解析/);
  assert.match(html, /本项分析尚未完整返回，可补齐缺项/);
  assert.match(html, /新版摘要 part-2/);
  assert.match(html, /新版目的 part-21/);
  assert.match(html, /开头用反常结果建立悬念/);
  assert.doesNotMatch(html, /subjects|MODEL_FIELD_MISSING|旧分段目的不能覆盖/);
  assert.equal((html.match(/本项分析尚未完整返回，可补齐缺项/gu) || []).length, 1);
});

test("unavailable semantic planning still displays saved speech and lawful raw visual evidence, not an invented analysis", () => {
  const saved = record();
  saved.segments = [{ id: "source-evidence", title: "原片证据", start: 0, end: 12, shotIds: ["shot-1"] }];
  saved.facts.breakdownInsights = { schemaVersion: 2, reportStatus: "partial", completeness: { status: "partial", issues: [{ path: "planning", code: "planning_unavailable", message: "剧情结构未获得可核对的时间划分" }] }, sectionAnalyses: [], visualEvidence: [{ id: "shot-1", scene: "真实关键帧中的室内场景", subjects: ["桌面物品"], visibleText: ["原片可见文字"], actions: [], visualPurpose: "展示物品外观" }] };
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.match(html, /剧情分段尚未解析/);
  assert.match(html, /这是原视频中的真实转写文案/);
  assert.match(html, /真实关键帧中的室内场景/);
  assert.match(html, /桌面物品/);
  assert.match(html, /原片可见文字/);
  assert.doesNotMatch(html, /先制造痛点|推动下单|旧分段摘要|新版摘要/);
  assert.match(html, /暂不展示推进阶段与时间轴/u);
  assert.doesNotMatch(html, /breakdown-narrative-outline|breakdown-narrative-timeline/u, "raw evidence is not promoted to a semantic outline");
  assert.equal((html.match(/class="breakdown-segment-card/gu) || []).length, 1, "the raw source-evidence card stays available below");
  assert.equal(JSON.stringify(saved), before);
});

test("timeline range scrolls only the timeline, synchronizes native scroll and cleans up", () => {
  const refs = [], effects = [], scrollCalls = [], focusCalls = [], observed = [];
  let disconnected = false;
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  const Component = loadComponent({
    modules: {
      react: { useRef(value) { const ref = { current: value }; refs.push(ref); return ref; }, useEffect(effect) { effects.push(effect); } },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "lucide-react": new Proxy({}, { get: (_, key) => `icon-${String(key)}` }),
    },
    globals: { ResizeObserver: class { constructor(callback) { this.callback = callback; } observe(node) { observed.push(node); } disconnect() { disconnected = true; } }, window: { matchMedia: () => ({ matches: true }) } },
  });
  const visit = (node, predicate) => {
    if (Array.isArray(node)) return node.flatMap((child) => visit(child, predicate));
    if (!node || typeof node !== "object") return [];
    return [...(predicate(node) ? [node] : []), ...visit(node.props?.children, predicate)];
  };
  const root = Component({ record: record(), highlightedSegmentId: "part-21", onFocusSegment: (section) => focusCalls.push(section.id) });
  const leaf = visit(root, (node) => node.type?.name === "NarrativeTimeline")[0];
  const timelineRefStart = refs.length;
  const tree = leaf.type(leaf.props);
  const listeners = new Map();
  const track = { scrollWidth: 3822, clientWidth: 620, scrollLeft: 0, firstElementChild: {}, addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); }, getBoundingClientRect: () => ({ left: 0, right: 620 }), scrollTo(value) { scrollCalls.push(value); this.scrollLeft = Math.max(0, Math.min(3202, value.left)); listeners.get("scroll")?.(); } };
  const slider = { value: "0", style: { setProperty() {} }, attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
  const control = { hidden: true };
  refs[timelineRefStart].current = track; refs[timelineRefStart + 1].current = slider; refs[timelineRefStart + 2].current = control;
  refs[timelineRefStart + 3].current.set("part-21", { getBoundingClientRect: () => ({ left: 3640, right: 3816 }) });
  const cleanups = effects.map((effect) => effect());
  assert.equal(control.hidden, false);
  assert.equal(observed.length, 2);
  assert.equal(scrollCalls[0].behavior, "auto", "active entry reveal respects reduced motion");
  const range = visit(tree, (node) => node.type === "input")[0];
  range.props.onInput({ currentTarget: { value: "500" } });
  assert.equal(track.scrollLeft, 1601);
  assert.equal(slider.value, "500");
  assert.equal(slider.attributes["aria-valuetext"], "时间轴浏览位置 50%");
  assert.deepEqual(focusCalls, [], "browsing does not seek or select a video section");
  const nav = visit(tree, (node) => node.type === "nav")[0];
  let prevented = false;
  nav.props.onKeyDown({ target: track, currentTarget: track, key: "End", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(track.scrollLeft, 3202);
  assert.equal(slider.value, "1000");
  track.scrollWidth = track.clientWidth;
  listeners.get("scroll")();
  assert.equal(control.hidden, true);
  assert.equal(slider.disabled, true);
  cleanups.forEach((cleanup) => cleanup?.());
  assert.equal(listeners.size, 0);
  assert.equal(disconnected, true);
});
