const { app, BrowserWindow, ipcMain, Menu, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const APP_ID = "com.yingyan.ai";
const DEV_URL = process.env.ELECTRON_RENDERER_URL;
const SMOKE_MODE = process.env.ELECTRON_SMOKE === "1";

if (SMOKE_MODE) app.disableHardwareAcceleration();

app.setName("影研 AI");
app.setAppUserModelId(APP_ID);

function isExternalUrl(url) {
  return /^https?:\/\//i.test(url) && (!DEV_URL || !url.startsWith(DEV_URL));
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: "#f4f6f8",
    title: "影研 AI",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isExternalUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  window.once("ready-to-show", () => {
    if (!SMOKE_MODE) window.show();
  });

  window.webContents.once("did-finish-load", async () => {
    if (!SMOKE_MODE) return;

    try {
      const state = await window.webContents.executeJavaScript(`({
        title: document.title,
        heading: document.querySelector('h1')?.textContent || '',
        imageCount: document.images.length,
        loadedImages: [...document.images].filter((image) => image.complete && image.naturalWidth > 0).length
      })`);

      if (state.heading !== "WAN3 视频生成" || state.imageCount === 0 || state.loadedImages !== state.imageCount) {
        throw new Error(`Unexpected renderer state: ${JSON.stringify(state)}`);
      }

      const qaDirectory = path.join(process.cwd(), "qa");
      fs.mkdirSync(qaDirectory, { recursive: true });
      fs.writeFileSync(path.join(qaDirectory, "electron-smoke.json"), JSON.stringify(state, null, 2), "utf8");
      process.stdout.write(`ELECTRON_SMOKE_OK ${JSON.stringify(state)}\n`);
      app.exit(0);
    } catch (error) {
      process.stderr.write(`ELECTRON_SMOKE_FAILED ${error.stack || error.message}\n`);
      app.exit(1);
    }
  });

  if (DEV_URL) {
    window.loadURL(DEV_URL);
  } else {
    window.loadFile(path.join(__dirname, "..", "dist", "client", "index.html"));
  }

  return window;
}

ipcMain.handle("app:getInfo", () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
}));

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
