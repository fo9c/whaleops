import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) { return new Promise((resolve) => server.close(resolve)); }

function deviceHeaders(deviceId) {
  return { ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0", "x-auth-transport": "header", "x-device-id": deviceId };
}

async function adminIdentity(baseUrl, deviceId) {
  const baseHeaders = deviceHeaders(deviceId);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...baseHeaders, "content-type": "application/json" }, body: JSON.stringify({ admin: true, password: "credit-admin-password" }) });
  assert.equal(login.status, 200);
  const payload = await login.json();
  return { user: payload.user, headers: { ...baseHeaders, "x-session-token": payload.sessionToken } };
}

async function memberIdentity(baseUrl, admin, username, deviceId) {
  void admin;
  void username;
  const baseHeaders = deviceHeaders(deviceId);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { ...baseHeaders, "content-type": "application/json" }, body: JSON.stringify({ password: "jingyu123" }) });
  assert.equal(login.status, 200);
  const payload = await login.json();
  return { user: payload.user, headers: { ...baseHeaders, "x-session-token": payload.sessionToken } };
}

async function request(baseUrl, route, headers, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: options.body === undefined ? headers : { ...headers, "content-type": "application/json" },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return { response, payload: await response.json().catch(() => ({})) };
}

test("积分兑换支持小数、次数限制和过期校验", async (context) => {
  const previous = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-credit-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  process.env.YINGYAN_ADMIN_PASSWORD = "credit-admin-password";
  const { handleApi, closeApiResources, recordModelCallStart, recordSuccessfulWorkflowCharge } = await import(`../server/app.mjs?credit-test=${Date.now()}`);
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;
  context.after(async () => {
    await close(api);
    await closeApiResources();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
    if (previous === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previous;
    if (previousAdminPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD;
    else process.env.YINGYAN_ADMIN_PASSWORD = previousAdminPassword;
  });

  const admin = await adminIdentity(baseUrl, "credit-admin-device");
  const member = await memberIdentity(baseUrl, admin, "credit_member", "credit-member-device");
  assert.equal(admin.user.role, "admin");
  assert.equal(member.user.role, "member");

  const initial = await request(baseUrl, "/api/credits", member.headers);
  assert.equal(initial.response.status, 200);
  assert.equal(initial.payload.account.balance, 50);
  assert.equal(initial.payload.account.scope, "workspace");
  assert.equal((await request(baseUrl, "/api/credits", admin.headers)).payload.account.balance, 50);
  assert.ok(initial.payload.pricingVersion);

  const memberAdminCredits = await request(baseUrl, "/api/admin/credits", member.headers);
  assert.equal(memberAdminCredits.response.status, 403);
  const memberAdminCode = await request(baseUrl, "/api/admin/activation-codes", member.headers, { method: "POST", body: { amount: 1 } });
  assert.equal(memberAdminCode.response.status, 403);

  const missingPassword = await request(baseUrl, "/api/admin/activation-codes", admin.headers, { method: "POST", body: { amount: 1 } });
  assert.equal(missingPassword.response.status, 401);
  const wrongPassword = await request(baseUrl, "/api/admin/activation-codes", admin.headers, { method: "POST", body: { amount: 1, password: "wrong" } });
  assert.equal(wrongPassword.response.status, 401);

  const oldAdminPassword = await request(baseUrl, "/api/admin/activation-codes", admin.headers, { method: "POST", body: { amount: 1, password: "credit-admin-password" } });
  assert.equal(oldAdminPassword.response.status, 401);
  const created = await request(baseUrl, "/api/admin/activation-codes", admin.headers, { method: "POST", body: { amount: "12.5", maxRedemptions: 1, password: "fo9c@ai" } });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.amount, 12.5);
  assert.equal(created.payload.licenseVersion, 1);
  assert.match(created.payload.code, /^WHALE-L1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(JSON.parse(Buffer.from(created.payload.code.split(".")[1], "base64url").toString("utf8")).iss, "jingyu-ai");
  assert.equal(created.payload.privateKey, undefined);
  const defaultLifetime = new Date(created.payload.expiresAt).getTime() - Date.now();
  assert.ok(defaultLifetime > 9.9 * 60 * 60 * 1000 && defaultLifetime <= 10 * 60 * 60 * 1000);

  const publicKey = fs.readFileSync(path.join(dataDirectory, "license-signing-public.pem")).toString("base64");
  assert.equal(fs.statSync(path.join(dataDirectory, "license-signing-private.pem")).mode & 0o777, 0o600);
  const verifierDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-license-verify-"));
  const verifierEnvironment = { ...process.env, YINGYAN_DATA_DIR: verifierDirectory, YINGYAN_LICENSE_PUBLIC_KEY: publicKey, TEST_LICENSE: created.payload.code };
  delete verifierEnvironment.YINGYAN_LICENSE_PRIVATE_KEY;
  const verifiedElsewhere = spawnSync(process.execPath, ["--input-type=module", "-e", "const store=await import('./server/store.mjs'); console.log(JSON.stringify(store.redeemCreditActivationCode('admin',process.env.TEST_LICENSE)));"], {
    cwd: path.resolve(import.meta.dirname, ".."), env: verifierEnvironment, encoding: "utf8",
  });
  fs.rmSync(verifierDirectory, { recursive: true, force: true });
  assert.equal(verifiedElsewhere.status, 0, verifiedElsewhere.stderr);
  assert.equal(JSON.parse(verifiedElsewhere.stdout).amount, 12.5);

  const tamperedParts = created.payload.code.split(".");
  tamperedParts[1] = `${tamperedParts[1].slice(0, -1)}${tamperedParts[1].endsWith("A") ? "B" : "A"}`;
  const tampered = await request(baseUrl, "/api/credits/redeem", member.headers, { method: "POST", body: { code: tamperedParts.join(".") } });
  assert.equal(tampered.response.status, 400);

  const redeemed = await request(baseUrl, "/api/credits/redeem", member.headers, { method: "POST", body: { code: created.payload.code } });
  assert.equal(redeemed.response.status, 200);
  assert.equal(redeemed.payload.account.balance, 62.5);
  assert.equal((await request(baseUrl, "/api/credits", admin.headers)).payload.account.balance, 62.5);

  const repeated = await request(baseUrl, "/api/credits/redeem", member.headers, { method: "POST", body: { code: created.payload.code } });
  assert.equal(repeated.response.status, 400);

  const codes = await request(baseUrl, "/api/admin/activation-codes", admin.headers);
  assert.equal(codes.response.status, 200);
  assert.equal(codes.payload.codes[0].code, undefined);
  assert.equal(codes.payload.codes[0].codeHint, created.payload.code.slice(-8));

  const adminCredits = await request(baseUrl, "/api/admin/credits", admin.headers);
  assert.equal(adminCredits.response.status, 200);
  assert.equal(adminCredits.payload.summary.balance, 62.5);
  assert.equal(adminCredits.payload.accounts.length, 2);
  assert.ok(adminCredits.payload.accounts.every((account) => account.balance === 62.5));
  assert.ok(adminCredits.payload.accounts.some((account) => account.userId === member.user.id && account.balance === 62.5));
  assert.ok(adminCredits.payload.ledger.some((entry) => entry.userId === member.user.id && entry.description === "兑换激活码"));

  const audit = await request(baseUrl, "/api/admin/audit?limit=100", admin.headers);
  assert.equal(JSON.stringify(audit.payload).includes("credit-admin-password"), false);
  assert.equal(JSON.stringify(audit.payload).includes("fo9c@ai"), false);

  const expired = await request(baseUrl, "/api/admin/activation-codes", admin.headers, { method: "POST", body: { amount: 1, expiresAt: "2000-01-01T00:00:00.000Z", password: "fo9c@ai" } });
  assert.equal(expired.response.status, 400);

  const { consumeCredits, getAppUser, getCreditAccount } = await import("../server/store.mjs");
  assert.throws(() => consumeCredits(member.user.id, 10_000), (error) => error.statusCode === 402 && error.creditBalance === 62.5 && error.creditRequired === 10_000);
  const ledger = await request(baseUrl, "/api/credits/ledger?limit=20", member.headers);
  assert.equal(ledger.response.status, 200);
  assert.ok(ledger.payload.ledger.some((entry) => entry.description === "兑换激活码" && entry.delta === 12.5));

  const { createShotHistoryStore } = await import('../server/shot-history-store.mjs');
  const history = createShotHistoryStore({ dataDirectory });
  fs.writeFileSync(path.join(dataDirectory, 'shot-timeline-inputs', 'pricing-test.mp4'), 'test-only');
  await history.archiveSource({ id: '11111111-1111-4111-8111-111111111111', ownerUserId: member.user.id, source: { name: 'pricing-test.mp4', duration: 60, width: 640, height: 480 }, media: { localFile: 'pricing-test.mp4', mimeType: 'video/mp4', byteSize: 9 } });
  const videoPromptContext = { session: { user: getAppUser(member.user.id) }, remakeProjectId: "", videoPromptRecordId: "11111111-1111-4111-8111-111111111111" };
  const beforeVideoPrompt = getCreditAccount(member.user.id).balance;
  recordModelCallStart(videoPromptContext, "model.audio.transcribe", "video-prompt-asr", "test", {});
  recordModelCallStart(videoPromptContext, "model.text.generate", "video-prompt-vision", "test", {});
  recordModelCallStart(videoPromptContext, "model.text.generate", "video-prompt-synthesis", "test", {});
  assert.equal(beforeVideoPrompt - getCreditAccount(member.user.id).balance, 0);
  recordSuccessfulWorkflowCharge(videoPromptContext, "workflow.video.prompt.decompose", "video-prompt-decompose:11111111-1111-4111-8111-111111111111", "test", { duration: 60 });
  assert.equal(beforeVideoPrompt - getCreditAccount(member.user.id).balance, 22);
  const videoPromptCharges = (await request(baseUrl, "/api/credits/ledger?limit=20", member.headers)).payload.ledger
    .filter((entry) => entry.referenceId === "video-prompt-decompose:11111111-1111-4111-8111-111111111111");
  assert.equal(videoPromptCharges.length, 1);
  assert.equal(videoPromptCharges[0].delta, -22);
});

test("模型计价按数量、画质和时长换算为微积分", async () => {
  const { calculateCreditCost } = await import("../server/credit-pricing.mjs");
  for (const model of ["qwen3.8-flash", "qwen3.5-omni-flash", "other-model"]) {
    assert.equal(calculateCreditCost("model.text.generate", { model }).points, 1);
    assert.equal(calculateCreditCost("model.text.generate", { model, usage: { total_tokens: 10000 } }).points, 1);
  }
  assert.equal(calculateCreditCost("model.image.generate", { n: 2, size: "2048x2048" }).points, 4);
  assert.match(calculateCreditCost("model.image.generate", { n: 1, size: "1024x1024" }).explanation, /1K/);
  assert.equal(calculateCreditCost("model.image.generate", { model: "qwen-image-3.0", n: 1, size: "2048x2048" }).points, 4);
  assert.equal(calculateCreditCost("model.image.generate", { model: "qwen-image-3.0", n: 2, size: "1024x1024" }).points, 8);
  assert.equal(calculateCreditCost("model.image.generate", { model: "qwen-image-3.0", n: 1, size: "" }).points, 4);
  assert.equal(calculateCreditCost("model.image.decompose", { width: 1000, height: 2999 }).points, 5);
  assert.equal(calculateCreditCost("model.image.decompose", { width: 1000, height: 3000 }).points, 10);
  assert.equal(calculateCreditCost("model.image.decompose", { width: 1000, height: 6000 }).points, 15);
  assert.equal(calculateCreditCost("model.image.decompose", { width: 1000, height: 10000 }).points, 20);
  assert.equal(calculateCreditCost("workflow.video.prompt.decompose", { duration: 30 }).points, 20);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 10, resolution: "480P" }).points, 50);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 10, resolution: "720P" }).points, 100);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 10, resolution: "1080P" }).points, 150);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video-prime", duration: 10, resolution: "720P" }).points, 150);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 5, inputVideoDuration: 5, resolution: "720P" }).points, 100);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 5, references: [{ type: "reference_video", durationSeconds: 2.5 }], resolution: "1080P" }).points, 113);
  assert.equal(calculateCreditCost("model.video.generate", { model: "wan3.0-video", duration: 13, inputVideoDuration: 13.43333, resolution: "720P" }).points, 265);
  assert.equal(calculateCreditCost("model.video.generate", { duration: -1, smartDuration: true, resolution: "720P" }).points, 50);
  assert.equal(calculateCreditCost("model.audio.transcribe", { durationMs: 90_000 }).points, 5.8);
});

test("服务端可通过环境配置覆盖模型计价并保留基础倍率", async () => {
  const previous = process.env.YINGYAN_CREDIT_PRICING_JSON;
  const previousVersion = process.env.YINGYAN_CREDIT_PRICING_VERSION;
  const previousSource = process.env.YINGYAN_CREDIT_PRICING_SOURCE;
  process.env.YINGYAN_CREDIT_PRICING_JSON = JSON.stringify({
    "model.video.generate": { perSecondPoints: 0.35, models: { "wan3.0-video-prime": { qualityMultipliers: { "720P": 1.5, "1080P": 0 } } } },
  });
  process.env.YINGYAN_CREDIT_PRICING_VERSION = "catalog-test-1";
  process.env.YINGYAN_CREDIT_PRICING_SOURCE = "official-test-catalog";
  try {
    const pricing = await import(`../server/credit-pricing.mjs?override-test=${Date.now()}`);
    assert.equal(pricing.calculateCreditCost("model.video.generate", { model: "wan3.0-video-prime", duration: 10, resolution: "720P" }).points, 6);
    assert.equal(pricing.calculateCreditCost("model.video.generate", { model: "wan3.0-video-prime", duration: 10, resolution: "1080P" }).points, 0);
    const publicRule = pricing.publicCreditPricing().find((item) => item.ruleKey === "model.video.generate");
    assert.equal(publicRule.pricingVersion, "catalog-test-1");
    assert.equal(publicRule.pricingSource, "official-test-catalog");
    assert.deepEqual(publicRule.modelOverrides["wan3.0-video-prime"].qualityMultipliers, { "720P": 1.5, "1080P": 0 });
  } finally {
    if (previous === undefined) delete process.env.YINGYAN_CREDIT_PRICING_JSON;
    else process.env.YINGYAN_CREDIT_PRICING_JSON = previous;
    if (previousVersion === undefined) delete process.env.YINGYAN_CREDIT_PRICING_VERSION;
    else process.env.YINGYAN_CREDIT_PRICING_VERSION = previousVersion;
    if (previousSource === undefined) delete process.env.YINGYAN_CREDIT_PRICING_SOURCE;
    else process.env.YINGYAN_CREDIT_PRICING_SOURCE = previousSource;
  }
});

test("非法计价配置安全回退到默认规则", async () => {
  const previous = process.env.YINGYAN_CREDIT_PRICING_JSON;
  process.env.YINGYAN_CREDIT_PRICING_JSON = "{not-json";
  try {
    const pricing = await import(`../server/credit-pricing.mjs?invalid-config=${Date.now()}`);
    assert.equal(pricing.calculateCreditCost("model.video.generate", { duration: 10, resolution: "720P" }).points, 100);
  } finally {
    if (previous === undefined) delete process.env.YINGYAN_CREDIT_PRICING_JSON;
    else process.env.YINGYAN_CREDIT_PRICING_JSON = previous;
  }
});
