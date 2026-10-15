import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const listen = (server) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve) => server.close(resolve));
const image = "data:image/png;base64,iVBORw0KGgo=";

test("the real video API enforces subtitle-free remake prompts without changing the video playground", async (context) => {
  const previousDirectory = process.env.YINGYAN_DATA_DIR;
  const previousPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-remake-subtitle-api-"));
  process.env.YINGYAN_DATA_DIR = directory;
  enableDesktopOriginFixture(context);
  process.env.YINGYAN_ADMIN_PASSWORD = "remake-subtitle-test-password";
  const originalFetch = globalThis.fetch;
  const calls = [];
  // Every upstream call is isolated. An unexpected URL fails rather than using
  // the developer's provider or accidentally creating a billable live task.
  globalThis.fetch = async (input, options) => {
    const url = String(input);
    if (url.endsWith("/api/v1/services/aigc/video-generation/video-synthesis")) {
      assert.equal(options?.method, "POST");
      calls.push(JSON.parse(options.body));
      return new Response(JSON.stringify({
        request_id: `subtitle-test-request-${calls.length}`,
        output: { task_id: `subtitle-test-task-${calls.length}`, task_status: "PENDING" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`Unexpected external request in isolated remake test: ${new URL(url).origin}`);
  };
  const { handleApi, closeApiResources } = await import(`../server/app.mjs?remake-subtitle-test=${Date.now()}`);
  const { saveProvider, getVideoRun, listVideoRuns, listCreditLedger, getCreditAccount, grantCredits } = await import("../server/store.mjs");
  saveProvider({ name: "Subtitle policy test", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "wan3.0-video", apiKey: "isolated-test-key" });
  grantCredits("admin", 1000, { description: "Isolated subtitle policy test budget" });
  const server = http.createServer(handleApi);
  context.after(async () => {
    await close(server);
    await closeApiResources();
    globalThis.fetch = originalFetch;
    if (previousDirectory === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR = previousDirectory;
    if (previousPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD; else process.env.YINGYAN_ADMIN_PASSWORD = previousPassword;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${await listen(server)}`;
  const device = { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": "remake-subtitle-test" };
  const login = await originalFetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { ...device, "content-type": "application/json" },
    body: JSON.stringify({ admin: true, password: "remake-subtitle-test-password" }),
  });
  assert.equal(login.status, 200);
  const account = await login.json();
  assert.ok(account.sessionToken);
  const headers = { ...device, "content-type": "application/json", "x-session-token": account.sessionToken };
  const request = async (overrides) => {
    const response = await originalFetch(`${baseUrl}/api/videos/tasks`, {
      method: "POST", headers,
      body: JSON.stringify({
        model: "wan3.0-video", mode: "one-click-remake", region: "cn-beijing",
        media: [{ type: "reference_image", url: image, name: "source-frame.png" }],
        resolution: "720P", ratio: "9:16", duration: 5, audio: true,
        promptExtend: true, watermark: true,
        extraParameters: { prompt_extend: true, watermark: true },
        ...overrides,
      }),
    });
    return { status: response.status, data: await response.json() };
  };

  const cases = [
    {
      name: "recognized source captions do not become visual instructions",
      prompt: "【0秒–3秒】人物拿起白色刷子。底部白色中文字幕：点下方小黄车直接带走。\n口播：“点下方小黄车直接带走。”",
      removed: /底部白色中文字幕/,
      retained: /人物拿起白色刷子[。；]?/,
      voice: /口播[：:]“点下方小黄车直接带走。?”/,
    },
    {
      name: "old saved draft subtitle directions are removed on resubmission",
      prompt: "保持原片镜头动作。\n画面字幕：限时优惠。\n逐字同步字幕跟随口播。\n口播：“现在来看看清洁效果。”",
      removed: /画面字幕[：:]|限时优惠|逐字同步字幕跟随口播/,
      retained: /保持原片镜头动作/,
      voice: /现在来看看清洁效果/,
    },
    {
      name: "handwritten override cannot re-enable subtitles",
      prompt: "人物正面对镜头。\n请添加大号中文字幕“马上下单”。\n口播：“我正在演示清洁刷。”",
      removed: /请添加大号中文字幕|马上下单/,
      retained: /人物正面对镜头/,
      voice: /我正在演示清洁刷/,
    },
  ];
  for (const fixture of cases) {
    await context.test(fixture.name, async () => {
      const before = calls.length;
      const result = await request({ prompt: fixture.prompt });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.equal(calls.length, before + 1);
      const upstream = calls.at(-1);
      assert.doesNotMatch(upstream.input.prompt, fixture.removed);
      assert.match(upstream.input.prompt, fixture.retained);
      assert.match(upstream.input.prompt, fixture.voice);
      assert.match(upstream.input.prompt, /(?:不|禁止)[^\n。]*字幕/);
      assert.match(upstream.input.prompt, /(?:口播|台词)[^\n。]*(?:仅|只)[^\n。]*(?:声音|语音|音频)/);
      assert.match(upstream.input.prompt, /(?:不|禁止)[^\n。]*(?:复刻|复制|继承)[^\n。]*(?:参考|原片|关键帧)[^\n。]*(?:字幕|文字)/);
      assert.equal(upstream.parameters.audio, true);
      assert.equal(upstream.parameters.prompt_extend, false);
      assert.equal(upstream.parameters.watermark, false);
      const persisted = getVideoRun(result.data.run.id);
      assert.equal(result.data.run.prompt, upstream.input.prompt);
      assert.equal(persisted.prompt, upstream.input.prompt);
      assert.equal(persisted.request.body.input.prompt, upstream.input.prompt);
      assert.deepEqual(persisted.parameters, upstream.parameters);
      assert.equal(persisted.inputMedia.length, 1);
    });
  }

  await context.test("ordinary reference mode remains a raw video playground", async () => {
    const prompt = "人物拿起白色刷子。底部白色中文字幕：点下方小黄车直接带走。";
    const result = await request({ mode: "reference", prompt });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const upstream = calls.at(-1);
    assert.equal(upstream.input.prompt, prompt);
    assert.equal(upstream.parameters.audio, true);
    assert.equal(upstream.parameters.prompt_extend, true);
    assert.equal(upstream.parameters.watermark, true);
    assert.equal(getVideoRun(result.data.run.id).prompt, prompt);
  });

  await context.test("empty remake prompt is rejected before upstream call, billing, or run creation even with a reference", async () => {
    const before = { calls: calls.length, runs: listVideoRuns().length, ledger: listCreditLedger(account.user.id).length, balance: getCreditAccount(account.user.id).balance };
    const result = await request({ prompt: " \n\t " });
    assert.equal(result.status, 400, JSON.stringify(result.data));
    assert.ok(result.data.error);
    assert.equal(calls.length, before.calls);
    assert.equal(listVideoRuns().length, before.runs);
    assert.equal(listCreditLedger(account.user.id).length, before.ledger);
    assert.equal(getCreditAccount(account.user.id).balance, before.balance);
  });
});
