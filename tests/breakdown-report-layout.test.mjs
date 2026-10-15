import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import react from "@vitejs/plugin-react";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";

const browserPath = [process.env.JINGYU_TEST_BROWSER, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].filter(Boolean).find(fs.existsSync);

test("saved report naturally wraps the timeline-title core, full narrative prose and equally readable story cards", { skip: !browserPath, timeout: 60000 }, async context => {
  // This report fixture contains only simulated archived content. It has no
  // business service, real history, account state, video playback or model API.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "whale-breakdown-layout-"));
  let browser, vite;
  context.after(async () => { await browser?.close(); await vite?.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const apiCalls = [], errors = [];
  vite = await createServer({ root: process.cwd(), configFile: false, cacheDir: path.join(scratch, ".vite"), logLevel: "error", plugins: [react(), { name: "no-business-api", configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (!new URL(request.url, "http://127.0.0.1").pathname.startsWith("/api/")) return next();
      apiCalls.push(`${request.method} ${request.url}`);
      response.writeHead(403, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Isolated layout fixture: business APIs are disabled." }));
    });
  } }], server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null } });
  await new Promise((resolve, reject) => { vite.httpServer.once("error", reject); vite.httpServer.listen(0, "127.0.0.1", resolve); });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, userDataDir: path.join(scratch, "browser"), args: ["--no-sandbox", "--disable-background-networking"] });
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on("request", request => request.url().startsWith(origin) || /^(data:|blob:)/.test(request.url()) ? request.continue() : request.abort());
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(origin + "/qa/breakdown-v2/report.html", { waitUntil: "networkidle0" });
  await page.waitForSelector(".breakdown-segment-card");
  await page.evaluate(() => document.fonts.ready);

  const originalCards = await page.$$eval(".breakdown-segment-card", cards => cards.map(card => card.textContent));
  assert.equal(originalCards.length, 21, "all archived story sections remain present");
  assert.ok(originalCards.every(text => text.includes("画面 / 口播摘要") && text.includes("讲解目的")));
  const fullNarrative = await page.$eval(".breakdown-full-analysis-card", node => ({
    title: node.querySelector("h2").textContent,
    listType: node.querySelector(".breakdown-full-analysis-stages").tagName,
    stages: [...node.querySelectorAll(".breakdown-full-analysis-stages > li")].map(stage => ({ label: stage.querySelector("h3").textContent, description: stage.querySelector("p").textContent })),
    arrows: node.querySelectorAll(".breakdown-stage-arrow").length,
    timelineCount: node.querySelectorAll(".breakdown-narrative-timeline").length,
  }));
  assert.equal(fullNarrative.title, "全文完整解析");
  assert.equal(fullNarrative.listType, "OL");
  assert.deepEqual(fullNarrative.stages, [
    { label: "提出疑问", description: "反常结果建立全片要回答的问题。" },
    { label: "实验解释", description: "通过两组对比引出条件差异。" },
    { label: "修正期待", description: "场景切换使原判断需要补充边界。" },
    { label: "回扣问题", description: "结尾从实际证据归纳成立条件。" },
  ], "reuse four archived progression stages, not 21 lower timeline sections");
  assert.equal(fullNarrative.arrows, 0);
  assert.equal(fullNarrative.timelineCount, 0);
  const coreOutline = await page.$eval(".breakdown-core-timeline-outline", node => ({
    hasTabIndex: node.hasAttribute("tabindex"), role: node.getAttribute("role"), label: node.getAttribute("aria-label"),
    listType: node.querySelector(".breakdown-core-title-chain").tagName,
    listLabel: node.querySelector(".breakdown-core-title-chain").getAttribute("aria-label"),
    titles: [...node.querySelectorAll(".breakdown-core-title")].map(title => title.textContent),
    timelineTitles: [...document.querySelectorAll(".breakdown-story-analysis .breakdown-timeline-track > button > span")].map(title => title.textContent),
    arrows: node.querySelectorAll(".breakdown-stage-arrow").length,
    lastArrows: node.querySelector(".breakdown-core-title-chain > li:last-child").querySelectorAll(".breakdown-stage-arrow").length,
    descriptions: node.querySelectorAll(".breakdown-stage-copy, p, h3").length,
    interactiveChildren: node.querySelectorAll("button, a, input, [tabindex]").length,
  }));
  assert.equal(coreOutline.titles.length, 21, "top core uses all 21 archived timeline titles, not the four narrative stages");
  assert.deepEqual(coreOutline.titles, coreOutline.timelineTitles, "top outline repeats the lower timeline titles verbatim and in the same order");
  assert.equal(coreOutline.arrows, 20, "adjacent timeline titles are connected by exactly one arrow");
  assert.equal(coreOutline.lastArrows, 0, "the final title does not have a trailing arrow");
  assert.equal(coreOutline.descriptions, 0, "the outline contains titles only, without narrative descriptions");
  assert.equal(coreOutline.interactiveChildren, 0, "the title outline is read-only and cannot select or play a segment");
  assert.equal(coreOutline.hasTabIndex, false, "the static title paragraph does not add a keyboard tab stop");
  assert.equal(coreOutline.role, "region");
  assert.equal(coreOutline.label, "剧情推进标题链");
  assert.equal(coreOutline.listType, "OL");
  assert.equal(coreOutline.listLabel, "剧情推进阶段");
  assert.equal(await page.$$eval(".breakdown-story-analysis .breakdown-narrative-timeline", nodes => nodes.length), 1, "lower story timeline stays in place");
  assert.equal(await page.$eval(".breakdown-insight-report", node => node.textContent.includes("开场问题在中段由对比证据逐步回答，而非单独用口头结论填补。")), false, "retired mechanism is not displayed");
  const longNarrative = "开场的具体疑问承接到条件比较，再由真实证据逐步解释各项差异，并以结尾的边界说明收束，不截断剧情说明。".repeat(70) + "完整剧情说明末尾验收标记";
  const longNarrativeTitle = "需要完整自然换行的剧情推进阶段标题".repeat(6);
  await page.evaluate(({ description, label }) => {
    const stage = document.querySelector(".breakdown-full-analysis-stages > li");
    stage.querySelector("h3").textContent = label;
    stage.querySelector("p").textContent = description;
  }, { description: longNarrative, label: longNarrativeTitle });
  const longPurpose = "这一段必须结合原片全部证据解释，不能靠省略号代替完整分析。".repeat(140) + "完整长文末尾验收标记";
  await page.evaluate(longText => {
    const cards = [...document.querySelectorAll(".breakdown-segment-card")];
    cards[0].querySelector(".breakdown-segment-main > header > h3").textContent = "需要自然换行而不能挤出卡片的很长剧情板块标题".repeat(5);
    cards[0].querySelector(".breakdown-segment-purpose > p").textContent = longText;
    cards[1].querySelector(".breakdown-segment-copy > p").textContent = "短摘要。";
    cards[1].querySelector(".breakdown-segment-purpose > p").textContent = "短目的。";
  }, longPurpose);

  const coreHeights = new Map();
  let previousCoreHeight = 0;
  for (const width of [1440, 720, 390]) {
    await page.setViewport({ width, height: 1000 });
    const layout = await page.evaluate(() => {
      const bounds = node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; };
      const borders = node => { const css = getComputedStyle(node); return [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].map(parseFloat); };
      const strengths = [...document.querySelectorAll(".breakdown-strength-grid > article")];
      const cards = [...document.querySelectorAll(".breakdown-segment-card")];
      const fullStage = document.querySelector(".breakdown-full-analysis-stages > li");
      const stageText = [...fullStage.querySelectorAll("h3,p")];
      const outline = document.querySelector(".breakdown-core-timeline-outline");
      const outlineTitles = [...outline.querySelectorAll(".breakdown-core-title")];
      return {
        strengths: strengths.map(node => ({ ...bounds(node), title: node.querySelector("h3")?.textContent, borders: borders(node) })),
        strengthContainerBorders: borders(document.querySelector(".breakdown-strength-grid")),
        cards: cards.map(bounds),
        visualWidths: cards.map(card => bounds(card.querySelector(".breakdown-segment-visual")).width),
        overflow: document.documentElement.scrollWidth - innerWidth,
        purpose: cards[0].querySelector(".breakdown-segment-purpose > p").textContent,
        clamped: cards.some(card => [...card.querySelectorAll("p, h3")].some(node => { const css = getComputedStyle(node); return css.webkitLineClamp !== "none" || css.textOverflow === "ellipsis"; })),
        narrative: { label: stageText[0].textContent, description: stageText[1].textContent,
          listStyle: getComputedStyle(fullStage.parentElement).listStyleType,
          readable: stageText.every(node => { const css = getComputedStyle(node); return css.webkitLineClamp === "none" && css.textOverflow !== "ellipsis" && node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1; }),
          titleHeight: stageText[0].getBoundingClientRect().height },
        core: {
          titles: outlineTitles.map(node => node.textContent),
          height: bounds(outline).height,
          cardHeight: bounds(outline.closest(".breakdown-core-card")).height,
          paragraphDisplay: getComputedStyle(outline.querySelector(".breakdown-core-title-chain")).display,
          itemsInline: [...outline.querySelectorAll(".breakdown-core-title-chain > li")].every(node => getComputedStyle(node).display === "inline"),
          titlesWrap: outlineTitles.every(node => getComputedStyle(node).whiteSpace === "normal"),
          titlesUnclipped: outlineTitles.every(node => { const css = getComputedStyle(node); return css.webkitLineClamp === "none" && css.textOverflow !== "ellipsis" && !/hidden|clip/.test(css.overflowX); }),
          overflowX: getComputedStyle(outline).overflowX,
          horizontalOverflow: outline.scrollWidth - outline.clientWidth,
          verticalOverflow: outline.scrollHeight - outline.clientHeight,
          lastTitleBottom: outlineTitles.at(-1).getBoundingClientRect().bottom,
          outlineBottom: outline.getBoundingClientRect().bottom,
          focusStops: outline.matches("[tabindex]") ? 1 : outline.querySelectorAll("[tabindex], button, a, input").length,
          lineBreaks: outline.querySelectorAll("br").length,
        },
      };
    });
    assert.deepEqual(layout.strengths.map(item => item.title), ["脚本钩子", "情绪驱动", "转化机制"]);
    assert.ok(layout.strengths.every(item => Math.abs(item.y - layout.strengths[0].y) < 1 && Math.abs(item.height - layout.strengths[0].height) < 1 && Math.abs(item.width - layout.strengths[0].width) < 1), `strengths share one row with equal widths and heights at ${width}px`);
    assert.ok(layout.strengths.every((item, index) => !index || item.x >= layout.strengths[index - 1].x + layout.strengths[index - 1].width), `three strength cards are ordered left-to-right without overlap at ${width}px`);
    assert.ok(layout.strengths.every(item => item.borders.every(border => border > 0)), `each strength card has an independent enclosing border at ${width}px`);
    assert.ok(layout.strengthContainerBorders.every(border => border === 0), `strength cards do not share an outer container border at ${width}px`);
    const heights = layout.cards.map(item => item.height);
    assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `all story cards remain equal height at ${width}px: ${heights.join(", ")}`);
    assert.ok(heights.every(height => height === (width <= 560 ? 260 : 236)), `story cards retain the agreed fixed heights at ${width}px`);
    assert.ok(layout.visualWidths.every(visualWidth => visualWidth === (width <= 560 ? 88 : 116)), `evidence frames retain their agreed widths at ${width}px`);
    assert.ok(layout.overflow <= 1, `no document horizontal overflow at ${width}px`);
    assert.equal(layout.purpose, longPurpose, "long analysis remains fully present");
    assert.equal(layout.clamped, false, "titles and analysis are not replaced by clamped excerpts");
    assert.equal(layout.narrative.label, longNarrativeTitle);
    assert.equal(layout.narrative.description, longNarrative);
    assert.equal(layout.narrative.listStyle, "decimal", "all narrative stages have sequential numbered markers");
    assert.ok(layout.narrative.titleHeight > 22, "long stage title naturally wraps");
    assert.equal(layout.narrative.readable, true, `full narrative prose is not clipped at ${width}px`);
    assert.deepEqual(layout.core.titles, coreOutline.timelineTitles, "changing full narrative text does not change the archived timeline title outline");
    assert.equal(layout.core.paragraphDisplay, "block", "the title chain is one natural-flow paragraph rather than a forced row");
    assert.equal(layout.core.itemsInline, true, "title nodes flow inline, not as independent flex cards");
    assert.equal(layout.core.titlesWrap, true, `core titles can naturally wrap at ${width}px`);
    assert.equal(layout.core.titlesUnclipped, true, `core titles are neither clamped nor truncated at ${width}px`);
    assert.equal(layout.core.lineBreaks, 0, "line breaks follow available width, not inserted br elements");
    assert.equal(/auto|scroll/.test(layout.core.overflowX), false, "the core does not offer horizontal scrolling");
    assert.ok(layout.core.horizontalOverflow <= 1 && layout.core.verticalOverflow <= 1, `the entire title paragraph is readable without local scrolling at ${width}px`);
    assert.ok(layout.core.lastTitleBottom <= layout.core.outlineBottom + 1, "the final title is included in the natural paragraph height");
    assert.equal(layout.core.focusStops, 0, "the read-only paragraph creates no unnecessary keyboard focus stops");
    assert.ok(layout.core.height > previousCoreHeight, `the core paragraph naturally grows as the viewport narrows to ${width}px`);
    previousCoreHeight = layout.core.height;
    coreHeights.set(width, layout.core.cardHeight);

    const scrollable = await page.evaluate(() => {
      const card = document.querySelector(".breakdown-segment-card");
      const region = [...card.querySelectorAll("[tabindex='0']")].find(node => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight);
      if (!region) return null;
      region.setAttribute("data-layout-scroll", "long-story");
      region.scrollIntoView({ block: "center", behavior: "instant" });
      region.scrollTop = 0;
      region.focus({ preventScroll: true });
      return { label: region.getAttribute("aria-label"), role: region.getAttribute("role"), fullText: region.textContent, focused: document.activeElement === region };
    });
    assert.ok(scrollable, `long story has a keyboard-focusable internal scrolling region at ${width}px`);
    assert.equal(scrollable.focused, true);
    assert.equal(scrollable.role, "region", "scroll region is exposed as a named reading region");
    assert.ok(scrollable.label, "scroll region has an accessible name");
    assert.ok(scrollable.fullText.endsWith("完整长文末尾验收标记"));
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => document.querySelector("[data-layout-scroll='long-story']")?.scrollTop > 0);
    const end = await page.$eval("[data-layout-scroll='long-story']", node => { node.scrollTop = node.scrollHeight; return { top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }; });
    assert.ok(Math.abs(end.top - end.maximum) < 2, "last line of the full analysis is reachable");
  }
  assert.equal(await page.$eval("[data-qa='focus-count']", node => node.textContent), "0", "reading and scrolling never auto-select story sections");
  assert.equal(await page.$eval("[data-qa='seek-count']", node => node.textContent), "0", "reading never auto-seeks the source video");

  const longCoreTitle = "需要完整显示的中英剧情标题".repeat(8) + "UnbrokenEnglishTitleMustWrapWithoutEllipsis".repeat(12) + "长标题完整末尾验收标记";
  await page.evaluate(title => {
    document.querySelector(".breakdown-core-title").textContent = title;
    document.querySelector(".breakdown-story-analysis .breakdown-timeline-track > button > span").textContent = title;
  }, longCoreTitle);
  for (const width of [1440, 720, 390]) {
    await page.setViewport({ width, height: 1000 });
    const longTitle = await page.$eval(".breakdown-core-timeline-outline", node => {
      const title = node.querySelector(".breakdown-core-title");
      const range = document.createRange();
      range.selectNodeContents(title);
      const rect = node.getBoundingClientRect(), css = getComputedStyle(title);
      return {
        titles: [...node.querySelectorAll(".breakdown-core-title")].map(item => item.textContent),
        timelineTitles: [...document.querySelectorAll(".breakdown-story-analysis .breakdown-timeline-track > button > span")].map(item => item.textContent),
        fullText: title.textContent,
        lineCount: range.getClientRects().length,
        allLinesInside: [...range.getClientRects()].every(line => line.left >= rect.left - 1 && line.right <= rect.right + 1 && line.bottom <= rect.bottom + 1),
        unclipped: css.webkitLineClamp === "none" && css.textOverflow !== "ellipsis" && css.whiteSpace === "normal",
        cardHeight: node.closest(".breakdown-core-card").getBoundingClientRect().height,
        localOverflow: node.scrollWidth - node.clientWidth,
        cardOverflow: node.closest(".breakdown-core-card").scrollWidth - node.closest(".breakdown-core-card").clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        focusStops: node.matches("[tabindex]") ? 1 : node.querySelectorAll("[tabindex], button, a, input").length,
        arrows: node.querySelectorAll(".breakdown-stage-arrow").length,
      };
    });
    assert.equal(longTitle.fullText, longCoreTitle, "very long Chinese and unbroken English text is preserved in full");
    assert.deepEqual(longTitle.titles, [longCoreTitle, ...coreOutline.timelineTitles.slice(1)]);
    assert.deepEqual(longTitle.titles, longTitle.timelineTitles, "the stress case retains every title and its original order");
    assert.equal(longTitle.arrows, 20);
    assert.ok(longTitle.lineCount > 1 && longTitle.allLinesInside, `long mixed-language title naturally wraps inside the core at ${width}px`);
    assert.equal(longTitle.unclipped, true);
    assert.ok(longTitle.cardHeight > coreHeights.get(width), `the core card naturally expands for longer title text at ${width}px`);
    assert.ok(longTitle.localOverflow <= 1 && longTitle.cardOverflow <= 1 && longTitle.pageOverflow <= 1, `long title has no local, card or page horizontal overflow at ${width}px`);
    assert.equal(longTitle.focusStops, 0);
  }
  assert.equal(await page.$eval("[data-qa='focus-count']", node => node.textContent), "0", "long-title reflow never selects a story section");
  assert.equal(await page.$eval("[data-qa='seek-count']", node => node.textContent), "0", "long-title reflow never starts video playback");

  await page.goto(origin + "/qa/breakdown-v2/report.html?context=1", { waitUntil: "networkidle0" });
  await page.waitForSelector(".breakdown-section-context");
  for (const width of [1440, 720, 390]) {
    await page.setViewport({ width, height: 1000 });
    const restored = await page.evaluate(() => {
      const details = document.querySelector(".breakdown-section-context");
      const region = details.closest(".breakdown-segment-main");
      region.scrollTop = region.scrollHeight;
      const rect = details.getBoundingClientRect(), parent = region.getBoundingClientRect();
      return {
        height: details.closest(".breakdown-segment-card").getBoundingClientRect().height,
        title: details.querySelector("span").textContent,
        paragraphCount: details.querySelectorAll("p").length,
        nestedSections: details.querySelectorAll("summary, dl, dt, dd").length,
        labelStyle: [details, region.querySelector(".breakdown-segment-purpose")].map(node => {
          const css = getComputedStyle(node.querySelector("span"));
          return [css.fontSize, css.lineHeight, css.fontWeight, css.color];
        }),
        advice: [...document.querySelectorAll(".breakdown-replication-list")].map(node => ({ title: node.querySelector("h3").textContent, text: node.textContent })),
        endVisible: rect.bottom <= parent.bottom + 1,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.equal(restored.height, width <= 560 ? 260 : 236, "context does not stretch fixed-height story cards");
    assert.equal(restored.title, "前后承接与节奏");
    assert.equal(restored.paragraphCount, 1);
    assert.equal(restored.nestedSections, 0);
    assert.deepEqual(restored.labelStyle[0], restored.labelStyle[1], "context uses the same heading style as purpose");
    assert.deepEqual(restored.advice.map(item => item.title), ["必须保留", "可替换", "加分建议", "不适合项"]);
    assert.ok(restored.advice[3].text.includes("面向所有场景的保证"));
    assert.ok(restored.endVisible, "last contextual statement is reachable inside the card");
    assert.ok(restored.overflow <= 1, "restored context has no document overflow");
  }
  assert.equal(await page.$eval(".breakdown-section-context", node => node.tagName), "DIV", "context is ordinary report text, not a disclosure");
  assert.equal(await page.$eval("[data-qa='focus-count']", node => node.textContent), "0", "context display does not select or play the video");
  assert.equal(await page.$eval("[data-qa='seek-count']", node => node.textContent), "0");
  assert.deepEqual(apiCalls, [], "layout and history display never invoke business or model APIs");
  assert.deepEqual(errors, [], "report renders without client runtime errors");
});
