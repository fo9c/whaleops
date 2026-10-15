// Explicit, one-machine consolidation. No automatic merge on application startup.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
const root = process.cwd();
const destination = '/Users/fo9c/Library/Application Support/whaleops';
const primary = path.join(root, '.data');
const roots = [primary, '/Users/fo9c/Library/Application Support/影研 AI', path.join(root, '.data-docker-lan'), '/private/tmp/whaleops-latest-preview-data'];
const files = [path.join(primary,'yingyan.db'), ...[
  'yingyan-before-device-binding-hardening-2026-09-01.db',
  'yingyan-before-numeric-account-cleanup-2026-09-01.db',
  'backups/before-media-lifecycle-20260919-1847.sqlite',
  'backups/shared-workspace-post-migration-Uu5puI/yingyan.db',
  'backups/balance-adjustment-xnkxPh/yingyan.db',
].map(x=>path.join(primary,x)), ...roots.slice(1).map(x=>path.join(x,'yingyan.db'))];
if (!process.argv.includes('--execute')) throw new Error('Requires explicit --execute');
if(fs.existsSync(destination)) throw new Error('Destination already exists; refusing to overwrite');
fs.mkdirSync(destination,{recursive:true,mode:0o700});
const q=s=>'"'+s.replaceAll('"','""')+'"';
const report={sources:files,inserted:{},conflicts:[],filesCopied:0};
const archive=path.join(destination,'migration-originals');
fs.mkdirSync(archive,{mode:0o700});
// Preserve all original rows (including old settings and tombstones) without
// retaining additional SQLite databases. Secrets remain local and mode 0600.
for(let i=0;i<files.length;i++){
  const source=new DatabaseSync(files[i],{readOnly:true});
  const rows={};
  for(const {name} of source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) rows[name]=source.prepare('SELECT * FROM '+q(name)).all();
  fs.writeFileSync(path.join(archive,`source-${i}.json`),JSON.stringify({source:files[i],rows},(_,v)=>typeof v==='bigint'?v.toString():v),{mode:0o600});
  if(i===0) await backup(source,path.join(destination,'whaleops.db'));
  source.close();
}
// Copy non-database content. Never follow symlinks; preserve byte-distinct
// same-name files under a deterministic suffix and update imported references.
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const maps=new Map();
function copyTree(dir,relative,map,index){
  for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
    if(ent.isSymbolicLink()) throw new Error('Symlink requires manual review: '+path.join(dir,ent.name));
    const rel=path.join(relative,ent.name),source=path.join(dir,ent.name);
    if(!relative && (ent.name==='backups'||/^yingyan.*\.(db|sqlite)(-wal|-shm)?$/.test(ent.name)))continue;
    let target=path.join(destination,rel);
    if(ent.isDirectory()){fs.mkdirSync(target,{recursive:true,mode:0o700});copyTree(source,rel,map,index);continue;}
    if(!ent.isFile())continue;
    if(fs.existsSync(target)&&hash(target)!==hash(source)){
      target=path.join(destination,'migration-files',String(index),rel);
      fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
      map.set(rel,path.relative(destination,target));
    }
    if(!fs.existsSync(target)){fs.copyFileSync(source,target);fs.chmodSync(target,0o600);report.filesCopied++;}
  }
}
for(let i=0;i<roots.length;i++){const map=new Map();copyTree(roots[i],'',map,i);maps.set(roots[i],map);}
const db=new DatabaseSync(path.join(destination,'whaleops.db'));
db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
const protectedTables=new Set(['provider_configs','app_users','account_credentials','account_migrations','auth_sessions','device_bindings','credit_accounts','workspace_credit_account','software_license_device','software_license_state','characters']);
function rewrite(value,sourceRoot){
  if(typeof value!=='string')return value;
  const map=maps.get(sourceRoot)||new Map();
  if(map.has(value))return map.get(value);
  for(const r of roots)if(value.startsWith(r+'/'))return path.join(destination,map.get(path.relative(r,value))||path.relative(r,value));
  try{const parsed=JSON.parse(value);if(parsed&&typeof parsed==='object')return JSON.stringify(walk(parsed,sourceRoot));}catch{}
  return value;
}
function walk(v,r){if(Array.isArray(v))return v.map(x=>walk(x,r));if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x,r)]));return rewrite(v,r);}
for(let i=1;i<files.length;i++){
  const source=new DatabaseSync(files[i],{readOnly:true});
  const sourceRoot=roots.find(r=>files[i]===path.join(r,'yingyan.db'))||primary;
  for(const {name:t} of source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()){
    const info=db.prepare('PRAGMA table_info('+q(t)+')').all();if(!info.length||protectedTables.has(t))continue;
    const cols=new Set(info.map(x=>x.name)),pk=info.filter(x=>x.pk).sort((a,b)=>a.pk-b.pk).map(x=>x.name);
    if(!pk.length)throw new Error('Missing primary key: '+t);
    const read=db.prepare('SELECT * FROM '+q(t)+' WHERE '+pk.map(k=>q(k)+'=?').join(' AND '));
    for(const original of source.prepare('SELECT * FROM '+q(t)).all()){
      const row=Object.fromEntries(Object.entries(original).filter(([k])=>cols.has(k)).map(([k,v])=>[k,rewrite(v,sourceRoot)]));
      const existing=read.get(...pk.map(k=>row[k]));
      if(existing){if(Object.keys(row).some(k=>JSON.stringify(existing[k])!==JSON.stringify(row[k])))report.conflicts.push({source:i,table:t,key:pk.map(k=>row[k])});continue;}
      if(t==='assets'&&db.prepare('SELECT 1 FROM deleted_assets WHERE kind=? AND source_run_id=? AND source_index=?').get(row.kind,row.source_run_id,row.source_index))continue;
      if(t==='video_breakdown_records'&&db.prepare('SELECT 1 FROM deleted_video_breakdown_records WHERE id=?').get(row.id))continue;
      if(['credit_ledger','credit_redemptions','software_license_redemptions'].includes(t)&&sourceRoot!==primary)continue;
      const keys=Object.keys(row);
      try{db.prepare('INSERT INTO '+q(t)+' ('+keys.map(q).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>row[k]));report.inserted[t]=(report.inserted[t]||0)+1;}
      catch(e){report.conflicts.push({source:i,table:t,key:pk.map(k=>row[k]),error:e.message});}
    }
  }
  source.close();
}
// Rewrite all primary records' absolute media locations too.
for(const {name:t} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()){
  const pk=db.prepare('PRAGMA table_info('+q(t)+')').all().filter(x=>x.pk).sort((a,b)=>a.pk-b.pk).map(x=>x.name);if(!pk.length)continue;
  for(const row of db.prepare('SELECT * FROM '+q(t)).all()){
    const changed=Object.entries(row).filter(([k,v])=>typeof v==='string'&&rewrite(v,primary)!==v);
    if(changed.length)db.prepare('UPDATE '+q(t)+' SET '+changed.map(([k])=>q(k)+'=?').join(',')+' WHERE '+pk.map(k=>q(k)+'=?').join(' AND ')).run(...changed.map(([,v])=>rewrite(v,primary)),...pk.map(k=>row[k]));
  }
}
const integrity=db.prepare('PRAGMA integrity_check').all();
const foreign=db.prepare('PRAGMA foreign_key_check').all();
if(integrity.some(x=>x.integrity_check!=='ok')||foreign.length){db.exec('ROLLBACK');throw new Error(JSON.stringify({integrity,foreign}));}
db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)');db.close();
fs.chmodSync(path.join(destination,'whaleops.db'),0o600);
fs.writeFileSync(path.join(destination,'migration-report.json'),JSON.stringify(report,null,2),{mode:0o600});
console.log(JSON.stringify({destination,inserted:report.inserted,conflicts:report.conflicts.length,filesCopied:report.filesCopied}));
