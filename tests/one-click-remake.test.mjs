import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test("one-click remake analyzes real keyframes without persisting image bytes", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-one-click-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  const originalFetch = globalThis.fetch;
  let completionPayload = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/chat/completions")) {
      completionPayload = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({
        id: "one-click-completion",
        choices: [{ message: { content: JSON.stringify({
          videoType: "多镜头带货",
          summary: "开场展示、功能演示、结尾收束",
          visibleText: ["新品"],
          rhythm: "前快后稳",
          shots: [
            { start: 0, end: 3, purpose: "开场吸引", scene: "桌面", visual: "产品近景推进", spokenText: "先看外观" },
            { start: 3, end: 8, purpose: "功能演示", scene: "使用场景", visual: "手持演示", spokenText: "展示卖点" },
          ],
          adaptedCopy: "先看外观，再看核心卖点。",
          riskNotes: ["随机场景会降低连续性"],
          promptBase: "保持镜头功能与节奏关系，重新设计主体。",
        }) } }],
        usage: { total_tokens: 123 },
      }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "one-click-request" } });
    }
    return originalFetch(input, init);
  };

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?one-click-test=${Date.now()}`);
  const { listAuditEvents, saveProvider } = await import("../server/store.mjs");
  saveProvider({ name: "One-click test", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", workspaceId: "test", defaultModel: "qwen3.5-omni-flash", apiKey: "test-key" });
  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  context.after(async () => {
    globalThis.fetch = originalFetch;
    await close(api);
    await closeApiResources();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "one-click-test-browser" };
  const login = await originalFetch(`http://127.0.0.1:${apiPort}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", ...deviceHeaders }, body: JSON.stringify({ admin: true, password: "jingyu123" }) });
  const { sessionToken } = await login.json();
  const authHeaders = { ...deviceHeaders, "x-session-token": sessionToken, "content-type": "application/json" };

  const project = { id: "one-click-project", workflowType: "one-click-remake", title: "测试同款", status: "draft", source: { name: "viral.mp4", duration: 8 }, materials: [] };
  const created = await originalFetch(`http://127.0.0.1:${apiPort}/api/long-video/projects`, { method: "POST", headers: authHeaders, body: JSON.stringify(project) });
  assert.equal(created.status, 201);
  const listed = await originalFetch(`http://127.0.0.1:${apiPort}/api/long-video/projects`, { headers: authHeaders }).then((response) => response.json());
  assert.equal(listed.projects[0].workflowType, "one-click-remake");

  const tinyJpeg = "data:image/jpeg;base64,/9j/2Q==";
  const input = {
    model: "qwen3.5-omni-flash",
    source: { name: "viral.mp4", duration: 8, width: 1080, height: 1920 },
    frames: [0.8, 3.2, 6.5].map((time) => ({ time, dataUrl: tinyJpeg })),
    materials: [{ role: "person", name: "new-person.jpg", dataUrl: tinyJpeg }],
    replacementModes: { person: "upload", product: "keep", scene: "random" },
    productBrief: "一款新保温杯",
    transcript: "原片口播",
    userCopy: "新口播",
  };
  const analyzed = await originalFetch(`http://127.0.0.1:${apiPort}/api/one-click-remake/analyze`, { method: "POST", headers: authHeaders, body: JSON.stringify(input) });
  assert.equal(analyzed.status, 200);
  const result = await analyzed.json();
  assert.equal(result.result.shots.length, 2);
  assert.equal(result.result.adaptedCopy, "先看外观，再看核心卖点。");
  const userMessage = completionPayload.messages.find((message) => message.role === "user");
  assert.equal(userMessage.content.filter((item) => item.type === "image_url").length, 4);

  const auditText = JSON.stringify(listAuditEvents({ limit: 100 }));
  assert.match(auditText, /model\.text\.one_click_remake_analyze/);
  assert.doesNotMatch(auditText, /data:image/);

  const invalid = await originalFetch(`http://127.0.0.1:${apiPort}/api/one-click-remake/analyze`, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...input, frames: input.frames.slice(0, 2) }) });
  assert.equal(invalid.status, 400);
});
