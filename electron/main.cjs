const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  shell,
  session: electronSession,
} = require("electron");
const { launchLocalApi } = require("./local-api.cjs");
const { rollbackDesktopMigration } = require("./desktop-data.cjs");
const { discoverDesktopStorage, inspectDesktopStorageDirectory, saveDesktopStorageChoice, migrationOptionsForSelection } = require("./desktop-storage.cjs");
const { collectorMediaReference, collectorMediaFileName, requestCollectorMedia, saveCollectorMediaToPath } = require("./collector-media-save.cjs");
const { Worker } = require("node:worker_threads");
const { createHash, randomBytes } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { promises: dns } = require("node:dns");
const fs = require("node:fs");
const { BlockList, isIP } = require("node:net");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const APP_ID = "com.yingyan.ai";
const GPU_FALLBACK_ARG = "--yingyan-disable-gpu-fallback";
const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const SMOKE_MODE = process.env.ELECTRON_SMOKE === "1" && Boolean(process.env.ELECTRON_SMOKE_DATA_DIR);
const COLLECTOR_MEDIA_SCHEME = "yingyan-media";
const MAX_COLLECTOR_MEDIA_BYTES = 1024 * 1024 * 1024;
const MAX_COLLECTOR_MEDIA_REDIRECTS = 4;
const COLLECTOR_PLATFORMS = Object.freeze({
  douyin: Object.freeze({
    id: "douyin",
    label: "抖音",
    partition: "persist:collector-douyin",
    loginUrl: "https://www.douyin.com/",
    cookieProbeUrl: "https://www.douyin.com/",
    directHosts: Object.freeze(["douyin.com", "www.douyin.com"]),
    allowedDomains: Object.freeze(["douyin.com"]),
    loginWindowSupported: true,
    authCookieGroups: Object.freeze([
      Object.freeze(["sessionid", "sessionid_ss", "sid_tt", "sid_guard"]),
      Object.freeze(["uid_tt", "uid_tt_ss", "passport_auth_status", "passport_auth_status_ss"]),
    ]),
  }),
  kuaishou: Object.freeze({
    id: "kuaishou",
    label: "快手",
    partition: "persist:collector-kuaishou",
    loginUrl: "https://www.kuaishou.com/",
    cookieProbeUrl: "https://www.kuaishou.com/",
    directHosts: Object.freeze(["kuaishou.com", "www.kuaishou.com"]),
    allowedDomains: Object.freeze(["kuaishou.com"]),
    loginWindowSupported: false,
    authCookieGroups: Object.freeze([
      Object.freeze(["userId"]),
      Object.freeze(["passToken", "kuaishou.server.web_st"]),
    ]),
  }),
  xiaohongshu: Object.freeze({
    id: "xiaohongshu",
    label: "小红书",
    partition: "persist:collector-xiaohongshu",
    loginUrl: "https://www.xiaohongshu.com/",
    cookieProbeUrl: "https://www.xiaohongshu.com/",
    directHosts: Object.freeze(["xiaohongshu.com", "www.xiaohongshu.com"]),
    allowedDomains: Object.freeze(["xiaohongshu.com", "xhslink.com"]),
    loginWindowSupported: false,
    authCookieGroups: Object.freeze([
      Object.freeze(["web_session"]),
    ]),
  }),
});

let apiProcess;
let apiRuntime;
let localApiError = "";
let quitting = false;
let gpuFallbackRestartStarted = false;
let gpuProcessCrashedDuringStartup = false;
let rendererProcessGoneDuringStartup = false;
let mainWindow;
const localApiOriginToken = randomBytes(32).toString("hex");
// Keep the renderer bridge empty until the embedded API reports its actual
// random loopback port. Passing the old fixed-port fallback here creates a
// startup race where the first requests fail before the API is ready.
let localApiUrl = process.env.ELECTRON_API_EXTERNAL === "1"
  ? (process.env.YINGYAN_API_URL || "http://127.0.0.1:8234") : "";
const platformLoginOperations = new Map();
const hardenedCollectorSessions = new WeakSet();
const collectorPreviewHandles = new Map();
const savedCollectorMediaPaths = new Map();
const nativeCollectorOperations = new Set();
const COLLECTOR_PREVIEW_TTL = 60 * 60 * 1000;

const NON_PUBLIC_NETWORKS = new BlockList();
[
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].forEach(([network, prefix]) => NON_PUBLIC_NETWORKS.addSubnet(network, prefix, "ipv4"));
[
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:2::", 48],
  ["2001:10::", 28],
  ["2001:20::", 28],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
].forEach(([network, prefix]) => NON_PUBLIC_NETWORKS.addSubnet(network, prefix, "ipv6"));

protocol.registerSchemesAsPrivileged([
  {
    scheme: COLLECTOR_MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: false,
      corsEnabled: false,
      stream: true,
    },
  },
]);

app.setName("whaleops");
if (SMOKE_MODE && process.env.ELECTRON_SMOKE_APP_DATA_DIR) {
  const smokeAppData = path.resolve(process.env.ELECTRON_SMOKE_APP_DATA_DIR);
  fs.mkdirSync(smokeAppData, { recursive: true });
  app.setPath("appData", smokeAppData);
}

// Keep the legacy folder name only as a migration lookup. It is not exposed
// as a product name and must remain readable so existing installations retain
// their database, media and encrypted settings after the whaleops rename.
const defaultUserDataPath = path.join(app.getPath("appData"), "whaleops");
const storageConfigPath = path.join(defaultUserDataPath, "storage-location.json");
function readConfiguredStoragePath() {
  try {
    const value = JSON.parse(fs.readFileSync(storageConfigPath, "utf8"));
    return typeof value?.dataDirectory === "string" && path.isAbsolute(value.dataDirectory)
      ? value.dataDirectory : "";
  } catch { return ""; }
}
let desktopStorageError, desktopRollbackResult;
const desktopStorageOptions = { appData: app.getPath("appData"), env: { WHALEOPS_LEGACY_DATA_DIR: process.env.WHALEOPS_LEGACY_DATA_DIR } };
const managedStorageEnabled = (app.isPackaged && !SMOKE_MODE)
  || (SMOKE_MODE && process.env.ELECTRON_SMOKE_STORAGE_FLOW === "1" && Boolean(process.env.ELECTRON_SMOKE_APP_DATA_DIR));
const maintenanceRequested = process.argv.includes("--manage-data");
// Chromium cache, single-instance lock and UI diagnostics must not occupy or
// populate a business source/target, even when no workspace has been chosen.
const desktopShellDirectory = path.join(app.getPath("appData"), ".whaleops-desktop");
const storageChoiceFile = path.join(desktopShellDirectory, "storage-choice.json");
let desktopStorageSnapshot, storageOperation = false, storageProgress = "", storageActionError = "", startingApi = false;
let activeDataDirectory = "", activeDatabaseName = "whaleops.db";
let activeDatabaseOpenMode = managedStorageEnabled ? "existing" : "default";
const pickedStorageCandidates = new Map();
if (managedStorageEnabled) {
  try {
    if (process.argv.includes("--rollback-data")) {
      desktopRollbackResult = rollbackDesktopMigration(defaultUserDataPath);
    }
    desktopStorageSnapshot = discoverDesktopStorage({ ...desktopStorageOptions, configFile: storageChoiceFile });
    if (desktopStorageSnapshot.status === "ready") {
      activeDataDirectory = desktopStorageSnapshot.dataDirectory;
      activeDatabaseName = desktopStorageSnapshot.databaseName;
    }
  }
  catch (error) { desktopStorageError = error; }
  fs.mkdirSync(desktopShellDirectory, { recursive: true, mode: 0o700 });
  app.setPath("userData", desktopShellDirectory);
  app.setPath("sessionData", desktopShellDirectory);
} else {
  // Dev previews and the regular smoke retain their explicit isolated/default
  // runtime. They cannot migrate/select production storage via desktop IPC.
  activeDataDirectory = SMOKE_MODE ? path.resolve(process.env.ELECTRON_SMOKE_DATA_DIR)
    : readConfiguredStoragePath() || defaultUserDataPath;
  app.setPath("userData", activeDataDirectory);
}
const businessDataDirectory = () => {
  if (!activeDataDirectory) throw new Error("尚未选择工作台数据目录，请在登录页管理数据；未创建空数据库。");
  return activeDataDirectory;
};
app.setAppUserModelId(APP_ID);

const GPU_FALLBACK_MARKER_PATH = path.join(app.getPath("userData"), "desktop-gpu-fallback.json");
const GPU_FALLBACK_ACTIVE = process.argv.includes(GPU_FALLBACK_ARG) || fs.existsSync(GPU_FALLBACK_MARKER_PATH);
const DISABLE_HARDWARE_ACCELERATION = GPU_FALLBACK_ACTIVE
  || (SMOKE_MODE && process.env.ELECTRON_SMOKE_DISABLE_HARDWARE_ACCELERATION !== "0");
const RENDERER_DIAGNOSTICS_PATH = path.join(app.getPath("userData"), "desktop-renderer.log");
if (DISABLE_HARDWARE_ACCELERATION) app.disableHardwareAcceleration();

function redactRendererDiagnostic(value) {
  return String(value ?? "")
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}\b/gi, "[redacted]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret)\s*[:=]\s*)[^,\s;]+/gi, "$1[redacted]")
    .replace(/([?&](?:key|token|password|secret)=)[^&#\s]+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 800);
}

function rendererDiagnosticSource(value) {
  try {
    const source = new URL(String(value || ""));
    const tail = source.pathname.split("/").filter(Boolean).slice(-4).join("/");
    return `${source.protocol}//${source.host}/${tail}`;
  } catch {
    return redactRendererDiagnostic(value).slice(-180);
  }
}

function writeRendererDiagnostic(eventName, details = {}) {
  try {
    fs.mkdirSync(path.dirname(RENDERER_DIAGNOSTICS_PATH), { recursive: true });
    const record = { at: new Date().toISOString(), event: eventName, ...details };
    fs.appendFileSync(RENDERER_DIAGNOSTICS_PATH, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  } catch {
    // Diagnostics must never prevent the desktop app from starting.
  }
}

function safeRendererMessage(value) {
  return redactRendererDiagnostic(value);
}

function showStartupFallbackMessage(window, message, detail = "") {
  if (!window || window.isDestroyed()) return;
  const messageLiteral = JSON.stringify(safeRendererMessage(message));
  const detailLiteral = JSON.stringify(safeRendererMessage(detail));
  void window.webContents.executeJavaScript(`(() => {
    const message = document.getElementById("desktop-startup-message");
    const detail = document.getElementById("desktop-startup-detail");
    if (message) message.textContent = ${messageLiteral};
    if (detail) detail.textContent = ${detailLiteral};
  })()`).catch(() => {});
}

async function retryRendererWithSoftwareGraphics(window, reason) {
  if (gpuFallbackRestartStarted || quitting) return;
  gpuFallbackRestartStarted = true;
  writeRendererDiagnostic("renderer-startup-failed", { reason: safeRendererMessage(reason), gpuFallbackActive: GPU_FALLBACK_ACTIVE });

  if (GPU_FALLBACK_ACTIVE) {
    try { fs.rmSync(GPU_FALLBACK_MARKER_PATH, { force: true }); } catch {}
    writeRendererDiagnostic("renderer-startup-failed-after-gpu-fallback", {});
    showStartupFallbackMessage(window, "界面仍未能加载", "请将本机数据目录中的 desktop-renderer.log 提供给支持人员。");
    if (!SMOKE_MODE) {
      dialog.showErrorBox("鲸鱼 AI 界面启动失败", `已尝试兼容图形模式，但界面仍未能加载。\n诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
    }
    return;
  }

  // Windows packaged builds can hit the same Chromium GPU startup failure as
  // macOS.  Keep development/smoke runs visible for diagnostics, but allow
  // the one-time persisted software-rendering restart on both desktop OSes.
  if (!app.isPackaged || SMOKE_MODE) {
    showStartupFallbackMessage(window, "界面没有正常启动", `诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
    if (!SMOKE_MODE) dialog.showErrorBox("鲸鱼 AI 界面启动失败", `界面没有正常启动。\n诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
    return;
  }

  showStartupFallbackMessage(window, "检测到显示初始化异常，正在切换兼容模式重启…");
  try {
    fs.mkdirSync(path.dirname(GPU_FALLBACK_MARKER_PATH), { recursive: true });
    fs.writeFileSync(GPU_FALLBACK_MARKER_PATH, JSON.stringify({ enabledAt: new Date().toISOString(), reason: safeRendererMessage(reason) }) + "\n", { mode: 0o600 });
    const args = process.argv.slice(1).filter(argument => argument !== GPU_FALLBACK_ARG);
    args.push(GPU_FALLBACK_ARG);
    quitting = true;
    await apiRuntime?.stop();
    app.releaseSingleInstanceLock();
    app.relaunch({ args });
    app.exit(0);
  } catch (error) {
    quitting = false;
    try { fs.rmSync(GPU_FALLBACK_MARKER_PATH, { force: true }); } catch {}
    writeRendererDiagnostic("gpu-fallback-restart-failed", { message: safeRendererMessage(error?.message) });
    showStartupFallbackMessage(window, "兼容模式重启失败", `诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
    dialog.showErrorBox("鲸鱼 AI 无法自动修复显示", `兼容模式重启失败。\n诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
  }
}

app.on("child-process-gone", (_event, details = {}) => {
  const type = safeRendererMessage(details.type || "unknown");
  const reason = safeRendererMessage(details.reason || "unknown");
  if (type === "GPU") gpuProcessCrashedDuringStartup = true;
  if (type === "GPU" || reason !== "clean-exit") {
    writeRendererDiagnostic("child-process-gone", {
      type,
      reason,
      exitCode: Number.isFinite(details.exitCode) ? details.exitCode : null,
    });
  }
});

function isExternalUrl(url) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (!["http:", "https:"].includes(target.protocol)) return false;
  if (!DEV_URL) return true;
  try {
    return target.origin !== new URL(DEV_URL).origin;
  } catch {
    return true;
  }
}

function getCollectorPlatform(platform) {
  if (typeof platform !== "string") return null;
  return COLLECTOR_PLATFORMS[platform.trim().toLowerCase()] || null;
}

function hostnameMatchesPlatform(hostname, platform) {
  const normalizedHostname = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return platform.allowedDomains.some(
    (domain) => normalizedHostname === domain || normalizedHostname.endsWith(`.${domain}`),
  );
}

function parseHttpsPlatformUrl(value, platform, { exactHosts = false } = {}) {
  if (typeof value !== "string" || !value.trim() || value.length > 8192) return null;

  try {
    const parsed = new URL(value.trim());
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const hostAllowed = exactHosts
      ? platform.directHosts.includes(hostname)
      : hostnameMatchesPlatform(hostname, platform);
    if (!hostAllowed) return null;
    parsed.hash = "";
    return parsed;
  } catch {
    return null;
  }
}

function parsePlatformLoginNavigationUrl(value, platform) {
  return parseHttpsPlatformUrl(value, platform);
}

function normalizeDouyinLoginLabel(value) {
  return String(value || "").replace(/[\s\u200b]+/g, "").trim();
}

function douyinLoginLabelMatches(value) {
  return /^(?:登录|登录\/注册|立即登录|扫码登录|登录账号|点击登录|登录后继续)$/.test(
    normalizeDouyinLoginLabel(value),
  );
}

function parseCollectorResolverUrl(value, platform) {
  const parsed = parseHttpsPlatformUrl(value, platform, { exactHosts: true });
  if (!parsed) return null;

  if (platform.id === "douyin") {
    const videoId = douyinVideoIdFromUrl(parsed);
    return videoId ? parsed : null;
  }
  if (platform.id === "kuaishou") {
    return /^\/short-video\/[A-Za-z0-9_-]{5,80}\/?$/.test(parsed.pathname) ? parsed : null;
  }
  if (platform.id === "xiaohongshu") {
    return /^\/explore\/[A-Za-z0-9_-]{5,80}\/?$/.test(parsed.pathname) ? parsed : null;
  }
  return null;
}

function douyinVideoIdFromUrl(url) {
  if (!url) return "";
  const directVideoId = /^\/video\/(\d{5,32})\/?$/.exec(url.pathname)?.[1] || "";
  if (directVideoId) return directVideoId;
  const modalId = url.searchParams.get("modal_id");
  const videoId = url.searchParams.get("vid") || "";
  if (!/^\d{5,32}$/.test(modalId || "") || (videoId && videoId !== modalId)) return "";
  if (
    /^\/jingxuan\/?$/.test(url.pathname)
    || /^\/search\/[^/]+\/?$/.test(url.pathname)
    || /^\/user\/[^/]{1,240}\/?$/.test(url.pathname)
  ) return modalId;
  return "";
}

function getCollectorSession(platform) {
  const platformSession = electronSession.fromPartition(platform.partition, { cache: false });
  if (!hardenedCollectorSessions.has(platformSession)) {
    hardenedCollectorSessions.add(platformSession);
    // Drop only the HTTP cache; persistent platform login remains intact.
    void platformSession.clearCache().catch(() => {});
    platformSession.setPermissionCheckHandler(() => false);
    platformSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    platformSession.on("will-download", (event) => event.preventDefault());
  }
  return platformSession;
}

function cookieIsActive(cookie) {
  if (!cookie || !cookie.value) return false;
  return !cookie.expirationDate || cookie.expirationDate > Date.now() / 1000;
}

async function getPlatformLoginStatus(platformId) {
  const platform = getCollectorPlatform(platformId);
  const checkedAt = new Date().toISOString();

  if (!platform) {
    return {
      ok: false,
      platform: typeof platformId === "string" ? platformId : null,
      supported: false,
      authenticated: false,
      state: "unsupported",
      reason: "unsupported-platform",
      checkedAt,
    };
  }

  try {
    const cookies = await getCollectorSession(platform).cookies.get({ url: platform.cookieProbeUrl });
    const activeCookieNames = new Set(
      cookies.filter(cookieIsActive).map((cookie) => cookie.name),
    );
    const evidence = platform.authCookieGroups.map(
      (group) => group.some((cookieName) => activeCookieNames.has(cookieName)),
    );
    const authenticated = evidence.every(Boolean);

    return {
      ok: true,
      platform: platform.id,
      platformLabel: platform.label,
      supported: true,
      loginWindowSupported: platform.loginWindowSupported,
      loginWindowOpen: platformLoginOperations.has(platform.id),
      authenticated,
      state: authenticated ? "authenticated" : "login_required",
      reason: authenticated ? "auth-cookie-evidence-present" : "auth-cookie-evidence-missing",
      evidence: {
        requiredGroups: evidence.length,
        satisfiedGroups: evidence.filter(Boolean).length,
      },
      checkedAt,
    };
  } catch (error) {
    return {
      ok: false,
      platform: platform.id,
      platformLabel: platform.label,
      supported: true,
      loginWindowSupported: platform.loginWindowSupported,
      loginWindowOpen: platformLoginOperations.has(platform.id),
      authenticated: false,
      state: "error",
      reason: "cookie-read-failed",
      message: error.message,
      checkedAt,
    };
  }
}

function createPlatformLoginWindow(platform, parentWindow, manualVerification) {
  const platformSession = getCollectorSession(platform);
  const loginWindow = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 820,
    minHeight: 640,
    show: false,
    parent: parentWindow && !parentWindow.isDestroyed() ? parentWindow : undefined,
    modal: false,
    backgroundColor: "#ffffff",
    title: manualVerification
      ? `完成${platform.label}安全验证`
      : `登录${platform.label}以继续提取`,
    autoHideMenuBar: true,
    webPreferences: {
      session: platformSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      safeDialogs: true,
    },
  });

  loginWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (parsePlatformLoginNavigationUrl(url, platform)) loginWindow.loadURL(url).catch(() => {});
    return { action: "deny" };
  });

  const keepNavigationOnPlatform = (event, url) => {
    if (!parsePlatformLoginNavigationUrl(url, platform)) event.preventDefault();
  };
  loginWindow.webContents.on("will-navigate", keepNavigationOnPlatform);
  loginWindow.webContents.on("will-redirect", keepNavigationOnPlatform);
  loginWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  loginWindow.once("ready-to-show", () => {
    loginWindow.show();
    loginWindow.focus();
  });

  return loginWindow;
}

async function clickDouyinLoginTrigger(webContents) {
  if (!webContents?.executeJavaScript) return false;
  return webContents.executeJavaScript(`(() => {
    const visible = (element) => {
      if (!element) return false;
      const bounds = element.getBoundingClientRect?.();
      const style = getComputedStyle(element);
      return Boolean(bounds && bounds.width > 0 && bounds.height > 0
        && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0);
    };
    const normalize = (value) => String(value || "").replace(/[\\s\\u200b]+/g, "").trim();
    const matches = (value) => /^(?:登录|登录\\/注册|立即登录|扫码登录|登录账号|点击登录|登录后继续)$/.test(normalize(value));
    const candidates = [...document.querySelectorAll('button, [role="button"], a, [role="link"]')]
      .filter(visible)
      .map((element, index) => {
        const text = normalize(element.textContent);
        const aria = normalize(element.getAttribute("aria-label"));
        const title = normalize(element.getAttribute("title"));
        if (![text, aria, title].some(matches)) return null;
        const exactText = matches(text);
        const role = element.getAttribute("role");
        const score = (exactText ? 0 : 1) + (role === "button" || element.tagName === "BUTTON" ? 0 : 2);
        return { element, index, score };
      })
      .filter(Boolean)
      .sort((left, right) => left.score - right.score || left.index - right.index);
    const trigger = candidates[0]?.element;
    if (!trigger) return false;
    trigger.click();
    return true;
  })()`, true).catch(() => false);
}

async function openPlatformLogin(input, parentWindow) {
  const loginRequest = typeof input === "string" ? { platform: input } : input || {};
  const platformId = loginRequest.platform;
  const platform = getCollectorPlatform(platformId);
  if (!platform) return getPlatformLoginStatus(platformId);

  const manualVerification = loginRequest.force === true;
  const requestedTarget = parseCollectorResolverUrl(loginRequest.url, platform);
  if (loginRequest.url != null && !requestedTarget) {
    return {
      ok: false,
      platform: platform.id,
      opened: false,
      state: "invalid_url",
      reason: "invalid-platform-url",
    };
  }
  const targetUrl = requestedTarget?.href || platform.loginUrl;

  if (!platform.loginWindowSupported) {
    return {
      ...(await getPlatformLoginStatus(platform.id)),
      ok: false,
      opened: false,
      state: "login_window_unsupported",
      reason: "login-window-not-implemented",
    };
  }

  const existingStatus = await getPlatformLoginStatus(platform.id);
  if (existingStatus.authenticated && !manualVerification) {
    return { ...existingStatus, opened: false, completed: "already_authenticated" };
  }

  const existingOperation = platformLoginOperations.get(platform.id);
  if (existingOperation) {
    if (!existingOperation.window.isDestroyed()) {
      if (manualVerification && requestedTarget) {
        existingOperation.window.loadURL(targetUrl).catch(() => {});
      }
      existingOperation.window.show();
      existingOperation.window.focus();
    }
    return existingOperation.promise;
  }

  const loginWindow = createPlatformLoginWindow(platform, parentWindow, manualVerification);
  if (platform.id === "douyin" && !manualVerification) {
    // Douyin currently renders the login affordance as a link with nested
    // spans in some desktop builds and as a role=button in others. Clicking
    // it after each document load keeps the visible login window useful while
    // leaving navigation and domain restrictions unchanged.
    loginWindow.webContents.on("did-finish-load", () => {
      clickDouyinLoginTrigger(loginWindow.webContents).catch(() => {});
    });
  }
  let checking = false;
  let terminalError = "";
  let interval;
  let resolveOperation;
  const operationPromise = new Promise((resolve) => {
    resolveOperation = resolve;
  });

  platformLoginOperations.set(platform.id, {
    window: loginWindow,
    promise: operationPromise,
  });

  const checkForLogin = async () => {
    if (checking || loginWindow.isDestroyed()) return;
    checking = true;
    try {
      const status = await getPlatformLoginStatus(platform.id);
      if (!manualVerification && status.authenticated && !loginWindow.isDestroyed()) loginWindow.close();
    } finally {
      checking = false;
    }
  };

  interval = setInterval(checkForLogin, 1200);
  loginWindow.webContents.on("did-navigate", checkForLogin);
  loginWindow.webContents.on("did-navigate-in-page", checkForLogin);
  loginWindow.once("closed", async () => {
    clearInterval(interval);
    platformLoginOperations.delete(platform.id);
    const status = await getPlatformLoginStatus(platform.id);
    resolveOperation({
      ...status,
      ok: terminalError ? false : status.ok,
      opened: true,
      mode: manualVerification ? "manual_verification" : "login",
      completed: terminalError
        ? "error"
        : manualVerification
          ? "verification_window_closed"
          : status.authenticated
            ? "authenticated"
            : "closed",
      ...(terminalError ? { state: "error", reason: "login-window-load-failed", message: terminalError } : {}),
    });
  });

  loginWindow.loadURL(targetUrl).catch((error) => {
    terminalError = error.message;
    if (!loginWindow.isDestroyed()) loginWindow.close();
  });

  return operationPromise;
}

function getCollectorMediaDirectory() {
  return path.join(businessDataDirectory(), "collector-media");
}

function mediaMimeType(fileName) {
  if (fileName.endsWith(".webm")) return "video/webm";
  if (fileName.endsWith(".mov")) return "video/quicktime";
  return "video/mp4";
}

function resolveCollectorMediaUrl(value) {
  try {
    const parsed = new URL(value);
    const fileName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    if (
      parsed.protocol !== `${COLLECTOR_MEDIA_SCHEME}:`
      || parsed.hostname !== "asset"
      || !/^[a-f0-9]{64}\.(mp4|webm|mov)$/.test(fileName)
    ) {
      return null;
    }

    const mediaDirectory = getCollectorMediaDirectory();
    const filePath = path.join(mediaDirectory, fileName);
    return path.dirname(filePath) === mediaDirectory ? { fileName, filePath } : null;
  } catch {
    return null;
  }
}

function parseByteRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return false;

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return false;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
    return false;
  }
  return { start, end: Math.min(end, size - 1) };
}

function registerCollectorMediaProtocol() {
  protocol.handle(COLLECTOR_MEDIA_SCHEME, async (request) => {
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    }
    const previewMatch = /^yingyan-media:\/\/preview\/([a-f0-9]{32})$/.exec(request.url);
    if (previewMatch) {
      const preview = collectorPreviewHandles.get(previewMatch[1]);
      if (!preview || preview.expiresAt <= Date.now()) {
        disposeCollectorPreview(previewMatch[1]);
        return new Response("Preview expired", { status: 404 });
      }
      const controller = new AbortController();
      preview.activeRequests.add(controller);
      try {
        const requestSignal = request.signal ? AbortSignal.any([controller.signal, request.signal]) : controller.signal;
        const { response } = await requestCollectorMedia({
          localUrl: preview.localUrl, apiBaseUrl: localApiUrl, originToken: localApiOriginToken,
          sessionToken: preview.sessionToken, deviceId: preview.deviceId, method: request.method, range: request.headers.get("range"), signal: requestSignal,
        });
        const headers = { "Cache-Control": "private, no-store" };
        for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
          const value = response.headers.get(name);
          if (value != null) headers[name] = value;
        }
        if (request.method === "HEAD") {
          preview.activeRequests.delete(controller);
          return new Response(null, { status: response.status, headers });
        }
        return new Response(collectorPreviewBody(response.body, controller, preview), { status: response.status, headers });
      } catch (error) {
        preview.activeRequests.delete(controller);
        controller.abort();
        if ([401, 403].includes(error.status)) disposeCollectorPreview(previewMatch[1]);
        return new Response("Unable to read preview", { status: [401, 403, 404, 416].includes(error.status) ? error.status : 502 });
      }
    }
    const asset = resolveCollectorMediaUrl(request.url);
    if (!asset) return new Response("Not found", { status: 404 });

    try {
      const stats = await fs.promises.stat(asset.filePath);
      if (!stats.isFile()) return new Response("Not found", { status: 404 });

      const requestedRange = parseByteRange(request.headers.get("range"), stats.size);
      if (requestedRange === false) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${stats.size}` },
        });
      }

      const range = requestedRange || { start: 0, end: stats.size - 1 };
      const contentLength = range.end - range.start + 1;
      const headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        "Content-Length": String(contentLength),
        "Content-Type": mediaMimeType(asset.fileName),
      };
      if (requestedRange) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${stats.size}`;

      if (request.method === "HEAD") {
        return new Response(null, { status: requestedRange ? 206 : 200, headers });
      }

      const body = Readable.toWeb(fs.createReadStream(asset.filePath, range));
      return new Response(body, { status: requestedRange ? 206 : 200, headers });
    } catch (error) {
      if (error.code === "ENOENT") return new Response("Not found", { status: 404 });
      return new Response("Unable to read media", { status: 500 });
    }
  });
}

function archivedMediaExtension(contentType, mediaUrl) {
  const normalizedType = String(contentType || "").split(";", 1)[0].trim().toLowerCase();
  if (normalizedType === "video/webm") return "webm";
  if (normalizedType === "video/quicktime") return "mov";
  if (normalizedType === "video/mp4") return "mp4";

  try {
    const extension = path.extname(new URL(mediaUrl).pathname).slice(1).toLowerCase();
    if (["mp4", "webm", "mov"].includes(extension)) return extension;
  } catch {
    return "";
  }
  return "";
}

function hostnameAtBoundary(hostname, boundary) {
  const normalizedHostname = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return normalizedHostname === boundary || normalizedHostname.endsWith(`.${boundary}`);
}

function parseDouyinMediaUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 8192) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
    const isDouyinPlayback = (hostname === "www.douyin.com" || hostname === "aweme.snssdk.com")
      && [
        "/aweme/v1/play",
        "/aweme/v1/play/",
        "/aweme/v1/play/dash",
        "/aweme/v1/play/dash/",
      ].includes(parsed.pathname);
    const isDouyinVod = hostnameAtBoundary(hostname, "douyinvod.com")
      && (/^\/(?:video|obj|tos|play|aweme\/v1\/play)(?:\/|$)/i.test(parsed.pathname)
        || /\.(?:mp4|webm|mov|m3u8|m4s)$/i.test(parsed.pathname));
    if (!isDouyinPlayback && !isDouyinVod) return null;
    parsed.hash = "";
    return parsed;
  } catch {
    return null;
  }
}

function responseHeaderValue(headers, name) {
  const expected = String(name || "").toLowerCase();
  const key = Object.keys(headers || {}).find((candidate) => candidate.toLowerCase() === expected);
  const value = key ? headers[key] : "";
  return Array.isArray(value) ? String(value[0] || "") : String(value || "");
}

function collectorMediaResponseCandidate(details) {
  const parsed = parseDouyinMediaUrl(details?.url);
  if (!parsed) return null;
  const statusCode = Number(details?.statusCode);
  if (Number.isFinite(statusCode) && (statusCode < 200 || statusCode >= 300)) return null;
  const contentType = responseHeaderValue(details?.responseHeaders, "content-type")
    .split(";", 1)[0].trim().toLowerCase();
  const resourceType = String(details?.resourceType || "").toLowerCase();
  if (contentType && !contentType.startsWith("video/") && contentType !== "application/octet-stream") return null;
  if (!contentType && resourceType && !["media", "xhr", "fetch"].includes(resourceType)) return null;
  return {
    url: parsed.href,
    width: null,
    height: null,
    bitrate: null,
    fps: null,
    codec: collectorCandidateCodec(contentType),
    container: contentType || "mp4",
    source: "network_response",
    isDash: /dash|m4s|audio\//.test(`${parsed.pathname} ${contentType}`.toLowerCase()),
  };
}

function collectorCandidateCodec(value) {
  const codec = String(value || "").toLowerCase();
  if (["h265", "hevc", "bytevc1", "bytevc2"].includes(codec)) return "h265";
  if (["h264", "avc"].includes(codec)) return "h264";
  return "unknown";
}

function selectCollectorMediaCandidates(values) {
  const candidates = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseDouyinMediaUrl(value?.url);
    if (!parsed || seen.has(parsed.href) || value?.isDash) continue;
    const descriptor = `${value?.container || ""} ${value?.source || ""} ${parsed.href}`.toLowerCase();
    if (/m4s|audio\//.test(descriptor)) continue;
    seen.add(parsed.href);
    candidates.push({
      url: parsed.href,
      width: Number(value?.width) > 0 ? Number(value.width) : null,
      height: Number(value?.height) > 0 ? Number(value.height) : null,
      bitrate: Number(value?.bitrate) > 0 ? Number(value.bitrate) : null,
      fps: Number(value?.fps) > 0 ? Number(value.fps) : null,
      codec: collectorCandidateCodec(value?.codec),
      container: String(value?.container || "mp4").slice(0, 24),
      source: String(value?.source || "play").slice(0, 32),
    });
  }
  candidates.sort((left, right) => (
    ((right.width || 0) * (right.height || 0)) - ((left.width || 0) * (left.height || 0))
    || (right.bitrate || 0) - (left.bitrate || 0)
    || (right.fps || 0) - (left.fps || 0)
    || left.url.localeCompare(right.url)
  ));
  return {
    downloadCandidates: candidates,
    previewCandidates: candidates.filter((candidate) => candidate.codec !== "h265"),
  };
}

function prioritizeCollectorPlaybackCandidates(candidates, platformDownloadAllowed) {
  if (platformDownloadAllowed) return candidates;
  const values = Array.isArray(candidates) ? candidates : [];
  return [
    ...values.filter((candidate) => candidate.source !== "download"),
    ...values.filter((candidate) => candidate.source === "download"),
  ];
}

function collectorMediaQuality(candidate) {
  return candidate ? {
    width: candidate.width,
    height: candidate.height,
    bitrate: candidate.bitrate,
    fps: candidate.fps,
    codec: candidate.codec,
    container: candidate.container,
  } : null;
}

function sanitizeDouyinCoverUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 8192) return "";
  try {
    const parsed = new URL(value.trim());
    if (
      parsed.protocol !== "https:"
      || parsed.username
      || parsed.password
      || parsed.port
      || !hostnameAtBoundary(parsed.hostname, "douyinpic.com")
    ) {
      return "";
    }
    parsed.hash = "";
    return parsed.href;
  } catch {
    return "";
  }
}

function isPublicNetworkAddress(address) {
  const family = isIP(address);
  if (!family) return false;
  if (family === 6 && (
    address.includes(".")
    || address.toLowerCase().startsWith("::ffff:")
    || /^(?:0{1,4}:){5}ffff:/i.test(address)
  )) return false;
  return !NON_PUBLIC_NETWORKS.check(address, family === 4 ? "ipv4" : "ipv6");
}

async function assertPublicMediaTarget(target) {
  const records = await dns.lookup(target.hostname, { all: true, verbatim: true });
  if (!records.length || records.some((record) => !isPublicNetworkAddress(record.address))) {
    throw new Error("Resolved media host is not publicly routable");
  }
}

async function fetchAuthenticatedMedia(platform, pageUrl, initialMediaUrl) {
  const platformSession = getCollectorSession(platform);
  const visited = new Set();
  let current = parseDouyinMediaUrl(initialMediaUrl);
  if (!current) throw new Error("Resolved media URL is outside the approved Douyin playback boundary");

  for (let redirectCount = 0; redirectCount <= MAX_COLLECTOR_MEDIA_REDIRECTS; redirectCount += 1) {
    if (visited.has(current.href)) throw new Error("Resolved media redirect loop detected");
    visited.add(current.href);
    await assertPublicMediaTarget(current);

    const response = await platformSession.fetch(current.href, {
      method: "GET",
      redirect: "manual",
      credentials: "include",
      headers: {
        Accept: "video/*,*/*;q=0.8",
        Referer: pageUrl,
        "User-Agent": platformSession.getUserAgent(),
      },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location") || "";
      await response.body?.cancel().catch(() => {});
      if (!location) throw new Error("Resolved media redirect did not include a target");
      if (redirectCount >= MAX_COLLECTOR_MEDIA_REDIRECTS) {
        throw new Error("Resolved media redirected too many times");
      }
      let redirected;
      try {
        redirected = new URL(location, current);
      } catch {
        throw new Error("Resolved media redirect target is invalid");
      }
      current = parseDouyinMediaUrl(redirected.href);
      if (!current) throw new Error("Resolved media redirect left the approved Douyin playback boundary");
      continue;
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Resolved media returned unsupported redirect status ${response.status}`);
    }
    return { response, finalUrl: current.href };
  }

  throw new Error("Resolved media redirected too many times");
}

async function archiveAuthenticatedMedia(platform, pageUrl, mediaUrl, { purpose = "download", quality = null } = {}) {
  const { response, finalUrl } = await fetchAuthenticatedMedia(platform, pageUrl, mediaUrl);

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Media request failed with HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "";
  const extension = archivedMediaExtension(contentType, finalUrl);
  const normalizedType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (!extension || (!normalizedType.startsWith("video/") && normalizedType !== "application/octet-stream")) {
    await response.body.cancel().catch(() => {});
    throw new Error(`Resolved resource is not a downloadable video (${contentType || "unknown content type"})`);
  }

  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_COLLECTOR_MEDIA_BYTES) {
    await response.body.cancel().catch(() => {});
    throw new Error("Resolved video exceeds the 1 GB local archive limit");
  }

  const id = createHash("sha256")
    .update(`${platform.id}\0${pageUrl}\0${purpose}\0${quality?.width || 0}x${quality?.height || 0}\0${quality?.codec || "unknown"}\0${quality?.bitrate || 0}`)
    .digest("hex");
  const fileName = `${id}.${extension}`;
  const mediaDirectory = getCollectorMediaDirectory();
  const filePath = path.join(mediaDirectory, fileName);
  await fs.promises.mkdir(mediaDirectory, { recursive: true });

  if (fs.existsSync(filePath)) {
    await response.body.cancel().catch(() => {});
  } else {
    const temporaryPath = path.join(mediaDirectory, `.${fileName}.${process.pid}.${Date.now()}.partial`);
    let receivedBytes = 0;
    const sizeLimiter = new Transform({
      transform(chunk, _encoding, callback) {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_COLLECTOR_MEDIA_BYTES) {
          callback(new Error("Resolved video exceeds the 1 GB local archive limit"));
        } else {
          callback(null, chunk);
        }
      },
    });

    try {
      await pipeline(
        Readable.fromWeb(response.body),
        sizeLimiter,
        fs.createWriteStream(temporaryPath, { flags: "wx" }),
      );
      await fs.promises.rename(temporaryPath, filePath);
    } catch (error) {
      await fs.promises.unlink(temporaryPath).catch(() => {});
      throw error;
    }
  }

  const stats = await fs.promises.stat(filePath);
  return {
    id,
    localUrl: `${COLLECTOR_MEDIA_SCHEME}://asset/${fileName}`,
    fileName,
    mimeType: mediaMimeType(fileName),
    bytes: stats.size,
    archivedAt: stats.mtime.toISOString(),
    quality,
  };
}

async function saveCollectorMedia(event, request) {
  requireCollectorSender(event);
  const controller = new AbortController();
  nativeCollectorOperations.add(controller);
  try {
    const reference = collectorMediaReference(request?.localUrl);
    const mediaOptions = { localUrl: reference.mediaPath, apiBaseUrl: localApiUrl, originToken: localApiOriginToken, sessionToken: request?.sessionToken, deviceId: request?.deviceId, signal: controller.signal };
    const { response, info } = await requestCollectorMedia({ ...mediaOptions, method: "HEAD" });
    await response.body?.cancel().catch(() => {});
    const extension = info.extension;
    const safeName = collectorMediaFileName(request?.suggestedName, extension);
    const parentWindow = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "保存提取的视频",
      defaultPath: path.join(app.getPath("downloads"), safeName),
      filters: [{ name: "Video", extensions: [extension] }],
    };
    const result = parentWindow && !parentWindow.isDestroyed()
      ? await dialog.showSaveDialog(parentWindow, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { ok: true, state: "cancelled", saved: false };
    controller.signal.throwIfAborted();
    requireCollectorSender(event);
    const parentDirectory = await fs.promises.realpath(path.dirname(result.filePath));
    const archiveDirectory = await fs.promises.realpath(getCollectorMediaDirectory()).catch(() => path.resolve(getCollectorMediaDirectory()));
    const relativeParent = path.relative(archiveDirectory, parentDirectory);
    if (!relativeParent || (!relativeParent.startsWith(`..${path.sep}`) && relativeParent !== ".." && !path.isAbsolute(relativeParent))) {
      throw new Error("请另选保存位置，不能覆盖程序中的采集源文件");
    }
    const saved = await saveCollectorMediaToPath({ ...mediaOptions, destinationPath: result.filePath });
    savedCollectorMediaPaths.set(saved.path, { senderId: event.sender.id, bytes: saved.bytes });
    while (savedCollectorMediaPaths.size > 64) savedCollectorMediaPaths.delete(savedCollectorMediaPaths.keys().next().value);
    return saved;
  } finally { nativeCollectorOperations.delete(controller); }
}

function disposeCollectorPreview(id) {
  const preview = collectorPreviewHandles.get(id);
  if (!preview) return false;
  collectorPreviewHandles.delete(id);
  preview.sessionToken = "";
  preview.deviceId = "";
  for (const controller of preview.activeRequests) controller.abort(new Error("视频预览已关闭"));
  preview.activeRequests.clear();
  return true;
}

function clearCollectorNativeMedia() {
  for (const id of collectorPreviewHandles.keys()) disposeCollectorPreview(id);
  for (const controller of nativeCollectorOperations) controller.abort(new Error("程序窗口已关闭，视频保存已停止"));
  nativeCollectorOperations.clear();
  savedCollectorMediaPaths.clear();
}

function collectorPreviewBody(body, controller, preview) {
  const reader = body.getReader();
  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    preview.activeRequests.delete(controller);
    controller.signal.removeEventListener("abort", abort);
  };
  let streamController;
  const abort = () => {
    if (finished) return;
    cleanup();
    void reader.cancel(controller.signal.reason).catch(() => {});
    try { streamController.error(controller.signal.reason); } catch {}
  };
  return new ReadableStream({
    start(sink) {
      streamController = sink;
      controller.signal.addEventListener("abort", abort, { once: true });
      if (controller.signal.aborted) abort();
    },
    async pull(sink) {
      try {
        const chunk = await reader.read();
        if (finished) return;
        if (chunk.done) { cleanup(); sink.close(); }
        else sink.enqueue(chunk.value);
      } catch (error) { cleanup(); sink.error(error); }
    },
    async cancel(reason) {
      cleanup();
      controller.abort(reason);
      await reader.cancel(reason).catch(() => {});
    },
  });
}

function requireCollectorSender(event) {
  const frame = mainWindow?.webContents?.mainFrame, sender = event?.senderFrame;
  let trusted = false;
  try {
    const url = new URL(sender?.url || ""); url.hash = ""; url.search = "";
    trusted = mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
      && sender?.processId === frame?.processId && sender?.routingId === frame?.routingId
      && Number.isInteger(sender?.processId) && Number.isInteger(sender?.routingId)
      && url.href === pathToFileURL(path.join(__dirname, "..", "dist", "client", "index.html")).href;
  } catch {}
  if (!trusted) throw new Error("只有本程序的主界面可以读取或保存采集视频");
}

async function prepareCollectorMedia(event, request) {
  requireCollectorSender(event);
  const controller = new AbortController();
  nativeCollectorOperations.add(controller);
  try {
    const reference = collectorMediaReference(request?.localUrl, { allowLegacy: false });
    const { response, info } = await requestCollectorMedia({
      localUrl: reference.mediaPath, apiBaseUrl: localApiUrl, originToken: localApiOriginToken,
      sessionToken: request?.sessionToken, deviceId: request?.deviceId, range: "bytes=0-0", signal: controller.signal,
    });
    await response.body?.cancel().catch(() => {});
    controller.signal.throwIfAborted();
    requireCollectorSender(event);
    for (const [id, entry] of collectorPreviewHandles) if (entry.expiresAt <= Date.now()) disposeCollectorPreview(id);
    while (collectorPreviewHandles.size >= 32) disposeCollectorPreview(collectorPreviewHandles.keys().next().value);
    const id = randomBytes(16).toString("hex");
    collectorPreviewHandles.set(id, { localUrl: reference.mediaPath, sessionToken: request.sessionToken, deviceId: request.deviceId, senderId: event.sender.id, expiresAt: Date.now() + COLLECTOR_PREVIEW_TTL, activeRequests: new Set() });
    return { ok: true, localUrl: `${COLLECTOR_MEDIA_SCHEME}://preview/${id}`, mimeType: info.mimeType, bytes: info.totalBytes };
  } finally { nativeCollectorOperations.delete(controller); }
}

function releaseCollectorMedia(event, request) {
  requireCollectorSender(event);
  const match = /^yingyan-media:\/\/preview\/([a-f0-9]{32})$/.exec(String(request?.localUrl || ""));
  const entry = match ? collectorPreviewHandles.get(match[1]) : null;
  const released = Boolean(entry && entry.senderId === event.sender.id && disposeCollectorPreview(match[1]));
  return { ok: true, released };
}

async function revealSavedCollectorMedia(event, request) {
  requireCollectorSender(event);
  const requestedPath = typeof request?.path === "string" ? request.path : "";
  const saved = savedCollectorMediaPaths.get(requestedPath);
  if (!saved || saved.senderId !== event.sender.id) throw new Error("该文件不是本次程序确认保存的视频");
  const stats = await fs.promises.lstat(requestedPath);
  if (!stats.isFile() || stats.size !== saved.bytes || stats.size <= 0) throw new Error("保存的视频已不存在或发生变化，请重新保存");
  shell.showItemInFolder(requestedPath);
  return { ok: true, path: requestedPath };
}

function withTimeout(promise, milliseconds, message) {
  let timeout;
  return Promise.race([
    promise.finally(() => clearTimeout(timeout)),
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(message)), milliseconds);
    }),
  ]);
}

async function inspectDouyinPage(resolverWindow, expectedContentId = "") {
  return resolverWindow.webContents.executeJavaScript(`(async () => {
    const expectedId = ${JSON.stringify(String(expectedContentId || ""))};
    const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const isVisible = (element) => {
      if (!element) return false;
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0
        && bounds.width > 0 && bounds.height > 0;
    };
    const normalizeUrl = (value) => {
      if (typeof value !== "string" || !value.trim()) return "";
      let candidate = value.trim();
      if (/^https?%3a/i.test(candidate)) {
        try { candidate = decodeURIComponent(candidate); } catch {}
      }
      try {
        const parsed = new URL(candidate, location.href);
        return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
      } catch {
        return "";
      }
    };
    const collectUrls = (value, output, depth = 0) => {
      if (depth > 5 || value == null) return;
      if (typeof value === "string") {
        const url = normalizeUrl(value);
        if (url) output.add(url);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((item) => collectUrls(item, output, depth + 1));
        return;
      }
      if (typeof value === "object") {
        ["url", "src", "urlList", "url_list", "urls", "playUrl", "play_url", "downloadUrl", "download_url"]
          .forEach((key) => collectUrls(value[key], output, depth + 1));
      }
    };
    const parseRenderData = () => {
      const node = document.querySelector("#RENDER_DATA");
      if (!node?.textContent) return null;
      const source = node.textContent.trim();
      for (const candidate of [source, (() => { try { return decodeURIComponent(source); } catch { return ""; } })()]) {
        if (!candidate) continue;
        try { return JSON.parse(candidate); } catch {}
      }
      return null;
    };
    const parseJsonScripts = () => [...document.querySelectorAll('script[type="application/json"], script#__NEXT_DATA__, script#__INITIAL_STATE__, script#SIGI_STATE')]
      .slice(0, 80)
      .map((node) => String(node.textContent || "").trim())
      .filter((value) => value && value.length <= 4 * 1024 * 1024)
      .flatMap((value) => {
        const candidates = [value];
        try { candidates.push(decodeURIComponent(value)); } catch {}
        return candidates.flatMap((candidate) => { try { return [JSON.parse(candidate)]; } catch { return []; } });
      });
    const findVideoDetail = (primary) => {
      const roots = [primary, ...parseJsonScripts(), window._ROUTER_DATA, window.__ROUTER_DATA__, window.__INITIAL_STATE__, window.SIGI_STATE, window.__NEXT_DATA__].filter(Boolean);
      const seen = new Set();
      let visited = 0;
      const walk = (value, depth = 0) => {
        if (!value || typeof value !== "object" || depth > 9 || seen.has(value) || visited > 60000) return null;
        seen.add(value); visited += 1;
        if (!Array.isArray(value)) {
          const id = String(value.awemeId || value.aweme_id || value.itemId || value.item_id || value.groupId || value.group_id || value.id || "");
          const hasVideoShape = value.video || value.videoInfo || value.video_info || value.statistics || value.stats;
          if (id && (!expectedId || id === expectedId) && hasVideoShape) return value;
        }
        for (const child of Array.isArray(value) ? value : Object.values(value)) {
          const found = walk(child, depth + 1);
          if (found) return found;
        }
        return null;
      };
      return roots.map((root) => walk(root)).find(Boolean) || null;
    };
    const detectGates = () => {
      const overlays = [...document.querySelectorAll('[role="dialog"], [class*="modal"], [class*="mask"], [class*="popup"]')]
        .filter(isVisible);
      const loginPromptDetected = overlays.some((element) => /(登录|扫码登录|手机号登录)/.test(element.innerText || ""))
        || [...document.querySelectorAll('input[type="password"]')].some(isVisible);
      const challengeDetected = overlays.some((element) => /(完成验证|拖动滑块|安全验证|验证码|请进行验证)/.test(element.innerText || ""))
        || [...document.querySelectorAll('iframe[src*="verify"], iframe[src*="captcha"], [id*="captcha"], [class*="captcha"], [class*="verify-dialog"], [class*="verifyDialog"], [class*="verify-mask"]')]
          .some(isVisible);
      return { loginPromptDetected, challengeDetected };
    };

    const deadline = Date.now() + 9000;
    let renderData;
    let detail;
    let gates;
    let detailSeenAt = 0;
    do {
      renderData = parseRenderData();
      if (!detail) detail = findVideoDetail(renderData);
      gates = detectGates();
      if (gates.loginPromptDetected || gates.challengeDetected) break;
      if (detail && !detailSeenAt) detailSeenAt = Date.now();
      if (detailSeenAt && Date.now() - detailSeenAt >= 1200) break;
      await delay(250);
    } while (Date.now() < deadline);

    const video = detail?.video || detail?.videoInfo || {};
    const download = detail?.download || {};
    const authorInfo = detail?.authorInfo || detail?.author || {};
    const statistics = detail?.statistics || detail?.stats || {};
    const detailMediaUrls = new Set();
    const mediaCandidates = [];
    let hasBlobSource = false;

    const codecFrom = (...values) => {
      const source = values.map((value) => String(value || "").toLowerCase()).join(" ");
      if (/h\.?(?:265)|hevc|bytevc1|bytevc2/.test(source)) return "h265";
      if (/h\.?(?:264)|avc/.test(source)) return "h264";
      return "unknown";
    };
    const addMediaCandidates = (address, defaults = {}) => {
      const urls = new Set();
      collectUrls(address, urls);
      const object = address && typeof address === "object" && !Array.isArray(address) ? address : {};
      urls.forEach((url) => mediaCandidates.push({
        url,
        width: Number(object.width ?? object.videoWidth ?? defaults.width) || null,
        height: Number(object.height ?? object.videoHeight ?? defaults.height) || null,
        bitrate: Number(defaults.bitrate ?? object.bitRate ?? object.bit_rate ?? object.dataRate ?? object.data_rate) || null,
        fps: Number(defaults.fps ?? object.fps ?? object.FPS) || null,
        codec: defaults.codec || codecFrom(defaults.gearName, object.urlKey, object.url_key, object.uri),
        container: String(defaults.container || object.format || object.mimeType || object.mime_type || "mp4"),
        source: String(defaults.source || "play"),
        isDash: /dash|m4s|audio/.test(String(defaults.source || "") + " " + String(defaults.container || "") + " " + String(object.urlKey || object.url_key || "").toLowerCase()),
      }));
    };

    document.querySelectorAll("video").forEach((element) => {
      [element.currentSrc, element.src, ...[...element.querySelectorAll("source")].map((source) => source.src)]
        .forEach((value) => {
          if (typeof value === "string" && value.startsWith("blob:")) hasBlobSource = true;
        });
    });

    [
      download.url,
      download.urlList,
      download.url_list,
      download.downloadUrl,
      download.download_url,
      video.downloadAddr,
      video.download_addr,
      video.playAddr,
      video.play_addr,
      video.playApi,
      video.playUrl,
      video.play_url,
      video.bitRateList,
      video.bit_rate,
    ]
      .forEach((value) => collectUrls(value, detailMediaUrls));
    addMediaCandidates(download.url || download.urlList || download.url_list || download.downloadUrl || download.download_url, {
      width: null,
      height: null,
      source: "download",
    });
    addMediaCandidates(video.downloadAddr || video.download_addr, { width: null, height: null, source: "download" });
    addMediaCandidates(video.playAddr || video.play_addr || video.playApi || video.playUrl || video.play_url, {
      width: null,
      height: null,
      source: "play",
    });
    const bitRates = Array.isArray(video.bitRateList) ? video.bitRateList : Array.isArray(video.bit_rate) ? video.bit_rate : [];
    bitRates.forEach((entry) => {
      if (!entry || typeof entry !== "object") return;
      const defaults = {
        width: entry.width || video.width,
        height: entry.height || video.height,
        bitrate: entry.bitRate || entry.bit_rate || entry.dataRate || entry.data_rate,
        fps: entry.fps || entry.FPS,
        codec: codecFrom(entry.codecType, entry.codec_type, entry.format, entry.gearName, entry.gear_name, entry.videoExtra, entry.video_extra),
        container: entry.format || entry.mimeType || entry.mime_type,
        gearName: entry.gearName || entry.gear_name,
        source: "bitrate",
      };
      addMediaCandidates(entry.playAddr || entry.play_addr, defaults);
      addMediaCandidates(entry.playAddrH264 || entry.play_addr_h264, { ...defaults, codec: "h264", source: "bitrate_h264" });
      addMediaCandidates(entry.playAddr265 || entry.play_addr_265, { ...defaults, codec: "h265", source: "bitrate_h265" });
    });

    const coverUrls = new Set();
    [video.cover, video.originCover, video.origin_cover, detail?.cover]
      .forEach((value) => collectUrls(value, coverUrls));
    const durationValue = Number(video.duration ?? detail?.duration ?? 0);
    const widthValue = Number(video.width ?? detail?.width ?? 0);
    const heightValue = Number(video.height ?? detail?.height ?? 0);
    const downloadAllowed = download.allowDownload === true;

    return {
      pageTitle: document.title || "",
      pageDescription: document.querySelector('meta[name="description"], meta[property="og:description"]')?.content || "",
      loginPromptDetected: Boolean(gates?.loginPromptDetected),
      challengeDetected: Boolean(gates?.challengeDetected),
      detailFound: Boolean(detail),
      metadata: detail ? {
        id: String(detail.awemeId || detail.aweme_id || detail.id || ""),
        title: String(detail.itemTitle || detail.item_title || detail.title || detail.desc || ""),
        description: String(detail.desc || detail.itemTitle || detail.item_title || detail.title || ""),
        createdAt: (() => {
          const value = Number(detail.createTime ?? detail.create_time);
          if (!Number.isFinite(value) || value <= 0) return null;
          const date = new Date(value > 10000000000 ? value : value * 1000);
          return Number.isNaN(date.getTime()) ? null : date.toISOString();
        })(),
        author: {
          id: String(authorInfo.uid || authorInfo.userId || authorInfo.user_id || ""),
          secUid: String(authorInfo.secUid || authorInfo.sec_uid || ""),
          uniqueId: String(authorInfo.uniqueId || authorInfo.unique_id || authorInfo.shortId || authorInfo.short_id || ""),
          nickname: String(authorInfo.nickname || authorInfo.nickName || ""),
          signature: String(authorInfo.signature || authorInfo.desc || ""),
          followerCount: Number(authorInfo.followerCount ?? authorInfo.follower_count) || null,
        },
        statistics: {
          playCount: Number(statistics.playCount ?? statistics.play_count) || null,
          likeCount: Number(statistics.diggCount ?? statistics.digg_count) || null,
          commentCount: Number(statistics.commentCount ?? statistics.comment_count) || null,
          collectCount: Number(statistics.collectCount ?? statistics.collect_count) || null,
          shareCount: Number(statistics.shareCount ?? statistics.share_count) || null,
        },
        durationMs: Number.isFinite(durationValue) && durationValue > 0 ? durationValue : null,
        width: Number.isFinite(widthValue) && widthValue > 0 ? widthValue : null,
        height: Number.isFinite(heightValue) && heightValue > 0 ? heightValue : null,
        coverUrl: [...coverUrls][0] || "",
        downloadAllowed,
        play: {
          available: detailMediaUrls.size > 0 || hasBlobSource,
          candidateCount: detailMediaUrls.size,
          bitrateVariantCount: Array.isArray(video.bitRateList)
            ? video.bitRateList.length
            : Array.isArray(video.bit_rate)
              ? video.bit_rate.length
              : 0,
          format: String(video.format || video.mimeType || ""),
          ratio: String(video.ratio || ""),
          hasBlobSource,
        },
      } : null,
      mediaCandidates: mediaCandidates.slice(0, 64),
      detailMediaUrls: [...detailMediaUrls].slice(0, 24),
    };
  })()`, true);
}

async function resolveAuthenticatedPage(request) {
  const platform = getCollectorPlatform(request?.platform);
  const requestedUrl = platform ? parseCollectorResolverUrl(request?.url, platform) : null;
  const resolvedAt = new Date().toISOString();
  if (!platform) {
    return { ok: false, state: "unsupported", code: "UNSUPPORTED_PLATFORM", resolvedAt };
  }
  if (!requestedUrl) {
    return {
      ok: false,
      platform: platform.id,
      state: "invalid_url",
      code: "INVALID_PLATFORM_URL",
      resolvedAt,
    };
  }
  if (platform.id !== "douyin") {
    return {
      ok: false,
      platform: platform.id,
      state: "parser_unsupported",
      code: "PLATFORM_PARSER_NOT_IMPLEMENTED",
      resolvedAt,
    };
  }

  const loginStatus = await getPlatformLoginStatus(platform.id);
  if (!loginStatus.authenticated) {
    return {
      ok: false,
      platform: platform.id,
      state: "login_required",
      code: "LOGIN_REQUIRED",
      loginStatus,
      resolvedAt,
    };
  }

  const platformSession = getCollectorSession(platform);
  const resolverWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      session: platformSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      safeDialogs: true,
    },
  });

  resolverWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  resolverWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  const keepNavigationOnPlatform = (event, url) => {
    if (!parsePlatformLoginNavigationUrl(url, platform)) event.preventDefault();
  };
  resolverWindow.webContents.on("will-navigate", keepNavigationOnPlatform);
  resolverWindow.webContents.on("will-redirect", keepNavigationOnPlatform);

  const capturedMediaCandidates = [];
  const mediaResponseFilter = {
    urls: [
      "https://www.douyin.com/aweme/v1/play*",
      "https://aweme.snssdk.com/aweme/v1/play*",
      "https://*.douyinvod.com/*",
    ],
  };
  const captureMediaResponse = (details) => {
    const candidate = collectorMediaResponseCandidate(details);
    if (candidate && !capturedMediaCandidates.some((entry) => entry.url === candidate.url)) {
      capturedMediaCandidates.push(candidate);
      if (capturedMediaCandidates.length > 64) capturedMediaCandidates.shift();
    }
  };
  const webRequest = platformSession.webRequest;
  if (webRequest?.onCompleted) webRequest.onCompleted(mediaResponseFilter, captureMediaResponse);

  try {
    const expectedVideoId = douyinVideoIdFromUrl(requestedUrl);
    await withTimeout(
      resolverWindow.loadURL(requestedUrl.href),
      20000,
      "Timed out while loading the platform page",
    );
    const page = await withTimeout(
      inspectDouyinPage(resolverWindow, expectedVideoId),
      15000,
      "Timed out while reading the platform page",
    );
    const canonicalUrl = `https://www.douyin.com/video/${expectedVideoId}`;
    const publicMetadata = {
      ...(page.metadata || {}),
      coverUrl: sanitizeDouyinCoverUrl(page.metadata?.coverUrl),
      pageTitle: page.pageTitle,
      pageDescription: page.pageDescription,
      canonicalUrl,
    };

    if (page.challengeDetected) {
      return {
        ok: false,
        platform: platform.id,
        state: "challenge_required",
        code: "CHALLENGE_REQUIRED",
        metadata: publicMetadata,
        message: "平台要求人工完成安全验证",
        resolvedAt,
      };
    }
    if (page.loginPromptDetected) {
      return {
        ok: false,
        platform: platform.id,
        state: "login_required",
        code: "LOGIN_REQUIRED",
        metadata: publicMetadata,
        message: "当前会话已无法渲染视频详情，请重新登录抖音",
        resolvedAt,
      };
    }
    if (!page.detailFound || !page.metadata) {
      return {
        ok: false,
        platform: platform.id,
        state: "metadata_not_found",
        code: "VIDEO_METADATA_NOT_FOUND",
        metadata: publicMetadata,
        message: "页面已加载，但未找到可验证的视频详情数据",
        resolvedAt,
      };
    }
    if (!expectedVideoId || page.metadata.id !== expectedVideoId) {
      return {
        ok: false,
        platform: platform.id,
        state: "metadata_mismatch",
        code: "VIDEO_ID_MISMATCH",
        metadata: publicMetadata,
        message: "页面返回的视频与请求链接不一致",
        resolvedAt,
      };
    }
    const structuredCandidates = [
      ...(Array.isArray(page.mediaCandidates) ? page.mediaCandidates : []),
      ...capturedMediaCandidates,
    ];
    const fallbackCandidates = (Array.isArray(page.detailMediaUrls) ? page.detailMediaUrls : [])
      .map((url) => ({ url, codec: "unknown", container: "mp4", source: "fallback" }));
    const { downloadCandidates, previewCandidates } = selectCollectorMediaCandidates([
      ...structuredCandidates,
      ...fallbackCandidates,
    ]);
    const rankedDownloadCandidates = prioritizeCollectorPlaybackCandidates(
      downloadCandidates,
      page.metadata.downloadAllowed === true,
    );
    const archiveErrors = [];
    const archiveFirst = async (candidates, purpose) => {
      for (const candidate of candidates.slice(0, 12)) {
        try {
          const asset = await archiveAuthenticatedMedia(platform, canonicalUrl, candidate.url, {
            purpose,
            quality: collectorMediaQuality(candidate),
          });
          return { asset, candidate };
        } catch (error) {
          archiveErrors.push(error.message);
        }
      }
      return null;
    };
    const download = await archiveFirst(rankedDownloadCandidates, "download");
    let preview = null;
    if (download && previewCandidates.some((candidate) => candidate.url === download.candidate.url)) preview = download;
    if (!preview) preview = await archiveFirst(previewCandidates, "preview");
    const resolvedDownload = download || preview;
    const resolvedPreview = preview || (download?.candidate.codec !== "h265" ? download : null);
    if (resolvedDownload) {
      return {
        ok: true,
        platform: platform.id,
        state: "resolved",
        code: "VIDEO_ARCHIVED",
        metadata: publicMetadata,
        localAsset: resolvedPreview?.asset || null,
        downloadAsset: resolvedDownload.asset,
        resolvedAt,
      };
    }

    return {
      ok: false,
      platform: platform.id,
      state: rankedDownloadCandidates.length ? "archive_failed" : "media_not_found",
      code: rankedDownloadCandidates.length ? "VIDEO_ARCHIVE_FAILED" : "VIDEO_MEDIA_NOT_FOUND",
      metadata: publicMetadata,
      message: rankedDownloadCandidates.length
        ? "已解析视频信息，但无法安全归档媒体文件"
        : page.metadata?.play?.hasBlobSource
          ? "页面仅提供受保护的 blob/MSE 播放源，未暴露可验证的第一方播放地址；为安全起见未读取 blob 数据"
          : "已解析视频信息，但未找到可归档的播放视频流",
      attempts: archiveErrors.length,
      resolvedAt,
    };
  } catch (error) {
    return {
      ok: false,
      platform: platform.id,
      state: "error",
      code: "PAGE_RESOLUTION_FAILED",
      message: error.message,
      resolvedAt,
    };
  } finally {
    if (webRequest?.onCompleted) webRequest.onCompleted(mediaResponseFilter, null);
    if (!resolverWindow.isDestroyed()) resolverWindow.destroy();
  }
}

async function startLocalApi() {
  if (!app.isPackaged && process.env.ELECTRON_API_EXTERNAL === "1") {
    localApiUrl = process.env.YINGYAN_API_URL || localApiUrl;
    localApiError = "";
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("desktop:api-ready", { apiBaseUrl: localApiUrl });
    }
    return localApiUrl;
  }
  const isolatedRuntime = SMOKE_MODE ? process.env.ELECTRON_SMOKE_RUNTIME_DIR : "";
  const serverPath = isolatedRuntime
    ? path.join(isolatedRuntime, "server", "index.mjs")
    : app.isPackaged ? path.join(process.resourcesPath, "runtime", "server", "index.mjs")
    : path.join(__dirname, "..", "server", "index.mjs");
  const browserExecutable = app.isPackaged && process.platform === "win32"
    ? path.join(process.resourcesPath, "browser", "chrome.exe") : undefined;
  apiRuntime = await launchLocalApi({
    executable: process.execPath,
    serverPath,
    dataDirectory: businessDataDirectory(),
    databaseName: activeDatabaseName,
    databaseOpenMode: activeDatabaseOpenMode,
    logDirectory: managedStorageEnabled ? desktopShellDirectory : businessDataDirectory(),
    browserExecutable,
    packaged: app.isPackaged || Boolean(isolatedRuntime),
    fileOriginToken: DEV_URL ? undefined : localApiOriginToken,
  });
  apiProcess = apiRuntime.child;
  localApiUrl = apiRuntime.url;
  localApiError = "";
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:api-ready", { apiBaseUrl: localApiUrl });
  }
  apiProcess.once("exit", () => {
    if (quitting || SMOKE_MODE) return;
    dialog.showErrorBox("鲸鱼 AI 本地服务已停止", `请重新打开程序。\n日志：${apiRuntime.logPath}`);
    app.quit();
  });
  return localApiUrl;
}

function createMainWindow() {
  let rendererStartupSettled = false;
  const window = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: "#f4f6f8",
    title: "鲸鱼 AI",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: localApiUrl ? [`--yingyan-api-url=${localApiUrl}`] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  window.on("close", event => {
    if (!storageOperation && !startingApi) return;
    // Keep the visible owner alive until the worker has released its locks.
    // Cancelling app.quit alone would destroy this window and leave a hidden API.
    event.preventDefault();
    window.show();
  });
  window.once("closed", () => {
    clearCollectorNativeMedia();
    if (mainWindow === window) mainWindow = null;
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("console-message", (_event, detailsOrLevel, legacyMessage, legacyLineNumber, legacySourceId) => {
    const details = detailsOrLevel && typeof detailsOrLevel === "object"
      ? detailsOrLevel
      : { level: detailsOrLevel, message: legacyMessage, lineNumber: legacyLineNumber, sourceId: legacySourceId };
    const level = typeof details.level === "number"
      ? details.level
      : String(details.level || "").toLowerCase() === "error" ? 3 : 0;
    if (level < 3) return;
    writeRendererDiagnostic("console-error", {
      message: safeRendererMessage(details.message),
      source: rendererDiagnosticSource(details.sourceId),
      line: Number.isFinite(details.lineNumber) ? details.lineNumber : null,
    });
  });

  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    writeRendererDiagnostic("main-frame-load-failed", {
      errorCode,
      description: safeRendererMessage(errorDescription),
      source: rendererDiagnosticSource(validatedURL),
    });
    if (!SMOKE_MODE) {
      window.show();
      showStartupFallbackMessage(window, "界面文件加载失败", `诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
    }
  });

  window.webContents.on("preload-error", (_event, preloadPath, error) => {
    writeRendererDiagnostic("preload-error", {
      source: rendererDiagnosticSource(preloadPath),
      message: safeRendererMessage(error?.message || error),
    });
  });

  window.webContents.on("render-process-gone", (_event, details = {}) => {
    rendererProcessGoneDuringStartup = true;
    writeRendererDiagnostic("render-process-gone", {
      reason: safeRendererMessage(details.reason || "unknown"),
      exitCode: Number.isFinite(details.exitCode) ? details.exitCode : null,
    });
    if (app.isPackaged && !SMOKE_MODE && !rendererStartupSettled && !gpuFallbackRestartStarted) {
      const reason = String(details.reason || "").toLowerCase();
      if (["crashed", "killed", "oom", "launch-failed"].includes(reason)) {
        void retryRendererWithSoftwareGraphics(window, `renderer process ${reason}`);
      }
    }
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isExternalUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  window.once("ready-to-show", () => {
    if (!SMOKE_MODE || process.env.ELECTRON_SMOKE_MANUAL === "1") window.show();
  });

  window.webContents.once("did-finish-load", () => {
    if (SMOKE_MODE) return;
    const timer = setTimeout(async () => {
      if (window.isDestroyed()) return;
      let state;
      try {
        state = await window.webContents.executeJavaScript(`(() => {
          const root = document.getElementById("root");
          const rect = root?.getBoundingClientRect();
          const style = root ? getComputedStyle(root) : null;
          return {
            fallbackVisible: Boolean(document.getElementById("desktop-startup-fallback")),
            rootHasChildren: Boolean(root && root.childElementCount > 0),
            rootVisible: Boolean(rect && rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0),
            readyState: document.readyState
          };
        })()`);
      } catch (error) {
        writeRendererDiagnostic("renderer-startup-probe-failed", { message: safeRendererMessage(error?.message) });
        state = null;
      }

      const rendererMounted = Boolean(state && !state.fallbackVisible && state.rootHasChildren && state.rootVisible);
      if (rendererMounted && !gpuProcessCrashedDuringStartup && !rendererProcessGoneDuringStartup) {
        rendererStartupSettled = true;
        writeRendererDiagnostic("renderer-mounted", { hardwareAccelerationDisabled: DISABLE_HARDWARE_ACCELERATION });
        return;
      }
      writeRendererDiagnostic("renderer-mount-timeout", {
        fallbackVisible: state?.fallbackVisible ?? null,
        rootHasChildren: state?.rootHasChildren ?? null,
        rootVisible: state?.rootVisible ?? null,
        readyState: state?.readyState ?? "unavailable",
        gpuProcessCrashed: gpuProcessCrashedDuringStartup,
        rendererProcessGone: rendererProcessGoneDuringStartup,
        hardwareAccelerationDisabled: DISABLE_HARDWARE_ACCELERATION,
      });
      if (!gpuProcessCrashedDuringStartup) {
        rendererStartupSettled = true;
        showStartupFallbackMessage(window, "界面启动失败", `请将本机数据目录中的 desktop-renderer.log 提供给支持人员。`);
        dialog.showErrorBox("鲸鱼 AI 界面启动失败", `未检测到图形进程异常，已停止自动重启以避免影响性能。\n诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
        return;
      }
      await retryRendererWithSoftwareGraphics(window, "startup window did not mount visible React content");
    }, 12000);
    window.once("closed", () => clearTimeout(timer));
  });

  window.webContents.once("did-finish-load", async () => {
    if (!SMOKE_MODE || process.env.ELECTRON_SMOKE_MANUAL === "1") return;

    try {
      const expectActivation = process.env.ELECTRON_SMOKE_EXPECT_ACTIVATION === "1";
      const state = await window.webContents.executeJavaScript(`(async () => {
        const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
        const deadline = Date.now() + 20000;
        const expectActivation = ${JSON.stringify(expectActivation)};
        let loginSubmitted = false;
        let storageConfirmed = false;
        let latestApiBaseUrl = "";

        while (Date.now() < deadline) {
          const heading = document.querySelector("h1")?.textContent?.trim() || "";
          const authRequest = performance.getEntriesByType("resource")
            .find((entry) => entry.name.includes("/api/auth/session") || entry.name.includes("/api/auth/login"));
          const apiBaseUrl = window.desktopApp?.apiBaseUrl || (authRequest ? new URL(authRequest.name).origin : "");
          latestApiBaseUrl = apiBaseUrl;
          const localApiReady = apiBaseUrl.startsWith("http://127.0.0.1:");
          if (heading === "配置数据位置" && !storageConfirmed) {
            const continueButton = document.querySelector(".storage-continue");
            if (!continueButton) throw new Error("Desktop data-location confirmation button missing");
            storageConfirmed = true;
            continueButton.click();
            await delay(100);
            continue;
          }
          if (expectActivation && heading === "激活鲸鱼 AI") {
            return {
              title: document.title,
              activationReady: true,
              heading,
              activationCodeFieldVisible: Boolean(document.querySelector("#software-license-code")),
              optionalProviderSetupAvailable: Boolean(document.querySelector(".license-provider-setup")),
              rendererProtocol: location.protocol,
              apiBaseUrl,
              authenticatedVia: "workspace-password"
            };
          }
          if (heading === "工作台登录" && !localApiReady) {
            // The window intentionally mounts before the local API is ready.
            // Keep the bounded smoke-test wait when the bridge is present.
            if (typeof window.desktopApp?.waitForApi === "function") {
              await delay(100);
              continue;
            }
            return {
              smokeError: "Missing desktop API bridge",
              heading,
              apiBaseUrl,
              rendererProtocol: location.protocol,
              apiRequests: performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => name.includes("/api/"))
            };
          }
          if (heading === "工作台登录" && !loginSubmitted) {
            const input = document.querySelector('input[type="password"]');
            if (!input) throw new Error("Workspace password field missing");
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "jingyu123");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            await delay(50);
            loginSubmitted = true;
            input.closest("form").requestSubmit();
          }
          if (!expectActivation && document.querySelector(".app-shell")) break;
          await delay(100);
        }
        if (expectActivation) {
          const currentHeading = document.querySelector("h1")?.textContent?.trim() || "timeout";
          const authMessage = document.querySelector(".auth-message")?.textContent?.trim() || "";
          const screenText = (document.body?.innerText || "").slice(0, 600);
          const apiRequests = performance.getEntriesByType("resource")
            .map((entry) => entry.name)
            .filter((name) => name.includes("/api/"))
            .map((name) => new URL(name).pathname);
          return { smokeError: "Activation gate did not load", heading: currentHeading, message: authMessage, screenText, apiRequests, rendererProtocol: location.protocol, apiBaseUrl: latestApiBaseUrl };
        }
        if (!document.querySelector(".app-shell")) return { smokeError: "Workspace login failed", heading: document.querySelector("h1")?.textContent?.trim() || "timeout", message: document.querySelector(".auth-message")?.textContent || "", rendererProtocol: location.protocol, apiBaseUrl: latestApiBaseUrl };
        while (Date.now() < deadline) {
          const images = [...document.images];
          const loadedImages = images.filter((image) => image.complete && image.naturalWidth > 0).length;
          if (loadedImages === images.length) {
            return {
              title: document.title,
              workspaceReady: true,
              rendererProtocol: location.protocol,
              apiBaseUrl: latestApiBaseUrl,
              imageCount: images.length,
              loadedImages,
              authenticatedVia: "workspace-password"
            };
          }
          await delay(100);
        }

        return {
          title: document.title,
          heading: document.querySelector("h1")?.textContent?.trim() || "",
          imageCount: document.images.length,
          loadedImages: [...document.images].filter((image) => image.complete && image.naturalWidth > 0).length,
          timedOut: true
        };
      })()`);

      const validateActivation = process.env.ELECTRON_SMOKE_EXPECT_ACTIVATION === "1";
      const validActivation = state.activationReady
        && state.heading === "激活鲸鱼 AI"
        && state.activationCodeFieldVisible
        && state.optionalProviderSetupAvailable
        && state.rendererProtocol === "file:"
        && /^http:\/\/127\.0\.0\.1:\d+$/.test(state.apiBaseUrl)
        && state.authenticatedVia === "workspace-password";
      const validWorkspace = !state.timedOut
        && state.workspaceReady
        && state.rendererProtocol === "file:"
        && state.loadedImages === state.imageCount;
      if (validateActivation ? !validActivation : !validWorkspace) {
        throw new Error(`Unexpected renderer state: ${JSON.stringify(state)}`);
      }

      const qaDirectory = process.env.ELECTRON_SMOKE_REPORT_DIR || path.join(app.getPath("userData"), "qa");
      fs.mkdirSync(qaDirectory, { recursive: true });
      const screenshot = await window.webContents.capturePage();
      fs.writeFileSync(path.join(qaDirectory, "electron-smoke.png"), screenshot.toPNG());
      fs.writeFileSync(path.join(qaDirectory, "electron-smoke.json"), JSON.stringify(state, null, 2), "utf8");
      process.stdout.write(`ELECTRON_SMOKE_OK ${JSON.stringify(state)}\n`);
      await apiRuntime?.stop();
      app.exit(0);
    } catch (error) {
      process.stderr.write(`ELECTRON_SMOKE_FAILED ${error.stack || error.message}\n`);
      await apiRuntime?.stop();
      app.exit(1);
    }
  });

  if (DEV_URL) {
    window.loadURL(DEV_URL).catch(error => {
      writeRendererDiagnostic("renderer-navigation-rejected", { message: safeRendererMessage(error?.message) });
    });
  } else {
    window.loadFile(path.join(__dirname, "..", "dist", "client", "index.html")).catch(error => {
      writeRendererDiagnostic("renderer-file-load-rejected", { message: safeRendererMessage(error?.message) });
      if (!SMOKE_MODE) {
        window.show();
        showStartupFallbackMessage(window, "界面文件加载失败", `诊断日志：${RENDERER_DIAGNOSTICS_PATH}`);
      }
    });
  }

  return window;
}

ipcMain.handle("app:getInfo", () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
}));
ipcMain.handle("desktop:get-api-state", () => ({ apiBaseUrl: localApiUrl, error: localApiError }));

function storageSnapshot({ rescan = false } = {}) {
  if (!managedStorageEnabled) return { canManage: false, configured: true, status: "ready", dataDirectory: activeDataDirectory };
  if ((rescan || !desktopStorageSnapshot) && !storageOperation) {
    desktopStorageSnapshot = discoverDesktopStorage({ ...desktopStorageOptions, configFile: storageChoiceFile });
  }
  const snapshot = desktopStorageSnapshot || { status: "error", candidates: [], issues: [], targetDirectory: defaultUserDataPath };
  const candidates = [...snapshot.candidates];
  for (const candidate of pickedStorageCandidates.values()) {
    if (!candidates.some(item => item.id === candidate.id)) candidates.push(candidate);
  }
  return { ...snapshot, canManage: true, candidates, configured: Boolean(activeDataDirectory),
    dataDirectory: activeDataDirectory || snapshot.dataDirectory || "", databaseName: activeDataDirectory ? activeDatabaseName : snapshot.databaseName,
    running: Boolean(apiRuntime || startingApi), canApply: !apiRuntime && !startingApi && !storageOperation,
    busy: storageOperation, progress: storageProgress, error: storageActionError || desktopStorageError?.message || localApiError };
}
function requireStorageSender(event) {
  const frame = mainWindow?.webContents?.mainFrame, sender = event?.senderFrame;
  let trusted = false;
  try {
    const url = new URL(sender?.url || ""); url.hash = ""; url.search = "";
    trusted = managedStorageEnabled && mainWindow && !mainWindow.isDestroyed()
      && event.sender === mainWindow.webContents && sender?.processId === frame?.processId && sender?.routingId === frame?.routingId
      && Number.isInteger(sender?.processId) && Number.isInteger(sender?.routingId)
      && url.href === pathToFileURL(path.join(__dirname, "..", "dist", "client", "index.html")).href;
  } catch {}
  if (!trusted) throw new Error("只有本程序的本机主界面可以管理数据目录");
}
function storageCandidate(id) {
  const candidate = storageSnapshot().candidates.find(item => item.id === id && !item.problem);
  if (!candidate) throw new Error("数据目录不在本次发现/选择清单内，请重新扫描或选择文件夹");
  const validated = inspectDesktopStorageDirectory(candidate.directory);
  if (validated.databaseName !== candidate.databaseName) throw new Error("数据库已变更，请重新扫描后选择");
  return validated;
}
function runStorageWorker(payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "storage-worker.cjs"), { workerData: payload });
    let settled = false;
    const finish = (error, result) => { if (settled) return; settled = true; error ? reject(error) : resolve(result); };
    worker.on("message", message => {
      if (message.progress) { storageProgress = message.progress; return; }
      if (message.error) return finish(new Error(message.error));
      if (message.result) finish(null, message.result);
    });
    worker.on("error", error => finish(error));
    worker.on("exit", code => { if (!settled) finish(new Error(`数据检查进程异常退出（${code}）；请重新扫描，原数据未被覆盖。`)); });
  });
}
async function startResolvedStorage() {
  if (startingApi || apiRuntime) return;
  startingApi = true; localApiError = "";
  mainWindow?.webContents.send("desktop:api-starting");
  try {
    // Every selected existing source must be idle before another local API
    // opens it. The UI stays responsive during OS process/lock checks.
    if (managedStorageEnabled && activeDataDirectory && desktopStorageSnapshot?.status === "ready") {
      await runStorageWorker({ action: "use", directory: activeDataDirectory });
    }
    await startLocalApi();
  } catch (error) {
    localApiError = error.message || "内置服务启动失败";
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:api-error", { message: localApiError });
    throw error;
  } finally { startingApi = false; }
}
ipcMain.handle("storage:getInfo", event => { if (managedStorageEnabled) requireStorageSender(event); return storageSnapshot(); });
ipcMain.handle("storage:rescan", event => { requireStorageSender(event); return storageSnapshot({ rescan: true }); });
ipcMain.handle("storage:open", async (event, request = {}) => {
  requireStorageSender(event);
  const candidate = request.id ? storageSnapshot().candidates.find(item => item.id === request.id) : null;
  if (request.id && !candidate) throw new Error("数据目录不在发现/选择清单内，请重新扫描");
  const directory = candidate?.directory || businessDataDirectory();
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) throw new Error("所选数据文件夹已变更，请重新扫描");
  return { error: await shell.openPath(directory), dataDirectory: directory };
});
ipcMain.handle("storage:choose", async event => {
  requireStorageSender(event);
  if (storageOperation) throw new Error("正在处理数据，请等待完成后再选择目录");
  const result = await dialog.showOpenDialog(mainWindow, { title: "选择已有工作台数据目录", properties: ["openDirectory", "dontAddToRecent"] });
  if (result.canceled || !result.filePaths.length) return { cancelled: true };
  const info = inspectDesktopStorageDirectory(result.filePaths[0]);
  const within = (root, candidate) => { const relative = path.relative(root, candidate); return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)); };
  if (within(desktopShellDirectory, info.directory) || within(info.directory, desktopShellDirectory)) throw new Error("界面缓存目录不能作为业务数据目录");
  const id = createHash("sha256").update(`picked:${info.directory}\0${info.databaseName}`).digest("hex").slice(0, 24);
  pickedStorageCandidates.set(id, { ...info, id, label: "手动选择的数据目录" });
  return storageSnapshot();
});
ipcMain.handle("storage:apply", async (event, request = {}) => {
  requireStorageSender(event);
  if (storageOperation || startingApi || apiRuntime) throw new Error("请先重启进入数据管理状态，运行中的工作台不会直接切换数据库");
  if (!["use", "migrate", "create"].includes(request.action)) throw new Error("未知的数据操作");
  const selected = request.action === "create" ? null : storageCandidate(request.id);
  if (request.action === "create" && storageSnapshot({ rescan: true }).status !== "new") throw new Error("发现已有数据或目录冲突，不能创建空工作台");
  storageOperation = true; storageActionError = ""; storageProgress = request.action === "migrate" ? "正在检查来源与备份条件" : "正在检查数据目录";
  try {
    let info = selected;
    if (request.action === "migrate") {
      const options = migrationOptionsForSelection({ appData: desktopStorageOptions.appData, directory: selected.directory, targetDirectory: defaultUserDataPath });
      const migrated = await runStorageWorker({ action: "migrate", options });
      info = inspectDesktopStorageDirectory(migrated.directory);
    } else if (request.action === "use") {
      info = await runStorageWorker({ action: "use", directory: selected.directory });
    }
    if (info) saveDesktopStorageChoice({ configFile: storageChoiceFile, directory: info.directory, databaseName: info.databaseName });
    activeDataDirectory = info?.directory || defaultUserDataPath;
    activeDatabaseName = info?.databaseName || "whaleops.db";
    activeDatabaseOpenMode = request.action === "create" ? "create" : "existing";
    desktopStorageError = null; storageProgress = "正在连接选定的工作台";
    // Create is possible only after a clean read-only discovery AND explicit
    // user confirmation. Existing legacy workspaces never enter this branch.
    await startResolvedStorage();
    activeDatabaseOpenMode = "existing";
    if (!info) saveDesktopStorageChoice({ configFile: storageChoiceFile, directory: activeDataDirectory, databaseName: activeDatabaseName });
    desktopStorageSnapshot = discoverDesktopStorage({ ...desktopStorageOptions, configFile: storageChoiceFile });
    storageProgress = "数据目录已就绪；可以返回登录，迁移无需重复执行";
  } catch (error) { storageActionError = error.message; throw error; }
  finally { storageOperation = false; }
  return storageSnapshot();
});
ipcMain.handle("storage:prepare-maintenance", async event => {
  requireStorageSender(event);
  if (storageOperation || startingApi) throw new Error("正在处理数据或启动服务，请稍后再试");
  if (!apiRuntime) return storageSnapshot();
  if (platformLoginOperations.size) throw new Error("采集登录仍在进行，请先关闭登录窗口并完成采集");
  const response = await fetch(`${localApiUrl}/api/desktop/prepare-maintenance`, { method: "POST", headers: { "X-Desktop-Origin-Token": localApiOriginToken }, signal: AbortSignal.timeout(10000) });
  const result = await response.json();
  if (!response.ok || result.ready !== true) throw new Error(result.error || "尚不能确认服务空闲，请完成任务后再管理数据");
  const args = process.argv.slice(1).filter(argument => argument !== "--manage-data");
  args.push("--manage-data");
  app.relaunch({ args });
  app.quit(); // before-quit stops only the API owned by this desktop instance.
  return { ...storageSnapshot(), progress: "正在重启到登录页；不会自动迁移数据" };
});

ipcMain.handle("collector:getPlatformLoginStatus", (_event, platform) => (
  getPlatformLoginStatus(platform)
));

ipcMain.handle("collector:openPlatformLogin", (event, request) => (
  openPlatformLogin(request, BrowserWindow.fromWebContents(event.sender))
));

ipcMain.handle("collector:resolveAuthenticatedPage", (_event, request) => (
  resolveAuthenticatedPage(request)
));

ipcMain.handle("collector:saveMedia", (event, request) => (
  saveCollectorMedia(event, request)
));
ipcMain.handle("collector:prepareMedia", (event, request) => prepareCollectorMedia(event, request));
ipcMain.handle("collector:releaseMedia", (event, request) => releaseCollectorMedia(event, request));
ipcMain.handle("collector:revealSavedMedia", (event, request) => revealSavedCollectorMedia(event, request));

// The UI cache is separate from all selectable business data directories.
const ownsDesktopInstance = !app.isPackaged || app.requestSingleInstanceLock();
if (!ownsDesktopInstance) app.quit();
else Promise.resolve(app.whenReady()).then(async () => {
  if (desktopRollbackResult) {
    dialog.showMessageBoxSync({ type: "info", title: "工作台数据已恢复", message: "已恢复升级前目录，请重新打开程序。", detail: `本次新目录和备份均保留在：${desktopRollbackResult.backupDirectory}`, buttons: ["关闭"] });
    app.quit(); return;
  }
  Menu.setApplicationMenu(null);
  if (!DEV_URL) {
    const rendererUrl = pathToFileURL(path.join(__dirname, "..", "dist", "client", "index.html")).href;
    electronSession.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["http://127.0.0.1:*/*", "ws://127.0.0.1:*/*"] }, (details, callback) => {
      const headers = { ...details.requestHeaders };
      // No child frames, collector windows, other services, or remote origins
      // can receive this capability, including sandboxed Origin:null frames.
      for (const name of Object.keys(headers)) if (name.toLowerCase() === "x-desktop-origin-token") delete headers[name];
      let trusted = false;
      try {
        const frame = mainWindow?.webContents.mainFrame;
        const sender = details.frame;
        const target = new URL(details.url), api = new URL(localApiUrl);
        const frameUrl = new URL(sender?.url || "");
        frameUrl.hash = ""; frameUrl.search = "";
        trusted = !mainWindow.isDestroyed() && details.webContentsId === mainWindow.webContents.id
          && Number.isInteger(details.webContentsId) && Number.isInteger(sender?.processId) && Number.isInteger(sender?.routingId)
          && sender?.processId === frame?.processId && sender?.routingId === frame?.routingId
          && frameUrl.href === rendererUrl && ["http:", "ws:"].includes(target.protocol)
          && target.host === api.host;
      } catch { /* The API has not become ready, or the request is not trusted. */ }
      if (trusted) headers["X-Desktop-Origin-Token"] = localApiOriginToken;
      callback({ requestHeaders: headers });
    });
  }
  registerCollectorMediaProtocol();
  // Create the renderer first so the user sees the startup screen immediately.
  // The preload/API client still waits for the health-checked random loopback
  // URL before making any request, so this does not reintroduce the old
  // connection race.
  createMainWindow();
  try {
    // Data discovery errors and optional migration never prevent the login
    // shell from opening. A maintenance launch does not start any business API.
    if ((!managedStorageEnabled || desktopStorageSnapshot?.status === "ready") && !maintenanceRequested) await startResolvedStorage();
  } catch (error) {
    localApiError = error.message || "内置服务启动失败";
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("desktop:api-error", { message: error.message, logPath: apiRuntime?.logPath || "" });
    } else {
      dialog.showErrorBox("鲸鱼 AI 启动失败", error.stack || error.message);
      app.quit();
    }
  }

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  });
}).catch((error) => {
  dialog.showErrorBox("鲸鱼 AI 启动失败", error.stack || error.message);
  app.quit();
});

app.on("second-instance", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on("before-quit", (event) => {
  if (storageOperation || startingApi) { event.preventDefault(); return; }
  if (!apiRuntime) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  void apiRuntime.stop().finally(() => app.exit(0));
});

app.on("window-all-closed", () => {
  // This workbench owns its backend, so closing the last window closes the
  // entire app on all platforms, including its background collection sessions.
  app.quit();
});
