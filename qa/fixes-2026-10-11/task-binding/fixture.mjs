import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replacementSignature, remakeAnalysisForUse } from '../../../src/one-click-remake.js';
import { turboSignature } from '../../../src/remake-turbo.js';
import { enforceRemakeNoSubtitles } from '../../../server/remake-prompt-policy.mjs';

// Only fake API state is loaded here. No backend/store module, database,
// provider or browser automation is imported or started by this fixture.
// Run this server separately, then operate its visible controls through CUA.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'whale-task-binding-'));
const evidence = fileURLToPath(new URL('fixture-requests.json', import.meta.url));
const fixtureModule = path.join(root, 'task-binding-fixture.jsx');
const createdAt = '2026-10-11T12:00:00.000Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const video = readFileSync(path.join(root, 'public/assets/home-previews/product-film.mp4'));
const logs = [];
const textTasks = new Map();
const imageTasks = new Map();
const heldHistory = [];
let holdNextHistory = false;
let videoCalls = 0;
let nextVideoMode = 'refund';
let fakeBalance = 1000;
const conversations = new Map([['qa-history-c', {
  id: 'qa-history-c', title: '历史 C：仅属于 C', model: 'qwen3.8-flash',
  systemPrompt: '', createdAt, updatedAt: createdAt, ownerUserId: 'qa-original-author',
  ownerDisplayName: '隔离历史创建者', viewerReadOnly: false, viewerCanDelete: true,
  messages: [
    { id: 'qa-c-user', role: 'user', content: '历史 C 的原问题', createdAt, attachments: [] },
    { id: 'qa-c-answer', role: 'assistant', content: '历史 C 的原答案', createdAt, attachments: [] },
  ], runs: [],
}]]);
const records = new Map();

const seedProject = {
  id: 'qa-remake-ready', title: '退款后原项目重试验证', workflowVersion: 2,
  workflowType: 'one-click-remake-turbo', status: 'ready', stage: 3,
  ownerUserId: 'qa-original-author', ownerDisplayName: '隔离历史创建者',
  viewerReadOnly: false, viewerCanDelete: true, createdAt, updatedAt: createdAt,
  source: { id: 'source', name: '隔离原片.mp4', width: 512, height: 512, duration: 5, size: video.length, mediaPath: '/api/qa/source.mp4' },
  materials: [
    { id: 'shot-1', name: '原片分镜.png', width: 512, height: 512, time: 2, size: png.length, mimeType: 'image/png', mediaPath: '/api/qa/source-frame.png' },
    { id: 'target-1', name: '已确认目标分镜.png', width: 512, height: 512, size: png.length, mimeType: 'image/png', mediaPath: '/api/qa/target-frame.png' },
  ], keyframeIds: ['shot-1'], transcript: '隔离原片口播',
  changes: { product: { enabled: false, description: '', materialId: '' }, copy: { enabled: false, topic: '', productName: '', text: '隔离原片口播' } },
  settings: { ratio: '1:1', quality: '720P', audio: true, model: 'wan3.0-video', durationMode: 'fixed', duration: 5 },
  analysis: remakeAnalysisForUse({ replicaPrompt: '生成一条总时长 5秒、画幅比例 1:1 的仿制视频。', summary: '隔离已完成识别', evidenceWarnings: [], sections: [
    { id: 'section-1', title: '原片产品展示', start: 0, end: 5, shotIds: ['shot-1'], visual: '展示已审核的产品画面', spokenText: '隔离原片口播' },
  ] }),
  basePrompt: enforceRemakeNoSubtitles('生成一条总时长 5秒、画幅比例 1:1 的仿制视频。'),
  finalPrompt: enforceRemakeNoSubtitles('生成一条总时长 5秒、画幅比例 1:1 的仿制视频。'),
  revision: null, promptOverride: null, generations: [], errorMessage: '',
};
seedProject.revisionSignature = replacementSignature(seedProject);
seedProject.turbo = { approved: true, signature: turboSignature(seedProject), frames: [{ id: 'shot-1', mediaId: 'target-1', status: 'completed' }] };
const projects = new Map([[seedProject.id, structuredClone(seedProject)]]);
const runs = new Map();

function summarize(value) {
  if (Array.isArray(value)) return value.map(summarize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, summarize(entry)]));
  if (typeof value === 'string' && value.startsWith('data:')) return `[fixture media ${value.length} chars]`;
  return value;
}
function state() {
  return { productionDatabaseOpened: false, realProvidersCalled: false, fakeBalance,
    textTasks: [...textTasks.values()].map(({ response, ...task }) => summarize(task)),
    imageTasks: [...imageTasks.values()].map(({ response, ...task }) => summarize(task)),
    heldHistoryCount: heldHistory.length, holdNextHistory, videoCalls, nextVideoMode,
    conversations: [...conversations.values()], records: [...records.values()], projects: [...projects.values()], logs };
}
function saveEvidence() { writeFileSync(evidence, JSON.stringify(state(), null, 2)); }
function event(task, type, payload) {
  if (!task || task.status !== 'pending' || task.response.destroyed) return false;
  task.response.write(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
  return true;
}
function answerFor(task) { return `任务 ${task.label} 的固定答案：${task.body.prompt}`; }
function completeText(task) {
  if (!task || task.status !== 'pending') return false;
  const answer = answerFor(task);
  if (!task.content) { event(task, 'delta', { content: answer }); task.content = answer; }
  const previous = conversations.get(task.conversationId);
  const userMessage = { id: `${task.id}-user`, role: 'user', content: task.body.prompt, attachments: (task.body.attachments || []).map(({ name, type, size, kind }) => ({ name, type, size, kind })), createdAt };
  const message = { id: `${task.id}-assistant`, role: 'assistant', content: task.content, createdAt, attachments: [] };
  const conversation = { ...previous, id: task.conversationId, title: previous?.title || task.body.prompt,
    model: task.body.model, systemPrompt: task.body.systemPrompt || '', ownerUserId: previous?.ownerUserId || 'task-binding-fixture',
    viewerReadOnly: false, viewerCanDelete: true, createdAt: previous?.createdAt || createdAt, updatedAt: createdAt,
    messages: [...(previous?.messages || []), userMessage, message], runs: [...(previous?.runs || []), { id: task.id, parameters: {}, ownerUserId: 'task-binding-fixture', createdAt }] };
  conversations.set(conversation.id, conversation);
  event(task, 'done', { conversationId: conversation.id, conversation, message, userMessage, usage: { total_tokens: 10 }, latencyMs: 1, requestId: task.id });
  task.status = 'done'; task.response.end(); saveEvidence(); return true;
}
function completeImage(task) {
  if (!task || task.status !== 'pending') return false;
  const image = task.body.image;
  const result = { summary: `这是 ${image.name} 的拆解结果`, prompt: `仅为 ${image.name} 生成的提示词`,
    analysis: { subjects: `主体属于 ${image.name}`, composition: '测试构图', lighting: '测试光线', materials: '测试材质', textContent: image.name, sellingPoints: '隔离测试信息' },
    meta: { width: image.width, height: image.height, fileName: image.name, depth: 'precise', isLong: false } };
  const record = { id: `qa-image-record-${task.label}`, createdAt, result,
    source: { name: image.name, width: image.width, height: image.height, type: image.type, size: image.size, url: `/api/qa/image-${task.label}.svg` },
    viewerCanDelete: true, viewerReadOnly: false };
  records.set(record.id, record); fakeBalance -= 5;
  task.status = 'done'; task.response.writeHead(200, { 'content-type': 'application/json' });
  task.response.end(JSON.stringify({ result, record })); saveEvidence(); return true;
}

const css = [...readFileSync(path.join(root, 'src/main.jsx'), 'utf8').matchAll(/import "(\.\/[^\"]+\.css)";/g)]
  .map(([, name]) => `import '/src/${name.slice(2)}';`).join('\n');
const entry = `
import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TextWorkspace} from '/src/TextWorkspace.jsx';
import {ImageDecomposer} from '/src/ImageDecomposer.jsx';
import {OneClickRemakeWorkspace} from '/src/OneClickRemakeWorkspace.jsx';
${css}
async function installImage(label) {
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=512;
  const context=canvas.getContext('2d');context.fillStyle=label==='A'?'#cc4a50':'#3068cc';context.fillRect(0,0,512,512);
  context.fillStyle='white';context.font='bold 150px sans-serif';context.fillText(label,205,305);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  const file=new File([blob],'图片 '+label+'.png',{type:'image/png'});
  const input=document.querySelector('[data-qa-mode="image"] input[type="file"]');
  const files=new DataTransfer();files.items.add(file);input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
}
function Fixture(){
  const [mode,setMode]=useState('text'),[notice,notify]=useState(''),[snapshot,setSnapshot]=useState(null),[recordRequest,setRecordRequest]=useState(null);
  const user={id:'task-binding-fixture',role:'admin',name:'隔离验证'};
  async function control(action){const response=await fetch('/__qa/control',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})});setSnapshot(await response.json());}
  useEffect(()=>{let live=true;const update=()=>fetch('/__qa/state').then(response=>response.json()).then(value=>{if(live)setSnapshot(value)});update();const timer=setInterval(update,750);return()=>{live=false;clearInterval(timer)}},[]);
  return <><aside aria-label="隔离验证控制" style={{padding:12,background:'#f0f4fa',borderBottom:'1px solid #ccd5e2',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
    <b>假 API 隔离验证</b>{['text','image','remake'].map(id=><button key={id} type="button" onClick={()=>{setMode(id);notify('')}}>{'验证：'+id}</button>)}
    {mode==='text'&&<>{['A','B','C','D'].map(label=><React.Fragment key={label}><button type="button" onClick={()=>control('text-delta-'+label)}>{label+' 返回片段'}</button><button type="button" onClick={()=>control('text-done-'+label)}>{label+' 完成'}</button><button type="button" onClick={()=>control('text-error-'+label)}>{label+' 失败'}</button></React.Fragment>)}<button type="button" onClick={()=>control('hold-history')}>延迟下一次历史详情</button><button type="button" onClick={()=>control('release-history')}>释放历史详情</button></>}
    {mode==='image'&&<>{['A','B'].map(label=><React.Fragment key={label}><button type="button" onClick={()=>installImage(label)}>{'装入图片 '+label}</button><button type="button" onClick={()=>control('image-done-'+label)}>{'图片 '+label+' 完成'}</button><button type="button" onClick={()=>control('image-error-'+label)}>{'图片 '+label+' 失败'}</button></React.Fragment>)}</>}
    {mode==='remake'&&<><button type="button" onClick={()=>setRecordRequest({id:'qa-remake-ready',nonce:Date.now()})}>打开待生成同款项目</button><button type="button" onClick={()=>control('video-uncertain')}>下一次同款返回未知</button><button type="button" onClick={()=>control('video-refund')}>下一次同款失败退款</button><button type="button" onClick={()=>control('video-success')}>下一次同款提交成功</button></>}
    <span role="status" style={{fontSize:12}}>请求 {snapshot?.logs.length||0} · 文字 {snapshot?.textTasks.map(task=>task.label+':'+task.status).join(' / ')||'无'} · 图像 {snapshot?.imageTasks.map(task=>task.label+':'+task.status).join(' / ')||'无'} · 等待历史 {snapshot?.heldHistoryCount||0} · 视频提交 {snapshot?.videoCalls||0} · 假余额 {snapshot?.fakeBalance??1000}</span>
  </aside><main className="main-shell" style={{marginLeft:0,width:'100%',minHeight:'calc(100vh - 90px)'}}>
    <div data-qa-mode="text" style={{display:mode==='text'?'contents':'none'}} aria-hidden={mode!=='text'}><TextWorkspace currentUser={user} notify={notify} openSettings={()=>{}}/></div>
    <div data-qa-mode="image" style={{display:mode==='image'?'contents':'none'}} aria-hidden={mode!=='image'}><ImageDecomposer notify={notify}/></div>
    <div data-qa-mode="remake" style={{display:mode==='remake'?'contents':'none'}} aria-hidden={mode!=='remake'}><OneClickRemakeWorkspace notify={notify} openSettings={()=>{}} openVideoGeneration={()=>notify('隔离：打开视频模型调用')} active={mode==='remake'} openRecordRequest={recordRequest}/></div>
  </main><p role="status" aria-label="隔离验证反馈" style={{padding:'8px 16px'}}>{notice}</p></>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;

async function bodyJson(request) {
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  return bytes.length ? JSON.parse(bytes.toString('utf8')) : {};
}
const vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
  plugins: [react(), { name: 'task-binding-isolated-fixture',
    resolveId(id) { if (id === '/task-binding-fixture.jsx') return fixtureModule; },
    load(id) { if (id === fixtureModule) return entry; },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const route = new URL(request.url, 'http://127.0.0.1').pathname;
        const send = (value, status = 200) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)); };
        if (route === '/') { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>任务绑定隔离验证</title></head><body><div id="root"></div><script type="module" src="/@vite/client"></script><script type="module" src="/task-binding-fixture.jsx"></script></body></html>'); return; }
        if (route === '/__qa/state') return send(state());
        if (!route.startsWith('/api/') && !route.startsWith('/__qa/')) return next();
        (async () => {
          if (route === '/__qa/control') {
            const { action } = await bodyJson(request);
            logs.push({ control: action });
            const textMatch = action.match(/^text-(delta|done|error)-([A-Z])$/);
            const imageMatch = action.match(/^image-(done|error)-([A-Z])$/);
            if (textMatch) {
              const task = [...textTasks.values()].find(item => item.label === textMatch[2]);
              if (textMatch[1] === 'delta' && task?.status === 'pending') { const content = `任务 ${task.label} 的片段（${task.body.prompt}）`; if (event(task, 'delta', { content })) task.content += content; }
              if (textMatch[1] === 'done') completeText(task);
              if (textMatch[1] === 'error' && task?.status === 'pending') { event(task, 'error', { error: `任务 ${task.label} 的隔离失败` }); task.status = 'failed'; task.response.end(); }
            }
            if (imageMatch) {
              const task = [...imageTasks.values()].find(item => item.label === imageMatch[2] && item.status === 'pending');
              if (imageMatch[1] === 'done') completeImage(task);
              else if (task) { task.status = 'failed'; task.response.writeHead(502, { 'content-type': 'application/json' }); task.response.end(JSON.stringify({ error: `图片 ${task.label} 的隔离失败` })); }
            }
            if (action === 'hold-history') holdNextHistory = true;
            if (action === 'release-history') for (const held of heldHistory.splice(0)) held.send(held.snapshot);
            if (action.startsWith('video-')) nextVideoMode = action.slice(6);
            saveEvidence(); return send(state());
          }
          const method = request.method;
          const body = ['POST', 'PUT', 'DELETE'].includes(method) && request.headers['content-type']?.includes('application/json') ? await bodyJson(request) : {};
          logs.push({ method, route, body: summarize(body), idempotencyKey: request.headers['idempotency-key'] || request.headers['x-idempotency-key'] || null, remakeProjectId: request.headers['x-remake-project-id'] || null });
          saveEvidence();
          if (route === '/api/auth/session') return send({ authenticated: true, user: { id: 'task-binding-fixture', role: 'admin', name: '隔离验证' } });
          if (route === '/api/settings/provider') return send({ hasApiKey: true, defaultModel: 'qwen3.8-flash', name: '隔离模型服务' });
          if (route === '/api/models') return send({ models: [] });
          if (route === '/api/credits/pricing') return send({ pricing: [] });
          if (route === '/api/credits') return send({ account: { balance: fakeBalance }, ledger: [] });
          if (route === '/api/health') return send({ ok: true, database: '/isolated/not-opened/whaleops.db', stats: {} });
          if (route === '/api/chat/stream' && method === 'POST') {
            const label = String.fromCharCode(65 + textTasks.size), id = `qa-text-task-${label}`;
            const conversationId = body.conversationId || `qa-conversation-${label}`;
            if (body.conversationId && !conversations.has(body.conversationId)) return send({ error: '隔离对话不存在' }, 404);
            response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' });
            const task = { id, label, conversationId, body, status: 'pending', content: '', response };
            textTasks.set(id, task); fakeBalance -= 1;
            event(task, 'meta', { request: body, requestId: id, conversationId }); saveEvidence(); return;
          }
          if (route === '/api/conversations' && method === 'GET') return send({ conversations: [...conversations.values()].map(({ messages, runs, ...item }) => item) });
          const conversationMatch = route.match(/^\/api\/conversations\/([^/]+)$/);
          if (conversationMatch) {
            const id = decodeURIComponent(conversationMatch[1]);
            if (method === 'DELETE') { conversations.delete(id); saveEvidence(); return send({ deleted: true }); }
            const record = conversations.get(id); if (!record) return send({ error: '隔离对话不存在' }, 404);
            if (holdNextHistory) { holdNextHistory = false; heldHistory.push({ send, snapshot: structuredClone(record) }); saveEvidence(); return; }
            return send(record);
          }
          if (route === '/api/images/decompose' && method === 'POST') {
            const label = String.fromCharCode(65 + imageTasks.size), id = `qa-image-task-${label}`;
            imageTasks.set(id, { id, label, body, status: 'pending', response }); saveEvidence(); return;
          }
          if (route === '/api/image-decompose/records' && method === 'GET') return send({ records: [...records.values()] });
          const imageRecord = route.match(/^\/api\/image-decompose\/records\/([^/]+)$/);
          if (imageRecord) {
            const record = records.get(decodeURIComponent(imageRecord[1]));
            if (!record) return send({ error: '隔离图像记录不存在' }, 404);
            return send({ record });
          }
          if (route === '/api/long-video/projects' && method === 'GET') return send({ projects: [...projects.values()] });
          if (route === '/api/long-video/projects' && method === 'POST') { projects.set(body.id, body); saveEvidence(); return send({ project: body }, 201); }
          const projectMatch = route.match(/^\/api\/long-video\/projects\/([^/]+)$/);
          if (projectMatch) {
            const id = decodeURIComponent(projectMatch[1]);
            if (method === 'PUT') { projects.set(id, body); saveEvidence(); return send({ project: body }); }
            return send({ project: projects.get(id) });
          }
          if (route === '/api/one-click-remake/inspiration') return send({ inspiration: { id: 'qa-inspiration', title: '隔离同款案例', sourceUrl: '/api/qa/source.mp4', resultUrl: '/api/qa/source.mp4' } });
          if (route === '/api/videos/tasks' && method === 'POST') {
            videoCalls += 1; const mode = nextVideoMode; nextVideoMode = 'success';
            if (mode === 'refund') { logs.push({ fakeCreditConsume: 50, fakeCreditRefund: 50, reference: `qa-video-${videoCalls}` }); saveEvidence(); return send({ error: '隔离上游明确拒绝，积分已退回', code: 'UPSTREAM_REJECTED', creditRefunded: true, submissionState: 'rejected' }, 502); }
            if (mode === 'uncertain') { saveEvidence(); return send({ error: '隔离传输断开，无法确认上游是否接收', creditRefunded: false }, 502); }
            fakeBalance -= 50;
            const run = { id: `qa-video-run-${videoCalls}`, taskId: `qa-video-provider-task-${videoCalls}`, taskStatus: 'RUNNING', videoUrl: '', archivedVideoUrl: '' };
            runs.set(run.id, run); saveEvidence(); return send({ run });
          }
          const videoRun = route.match(/^\/api\/video-runs\/([^/]+)(?:\/refresh)?$/);
          if (videoRun) return send(runs.get(decodeURIComponent(videoRun[1])) || { id: decodeURIComponent(videoRun[1]), taskStatus: 'RUNNING' });
          if (route === '/api/video-runs') return send({ runs: [...runs.values()] });
          if (/^\/api\/qa\/.*\.png$/.test(route)) { response.writeHead(200, { 'content-type': 'image/png' }); return response.end(png); }
          if (/^\/api\/qa\/image-[A-Z]\.svg$/.test(route)) { const label = route.match(/image-([A-Z])/)[1]; response.writeHead(200, { 'content-type': 'image/svg+xml' }); return response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="${label === 'A' ? '#cc4a50' : '#3068cc'}"/><text x="200" y="310" font-size="150" fill="white">${label}</text></svg>`); }
          if (route === '/api/qa/source.mp4') {
            const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
            if (range) { const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : video.length - 1, video.length - 1); if (start > end) { response.writeHead(416, { 'content-range': `bytes */${video.length}` }); return response.end(); } response.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${video.length}`, 'content-length': end - start + 1 }); return response.end(video.subarray(start, end + 1)); }
            response.writeHead(200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': video.length }); return response.end(video);
          }
          // Never proxy an unhandled route to a real server.
          logs.push({ unexpected: `${method} ${route}` }); saveEvidence();
          return send({ error: '隔离 API 未定义此路径，禁止访问正式服务' }, 501);
        })().catch(error => { logs.push({ fixtureError: error.message, route }); saveEvidence(); if (!response.headersSent) send({ error: `隔离 fixture 错误：${error.message}` }, 500); else response.end(); });
      });
    },
  }], server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null }, logLevel: 'error' });
await new Promise((resolve, reject) => { vite.httpServer.once('error', reject); vite.httpServer.listen(0, '127.0.0.1', resolve); });
saveEvidence();
console.log(JSON.stringify({ origin: `http://127.0.0.1:${vite.httpServer.address().port}`, pid: process.pid, productionDatabaseOpened: false, realProvidersCalled: false }));
let closing = false;
async function close() {
  if (closing) return; closing = true;
  for (const task of [...textTasks.values(), ...imageTasks.values()]) if (task.status === 'pending') task.response.end();
  for (const held of heldHistory.splice(0)) held.send(held.snapshot);
  await vite.close(); rmSync(scratch, { recursive: true, force: true }); process.exit(0);
}
process.on('SIGINT', close); process.on('SIGTERM', close);
