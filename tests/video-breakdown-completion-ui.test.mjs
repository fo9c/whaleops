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
  let failSave = true, holdRead = false, deleteDuringSave = false, releaseRead, readEntered, lastModelResult;
  const reply = (response, value, status = 200) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(value)); };
  const evidenceOf = prompt => JSON.parse(prompt.split("完整证据：")[1].split("\n")[0]);
  const overall = sections => ({ overview: {
    coreKernel: "对比方法后解释差异，而不是文件名的预设结论", contentMechanism: ["用对比证据改变对效果的判断"],
    hook: "开场提出差异问题，为后续方法对比设置悬念", hookEvidence: [{ quote: sentences[0].text, sentenceIds: [sentences[0].id] }], hookEvidenceAbsenceReason: "",
    emotionStages: [{ label: "好奇", description: "差异问题促使观看后续对比", sectionIds: [sections[0].id] }], emotionAbsenceReason: "",
    conversionStages: [], conversionAbsenceReason: "没有行动或购买引导，不能推断转化机制",
  }, narrativeStages: sections.map(section => ({ label: section.title, description: "根据整片上下文推进下一段说明", sectionIds: [section.id] })),
  replication: { mustKeep: ["保留提问与具体方法对比的联系。".repeat(90)], replaceable: ["更换例子但不改变比较条件"], bonus: ["补充相同条件下的演示"], avoid: [] } });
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
      let body = null;
      if (request.method === "POST") { const parts = []; for await (const part of request) parts.push(part); body = JSON.parse(Buffer.concat(parts).toString()); }
      if (route === "/api/video-breakdown/records" && request.method === "POST") {
        if (body.analysisStatus === "ready" && deleteDuringSave) return reply(response, { error: "隔离测试：记录已删除", code: "BREAKDOWN_RECORD_DELETED" }, 410);
        if (body.analysisStatus === "ready" && failSave) { failSave = false; return reply(response, { error: "隔离测试：保存失败" }, 503); }
        const record = { ...body, createdAt: records.get(body.id)?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUserId: "isolated" };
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
  await page.waitForSelector('.video-breakdown-workspace input[type="file"]');
  await (await page.$('.video-breakdown-workspace input[type="file"]')).uploadFile(videoPath);
  await page.waitForFunction(() => !document.querySelector(".breakdown-submit button")?.disabled);
  await page.evaluate(() => { window.originalBreakdownPlayer = document.querySelector(".breakdown-source-video"); });
  await page.click(".breakdown-submit button");
  await page.waitForSelector(".breakdown-save-retry", { timeout: 25000 });
  assert.equal(await page.$(".breakdown-report-v2-display"), null, "save failure cannot publish temporary report");
  const paidCallCount = calls.length;
  assert.ok(calls.some(item => item.stage === "planning"));
  assert.equal(new Set(calls.map(item => item.key)).size, calls.length, "supplemental frame batches use distinct keys");
  await page.click(".breakdown-save-retry");
  await page.waitForSelector(".breakdown-report-v2-display");
  assert.equal(calls.length, paidCallCount, "save-only retry makes no model calls");
  assert.equal(await page.evaluate(() => window.originalBreakdownPlayer === document.querySelector(".breakdown-source-video")), true, "completion keeps player mounted");
  const archived = [...records.values()].find(record => record.analysisStatus === "ready");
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
  assert.match(completedText, /本项未解析到有效内容/);
  assert.doesNotMatch(completedText, /此记录尚未完成分析|subjects字段不完整|完整分析未完成/);
  assert.equal(await page.$$eval(".breakdown-replication-list li", nodes => nodes[0].textContent.length), "保留提问与具体方法对比的联系。".repeat(90).length);
  await page.click(".breakdown-history-menu summary"); await page.click(".breakdown-history-menu nav button");
  assert.equal(await page.$eval(".breakdown-report-v2-display", node => node.textContent), completedText, "history and fresh completion are identical");
  assert.equal(calls.length, paidCallCount, "history never calls models");
  await page.screenshot({ path: "/private/tmp/breakdown-partial-desktop.png", fullPage: true });
  // A delayed archive response must not overwrite a newly selected video.
  holdRead = true; const entered = new Promise(resolve => { readEntered = resolve; });
  await page.click(".breakdown-submit button"); await entered;
  await (await page.$('.video-breakdown-workspace input[type="file"]')).uploadFile(videoPath);
  releaseRead();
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
  assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
});
