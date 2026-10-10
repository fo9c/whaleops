// Standalone CUA acceptance host. It renders the real workspace, pipeline and
// save/read publication code, while every API is intercepted in memory. No
// production server, database, model credential or paid model is imported.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "whale-breakdown-partial-cua-"));
const records = new Map();
const calls = [];
const unexpected = [];
const counts = { readySaveAttempts: 0, readySaveFailures: 0, archiveReads: 0, historyReads: 0 };
let failFirstReadySave = true;
let lastModelResult;
const sentences = ["为什么效果不同？", "先比较两个具体方法。", "结尾给出新的解释。"].map((text, index) => ({
  id: `sentence-${index + 1}`, start: index * 4, end: (index + 1) * 4, text, timeUnit: "s",
}));

const reply = (response, value, status = 200) => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
};
const overall = sections => ({
  overview: {
    coreKernel: "对比方法后解释差异，而不是文件名的预设结论", contentMechanism: ["用对比证据改变对效果的判断"],
    hook: "开场提出差异问题，为后续方法对比设置悬念",
    hookEvidence: [{ quote: sentences[0].text, sentenceIds: [sentences[0].id] }], hookEvidenceAbsenceReason: "",
    emotionStages: [{ label: "好奇", description: "差异问题促使观看后续对比", sectionIds: [sections[0].id] }], emotionAbsenceReason: "",
    conversionStages: [], conversionAbsenceReason: "没有行动或购买引导，不能推断转化机制",
  },
  narrativeStages: sections.map(section => ({ label: section.title, description: "根据整片上下文推进下一段说明", sectionIds: [section.id] })),
  replication: { mustKeep: ["保留提问与具体方法对比的联系。".repeat(90)], replaceable: ["更换例子但不改变比较条件"], bonus: ["补充相同条件下的演示"], avoid: [] },
});

const vite = await createServer({
  root: process.cwd(), configFile: false, cacheDir: path.join(scratch, ".vite"), logLevel: "error",
  plugins: [react(), {
    name: "isolated-partial-completion-cua",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        try {
          const route = new URL(request.url, "http://127.0.0.1").pathname;
          if (route === "/qa-completion") {
            response.setHeader("content-type", "text/html");
            response.setHeader("cache-control", "no-store");
            // Keep all network requests on the isolated host. The app still
            // executes its own real pipeline and canonical publication path.
            response.setHeader("content-security-policy", "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:");
            return response.end(await server.transformIndexHtml(route, '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>隔离验收 · 部分解析</title></head><body><div id="root"></div><script type="module" src="/qa/breakdown-v2/workspace-fixture.jsx"></script></body></html>'));
          }
          if (route === "/qa-status") {
            const ready = [...records.values()].find(record => record.analysisStatus === "ready");
            const report = ready?.facts?.breakdownInsights;
            return reply(response, {
              isolated: true, ...counts, recordCount: records.size, modelCallCount: calls.length,
              modelStages: calls.map(call => call.stage), modelCallKeysUnique: new Set(calls.map(call => call.key)).size === calls.length,
              unexpectedApiCount: unexpected.length,
              savedReport: report ? {
                schemaVersion: report.schemaVersion, reportStatus: report.reportStatus, completeness: report.completeness,
                sectionCount: report.sectionAnalyses?.length || 0, visualEvidenceCount: report.visualEvidence?.length || 0,
                secondPurposeMissing: !report.sectionAnalyses?.[1]?.purpose,
              } : null,
            });
          }
          if (!route.startsWith("/api/")) return next();
          if (route === "/api/settings/provider") return reply(response, { hasApiKey: true });
          if (route === "/api/tool-templates/audio-transcription") return reply(response, { tool: { modelGroups: [{ models: [{ id: "qwen3-asr-flash", acceptsFile: true, supportsVideo: true }] }] } });
          if (route === "/api/credits/pricing") return reply(response, { pricing: [] });
          if (route === "/api/collector/records") return reply(response, { records: [] });
          if (route === "/api/audio/transcriptions") {
            request.resume();
            return reply(response, { run: { id: "asr-isolated", taskStatus: "completed", transcriptText: sentences.map(item => item.text).join(""), segments: sentences } });
          }
          if (route === "/api/video-breakdown/records" && request.method === "GET") {
            counts.historyReads += 1;
            return reply(response, { records: [...records.values()], deletedRecordIds: [] });
          }
          let body;
          if (request.method === "POST") {
            const parts = [];
            for await (const part of request) parts.push(part);
            body = JSON.parse(Buffer.concat(parts).toString());
          }
          if (route === "/api/video-breakdown/records" && request.method === "POST") {
            if (body.analysisStatus === "ready") {
              counts.readySaveAttempts += 1;
              if (failFirstReadySave) {
                failFirstReadySave = false;
                counts.readySaveFailures += 1;
                return reply(response, { error: "隔离验收：首次保存失败，请重试保存" }, 503);
              }
            }
            const record = { ...body, createdAt: records.get(body.id)?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUserId: "isolated" };
            records.set(record.id, record);
            return reply(response, { record });
          }
          if (route.startsWith("/api/video-breakdown/records/") && request.method === "GET") {
            counts.archiveReads += 1;
            const record = records.get(decodeURIComponent(route.split("/").at(-1)));
            return record ? reply(response, { record }) : reply(response, { error: "隔离记录不存在" }, 404);
          }
          if (route === "/api/chat") {
            const stage = String(request.headers["idempotency-key"]).match(/:(visual|planning|context|synthesis|repair):\d+$/)?.[1];
            calls.push({ stage, key: request.headers["idempotency-key"] });
            let result;
            if (stage === "visual") {
              result = { frames: body.attachments.map(item => ({ id: item.name.slice(0, -4), scene: "隔离生成的测试图案", subjects: [], actions: [], visibleText: [], visualPurpose: "观察颜色变化", uncertainties: ["静态帧不能证明动作过程"] })) };
              delete result.frames[0].subjects;
            } else if (stage === "planning") {
              result = { sections: sentences.map((_item, index) => ({ id: `section-${index + 1}`, title: ["提出差异问题", "比较具体方法", "结尾解释发生转折"][index], tag: "内容", startSentenceIndex: index + 1, endSentenceIndex: index + 1 })) };
            } else if (stage === "context") {
              const sections = JSON.parse(body.prompt.split("本批板块：")[1].split("\n")[0]);
              result = { ...overall(sections), sectionAnalyses: sections.map(section => ({
                sectionId: section.id, summary: `本段${section.title}，口播与画面证据分别记录，不能把静态帧当完整动作。`,
                purpose: "结合整片结构：承接前段的问题，在此提供比较信息，叙事转向原因解释，并为下一段建立前提。".repeat(30),
                transition: { fromPrevious: "承接差异问题", whyNow: "先比较再解释", pacing: "说明叙事转向，画面连续动作无法判断", toNext: "为原因说明提供前提" },
                evidence: { sentenceIds: section.sentenceIds, shotIds: section.shotIds },
              })) };
              delete result.sectionAnalyses[1].purpose;
            } else if (stage === "repair") {
              result = structuredClone(lastModelResult);
            } else {
              unexpected.push(`model ${stage}`);
              return reply(response, { error: "隔离验收不支持此模拟阶段" }, 500);
            }
            lastModelResult = result;
            return reply(response, { response: { choices: [{ message: { content: JSON.stringify(result) } }] } });
          }
          unexpected.push(`${request.method} ${route}`);
          return reply(response, { error: "隔离验收：禁止访问任何真实 API" }, 501);
        } catch {
          return reply(response, { error: "隔离验收请求格式无效" }, 400);
        }
      });
    },
  }],
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
await new Promise((resolve, reject) => {
  vite.httpServer.once("error", reject);
  vite.httpServer.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
console.log(`Isolated partial-completion workspace: ${origin}/qa-completion`);
console.log(`Acceptance counts and completeness: ${origin}/qa-status`);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => {
  await vite.close();
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(0);
});
