const { contextBridge, ipcRenderer } = require("electron");

function collectorLoginRequest(input) {
  if (typeof input === "string") return input;
  return {
    platform: typeof input?.platform === "string" ? input.platform : "",
    url: typeof input?.url === "string" ? input.url : undefined,
    force: input?.force === true,
  };
}

function collectorResolveRequest(input) {
  return {
    platform: typeof input?.platform === "string" ? input.platform : "",
    url: typeof input?.url === "string" ? input.url : "",
  };
}

function collectorSaveRequest(input) {
  return {
    localUrl: typeof input?.localUrl === "string" ? input.localUrl : "",
    suggestedName: typeof input?.suggestedName === "string" ? input.suggestedName : "",
    sessionToken: typeof input?.sessionToken === "string" ? input.sessionToken : "",
    deviceId: typeof input?.deviceId === "string" ? input.deviceId : "",
  };
}

const apiArgument = process.argv.find((argument) => argument.startsWith("--yingyan-api-url="));
let apiBaseUrl = apiArgument
  ? apiArgument.slice("--yingyan-api-url=".length)
  : process.env.YINGYAN_API_URL || "";
let apiStartupError = "";
let apiReadyResolve;
let apiReady = new Promise((resolve) => { apiReadyResolve = resolve; });
if (apiBaseUrl) apiReadyResolve(apiBaseUrl);

function acceptApiState(state = {}) {
  if (typeof state.apiBaseUrl === "string" && state.apiBaseUrl) {
    apiBaseUrl = state.apiBaseUrl;
    apiStartupError = "";
    apiReadyResolve(apiBaseUrl);
    return;
  }
  if (typeof state.error === "string" && state.error) {
    apiStartupError = state.error;
    apiReadyResolve("");
  }
}

// The desktop window is shown before its local API has finished starting.
// Ask the main process for the current state as well as listening for its
// event, so a fast API startup cannot be lost before this preload subscribes.
ipcRenderer.on("desktop:api-ready", (_event, payload) => acceptApiState(payload));
ipcRenderer.on("desktop:api-error", (_event, payload) => acceptApiState({ error: payload?.message }));
ipcRenderer.on("desktop:api-starting", () => {
  apiBaseUrl = ""; apiStartupError = "";
  apiReady = new Promise((resolve) => { apiReadyResolve = resolve; });
});
if (!apiBaseUrl) {
  ipcRenderer.invoke("desktop:get-api-state").then(acceptApiState).catch(() => {});
}

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  get apiBaseUrl() { return apiBaseUrl; },
  waitForApi: () => apiReady.then((url) => {
    if (url) return url;
    throw new Error(apiStartupError || "桌面本地服务启动失败");
  }),
  getInfo: () => ipcRenderer.invoke("app:getInfo"),
  storage: Object.freeze({
    getInfo: () => ipcRenderer.invoke("storage:getInfo"),
    open: request => ipcRenderer.invoke("storage:open", request?.id ? { id: String(request.id) } : {}),
    rescan: () => ipcRenderer.invoke("storage:rescan"),
    choose: () => ipcRenderer.invoke("storage:choose"),
    apply: request => ipcRenderer.invoke("storage:apply", { id: typeof request?.id === "string" ? request.id : "", action: typeof request?.action === "string" ? request.action : "" }),
    prepareMaintenance: () => ipcRenderer.invoke("storage:prepare-maintenance"),
  }),
  collector: Object.freeze({
    getPlatformLoginStatus: (platform) => (
      ipcRenderer.invoke("collector:getPlatformLoginStatus", typeof platform === "string" ? platform : "")
    ),
    openPlatformLogin: (request) => (
      ipcRenderer.invoke("collector:openPlatformLogin", collectorLoginRequest(request))
    ),
    openPlatformVerification: (platform, url) => (
      ipcRenderer.invoke("collector:openPlatformLogin", { platform, url, force: true })
    ),
    resolveAuthenticatedPage: (request) => (
      ipcRenderer.invoke("collector:resolveAuthenticatedPage", collectorResolveRequest(request))
    ),
    saveMedia: (request) => (
      ipcRenderer.invoke("collector:saveMedia", collectorSaveRequest(request))
    ),
    prepareMedia: (request) => ipcRenderer.invoke("collector:prepareMedia", { localUrl: typeof request?.localUrl === "string" ? request.localUrl : "", sessionToken: typeof request?.sessionToken === "string" ? request.sessionToken : "", deviceId: typeof request?.deviceId === "string" ? request.deviceId : "" }),
    releaseMedia: (request) => ipcRenderer.invoke("collector:releaseMedia", { localUrl: typeof request?.localUrl === "string" ? request.localUrl : "" }),
    revealSavedMedia: (request) => ipcRenderer.invoke("collector:revealSavedMedia", { path: typeof request?.path === "string" ? request.path : "" }),
  }),
});
