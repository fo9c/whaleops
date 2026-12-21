const base = require("./package.json").build;

// Installed Electron release line. Unlike the portable target, NSIS expands
// the application once during installation and launches the installed files
// directly on later runs.
const outputDirectoryName = process.env.WHALE_WIN_ELECTRON_OUTPUT_DIR || "win-electron-nsis-0-2-1";
const stageDirectoryName = process.env.WHALE_WIN_ELECTRON_STAGE_NAME || "desktop-stage-win-electron-nsis-0-2-1";

if (!/^win-electron-nsis(?:-[a-z0-9-]+)?$/.test(outputDirectoryName)) {
  throw new Error("WHALE_WIN_ELECTRON_OUTPUT_DIR must be a win-electron-nsis-* directory name");
}
if (!/^desktop-stage-win-electron-nsis(?:-[a-z0-9-]+)?$/.test(stageDirectoryName)) {
  throw new Error("WHALE_WIN_ELECTRON_STAGE_NAME must be a desktop-stage-win-electron-nsis-* directory name");
}

const requiredResources = new Map([
  ["runtime", `release/${stageDirectoryName}/runtime`],
  ["runtime/node_modules", `release/${stageDirectoryName}/runtime/node_modules`],
  ["browser", `release/${stageDirectoryName}/browser`],
]);

if (base.extraResources.length !== requiredResources.size
  || base.extraResources.some((entry) => !requiredResources.has(entry.to))) {
  throw new Error("The base desktop configuration is missing a required Windows Electron resource");
}

module.exports = {
  ...base,
  productName: "鲸鱼 AI",
  executableName: "whaleops",
  directories: {
    ...base.directories,
    app: `release/${stageDirectoryName}/app`,
    output: `release/${outputDirectoryName}`,
  },
  extraResources: base.extraResources.map((entry) => ({
    ...entry,
    from: requiredResources.get(entry.to),
  })),
  win: {
    ...base.win,
    target: [{ target: "nsis", arch: ["x64"] }],
    artifactName: "WhaleAI-Electron-Setup-${version}.${ext}",
  },
  nsis: {
    // Keep installation separate from workspace data setup and let users
    // choose where the program files are installed on a fresh Windows PC.
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "鲸鱼 AI",
    runAfterFinish: false,
    deleteAppDataOnUninstall: false,
    menuCategory: "鲸鱼 AI",
  },
};
