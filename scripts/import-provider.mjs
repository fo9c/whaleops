import fs from "node:fs";
import { saveProvider } from "../server/store.mjs";

const csvPath = process.argv[2];
if (!csvPath) throw new Error("请传入百炼 API Key CSV 文件路径");

const values = Object.fromEntries(
  fs.readFileSync(csvPath, "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const comma = line.indexOf(",");
      return [line.slice(0, comma), line.slice(comma + 1)];
    }),
);

if (!values.apiKey) throw new Error("CSV 中未找到 apiKey");

const provider = saveProvider({
  name: "阿里云百炼",
  baseUrl: values.openAiCompatible,
  workspaceId: values.workspaceId,
  defaultModel: "qwen3.8-flash",
  apiKey: values.apiKey,
});

process.stdout.write(`PROVIDER_IMPORTED ${JSON.stringify({
  name: provider.name,
  workspaceId: provider.workspaceId,
  defaultModel: provider.defaultModel,
  hasApiKey: provider.hasApiKey,
})}\n`);
