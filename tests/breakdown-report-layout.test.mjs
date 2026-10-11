import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import react from "@vitejs/plugin-react";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";

const browserPath = [process.env.JINGYU_TEST_BROWSER, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].filter(Boolean).find(fs.existsSync);

test("saved report keeps one-row independent strength cards and equal-height, fully readable story cards", { skip: !browserPath, timeout: 60000 }, async context => {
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

  const structure = await page.evaluate(() => {
    const core = document.querySelector(".breakdown-core-card");
    const full = document.querySelector(".breakdown-mechanism-card");
    return {
      timelineCount: document.querySelectorAll(".breakdown-narrative-timeline").length,
      topTimeline: !!core.querySelector(".breakdown-narrative-timeline"),
      lowerTimeline: !!document.querySelector(".breakdown-story-analysis .breakdown-narrative-timeline"),
      outlineTitles: [...core.querySelectorAll(".breakdown-narrative-outline li span")].map(node => node.textContent),
      timelineTitles: [...core.querySelectorAll(".breakdown-timeline-track > button > span")].map(node => node.textContent),
      cardTitles: [...document.querySelectorAll(".breakdown-segment-main > header > h3")].map(node => node.textContent),
      outlineTimes: [...core.querySelectorAll(".breakdown-narrative-outline time")].map(node => node.textContent),
      timelineTimes: [...core.querySelectorAll(".breakdown-timeline-track > button > time")].map(node => node.textContent),
      outlineListStyle: getComputedStyle(core.querySelector(".breakdown-narrative-outline > ol")).listStyleType,
      title: full.getAttribute("aria-label"),
      fullCore: full.querySelector(".breakdown-full-analysis-core")?.textContent,
      topCore: !!core.querySelector(".breakdown-full-analysis-core"),
    };
  });
  assert.equal(structure.timelineCount, 1, "timeline is moved, not duplicated");
  assert.equal(structure.topTimeline, true);
  assert.equal(structure.lowerTimeline, false);
  assert.deepEqual(structure.outlineTitles, structure.timelineTitles, "numbered outline and timeline use the same saved sections");
  assert.deepEqual(structure.outlineTitles, structure.cardTitles, "top outline maps one-to-one to lower story cards");
  assert.deepEqual(structure.outlineTimes, structure.timelineTimes, "saved timecodes remain consistent");
  assert.equal(structure.outlineListStyle, "decimal", "progression uses native numbered points");
  assert.equal(structure.title, "全文完整解析");
  assert.ok(structure.fullCore, "original core text is retained in full analysis");
  assert.equal(structure.topCore, false);

  const originalCards = await page.$$eval(".breakdown-segment-card", cards => cards.map(card => card.textContent));
  assert.equal(originalCards.length, 21, "all archived story sections remain present");
  assert.ok(originalCards.every(text => text.includes("画面 / 口播摘要") && text.includes("讲解目的")));
  const longPurpose = "这一段必须结合原片全部证据解释，不能靠省略号代替完整分析。".repeat(140) + "完整长文末尾验收标记";
  await page.evaluate(longText => {
    const cards = [...document.querySelectorAll(".breakdown-segment-card")];
    const longTitle = "需要自然换行而不能挤出卡片的很长剧情板块标题".repeat(5);
    cards[0].querySelector(".breakdown-segment-main > header > h3").textContent = longTitle;
    document.querySelector(".breakdown-narrative-outline li span").textContent = longTitle;
    document.querySelector(".breakdown-timeline-track > button > span").textContent = longTitle;
    cards[0].querySelector(".breakdown-segment-purpose > p").textContent = longText;
    cards[1].querySelector(".breakdown-segment-copy > p").textContent = "短摘要。";
    cards[1].querySelector(".breakdown-segment-purpose > p").textContent = "短目的。";
  }, longPurpose);

  for (const width of [1440, 720, 390]) {
    await page.setViewport({ width, height: 1000 });
    const layout = await page.evaluate(() => {
      const bounds = node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; };
      const borders = node => { const css = getComputedStyle(node); return [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].map(parseFloat); };
      const strengths = [...document.querySelectorAll(".breakdown-strength-grid > article")];
      const cards = [...document.querySelectorAll(".breakdown-segment-card")];
      return {
        strengths: strengths.map(node => ({ ...bounds(node), title: node.querySelector("h3")?.textContent, borders: borders(node) })),
        strengthContainerBorders: borders(document.querySelector(".breakdown-strength-grid")),
        cards: cards.map(bounds),
        outlineOverflow: [...document.querySelectorAll(".breakdown-narrative-outline li")].some(node => node.scrollWidth > node.clientWidth + 1),
        fullAnalysisClamped: [...document.querySelectorAll(".breakdown-mechanism-card p, .breakdown-mechanism-card li")].some(node => { const css = getComputedStyle(node); return css.webkitLineClamp !== "none" || css.textOverflow === "ellipsis" || /hidden|clip/.test(css.overflowY); }),
        overflow: document.documentElement.scrollWidth - innerWidth,
        purpose: cards[0].querySelector(".breakdown-segment-purpose > p").textContent,
        clamped: cards.some(card => [...card.querySelectorAll("p, h3")].some(node => { const css = getComputedStyle(node); return css.webkitLineClamp !== "none" || css.textOverflow === "ellipsis"; })),
      };
    });
    assert.deepEqual(layout.strengths.map(item => item.title), ["脚本钩子", "情绪驱动", "转化机制"]);
    assert.ok(layout.strengths.every(item => Math.abs(item.y - layout.strengths[0].y) < 1 && Math.abs(item.height - layout.strengths[0].height) < 1 && Math.abs(item.width - layout.strengths[0].width) < 1), `strengths share one row with equal widths and heights at ${width}px`);
    assert.ok(layout.strengths.every((item, index) => !index || item.x >= layout.strengths[index - 1].x + layout.strengths[index - 1].width), `three strength cards are ordered left-to-right without overlap at ${width}px`);
    assert.ok(layout.strengths.every(item => item.borders.every(border => border > 0)), `each strength card has an independent enclosing border at ${width}px`);
    assert.ok(layout.strengthContainerBorders.every(border => border === 0), `strength cards do not share an outer container border at ${width}px`);
    const heights = layout.cards.map(item => item.height);
    assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `all story cards remain equal height at ${width}px: ${heights.join(", ")}`);
    assert.ok(layout.overflow <= 1, `no document horizontal overflow at ${width}px`);
    assert.equal(layout.outlineOverflow, false, `top numbered titles and timecodes fit at ${width}px`);
    assert.equal(layout.fullAnalysisClamped, false, `moved full analysis is not clamped at ${width}px`);
    assert.equal(layout.purpose, longPurpose, "long analysis remains fully present");
    assert.equal(layout.clamped, false, "titles and analysis are not replaced by clamped excerpts");

    const scrollable = await page.evaluate(() => {
      const card = document.querySelector(".breakdown-segment-card");
      const region = [...card.querySelectorAll("[tabindex='0']")].find(node => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight);
      if (!region) return null;
      region.setAttribute("data-layout-scroll", "long-story");
      region.scrollTop = 0;
      region.focus();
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
        labels: [...details.querySelectorAll("dt")].map(node => node.textContent),
        advice: [...document.querySelectorAll(".breakdown-replication-list")].map(node => ({ title: node.querySelector("h3").textContent, text: node.textContent })),
        endVisible: rect.bottom <= parent.bottom + 1,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.equal(restored.height, width <= 560 ? 260 : 236, "context does not stretch fixed-height story cards");
    assert.deepEqual(restored.labels, ["承接前文", "此处作用", "节奏变化", "引出后文"]);
    assert.deepEqual(restored.advice.map(item => item.title), ["必须保留", "可替换", "加分建议", "不适合项"]);
    assert.ok(restored.advice[3].text.includes("面向所有场景的保证"));
    assert.ok(restored.endVisible, "last contextual statement is reachable inside the card");
    assert.ok(restored.overflow <= 1, "restored context has no document overflow");
  }
  const summary = await page.$(".breakdown-section-context > summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.$eval(".breakdown-section-context", node => node.open), false, "native disclosure closes from the keyboard");
  await page.keyboard.press("Enter");
  assert.equal(await page.$eval(".breakdown-section-context", node => node.open), true, "native disclosure reopens from the keyboard");
  assert.equal(await page.$eval("[data-qa='focus-count']", node => node.textContent), "0", "context disclosure does not select or play the video");
  assert.equal(await page.$eval("[data-qa='seek-count']", node => node.textContent), "0");
  assert.deepEqual(apiCalls, [], "layout and history display never invoke business or model APIs");
  assert.deepEqual(errors, [], "report renders without client runtime errors");
});
