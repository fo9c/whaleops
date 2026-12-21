import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {HOME_MEDIA_LIBRARY} from '../src/home-content.mjs';

// Optional authoring utility. Installers consume the committed derivatives;
// customers never need ffmpeg or cwebp. Original detail media remains untouched.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.join(root,'public/assets/home-previews');
// Imported examples have their own originals/attachments/derivatives manifest.
const HOME_SHOWCASE=HOME_MEDIA_LIBRARY.filter(asset=>asset.promptKind!=='original');
fs.mkdirSync(output,{recursive:true});
function run(command,args) {
  const result=spawnSync(command,args,{encoding:'utf8'});
  if(result.error||result.status!==0)throw new Error(`${command}: ${result.error?.message||result.stderr}`);
}
const scale="scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
for(const asset of HOME_SHOWCASE) {
  if(!/^[a-z0-9-]+$/.test(asset.id))throw new Error('Invalid showcase ID');
  const source=path.resolve(root,'public',asset.mediaUrl);
  if(!source.startsWith(path.join(root,'public')+path.sep))throw new Error('Invalid showcase media path');
  const preview=path.join(output,asset.id);
  if(asset.kind==='image') {
    run('cwebp',['-quiet','-q','82','-resize',String(Math.min(720,asset.width)),'0',source,'-o',`${preview}.webp`]);
  } else {
    const frame=`${preview}.frame.png`;
    try {
      run('ffmpeg',['-hide_banner','-loglevel','error','-y','-ss','0.3','-i',source,'-vf',scale,'-frames:v','1',frame]);
      run('cwebp',['-quiet','-q','82',frame,'-o',`${preview}.webp`]);
    } finally { fs.rmSync(frame,{force:true}); }
    run('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',source,'-vf',scale,'-r','24','-c:v','libx264','-preset','medium','-crf','28','-pix_fmt','yuv420p','-an','-movflags','+faststart',`${preview}.mp4`]);
  }
}
const originals=HOME_SHOWCASE.reduce((total,asset)=>total+fs.statSync(path.resolve(root,'public',asset.mediaUrl)).size,0);
const derivatives=fs.readdirSync(output).reduce((total,file)=>total+fs.statSync(path.join(output,file)).size,0);
console.log(JSON.stringify({originalBytes:originals,previewBytes:derivatives,items:HOME_SHOWCASE.length}));
