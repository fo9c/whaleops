import { replacementSignature, outputRatio } from './one-click-remake.js';
import { enforceRemakeNoSubtitles } from '../server/remake-prompt-policy.mjs';

export const TURBO_IMAGE_POLICY = 'turbo-v2-single-still-512';
export const TURBO_IMAGE_NEGATIVE_PROMPT = '拼图，分屏，上下分栏，左右分栏，多格漫画，分镜表，联系印样，画中画，多视角展示，步骤图，对比图，重复主体，边框，字幕，贴字，标题，水印';

export function turboShots(project) {
  const frames = (project?.materials || []).filter(item => project?.keyframeIds?.includes(item.id));
  const selected = new Set();
  const sections = project?.analysis?.sections || [];
  const indices = sections.length <= 5 ? sections.map((_, i) => i) : Array.from({length: 5}, (_, i) => Math.round(i * (sections.length - 1) / 4));
  return indices.flatMap(index => {
    const section = sections[index];
    const candidates = frames.filter(frame => !selected.has(frame.id) && (section.shotIds?.includes(frame.id) || (frame.time >= section.start && frame.time < section.end)));
    const midpoint = (section.start + section.end) / 2;
    // Prefer explicit model section membership and matching timestamped speech;
    // distance is only a fallback, not an invented visual quality score.
    const words = new Set(String(section.spokenText || section.visual || '').match(/[\p{Script=Han}a-z0-9]/gu) || []);
    const relevance = frame => (section.shotIds?.includes(frame.id) ? 1000 : 0)
      + [...new Set(String(frame.text || frame.transcript || '').match(/[\p{Script=Han}a-z0-9]/gu) || [])].filter(w => words.has(w)).length;
    candidates.sort((a, b) => relevance(b) - relevance(a) || Math.abs(a.time - midpoint) - Math.abs(b.time - midpoint));
    const frame = candidates[0];
    if (!frame) return [];
    selected.add(frame.id);
    return [{ frame, section: project.revision?.sections?.[index] || section, id: frame.id }];
  });
}
export function turboSignature(project) {
  return JSON.stringify([replacementSignature(project), project?.finalPrompt, project?.promptOverride, outputRatio(project), turboShots(project), TURBO_IMAGE_POLICY, turboSize(project)]);
}
export function turboSize(project) {
  // Low-resolution request preset, not a promise about provider latency or billing.
  // Keep dimensions aligned to 16px and at least 512px; do not switch models.
  return ({ '9:16': '512*896', '16:9': '896*512', '4:3': '688*512', '3:4': '512*688', '1:1': '512*512', '21:9': '1200*512' })[outputRatio(project)] || '512*512';
}
export function turboImagePrompt(project) {
  const product = project.changes.product;
  // Deliberately exclude section.visual / section.prompt and spoken copy.
  // A semantic section may describe many cuts; the image API must edit only the
  // actual pixels of this single screenshot, not illustrate the whole sequence.
  return `对图1进行局部图像编辑，只输出图1所示同一时刻、同一机位的一张完整单幅照片。图1是唯一画面底图，保持它的取景范围、景别、人物身份、手部姿态、物体位置、背景、光线和透视；不得新增动作阶段或展示其他角度。\n${product.enabled ? `${product.materialId ? '图2只提供目标产品的形状、颜色、结构和材质，不复制图2背景、排版或其余物体。' : ''}产品外观要求：${product.description || '严格以图2产品外观为准'}。上述描述仅用于识别产品，不作为剧情、动作或排版指令。只替换图1当前实际可见的原产品，保持其位置、数量、比例与遮挡关系，修正接触、阴影和反光。图1中没有原产品时不新增产品；禁止在风景空镜中插入商品或手部。` : '保持图1中的人物、产品和其他物体不变，不新增商品。'}\n移除图1的字幕、贴字、屏幕标题和水印，并自然补全被遮挡的画面；不添加任何字幕、编号或说明文字。保留目标产品本体的真实包装标识。\n整个输出只有一个连续画面：禁止拼图、分屏、上下分栏、左右分栏、多格图、步骤图、前后对比、画中画或重复展示主体。输出应当看起来是图1这一帧完成编辑后的照片，而不是多张照片的组合。`;
}
export function turboVideoPrompt(project) {
  const scale = project.settings.duration / project.source.duration;
  const sections = project.revision?.sections || project.analysis.sections;
  return enforceRemakeNoSubtitles(`生成 ${project.settings.duration} 秒、${outputRatio(project)} 视频。${project.settings.audio ? '生成声音，口播仅发声。' : '不生成声音。'}\n【目标分镜】\n${turboShots(project).map((shot, i) => `图${i + 1}对应原片 ${shot.section.start}–${shot.section.end} 秒的目标画面。`).join('\n')}\n全部参考图均为编辑后的目标分镜，不是原片画面；以图中新产品身份为准，保持外观连续，不复原旧产品，不拼贴多图。\n【镜头节奏】\n${sections.map(s => `${(s.start * scale).toFixed(1)}–${(s.end * scale).toFixed(1)}秒：${s.visual || s.prompt || s.title}`).join('\n')}\n【产品要求】\n${project.changes.product.enabled ? project.changes.product.description : '保留目标图中的产品。'}\n【口播】\n${project.revision?.copyText || (project.changes.copy.enabled ? project.changes.copy.text : project.transcript) || '无口播'}\n${project.promptOverride ? `【用户补充要求】\n${project.promptOverride}` : ''}`);
}

export function turboReady(project) {
  const batch = project?.turbo;
  const shots = turboShots(project);
  return Boolean(batch?.approved && batch.signature === turboSignature(project) && shots.length && shots.every(s => batch.frames?.some(f => f.id === s.id && f.status === 'completed' && project.materials.some(m => m.id === f.mediaId && m.mediaPath))));
}
