// Shared with the real workspaces so homepage shortcuts cannot invent options.
export const IMAGE_ASPECT_PRESETS = [
  {id:'auto',label:'自动',name:'智能构图'},
  {id:'1:1',label:'1:1',name:'方形'},
  {id:'4:3',label:'4:3',name:'横图'},
  {id:'3:4',label:'3:4',name:'竖图'},
  {id:'16:9',label:'16:9',name:'宽屏'},
  {id:'9:16',label:'9:16',name:'竖屏'},
];
export const IMAGE_RESOLUTION_PRESETS = [
  {id:'fast',label:'快速预览',hint:'更快验证构图'},
  {id:'standard',label:'标准成图',hint:'日常生成推荐'},
  {id:'fine',label:'精细输出',hint:'更高像素细节'},
];
export const IMAGE_SIZE_MATRIX = {
  fast:{'1:1':'1024*1024','4:3':'1024*768','3:4':'768*1024','16:9':'1344*768','9:16':'768*1344'},
  standard:{'1:1':'1536*1536','4:3':'1536*1152','3:4':'1152*1536','16:9':'1792*1024','9:16':'1024*1792'},
  fine:{'1:1':'2048*2048','4:3':'2368*1728','3:4':'1728*2368','16:9':'2688*1536','9:16':'1536*2688'},
};
export const VIDEO_RATIO_OPTIONS = [
  {id:'adaptive',label:'自适应画幅',hint:'跟随参考素材'},
  {id:'9:16',label:'竖屏短视频',hint:'9:16 · 手机全屏'},
  {id:'16:9',label:'横屏视频',hint:'16:9 · 电脑与大屏'},
  {id:'1:1',label:'方形画面',hint:'1:1 · 商品与信息流'},
  {id:'4:3',label:'经典横向',hint:'4:3 · 横向内容'},
  {id:'3:4',label:'经典竖向',hint:'3:4 · 竖向内容'},
];
export const VIDEO_RESOLUTION_OPTIONS = [
  {id:'480P',label:'快速预览',hint:'480p · 更快验证画面'},
  {id:'720P',label:'标准画质',hint:'720p · 日常生成推荐'},
  {id:'1080P',label:'高清输出',hint:'1080p · 优先保留细节'},
];
export const HOME_CREATION_DEFAULTS = {
  'image-call':{aspect:'1:1',resolution:'fine'},
  generate:{ratio:'adaptive',resolution:'720P',duration:5},
};
export function normalizeHomeParameters(mode,parameters) {
  if(!parameters||typeof parameters!=='object')return undefined;
  const allowed=(options,value,fallback)=>options.some(option=>option.id===value)?value:fallback;
  if(mode==='image-call')return {
    aspect:allowed(IMAGE_ASPECT_PRESETS,parameters.aspect,'1:1'),
    resolution:allowed(IMAGE_RESOLUTION_PRESETS,parameters.resolution,'fine'),
  };
  if(mode==='generate')return {
    ratio:allowed(VIDEO_RATIO_OPTIONS,parameters.ratio,'adaptive'),
    resolution:allowed(VIDEO_RESOLUTION_OPTIONS,parameters.resolution,'720P'),
    duration:Number.isInteger(parameters.duration)&&parameters.duration>=2&&parameters.duration<=30?parameters.duration:5,
  };
  return undefined;
}
export function homeCreationRequest(mode,prompt,parameters,parametersChanged=false) {
  const idea=prompt.trim();
  if(!idea&&!parametersChanged)return null; // Empty shortcuts navigate without touching any draft.
  return {prompt:idea||undefined,parameters:normalizeHomeParameters(mode,parameters)};
}
