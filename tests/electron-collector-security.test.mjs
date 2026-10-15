import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createRequire } from "node:module";

const mainPath = path.resolve("electron/main.cjs");
const nativeRequire = createRequire(mainPath);
const mainDirectory = path.dirname(mainPath);
const mainSource = fs.readFileSync(mainPath, "utf8");

function loadMainPolicy({ lookup, fetchImpl } = {}) {
  const collectorSession = {
    cookies: { get: async () => [] },
    fetch: fetchImpl || (async () => new Response(null, { status: 404 })),
    getUserAgent: () => "collector-security-test",
    clearCache: async () => {},
    on(event, handler) {
      this.events ||= new Map();
      this.events.set(event, handler);
    },
    setPermissionCheckHandler(handler) {
      this.permissionCheckHandler = handler;
    },
    setPermissionRequestHandler(handler) {
      this.permissionRequestHandler = handler;
    },
  };
  const electronMock = {
    app: {
      disableHardwareAcceleration() {},
      getPath: () => mainDirectory,
      setPath() {},
      on() {},
      setAppUserModelId() {},
      setName() {},
      whenReady: () => ({ then() {} }),
      isPackaged: false,
    },
    BrowserWindow: class BrowserWindow {},
    dialog: {},
    ipcMain: { handle() {} },
    Menu: {},
    protocol: { registerSchemesAsPrivileged() {} },
    shell: {},
    session: { fromPartition: () => collectorSession },
  };
  electronMock.BrowserWindow.fromWebContents = () => null;
  const customRequire = (specifier) => {
    if (specifier === "electron") return electronMock;
    if (specifier === "node:dns") {
      return { promises: { lookup: lookup || (async () => [{ address: "1.1.1.1", family: 4 }]) } };
    }
    return nativeRequire(specifier);
  };
  const module = { exports: {} };
  const appendedSource = `${mainSource}\nmodule.exports.__collectorSecurityTestHooks = {\n`
    + "  COLLECTOR_PLATFORMS, douyinVideoIdFromUrl, fetchAuthenticatedMedia, getCollectorSession, isExternalUrl,\n"
    + "  isPublicNetworkAddress, parseCollectorResolverUrl, parseDouyinMediaUrl,\n"
    + "  parsePlatformLoginNavigationUrl, sanitizeDouyinCoverUrl, selectCollectorMediaCandidates,\n"
    + "  collectorMediaResponseCandidate, douyinLoginLabelMatches,\n"
    + "};\n";
  const wrapper = vm.runInThisContext(
    `(function (exports, require, module, __filename, __dirname) { ${appendedSource}\n})`,
    { filename: mainPath },
  );
  wrapper(module.exports, customRequire, module, mainPath, mainDirectory);
  return { ...module.exports.__collectorSecurityTestHooks, collectorSession };
}

test("collector resolver URLs use the same fixed-link boundary as the backend", () => {
  const previousDevUrl = process.env.ELECTRON_RENDERER_URL;
  process.env.ELECTRON_RENDERER_URL = "http://127.0.0.1:5174";
  try {
    const policy = loadMainPolicy();
    const douyin = policy.COLLECTOR_PLATFORMS.douyin;
    const sample = "https://www.douyin.com/jingxuan?modal_id=7679096768084069641";
    assert.equal(policy.parseCollectorResolverUrl(sample, douyin)?.href, sample);
    assert.equal(
      policy.parseCollectorResolverUrl("https://www.douyin.com/video/7679096768084069641", douyin)?.pathname,
      "/video/7679096768084069641",
    );
    const alternateId = "7664686382040069859";
    const authorProfileUrl = `https://www.douyin.com/user/MS4wLjABAAAAld8ZBkxRCl1efsKNhGjTs65vAUDUnde6uJnPCLS2VJMXdvu7tyCIOGYt2OugGtKk?from_tab_name=main&modal_id=${alternateId}&relation=0&vid=${alternateId}`;
    const searchResultUrl = `https://www.douyin.com/search/%E5%A4%96%E8%B4%B8%E9%80%BB%E8%BE%91?aid=c144e937-ad86-4438-b892-a53d6f34a362&modal_id=${alternateId}&type=general`;
    const selfLikesUrl = `https://www.douyin.com/user/self?from_tab_name=main&modal_id=${alternateId}&showTab=like`;
    assert.ok(policy.parseCollectorResolverUrl(authorProfileUrl, douyin));
    assert.ok(policy.parseCollectorResolverUrl(searchResultUrl, douyin));
    assert.equal(policy.douyinVideoIdFromUrl(new URL(searchResultUrl)), alternateId);
    assert.ok(policy.parseCollectorResolverUrl(selfLikesUrl, douyin));
    assert.equal(policy.douyinVideoIdFromUrl(new URL(authorProfileUrl)), alternateId);
    assert.equal(policy.douyinVideoIdFromUrl(new URL(selfLikesUrl)), alternateId);
    assert.equal(
      policy.parseCollectorResolverUrl(`https://www.douyin.com/user/self?modal_id=${alternateId}&vid=7664686382040069000`, douyin),
      null,
    );

    for (const rejected of [
      "http://www.douyin.com/video/7679096768084069641",
      "https://m.douyin.com/video/7679096768084069641",
      "https://www.douyin.com.evil.example/video/7679096768084069641",
      "https://user:secret@www.douyin.com/video/7679096768084069641",
      "https://www.douyin.com:444/video/7679096768084069641",
      "https://www.douyin.com/video/7679096768084069641/extra",
      "https://www.douyin.com/search/7679096768084069641",
      "https://www.douyin.com/jingxuan?modal_id=not-a-video",
    ]) {
      assert.equal(policy.parseCollectorResolverUrl(rejected, douyin), null, rejected);
    }

    assert.ok(policy.parsePlatformLoginNavigationUrl("https://passport.douyin.com/login", douyin));
    assert.equal(policy.parsePlatformLoginNavigationUrl("http://passport.douyin.com/login", douyin), null);
    assert.equal(policy.parsePlatformLoginNavigationUrl("https://douyin.com.evil.example/login", douyin), null);

    assert.equal(policy.isExternalUrl("http://127.0.0.1:5174/data"), false);
    assert.equal(policy.isExternalUrl("http://127.0.0.1:5174@evil.example/data"), true);
    assert.equal(policy.isExternalUrl("https://127.0.0.1:5174/data"), true);
  } finally {
    if (previousDevUrl === undefined) delete process.env.ELECTRON_RENDERER_URL;
    else process.env.ELECTRON_RENDERER_URL = previousDevUrl;
  }
});

test("desktop login trigger accepts role button/link labels and rejects logout", () => {
  const policy = loadMainPolicy();
  for (const label of ["登录", "登录 / 注册", "立即登录", "扫码登录", "登录账号", "点击登录", "登录后继续"]) {
    assert.equal(policy.douyinLoginLabelMatches(label), true, label);
  }
  assert.equal(policy.douyinLoginLabelMatches("退出登录"), false);
});

test("Douyin media, cover, and public-network policies fail closed", () => {
  const policy = loadMainPolicy();
  assert.ok(policy.parseDouyinMediaUrl("https://www.douyin.com/aweme/v1/play/?video_id=test"));
  assert.ok(policy.parseDouyinMediaUrl("https://www.douyin.com/aweme/v1/play/dash/?video_id=test"));
  assert.ok(policy.parseDouyinMediaUrl("https://v3-web.douyinvod.com/video/tos/cn/file.mp4?sign=test"));
  for (const rejected of [
    "http://v3-web.douyinvod.com/file.mp4",
    "https://v3-web.douyinvod.com.evil.example/file.mp4",
    "https://user:secret@v3-web.douyinvod.com/file.mp4",
    "https://v3-web.douyinvod.com:444/file.mp4",
    "https://www.douyin.com/video/7679096768084069641",
    "https://www.douyin.com/aweme/v1/other/?video_id=test",
    "https://www.douyin.com/aweme/v1/play/dash/extra?video_id=test",
    "https://127.0.0.1/video.mp4",
  ]) {
    assert.equal(policy.parseDouyinMediaUrl(rejected), null, rejected);
  }

  assert.match(
    policy.sanitizeDouyinCoverUrl("https://p3-sign.douyinpic.com/tos-cn-i/test.webp?x=1"),
    /^https:\/\/p3-sign\.douyinpic\.com\//,
  );
  assert.equal(policy.sanitizeDouyinCoverUrl("https://douyinpic.com.evil.example/test.webp"), "");
  assert.equal(policy.sanitizeDouyinCoverUrl("http://p3-sign.douyinpic.com/test.webp"), "");

  for (const address of [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.0.1",
    "198.18.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "fe80::1",
  ]) assert.equal(policy.isPublicNetworkAddress(address), false, address);
  assert.equal(policy.isPublicNetworkAddress("1.1.1.1"), true);
  assert.equal(policy.isPublicNetworkAddress("2606:4700:4700::1111"), true);
});

test("desktop network media capture stays on approved video responses", () => {
  const policy = loadMainPolicy();
  assert.deepEqual(
    policy.collectorMediaResponseCandidate({
      url: "https://v26-web.douyinvod.com/video/clip.mp4",
      statusCode: 206,
      resourceType: "media",
      responseHeaders: { "content-type": ["video/mp4; codecs=avc1"] },
    }),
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
  assert.equal(policy.collectorMediaResponseCandidate({
    url: "https://cdn.evil.example/video.mp4",
    statusCode: 200,
    resourceType: "media",
    responseHeaders: { "content-type": ["video/mp4"] },
  }), null);
  assert.equal(policy.collectorMediaResponseCandidate({
    url: "https://v26-web.douyinvod.com/page",
    statusCode: 200,
    resourceType: "document",
    responseHeaders: { "content-type": ["text/html"] },
  }), null);
});

test("desktop media selection separates highest download quality from compatible preview quality", () => {
  const policy = loadMainPolicy();
  const selected = policy.selectCollectorMediaCandidates([
    { url: "https://v3-web.douyinvod.com/h264-1080.mp4", width: 1918, height: 1080, bitrate: 4300000, codec: "h264", container: "mp4" },
    { url: "https://v3-web.douyinvod.com/h265-1440.mp4", width: 2556, height: 1440, bitrate: 3490000, codec: "h265", container: "mp4" },
    { url: "https://www.douyin.com/aweme/v1/play/dash/?video_id=2160", width: 3840, height: 2160, codec: "h264", container: "dash", isDash: true },
  ]);
  assert.equal(selected.downloadCandidates[0].url, "https://v3-web.douyinvod.com/h265-1440.mp4");
  assert.equal(selected.previewCandidates[0].url, "https://v3-web.douyinvod.com/h264-1080.mp4");
  assert.equal(selected.previewCandidates.some((candidate) => candidate.codec === "h265"), false);
});

test("authenticated media fetch validates DNS and every redirect manually", async () => {
  const calls = [];
  const responses = [
    new Response(null, {
      status: 302,
      headers: { location: "https://v3-web.douyinvod.com/video/final.mp4" },
    }),
    new Response(new Uint8Array([0]), {
      status: 200,
      headers: { "content-type": "video/mp4" },
    }),
  ];
  const policy = loadMainPolicy({
    lookup: async () => [{ address: "1.1.1.1", family: 4 }],
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return responses.shift();
    },
  });
  const result = await policy.fetchAuthenticatedMedia(
    policy.COLLECTOR_PLATFORMS.douyin,
    "https://www.douyin.com/video/7679096768084069641",
    "https://www.douyin.com/aweme/v1/play/?video_id=test",
  );
  assert.equal(result.finalUrl, "https://v3-web.douyinvod.com/video/final.mp4");
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.options.redirect === "manual"));

  const privatePolicy = loadMainPolicy({
    lookup: async () => [
      { address: "1.1.1.1", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ],
    fetchImpl: async () => {
      throw new Error("fetch must not run for private DNS answers");
    },
  });
  await assert.rejects(
    privatePolicy.fetchAuthenticatedMedia(
      privatePolicy.COLLECTOR_PLATFORMS.douyin,
      "https://www.douyin.com/video/7679096768084069641",
      "https://v3-web.douyinvod.com/video.mp4",
    ),
    /not publicly routable/,
  );
});

test("collector sessions deny permissions and cancel page-initiated downloads", () => {
  const policy = loadMainPolicy();
  policy.getCollectorSession(policy.COLLECTOR_PLATFORMS.douyin);
  assert.equal(policy.collectorSession.permissionCheckHandler(), false);
  let permissionGranted = true;
  policy.collectorSession.permissionRequestHandler(null, "media", (allowed) => {
    permissionGranted = allowed;
  });
  assert.equal(permissionGranted, false);
  let prevented = false;
  policy.collectorSession.events.get("will-download")({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});
