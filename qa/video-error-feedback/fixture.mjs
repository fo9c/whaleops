// Isolated UI fixture: no business server, database, provider or billing imports.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const cases = [
  ['image-size', 'FAILED', 'InvalidParameter', 'Error validating image resolution: {"code":400,"message":"image https://fixture.invalid/input.png?Signature=fixture-only resolution must be at least 240x240, got 221x462"}', '隔离样例：参考图片尺寸不足'],
  ['review', 'FAILED', 'DataInspectionFailed', 'Input data may contain inappropriate content', '隔离样例：内容审核'],
  ['access', 'FAILED', 'DownloadFailed', 'Failed to download input image', '隔离样例：素材读取失败'],
  ['unknown-error', 'FAILED', 'NewProviderError', 'Unrecognized provider response', '隔离样例：未知失败原因'],
  ['missing-output', 'SUCCEEDED', '', '', '隔离样例：成功但作品未加载'],
  ['unknown-state', 'UNKNOWN', '', '', '隔离样例：任务状态待确认'],
  ['network', 'RUNNING', '', '', '隔离样例：查询异常而非失败'],
  ['running', 'RUNNING', '', '', '隔离样例：正常生成中'],
];
const runs = cases.map(([id, taskStatus, errorCode, errorMessage, prompt], index) => ({
  id, taskStatus, errorCode, errorMessage, prompt,
  model: 'wan3.0-video', mode: 'reference', region: 'cn-beijing', taskId: `fixture-${id}`,
  parameters: { resolution: '720P', ratio: '9:16', duration: 30, audio: true },
  response: { output: { task_status: taskStatus, code: errorCode, message: errorMessage } },
  createdAt: `2026-10-12T08:${String(35 - index).padStart(2, '0')}:00.000Z`,
  ownerUserId: 'fixture-user', recordVisibility: 'workspace',
}));
const requests = [];
let vite;
async function fixtureMiddleware(request, response, next) {
  const route = new URL(request.url, 'http://fixture.local').pathname;
  const json = (body, status = 200) => { response.statusCode = status; response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(body)); };
  if (route === '/') {
    const html = '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>视频错误说明 · 隔离验证</title></head><body><div id="root"></div><script type="module" src="/qa/video-error-feedback/fixture.jsx"></script></body></html>';
    response.setHeader('content-type', 'text/html'); response.end(await vite.transformIndexHtml('/', html)); return;
  }
  if (route === '/__qa') return json({ productionDatabaseOpened: false, modelCalls: 0, creditChanges: 0, requests });
  if (!route.startsWith('/api/')) return next();
  requests.push({ method: request.method, path: route });
  if (route === '/api/settings/provider') return json({ name: '隔离配置', configured: true, defaultModel: 'wan3.0-video' });
  if (route === '/api/video-runs') return json({ runs });
  if (route === '/api/assets') return json({ assets: [] });
  if (route === '/api/credits/pricing') return json({ rules: [] });
  const match = route.match(/^\/api\/video-runs\/([^/]+)(\/refresh)?$/);
  if (match) {
    if (match[2] && match[1] === 'network') return json({ error: '隔离模拟：状态查询超时' }, 503);
    return json(runs.find(run => run.id === match[1]) || {}, 200);
  }
  return json({ error: '隔离验证禁止生成或写入' }, 405);
}
vite = await createServer({ root, configFile: false,
  plugins: [react(), { name: 'isolated-video-errors', configureServer(server) { server.middlewares.use(fixtureMiddleware); } }],
  server: { host: '127.0.0.1', port: 5189, strictPort: true },
});
await vite.listen();
console.log('Isolated video feedback fixture http://127.0.0.1:5189');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await vite.close(); process.exit(0); });
