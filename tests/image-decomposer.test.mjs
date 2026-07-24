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
  return new Promise(resolve => server.close(resolve));
}

test("long image decomposition analyzes ordered overlapping slices and never audits image bytes", async context => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-decomposer-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  const requests = [];
  const upstream = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    requests.push(body);
    const imageCount = body.messages?.at(-1)?.content?.filter(item => item.type === "image_url").length || 0;
    let result;
    if (!imageCount) {
      result = {
        summary: "纵向商品详情页",
        longImageStructure: [{ title: "首屏", purpose: "建立商品认知", description: "商品主视觉" }],
        analysis: { subjects: ["保温杯"], composition: ["纵向分区"], lighting: ["明亮柔光"], materials: ["金属"], textContent: ["全天保温"], sellingPoints: ["保温"], style: ["简洁电商"] },
        prompt: "纵向电商详情长图，保温杯主视觉与分区卖点",
        negativePrompt: "模糊文字",
      };
    } else if (requests.length === 1) {
      result = { pageType: "电商详情长图", summary: "保温杯商品页", visualHierarchy: ["首屏", "卖点"], sections: [{ title: "首屏", purpose: "展示商品", approximatePosition: "顶部" }] };
    } else {
      result = { segments: [{ index: requests.length - 1, title: "卖点段", visibleText: ["全天保温"], subjects: ["保温杯"], sellingPoints: ["保温"], visualNotes: ["蓝白配色"], continuity: "承接上一段" }] };
    }
    response.writeHead(200, { "content-type": "application/json", "x-request-id": `request-${requests.length}` });
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
  });
  const upstreamPort = await listen(upstream);
  const { handleApi } = await import(`../server/app.mjs?decomposer-test=${Date.now()}`);
  const { saveProvider, listAuditEvents } = await import("../server/store.mjs");
  saveProvider({ name: "Vision test", baseUrl: `http://127.0.0.1:${upstreamPort}`, workspaceId: "", defaultModel: "test-vision", apiKey: "test-key" });
  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  context.after(async () => {
    await Promise.all([close(api), close(upstream)]);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = { origin: "null", "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "decomposer-device" };
  const identityResponse = await fetch(`http://127.0.0.1:${apiPort}/api/auth/users`, { method: "POST", headers: { "content-type": "application/json", ...deviceHeaders }, body: JSON.stringify({ name: "Decomposer Tester" }) });
  const user = (await identityResponse.json()).user;
  const loginResponse = await fetch(`http://127.0.0.1:${apiPort}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", ...deviceHeaders }, body: JSON.stringify({ userId: user.id }) });
  const { sessionToken } = await loginResponse.json();
  const authHeaders = { ...deviceHeaders, "x-session-token": sessionToken, "content-type": "application/json" };
  const imageData = "data:image/jpeg;base64,YWJj";
  const decomposition = await fetch(`http://127.0.0.1:${apiPort}/api/images/decompose`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      model: "test-vision",
      analysisType: "ecommerce-long",
      depth: "precise",
      image: { name: "detail-long.jpg", type: "image/jpeg", size: 30, width: 1000, height: 12000, dataUrl: imageData },
      slices: Array.from({ length: 6 }, (_, index) => ({ index: index + 1, startY: index * 1900, endY: Math.min(12000, index * 1900 + 2100), dataUrl: imageData })),
    }),
  });
  assert.equal(decomposition.status, 200);
  const payload = await decomposition.json();
  assert.equal(payload.result.meta.isLong, true);
  assert.equal(payload.result.meta.sliceCount, 6);
  assert.equal(payload.result.meta.providerCallCount, 4);
  assert.equal(payload.result.prompt, "纵向电商详情长图，保温杯主视觉与分区卖点");
  assert.deepEqual(requests.map(item => item.messages.at(-1).content.filter(part => part.type === "image_url").length), [1, 4, 2, 0]);

  const relatedAudits = listAuditEvents({ action: "model.image.decompose", limit: 10 });
  assert.equal(relatedAudits.length, 2);
  assert.equal(relatedAudits.some(event => JSON.stringify(event).includes("data:image")), false);
  assert.equal(relatedAudits.find(event => event.details?.phase === "finished")?.details?.providerCallCount, 4);
});
