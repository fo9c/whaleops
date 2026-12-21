export const FPS = 30;
export const DURATION = 60;
export const SHOTS = [
  {start:0,end:5,kind:'home',group:0,title:'让创意，进入完整制作流程',caption:'鲸鱼 AI，为电商内容创作连接想法、素材与作品。'},
  {start:5,end:7.3,kind:'text',group:1,title:'多种选择，按任务开始',caption:'文字创作：整理想法，生成与续写文案。'},
  {start:7.3,end:9.6,kind:'image',group:1,title:'多种选择，按任务开始',caption:'图像创作：从文字描述开始，也可加入参考图编辑。'},
  {start:9.6,end:13,kind:'video',group:1,title:'多种选择，按任务开始',caption:'文生视频、首帧、首尾帧与全模态参考，自由选择创作起点。'},
  {start:13,end:15.7,kind:'image-analysis',group:2,title:'理解画面，复用创意',caption:'图像提示词拆解：分析主体、构图、光线与商品卖点。'},
  {start:15.7,end:18.5,kind:'video-analysis',group:2,title:'理解画面，复用创意',caption:'视频提示词拆解：整理原片结构、镜头时间线与仿制提示词。'},
  {start:18.5,end:22.3,kind:'remake',group:3,title:'复杂制作，串成清晰的三步',caption:'一键做同款：识别原片，保留创作参考与镜头节奏。'},
  {start:22.3,end:26.7,kind:'remake-replace',group:3,title:'复杂制作，串成清晰的三步',caption:'替换内容：产品与文案可独立选择，决定这次改变什么。'},
  {start:26.7,end:32.2,kind:'remake-review',group:3,title:'复杂制作，串成清晰的三步',caption:'设置与生成：确认目标分镜，再选择输出参数并提交生成。'},
  {start:32.2,end:38,kind:'presenter',group:4,title:'让内容，被生动讲述',caption:'人物图与口播稿，连接演绎规则确认、动作分镜审核与视频生成。'},
  {start:38,end:42,kind:'replacement',group:5,title:'换一种内容，延续原片表达',caption:'视频内容替换：选择人物、产品或场景，搭配原片与替换素材。'},
  {start:42,end:45.5,kind:'support',group:6,title:'参考与文字，也能在这里衔接',caption:'抖音视频采集、爆款视频拆解、音频转文字，补齐创作资料。'},
  {start:45.5,end:49,kind:'libraries',group:7,title:'一次创作，成为下一次的素材',caption:'资产库、素材库与角色库，集中管理作品与可复用资料。'},
  {start:49,end:55,kind:'examples',group:8,title:'从产品画面，到短片表达',caption:'图像与短片，在同一工作台中查看、归档与复用。'},
  {start:55,end:60,kind:'outro',group:9,title:'多样选择，复合创作',caption:'鲸鱼 AI，让电商内容创作更顺手。'},
];
export const shotAt = frame => SHOTS.find(s=>frame>=Math.round(s.start*FPS)&&frame<Math.round(s.end*FPS)) ?? SHOTS.at(-1);
export const groupStart = group => SHOTS.find(s=>s.group===group).start;
export const ease = x => { const t = Math.max(0,Math.min(1,x)); return t*t*(3-2*t); };
export const mix = (a,b,t)=>a+(b-a)*t;

// Every pointer coordinate is in the relevant screenshot or narrative panel.
// Keyframes are evaluated from the video frame, never from wall-clock timers.
export const pointerAt = (seconds, keys) => {
  if(seconds<=keys[0][0]) return {u:keys[0][1],v:keys[0][2]};
  for(let i=1;i<keys.length;i++) {
    const a=keys[i-1],b=keys[i];
    if(seconds<=b[0]) {
      const p=ease((seconds-a[0])/(b[0]-a[0]));
      return {u:mix(a[1],b[1],p),v:mix(a[2],b[2],p)};
    }
  }
  return {u:keys.at(-1)[1],v:keys.at(-1)[2]};
};
