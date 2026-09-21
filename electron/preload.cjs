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
  };
}

const apiArgument = process.argv.find((argument) => argument.startsWith("--yingyan-api-url="));
let apiBaseUrl = apiArgument
  ? apiArgument.slice("--yingyan-api-url=".length)
  : process.env.YINGYAN_API_URL || "";
let apiReadyResolve;
const apiReady = new Promise((resolve) => { apiReadyResolve = resolve; });
if (apiBaseUrl) apiReadyResolve(apiBaseUrl);

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  get apiBaseUrl() { return apiBaseUrl; },
  waitForApi: () => apiReady,
  getInfo: () => ipcRenderer.invoke("app:getInfo"),
  storage: Object.freeze({
    getInfo: () => ipcRenderer.invoke("storage:getInfo"),
    open: () => ipcRenderer.invoke("storage:open"),
    confirm: () => ipcRenderer.invoke("storage:confirm"),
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
  }),
});

ipcRenderer.on("desktop:api-ready", (_event, payload) => {
  apiBaseUrl = typeof payload?.apiBaseUrl === "string" ? payload.apiBaseUrl : "";
  if (apiBaseUrl) apiReadyResolve(apiBaseUrl);
});
