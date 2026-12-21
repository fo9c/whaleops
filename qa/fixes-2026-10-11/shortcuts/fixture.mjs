import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Render current production components through CUA. All API calls terminate
// in this in-memory fixture; no production service, database or provider runs.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'whale-shortcuts-'));
const writes = [];
const evidence = fileURLToPath(new URL('requests.json', import.meta.url));
try { writes.push(...JSON.parse(readFileSync(evidence, 'utf8')).writes); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const fixtureModule = path.join(root, 'shortcut-fixture.jsx');
const account = { balance: 1000, balanceMicros: 1000000000 };
const css = [...readFileSync(path.join(root, 'src/main.jsx'), 'utf8').matchAll(/import "(\.\/[^\"]+\.css)";/g)]
  .map(([, name]) => `import '/src/${name.slice(2)}';`).join('\n');
const entry = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TextWorkspace} from '/src/TextWorkspace.jsx';
import {ImageWorkspace} from '/src/ImageWorkspace.jsx';
import {VideoGeneration} from '/src/VideoGeneration.jsx';
import {SettingsPage} from '/src/SettingsPage.jsx';
import {ActivationProviderSetup} from '/src/ActivationProviderSetup.jsx';
${css}
function Fixture(){
  const [mode,setMode]=useState('text'); const [notice,notify]=useState('');
  const user={id:'shortcut-fixture',role:'admin',name:'隔离验证'};
  return <><nav aria-label="隔离验证功能" style={{display:'flex',gap:12,padding:12}}>
  {['text','image','video','credits','provider'].map(id=><button key={id} type="button" onClick={()=>{setMode(id);notify('')}}>{'验证：'+id}</button>)}
  </nav><main className="main-shell" style={{marginLeft:0,width:'100%'}}>
  {mode==='text'&&<TextWorkspace currentUser={user} notify={notify} openSettings={()=>{}}/>}
  {mode==='image'&&<ImageWorkspace currentUser={user} notify={notify} openSettings={()=>{}} openAssets={()=>{}}/>}
  {mode==='video'&&<VideoGeneration currentUser={user} notify={notify} openAssets={()=>{}}/>}
  {mode==='credits'&&<SettingsPage notify={notify}/>}
  {mode==='provider'&&<form aria-label="隔离父激活表单" onSubmit={event=>{event.preventDefault();fetch('/__qa/implicit-submit',{method:'POST'});notify('输入框错误触发了父激活表单')}}><ActivationProviderSetup disabled={false} onBusyChange={()=>{}}/><button type="submit">验证父激活按钮</button></form>}
  </main><p role="status" aria-label="隔离验证反馈">{notice}</p></>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;

const vite = await createServer({ root, configFile: false, cacheDir: path.join(scratch, '.vite'),
  plugins: [react(), { name: 'shortcut-isolated-fixture',
    resolveId(id) { if (id === '/shortcut-fixture.jsx') return fixtureModule; },
    load(id) { if (id === fixtureModule) return entry; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const route = new URL(req.url, 'http://127.0.0.1').pathname;
        const json = data => {res.setHeader('content-type','application/json');res.end(JSON.stringify(data));};
        if (route === '/') {
          res.setHeader('content-type','text/html');
          res.end('<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>快捷键隔离验证</title></head><body><div id="root"></div><script type="module" src="/@vite/client"></script><script type="module" src="/shortcut-fixture.jsx"></script></body></html>');
          return;
        }
        if (route === '/__qa/state') return json({ productionDatabaseOpened:false, realProvidersCalled:false, writes });
        if (route === '/__qa/implicit-submit') {
          writes.push({method:req.method,route});
          writeFileSync(evidence,JSON.stringify({productionDatabaseOpened:false,realProvidersCalled:false,writes},null,2));
          return json({unexpectedParentSubmit:true});
        }
        if (!route.startsWith('/api/')) return next();
        if (req.method !== 'GET') {
          writes.push({method:req.method,route});
          writeFileSync(evidence, JSON.stringify({productionDatabaseOpened:false,realProvidersCalled:false,writes},null,2));
          // A clear fake rejection verifies the explicit button's request path
          // without generating, redeeming or storing any real business object.
          res.statusCode = 422;
          return json({error:'隔离验证已收到显式按钮操作，没有调用真实服务。'});
        }
        if (route === '/api/settings/provider') return json({name:'隔离模型服务',hasApiKey:true,defaultModel:'qwen3.8-flash'});
        if (route === '/api/models') return json({models:[]});
        if (route === '/api/credits/pricing') return json({pricing:[]});
        if (route === '/api/credits') return json({account,ledger:[]});
        if (route === '/api/conversations') return json({conversations:[]});
        if (route === '/api/image-runs' || route === '/api/video-runs') return json({runs:[]});
        if (route === '/api/assets') return json({assets:[]});
        if (route === '/api/materials') return json({materials:[]});
        if (route === '/api/characters') return json({characters:[]});
        if (route === '/api/health') return json({ok:true,database:'/isolated/whaleops.db',stats:{conversations:0,messages:0,modelRuns:0}});
        res.statusCode = 404; return json({error:'隔离验证未定义该读取接口'});
      });
    }
  }], server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null},logLevel:'error' });
await new Promise((resolve,reject)=>{vite.httpServer.once('error',reject);vite.httpServer.listen(0,'127.0.0.1',resolve);});
writeFileSync(evidence,JSON.stringify({productionDatabaseOpened:false,realProvidersCalled:false,writes},null,2));
console.log(JSON.stringify({origin:`http://127.0.0.1:${vite.httpServer.address().port}`,pid:process.pid}));
let closing = false;
async function close(){if(closing)return;closing=true;await vite.close();rmSync(scratch,{recursive:true,force:true});process.exit(0);}
process.on('SIGINT',close);process.on('SIGTERM',close);
