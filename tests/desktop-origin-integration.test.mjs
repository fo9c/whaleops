import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import http from 'node:http';
import {startWindowsService} from '../scripts/windows-service-launcher.mjs';
const {launchLocalApi}=createRequire(import.meta.url)('../electron/local-api.cjs');
const project=fileURLToPath(new URL('..',import.meta.url));
function request(url,headers={}) {
  return new Promise((resolve,reject)=>{
    const req=http.get(url,{headers,agent:false},res=>{
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,body}));
    });req.setTimeout(4000,()=>req.destroy(new Error('request timeout')));req.on('error',reject);
  });
}
test('Windows launcher registers its exact random UI origin with the actual production API',{timeout:15000},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'whale-origin-service-'));
  const packageRoot=path.join(root,'package');
  await fs.mkdir(path.join(packageRoot,'runtime'),{recursive:true});
  await fs.symlink(path.join(project,'server'),path.join(packageRoot,'runtime/server'),'dir');
  await fs.mkdir(path.join(packageRoot,'web'));
  await fs.writeFile(path.join(packageRoot,'web/index.html'),'<title>Isolated fixture</title>');
  const service=await startWindowsService({packageRoot,env:{YINGYAN_DATA_DIR:path.join(root,'data'),WHALEOPS_OPEN_BROWSER:'0'},args:[],handleSignals:false,log(){},onReady(){},openBrowser(){}});
  t.after(async()=>{await service.stop();await fs.rm(root,{recursive:true,force:true});});
  const origin=new URL(service.url).origin;
  assert.equal((await request(`${origin}/api/health`,{Origin:origin})).status,200);
  assert.equal((await request(`${origin}/api/health`,{Origin:'https://evil.example'})).status,403);
  assert.equal((await request(`${origin}/api/health`,{Host:'evil.example',Origin:'http://evil.example'})).status,403);
  assert.equal((await request(`${origin}/api/bootstrap/provider`,{Origin:origin,'X-Desktop-Bootstrap':'1','User-Agent':'Electron/44'})).status,401);
});
test('Electron launcher enables file origin only with its per-instance capability',{timeout:15000},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'whale-origin-file-'));
  const token='a'.repeat(64);
  const runtime=await launchLocalApi({executable:process.execPath,serverPath:path.join(project,'server/index.mjs'),dataDirectory:path.join(root,'data'),packaged:true,fileOriginToken:token});
  t.after(async()=>{await runtime.stop();await fs.rm(root,{recursive:true,force:true});});
  assert.equal((await request(`${runtime.url}/api/health`,{Origin:'null'})).status,403);
  assert.equal((await request(`${runtime.url}/api/health`,{Origin:'null','X-Desktop-Origin-Token':'b'.repeat(64)})).status,403);
  assert.equal((await request(`${runtime.url}/api/health`,{Origin:'null','X-Desktop-Origin-Token':token})).status,200);
  assert.equal((await request(`${runtime.url}/api/bootstrap/provider`,{Origin:'null','X-Desktop-Origin-Token':token,'X-Desktop-Bootstrap':'1','User-Agent':'Electron/44'})).status,401);
});
