import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DataCollectionError,
  assertNoRawPlatformSecrets,
  parseDataCollectionUrl,
  platformAccessState,
  requirePlatformAccess,
  resolveDataCollectionUrl,
} from "../server/data-collection.mjs";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function assertCollectionError(operation, code) {
  assert.throws(operation, (error) => error instanceof DataCollectionError && error.code === code);
}

test("parses supported direct video URLs into stable canonical targets", () => {
  assert.deepEqual(
    parseDataCollectionUrl("https://www.douyin.com/jingxuan?modal_id=7679096768084069641"),
    {
      platform: "douyin",
      platformLabel: "抖音",
      contentType: "video",
      contentId: "7679096768084069641",
      canonicalUrl: "https://www.douyin.com/video/7679096768084069641",
      source: "selected_feed_modal",
      requiresResolution: false,
      redirectCount: 0,
    },
  );
  assert.equal(
    parseDataCollectionUrl("https://www.douyin.com/video/7679096768084069641?utm_source=share").contentId,
    "7679096768084069641",
  );
  assert.equal(parseDataCollectionUrl("https://www.kuaishou.com/short-video/3xfakeVideoId").platform, "kuaishou");
  assert.equal(parseDataCollectionUrl("https://www.xiaohongshu.com/explore/66abcdef1234567890abcdef").platform, "xiaohongshu");
});

test("cleans Xiaohongshu tracking and access parameters into one canonical note URL", () => {
  const noteId = "6a9793f0000000002802f367";
  for (const sourceUrl of [
    `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=ABeOjtjQmapkiwdpsrIyoDx2_Z2Lr5Z8sqE_jMlOyQmmU%3D&xsec_source=pc_search&source=web_explore_feed`,
    `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=ABNq5qzj1-SVoXpd1ecal3CqAQQzK0IIeu1jw25E2VLn0%3D&xsec_source=pc_user`,
  ]) {
    const target = parseDataCollectionUrl(sourceUrl);
    assert.equal(target.platform, "xiaohongshu");
    assert.equal(target.contentId, noteId);
    assert.equal(target.canonicalUrl, `https://www.xiaohongshu.com/explore/${noteId}`);
    assert.equal(target.source, "direct");
    assert.equal(JSON.stringify(target).includes("xsec_token"), false);
  }
});

test("normalizes Xiaohongshu discovery shares and extracts a URL from full share copy", () => {
  const noteId = "6a940f6d000000000302aa5c";
  const explore = parseDataCollectionUrl(
    `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=temporary&xsec_source=pc_feed`,
  );
  const shareCopy = `86 【16寸MacBook Pro 64+1T:M5Pro满血颠峰之作 - 浙外Apple瑶瑶 | 小红书】 😆 PmxDB7Uun46oLkZ 😆 https://www.xiaohongshu.com/discovery/item/${noteId}?source=webshare&xhsshare=pc_web&xsec_token=temporary&xsec_source=pc_share`;
  const discovery = parseDataCollectionUrl(shareCopy);

  assert.equal(explore.contentId, noteId);
  assert.equal(discovery.contentId, noteId);
  assert.equal(explore.canonicalUrl, `https://www.xiaohongshu.com/explore/${noteId}`);
  assert.equal(discovery.canonicalUrl, explore.canonicalUrl);
  assert.equal(discovery.source, "web_share_item");
  assert.equal(JSON.stringify(discovery).includes("xsec_token"), false);
});

test("normalizes Douyin profile modal URLs while retaining their entry context", () => {
  const contentId = "7664686382040069859";
  const authorProfile = parseDataCollectionUrl(
    `https://www.douyin.com/user/MS4wLjABAAAAld8ZBkxRCl1efsKNhGjTs65vAUDUnde6uJnPCLS2VJMXdvu7tyCIOGYt2OugGtKk?from_tab_name=main&modal_id=${contentId}&relation=0&vid=${contentId}`,
  );
  const direct = parseDataCollectionUrl(`https://www.douyin.com/video/${contentId}`);
  const selfLikes = parseDataCollectionUrl(
    `https://www.douyin.com/user/self?from_tab_name=main&modal_id=${contentId}&showTab=like`,
  );

  assert.equal(authorProfile.canonicalUrl, `https://www.douyin.com/video/${contentId}`);
  assert.equal(direct.canonicalUrl, `https://www.douyin.com/video/${contentId}`);
  assert.equal(selfLikes.canonicalUrl, `https://www.douyin.com/video/${contentId}`);
  assert.equal(authorProfile.source, "author_profile_modal");
  assert.equal(direct.source, "direct_video");
  assert.equal(selfLikes.source, "self_profile_likes_modal");
  assert.throws(
    () => parseDataCollectionUrl(`https://www.douyin.com/user/self?modal_id=${contentId}&vid=7664686382040069000`),
    (error) => error instanceof DataCollectionError && error.code === "unsupported_url",
  );
});

test("normalizes Douyin search-result modal URLs to the same video target", () => {
  const contentId = "7615519456950029413";
  const searchResult = parseDataCollectionUrl(
    `https://www.douyin.com/search/%E5%A4%96%E8%B4%B8%E9%80%BB%E8%BE%91?aid=c144e937-ad86-4438-b892-a53d6f34a362&modal_id=${contentId}&type=general`,
  );
  const authorProfile = parseDataCollectionUrl(
    `https://www.douyin.com/user/MS4wLjABAAAArhWYzmaTzgC0laJLR0glLrfO1O_Fz5FOQVEWpsIUuuvl12E37ne4SHbONpgSKrBz?from_tab_name=main&modal_id=${contentId}&vid=${contentId}`,
  );

  assert.equal(searchResult.contentId, contentId);
  assert.equal(searchResult.canonicalUrl, authorProfile.canonicalUrl);
  assert.equal(searchResult.source, "search_result_modal");
  assert.equal(searchResult.contentType, "video");
});

test("Douyin modal_id wins over IDs retained in the background page pathname", () => {
  const selectedContentId = "7432631389599632691";
  const backgroundContentId = "7680952792487415080";
  const modalEntry = parseDataCollectionUrl(
    `https://www.douyin.com/video/${backgroundContentId}/search/%E9%92%9B%E6%9D%AF?aid=38567113-be91-437f-8d6c-cc55795bd1be&modal_id=${selectedContentId}&type=general`,
  );
  const direct = parseDataCollectionUrl(`https://www.douyin.com/video/${selectedContentId}`);

  assert.equal(modalEntry.contentId, selectedContentId);
  assert.equal(modalEntry.canonicalUrl, direct.canonicalUrl);
  assert.equal(modalEntry.source, "search_result_modal");
});

test("normalizes a Douyin self likes index without inventing a video ID", () => {
  assert.deepEqual(
    parseDataCollectionUrl("https://www.douyin.com/user/self?from_tab_name=main&showTab=like"),
    {
      platform: "douyin",
      platformLabel: "抖音",
      contentType: "video_list",
      contentId: null,
      canonicalUrl: "https://www.douyin.com/user/self?showTab=like",
      source: "self_profile_likes_index",
      redirectCount: 0,
      requiresSelection: true,
      requiresResolution: false,
    },
  );
});

test("strict host and URL validation rejects lookalikes and unsupported paths", () => {
  assertCollectionError(
    () => parseDataCollectionUrl("https://www.douyin.com.evil.example/video/7679096768084069641"),
    "unsupported_host",
  );
  assertCollectionError(
    () => parseDataCollectionUrl("https://user:password@www.douyin.com/video/7679096768084069641"),
    "invalid_url",
  );
  assertCollectionError(
    () => parseDataCollectionUrl("http://www.douyin.com/video/7679096768084069641"),
    "invalid_url",
  );
  assertCollectionError(
    () => parseDataCollectionUrl("https://www.douyin.com:444/video/7679096768084069641"),
    "invalid_url",
  );
  assertCollectionError(
    () => parseDataCollectionUrl("https://www.douyin.com/search/7679096768084069641"),
    "unsupported_url",
  );
  assertCollectionError(
    () => parseDataCollectionUrl("https://www.douyin.com/jingxuan?modal_id=not-a-video-id"),
    "unsupported_url",
  );
});

test("short-link resolution follows only manual, same-platform, allowlisted redirects", async () => {
  const requests = [];
  const redirects = new Map([
    ["https://v.douyin.com/first/", "https://v.douyin.com/second/"],
    ["https://v.douyin.com/second/", "https://www.douyin.com/video/7679096768084069641?share_app_name=douyin"],
  ]);
  const target = await resolveDataCollectionUrl("https://v.douyin.com/first/", {
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return new Response(null, { status: 302, headers: { location: redirects.get(url) } });
    },
  });

  assert.equal(target.platform, "douyin");
  assert.equal(target.contentId, "7679096768084069641");
  assert.equal(target.canonicalUrl, "https://www.douyin.com/video/7679096768084069641");
  assert.equal(target.source, "short_redirect");
  assert.equal(target.redirectCount, 2);
  assert.ok(requests.every((request) => request.options.redirect === "manual"));
  assert.ok(requests.every((request) => !JSON.stringify(request).toLowerCase().includes("cookie")));

  await assert.rejects(
    resolveDataCollectionUrl("https://v.douyin.com/escape/", {
      fetchImpl: async () => new Response(null, {
        status: 302,
        headers: { location: "https://www.douyin.com.evil.example/video/7679096768084069641" },
      }),
    }),
    (error) => error instanceof DataCollectionError && error.code === "unsupported_host",
  );
  await assert.rejects(
    resolveDataCollectionUrl("https://v.douyin.com/downgrade/", {
      fetchImpl: async () => new Response(null, {
        status: 302,
        headers: { location: "http://www.douyin.com/video/7679096768084069641" },
      }),
    }),
    (error) => error instanceof DataCollectionError && error.code === "invalid_url",
  );
});

test("resolves a full Douyin app share copy through the official share redirect", async () => {
  const contentId = "7668625180025249899";
  const shareCopy = "0.79 10/17 J@v.SY :2pm YZm:/ 做GEO优化的，是不是都有过这种无力感？ # GEO优化 https://v.douyin.com/1mEQTXB-TB0/ 复制此链接，打开Dou音搜索，直接观看视频！";
  const target = await resolveDataCollectionUrl(shareCopy, {
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: {
        location: `https://www.iesdouyin.com/share/video/${contentId}/?region=CN&share_sign=temporary`,
      },
    }),
  });
  const direct = parseDataCollectionUrl(`https://www.douyin.com/video/${contentId}`);

  assert.equal(target.platform, "douyin");
  assert.equal(target.contentId, contentId);
  assert.equal(target.canonicalUrl, direct.canonicalUrl);
  assert.equal(target.source, "short_redirect");
  assert.equal(target.redirectCount, 1);
});

test("rejects non-video paths on Douyin's official share redirect host", async () => {
  await assert.rejects(
    resolveDataCollectionUrl("https://v.douyin.com/unsafe/", {
      fetchImpl: async () => new Response(null, {
        status: 302,
        headers: { location: "https://www.iesdouyin.com/share/user/7668625180025249899/" },
      }),
    }),
    (error) => error instanceof DataCollectionError && error.code === "unsupported_url",
  );
});

test("platform access gate never trusts renderer-supplied platform session headers", () => {
  assert.deepEqual(platformAccessState("douyin"), {
    state: "login_required",
    requiresLogin: true,
    action: "open_platform_login",
  });
  const forged = platformAccessState("douyin", {
    "x-platform-session-platform": "douyin",
    "x-platform-session-state": "authenticated",
    "x-platform-session-token": "opaque-platform-session-1234567890",
  });
  assert.deepEqual(forged, {
    state: "login_required",
    requiresLogin: true,
    action: "open_platform_login",
  });

  assertCollectionError(() => requirePlatformAccess("douyin"), "login_required");
  assertCollectionError(() => assertNoRawPlatformSecrets({
    url: "https://www.douyin.com/video/7679096768084069641",
    platformCookie: "secret-cookie-value",
  }), "invalid_request");
});

test("collector API parses the sample URL and enforces platform login before resolution", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousAdminPassword = process.env.YINGYAN_ADMIN_PASSWORD;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-data-collection-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  // The application login is password-gated; keep this integration test
  // deterministic without depending on a developer's local password.
  process.env.YINGYAN_ADMIN_PASSWORD = "collector-test-password";
  const originalConsoleError = console.error;
  const errorLogs = [];
  console.error = (...parts) => errorLogs.push(parts.map(String).join(" "));

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?data-collection-test=${Date.now()}`);
  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  const baseUrl = `http://127.0.0.1:${apiPort}`;
  context.after(async () => {
    console.error = originalConsoleError;
    await close(api);
    await closeApiResources();
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousAdminPassword === undefined) delete process.env.YINGYAN_ADMIN_PASSWORD;
    else process.env.YINGYAN_ADMIN_PASSWORD = previousAdminPassword;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const deviceHeaders = {
    ...DESKTOP_ORIGIN_HEADERS,
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": "collector-test-browser",
  };
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...deviceHeaders,
    },
    body: JSON.stringify({ admin: true, password: "collector-test-password" }),
  });
  assert.equal(loginResponse.status, 200);
  const { sessionToken } = await loginResponse.json();
  const authenticatedAppHeaders = {
    "content-type": "application/json",
    ...deviceHeaders,
    "x-session-token": sessionToken,
  };
  const sampleUrl = "https://www.douyin.com/jingxuan?modal_id=7679096768084069641";
  const savedAssetId = "a".repeat(64);

  const parsedResponse = await fetch(`${baseUrl}/api/collector/parse`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl }),
  });
  assert.equal(parsedResponse.status, 200);
  const parsed = await parsedResponse.json();
  assert.equal(parsed.platform, "douyin");
  assert.equal(parsed.contentId, "7679096768084069641");
  assert.equal(parsed.access.state, "login_required");
  assert.equal(parsed.access.action, "start_web_login");
  assert.equal(parsed.access.mode, "smart");
  assert.equal(parsed.access.transport, "cdp_headless_browser");

  const traditionalParsedResponse = await fetch(`${baseUrl}/api/collector/parse`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl, mode: "traditional" }),
  });
  assert.equal(traditionalParsedResponse.status, 200);
  const traditionalParsed = await traditionalParsedResponse.json();
  assert.equal(traditionalParsed.canonicalUrl, "https://www.douyin.com/video/7679096768084069641");
  assert.equal(traditionalParsed.access.mode, "traditional");
  assert.equal(traditionalParsed.access.transport, "web_managed_browser");

  const invalidModeResponse = await fetch(`${baseUrl}/api/collector/parse`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl, mode: "legacy" }),
  });
  assert.equal(invalidModeResponse.status, 400);
  assert.equal((await invalidModeResponse.json()).code, "invalid_collector_mode");

  const likesListUrl = "https://www.douyin.com/user/self?from_tab_name=main&showTab=like";
  const likesListParsedResponse = await fetch(`${baseUrl}/api/collector/parse`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: likesListUrl }),
  });
  assert.equal(likesListParsedResponse.status, 200);
  const likesListParsed = await likesListParsedResponse.json();
  assert.equal(likesListParsed.contentId, null);
  assert.equal(likesListParsed.canonicalUrl, "https://www.douyin.com/user/self?showTab=like");
  assert.equal(likesListParsed.requiresSelection, true);

  const likesListResolveResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: likesListUrl }),
  });
  assert.equal(likesListResolveResponse.status, 400);
  assert.equal((await likesListResolveResponse.json()).code, "content_selection_required");

  const savedRecordResponse = await fetch(`${baseUrl}/api/collector/records`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({
      url: sampleUrl,
      result: {
        ok: false,
        state: "download_not_allowed",
        code: "DOWNLOAD_NOT_ALLOWED",
        metadata: {
          id: "7679096768084069641",
          title: "测试作品",
          description: "可持久化的视频简介",
          author: { nickname: "测试作者" },
          statistics: { playCount: 123, likeCount: 45, commentCount: 6, collectCount: 7, shareCount: 8 },
          downloadAllowed: false,
          canonicalUrl: "https://attacker.example/forged",
          coverUrl: "https://attacker.example/forged-cover.webp",
        },
        localAsset: { localUrl: "https://v3-web.douyinvod.com/signed.mp4" },
        downloadAsset: {
          id: savedAssetId,
          localUrl: `/api/collector/media/${savedAssetId}`,
          fileName: `${savedAssetId}.mp4`,
          mimeType: "video/mp4",
        },
      },
    }),
  });
  assert.equal(savedRecordResponse.status, 201);
  const savedRecord = (await savedRecordResponse.json()).record;
  assert.equal(savedRecord.result.metadata.title, "测试作品");
  assert.equal(savedRecord.result.metadata.canonicalUrl, "https://www.douyin.com/video/7679096768084069641");
  assert.equal(savedRecord.result.metadata.coverUrl, "");
  assert.equal(savedRecord.result.localAsset, null);
  assert.equal(savedRecord.result.downloadAsset.id, savedAssetId);
  fs.writeFileSync(path.join(dataDirectory, "collector-media", `${savedAssetId}.mp4`), Buffer.from("collector-media-test"));

  const recordsResponse = await fetch(`${baseUrl}/api/collector/records`, {
    headers: authenticatedAppHeaders,
  });
  assert.equal(recordsResponse.status, 200);
  const records = (await recordsResponse.json()).records;
  assert.equal(records.length, 1);
  assert.equal(records[0].contentId, "7679096768084069641");
  const savedMediaResponse = await fetch(`${baseUrl}/api/collector/media/${savedAssetId}`, { headers: authenticatedAppHeaders });
  assert.equal(savedMediaResponse.status, 200);

  const deleteRecordResponse = await fetch(`${baseUrl}/api/collector/records/${encodeURIComponent(savedRecord.id)}`, {
    method: "DELETE",
    headers: authenticatedAppHeaders,
  });
  assert.equal(deleteRecordResponse.status, 200, JSON.stringify(await deleteRecordResponse.clone().json()));
  assert.equal((await deleteRecordResponse.json()).id, savedRecord.id);
  const deletedRecordResponse = await fetch(`${baseUrl}/api/collector/records`, { headers: authenticatedAppHeaders });
  assert.deepEqual((await deletedRecordResponse.json()).records, []);
  const deletedMediaResponse = await fetch(`${baseUrl}/api/collector/media/${savedAssetId}`, { headers: authenticatedAppHeaders });
  assert.equal(deletedMediaResponse.status, 404);
  const repeatedDeleteResponse = await fetch(`${baseUrl}/api/collector/records/${encodeURIComponent(savedRecord.id)}`, {
    method: "DELETE",
    headers: authenticatedAppHeaders,
  });
  assert.equal(repeatedDeleteResponse.status, 404);

  const missingLoginResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl }),
  });
  assert.equal(missingLoginResponse.status, 428);
  assert.deepEqual(await missingLoginResponse.json(), {
    error: "请先登录抖音后再提取视频",
    code: "login_required",
    platform: "douyin",
    action: "start_web_login",
  });

  const verificationResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: {
      ...authenticatedAppHeaders,
      "x-platform-session-platform": "douyin",
      "x-platform-session-state": "verification_required",
    },
    body: JSON.stringify({ url: sampleUrl }),
  });
  assert.equal(verificationResponse.status, 428);
  assert.equal((await verificationResponse.json()).code, "login_required");

  const opaqueToken = "opaque-platform-session-1234567890";
  const authenticatedPlatformResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: {
      ...authenticatedAppHeaders,
      "x-platform-session-platform": "douyin",
      "x-platform-session-state": "authenticated",
      "x-platform-session-token": opaqueToken,
    },
    body: JSON.stringify({ url: sampleUrl }),
  });
  assert.equal(authenticatedPlatformResponse.status, 428);
  assert.equal((await authenticatedPlatformResponse.json()).code, "login_required");

  const clearLoginResponse = await fetch(`${baseUrl}/api/collector/login/clear`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ platform: "douyin", mode: "smart" }),
  });
  assert.equal(clearLoginResponse.status, 200);
  const clearedLogin = await clearLoginResponse.json();
  assert.equal(clearedLogin.state, "login_cleared");
  assert.equal(clearedLogin.authenticated, false);
  assert.equal(clearedLogin.mode, "smart");

  const rawSecret = "must-never-appear-in-logs";
  const rejectedSecretResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl, cookie: rawSecret }),
  });
  assert.equal(rejectedSecretResponse.status, 400);
  assert.equal((await rejectedSecretResponse.json()).code, "invalid_request");

  const nestedSecretResponse = await fetch(`${baseUrl}/api/collector/resolve`, {
    method: "POST",
    headers: authenticatedAppHeaders,
    body: JSON.stringify({ url: sampleUrl, headers: { Authorization: rawSecret } }),
  });
  assert.equal(nestedSecretResponse.status, 400);
  assert.equal((await nestedSecretResponse.json()).code, "invalid_request");
  assert.doesNotMatch(errorLogs.join("\n"), new RegExp(`${rawSecret}|${opaqueToken}`));

  const { listAuditEvents } = await import("../server/store.mjs");
  const auditPayload = JSON.stringify(listAuditEvents({
    action: "data_collection.video.resolve",
    limit: 20,
  }));
  assert.doesNotMatch(auditPayload, new RegExp(`${rawSecret}|${opaqueToken}`));
  assert.match(auditPayload, /7679096768084069641/);
});
