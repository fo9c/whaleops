import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { revisionForStorage } from "../src/one-click-remake.js";
import { enforceRemakeNoSubtitles } from "../server/remake-prompt-policy.mjs";

const listen = (server) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve) => server.close(resolve));
const sourceSections = [
  { id: "section-1", start: 0, end: 2.8, shotIds: ["shot-1", "shot-2"], title: "开场", visual: "白衣人物在原厨房拿起旧水杯", prompt: "原厨房内，人物拿起旧水杯，镜头固定。", spokenText: "这是旧水杯。", onScreenText: [] },
  { id: "section-2", start: 2.8, end: 8, shotIds: ["shot-3"], title: "演示", visual: "人物倒水，原桌面保持", prompt: "人物倒水，原桌面不变，镜头推进。", spokenText: "打开就能使用。", onScreenText: [] },
];
const originalText = sourceSections.map((section) => section.spokenText).join("");
const baseInput = {
  visionModel: "qwen3-vl-plus", textModel: "qwen3.8-flash", source: { duration: 8, width: 1080, height: 1920 },
  analysis: { summary: "介绍水杯，再演示使用", sections: sourceSections, replicaPrompt: "保持原厨房、原人物和动作节奏。" },
  prompt: "保持原厨房、原人物和动作节奏。", transcript: originalText, changes: {},
};
const tinyImage = "data:image/png;base64,iVBORw0KGgo=";

test("one-click revision HTTP route makes one charged scoped call and preserves the reviewed timeline", async (context) => {
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const previousPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-remake-revision-"));
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  process.env.YINGYAN_ADMIN_PASSWORD = "revision-test-password";
  const originalFetch = globalThis.fetch;
  let calls = [];
  let modelResult = {};
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("/chat/completions")) {
      const requestBody = JSON.parse(options.body);
      calls.push(requestBody);
      const result = requestBody.model === "qwen3-vl-plus"
        ? { productType: "保温杯", appearance: ["银色筒身"], materials: ["金属"], colors: ["银色"], structure: ["旋盖"], visibleMarks: [], uncertainties: [] }
        : modelResult;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 } }), {
        status: 200, headers: { "content-type": "application/json", "x-request-id": "revision-test" },
      });
    }
    return originalFetch(url, options);
  };
  const { handleApi, closeApiResources } = await import(`../server/app.mjs?remake-revision=${Date.now()}`);
  const { saveProvider, listAuditEvents, listCreditLedger, getCreditAccount, saveVideoRun, getVideoRun, getAssetBySource, markAssetLocal, storageInfo } = await import("../server/store.mjs");
  saveProvider({ name: "Revision test", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen3.8-flash", apiKey: "revision-test-key" });
  const server = http.createServer(handleApi);
  const baseUrl = `http://127.0.0.1:${await listen(server)}`;
  context.after(async () => {
    globalThis.fetch = originalFetch;
    await close(server);
    await closeApiResources();
    fs.rmSync(directory, { recursive: true, force: true });
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previousDirectory;
    if (previousPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD; else process.env.YINGYAN_ADMIN_PASSWORD = previousPassword;
  });
  const device = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "revision-test" };
  const login = await originalFetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...device, "content-type": "application/json" }, body: JSON.stringify({ admin: true, password: "revision-test-password" }) });
  assert.equal(login.status, 200);
  const account = await login.json();
  const headers = { ...device, "x-session-token": account.sessionToken, "content-type": "application/json" };
  const request = async (input) => {
    const response = await originalFetch(`${baseUrl}/api/one-click-remake/revise`, { method: "POST", headers, body: JSON.stringify(input) });
    return { status: response.status, data: await response.json() };
  };

  await context.test("history exposes an authenticated archived-video path and preserves the original run", async () => {
    const run = saveVideoRun({model:'wan3.0-video',mode:'one-click-remake',region:'cn-beijing',taskId:'archived-task',taskStatus:'SUCCEEDED',
      videoUrl:'https://expired.example/original.mp4',createEndpoint:'https://provider.example/tasks',queryEndpoint:'https://provider.example/tasks/archived-task',ownerUserId:account.user.id});
    const asset = getAssetBySource('video',run.id);
    const route = `/api/video-runs/${run.id}`;
    const read = () => originalFetch(`${baseUrl}${route}`,{headers}).then(response=>response.json());
    assert.equal((await read()).archivedVideoUrl,null,'remote-only result does not invent a local file');
    const localFile = `${asset.id}.mp4`;
    markAssetLocal(asset.id,{localFile,mimeType:'video/mp4',byteSize:13});
    assert.equal((await read()).archivedVideoUrl,null,'missing archive is not advertised');
    fs.writeFileSync(path.join(storageInfo.assetsDirectory,localFile),'fixture-video');
    const publicRun = await read();
    assert.equal(publicRun.videoUrl,run.videoUrl,'audit URL stays truthful');
    assert.equal(publicRun.archivedVideoUrl,`/api/assets/${asset.id}/media`);
    const media = await originalFetch(`${baseUrl}${publicRun.archivedVideoUrl}`,{headers});
    assert.equal(media.status,200);
    assert.equal(await media.text(),'fixture-video');
    assert.equal((await originalFetch(`${baseUrl}${publicRun.archivedVideoUrl}`)).status,401);
    assert.deepEqual(getVideoRun(run.id),run,'reading history does not mutate the persisted run');
    assert.equal(calls.length,0,'no regeneration or upstream fetch');
  });

  await context.test("unchecked and unchanged inputs do not call or charge a model", async () => {
    const balance = getCreditAccount(account.user.id).balance;
    const result = await request({ ...baseInput, changes: {
      product: { enabled: false, description: "禁止泄漏到请求的产品", image: { dataUrl: tinyImage } },
      copy: { enabled: true, text: originalText, topic: "", productName: "" },
    } });
    assert.equal(result.status, 200);
    assert.equal(result.data.providerCallCount, 0);
    assert.equal(result.data.prompt, enforceRemakeNoSubtitles(baseInput.prompt));
    assert.equal(result.data.copyText, originalText);
    assert.deepEqual(result.data.sections, sourceSections);
    assert.equal(calls.length, 0);
    assert.equal(getCreditAccount(account.user.id).balance, balance);
  });

  await context.test("invalid product and timeline are rejected before billing", async () => {
    const empty = await request({ ...baseInput, changes: { product: { enabled: true, description: "" } } });
    assert.equal(empty.status, 400);
    assert.equal(empty.data.code, "ONE_CLICK_PRODUCT_REQUIRED");
    const invalid = await request({ ...baseInput, analysis: { ...baseInput.analysis, sections: [sourceSections[0], sourceSections[0]] } });
    assert.equal(invalid.status, 400);
    assert.equal(calls.length, 0);
  });

  await context.test("product image is passed once while unchecked copy stays unchanged", async () => {
    modelResult = {
      sections: sourceSections.map((section, index) => ({ ...section, start: 999, end: 1000, shotIds: ["invented"], visual: `新银色保温杯在原厨房，动作${index}`, prompt: `人物在原厨房演示新银色保温杯，动作${index}`, spokenText: "模型擅自写的新文案" })),
      copyText: "模型擅自写的新文案", changeSummary: ["将水杯改为银色保温杯"],
    };
    const result = await request({ ...baseInput, changes: {
      product: { enabled: true, description: "新银色保温杯", image: { dataUrl: tinyImage, name: "cup.png" } },
      copy: { enabled: false, text: "禁止泄漏的新口播", topic: "禁止泄漏的主题", productName: "禁止泄漏的名称" },
    } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.providerCallCount, 2);
    assert.equal(calls.length, 2);
    assert.equal(result.data.copyText, originalText);
    assert.deepEqual(result.data.sections.map(({ id, start, end, shotIds }) => ({ id, start, end, shotIds })), sourceSections.map(({ id, start, end, shotIds }) => ({ id, start, end, shotIds })));
    assert.deepEqual(result.data.sections.map((section) => section.spokenText), sourceSections.map((section) => section.spokenText));
    assert.match(result.data.prompt, /图1仅作为新产品/);
    assert.match(result.data.prompt, /【0秒–2.8秒】/);
    assert.doesNotMatch(result.data.prompt, /999|1000|模型擅自/);
    const [visionCall, textCall] = calls;
    assert.equal(visionCall.model, "qwen3-vl-plus");
    assert.equal(visionCall.messages[1].content.filter((part) => part.type === "image_url").length, 1);
    assert.equal(textCall.model, "qwen3.8-flash");
    assert.equal(Array.isArray(textCall.messages[1].content), false, "pure-text synthesis must not contain image parts");
    assert.doesNotMatch(JSON.stringify(textCall), /禁止泄漏/);
    const charged = listCreditLedger(account.user.id).filter((entry) => entry.referenceId?.startsWith(result.data.operationId));
    assert.equal(charged.length, 2);
    assert.equal(charged.reduce((sum, entry) => sum + entry.delta, 0), -2, "two model calls use the existing 1-point-per-call rate");
    assert.ok(result.data.usage.total_tokens > 0);
    const saved = await originalFetch(`${baseUrl}/api/long-video/projects`, { method: "POST", headers, body: JSON.stringify({
      id: "revision-round-trip", workflowType: "one-click-remake", workflowVersion: 2,
      stage: 3, status: "ready", analysis: baseInput.analysis, revision: revisionForStorage(result.data), finalPrompt: result.data.prompt,
    }) });
    assert.equal(saved.status, 201, await saved.clone().text());
    const persisted = (await saved.json()).project;
    assert.equal(persisted.stage, 3);
    assert.deepEqual(persisted.revision.sections, result.data.sections);
    assert.equal(persisted.revision.copyText, originalText);
    assert.equal(persisted.revision.operationId, result.data.operationId);
    assert.equal(persisted.revision.usage, undefined);
  });

  await context.test("manual copy is preserved exactly and cannot change visuals", async () => {
    const manualText = "这是我的新水杯。\n一起看看吧！";
    modelResult = {
      sections: sourceSections.map((section, index) => ({ ...section, visual: "模型擅自换到了海滩", prompt: "模型擅自换到了海滩", spokenText: index ? "一起看看吧！" : "这是我的新水杯。" })),
      copyText: "这是我的新水杯。一起看看吧！", changeSummary: ["采用用户编辑的完整文案"],
    };
    const result = await request({ ...baseInput, changes: { copy: { enabled: true, topic: "杯子", productName: "水杯", text: manualText }, product: { enabled: false, description: "禁止泄漏的产品描述" } } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(calls.length, 3);
    assert.equal(result.data.copyText, manualText);
    assert.deepEqual(result.data.sections.map((section) => [section.visual, section.prompt]), sourceSections.map((section) => [section.visual, section.prompt]));
    assert.doesNotMatch(result.data.prompt, /海滩/);
    assert.doesNotMatch(JSON.stringify(calls.at(-1)), /禁止泄漏的产品描述|image_url/);
    assert.match(JSON.stringify(calls.at(-1)), /用户已手改全文/);
  });

  await context.test("topic-only copy uses one real rewrite and refuses an unchanged response", async () => {
    const changes = { copy: { enabled: true, topic: "咖啡杯", productName: "新款咖啡杯", text: originalText } };
    modelResult = {
      sections: sourceSections.map((section, index) => ({ ...section, spokenText: index ? "喝杯咖啡吧。" : "这是新款咖啡杯。" })),
      copyText: "这是新款咖啡杯。喝杯咖啡吧。", changeSummary: ["将介绍主题改为咖啡杯"],
    };
    const result = await request({ ...baseInput, changes });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.copyText, modelResult.copyText);
    assert.equal(calls.length, 4);
    modelResult = { sections: sourceSections, copyText: originalText, changeSummary: ["假称完成修改"] };
    const unchanged = await request({ ...baseInput, changes });
    assert.equal(unchanged.status, 502);
    assert.match(unchanged.data.error, /没有按新主题/);
    assert.equal(calls.length, 5);
  });

  await context.test("altered manual copy and incomplete sections fail without silent fallback", async () => {
    modelResult = { sections: sourceSections, copyText: originalText, changeSummary: ["未按要求修改"] };
    const manual = await request({ ...baseInput, changes: { copy: { enabled: true, text: "这是新的文案。" } } });
    assert.equal(manual.status, 502);
    assert.match(manual.data.error, /未逐字保留/);
    modelResult = { sections: [sourceSections[0], sourceSections[0]], copyText: originalText, changeSummary: ["重复了片段"] };
    const duplicate = await request({ ...baseInput, changes: { product: { enabled: true, description: "仅换为银色保温杯" } } });
    assert.equal(duplicate.status, 502);
    assert.match(duplicate.data.error, /片段标识/);
    assert.equal(calls.length, 7);
    const audits = JSON.stringify(listAuditEvents({ limit: 100 }));
    assert.match(audits, /model.text.one_click_remake_revise/);
    assert.doesNotMatch(audits, /data:image|iVBORw0KGgo|revision-test-key/);
  });

  await context.test("121 archived inputs survive round trip instead of truncating to 20", async () => {
    const materials = Array.from({ length: 120 }, (_, index) => ({ id: `frame-${index + 1}`, name: `frame-${index + 1}.jpg`, role: "material" }));
    const create = await originalFetch(`${baseUrl}/api/long-video/projects`, { method: "POST", headers, body: JSON.stringify({ id: "revision-archive-test", workflowType: "one-click-remake", materials, analysis: baseInput.analysis }) });
    assert.equal(create.status, 201);
    const uploaded = await originalFetch(`${baseUrl}/api/long-video/projects/revision-archive-test/upload`, { method: "POST", headers: { ...headers, "content-type": "image/png", "x-long-video-role": "material", "x-long-video-media-id": "target-product", "x-upload-name": "product.png" }, body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6f1sAAAAASUVORK5CYII=", "base64") });
    assert.equal(uploaded.status, 200);
    const { project, media } = await uploaded.json();
    assert.equal(project.materials.length, 121);
    assert.equal(project.materials[0].id, "frame-1");
    assert.equal(media.id, "target-product");
    assert.deepEqual(project.analysis.sections, sourceSections);
    const bytes = await originalFetch(`${baseUrl}${media.mediaPath}`, { headers });
    assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6f1sAAAAASUVORK5CYII=", "base64"));
    const listed = await originalFetch(`${baseUrl}/api/long-video/projects`, { headers }).then((response) => response.json());
    assert.equal(listed.projects.find((item) => item.id === project.id).materials.length, 121);
  });
});
