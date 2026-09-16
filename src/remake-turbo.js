import { replacementSignature, outputRatio } from './one-click-remake.js';
import { enforceRemakeNoSubtitles } from '../server/remake-prompt-policy.mjs';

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
  return JSON.stringify([replacementSignature(project), project?.finalPrompt, project?.promptOverride, outputRatio(project), turboShots(project), 'turbo-v1']);
}
export function turboSize(project) {
  return ({ '9:16': '768*1344', '16:9': '1344*768', '4:3': '1024*768', '3:4': '768*1024', '1:1': '1024*1024' })[outputRatio(project)] || '1024*1024';
}
export function turboImagePrompt(project, shot) {
  const product = project.changes.product;
  return `编辑图1，不是制作拼贴或分镜表，只返回一张完整画面。保持原镜头构图、人物身份、姿态和场景。\n${product.enabled ? `替换原产品：${product.materialId ? '图2是唯一新产品外观基准，不继承图2背景。' : ''}${product.description || ''}。目标产品要求优先于原片画面描述。画面中没有原产品时不强行添加产品；存在时必须删除旧产品和旧包装特征，修正手部接触、遮挡、透视与阴影。` : '保持原人物与产品身份。'}\n目标画面：${shot.section.visual || shot.section.prompt || ''}\n删除图1的所有字幕、贴字、水印和屏幕标题，修复被遮挡背景；不得生成任何字幕或分镜编号。保留产品本体真实包装标识。口播仅用于声音，不将文案画在图片上。`;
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
