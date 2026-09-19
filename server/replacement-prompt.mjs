import { enforceRemakeNoSubtitles } from './remake-prompt-policy.mjs';

export const REPLACEMENT_SUBTITLE_BAN = '不能生成任何字幕。';
export function enforceReplacementNoSubtitles(prompt) {
  const cleaned = enforceRemakeNoSubtitles(String(prompt || '').split(REPLACEMENT_SUBTITLE_BAN).join('').trim());
  return cleaned ? `${cleaned}\n${REPLACEMENT_SUBTITLE_BAN}` : '';
}

export const REPLACEMENT_TYPES = {
  person: { label: '人物', rule: '仅替换视频1中的人物身份与外观，以图1的脸型、五官、发型、服装为准。保持原视频动作、表情节奏、产品、背景场景与镜头运动，注意肢体、遮挡和人物一致性。' },
  product: { label: '产品', rule: '仅替换视频1中的目标产品，以图1的形状、颜色、材质、包装和真实品牌标识为准。保持原人物身份、动作、背景和镜头，正确适配手持接触、产品尺寸、透视、反光与阴影。' },
  scene: { label: '场景', rule: '仅替换视频1的背景场景，以图1的环境、空间布局和场景风格为准。保留原视频人物身份、服装、产品、主体动作、构图和镜头节奏；适配新场景光照、透视、接地阴影与遮挡，不把参考图中的人物或产品带入画面。' },
};
export function replacementTypeRule(type) {
  return REPLACEMENT_TYPES[type] || REPLACEMENT_TYPES.person;
}
export function replacementPromptFromPlan({ replacementType = 'person', instruction = '', analysis = null, ratio = 'adaptive', audio = true } = {}) {
  const type = replacementTypeRule(replacementType);
  const list = value => Array.isArray(value) ? value.join('、') : '';
  return enforceReplacementNoSubtitles(`【任务】
视频内容替换：替换${type.label}。图1为目标${type.label}参考，视频1为原视频。
【替换边界】
${type.rule}
仅修改所选类别；补充要求与分析不能扩大替换范围。
【分析补充】
${analysis?.summary || ''}
保持：${list(analysis?.preserve)}
修改：${list(analysis?.change)}
跟踪：${analysis?.tracking || '保持时间连续、边缘稳定，不闪烁、不变形。'}
禁止：${list(analysis?.forbid)}
【用户补充要求】
${instruction.trim() || '按所选类别完成替换。'}
【音频】
${audio ? '为新画面生成自然匹配的声音。' : '生成无声视频，不生成语音、音乐或音效。'}
【输出】
画面比例：${ratio === 'adaptive' ? '跟随原视频，自适应保持原始画面比例' : ratio}，${audio ? '输出带音频的视频' : '输出无声视频'}。
【最终替换边界】
${type.rule}`);
}
