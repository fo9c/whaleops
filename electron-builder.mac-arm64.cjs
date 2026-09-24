const base = require("./package.json").build;
const runtimeResources = base.extraResources.filter((entry) => entry.to === "runtime" || entry.to === "runtime/node_modules");
const outputDirectoryName = process.env.WHALE_MAC_OUTPUT_DIR || "mac-arm64-current";
const stageDirectoryName = process.env.WHALE_MAC_STAGE_NAME || "desktop-stage-mac-arm64";

if (!/^mac-arm64(?:-[a-z0-9-]+)?$/.test(outputDirectoryName)) {
  throw new Error("WHALE_MAC_OUTPUT_DIR must be a mac-arm64-* directory name");
}
if (!/^desktop-stage-mac-arm64(?:-[a-z0-9-]+)?$/.test(stageDirectoryName)) {
  throw new Error("WHALE_MAC_STAGE_NAME must be a desktop-stage-mac-arm64-* directory name");
}

if (runtimeResources.length !== 2) throw new Error("The base desktop configuration is missing its complete bundled runtime resources");

module.exports = {
  ...base,
  directories: {
    ...base.directories,
    app: `release/${stageDirectoryName}/app`,
    output: `release/${outputDirectoryName}`,
  },
  extraResources: runtimeResources.map((entry) => ({
    ...entry,
    from: entry.to === "runtime"
      ? `release/${stageDirectoryName}/runtime`
      : `release/${stageDirectoryName}/runtime/node_modules`,
  })),
  mac: {
    ...base.mac,
    target: ["dmg"],
    icon: "build-assets/icon.icns",
    artifactName: "Jingyu-AI-${version}-arm64.${ext}",
    identity: null,
  },
};
