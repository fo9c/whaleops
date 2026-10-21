// Pure in-memory UI fixture. Never imports the business server, database,
// credentials, providers or billing. Every /api request is handled here.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const video = readFileSync(new URL('../../public/assets/home-previews/product-film.mp4', import.meta.url));
const avatar = readFileSync(new URL('../../public/assets/digital-human-model-sample.png', import.meta.url));
const storyboard = readFileSync(new URL('../../public/assets/digital-human-storyboard-sample.png', import.meta.url));
const createdAt = '2026-10-20T12:00:00.000Z';
const rules = {
  speakerRole: '专业讲解者', motionFrequency: '低', performanceStyle: '亲近平和',
  personFeatures: '隔离解析结果：浅色衣服的讲解人物', contentType: '隔离说明',
  purpose: '展示已经生成且需要保存的真实模拟结果', tone: '自然清晰',
  gazePolicy: '自然看向镜头', actionNotes: ['轻微手势'], avoid: ['夸张动作'],
};
const scenes = [
  ['自然开场', '人物看向镜头，保持稳定。'],
  ['内容展开', '讲解当前主题，手势轻微。'],
  ['重点强调', '自然强调一句重点。'],
  ['自然收束', '回看镜头，保持人物一致。'],
];
const base = {
  createdAt, updatedAt: createdAt, ownerUserId: 'fixture-original-author', ownerDisplayName: '隔离创建者',
  viewerReadOnly: false, viewerCanDelete: true, script: '这是一段隔离验证口播。',
  avatarUrl: '/api/qa/avatar.png', avatarName: '隔离人物.png', avatarType: 'image/png', avatarSize: avatar.length,
  settings: { ratio: '9:16', resolution: '720P', storyboardDuration: 5, smartDuration: false, audio: true },
  rules, scenes, storyboardUrl: '/api/qa/storyboard.png', storyboardPrompt: '隔离四格分镜提示词',
  imageRunId: 'fixture-image-run', videoPrompt: '隔离视频提示词，仅模拟，不调用真实服务。',
};
const records = new Map([
  ['fixture-rules', { ...base, id: 'fixture-rules', title: '隔离：规则编辑与保存失败', status: 'rules-review', stage: 0 }],
  ['fixture-storyboard', { ...base, id: 'fixture-storyboard', title: '隔离：已审核分镜待提交', status: 'storyboard-review', stage: 1 }],
  ['fixture-unknown', { ...base, id: 'fixture-unknown', title: '隔离：任务状态待确认', status: 'video-generating', stage: 2, videoRunId: 'fixture-video-unknown', videoTaskId: 'fixture-task-unknown', videoTaskStatus: 'UNKNOWN' }],
  ['fixture-submitting', { ...base, id: 'fixture-submitting', title: '隔离：提交响应中断', status: 'video-generating', stage: 2, videoSubmissionStartedAt: createdAt, videoTaskStatus: 'UNKNOWN', videoSubmissionId: 'fixture-submission-uncertain', videoSubmissionState: 'uncertain' }],
  ['fixture-completed', { ...base, id: 'fixture-completed', title: '隔离：本地归档优先播放', status: 'completed', stage: 2, videoRunId: 'fixture-video-completed', videoTaskId: 'fixture-task-completed', videoTaskStatus: 'SUCCEEDED', videoUrl: 'https://expired.invalid/old-upstream.mp4', archivedVideoUrl: '/api/qa/completed.mp4' }],
]);
const calls = [];
let failNextSave = false;
let videoSubmitMode = 'unknown';
let vite;

function state() {
  return {
    productionDatabaseOpened: false, realModelCalls: 0, realCreditChanges: 0,
    fakeModelCalls: calls.filter(call => ['/api/chat', '/api/images/generate', '/api/videos/tasks'].includes(call.path)).length,
    fakeVideoCalls: calls.filter(call => call.path === '/api/videos/tasks').length,
    failNextSave, videoSubmitMode, calls,
    records: [...records.values()],
  };
}
function media(request, response, bytes, contentType) {
  const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  response.setHeader('Content-Type', contentType);
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('Cache-Control', 'no-store');
  if (range) {
    const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
    if (start > end) { response.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` }); response.end(); return; }
    response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': end - start + 1 });
    response.end(bytes.subarray(start, end + 1)); return;
  }
  response.setHeader('Content-Length', bytes.length); response.end(bytes);
}
async function fixture(request, response, next) {
  const url = new URL(request.url, 'http://fixture.local');
  const route = url.pathname;
  const send = (value, status = 200) => {
    response.statusCode = status; response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(value));
  };
  if (route === '/') {
    const html = '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>数字人口播可靠性 · 隔离验证</title></head><body><div id="root"></div><script type="module" src="/qa/digital-human-reliability/fixture.jsx"></script></body></html>';
    response.setHeader('Content-Type', 'text/html');
    response.end(await vite.transformIndexHtml('/', html)); return;
  }
  if (route === '/__qa/state') return send(state());
  if (route === '/__qa/control') {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const command = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (command.action === 'fail-save') failNextSave = true;
    if (command.action === 'submit-unknown') videoSubmitMode = 'unknown';
    if (command.action === 'submit-success') videoSubmitMode = 'success';
    return send(state());
  }
  if (!route.startsWith('/api/')) return next();
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const body = request.headers['content-type']?.includes('application/json') && bytes.length ? JSON.parse(bytes.toString()) : null;
  calls.push({ method: request.method, path: route, recordStatus: body?.record?.status, recordId: body?.parentRecordId || body?.id, at: new Date().toISOString() });
  if (route === '/api/qa/avatar.png') return media(request, response, avatar, 'image/png');
  if (route === '/api/qa/storyboard.png') return media(request, response, storyboard, 'image/png');
  if (route === '/api/qa/completed.mp4') return media(request, response, video, 'video/mp4');
  if (route === '/api/settings/provider') return send({ hasApiKey: true, configured: true, name: '隔离模型模拟' });
  if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'fixture-user', role: 'workspace-user', name: '隔离验证' } });
  if (route === '/api/credits/pricing') return send({ rules: [], pricing: [] });
  if (route === '/api/digital-human-records' && request.method === 'GET') return send({ records: [...records.values()] });
  if (route === '/api/digital-human-records' && request.method === 'POST') {
    const record = { ...body.record, id: body.id, createdAt, updatedAt: createdAt, ownerUserId: 'fixture-user', ownerDisplayName: '隔离验证' };
    records.set(record.id, record); return send({ record }, 201);
  }
  const recordRoute = route.match(/^\/api\/digital-human-records\/([^/]+)(\/avatar)?$/);
  if (recordRoute) {
    const id = decodeURIComponent(recordRoute[1]), record = records.get(id);
    if (!record) return send({ error: '隔离记录不存在' }, 404);
    if (recordRoute[2]) {
      if (request.method === 'GET') return media(request, response, avatar, 'image/png');
      record.avatarUrl = '/api/qa/avatar.png'; return send({ record });
    }
    if (request.method === 'GET') return send({ record });
    if (request.method === 'PUT') {
      if (failNextSave && body?.record?.status === 'rules-review') {
        failNextSave = false; calls.at(-1).injectedFailure = true;
        return send({ error: '隔离模拟：记录暂时无法保存，请重试保存。', code: 'FIXTURE_SAVE_FAILED' }, 503);
      }
      const updated = { ...record, ...body.record, id, ownerUserId: record.ownerUserId, ownerDisplayName: record.ownerDisplayName };
      records.set(id, updated); return send({ record: updated });
    }
  }
  if (route === '/api/chat' && request.method === 'POST') {
    const action = body.workflowStage === '动作脚本';
    const answer = body.workflowStage === '视频提示词' ? '隔离视频提示词，不请求真实上游。'
      : JSON.stringify(action ? { summary: '隔离分镜脚本', continuity: '保持人物一致', frames: scenes.map(([title, description]) => ({ title, description })) } : rules);
    return send({ answer, message: { content: answer }, conversation: { id: `fixture-chat-${calls.length}`, messages: [{ role: 'assistant', content: answer }] }, model: body.model });
  }
  if (route === '/api/images/generate') return send({ run: { id: 'fixture-image-generated' }, assets: [{ id: 'fixture-storyboard', isLocal: true, mediaUrl: '/api/qa/storyboard.png' }] });
  if (route === '/api/assets/fixture-storyboard/media') return media(request, response, storyboard, 'image/png');
  if (route === '/api/videos/tasks') {
    if (videoSubmitMode === 'unknown') {
      const record = records.get(body.parentRecordId);
      if (record) records.set(record.id, { ...record, status: 'video-generating', videoTaskStatus: 'UNKNOWN', videoSubmissionId: body.videoSubmissionId || 'fixture-submission-new', videoSubmissionState: 'uncertain' });
      return send({ error: '任务提交状态待确认，请查询已有任务。', code: 'DIGITAL_HUMAN_SUBMISSION_UNCERTAIN' }, 409);
    }
    const run = { id: 'fixture-video-new', taskId: 'fixture-task-new', taskStatus: 'RUNNING' };
    const record = records.get(body.parentRecordId);
    if (record) records.set(record.id, { ...record, status: 'video-generating', videoRunId: run.id, videoTaskId: run.taskId, videoTaskStatus: run.taskStatus });
    return send({ run }, 201);
  }
  const runRoute = route.match(/^\/api\/video-runs\/([^/]+)(\/refresh)?$/);
  if (runRoute) {
    const completed = runRoute[1] === 'fixture-video-completed';
    return send({ id: runRoute[1], taskId: completed ? 'fixture-task-completed' : 'fixture-task-unknown', taskStatus: completed ? 'SUCCEEDED' : 'UNKNOWN', videoUrl: completed ? 'https://expired.invalid/old-upstream.mp4' : '', archivedVideoUrl: completed ? '/api/qa/completed.mp4' : null });
  }
  return send({ error: '隔离验证禁止此请求', path: route }, 405);
}
vite = await createServer({
  root, configFile: false,
  plugins: [react(), { name: 'digital-human-isolated-fixture', configureServer(server) { server.middlewares.use(fixture); } }],
  server: { host: '127.0.0.1', port: 5193, strictPort: true },
});
await vite.listen();
console.log('Digital-human isolated reliability fixture: http://127.0.0.1:5193');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await vite.close(); process.exit(0); });
