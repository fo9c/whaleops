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

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  apiBaseUrl: process.env.YINGYAN_API_URL || "http://127.0.0.1:8234",
  getInfo: () => ipcRenderer.invoke("app:getInfo"),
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
