// Homepage editorial content is independent of workspace histories.
// Replace these entries with approved showcase media; never auto-publish user assets.
import accioCatalog from '../public/assets/home-examples/accio/catalog.local.json' with {type:'json'};

export const HOME_ACCIO_EXAMPLES = accioCatalog.examples;
export const HOME_MODES = [
  {id:'generate',label:'视频',placeholder:'例如：制作一支咖啡新品广告，暖色光线，突出产品细节…'},
  {id:'image-call',label:'图像',placeholder:'例如：一张极简风格的咖啡产品海报，柔和自然光…'},
  {id:'text-chat',label:'文字',placeholder:'例如：为咖啡新品写三组短视频开场文案…'},
];
const image = (id,title,file,width,height,prompt) => ({id,title,kind:'image',displayRole:'展示图片',mediaUrl:'./assets/'+file,previewSrc:'./assets/home-previews/'+id+'.webp',width,height,prompt});
const video = (id,title,file,width,height,prompt,displayRole='生成示例') => ({id,title,kind:'video',displayRole,mediaUrl:'./assets/inspiration/'+file,previewSrc:'./assets/home-previews/'+id+'.mp4',poster:'./assets/home-previews/'+id+'.webp',width,height,prompt});

// Packaged demonstration assets. Prompts are creative starting points,
// not claims about original generation parameters or the user's saved works.
export const HOME_MEDIA_LIBRARY = [
  video('product-film','产品短片 · 镜头里的细节','remake-default-result.mp4',720,1280,'为商品制作一支短视频广告，主体清晰，自然运镜，连贯的镜头节奏。'),
  image('product-still','产品的日常美学','result-tumbler.png',1586,992,'为青绿色保温杯创作产品广告图，简洁背景，自然柔光，突出材质细节。'),
  image('casual-portrait','自然表达','characters/su-wan-casual-presenter.png',1024,1536,'创作一张自然的人物肖像，真实肤质，柔和光线，轻松的日常氛围。'),
  video('character-film','人物与动作','character-swap-dance-result.mp4',960,540,'创作人物舞蹈短片，全身清晰，动作自然流畅，镜头稳定，保持外观一致。'),
  image('product-lifestyle','人物与产品','model-tumbler.png',1122,1402,'创作人物展示保温杯的生活方式广告图，主体清晰，人与产品自然互动。'),
  image('craft-portrait','匠人的一刻','characters/chen-mu-craftsman-presenter.png',887,1774,'创作手工匠人的职业肖像，自然光，真实环境，细腻材质，沉稳氛围。'),
  image('warm-portrait','温暖叙事','characters/xu-qinghe-warm-narrator.png',1024,1536,'创作温暖的讲述者肖像，柔和光线，自然表情，亲切氛围。'),
  video('reference-film','商品故事 · 参考片段','remake-default-source.mp4',1080,1920,'为商品设计日常使用场景，突出产品细节，镜头清晰连贯。','参考原片'),
  image('business-portrait','品牌人物','characters/gu-heng-brand-business.png',877,1792,'创作商务人物肖像，简洁构图，自然光线，克制而专业的气质。'),
  image('product-reference','静物与光','reference-tumbler.png',1672,941,'创作保温杯静物摄影，柔和自然光，清晰轮廓与真实材质。'),
  image('lifestyle-portrait','生活的片段','characters/qiao-zhixia-lifestyle-demo.png',1024,1536,'创作生活方式人物摄影，自然动作，轻松日常，柔和色调。'),
  image('presenter','镜头前的讲述者','digital-human-model-sample.png',768,1344,'创作面向镜头的讲述者肖像，主体清晰，光线均匀，背景简洁。'),
  video('motion-reference','动作研究 · 参考片段','character-swap-dance-source.mp4',960,540,'创作动作参考视频，全身入镜，动作流畅自然，保持镜头稳定。','参考原片'),
  image('sport-portrait','运动的张力','characters/lu-cheng-sport-presenter.png',887,1774,'创作运动人物肖像，自然动作，真实肤质，清晰的光影层次。'),
  image('ecommerce-portrait','人物故事','characters/lin-lan-ecommerce-presenter.png',931,1690,'创作亲切专业的品牌讲述者肖像，主体突出，光线自然。'),
  image('ai-portrait','新的表达','characters/zhou-yu-geo-ai-presenter.png',1024,1536,'创作科技行业讲述者肖像，简洁背景，自然光影，真实人物细节。'),
  ...HOME_ACCIO_EXAMPLES,
];
const mediaById = new Map(HOME_MEDIA_LIBRARY.map(asset=>[asset.id,asset]));
// Explicit editorial order: 15 imported images and the two approved videos.
// Other packaged assets remain available to the feature rail and workflows.
export const HOME_SHOWCASE = [
  'accio-buyer-agent-main-product-image-052',
  'product-film',
  'accio-buyer-agent-main-product-image-064',
  'accio-buyer-agent-product-detail-assets-001',
  'accio-buyer-agent-product-detail-assets-008',
  'accio-buyer-agent-main-product-image-107',
  'character-film',
  'accio-buyer-agent-posters-advertisements-001',
  'accio-agent-design-tab-techpack-002',
  'accio-agent-design-tab-branding-002',
  'accio-buyer-agent-product-detail-assets-020',
  'accio-buyer-agent-posters-advertisements-004',
  'accio-agent-design-tab-techpack-003',
  'accio-agent-design-tab-branding-008',
  'accio-buyer-agent-posters-advertisements-016',
  'accio-agent-design-tab-branding-004',
  'accio-agent-design-tab-techpack-007',
].map(id=>mediaById.get(id));
export const HOME_FEATURES = [
  {...mediaById.get('product-still'),id:'feature-image',tool:'image-call',title:'让产品成为画面的主角',description:'图像创作 · 从一个想法开始'},
  {...mediaById.get('character-film'),id:'feature-character',tool:'replicate',title:'人物与动作，换一种表达',description:'内容替换 · 探索新的画面'},
  {...mediaById.get('product-film'),id:'feature-remake',tool:'one-click-remake',title:'从参考短片，到你的故事',description:'做同款 · 保留节奏，重新创作'},
  {...mediaById.get('presenter'),id:'feature-presenter',tool:'digital-human',title:'让内容被生动讲述',description:'数字人口播 · 把想法带到镜头前'},
  {...mediaById.get('product-reference'),id:'feature-video',tool:'generate',title:'用镜头讲好一个产品',description:'视频创作 · 连接想法与画面'},
];
