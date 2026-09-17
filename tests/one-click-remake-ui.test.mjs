import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import react from "@vitejs/plugin-react";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";
import { enforceRemakeNoSubtitles, REMAKE_NO_SUBTITLES_PROMPT } from "../server/remake-prompt-policy.mjs";
import { turboShots } from "../src/remake-turbo.js";
import { replacementSignature, outputRatio } from "../src/one-click-remake.js";

// This is an explicitly isolated UI fixture. It never imports the application
// backend or opens its database. All API and model responses exist only in this
// test's memory; the browser still performs real video decoding and cut detection.
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const browserPath = [process.env.JINGYU_TEST_BROWSER,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
].filter(Boolean).find(candidate => fs.existsSync(candidate));
const transcript = "原片开场。原片产品介绍。原片行动号召。";
const spoken = ["原片开场。", "原片产品介绍。", "原片行动号召。"];
const basePrompt = "生成一条总时长 6秒、画幅比例 16:9 的仿制视频。\n【0秒–1秒】开场展示，口播：原片开场。\n画面与动作：产品居中，底部白色中文字幕“原片开场”。\n【1秒–3秒】产品演示，口播：原片产品介绍。\n【3秒–6秒】效果收束，口播：原片行动号召。";
const revisedPrompt = `${basePrompt.replace("原片产品介绍。", "银色保温杯让饮水更方便。")}\n叠加中文字幕“银色保温杯”。`;

function assertNoSubtitleDirections(prompt) {
  assert.doesNotMatch(prompt, /底部白色中文字幕|叠加中文字幕|同步添加中文字幕/);
  assert.equal(prompt.split(REMAKE_NO_SUBTITLES_PROMPT).length - 1, 1, "the explicit no-overlay rule is present exactly once");
}

async function bodyBytes(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function fixtureApi() {
  const projects = new Map(), media = new Map(), calls = [], unexpected = [];
  const state = { failVideoSubmit: false, failArchiveOnce: false, failProjectDeleteOnce: false };
  const run = { id: "fixture-video-run", taskId: "fixture-video-task", taskStatus: "RUNNING", videoUrl: "" };
  const middleware = async (request, response, next) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (!url.pathname.startsWith("/api/")) return next();
    const route = url.pathname, method = request.method;
    const bytes = await bodyBytes(request);
    const json = request.headers["content-type"]?.includes("application/json") && bytes.length ? JSON.parse(bytes.toString()) : null;
    calls.push({ route, method, json, headers: request.headers, byteLength: bytes.length });
    const send = (value, status = 200) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(value)); };
    if (route === "/api/auth/session") return send({ authenticated: true, user: { id: "fixture-user", name: "UI 测试", role: "admin", status: "admin" } });
    if (route === "/api/settings/provider") return send({ hasApiKey: true, defaultModel: "fixture-visual-model" });
    if (route === "/api/credits/pricing") return send({ pricing: [] });
    if (route === "/api/shot-timeline/records" && method === "GET") return send({ records: [] });
    if (route === "/api/one-click-remake/inspiration") return send({ inspiration: state.hideInspiration ? null : { id: "fixture-inspiration", title: "灵感测试案例", sourceUrl: "/api/inspiration-source.mp4", resultUrl: "/api/inspiration-result.mp4" } });
    if (route === "/api/tool-templates/audio-transcription") return send({ tool: { modelGroups: [{ models: [{ id: "fixture-asr", transport: "bailian-filetrans", supportsVideo: true }] }] } });
    if (route === "/api/audio/transcriptions") return send({ run: { id: "fixture-asr-run", taskStatus: "completed", transcriptText: transcript, segments: [
      { start: 0, end: 1, text: spoken[0] }, { start: 1, end: 3, text: spoken[1] }, { start: 3, end: 6, text: spoken[2] },
    ] } });
    if (route === "/api/shot-timeline/analyze") {
      if (state.analyzeBarrier) await state.analyzeBarrier;
      return send({ replicaPrompt: basePrompt, summary: "测试片的真实非等距三镜头", sections: json.shots.map((shot, i) => ({
      id: `section-${i + 1}`, title: ["开场", "演示", "收束"][i] || "镜头", start: shot.start, end: shot.end,
      shotIds: [shot.id], visual: "测试片实际提取的彩色画面", spokenText: shot.transcript,
      })), evidenceWarnings: [] });
    }
    if (route === "/api/one-click-remake/revise") return send({ prompt: revisedPrompt, sections: json.analysis.sections, changeSummary: ["替换目标产品", "调整主题和口播"], model: "fixture-visual-model", usage: { prompt_tokens: 64, completion_tokens: 32, total_tokens: 96 }, providerCallCount: 1, latencyMs: 20, requestId: "fixture-revision-request" });
    if (route === "/api/images/generate") {
      const id = `edited-${calls.filter(c => c.route === route).length}`;
      media.set(`/api/assets/${id}/media`, { type: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64") });
      return send({run:{id:`run-${id}`},assets:[{id}]});
    }
    if (/^\/api\/assets\/[^/]+\/archive$/.test(route)) {
      if (state.failArchiveOnce) { state.failArchiveOnce = false; return send({error:"fixture archive temporarily unavailable"}, 503); }
      return send({isLocal:true});
    }
    if (route === "/api/videos/tasks") {
      calls.at(-1).submissionStatuses = [...projects.values()].map(project => ({ id: project.id, status: project.status }));
      return state.failVideoSubmit ? send({ error: "Fixture: uncertain upstream submission response" }, 500) : send({ run });
    }
    if (route.startsWith("/api/video-runs/")) {
      if (route.endsWith('/refresh') && state.refreshBarrier) { state.refreshHeld = true; await state.refreshBarrier; }
      return send(state.completedRun || run);
    }
    if (route === "/api/long-video/projects" && method === "GET") return send({ projects: [...projects.values()] });
    if (route === "/api/long-video/projects" && method === "POST") { projects.set(json.id, json); return send({ project: json }, 201); }
    const upload = route.match(/^\/api\/long-video\/projects\/([^/]+)\/upload$/);
    if (upload) {
      const id = decodeURIComponent(upload[1]), project = projects.get(id);
      const role = decodeURIComponent(request.headers["x-long-video-role"] || "source");
      const mediaId = decodeURIComponent(request.headers["x-long-video-media-id"] || "source");
      const mediaPath = `/api/fixture-media/${id}/${mediaId}`;
      const item = { id: mediaId, name: decodeURIComponent(request.headers["x-upload-name"] || "fixture"), mimeType: request.headers["content-type"], size: bytes.length, mediaPath };
      media.set(mediaPath, { bytes, type: item.mimeType });
      if (role === "source") project.source = { ...project.source, ...item };
      else project.materials = [...project.materials.filter(value => value.id !== mediaId), item];
      projects.set(id, project);
      return send({ project, media: item });
    }
    const projectRoute = route.match(/^\/api\/long-video\/projects\/([^/]+)$/);
    if (projectRoute && method === "PUT") { projects.set(decodeURIComponent(projectRoute[1]), json); return send({ project: json }); }
    if (projectRoute && method === "DELETE") {
      if (state.failProjectDeleteOnce) { state.failProjectDeleteOnce = false; return send({ error: "Fixture: delete temporarily unavailable" }, 503); }
      projects.delete(decodeURIComponent(projectRoute[1])); return send({ deleted: true });
    }
    if (media.has(route) || /^\/api\/inspiration-(source|result)\.mp4$/.test(route)) {
      const value = media.get(route) || { type: "video/mp4", bytes: state.inspirationVideo };
      // Match the real archived-media endpoint: Chromium needs byte-range
      // responses to seek a URL-backed video, even for tiny fixture files.
      const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : value.bytes.length - 1, value.bytes.length - 1);
        if (start > end) { response.writeHead(416, { 'content-range': `bytes */${value.bytes.length}` }); return response.end(); }
        response.writeHead(206, { 'content-type':value.type, 'accept-ranges':'bytes', 'content-range':`bytes ${start}-${end}/${value.bytes.length}`, 'content-length':end-start+1 });
        return response.end(value.bytes.subarray(start,end+1));
      }
      response.writeHead(200, { "content-type": value.type, "content-length": value.bytes.length, 'accept-ranges':'bytes' });
      return response.end(value.bytes);
    }
    unexpected.push(`${method} ${route}`);
    return send({ error: "Unregistered UI fixture API; real backend calls are forbidden" }, 501);
  };
  return { middleware, projects, media, calls, unexpected, state };
}

async function clickText(page, text, scope = ".remake-workspace") {
  await page.waitForFunction((scope, text) => [...document.querySelectorAll(`${scope} button`)].some(button => button.textContent.includes(text) && !button.disabled), {}, scope, text);
  const buttons = await page.$$(`${scope} button`);
  for (const button of buttons) {
    if (await button.evaluate((node, value) => node.textContent.includes(value) && !node.disabled, text)) { await button.click(); return; }
    await button.dispose();
  }
  throw new Error(`Button not found: ${text}`);
}

async function inputText(page, label, value) {
  const selector = `[aria-label="${label}"]`;
  const input = await page.waitForSelector(selector);
  await input.focus();
  await input.evaluate(node => node.select());
  await page.keyboard.press("Backspace");
  await input.type(value);
  await page.keyboard.press("Tab");
}

async function waitStage(page, stage) {
  await page.waitForFunction(stage => document.querySelector('.remake-steps button[aria-current="step"]')?.textContent.includes(stage)
    && !document.querySelector(".remake-submit .rotating"), {}, stage);
}

async function assertDeleteAction(page, { disabled, expanded = false }) {
  const action = await page.$eval('[aria-label="删除同款记录"]', node => {
    const style = getComputedStyle(node);
    return {
      disabled: node.disabled, text: node.textContent.trim(),
      expanded: node.getAttribute('aria-expanded'), controls: node.getAttribute('aria-controls'),
      hasActionClass: node.classList.contains('remake-delete-action'),
      color: style.color, borderColor: style.borderTopColor,
      iconColor: getComputedStyle(node.querySelector('svg')).color,
    };
  });
  assert.equal(action.disabled, disabled);
  assert.equal(action.text, '删除记录', 'deletion is discoverable through visible text as well as its icon');
  assert.equal(action.expanded, String(expanded));
  assert.equal(action.controls, 'remake-delete-confirm');
  assert.equal(action.hasActionClass, true);
  assert.equal(action.iconColor, action.color, 'the trash icon follows the deletion action color');
  const [red, green, blue] = action.color.match(/\d+/g).map(Number);
  if (disabled) {
    assert.ok(Math.max(red, green, blue) - Math.min(red, green, blue) < 30, 'unavailable deletion uses a neutral gray state');
  } else {
    assert.ok(red > green + 30 && red > blue + 30, 'available deletion immediately shows red text and icon');
    const [borderRed, borderGreen, borderBlue] = action.borderColor.match(/\d+/g).map(Number);
    assert.ok(borderRed > borderGreen && borderRed > borderBlue, 'available deletion has a pale red border');
  }
}

async function snapshot(page, name) {
  if (!process.env.JINGYU_TEST_ARTIFACT_DIR) return;
  fs.mkdirSync(process.env.JINGYU_TEST_ARTIFACT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `${name}.png`), fullPage: true });
}

test("one-click remake real browser: decode first, revise only changes, generate and recover history", { skip: !browserPath, timeout: 120000 }, async context => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-remake-ui-"));
  let browser, vite, releaseAnalyze;
  context.after(async () => {
    releaseAnalyze?.();
    await browser?.close();
    await vite?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const videoFile = path.join(scratch, "fixture-three-unequal-shots.mp4");
  const productFile = path.join(scratch, "fixture-product.png");
  execFileSync(process.env.JINGYU_TEST_FFMPEG || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=160x90:r=24:d=1", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=24:d=2", "-f", "lavfi", "-i", "color=c=white:s=160x90:r=24:d=3", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]", "-map", "[out]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", videoFile]);
  fs.writeFileSync(productFile, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"));
  const fixture = fixtureApi();
  fixture.state.inspirationVideo = fs.readFileSync(videoFile);
  vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, "node_modules", ".vite"), plugins: [react(), { name: "isolated-remake-api", configureServer(server) { server.middlewares.use((req, res, next) => { fixture.middleware(req, res, next).catch(error => { res.statusCode = 500; res.end(JSON.stringify({ error: error.message })); }); }); } }], server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null }, logLevel: "error" });
  await new Promise((resolve, reject) => { vite.httpServer.once("error", reject); vite.httpServer.listen(0, "127.0.0.1", resolve); });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, userDataDir: path.join(scratch, "browser"), args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-component-update"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const errors = [], blocked = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = request.url();
    if (url.startsWith(origin) || /^(blob:|data:)/.test(url)) void request.continue();
    else { blocked.push(url); void request.abort(); }
  });
  await page.evaluateOnNewDocument(() => {
    sessionStorage.setItem("yingyan.workspace-session.fixture-user", JSON.stringify({ activeTool: "one-click-remake-turbo", dataMode: "resolver" }));
    // Capture only this isolated browser's copy action; never touch the user's clipboard.
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async value => { window.__fixtureCopiedPrompt = value; } } });
  });
  await page.goto(origin, { waitUntil: "networkidle0" });
  await page.waitForSelector(".remake-workspace");
  assert.equal(await page.$('[aria-label="长视频仿创"]'), null);
  assert.equal(await page.$('[aria-label="一键做同款 Turbo"]'), null,'old navigation is removed');
  assert.equal(await page.$$eval('[aria-label="一键做同款"]',nodes=>nodes.length),1,'one unified navigation entry');
  assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('yingyan.workspace-session.fixture-user')).activeTool),'one-click-remake','old Turbo session maps to the unified workspace');
  assert.equal(await page.$(".page-header"), null);
  assert.equal(await page.$$eval("button", nodes => nodes.some(node => node.textContent.trim() === "使用指南")), false);
  assert.equal(await page.$eval('.remake-create-column > .video-workspace-intro h2', node => node.textContent), '一键做同款');
  assert.equal(await page.$('.remake-input-title'), null, 'new source-upload step has no duplicate source heading');
  assert.deepEqual(await page.$$eval('.remake-input .recognition-pipeline-title', nodes => nodes.map(node => node.textContent)), ['本地处理', '文案识别', '画面分析与提示词整理']);
  assert.equal(await page.$eval('.remake-input [role="progressbar"]', node => node.getAttribute('aria-valuenow')), '0');
  assert.doesNotMatch(await page.$eval('.remake-input', node => node.textContent), /点击下方按钮后开始识别/);
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  assert.equal(await page.$eval('.remake-output h2', n => n.textContent), '灵感');
  await assertDeleteAction(page, { disabled: true });
  assert.equal(fixture.calls.filter(c => c.method !== 'GET').length, 0, 'opening inspiration makes no writes or paid calls');
  await clickText(page, '仅看成片');
  await page.click('[aria-label="一键做同款"]');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  assert.equal(fixture.projects.size, 0, 'repeated entry never creates a project');
  await snapshot(page, 'remake-inspiration-desktop');

  await (await page.$('.remake-input input[type="file"]')).uploadFile(videoFile);
  await page.waitForFunction(() => document.querySelector(".remake-input .source-video-preview video") && !document.querySelector(".remake-submit .remake-primary").disabled);
  await assertDeleteAction(page, { disabled: false });
  assert.equal(fixture.projects.size, 1);
  assert.equal([...fixture.projects.values()][0].workflowType,'one-click-remake-turbo','new creation always uses edited-frame workflow');
  assert.equal(fixture.calls.filter(call => /transcriptions$|analyze$|revise$|tasks$/.test(call.route)).length, 0, "upload must not invoke any analysis or generation");
  assert.equal(fixture.media.size, 1, "upload archives source only, without extracting frames");
  const draftBeforeInspiration = structuredClone([...fixture.projects.values()][0]);
  await page.click('[aria-label="一键做同款"]');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  assert.ok(await page.$('.remake-input .source-video-preview video'), 'entering inspiration preserves uploaded source');
  assert.deepEqual([...fixture.projects.values()][0], draftBeforeInspiration, 'inspiration is view-only');
  await assertDeleteAction(page, { disabled: true });
  await clickText(page, '同款记录');
  assert.equal(await page.$('.remake-history-menu button.active'), null, 'inspiration does not present the retained draft as a selected history record');
  await clickText(page, '同款记录');
  fixture.state.analyzeBarrier = new Promise(resolve => { releaseAnalyze = resolve; });
  await clickText(page, "识别并生成提示词");
  await page.waitForFunction(() => document.querySelector('.remake-input .shot-recognition-progress')?.dataset.status === 'running'
    && document.querySelector('.remake-input .recognition-pipeline-step[aria-current="step"] .recognition-pipeline-title')?.textContent === '正在分析与整理提示词'
    && Number(document.querySelector('.remake-input [role="progressbar"]')?.getAttribute('aria-valuenow')) > 0);
  await assertDeleteAction(page, { disabled: true });
  const liveEstimate = await page.$eval('.remake-input [role="progressbar"]', node => ({ value: Number(node.getAttribute('aria-valuenow')), label: node.getAttribute('aria-valuetext') }));
  assert.ok(liveEstimate.value < 100, 'recognition never reports completion while the model response is pending');
  assert.match(liveEstimate.label, /预计.*不代表实际完成比例/);
  await snapshot(page, 'remake-recognition-running');
  releaseAnalyze();
  fixture.state.analyzeBarrier = null;
  await page.waitForFunction(() => document.querySelector(".remake-prompt pre")?.textContent.includes("原片行动号召。"));
  await page.waitForFunction(() => document.querySelector('.remake-input [role="progressbar"]')?.getAttribute('aria-valuenow') === '100');
  assert.equal(await page.$eval('.remake-input .shot-recognition-progress', node => node.dataset.status), 'completed');
  const recognizedPrompt = await page.$eval(".remake-prompt pre", node => node.textContent);
  assert.equal(recognizedPrompt, enforceRemakeNoSubtitles(basePrompt));
  assertNoSubtitleDirections(recognizedPrompt);
  for (const line of spoken) assert.ok(recognizedPrompt.includes(line), "recognition retains original spoken copy");
  assert.match(recognizedPrompt, /产品居中/);
  await clickText(page, "复制", ".remake-prompt");
  assert.equal(await page.evaluate(() => window.__fixtureCopiedPrompt), recognizedPrompt, "copy uses the same sanitized recognition prompt shown on screen");
  const analyzedRecord = structuredClone([...fixture.projects.values()][0]);
  const callsBeforeAnalyzedRestore = fixture.calls.filter(call => call.method !== 'GET').length;
  await page.reload({ waitUntil: 'networkidle0' });
  await clickText(page, '同款记录');
  await clickText(page, 'fixture-three-unequal-shots.mp4', '.remake-history-menu');
  await assertDeleteAction(page, { disabled: false });
  await page.waitForFunction(() => document.querySelector('.remake-input [role="progressbar"]')?.getAttribute('aria-valuenow') === '100');
  assert.equal(await page.$eval('.remake-input .shot-recognition-progress', node => node.dataset.status), 'completed', 'restored editable analysis displays its saved completion, not a new animation');
  assert.deepEqual(fixture.projects.get(analyzedRecord.id), analyzedRecord, 'reading saved analysis does not rewrite the production record');
  assert.equal(fixture.calls.filter(call => call.method !== 'GET').length, callsBeforeAnalyzedRestore, 'restoring analysis never restarts recognition or issues a record write');
  await clickText(page, "下一步：选择替换内容");
  await waitStage(page, "替换内容");
  const visualCall = fixture.calls.find(call => call.route === "/api/shot-timeline/analyze");
  assert.ok(visualCall);
  assert.equal(visualCall.json.shots.length, 3, "actual browser cut detector must find the three unequal shots");
  assert.deepEqual(visualCall.json.shots.map(shot => [shot.start, shot.end]), [[0, 1], [1, 3], [3, 6]]);
  assert.deepEqual(visualCall.json.shots.map(shot => shot.transcript), spoken);
  assert.ok(visualCall.json.shots.every(shot => shot.frame.startsWith("data:image/jpeg;base64,") && shot.frame.length > 500));
  assert.equal(fixture.calls.filter(call => call.route === "/api/audio/transcriptions").length, 1);
  assert.equal(fixture.media.size, 4, "source plus real extracted frames are archived");

  await page.click('[aria-label="替换视频文案"]');
  assert.equal(await page.$eval('[aria-label="修改视频文案"]', node => node.value), transcript, "original transcript is prefilled");
  await clickText(page, "不替换，进入生成设置");
  await waitStage(page, "设置与生成");
  assert.equal(fixture.calls.filter(call => call.route.endsWith("/revise")).length, 0, "unchanged prefilled copy skips revision");
  const unchangedPrompt = await page.$eval('.remake-prompt pre', node => node.textContent);
  assertNoSubtitleDirections(unchangedPrompt);
  assert.ok(unchangedPrompt.includes(transcript), "skipping revision keeps original spoken copy");
  await clickText(page, "返回修改");
  await waitStage(page, "替换内容");
  await page.click('[aria-label="替换内容产品"]');
  await (await page.$('.remake-replacement-body input[type="file"]')).uploadFile(productFile);
  await page.waitForFunction(() => document.querySelector('img[alt="目标产品素材"]')?.complete && !document.querySelector(".remake-submit .remake-primary").disabled);
  await inputText(page, "产品描述", "银色保温杯，保持原片演示节奏");
  await inputText(page, "新的主题", "办公室健康饮水");
  await inputText(page, "产品名称", "鲸鱼保温杯");
  await inputText(page, "修改视频文案", "银色保温杯让饮水更方便。");
  await page.$eval(".remake-input-scroll", element => { element.scrollTop = 0; });
  await snapshot(page, "remake-step-2-desktop");
  await page.setViewport({ width: 820, height: 1100 });
  await snapshot(page, "remake-step-2-narrow");
  await page.setViewport({ width: 1440, height: 1000 });
  await clickText(page, "更新提示词并继续");
  await waitStage(page, "设置与生成");
  const revision = fixture.calls.filter(call => call.route.endsWith("/revise"));
  assert.equal(revision.length, 1);
  assert.equal(revision[0].json.prompt, enforceRemakeNoSubtitles(basePrompt));
  assert.equal(revision[0].json.transcript, transcript);
  assert.equal(revision[0].json.changes.product.description, "银色保温杯，保持原片演示节奏");
  assert.match(revision[0].json.changes.product.image.dataUrl, /^data:image\/png;base64,/);
  assert.deepEqual(revision[0].json.changes.copy, { enabled: true, topic: "办公室健康饮水", productName: "鲸鱼保温杯", text: "银色保温杯让饮水更方便。" });
  await clickText(page, "返回修改");
  await clickText(page, "更新提示词并继续");
  await waitStage(page, "设置与生成");
  assert.equal(fixture.calls.filter(call => call.route.endsWith("/revise")).length, 1, "same approved changes reuse revised prompt");

  await page.click('[aria-label="生成模型"]');
  await clickText(page, "Wan 3.0 Prime", ".remake-choice-menu");
  await page.click('[aria-label="视频画面比例"]');
  await clickText(page, "竖屏短视频", ".remake-choice-menu");
  await page.click('[aria-label="视频画质"]');
  await clickText(page, "高清输出", ".remake-choice-menu");
  await clickText(page, "固定", '[aria-label="视频时长方式"]');
  await page.click('[aria-label="视频时长"]');
  await page.keyboard.press("Home");
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await page.click('.remake-audio input[role="switch"]');
  const generatedPrompt = await page.$eval('.remake-prompt pre', node => node.textContent);
  assert.match(generatedPrompt, /12 秒/);
  assert.match(generatedPrompt, /9:16/);
  assert.match(generatedPrompt, /银色保温杯让饮水更方便/);
  assertNoSubtitleDirections(generatedPrompt);
  const reviewedPrompt = generatedPrompt;
  const finalPrompt = generatedPrompt;
  assert.equal(await page.$eval('.remake-submit .remake-primary',button=>button.disabled),true,'video cannot bypass target-frame editing');
  await clickText(page, "复制", ".remake-prompt");
  assert.equal(await page.evaluate(() => window.__fixtureCopiedPrompt), reviewedPrompt, "copied prompt matches the displayed prompt");
  const labelPositions = await page.$$eval(".remake-choice > button", buttons => buttons.map(button => button.querySelector("span:not(.aspect-ratio-glyph)").getBoundingClientRect().left));
  assert.ok(Math.max(...labelPositions) - Math.min(...labelPositions) <= 1, "ratio glyph and other output icons must use the same label alignment");
  await snapshot(page, "remake-step-3-desktop");
  for (const width of [1000, 900]) {
    await page.setViewport({ width, height: 1100 });
    await page.$eval(".main-shell", element => { element.scrollTop = 0; });
    await snapshot(page, `remake-step-3-${width === 900 ? "narrow" : "1000px"}`);
    const layout = await page.$eval(".remake-output", element => ({ right: element.getBoundingClientRect().right, overflow: getComputedStyle(document.querySelector(".main-shell")).overflowY }));
    context.diagnostic(`${width} px viewport: output right edge ${layout.right.toFixed(1)} px`);
    assert.ok(layout.right <= width, "narrow workspace must keep output and record actions inside the viewport");
    if (width === 900) assert.equal(layout.overflow, "auto", "stacked workspace must scroll to both panels");
  }
  await page.setViewport({ width: 1440, height: 1000 });
  await clickText(page, "生成目标图");
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(n=>n.textContent.includes('确认产品正确且无字幕')&&!n.disabled));
  assert.equal(fixture.calls.filter(c=>c.route==='/api/images/generate').length,3);
  assert.equal(await page.$eval('.remake-submit .remake-primary',n=>n.disabled),true,'editing alone must not skip approval');
  await clickText(page, "确认产品正确且无字幕");
  await clickText(page, "确认并生成视频");
  await page.waitForFunction(() => document.querySelector(".remake-result-video")?.textContent.includes("视频正在生成"));
  await page.waitForFunction(() => document.querySelector(".remake-review-footer")?.textContent.includes("生成中"));
  const task = fixture.calls.find(call => call.route === "/api/videos/tasks");
  assert.equal(task.json.prompt, reviewedPrompt, "actual video submission matches the visible and copied reviewed prompt");
  assertNoSubtitleDirections(task.json.prompt);
  assert.equal(task.json.model, "wan3.0-video-prime");
  assert.equal(task.json.ratio, "9:16");
  assert.equal(task.json.resolution, "1080P");
  assert.equal(task.json.duration, "12");
  assert.equal(task.json.audio, false);
  assert.equal(task.json.media.length, 3);
  assert.ok(task.json.media.every(item => item.type === "reference_image"), "source video is analyzed rather than resubmitted as a duration-limiting video reference");
  assert.ok(task.json.media.every(item=>item.name.startsWith("目标分镜")),"new video uses only edited images, never raw screenshots or separate product photo");
  assert.equal(task.submissionStatuses[0].status, "submitting", "a durable submitting marker must exist before the billable request");
  assert.equal([...fixture.projects.values()][0].submittedPrompt, finalPrompt);

  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector(".remake-workspace");
  assert.equal(await page.$(".remake-result-video"), null, "history does not automatically select a record");
  await clickText(page, "同款记录");
  await clickText(page, "fixture-three-unequal-shots.mp4", ".remake-history-menu");
  await page.waitForFunction(() => document.querySelector(".remake-result-video")?.textContent.includes("视频正在生成"));
  assert.equal(await page.$eval(".remake-result-video pre", node => node.textContent), finalPrompt);
  assert.equal(fixture.calls.filter(call => call.route === "/api/videos/tasks").length, 1, "restoring history never re-submits generation");

  // A second, explicitly seeded fixture checks an uncertain provider response.
  // Its media remain inside the same in-memory test archive, never user data.
  const uncertain = structuredClone([...fixture.projects.values()][0]);
  Object.assign(uncertain, { id: "fixture-uncertain", title: "fixture-uncertain-submit", status: "ready", stage: 3, videoRunId: "", videoTaskId: "", videoUrl: "", errorMessage: "", submissionStartedAt: "", generations: [] });
  fixture.projects.set(uncertain.id, uncertain);
  fixture.state.failVideoSubmit = true;
  await page.reload({ waitUntil: "networkidle0" });
  await clickText(page, "同款记录");
  await clickText(page, "fixture-uncertain-submit", ".remake-history-menu");
  await waitStage(page, "设置与生成");
  await clickText(page, "确认并生成视频");
  await page.waitForFunction(() => document.querySelector(".remake-result-video h3")?.textContent === "提交状态待确认");
  assert.equal(fixture.projects.get(uncertain.id).status, "submitting");
  assert.equal(await page.$(".remake-submit .remake-primary"), null,"submitted history has no resubmit action");
  assert.equal(fixture.calls.filter(call => call.route === "/api/videos/tasks").length, 2);
  await page.reload({ waitUntil: "networkidle0" });
  await clickText(page, "同款记录");
  await clickText(page, "fixture-uncertain-submit", ".remake-history-menu");
  await page.waitForFunction(() => document.querySelector(".remake-result-video h3")?.textContent === "提交状态待确认");
  assert.equal(await page.$(".remake-submit .remake-primary"), null,"submitted history has no resubmit action");
  assert.equal(await page.$(".remake-submit .remake-secondary"), null);
  assert.equal(fixture.projects.get(uncertain.id).status, "submitting");
  assert.equal(fixture.calls.filter(call => call.route === "/api/videos/tasks").length, 2, "an uncertain response and reload never enable a duplicate paid submission");
  assert.equal(await page.$$eval(".remake-result-video button", buttons => buttons.some(button => button.textContent.includes("查看视频模型调用"))), true);
  await assertDeleteAction(page, { disabled: false });
  const deletesBeforeConfirmation = fixture.calls.filter(call => call.method === 'DELETE').length;
  await page.click('[aria-label="删除同款记录"]');
  await page.waitForSelector('.remake-delete-confirm');
  await assertDeleteAction(page, { disabled: false, expanded: true });
  assert.equal(fixture.calls.filter(call => call.method === 'DELETE').length, deletesBeforeConfirmation, 'opening the confirmation never deletes a record');
  await clickText(page, '同款记录');
  await clickText(page, 'fixture-three-unequal-shots.mp4', '.remake-history-menu');
  await page.waitForFunction(() => !document.querySelector('.remake-delete-confirm'));
  await assertDeleteAction(page, { disabled: false });
  assert.equal(fixture.calls.filter(call => call.method === 'DELETE').length, deletesBeforeConfirmation, 'switching records dismisses the old confirmation without deleting either record');
  await page.click('[aria-label="删除同款记录"]');
  await clickText(page, '确认删除', '.remake-delete-confirm');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  await assertDeleteAction(page, { disabled: true });
  await clickText(page, '同款记录');
  await clickText(page, 'fixture-uncertain-submit', '.remake-history-menu');
  await page.waitForSelector('.remake-result-video');
  await page.click('[aria-label="删除同款记录"]');
  await clickText(page, '确认删除', '.remake-delete-confirm');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  await assertDeleteAction(page, { disabled: true });
  assert.equal(fixture.projects.size, 0);
  // Upgrading stored edited-frame drafts preserves prior images and remains explicit.
  const turbo = structuredClone(uncertain);
  Object.assign(turbo, {id:"fixture-turbo", workflowType:"one-click-remake-turbo", title:"Turbo test", status:"ready", promptOverride:null});
  // Existing approved pictures from the old policy must stay visible but cannot
  // bypass a new edit/review or silently trigger a paid regeneration on load.
  turbo.revision.sections[0].visual = "先托举产品，随后放入杯架，最后从后排拍摄广角全景。";
  turbo.turbo = { approved:true, signature:JSON.stringify([replacementSignature(turbo), turbo.finalPrompt, turbo.promptOverride, outputRatio(turbo), turboShots(turbo), 'turbo-v1']), frames:turboShots(turbo).map(s => ({id:s.id,status:'completed',mediaId:`legacy-${s.id}`})) };
  for (const shot of turboShots(turbo)) turbo.materials.push({id:`legacy-${shot.id}`,mediaPath:shot.frame.mediaPath,name:'旧目标图.jpg'});
  fixture.projects.set(turbo.id, turbo);
  fixture.state.failVideoSubmit = false;
  fixture.state.failArchiveOnce = true;
  await page.reload({waitUntil:"networkidle0"});
  const imagesBeforeUpgrade = fixture.calls.filter(c=>c.route==='/api/images/generate').length;
  const turboScope = '[aria-label="一键做同款工作区"]';
  await clickText(page, "同款记录", turboScope);
  await clickText(page, "Turbo test", `${turboScope} .remake-history-menu`);
  assert.equal(await page.$eval(`${turboScope} .remake-submit .remake-primary`, n => n.disabled), true);
  assert.match(await page.$eval(`${turboScope} .turbo-review`, n => n.textContent), /旧版或设置变更前/);
  assert.equal(await page.$$eval(`${turboScope} img[alt="编辑后的目标分镜"]`, n => n.length),3);
  assert.equal(fixture.calls.filter(c => c.route === '/api/images/generate').length,imagesBeforeUpgrade);
  await clickText(page, "生成目标图", turboScope);
  await page.waitForFunction(() => document.querySelector('[aria-label="一键做同款工作区"] .remake-error')?.textContent.includes("archive"));
  assert.equal(fixture.calls.filter(c => c.route === "/api/images/generate").length, imagesBeforeUpgrade+1);
  await clickText(page, "生成目标图", turboScope);
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="一键做同款工作区"] button')].some(n => n.textContent.includes("确认产品正确且无字幕") && !n.disabled));
  assert.equal(fixture.calls.filter(c => c.route === "/api/images/generate").length, imagesBeforeUpgrade+3, "archive retry reuses already paid image");
  assert.equal(await page.$eval(`${turboScope} .remake-submit .remake-primary`, n => n.disabled), true, "all images alone must not bypass human approval");
  const imageCalls = fixture.calls.filter(c => c.route === "/api/images/generate").slice(imagesBeforeUpgrade);
  assert.ok(imageCalls.every(c => c.json.images.length === 2 && c.json.size === "512*896"));
  for (const call of imageCalls) {
    assert.equal(call.json.n,1);
    assert.equal(call.json.promptExtend,false);
    assert.match(call.json.prompt,/同一时刻、同一机位/);
    assert.doesNotMatch(call.json.prompt,/先托举产品|后排拍摄|原片行动号召|目标画面：/);
    assert.match(call.json.negativePrompt,/拼图/);
  }
  const beforeRetry = structuredClone(fixture.projects.get(turbo.id).turbo.frames);
  page.once('dialog', dialog => dialog.accept());
  await clickText(page,"重新编辑此图（计费）",turboScope);
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="一键做同款工作区"] button')].some(n => n.textContent.includes("确认产品正确且无字幕") && !n.disabled));
  assert.equal(fixture.calls.filter(c => c.route === '/api/images/generate').length,imagesBeforeUpgrade+4,'single-image retry makes only one additional paid request');
  const afterRetry = fixture.projects.get(turbo.id).turbo.frames;
  assert.notEqual(afterRetry[0].mediaId,beforeRetry[0].mediaId);
  assert.deepEqual(afterRetry.slice(1),beforeRetry.slice(1));
  await page.$eval(`${turboScope} .remake-result-scroll`, n => { n.scrollTop = n.scrollHeight; });
  await page.$eval(`${turboScope} .turbo-review-footer`, n => n.scrollIntoView({block:'center'}));
  await snapshot(page, "remake-turbo-review");
  await clickText(page, "确认产品正确且无字幕", turboScope);
  let releaseRefresh;
  fixture.state.refreshBarrier = new Promise(resolve => { releaseRefresh = resolve; });
  await clickText(page, "确认并生成视频", turboScope);
  await page.waitForFunction(() => document.querySelector('[aria-label="一键做同款工作区"] .remake-result-video')?.textContent.includes("视频正在生成"));
  const turboTask = fixture.calls.filter(c => c.route === "/api/videos/tasks").at(-1);
  assert.equal(turboTask.json.media.length, 3);
  assert.ok(turboTask.json.media.every(m => m.name.startsWith("目标分镜") && m.url.startsWith("data:image/png")));
  assert.doesNotMatch(turboTask.json.prompt, /图1是本次目标产品的唯一外观参考|人工确认/);
  assertNoSubtitleDirections(turboTask.json.prompt);

  // Real browser video transport, with two different durations. No provider call.
  const resultFile = path.join(scratch,'fixture-result.mp4');
  execFileSync(process.env.JINGYU_TEST_FFMPEG || 'ffmpeg', ['-hide_banner','-loglevel','error','-stream_loop','-1','-i',videoFile,'-t','8','-c','copy',resultFile]);
  fixture.media.set('/api/fixture-result.mp4', {type:'video/mp4',bytes:fs.readFileSync(resultFile)});
  fixture.state.completedRun = {id:'fixture-video-run',taskStatus:'SUCCEEDED',videoUrl:'https://expired.example/video',archivedVideoUrl:'/api/fixture-result.mp4'};
  await clickText(page, '灵感', '.remake-header-actions');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  assert.equal(fixture.state.refreshHeld, true);
  fixture.state.refreshBarrier = null; releaseRefresh();
  await page.waitForFunction(() => document.querySelector('.remake-review-footer')?.textContent.includes('已完成'));
  assert.equal(fixture.projects.get(turbo.id).status, 'completed');
  assert.ok(await page.$('.remake-inspiration .remake-compare-stage'), 'background completion never steals inspiration');
  fixture.projects.set('legacy-turbo-fixture', {id:'legacy-turbo-fixture',workflowType:'one-click-remake-turbo',title:'历史缺失素材',status:'completed',videoUrl:'/api/fixture-result.mp4',keyframeIds:['lost-frame'],materials:[],turbo:{frames:[{id:'lost-frame',mediaId:'missing-edit',status:'completed'}]}});
  await page.reload({waitUntil:'networkidle0'});
  await page.click('[aria-label="一键做同款"]');
  await clickText(page,'同款记录',turboScope);
  await clickText(page,'Turbo test',`${turboScope} .remake-history-menu`);
  await page.waitForSelector(`${turboScope} .remake-video-review`);

  // History navigation only changes the view, never the stored production state
  // or a paid step. Preview old edited images even after generation is complete.
  const savedRecord = structuredClone(fixture.projects.get(turbo.id));
  const writesBeforeReview = fixture.calls.filter(c => c.method !== 'GET').length;
  for (const step of ['识别原片','替换内容']) {
    await clickText(page,step,`${turboScope} .remake-steps`);
    assert.equal(await page.$$eval(`${turboScope} input, ${turboScope} textarea`,nodes=>nodes.length),0);
    assert.equal(await page.$$eval(`${turboScope} button`,nodes=>nodes.some(n=>/重新识别|重新上传|重新编辑|返回修改|确认并生成|生成目标图/.test(n.textContent))),false);
    assert.match(await page.$eval(`${turboScope} .video-workspace-intro`,n=>n.textContent),/只读查看/);
    assert.equal(await page.$(`${turboScope} .shot-recognition-progress`), null, 'saved read-only steps do not simulate a new recognition task');
  }
  assert.equal(await page.$$eval(`${turboScope} img[alt^="历史目标分镜"]`,nodes=>nodes.length),3);
  await page.click(`${turboScope} [aria-label="放大历史目标分镜 1"]`);
  await page.waitForSelector(`${turboScope} .turbo-lightbox img`);
  await page.keyboard.press('Escape');
  assert.equal(await page.$(`${turboScope} .turbo-lightbox`),null);
  await snapshot(page,'remake-turbo-saved-storyboards');
  await clickText(page,'识别原片',`${turboScope} .remake-steps`);
  assert.equal(await page.$$eval(`${turboScope} .remake-saved-keyframes figure`,nodes=>nodes.length),3);
  await snapshot(page,'remake-turbo-saved-recognition');
  await clickText(page,'设置与生成',`${turboScope} .remake-steps`);
  await page.waitForSelector(`${turboScope} .remake-video-review`);
  assert.equal(fixture.calls.filter(c=>c.method!=='GET').length,writesBeforeReview,'viewing each step makes no write or paid API request');
  assert.deepEqual(fixture.projects.get(turbo.id),savedRecord,'stage, status, settings and timestamps stay unchanged');

  await clickText(page,'原片对比',turboScope);
  // The workspace's later `font: inherit` reset must not enlarge the review
  // controls or reintroduce a native browser slider.
  const reviewStyles = await page.$eval(`${turboScope} .remake-video-review`, review => {
    const controls = [...review.querySelectorAll('.remake-result-view button, .remake-compare-transport button, .remake-compare-audio select')];
    const sliderStyle = getComputedStyle(review.querySelector('.remake-compare-progress'));
    return {
      family: getComputedStyle(document.body).fontFamily,
      controls: controls.map(node => {
        const style = getComputedStyle(node);
        return { font: style.fontFamily, size: style.fontSize, weight: style.fontWeight, height: node.getBoundingClientRect().height, toggle: !!node.closest('.remake-result-view') };
      }),
      slider: { appearance: sliderStyle.appearance, border: sliderStyle.borderTopWidth, height: sliderStyle.height },
    };
  });
  assert.equal(reviewStyles.controls.length,5);
  for (const control of reviewStyles.controls) {
    assert.equal(control.font,reviewStyles.family,'review controls use the same system font as the shell');
    assert.equal(control.size,'13px');
    assert.equal(control.weight,'600');
    assert.equal(control.height,control.toggle ? 30 : 34);
  }
  assert.deepEqual(reviewStyles.slider,{appearance:'none',border:'0px',height:'20px'});
  await clickText(page,'同步播放',turboScope);
  await page.waitForFunction(() => [...document.querySelectorAll('.remake-compare-stage video')].every(v=>!v.paused && v.currentTime > .4));
  const playback = await page.$$eval('.remake-compare-stage video', videos=>videos.map(v=>({time:v.currentTime,muted:v.muted,fit:getComputedStyle(v).objectFit})));
  assert.ok(Math.abs(playback[0].time-playback[1].time)<.3);
  assert.deepEqual(playback.map(v=>v.muted),[true,false]);
  assert.ok(playback.every(v=>v.fit==='contain'));
  await clickText(page,'同步暂停',turboScope);
  assert.equal(await page.$$eval('.remake-compare-stage video',vs=>vs.every(v=>v.paused)),true);
  await page.select('[aria-label="对比音频来源"]','source');
  assert.deepEqual(await page.$$eval('.remake-compare-stage video',vs=>vs.map(v=>v.muted)),[false,true]);
  const slider = await page.$('[aria-label="同步播放进度"]');
  assert.equal(await slider.evaluate(n=>Number(n.max)),6, 'shared timeline ends with the shorter input');
  await slider.focus(); await page.keyboard.press('Home');
  for(let i=0;i<20;i++) await page.keyboard.press('ArrowRight');
  assert.equal(await slider.evaluate(n => document.activeElement === n), true, 'seeking must not disable the slider and steal focus');
  await page.waitForFunction(()=>[...document.querySelectorAll('.remake-compare-stage video')].every(v=>Math.abs(v.currentTime-2)<.15));
  assert.ok(Math.abs(await slider.evaluate(n=>parseFloat(n.style.getPropertyValue('--playback-progress'))) - 100 / 3) < .1,'the blue progress track follows synchronized seeking');
  await snapshot(page,'remake-turbo-video-comparison');
  await clickText(page,'同步播放',turboScope);
  await page.click('[aria-label="视频提示词拆解"]');
  await page.waitForFunction(()=>[...document.querySelectorAll('.remake-compare-stage video')].every(v=>v.paused));
  await page.click('[aria-label="一键做同款"]');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  await page.setViewport({width:820,height:1100});
  await page.$eval('.remake-video-review', n => n.scrollIntoView({block:'start'}));
  await snapshot(page,'remake-turbo-video-comparison-narrow');
  assert.ok(await page.$eval('.remake-video-review',n=>n.getBoundingClientRect().right<=innerWidth));
  assert.ok(await page.$eval('.remake-video-review',review=>[...review.querySelectorAll('button, select, input, output')].every(node=>{
    const bounds=node.getBoundingClientRect(),parent=review.getBoundingClientRect();
    return bounds.left>=parent.left && bounds.right<=parent.right;
  })),'comparison controls remain inside their card on narrow screens');
  await clickText(page,'仅看成片',turboScope);
  assert.equal(await page.$('.remake-compare-stage'),null);
  await clickText(page,'替换内容',`${turboScope} .remake-steps`);
  await clickText(page,'同款记录',turboScope);
  await clickText(page,'历史缺失素材',`${turboScope} .remake-history-menu`);
  assert.match(await page.$eval(`${turboScope} .remake-steps [aria-current="step"]`,n=>n.textContent),/设置与生成/,'record changes reset the transient review step');
  await clickText(page,'替换内容',`${turboScope} .remake-steps`);
  assert.match(await page.$eval(`${turboScope} .remake-saved-process`,n=>n.textContent),/目标图归档缺失/);
  assert.equal(await page.$eval(`${turboScope} [aria-label="放大历史目标分镜 1"]`,n=>n.disabled),true);
  await clickText(page,'同款记录',turboScope);
  await clickText(page,'Turbo test',`${turboScope} .remake-history-menu`);
  assert.match(await page.$eval(`${turboScope} .remake-steps [aria-current="step"]`,n=>n.textContent),/设置与生成/);
  assert.equal(fixture.calls.filter(c=>c.method!=='GET').length,writesBeforeReview);
  assert.deepEqual(fixture.projects.get(turbo.id),savedRecord);
  // Original records appear beside edited-frame records without a data rewrite.
  // Reviewing all steps preserves original inputs, submitted prompt and task ID.
  const original = structuredClone(savedRecord);
  Object.assign(original,{id:'original-completed',workflowType:'one-click-remake',title:'原版已完成记录',submittedPrompt:'当时实际提交的原版提示词',turbo:undefined});
  const originalDraft = {...structuredClone(original),id:'original-draft',title:'原版未提交草稿',status:'ready',videoRunId:'',videoTaskId:'',videoUrl:'',submissionStartedAt:''};
  fixture.projects.set(original.id,original);
  fixture.projects.set(originalDraft.id,originalDraft);
  const recordsBeforeMerge = structuredClone([...fixture.projects.values()]);
  const writesBeforeMerge = fixture.calls.filter(c=>c.method!=='GET').length;
  await page.reload({waitUntil:'networkidle0'});
  await clickText(page,'同款记录',turboScope);
  assert.equal(await page.$$eval('.remake-history-menu button',nodes=>nodes.length),fixture.projects.size+1,'both history types are shown once plus the new-creation action');
  await clickText(page,original.title,'.remake-history-menu');
  await page.waitForSelector('.remake-video-review');
  assert.equal(await page.$eval('.remake-result-video pre',node=>node.textContent),original.submittedPrompt);
  await clickText(page,'原片对比',turboScope);
  await page.waitForFunction(()=>[...document.querySelectorAll('.remake-compare-stage video')].every(video=>video.readyState>=2));
  await clickText(page,'识别原片','.remake-steps');
  assert.equal(await page.$$eval('.remake-saved-keyframes figure',nodes=>nodes.length),3);
  await clickText(page,'替换内容','.remake-steps');
  assert.match(await page.$eval('.remake-saved-process',node=>node.textContent),/原版记录直接使用原片截图/);
  assert.equal(await page.$('img[alt^="历史目标分镜"]'),null,'missing intermediate edits are not fabricated');
  assert.equal(await page.$('.remake-submit .remake-primary'),null,'old workflow cannot be resumed');
  await clickText(page,'同款记录',turboScope);
  await clickText(page,originalDraft.title,'.remake-history-menu');
  assert.match(await page.$eval('.remake-result-video',node=>node.textContent),/这条记录尚未生成视频/);
  await clickText(page,'替换内容','.remake-steps');
  assert.equal(await page.$('.remake-submit .remake-primary'),null);
  assert.equal(fixture.calls.filter(c=>c.method!=='GET').length,writesBeforeMerge,'merging and reviewing records is read-only');
  assert.deepEqual([...fixture.projects.values()],recordsBeforeMerge);
  await page.click('[aria-label="删除同款记录"]');
  await clickText(page,'确认删除','.remake-delete-confirm');
  await page.waitForSelector('.remake-upload');
  assert.equal(fixture.projects.has(originalDraft.id),false,'only explicit deletion removes a record');
  assert.deepEqual(fixture.projects.get(original.id),original);
  assert.deepEqual(fixture.projects.get(turbo.id),savedRecord);

  // Administrator can inspect both original and Turbo records owned by a
  // different member, including unfinished drafts. This must never save or
  // resubmit the record, nor POST provider refreshes while merely reading it.
  for (const [workflowType, label] of [["one-click-remake", "一键做同款"], ["one-click-remake-turbo", "一键做同款"]]) {
    const foreign = structuredClone(savedRecord);
    Object.assign(foreign, { id: `foreign-${workflowType}`, workflowType, title: `成员历史-${workflowType}`, ownerUserId: "member-other", ownerDisplayName: "成员乙", viewerReadOnly: true, status: "generating" });
    fixture.projects.set(foreign.id, foreign);
    const before = fixture.calls.filter(c => c.method !== "GET").length;
    await page.reload({ waitUntil: "networkidle0" });
    await page.click(`[aria-label="${label}"]`);
    const scope = '[aria-label="一键做同款工作区"]';
    await clickText(page, "同款记录", scope);
    await clickText(page, foreign.title, `${scope} .remake-history-menu`);
    await assertDeleteAction(page, { disabled: true });
    for (const step of ["识别原片", "替换内容", "设置与生成"]) {
      await clickText(page, step, `${scope} .remake-steps`);
      assert.equal(await page.$$eval(`${scope} input, ${scope} textarea`, nodes => nodes.length), 0);
      assert.match(await page.$eval(`${scope} .video-workspace-intro`, n => n.textContent), /只读查看/);
      assert.equal(await page.$(`${scope} .shot-recognition-progress`), null);
    }
    assert.equal(fixture.calls.filter(c => c.method !== "GET").length, before);
    assert.deepEqual(fixture.projects.get(foreign.id), foreign);
  }

  // Read-only history and explicit deletion are separate capabilities. These
  // records match the two legacy-account drafts reported in the UI, plus a
  // submitted edited-frame record. Every deletion stays in this fixture map.
  const deletedForeignIds = [];
  for (const [id, workflowType, status, title] of [
    ["foreign-delete-review", "one-click-remake", "review", "案例1.mp4 · 旧账号待修改"],
    ["foreign-delete-ready", "one-click-remake", "ready", "9月12日 (1).mp4 · 旧账号待生成"],
    ["foreign-delete-turbo", "one-click-remake-turbo", "completed", "成员目标分镜版历史"],
  ]) {
    const foreign = structuredClone(savedRecord);
    Object.assign(foreign, {
      id, workflowType, status, title, ownerUserId: "legacy-member-7af2c375",
      ownerDisplayName: "历史账号 7af2c375", viewerReadOnly: true, viewerCanDelete: true,
    });
    if (workflowType === "one-click-remake") Object.assign(foreign, {
      stage: status === "review" ? 2 : 3, turbo: undefined, videoRunId: "", videoTaskId: "",
      videoUrl: "", submissionStartedAt: "", submittedPrompt: "", generations: [],
    });
    fixture.projects.set(id, foreign);
    const writesBeforeDelete = fixture.calls.filter(c => c.method !== "GET").length;
    await page.reload({ waitUntil: "networkidle0" });
    await assertDeleteAction(page, { disabled: true });
    await clickText(page, "同款记录", turboScope);
    await clickText(page, title, `${turboScope} .remake-history-menu`);
    await assertDeleteAction(page, { disabled: false });
    if (status === "review") await snapshot(page, 'remake-delete-selected-record');
    await clickText(page, "同款记录", turboScope);
    assert.ok((await page.$eval('.remake-history-menu button.active', node => node.textContent)).includes(title), 'history marks the selected work record');
    await clickText(page, "同款记录", turboScope);
    for (const step of ["识别原片", "替换内容", "设置与生成"]) {
      await clickText(page, step, `${turboScope} .remake-steps`);
      assert.equal(await page.$$eval(`${turboScope} input, ${turboScope} textarea`, nodes => nodes.length), 0,
        "delete permission never grants editing or billable continuation");
      assert.match(await page.$eval(`${turboScope} .video-workspace-intro`, n => n.textContent), /只读查看/);
      assert.equal(await page.$(`${turboScope} .shot-recognition-progress`), null);
    }
    assert.equal(fixture.calls.filter(c => c.method !== "GET").length, writesBeforeDelete);
    await page.click('[aria-label="删除同款记录"]');
    await page.waitForSelector('.remake-delete-confirm');
    await assertDeleteAction(page, { disabled: false, expanded: true });
    if (status === "review") await snapshot(page, 'remake-delete-confirmation');
    assert.equal(fixture.calls.filter(c => c.method !== "GET").length, writesBeforeDelete, 'opening confirmation performs no deletion or production write');
    const confirmation = await page.$eval('.remake-delete-confirm', n => n.textContent);
    assert.ok(confirmation.includes(title), "confirmation names the exact record");
    assert.ok(confirmation.includes(foreign.ownerDisplayName), "confirmation names the original owner");
    await clickText(page, "取消", ".remake-delete-confirm");
    assert.equal(await page.$('.remake-delete-confirm'), null);
    await assertDeleteAction(page, { disabled: false });
    assert.deepEqual(fixture.projects.get(id), foreign, "cancel leaves the complete record unchanged");
    assert.equal(fixture.calls.filter(c => c.method !== "GET").length, writesBeforeDelete,
      "cancel never dispatches deletion or a project write");

    await page.click('[aria-label="删除同款记录"]');
    if (status === "review") {
      fixture.state.failProjectDeleteOnce = true;
      await clickText(page, "确认删除", ".remake-delete-confirm");
      await page.waitForFunction(() => [...document.querySelectorAll('.remake-delete-confirm button')]
        .some(button => button.textContent === '确认删除' && !button.disabled));
      await assertDeleteAction(page, { disabled: false, expanded: true });
      assert.deepEqual(fixture.projects.get(id), foreign, "a delete error must not change production status or metadata");
      assert.deepEqual(fixture.calls.filter(c => c.method !== "GET").slice(writesBeforeDelete).map(c => c.method), ["DELETE"],
        "a failed deletion must not fall through the task error handler and PUT a failed production status");
      assert.ok(await page.$(`${turboScope} .video-workspace-intro`), "failed deletion leaves a usable record view");
      assert.deepEqual(errors, [], "failed deletion must not blank the React workspace");
    }
    await clickText(page, "确认删除", ".remake-delete-confirm");
    await page.waitForSelector('.remake-inspiration .remake-compare-stage');
    await assertDeleteAction(page, { disabled: true });
    assert.equal(fixture.projects.has(id), false, "confirmed deletion removes the foreign record");
    const deletionCalls = fixture.calls.filter(c => c.method !== "GET").slice(writesBeforeDelete);
    assert.deepEqual(deletionCalls.map(c => c.method), status === "review" ? ["DELETE", "DELETE"] : ["DELETE"],
      "explicit deletion and retry perform no save, upload or model call");
    assert.ok(deletionCalls.every(c => c.route === `/api/long-video/projects/${id}`));
    deletedForeignIds.push(id);
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('.remake-inspiration .remake-compare-stage');
    await clickText(page, "同款记录", turboScope);
    assert.equal(await page.$$eval('.remake-history-menu button', (nodes, deletedTitle) => nodes.some(n => n.textContent.includes(deletedTitle)), title), false,
      "the deleted record stays absent after reload");
    assert.ok(deletedForeignIds.every(deletedId => !fixture.projects.has(deletedId)));
    assert.deepEqual(errors, [], "deletion and history reload do not blank the page");
    await clickText(page, "同款记录", turboScope);
  }
  fixture.state.hideInspiration = true;
  await page.click('[aria-label="一键做同款"]');
  await page.waitForFunction(() => document.querySelector('.remake-inspiration h3')?.textContent === '灵感案例暂不可用');
  await clickText(page, '同款记录');
  await clickText(page, '制作新同款', '.remake-history-menu');
  assert.ok(await page.$('.remake-upload'), 'missing example never blocks new creation');
  fixture.state.hideInspiration = false;
  await page.waitForFunction(() => document.querySelector('.remake-inspiration h3')?.textContent === '灵感案例暂不可用');
  await clickText(page, '重新加载', '.remake-inspiration');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  await clickText(page, '同步播放', '.remake-inspiration');
  await page.waitForFunction(() => [...document.querySelectorAll('.remake-inspiration video')].every(video => !video.paused && video.currentTime > .2));
  await page.click('[aria-label="视频提示词拆解"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.remake-inspiration video')].every(video => video.paused));
  await page.click('[aria-label="一键做同款"]');
  await page.waitForSelector('.remake-inspiration .remake-compare-stage');
  assert.deepEqual(fixture.unexpected, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
});
