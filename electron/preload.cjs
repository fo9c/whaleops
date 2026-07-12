const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  apiBaseUrl: process.env.YINGYAN_API_URL || "http://127.0.0.1:8787",
  getInfo: () => ipcRenderer.invoke("app:getInfo"),
});
