import {bundle} from '@remotion/bundler';
import {selectComposition,renderStill,renderMedia} from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {FPS,SHOTS} from '../src/timeline.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.chdir(root);
await fs.mkdir('out',{recursive:true});await fs.mkdir('qa',{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const serveUrl=await bundle({entryPoint:path.join(root,'src/index.jsx'),publicDir:path.join(root,'public'),outDir:path.join(root,'out/bundle'),onProgress:p=>{if(p===100)console.log('动画项目已打包');}});
const common={serveUrl,browserExecutable,chromiumOptions:{gl:'angle',enableMultiProcessOnLinux:true},timeoutInMilliseconds:90000,logLevel:'warn'};
const composition=await selectComposition({...common,id:'WhaleAICompanyFilm'});
if(process.argv.includes('--stills')){
  for(const sec of [2.8,6.2,8.5,11.1,14.4,17,20.2,24.2,29,35,40,43.6,47.2,52,58]) {
    await renderStill({...common,composition,frame:Math.round(sec*FPS),output:path.join(root,'qa',`frame-${String(sec).replace('.','-')}.png`),imageFormat:'png'});
    console.log(`关键帧 ${sec}s 已输出`);
  }
}else{
  const started=Date.now();let last=-1;
  await renderMedia({...common,composition,codec:'h264',crf:18,imageFormat:'jpeg',jpegQuality:92,pixelFormat:'yuv420p',audioCodec:'aac',audioBitrate:'192k',concurrency:3,outputLocation:path.join(root,'out/whale-ai-company-film-60s.mp4'),onProgress:p=>{
    const percent=Math.floor(p.progress*100/5)*5;if(percent!==last){last=percent;console.log(`视频渲染 ${percent}%，已用 ${Math.round((Date.now()-started)/1000)} 秒`);}
  }});
  const mute=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i','out/whale-ai-company-film-60s.mp4','-map','0:v:0','-c:v','copy','-an','-movflags','+faststart','out/whale-ai-company-film-60s-silent.mp4'],{stdio:'inherit'});
  if(mute.status!==0)throw new Error('无配乐版导出失败');
  console.log('配乐版和无配乐版已导出');
}
const stamp=seconds=>{const ms=Math.round(seconds*1000);return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;};
await fs.writeFile('out/whale-ai-company-film.srt',SHOTS.map((s,i)=>`${i+1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${s.caption}\n`).join('\n'));
