import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {serveStatic} from '../scripts/windows-service-launcher.mjs';

async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'whale-static-'));
  const web=path.join(root,'web');
  await fs.mkdir(web);
  await fs.writeFile(path.join(web,'clip.mp4'),'0123456789');
  await fs.writeFile(path.join(web,'index.html'),'<title>Fixture</title>');
  const server=http.createServer((req,res)=>serveStatic(web,req,res));
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});});
  const request=(headers={},method='GET',url='/clip.mp4')=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:url,headers,method,agent:false},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
    });
    req.on('error',reject);req.end();
  });
  return {root,web,request};
}
test('bundled video responds with real partial bytes and media headers',async t=>{
  const {request}=await fixture(t);
  const part=await request({range:'bytes=2-4'});
  assert.equal(part.status,206);assert.equal(part.body,'234');
  assert.equal(part.headers['content-range'],'bytes 2-4/10');
  assert.equal(part.headers['content-length'],'3');assert.equal(part.headers['content-type'],'video/mp4');
  assert.equal(part.headers['accept-ranges'],'bytes');assert.equal(part.headers['x-content-type-options'],'nosniff');
});
test('video seek supports suffix and open ended ranges',async t=>{
  const {request}=await fixture(t);
  assert.equal((await request({range:'bytes=-3'})).body,'789');
  assert.equal((await request({range:'bytes=7-'})).body,'789');
  const clamped=await request({range:'bytes=7-99'});assert.equal(clamped.body,'789');
  assert.equal(clamped.headers['content-range'],'bytes 7-9/10');
});
test('invalid and unavailable byte ranges report 416 without sending the full video',async t=>{
  const {request}=await fixture(t);
  for(const range of ['bytes=10-','bytes=8-3','bytes=-0','bytes=-','bytes=1-2,4-5','bytes=9007199254740993-']) {
    const result=await request({range});assert.equal(result.status,416,range);
    assert.equal(result.body,'');assert.equal(result.headers['content-range'],'bytes */10');
  }
});
test('HEAD and If-Range preserve safe full representation semantics',async t=>{
  const {request}=await fixture(t);
  const head=await request({range:'bytes=2-4'},'HEAD');assert.equal(head.status,200);
  assert.equal(head.body,'');assert.equal(head.headers['content-length'],'10');
  const full=await request({range:'bytes=2-4','if-range':'unknown'});
  assert.equal(full.status,200);assert.equal(full.body,'0123456789');
});
test('range handling cannot bypass packaged path and symlink boundaries',async t=>{
  const {request,root,web}=await fixture(t);
  assert.equal((await request({range:'bytes=2-4'},'GET','/..%2Foutside')).status,403);
  if(process.platform!=='win32') {
    await fs.writeFile(path.join(root,'outside'),'private');
    await fs.symlink(path.join(root,'outside'),path.join(web,'escape.mp4'));
    assert.equal((await request({range:'bytes=0-1'},'GET','/escape.mp4')).status,403);
  }
});
