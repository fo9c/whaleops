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
  assert.ok(order.every(index => index >= 0), "every report module remains present");
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(html, /aria-label="横向浏览剧情时间轴"/);
  assert.match(css, /min-width: 160px/);
  assert.match(css, /flex: 0 0 176px/);
  assert.match(css, /line-height: 22px/);
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis|-webkit-line-clamp|translateY/);
});

test("full narrative analysis directly reuses saved progression, not old mechanism or timeline titles", () => {
  const saved = record();
  const insights = saved.facts.breakdownInsights;
  insights.narrativeStages[1].description = "这一阶段的完整具体说明，须保留前后承接及条件。".repeat(300);
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  const panel = html.match(/<section class="breakdown-mechanism-card breakdown-full-analysis-card" aria-label="全文完整解析">([\s\S]*?)<\/section>/u)?.[1];
  assert.ok(panel);
  assert.match(panel, /<ol class="breakdown-full-analysis-stages" aria-label="全文剧情推进阶段">/u);
  assert.equal((panel.match(/<li /gu) || []).length + (panel.match(/<li>/gu) || []).length, insights.narrativeStages.length);
  assert.ok(insights.narrativeStages.length !== saved.segments.length, "whole-video stages need not match shot/section count");
  let last = -1;
  for (const stage of insights.narrativeStages) {
    const position = panel.indexOf(`<h3>${stage.label}</h3>`);
    assert.ok(position > last, "stage order is the archived chronological order");
    last = position;
    assert.ok(panel.includes(`<p>${stage.description}</p>`), "full archived prose is preserved");
  }
  assert.doesNotMatch(panel, /breakdown-stage-arrow|breakdown-timeline|对比证据回应开头疑问/u);
  assert.ok(!panel.includes(insights.overview.coreKernel), "the original core is not moved to this module");
  assert.ok(saved.segments.every(section => !panel.includes(section.title)), "not derived from lower timeline titles");
  assert.doesNotMatch(html, /内核成立方式|对比证据回应开头疑问/u);
  const core = html.match(/<section class="breakdown-core-card" aria-label="最小内核">([\s\S]*?)<\/section>/u)?.[1];
  assert.ok(core.includes(insights.overview.coreKernel));
  assert.match(core, /class="breakdown-core-title-chain" aria-label="剧情推进阶段"/u);
  assert.ok(saved.segments.every(section => core.includes(section.title)), "core outline reuses all timeline titles");
  assert.ok(insights.narrativeStages.every(stage => !core.includes(stage.description)), "detailed whole-video stages remain in full narrative analysis only");
  assert.equal((html.match(/aria-label="可横向浏览的剧情时间轴"/gu) || []).length, 1);
  assert.ok(html.indexOf('aria-label="可横向浏览的剧情时间轴"') > html.indexOf('aria-label="剧情结构解析"'));
  assert.equal(JSON.stringify(saved), before, "display never mutates or regenerates an archive");
});

test("core lower outline exactly shares timeline titles and order without mutating archived data or using narrative summaries", () => {
  const saved = record();
  saved.segments[0].title = "第一段完整的具体标题".repeat(80);
  const before = JSON.stringify(saved);
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  const core = html.match(/<section class="breakdown-core-card" aria-label="最小内核">([\s\S]*?)<\/section>/u)?.[1];
  const titles = [...core.matchAll(/<span class="breakdown-core-title">([^<]*)<\/span>/gu)].map(match => match[1]);
  assert.deepEqual(titles, saved.segments.map(section => section.title));
  assert.equal((core.match(/breakdown-stage-arrow/gu) || []).length, saved.segments.length - 1, "arrows only separate adjacent titles");
  assert.match(core, /class="breakdown-core-timeline-outline" role="region" aria-label="剧情推进标题链"/u);
  assert.doesNotMatch(core, /<br|breakdown-stage-copy|提出问题|回答问题|建立全片待回答的疑问|结尾回扣并给出解释/u);
  assert.match(css, /\.breakdown-core-title-chain \{[^}]*display: block;[^}]*overflow-wrap: anywhere;[^}]*white-space: normal;/u);
  assert.match(css, /\.breakdown-core-title-chain > li \{[^}]*display: inline;/u);
  assert.match(css, /\.breakdown-core-title \{[^}]*overflow-wrap: anywhere;[^}]*white-space: normal;/u);
  const outlineCss = css.match(/\.breakdown-core-timeline-outline \{([^}]*)\}/u)?.[1];
  assert.doesNotMatch(outlineCss, /overflow|max-height|height:/u, "the core outline grows naturally instead of scrolling or clipping");
  assert.doesNotMatch(core, /tabindex=|onkeydown=/u, "static wrapped titles do not add a redundant keyboard stop");
  assert.equal(JSON.stringify(saved), before);
});

test("core outline reads its supplied displayed segments, handles absent titles like the lower timeline and never invents semantic planning", () => {
  const saved = record();
  const segments = [{ id: "visible-1", title: "当前展示的第一标题", start: 0, end: 4 }, { id: "visible-2", start: 4, end: 8 }];
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved, segments }));
  const core = html.match(/<section class="breakdown-core-card" aria-label="最小内核">([\s\S]*?)<\/section>/u)?.[1];
  assert.match(core, /当前展示的第一标题/u);
  assert.match(core, /内容板块 2/u);
  assert.equal((core.match(/breakdown-stage-arrow/gu) || []).length, 1);
  assert.ok(saved.segments.every(section => !core.includes(section.title)));
  saved.facts.breakdownInsights.reportStatus = "partial";
  saved.facts.breakdownInsights.completeness = { status: "partial", issues: [{ path: "planning", code: "planning_unavailable", message: "没有可验证的剧情结构" }] };
  const unavailable = renderToStaticMarkup(createElement(BreakdownReport, { record: saved, segments }));
  assert.doesNotMatch(unavailable, /breakdown-core-title-chain/u);
  assert.match(unavailable, /剧情结构尚未完整返回，已保留其他解析内容/u);
});

test("absent saved progression does not fall back to the retired mechanism", () => {
  for (const schemaVersion of [1, 2]) {
    const saved = record();
    saved.facts.breakdownInsights.schemaVersion = schemaVersion;
    delete saved.facts.breakdownInsights.narrativeStages;
    const before = JSON.stringify(saved);
    let html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
    assert.match(html, /此记录未保存剧情推进阶段/u);
    assert.doesNotMatch(html, /对比证据回应开头疑问|全文剧情推进阶段/u);
    assert.equal(JSON.stringify(saved), before);
    if (schemaVersion === 2) {
      saved.facts.breakdownInsights.reportStatus = "partial";
      html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
      assert.match(html, /剧情推进阶段尚未完整返回，可补齐缺项；原有结果已保留/u);
      assert.doesNotMatch(html, /对比证据回应开头疑问/u);
    }
  }
});

test("legacy report retains only archived content and leaves new fields absent", () => {
  const saved = { transcript: "旧版真实文案", segments: [{ id: "old", title: "旧版板块", start: 0, end: 5, summary: "旧版摘要", purpose: "旧版讲解目的" }], facts: { breakdownInsights: { schemaVersion: 1, overview: { coreKernel: "旧内核", hook: "旧钩子", emotionalDriver: "旧情绪原文", conversionMechanism: "旧转化原文" }, replication: { mustKeep: ["旧保留建议"] } } } };
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  for (const item of ["旧内核", "旧钩子", "旧情绪原文", "旧转化原文", "旧版摘要", "旧版讲解目的", "旧保留建议"]) assert.ok(html.includes(item));
  assert.doesNotMatch(html, /等待 AI|未提取到|未识别到|连续镜头|置信度|提出问题|回答问题/);
  const empty = renderToStaticMarkup(createElement(BreakdownReport, { record: { segments: [], facts: {} } }));
  assert.doesNotMatch(empty, /等待 AI|未提取到|未识别到|阶段一|转化引导/);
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
  assert.equal((html.match(/class="breakdown-segment-purpose breakdown-section-context"/gu) || []).length, 2);
  for (const label of ["承接前文", "此处作用", "节奏变化", "引出后文"]) assert.ok(!html.includes(`<dt>${label}</dt>`));
  for (const text of Object.values(saved.facts.breakdownInsights.sectionAnalyses[0].transition)) assert.ok(html.includes(text));
  assert.ok(html.includes(`<span>前后承接与节奏</span><p>${Object.values(saved.facts.breakdownInsights.sectionAnalyses[0].transition).join(" ")}</p>`));
  assert.ok(html.includes("<span>前后承接与节奏</span><p>这一段仅保存了此处作用。</p>"));
  assert.doesNotMatch(html, /<summary>前后承接与节奏<\/summary>/u);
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
  const html = renderToStaticMarkup(createElement(BreakdownReport, { record: saved }));
  assert.match(html, /剧情分段尚未解析/);
  assert.match(html, /这是原视频中的真实转写文案/);
  assert.match(html, /真实关键帧中的室内场景/);
  assert.match(html, /桌面物品/);
  assert.match(html, /原片可见文字/);
  assert.doesNotMatch(html, /先制造痛点|推动下单|旧分段摘要|新版摘要/);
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
