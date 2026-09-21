import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(root, "release");
const stage = path.join(release, "desktop-stage");
const output = path.join(release, "whaleops-windows-service");
const nodeVersion = process.env.WHALEOPS_NODE_VERSION || "22.14.0";
const nodeZip = path.join(release, `node-v${nodeVersion}-win-x64.zip`);
const nodeUrl = `https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-win-x64.zip`;

await exec("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
await exec("node", ["scripts/prepare-desktop-build.mjs", "--skip-browser"], { cwd: root, stdio: "inherit" });
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(stage, "runtime"), path.join(output, "runtime"), { recursive: true });
await fs.cp(path.join(root, "dist", "client"), path.join(output, "web"), { recursive: true });
await fs.cp(path.join(root, "scripts", "windows-service-launcher.mjs"), path.join(output, "launcher.mjs"));
if (!(await fs.stat(nodeZip).catch(() => null))) {
  await exec("curl", ["-fL", "--retry", "3", "-o", nodeZip, nodeUrl], { cwd: root, stdio: "inherit" });
}
const extract = path.join(release, "node-win-x64");
await fs.rm(extract, { recursive: true, force: true });
await fs.mkdir(extract, { recursive: true });
await exec("ditto", ["-x", "-k", nodeZip, extract]);
const nodeBinary = path.join(extract, `node-v${nodeVersion}-win-x64`, "node.exe");
await fs.copyFile(nodeBinary, path.join(output, "node.exe"));
await fs.writeFile(path.join(output, "start-whaleops.cmd"), "@echo off\r\ncd /d \"%~dp0\"\r\nstart \"\" /b node.exe launcher.mjs\r\n");
await fs.writeFile(path.join(output, "start-whaleops.vbs"), [
  'Set shell = CreateObject("WScript.Shell")',
  'Set fso = CreateObject("Scripting.FileSystemObject")',
  'scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)',
  'shell.Run """" & scriptDir & "\\start-whaleops.cmd"""", 0, False',
  '',
].join("\r\n"));
await fs.writeFile(path.join(output, "README.txt"), "双击 start-whaleops.vbs 启动鲸鱼 AI。数据保存在 %APPDATA%\\whaleops；更新时保留该目录。\r\n");
const zipPath = path.join(release, "whaleops-windows-service.zip");
await fs.rm(zipPath, { force: true });
await exec("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", output, zipPath]);
console.log(`Windows service package ready: ${path.join(release, "whaleops-windows-service.zip")}`);
