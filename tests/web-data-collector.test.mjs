import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  WebDataCollector,
  findBrowserExecutable,
  isPublicNetworkAddress,
  normalizeCollectorMode,
  normalizeDouyinApiDetail,
  parseDouyinMediaUrl,
  selectDouyinMediaCandidates,
  textIndicatesChallenge,
  webCollectorInternals,
} from "../server/web-data-collector.mjs";

const TARGET = {
  platform: "douyin",
  platformLabel: "抖音",
  contentId: "7679096768084069641",
  canonicalUrl: "https://www.douyin.com/video/7679096768084069641",
};

class FakePage {
  constructor() {
    this.cookieRows = [];
    this.mode = "login";
    this.closed = false;
    this.lastGotoUrl = "";
  }

  browserContext() {
    return { cookies: async () => this.cookieRows };
  }

  async setUserAgent() {}
  async setRequestInterception() {}
  on() {}
  isClosed() { return this.closed; }
  mainFrame() { return this; }
  async goto(url) { this.lastGotoUrl = String(url || ""); }

  async evaluate(operation) {
    const source = String(operation);
    if (source.includes("__DOUYIN_LOGIN_QR_PROBE__")) {
      return {
        loginPromptDetected: true,
        challengeDetected: false,
        loginText: "扫码登录",
        qrCode: `data:image/png;base64,${Buffer.from("fake-qr").toString("base64")}`,
        scanned: false,
        expired: false,
      };
    }
    if (source.includes("parseRenderData")) {
      if (this.mode === "resolved") {
        return {
          pageTitle: "PG小子是什么意思？",
          pageDescription: "示例描述",
          loginPromptDetected: false,
          challengeDetected: false,
          loginText: "",
          qrCode: "",
          detailFound: true,
          metadata: {
            id: TARGET.contentId,
            title: "PG小子是什么意思？",
            author: { nickname: "门老师" },
            durationMs: 144684,
            width: 3840,
            height: 2160,
            coverUrl: "https://p3-sign.douyinpic.com/example.webp",
            downloadAllowed: false,
          },
          mediaCandidates: [{
            url: "https://v3-web.douyinvod.com/playback-only.mp4",
            width: 1920,
            height: 1080,
            bitrate: 4_000_000,
            fps: 30,
            codec: "h264",
            container: "mp4",
            source: "play",
            isDash: false,
          }],
          mediaUrls: ["https://v3-web.douyinvod.com/playback-only.mp4"],
        };
      }
      return {
        pageTitle: "抖音",
        pageDescription: "",
        loginPromptDetected: true,
        challengeDetected: false,
        loginText: "扫码登录",
        qrCode: `data:image/png;base64,${Buffer.from("fake-qr").toString("base64")}`,
        detailFound: false,
        metadata: null,
        mediaUrls: [],
      };
    }
    if (source.includes("document.body")) {
      return { qr: "", scanned: false, expired: false };
    }
    return null;
  }
}

function fakeBrowserLaunch(page) {
  return async () => {
    const listeners = new Map();
    return {
      connected: true,
      pages: async () => [page],
      userAgent: async () => "Mozilla/5.0 HeadlessChrome/140 Safari/537.36",
      on: (event, handler) => listeners.set(event, handler),
      close: async () => { page.closed = true; },
    };
  };
}

function fakeConnectedBrowser(page, userDataDir) {
  const listeners = new Map();
  return {
    connected: true,
    pages: async () => [page],
    userAgent: async () => "Mozilla/5.0 HeadlessChrome/140 Safari/537.36",
    on: (event, handler) => listeners.set(event, handler),
    close: async () => { page.closed = true; },
    disconnect() {},
    target: () => ({
      createCDPSession: async () => ({
        send: async () => ({ arguments: [`--user-data-dir=${userDataDir}`] }),
        detach: async () => {},
      }),
    }),
  };
}

test("collector mode normalization defaults to smart and rejects unknown modes", () => {
  assert.equal(normalizeCollectorMode(), "smart");
  assert.equal(normalizeCollectorMode(" smart "), "smart");
  assert.equal(normalizeCollectorMode("TRADITIONAL"), "traditional");
  assert.throws(
    () => normalizeCollectorMode("legacy"),
    (error) => error.code === "invalid_collector_mode" && error.statusCode === 400,
  );
});

test("public login status reports the selected smart or traditional transport", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-status-mode-"));
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const smart = await collector.status("status-owner", { mode: "smart" });
  assert.equal(smart.mode, "smart");
  assert.equal(smart.transport, "cdp_headless_browser");
  assert.equal(smart.authenticated, false);

  const traditional = await collector.status("status-owner", { mode: "traditional" });
  assert.equal(traditional.mode, "traditional");
  assert.equal(traditional.transport, "web_managed_browser");
  assert.equal(traditional.authenticated, false);
});

test("concurrent login-status probes launch only one owner-scoped browser", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-session-lock-"));
  const page = new FakePage();
  let launchCount = 0;
  const launchBrowser = fakeBrowserLaunch(page);
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
    launch: async (options) => {
      launchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return launchBrowser(options);
    },
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const [smart, traditional] = await Promise.all([
    collector.status("shared-owner", { mode: "smart", ensureSession: true }),
    collector.status("shared-owner", { mode: "traditional", ensureSession: true }),
  ]);

  assert.equal(launchCount, 1);
  assert.equal(smart.state, "login_required");
  assert.equal(traditional.state, "login_required");
  assert.equal(collector.sessions.size, 1);
});

test("clearing login closes only the selected owner session and removes only its platform profile", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-clear-login-"));
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
  });
  const ownerUserId = "owner-to-clear";
  const otherOwnerUserId = "owner-to-preserve";
  const ownerKey = webCollectorInternals.safeOwnerKey(ownerUserId);
  const otherOwnerKey = webCollectorInternals.safeOwnerKey(otherOwnerUserId);
  const targetProfile = path.join(dataDirectory, "collector-browser-sessions", ownerKey, "douyin");
  const siblingPlatformProfile = path.join(dataDirectory, "collector-browser-sessions", ownerKey, "xiaohongshu");
  const otherOwnerProfile = path.join(dataDirectory, "collector-browser-sessions", otherOwnerKey, "douyin");
  const ownerMedia = path.join(dataDirectory, "collector-media", ownerKey);
  for (const directory of [targetProfile, siblingPlatformProfile, otherOwnerProfile, ownerMedia]) {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "keep-marker"), directory);
  }

  let targetClosed = false;
  let otherClosed = false;
  collector.sessions.set(collector.sessionKey(ownerUserId), {
    state: "authenticated",
    operation: Promise.resolve(),
    lastActiveAt: Date.now(),
    browser: {
      connected: true,
      close: async () => { targetClosed = true; },
    },
  });
  collector.sessions.set(collector.sessionKey(otherOwnerUserId), {
    state: "authenticated",
    operation: Promise.resolve(),
    lastActiveAt: Date.now(),
    browser: {
      connected: true,
      close: async () => { otherClosed = true; },
    },
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const status = await collector.clearLogin(ownerUserId, { mode: "traditional" });

  assert.equal(status.cleared, true);
  assert.equal(status.state, "login_cleared");
  assert.equal(status.mode, "traditional");
  assert.equal(status.transport, "web_managed_browser");
  assert.equal(targetClosed, true);
  assert.equal(otherClosed, false);
  assert.equal(collector.sessions.has(collector.sessionKey(ownerUserId)), false);
  assert.equal(collector.sessions.has(collector.sessionKey(otherOwnerUserId)), true);
  assert.equal(fs.existsSync(targetProfile), false);
  assert.equal(fs.existsSync(siblingPlatformProfile), true);
  assert.equal(fs.existsSync(otherOwnerProfile), true);
  assert.equal(fs.existsSync(ownerMedia), true);
});

test("web collector URL and network policies fail closed", () => {
  assert.ok(parseDouyinMediaUrl("https://www.douyin.com/aweme/v1/play/?video_id=test"));
  assert.ok(parseDouyinMediaUrl("https://v3-web.douyinvod.com/video/file.mp4"));
  assert.ok(parseDouyinMediaUrl("https://v95-zjwz2tc-web.douyinvod.com/a5ae94431f346205e81bcca603a7e399?media=1"));
  for (const rejected of [
    "http://www.douyin.com/aweme/v1/play/?video_id=test",
    "https://www.douyin.com/video/7679096768084069641",
    "https://v3-web.douyinvod.com.evil.example/video.mp4",
    "https://v3-web.douyinvod.com/not-a-media-object",
    "https://127.0.0.1/video.mp4",
  ]) assert.equal(parseDouyinMediaUrl(rejected), null, rejected);

  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1"]) {
    assert.equal(isPublicNetworkAddress(address), false, address);
  }
  assert.equal(isPublicNetworkAddress("1.1.1.1"), true);
  assert.equal(webCollectorInternals.isSyntheticProxyAddress("198.18.0.214"), true);
  assert.equal(webCollectorInternals.loginNavigationAllowed("https://passport.douyin.com/login"), true);
  assert.equal(webCollectorInternals.loginNavigationAllowed("https://douyin.com.evil.example/login"), false);
  assert.equal(webCollectorInternals.pageResourceAllowed("https://p3-pc-sign.douyinpic.com/login-qr.png"), true);
  assert.equal(webCollectorInternals.pageResourceAllowed("https://douyinpic.com.evil.example/login-qr.png"), false);
  assert.equal(webCollectorInternals.pageResourceAllowed("https://v26-web.douyinvod.com/video/tos/cn/clip.mp4"), true);
  assert.equal(webCollectorInternals.pageResourceAllowed("https://douyinvod.com.evil.example/video.mp4"), false);
  assert.equal(webCollectorInternals.requiredLoginRuntimeResource("https://lf-static.applogcdn.com/obj/applog-sdk-static/log-sdk/collect/5/collect.dy.js"), true);
  assert.equal(webCollectorInternals.requiredLoginRuntimeResource("https://lf-static.applogcdn.com/obj/applog-sdk-static/log-sdk/collect/6/collect.dy.js"), false);
  assert.equal(webCollectorInternals.requiredLoginRuntimeResource("https://lf3-short.ibytedapm.com/slardar/fe/sdk-web/browser.cn.js"), true);
  assert.equal(webCollectorInternals.requiredLoginRuntimeResource("https://lf3-short.ibytedapm.com/slardar/fe/sdk-web/plugins/action.js"), false);
  assert.equal(webCollectorInternals.pageRequestAllowed("https://login.douyin.com/passport/web/get_qrcode/", "xhr"), true);
  assert.equal(webCollectorInternals.pageRequestAllowed("https://v26-web.douyinvod.com/aweme/v1/play/?video_id=test", "fetch"), true);
  assert.equal(webCollectorInternals.pageRequestAllowed("https://v26-web.douyinvod.com/account/profile", "fetch"), false);
  assert.equal(webCollectorInternals.pageRequestAllowed("https://mon.zijieapi.com/monitor_browser/collect/batch/", "xhr"), false);
  assert.equal(webCollectorInternals.pageRequestAllowed("https://security.zijieapi.com/api/metrics/emit", "fetch"), false);
});

test("login trigger matching accepts nested button/link labels without matching logout", () => {
  for (const label of ["登录", " 登录 / 注册 ", "立即登录", "扫码登录", "登录账号", "点击登录", "登录后继续"]) {
    assert.equal(webCollectorInternals.loginLabelMatches(label), true, label);
  }
  for (const label of ["退出登录", "注册", "下载", "登录帮助"]) {
    assert.equal(webCollectorInternals.loginLabelMatches(label), false, label);
  }
});

test("network media capture accepts only trusted video responses", () => {
  const response = (url, headers = { "content-type": "video/mp4" }, status = 200, resourceType = "media") => ({
    url: () => url,
    headers: () => headers,
    status: () => status,
    request: () => ({ resourceType: () => resourceType }),
  });
  assert.deepEqual(
    webCollectorInternals.mediaResponseCandidate(response("https://v26-web.douyinvod.com/video/clip.mp4")),
    {
      url: "https://v26-web.douyinvod.com/video/clip.mp4",
      width: null,
      height: null,
      bitrate: null,
      fps: null,
      codec: "unknown",
      container: "video/mp4",
      source: "network_response",
      isDash: false,
    },
  );
  assert.equal(webCollectorInternals.mediaResponseCandidate(response("https://cdn.evil.example/video.mp4")), null);
  assert.equal(webCollectorInternals.mediaResponseCandidate(response("https://v26-web.douyinvod.com/account/profile")), null);
  assert.equal(webCollectorInternals.mediaResponseCandidate(response("https://v26-web.douyinvod.com/page", { "content-type": "text/html" })), null);
  assert.equal(webCollectorInternals.mediaResponseCandidate(response("https://v26-web.douyinvod.com/video.mp4", {}, 206, "document")), null);
});

test("smart media capture keeps only safe browser request headers", () => {
  const candidate = webCollectorInternals.mediaResponseCandidate({
    url: () => "https://v26-web.douyinvod.com/video/clip.mp4",
    headers: () => ({ "content-type": "video/mp4" }),
    status: () => 206,
    request: () => ({
      resourceType: () => "media",
      headers: () => ({
        accept: "*/*",
        referer: TARGET.canonicalUrl,
        range: "bytes=0-1048575",
        cookie: "sessionid=must-not-leave-browser",
        authorization: "must-not-leave-browser",
        "sec-fetch-site": "cross-site",
      }),
    }),
  });

  assert.deepEqual(candidate.requestHeaders, {
    accept: "*/*",
    referer: TARGET.canonicalUrl,
    "sec-fetch-site": "cross-site",
  });
  assert.equal(Object.hasOwn(candidate.requestHeaders, "cookie"), false);
  assert.equal(Object.hasOwn(candidate.requestHeaders, "authorization"), false);
  assert.equal(Object.hasOwn(candidate.requestHeaders, "range"), false);
});

test("smart media requests scope cookies by domain and retry access rejection with a full range", async () => {
  assert.equal(
    webCollectorInternals.cookieHeaderForUrl([
      { name: "sessionid", value: "douyin-session", domain: ".douyin.com", path: "/", expires: -1, secure: true },
      { name: "vod-token", value: "vod-cookie", domain: ".douyinvod.com", path: "/video", expires: -1, secure: true },
    ], "https://www.douyin.com/aweme/v1/play/?video_id=test"),
    "sessionid=douyin-session",
  );
  assert.equal(
    webCollectorInternals.cookieHeaderForUrl([
      { name: "sessionid", value: "douyin-session", domain: ".douyin.com", path: "/", expires: -1, secure: true },
      { name: "vod-token", value: "vod-cookie", domain: ".douyinvod.com", path: "/video", expires: -1, secure: true },
    ], "https://v26-web.douyinvod.com/video/clip.mp4"),
    "vod-token=vod-cookie",
  );

  const requests = [];
  const fetched = await webCollectorInternals.fetchMedia("https://v26-web.douyinvod.com/video/clip.mp4", {
    cookies: [{ name: "sessionid", value: "douyin-session", domain: ".douyin.com", path: "/", expires: -1 }],
    referer: TARGET.canonicalUrl,
    userAgent: "test-browser",
    lookup: async () => [{ address: "1.1.1.1", family: 4 }],
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), headers: options.headers });
      if (requests.length === 1) return new Response(null, { status: 403 });
      return new Response(new Uint8Array([0, 1, 2, 3]), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "content-length": "4",
          "content-range": "bytes 0-3/4",
        },
      });
    },
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.range, undefined);
  assert.equal(requests[1].headers.range, "bytes=0-");
  assert.equal(requests[0].headers.cookie, undefined);
  assert.equal(requests[1].headers.cookie, undefined);
  assert.equal(requests[1].headers["accept-encoding"], "identity");
  await fetched.response.body.cancel();
});

test("smart media archive reuses an existing verified local file before requesting a temporary URL", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-media-cache-"));
  let fetchCalls = 0;
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
    lookup: async () => [{ address: "1.1.1.1", family: 4 }],
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response(new Uint8Array([0, 1, 2, 3]), {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "4" },
      });
    },
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });
  const requestContext = { cookies: [], referer: TARGET.canonicalUrl, userAgent: "test-browser" };
  const options = { purpose: "preview", quality: { width: 720, height: 1280, codec: "h264", bitrate: 1_000_000 } };

  const first = await collector.archiveMedia("cache-owner", TARGET, "https://v26-web.douyinvod.com/video/clip.mp4", requestContext, options);
  const second = await collector.archiveMedia("cache-owner", TARGET, "https://v26-web.douyinvod.com/video/expired.mp4", requestContext, options);

  assert.equal(fetchCalls, 1);
  assert.equal(second.id, first.id);
  assert.equal(second.bytes, first.bytes);
});

test("Douyin detail response matching accepts current and legacy endpoint variants", () => {
  const expected = TARGET.contentId;
  const response = (url, status = 200) => ({ url: () => url, status: () => status });
  for (const url of [
    `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${expected}`,
    `https://www.douyin.com/aweme/v1/web/aweme/detail?item_id=${expected}`,
    `https://www.douyin.com/aweme/v1/aweme/detail/?group_id=${expected}`,
  ]) assert.equal(webCollectorInternals.isExpectedDouyinDetailResponse(response(url), expected), true, url);
  assert.equal(webCollectorInternals.isExpectedDouyinDetailResponse(response(`https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${expected}`, 403), expected), false);
  assert.equal(webCollectorInternals.isExpectedDouyinDetailResponse(response("https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=other"), expected), false);
});

test("Douyin detail response waiter skips empty 200 bodies until the exact detail arrives", async () => {
  const listeners = new Map();
  const page = {
    on: (event, handler) => listeners.set(event, handler),
    off: (event, handler) => { if (listeners.get(event) === handler) listeners.delete(event); },
  };
  const emit = async (response) => listeners.get("response")?.(response);
  const response = (id, payload) => ({
    url: () => `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${id}`,
    status: () => 200,
    json: async () => payload,
  });
  const expected = TARGET.contentId;
  const pending = webCollectorInternals.waitForDouyinDetailResponse(page, expected, 1000);
  await emit(response(expected, {}));
  await emit(response("other", { aweme_detail: { aweme_id: "other" } }));
  await emit(response(expected, {
    aweme_detail: {
      aweme_id: expected,
      desc: "verified detail",
      video: { duration: 1000, width: 1920, height: 1080 },
    },
  }));
  const result = await pending;
  assert.equal(result.detailFound, true);
  assert.equal(result.metadata.id, expected);
  assert.equal(listeners.has("response"), false);
});

test("browser executable resolution honors an explicit existing path", () => {
  assert.equal(findBrowserExecutable({ YINGYAN_BROWSER_EXECUTABLE: process.execPath }, process.platform), process.execPath);
  assert.equal(findBrowserExecutable({ YINGYAN_BROWSER_EXECUTABLE: "/definitely/missing" }, "unknown"), "");
});

test("ordinary SMS login copy is not mistaken for a security challenge", () => {
  assert.equal(textIndicatesChallenge("手机号登录 获取验证码 验证码登录"), false);
  assert.equal(textIndicatesChallenge("请拖动下方滑块完成验证"), true);
  assert.equal(textIndicatesChallenge("访问过于频繁，请稍后再试"), true);
});

test("QR fallback checks every login image and accepts the current 178px code", async () => {
  const banner = {
    boundingBox: async () => ({ width: 726, height: 86 }),
    screenshot: async () => Buffer.from("banner"),
  };
  const qr = {
    boundingBox: async () => ({ width: 178, height: 178 }),
    screenshot: async () => Buffer.from("current-douyin-qr"),
  };
  const page = {
    $: async () => null,
    $$: async (selector) => selector === "article img" ? [banner, qr] : [],
  };

  const result = await webCollectorInternals.qrCodeFromDouyinPage(page);
  assert.equal(result, `data:image/png;base64,${Buffer.from("current-douyin-qr").toString("base64")}`);
});

test("current Douyin detail responses normalize verified metadata and download permission", () => {
  const normalized = normalizeDouyinApiDetail({
    status_code: 0,
    aweme_detail: {
      aweme_id: TARGET.contentId,
      desc: "PG小子是什么意思？",
      create_time: 1767225600,
      author: { uid: "author-1", sec_uid: "secure-author-1", nickname: "门老师" },
      statistics: { play_count: 120000, digg_count: 8634, comment_count: 219, collect_count: 118, share_count: 72 },
      video_control: { allow_download: true, prevent_download_type: 0 },
      video: {
        duration: 144684,
        width: 3840,
        height: 2160,
        download_addr: { url_list: ["https://www.douyin.com/aweme/v1/play/?video_id=verified"] },
        cover: { url_list: ["https://p3-sign.douyinpic.com/verified.webp"] },
      },
    },
  });
  assert.equal(normalized.metadata.id, TARGET.contentId);
  assert.equal(normalized.metadata.author.nickname, "门老师");
  assert.equal(normalized.metadata.downloadAllowed, true);
  assert.equal(normalized.metadata.durationMs, 144684);
  assert.equal(normalized.metadata.description, "PG小子是什么意思？");
  assert.equal(normalized.metadata.createdAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(normalized.metadata.statistics, {
    playCount: 120000,
    likeCount: 8634,
    commentCount: 219,
    collectCount: 118,
    shareCount: 72,
  });
  assert.deepEqual(normalized.mediaUrls, ["https://www.douyin.com/aweme/v1/play/?video_id=verified"]);

  const prevented = normalizeDouyinApiDetail({
    aweme_detail: {
      aweme_id: TARGET.contentId,
      video_control: { allow_download: true, prevent_download_type: 2 },
      video: {},
    },
  });
  assert.equal(prevented.metadata.downloadAllowed, false);
});

test("media selection keeps the highest MP4 for download and the highest H.264 asset for preview", () => {
  const normalized = normalizeDouyinApiDetail({
    aweme_detail: {
      aweme_id: TARGET.contentId,
      video_control: { allow_download: true, prevent_download_type: 0 },
      video: {
        width: 3840,
        height: 2160,
        download_addr: { url_list: ["https://www.douyin.com/aweme/v1/play/?video_id=fallback-720"] },
        bit_rate: [
          {
            gear_name: "h264_1080p",
            bit_rate: 4300000,
            width: 1918,
            height: 1080,
            format: "mp4",
            play_addr: { url_list: ["https://v3-web.douyinvod.com/h264-1080.mp4"] },
          },
          {
            gear_name: "bytevc1_1440p",
            bit_rate: 3490000,
            width: 2556,
            height: 1440,
            format: "mp4",
            play_addr: { url_list: ["https://v3-web.douyinvod.com/h265-1440.mp4"] },
          },
          {
            gear_name: "h264_dash_2160p",
            bit_rate: 6100000,
            width: 3840,
            height: 2160,
            format: "dash",
            play_addr: { url_list: ["https://www.douyin.com/aweme/v1/play/dash/?video_id=dash-2160"] },
          },
        ],
      },
    },
  });
  const selected = selectDouyinMediaCandidates(normalized.mediaCandidates);
  assert.equal(selected.downloadCandidates[0].url, "https://v3-web.douyinvod.com/h265-1440.mp4");
  assert.equal(selected.downloadCandidates[0].codec, "h265");
  assert.equal(selected.previewCandidates[0].url, "https://v3-web.douyinvod.com/h264-1080.mp4");
  assert.equal(selected.previewCandidates[0].codec, "h264");
  assert.ok(selected.downloadCandidates.every((candidate) => !candidate.isDash));
});

test("web login restarts an existing isolated browser profile after a server restart", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-adopt-"));
  const ownerUserId = "user-restart";
  const userDataDir = path.join(
    dataDirectory,
    "collector-browser-sessions",
    webCollectorInternals.safeOwnerKey(ownerUserId),
    "douyin",
  );
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(path.join(userDataDir, "DevToolsActivePort"), "45678\n/devtools/browser/fake\n");
  const stalePage = new FakePage();
  const page = new FakePage();
  let connectedUrl = "";
  let launchCount = 0;
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
    launch: async () => {
      launchCount += 1;
      if (launchCount === 1) throw new Error(`The browser is already running for ${userDataDir}`);
      return fakeBrowserLaunch(page)();
    },
    connect: async ({ browserURL }) => {
      connectedUrl = browserURL;
      return fakeConnectedBrowser(stalePage, userDataDir);
    },
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const login = await collector.startLogin(ownerUserId, TARGET);
  assert.equal(connectedUrl, "http://127.0.0.1:45678");
  assert.equal(launchCount, 2);
  assert.equal(stalePage.closed, true);
  assert.equal(login.state, "qr_ready");
  assert.match(login.qrCode, /^data:image\/png;base64,/);
  assert.equal(page.lastGotoUrl, "https://www.douyin.com/");
});

test("browser launch failures never expose the local profile path", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-failure-"));
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
    launch: async () => { throw new Error(`The browser is already running for ${dataDirectory}`); },
    connect: async () => { throw new Error("connection failed"); },
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  await assert.rejects(
    collector.startLogin("user-failure", TARGET),
    (error) => error.code === "browser_session_unavailable"
      && !error.message.includes(dataDirectory)
      && /\u5e73\u53f0\u767b\u5f55\u4f1a\u8bdd\u6682\u65f6\u4e0d\u53ef\u7528/.test(error.message),
  );
});

test("web login exposes only a QR state and resumes with backend cookie evidence", async (context) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-web-collector-"));
  const page = new FakePage();
  const collector = new WebDataCollector({
    dataDirectory,
    executablePath: process.execPath,
    launch: fakeBrowserLaunch(page),
    lookup: async () => [{ address: "1.1.1.1", family: 4 }],
    fetchImpl: async () => new Response(new Uint8Array([0, 1, 2, 3]), {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": "4" },
    }),
  });
  context.after(async () => {
    await collector.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const initial = await collector.status("user-1");
  assert.equal(initial.authenticated, false);
  assert.equal(initial.action, "start_web_login");
  assert.equal(initial.qrCode, null);

  const login = await collector.startLogin("user-1", TARGET);
  assert.equal(login.state, "qr_ready");
  assert.match(login.qrCode, /^data:image\/png;base64,/);
  assert.equal(Object.hasOwn(login, "cookies"), false);

  page.cookieRows = [
    { name: "sessionid", value: "server-only", expires: -1 },
    { name: "uid_tt", value: "server-only-user", expires: -1 },
  ];
  const authenticated = await collector.status("user-1");
  assert.equal(authenticated.authenticated, true);
  assert.equal(authenticated.requiresLogin, false);
  assert.equal(authenticated.qrCode, null);

  page.mode = "resolved";
  const result = await collector.resolve("user-1", TARGET);
  assert.equal(result.code, "VIDEO_ARCHIVED");
  assert.equal(result.metadata.id, TARGET.contentId);
  assert.equal(result.metadata.author.nickname, "门老师");
  assert.equal(result.metadata.downloadAllowed, false);
  assert.match(result.localAsset.localUrl, /^\/api\/collector\/media\/[a-f0-9]{64}$/);
  assert.equal(result.downloadAsset.localUrl, result.localAsset.localUrl);
});
