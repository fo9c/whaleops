import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const destination='/Users/fo9c/Library/Application Support/whaleops';
const roots=['/Users/fo9c/Documents/ChatGPT/电商AI视频平台/.data','/Users/fo9c/Library/Application Support/影研 AI','/Users/fo9c/Documents/ChatGPT/电商AI视频平台/.data-docker-lan','/private/tmp/whaleops-latest-preview-data'];
if(!process.argv.includes('--delete-verified-originals'))throw new Error('Explicit cleanup flag required');
const report=JSON.parse(fs.readFileSync(path.join(destination,'migration-report.json'),'utf8'));
const db=new DatabaseSync(path.join(destination,'whaleops.db'),{readOnly:true});
if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Database validation failed');
db.close();
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let checked=0;
for(let i=0;i<report.sources.length;i++){
  const archive=JSON.parse(fs.readFileSync(path.join(destination,'migration-originals',`source-${i}.json`),'utf8'));
  const source=new DatabaseSync(report.sources[i],{readOnly:true});
  for(const [table,rows] of Object.entries(archive.rows)){
    const actual=source.prepare('SELECT * FROM "'+table.replaceAll('"','""')+'"').all();
    if(JSON.stringify(actual)!==JSON.stringify(rows))throw new Error('Source changed since snapshot: '+report.sources[i]+' '+table);
  }
  source.close();
}
function verify(root,relative,index){
  for(const ent of fs.readdirSync(path.join(root,relative),{withFileTypes:true})){
    const rel=path.join(relative,ent.name),source=path.join(root,rel);
    if(ent.isSymbolicLink())throw new Error('Unsafe symlink: '+source);
    if(!relative&&(ent.name==='backups'||/^yingyan.*\.(db|sqlite)(-wal|-shm)?$/.test(ent.name)))continue;
    if(ent.isDirectory())verify(root,rel,index);
    else if(ent.isFile()){
      const candidates=[path.join(destination,rel),path.join(destination,'migration-files',String(index),rel)];
      if(!candidates.some(f=>fs.existsSync(f)&&hash(f)===hash(source)))throw new Error('Unpreserved file: '+source);
      checked++;
    }else throw new Error('Unexpected file type: '+source);
  }
}
for(let i=0;i<roots.length;i++){
  if(fs.realpathSync(roots[i])!==roots[i])throw new Error('Unexpected root alias: '+roots[i]);
  verify(roots[i],'',i);
}
// Exact four user-approved application data roots, never home/workspace roots.
for(const root of roots)fs.rmSync(root,{recursive:true});
report.cleanup={removedRoots:roots,verifiedFiles:checked,completedAt:new Date().toISOString()};
fs.writeFileSync(path.join(destination,'migration-report.json'),JSON.stringify(report,null,2),{mode:0o600});
console.log(JSON.stringify(report.cleanup));
