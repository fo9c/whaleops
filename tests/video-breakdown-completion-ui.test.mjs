import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import react from "@vitejs/plugin-react";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";

const browserPath = [process.env.JINGYU_TEST_BROWSER, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].filter(Boolean).find(fs.existsSync);

test("partial completion UI preserves usable saved results; save retry and history never recall models", { skip: !browserPath, timeout: 60000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "whale-breakdown-completion-"));
  const videoPath = path.join(scratch, "isolated.mp4");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=2", "-t", "12", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-threads", "1", videoPath]);
  const sentences = ["为什么效果不同？", "先比较两个具体方法。", "结尾给出新的解释。"].map((text, index) => ({ id: `sentence-${index + 1}`, start: index * 4, end: (index + 1) * 4, text, timeUnit: "s" }));
  let browser, vite;
  context.after(async () => { await browser?.close(); await vite?.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const records = new Map(), calls = [], errors = [], unexpected = [];
  records.set("interrupted-history", {
    id: "interrupted-history", ownerUserId: "isolated", stableKey: "missing.mp4:1:123", sourceName: "遗留未完成视频.mp4",
    facts: { duration: 12 }, transcript: "这是中断前保存的真实口播，不能丢失。", segments: [], transcriptSegments: [],
    analysisStatus: "failed", analysisStage: "failed", analysisErrorCode: "BREAKDOWN_ANALYSIS_INTERRUPTED",
    analysisErrorMessage: "分析执行已中断，已保存内容仍保留。", executionState: "interrupted", updatedAt: new Date().toISOString(),
  });
  let failSave = true, expiredSaveLease = false, expiredHeartbeats = 0, holdRead = false, deleteDuringSave = false, releaseRead, readEntered, lastModelResult;
  let restoreAttempts = 0;
  const reply = (response, value, status = 200) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(value)); };
  const evidenceOf = prompt => JSON.parse(prompt.split("完整证据：")[1].split("\n")[0]);
  const overall = sections => ({ overview: {
    coreKernel: "对比方法后解释差异，而不是文件名的预设结论",
    hook: "开场提出差异问题，为后续方法对比设置悬念", hookEvidence: [{ quote: sentences[0].text, sentenceIds: [sentences[0].id] }], hookEvidenceAbsenceReason: "",
    emotionStages: [{ label: "好奇", description: "差异问题促使观看后续对比", sectionIds: [sections[0].id] }], emotionAbsenceReason: "",
    conversionStages: [], conversionAbsenceReason: "没有行动或购买引导，不能推断转化机制",
  }, narrativeStages: sections.map(section => ({ label: section.title, description: "根据整片上下文推进下一段说明", sectionIds: [section.id] })),
  replication: { mustKeep: ["保留提问与具体方法对比的联系。".repeat(90)], replaceable: ["更换例子但不改变比较条件"], bonus: ["补充相同条件下的演示"], avoid: [] } });
  const restoredSections = sentences.map((item, index) => ({ id: `restored-section-${index + 1}`, title: ["提出问题", "比较方法", "结尾解释"][index], start: index * 4, end: (index + 1) * 4,
    sentenceIds: [item.id], shotIds: [`restored-shot-${index + 1}`] }));
  const restoredReport = { ...overall(restoredSections), schemaVersion: 2, reportStatus: "complete", analysisRunId: "restored-run",
    coverage: { duration: 12, sectionIds: restoredSections.map(item => item.id), sentenceIds: sentences.map(item => item.id), shotIds: restoredSections.flatMap(item => item.shotIds) },
    sectionAnalyses: restoredSections.map(item => ({ sectionId: item.id, summary: "原交换中已完成的具体分析", purpose: "解释问题并承接下一段的方法对比",
      evidence: { sentenceIds: item.sentenceIds, shotIds: item.shotIds }, transition: { fromPrevious: "承接真实前段", whyNow: "先提出再解释", pacing: "按信息内容推进", toNext: "接续实际后段或收束结尾" } })),
  };
  records.set("interrupted-restorable", { id: "interrupted-restorable", ownerUserId: "isolated", stableKey: "restore.mp4:1:124", sourceName: "可恢复的已完成解析.mp4",
    facts: { duration: 12, analysisRunId: "restored-run", breakdownInsights: null }, transcript: sentences.map(item => item.text).join(""), transcriptSegments: sentences, segments: [],
    analysisStatus: "failed", analysisStage: "failed", analysisErrorCode: "BREAKDOWN_ANALYSIS_INTERRUPTED", analysisErrorMessage: "执行已中断，但原始模型交换仍保留。", executionState: "interrupted", updatedAt: new Date().toISOString(),
  });
  vite = await createServer({ root: process.cwd(), configFile: false, cacheDir: path.join(scratch, ".vite"), logLevel: "error", plugins: [react(), { name: "isolated-completion-fixture", configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const url = new URL(request.url, "http://127.0.0.1"), route = url.pathname;
      if (route === "/qa-completion") { response.setHeader("content-type", "text/html"); return response.end(await server.transformIndexHtml(route, '<div id="root"></div><script type="module" src="/qa/breakdown-v2/workspace-fixture.jsx"></script>')); }
      if (!route.startsWith("/api/")) return next();
      if (route === "/api/settings/provider") return reply(response, { hasApiKey: true });
      if (route === "/api/tool-templates/audio-transcription") return reply(response, { tool: { modelGroups: [{ models: [{ id: "qwen3-asr-flash", acceptsFile: true, supportsVideo: true }] }] } });
      if (route === "/api/credits/pricing") return reply(response, { pricing: [] });
      if (route === "/api/collector/records") return reply(response, { records: [] });
      if (route === "/api/audio/transcriptions") { request.resume(); return reply(response, { run: { id: "asr-isolated", taskStatus: "completed", transcriptText: sentences.map(item => item.text).join(""), segments: sentences } }); }
      if (route === "/api/video-breakdown/records" && request.method === "GET") return reply(response, { records: [...records.values()], deletedRecordIds: [] });
      if (route === "/api/record-deletion-preview") return reply(response, { files: [], deletableCount: 0, retainedCount: 0, reclaimableBytes: 0, billingRetained: true });
      if (route === "/api/video-breakdown/records/interrupted-history" && request.method === "DELETE") { request.resume(); records.delete("interrupted-history"); return reply(response, { deleted: true }); }
      let body = null;
      if (request.method === "POST") { const parts = []; for await (const part of request) parts.push(part); body = JSON.parse(Buffer.concat(parts).toString()); }
      if (route.endsWith("/execution")) {
        if (expiredSaveLease) {
          expiredHeartbeats += 1;
          return reply(response, { error: "隔离测试：分析执行租约已过期", code: "BREAKDOWN_ANALYSIS_INTERRUPTED" }, 409);
        }
        return reply(response, { state: "active" });
      }
      if (route === "/api/video-breakdown/records/interrupted-restorable/restore-archive") {
        assert.deepEqual(body, { analysisRunId: "restored-run" }, "restore sends only the existing task identity, never a client report");
        restoreAttempts += 1;
        if (restoreAttempts === 1) return reply(response, { error: "隔离测试：原始证据暂未核验完整", code: "BREAKDOWN_ARCHIVE_RESTORE_EVIDENCE_UNAVAILABLE" }, 422);
        const previous = records.get("interrupted-restorable");
        const restored = { ...previous, analysisStatus: "ready", analysisStage: "ready", executionState: "inactive", analysisErrorCode: null, analysisErrorMessage: null,
          facts: { ...previous.facts, breakdownInsights: restoredReport }, segments: restoredSections, updatedAt: new Date().toISOString() };
        records.set(restored.id, restored); return reply(response, { record: restored });
      }
      if (route === "/api/video-breakdown/records" && request.method === "POST") {
        if (body.analysisStatus === "ready" && deleteDuringSave) return reply(response, { error: "隔离测试：记录已删除", code: "BREAKDOWN_RECORD_DELETED" }, 410);
        if (body.analysisStatus === "ready" && failSave) {
          failSave = false; expiredSaveLease = true;
          return reply(response, { error: "隔离测试：report.overview.contentMechanism 缺少有效列表", code: "BREAKDOWN_REPORT_INVALID" }, 422);
        }
        if (body.analysisStatus === "ready") expiredSaveLease = false;
        const record = { ...body, createdAt: records.get(body.id)?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUserId: "isolated", executionState: body.analysisStatus === "draft" ? "active" : "inactive" };
        records.set(record.id, record); return reply(response, { record });
      }
      if (route.startsWith("/api/video-breakdown/records/") && request.method === "GET") {
        if (holdRead) { readEntered?.(); await new Promise(resolve => { releaseRead = resolve; }); }
        return reply(response, { record: records.get(route.split("/").at(-1)) });
      }
      if (route === "/api/chat") {
        const stage = String(request.headers["idempotency-key"]).match(/:(visual|planning|context|synthesis|repair):\d+$/)?.[1];
        calls.push({ stage, key: request.headers["idempotency-key"], model: body.model });
        let result;
        if (stage === "visual") {
          result = { frames: body.attachments.map(item => ({ id: item.name.slice(0, -4), scene: "隔离生成的测试图案", subjects: [], actions: [], visibleText: [], visualPurpose: "观察颜色变化", uncertainties: ["静态帧不能证明动作过程"] })) };
          // Reproduce the user's failure: a single omitted visual field must
          // not discard all remaining video and transcript analysis.
          delete result.frames[0].subjects;
        }
        else if (stage === "planning") result = { sections: sentences.map((item, index) => ({ id: `section-${index + 1}`, title: ["提出差异问题", "比较具体方法", "结尾解释发生转折"][index], tag: "内容", startSentenceIndex: index + 1, endSentenceIndex: index + 1 })) };
        else if (stage === "context") {
          const sections = JSON.parse(body.prompt.split("本批板块：")[1].split("\n")[0]);
          result = { ...overall(sections), sectionAnalyses: sections.map(section => ({ sectionId: section.id, summary: `本段${section.title}，口播与画面证据分别记录，不能把静态帧当完整动作。`, purpose: "结合整片结构：承接前段的问题，在此提供比较信息，叙事转向原因解释，并为下一段建立前提。".repeat(30), transition: { fromPrevious: "承接差异问题", whyNow: "先比较再解释", pacing: "说明叙事转向，画面连续动作无法判断", toNext: "为原因说明提供前提" }, evidence: { sentenceIds: section.sentenceIds, shotIds: section.shotIds } })) };
          // Keep valid summaries, the full overview and other purposes. The
          // failed individual field stays absent even after bounded repair.
          delete result.sectionAnalyses[1].purpose;
        } else if (stage === "repair") result = structuredClone(lastModelResult);
        else { unexpected.push(`model ${stage}`); return reply(response, { error: "unsupported mock stage" }, 500); }
        lastModelResult = result;
        return reply(response, { response: { choices: [{ message: { content: JSON.stringify(result) } }] } });
      }
      unexpected.push(`${request.method} ${route}`); return reply(response, { error: "No real API permitted" }, 501);
    });
  } }], server: { host: "127.0.0.1", port: 0, hmr: false, watch: null } });
  await new Promise(resolve => vite.httpServer.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, userDataDir: path.join(scratch, "browser"), args: ["--no-sandbox", "--disable-background-networking"] });
  const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 1000 });
  page.on("pageerror", error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on("request", request => request.url().startsWith(origin) || /^(data:|blob:)/.test(request.url()) ? request.continue() : request.abort());
  await page.goto(origin + "/qa-completion", { waitUntil: "networkidle0" });
  assert.deepEqual(errors, [], "fixture must mount without runtime errors");
  await page.click(".breakdown-history-menu summary"); await page.click(".breakdown-history-menu nav button");
  await page.waitForFunction(() => document.querySelector(".breakdown-recovered-transcript")?.textContent.includes("不能丢失"));
  assert.match(await page.$eval(".breakdown-analysis-state", node => node.textContent), /拆解已中断/);
  await page.waitForFunction(() => !document.querySelector(".shot-delete-record")?.disabled);
  await page.click(".shot-delete-record");
  await page.waitForFunction(() => document.querySelector(".record-delete-preview")?.textContent.includes("没有可清理"));
  await page.click(".record-delete-confirm");
  await page.waitForFunction(() => !document.querySelector(".record-delete-dialog"));
  assert.equal(records.has("interrupted-history"), false, "explicit deletion of interrupted history works");
  assert.equal(calls.length, 0, "view, status refresh and deletion never invoke a model");
  await page.click(".breakdown-history-menu summary");
  await page.click(".breakdown-history-menu nav button");
  await page.waitForFunction(() => Array.from(document.querySelectorAll(".breakdown-save-retry")).some(button => button.textContent === "恢复已完成解析" && !button.disabled));
  await page.evaluate(() => Array.from(document.querySelectorAll(".breakdown-save-retry")).find(button => button.textContent === "恢复已完成解析").click());
  await page.waitForFunction(() => document.querySelector(".breakdown-analysis-stage")?.textContent.includes("原始证据暂未核验完整"));
  assert.ok(await page.$(".breakdown-recovered-transcript"), "failed archive restoration preserves the original saved transcript");
  assert.equal(await page.$(".breakdown-report-v2-display"), null, "an unverified proposal never replaces the failed archive");
  await page.evaluate(() => Array.from(document.querySelectorAll(".breakdown-save-retry")).find(button => button.textContent === "恢复已完成解析").click());
  await page.waitForSelector(".breakdown-report-v2-display");
  assert.equal(restoreAttempts, 2);
  assert.equal(calls.length, 0, "restoring and retrying an already-paid archive cannot call models or ASR");
  const restoredText = await page.$eval(".breakdown-report-v2-display", node => node.textContent);
  assert.match(restoredText, /原交换中已完成的具体分析/);
  await page.click(".breakdown-history-menu summary"); await page.click(".breakdown-history-menu nav button");
  assert.equal(await page.$eval(".breakdown-report-v2-display", node => node.textContent), restoredText, "restored completion and history use the same archive");
  assert.equal(calls.length, 0);
  await page.waitForSelector('.video-breakdown-workspace input[type="file"]');
  await (await page.$('.video-breakdown-workspace input[type="file"]')).uploadFile(videoPath);
  await page.waitForFunction(() => !document.querySelector(".breakdown-submit button")?.disabled);
  await page.evaluate(() => { window.originalBreakdownPlayer = document.querySelector(".breakdown-source-video"); });
  await page.click(".breakdown-submit button");
  await page.waitForSelector(".breakdown-save-retry", { timeout: 25000 });
  await page.waitForFunction(() => document.querySelector(".breakdown-analysis-state")?.textContent.includes("report.overview.contentMechanism 缺少有效列表"));
  assert.ok(expiredHeartbeats > 0, "expired execution heartbeat must not erase the completed pending report");
  assert.doesNotMatch(await page.$eval(".breakdown-analysis-state", node => node.textContent), /保存服务未返回拆解记录标识/);
  assert.equal(await page.$(".breakdown-report-v2-display"), null, "save failure cannot publish temporary report");
  const paidCallCount = calls.length;
  assert.ok(calls.some(item => item.stage === "planning"));
  assert.equal(new Set(calls.map(item => item.key)).size, calls.length, "supplemental frame batches use distinct keys");
  await page.click(".breakdown-save-retry");
  await page.waitForSelector(".breakdown-report-v2-display");
  assert.equal(calls.length, paidCallCount, "save-only retry makes no model calls");
  assert.equal(await page.evaluate(() => window.originalBreakdownPlayer === document.querySelector(".breakdown-source-video")), true, "completion keeps player mounted");
  const archived = [...records.values()].find(record => record.analysisStatus === "ready" && record.id !== "interrupted-restorable");
  assert.ok(archived, "usable partial analysis reaches a terminal archive rather than failed state");
  assert.equal(archived.facts.breakdownInsights.reportStatus, "partial");
  assert.equal(archived.facts.breakdownInsights.completeness.status, "partial");
  assert.ok(archived.facts.breakdownInsights.completeness.issues.length > 0, "missing fields remain explicitly recorded");
  assert.ok(!archived.facts.breakdownInsights.sectionAnalyses[1].purpose, "missing purpose is not filled from a default template");
  assert.match(await page.$eval(".breakdown-partial-notice", node => node.textContent), /部分内容未完整解析/);
  assert.ok(await page.$(".breakdown-missing-analysis"), "missing individual content gets a local placeholder");
  const completedText = await page.$eval(".breakdown-report-v2-display", node => node.textContent);
  assert.match(completedText, /开场提出差异问题/);
  assert.match(completedText, /结尾解释发生转折/);
  assert.match(completedText, /本段比较具体方法/);
  assert.match(completedText, /本项分析尚未完整返回，可补齐缺项/);
  assert.doesNotMatch(completedText, /此记录尚未完成分析|subjects字段不完整|完整分析未完成/);
  assert.equal(await page.$$eval(".breakdown-replication-list li", nodes => nodes[0].textContent.length), "保留提问与具体方法对比的联系。".repeat(90).length);
  await page.click(".breakdown-history-menu summary"); await page.click(".breakdown-history-menu nav button");
  assert.equal(await page.$eval(".breakdown-report-v2-display", node => node.textContent), completedText, "history and fresh completion are identical");
  assert.equal(calls.length, paidCallCount, "history never calls models");
  await page.screenshot({ path: "/private/tmp/breakdown-partial-desktop.png", fullPage: true });
  // An executing archive read cannot be silently abandoned by changing video.
  holdRead = true; const entered = new Promise(resolve => { readEntered = resolve; });
  await page.click(".breakdown-submit button"); await entered;
  assert.equal(await page.$eval(".shot-delete-record", node => node.disabled), true);
  await page.click(".breakdown-history-menu summary");
  assert.ok(await page.$$eval(".breakdown-history-menu nav button", nodes => nodes.every(node => node.disabled)));
  await page.click(".breakdown-history-menu summary");
  await (await page.$('.video-breakdown-workspace input[type="file"]')).uploadFile(videoPath);
  releaseRead();
  await page.waitForSelector(".breakdown-report-v2-display");
  assert.ok(await page.$(".breakdown-source-video"), "busy upload attempt leaves the original video attached");
  await (await page.$('.video-breakdown-workspace input[type="file"]')).uploadFile(videoPath);
  await page.waitForFunction(() => document.querySelector(".breakdown-empty")?.textContent.includes("视频已准备"));
  assert.equal(await page.$(".breakdown-report-v2-display"), null, "late read cannot publish after source selection");
  // A deletion during final save invalidates the run but must release the
  // saving spinner; it cannot leave a retry capable of resurrecting the row.
  holdRead = false; deleteDuringSave = true;
  await page.waitForFunction(() => !document.querySelector(".breakdown-submit button")?.disabled);
  await page.click(".breakdown-submit button");
  await page.waitForFunction(() => document.querySelector(".breakdown-analysis-error")?.textContent.includes("已被删除"));
  assert.equal(await page.$(".breakdown-report-v2-display"), null);
  assert.equal(await page.$(".breakdown-save-retry"), null);
  assert.equal(await page.$eval(".breakdown-submit button", node => node.disabled), false, "deleted save must not keep the new-task button stuck in saving state");
  await page.setViewport({ width: 720, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, "recovery controls fit narrow windows");
  assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
});
