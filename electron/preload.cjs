const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke("app:getInfo"),
});
