import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  XiaohongshuWebCollector,
  normalizeXiaohongshuNote,
  parseXiaohongshuMediaUrl,
  qrCodeFromPage,
} from "../server/xiaohongshu-web-collector.mjs";

const NOTE_ID = "6a9793f0000000002802f367";
const CANONICAL_URL = `https://www.xiaohongshu.com/explore/${NOTE_ID}`;
const SIGNED_MEDIA = "https://sns-video-bd.xhscdn.com/stream/verified.mp4?sign=temporary";

function apiPayload() {
  return {
    data: {
      items: [{
        id: NOTE_ID,
        note_card: {
          note_id: NOTE_ID,
          title: "测试视频笔记",
          desc: "小红书视频详情",
          time: 1_767_225_600_000,
          user: { user_id: "user-1", red_id: "red-1", nickname: "测试作者", desc: "作者签名" },
          interact_info: { liked_count: "1.2万", comment_count: "36", collected_count: "128", share_count: "9" },
          video: {
            duration: 12.5,
            width: 1920,
            height: 1080,
            media: {
              stream: {
                h264: [{ masterUrl: SIGNED_MEDIA, width: 1920, height: 1080, videoBitrate: 4_200_000, fps: 30 }],
              },
            },
          },
        },
      }],
    },
  };
}

test("normalizes Xiaohongshu video-note metadata and trusted playback streams", () => {
  const result = normalizeXiaohongshuNote(apiPayload(), NOTE_ID);
  assert.equal(result.metadata.id, NOTE_ID);
  assert.equal(result.metadata.title, "测试视频笔记");
  assert.equal(result.metadata.author.nickname, "测试作者");
  assert.equal(result.metadata.statistics.likeCount, 12_000);
  assert.equal(result.metadata.durationMs, 12_500);
  assert.equal(result.mediaCandidates[0].url, SIGNED_MEDIA);
  assert.equal(result.mediaCandidates[0].codec, "h264");
  assert.ok(parseXiaohongshuMediaUrl(SIGNED_MEDIA));
  assert.equal(parseXiaohongshuMediaUrl("https://xhscdn.com.evil.example/video.mp4"), null);
  assert.equal(parseXiaohongshuMediaUrl("http://sns-video-bd.xhscdn.com/video.mp4"), null);
});

test("rejects an unverified data-image logo and captures the dedicated QR element", async () => {
  const logo = "data:image/png;base64,brand-logo";
  const qrBytes = Buffer.from("verified-qr-image");
  const qrElement = { screenshot: async () => qrBytes };
  const page = {
    $: async (selector) => selector === '[class*="login"] img[class*="qr"]' ? qrElement : null,
  };

  const result = await qrCodeFromPage(page, { qrCode: logo, qrCodeVerified: false });
  assert.equal(result, `data:image/png;base64,${qrBytes.toString("base64")}`);
  assert.notEqual(result, logo);
});

test("never returns a note/share QR that is outside an account-login container", async () => {
  const shareQr = { screenshot: async () => Buffer.from("share-note-qr") };
  const page = {
    $: async (selector) => selector === "img.qrcode-img" ? shareQr : null,
  };

  assert.equal(await qrCodeFromPage(page, {
    qrCode: "data:image/png;base64,share-note-qr",
    qrCodeVerified: false,
  }), "");
});

test("uses the signed source URL only transiently and archives a verified Xiaohongshu stream", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-collector-"));
  const accessUrl = `https://www.xiaohongshu.com/discovery/item/${NOTE_ID}?xsec_token=temporary-secret&xsec_source=pc_share`;
  const sourceUrl = `86 【测试视频笔记 - 小红书】 😆 share-code 😆 ${accessUrl}`;
  let navigatedUrl = "";
  const page = {
    browserContext: () => ({ cookies: async () => [
      { name: "web_session", value: "server-only", expires: -1 },
      { name: "id_token", value: "identity-proof", expires: -1 },
    ] }),
    goto: async (url) => { navigatedUrl = url; },
    waitForResponse: async (predicate) => {
      const response = {
        url: () => "https://edith.xiaohongshu.com/api/sns/web/v1/feed",
        status: () => 200,
        json: async () => apiPayload(),
      };
      assert.equal(predicate(response), true);
      return response;
    },
    evaluate: async () => ({
      note: null,
      currentVideoUrl: "",
      pageTitle: "测试视频笔记",
      pageDescription: "小红书视频详情",
      loginPromptDetected: false,
      challengeDetected: false,
      qrCode: "",
      scanned: false,
      expired: false,
    }),
    isClosed: () => false,
  };
  const browser = { connected: true, close: async () => {} };
  const collector = new XiaohongshuWebCollector({
    dataDirectory,
    executablePath: process.execPath,
    lookup: async () => [{ address: "1.1.1.1", family: 4 }],
    fetchImpl: async () => new Response(new Uint8Array([0, 1, 2, 3]), {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "4" },
    }),
  });
  const ownerUserId = "xhs-user";
  collector.sessions.set(collector.sessionKey(ownerUserId), {
    browser,
    page,
    userAgent: "Mozilla/5.0",
    state: "authenticated",
    qrCode: null,
    qrExpiresAt: null,
    lastActiveAt: Date.now(),
    operation: Promise.resolve(),
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const result = await collector.resolve(ownerUserId, {
    platform: "xiaohongshu",
    platformLabel: "小红书",
    contentId: NOTE_ID,
    canonicalUrl: CANONICAL_URL,
  }, { sourceUrl });

  assert.equal(navigatedUrl, accessUrl);
  assert.equal(result.code, "VIDEO_ARCHIVED");
  assert.equal(result.metadata.canonicalUrl, CANONICAL_URL);
  assert.equal(result.metadata.id, NOTE_ID);
  assert.match(result.downloadAsset.localUrl, /^\/api\/collector\/media\/[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(result).includes("temporary-secret"), false);
  assert.equal(JSON.stringify(result).includes(SIGNED_MEDIA), false);
});

test("does not treat an anonymous web_session cookie as an authenticated account", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-anonymous-"));
  let navigated = false;
  const collector = new XiaohongshuWebCollector({ dataDirectory, executablePath: process.execPath });
  const ownerUserId = "anonymous-xhs-user";
  collector.sessions.set(collector.sessionKey(ownerUserId), {
    browser: { connected: true, close: async () => {} },
    page: {
      browserContext: () => ({ cookies: async () => [{ name: "web_session", value: "anonymous", expires: -1 }] }),
      goto: async () => { navigated = true; },
      isClosed: () => false,
    },
    userAgent: "Mozilla/5.0",
    state: "login_required",
    qrCode: null,
    qrExpiresAt: null,
    lastActiveAt: Date.now(),
    operation: Promise.resolve(),
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  await assert.rejects(
    collector.resolve(ownerUserId, {
      platform: "xiaohongshu",
      platformLabel: "小红书",
      contentId: NOTE_ID,
      canonicalUrl: CANONICAL_URL,
    }, { sourceUrl: CANONICAL_URL }),
    (error) => error?.code === "login_required",
  );
  assert.equal(navigated, false);
});

test("rechecks the final rendered page and classifies a delayed login redirect correctly", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-login-wall-"));
  let inspectionCount = 0;
  const session = {
    browser: { connected: true, close: async () => {} },
    page: {
      browserContext: () => ({ cookies: async () => [
        { name: "web_session", value: "stale-session", expires: -1 },
        { name: "id_token", value: "stale-identity", expires: -1 },
      ] }),
      goto: async () => {},
      waitForResponse: async () => { throw new Error("no detail response"); },
      evaluate: async () => {
        inspectionCount += 1;
        return {
          note: null,
          currentVideoUrl: "",
          pageTitle: "小红书",
          pageDescription: "",
          loginPageDetected: inspectionCount > 1,
          loginPromptDetected: inspectionCount > 1,
          authenticatedUiDetected: false,
          challengeDetected: false,
          qrCode: "",
          qrCodeVerified: false,
          scanned: false,
          expired: false,
        };
      },
      isClosed: () => false,
    },
    userAgent: "Mozilla/5.0",
    state: "authenticated",
    requiresReauthentication: false,
    qrCode: null,
    qrExpiresAt: null,
    lastActiveAt: Date.now(),
    operation: Promise.resolve(),
  };
  const collector = new XiaohongshuWebCollector({ dataDirectory, executablePath: process.execPath });
  const ownerUserId = "stale-xhs-user";
  collector.sessions.set(collector.sessionKey(ownerUserId), session);
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  await assert.rejects(
    collector.resolve(ownerUserId, {
      platform: "xiaohongshu",
      platformLabel: "小红书",
      contentId: NOTE_ID,
      canonicalUrl: CANONICAL_URL,
    }, { sourceUrl: CANONICAL_URL }),
    (error) => error?.code === "login_required",
  );
  assert.equal(session.state, "login_required");
  assert.equal(session.requiresReauthentication, true);
  assert.equal(inspectionCount, 2);
});

test("reports an unavailable note separately from an expired login", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-unavailable-"));
  const session = {
    browser: { connected: true, close: async () => {} },
    page: {
      browserContext: () => ({ cookies: async () => [
        { name: "web_session", value: "active-session", expires: -1 },
        { name: "id_token", value: "active-identity", expires: -1 },
      ] }),
      goto: async () => {},
      waitForResponse: async () => { throw new Error("no detail response"); },
      evaluate: async () => ({
        note: null,
        currentVideoUrl: "",
        pageTitle: "小红书 - 你访问的页面不见了",
        pageDescription: "",
        loginPageDetected: false,
        loginPromptDetected: false,
        noteUnavailableDetected: true,
        authenticatedUiDetected: true,
        challengeDetected: false,
        qrCode: "",
        qrCodeVerified: false,
        scanned: false,
        expired: false,
      }),
      isClosed: () => false,
    },
    userAgent: "Mozilla/5.0",
    state: "authenticated",
    requiresReauthentication: false,
    qrCode: null,
    qrExpiresAt: null,
    lastActiveAt: Date.now(),
    operation: Promise.resolve(),
  };
  const collector = new XiaohongshuWebCollector({ dataDirectory, executablePath: process.execPath });
  const ownerUserId = "unavailable-xhs-user";
  collector.sessions.set(collector.sessionKey(ownerUserId), session);
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  await assert.rejects(
    collector.resolve(ownerUserId, {
      platform: "xiaohongshu",
      platformLabel: "小红书",
      contentId: NOTE_ID,
      canonicalUrl: CANONICAL_URL,
    }, { sourceUrl: CANONICAL_URL }),
    (error) => error?.code === "video_unavailable",
  );
});

test("a stale session opens the dedicated account-login URL and returns its QR", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-reauth-"));
  let navigatedUrl = "";
  const qrCode = "data:image/png;base64,verified-login-qr";
  const session = {
    browser: { connected: true, close: async () => {} },
    page: {
      browserContext: () => ({ cookies: async () => [
        { name: "web_session", value: "stale-session", expires: -1 },
        { name: "id_token", value: "stale-identity", expires: -1 },
      ] }),
      goto: async (url) => { navigatedUrl = url; },
      evaluate: async () => ({
        note: null,
        currentVideoUrl: "",
        pageTitle: "小红书",
        pageDescription: "",
        loginPageDetected: true,
        loginPromptDetected: true,
        authenticatedUiDetected: false,
        challengeDetected: false,
        qrCode,
        qrCodeVerified: true,
        scanned: false,
        expired: false,
      }),
      isClosed: () => false,
    },
    userAgent: "Mozilla/5.0",
    state: "login_required",
    requiresReauthentication: true,
    qrCode: null,
    qrExpiresAt: null,
    lastActiveAt: Date.now(),
    operation: Promise.resolve(),
  };
  const collector = new XiaohongshuWebCollector({ dataDirectory, executablePath: process.execPath });
  const ownerUserId = "reauth-xhs-user";
  collector.sessions.set(collector.sessionKey(ownerUserId), session);
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const status = await collector.startLogin(ownerUserId, {
    platform: "xiaohongshu",
    platformLabel: "小红书",
    contentId: NOTE_ID,
    canonicalUrl: CANONICAL_URL,
  });
  const loginUrl = new URL(navigatedUrl);
  assert.equal(loginUrl.pathname, "/login");
  assert.equal(loginUrl.searchParams.get("redirectPath"), CANONICAL_URL);
  assert.equal(status.state, "qr_ready");
  assert.equal(status.qrCode, qrCode);
});
