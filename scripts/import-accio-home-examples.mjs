// Authoring only: import the approved public Accio examples and every attachment.
// Builds/installers use the checked-in local files and never run this downloader.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const directory=path.join(root,'public/assets/home-examples/accio');
const catalog=JSON.parse(fs.readFileSync(path.join(directory,'catalog.source.json'),'utf8'));
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const localCatalog=path.join(directory,'catalog.local.json');
const previous=fs.existsSync(localCatalog)?JSON.parse(fs.readFileSync(localCatalog,'utf8')).examples:[];
const previousFiles=new Map(previous.flatMap(item=>[item,...item.attachments]).map(item=>[item.filename,item]));
function run(command,args) {
  const result=spawnSync(command,args,{encoding:'utf8',maxBuffer:1024*1024});
  if(result.error||result.status!==0)throw new Error(`${command}: ${result.error?.message||result.stderr}`);
  return result.stdout.trim();
}
function localImage(url,stem,maxSide=1200) {
  const source=new URL(url);
  if(source.protocol!=='https:'||!['img.alicdn.com','sc04.alicdn.com'].includes(source.hostname)||source.search||source.hash)
    throw new Error('Only the approved public image CDN is allowed');
  const extension=path.extname(source.pathname).toLowerCase();
  if(!['.jpg','.jpeg','.png','.webp'].includes(extension))throw new Error('Unsupported source format');
  const filename=stem+extension,original=path.join(directory,filename);
  const sourceUrlSha256=createHash('sha256').update(url).digest('hex');
  const cached=previousFiles.get(filename);
  if(!fs.existsSync(original)||cached?.sourceUrlSha256!==sourceUrlSha256||cached?.sha256!==digest(original)) {
    const temporary=original+'.download';
    try {
      run('curl',['--fail','--silent','--show-error','--proto','=https','--max-time','45','--retry','1',url,'--output',temporary]);
      run('magick',['identify',temporary]);
      fs.renameSync(temporary,original);
    } finally {if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
  }
  const [width,height]=run('magick',['identify','-format','%w %h',original]).split(' ').map(Number);
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0)
    throw new Error('Invalid image dimensions');
  const thumbnail=path.join(directory,stem+'-preview.webp');
  const thumbWidth=Math.max(1,Math.floor(Math.min(width,720,width*maxSide/height)));
  run('cwebp',['-quiet','-q','82','-resize',String(thumbWidth),'0',original,'-o',thumbnail]);
  return {
    kind:'image',mediaUrl:'./assets/home-examples/accio/'+filename,
    previewSrc:'./assets/home-examples/accio/'+path.basename(thumbnail),filename,
    width,height,byteSize:fs.statSync(original).size,sha256:digest(original),sourceUrlSha256,
    previewByteSize:fs.statSync(thumbnail).size,previewSha256:digest(thumbnail),
  };
}
const examples=catalog.examples.map(example=>{
  const id='accio-'+example.sourceId.toLowerCase().replace(/[^a-z0-9]+/g,'-');
  const media=localImage(example.imageUrl,id);
  const attachments=example.attachments.map((url,index)=>({
    id:id+'-reference-'+(index+1),name:example.title+'参考素材 '+(index+1),
    ...localImage(url,id+'-reference-'+(index+1),320),
  }));
  console.log(`${example.title}: ${media.width}×${media.height}, ${attachments.length} reference(s)`);
  return {id,title:example.title,category:example.category,sourceId:example.sourceId,
    displayRole:'展示图片',promptKind:'original',prompt:example.prompt,...media,attachments};
});
const result={schemaVersion:1,sourceName:catalog.source.name,examples};
fs.writeFileSync(localCatalog,JSON.stringify(result,null,2)+'\n');
const all=examples.flatMap(example=>[example,...example.attachments]);
console.log(JSON.stringify({examples:examples.length,attachments:all.length-examples.length,
  originalBytes:all.reduce((sum,item)=>sum+item.byteSize,0),
  previewBytes:all.reduce((sum,item)=>sum+item.previewByteSize,0)}));
