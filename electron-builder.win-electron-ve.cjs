const base = require("./package.json").build;

// An isolated experimental Electron build for the Windows x64 VE folder.
// Keep it separate from the project's default Windows browser-launcher build.
const outputDirectoryName = process.env.WHALE_WIN_ELECTRON_OUTPUT_DIR || "win-electron-ve-20260923";
const stageDirectoryName = process.env.WHALE_WIN_ELECTRON_STAGE_NAME || "desktop-stage-win-electron-ve-20260923";

if (!/^win-electron-ve(?:-[a-z0-9-]+)?$/.test(outputDirectoryName)) {
  throw new Error("WHALE_WIN_ELECTRON_OUTPUT_DIR must be a win-electron-ve-* directory name");
}
if (!/^desktop-stage-win-electron-ve(?:-[a-z0-9-]+)?$/.test(stageDirectoryName)) {
  throw new Error("WHALE_WIN_ELECTRON_STAGE_NAME must be a desktop-stage-win-electron-ve-* directory name");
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
    artifactName: "Whaleops-Win-Electron-VE-20260923-${version}.${ext}",
  },
};
