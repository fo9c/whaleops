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
    $: async (selector) => selector === "img.qrcode-img" ? qrElement : null,
  };

  const result = await qrCodeFromPage(page, { qrCode: logo, qrCodeVerified: false });
  assert.equal(result, `data:image/png;base64,${qrBytes.toString("base64")}`);
  assert.notEqual(result, logo);
});

test("uses the signed source URL only transiently and archives a verified Xiaohongshu stream", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-xhs-collector-"));
  const sourceUrl = `${CANONICAL_URL}?xsec_token=temporary-secret&xsec_source=pc_search&source=web_explore_feed`;
  let navigatedUrl = "";
  const page = {
    browserContext: () => ({ cookies: async () => [{ name: "web_session", value: "server-only", expires: -1 }] }),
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

  assert.equal(navigatedUrl, sourceUrl);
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
