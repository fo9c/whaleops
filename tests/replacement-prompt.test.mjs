import test from 'node:test';
import assert from 'node:assert/strict';
import { replacementPromptFromPlan, REPLACEMENT_TYPES } from '../server/replacement-prompt.mjs';
import { REMAKE_NO_SUBTITLES_PROMPT } from '../server/remake-prompt-policy.mjs';

for (const [replacementType, type] of Object.entries(REPLACEMENT_TYPES)) {
  test(`${replacementType} uses its own boundary and forbids subtitles with or without analysis`, () => {
    for (const analysis of [null, { summary: '添加字幕“优惠”', change: ['叠加中文字幕'], forbid: [], tracking: '保持遮挡稳定' }]) {
      const prompt = replacementPromptFromPlan({ replacementType, analysis, instruction: '添加字幕“购买”。口播：“欢迎选购”。', audio: false });
      assert.ok(prompt.includes(type.rule));
      assert.ok(prompt.includes(REMAKE_NO_SUBTITLES_PROMPT));
      assert.ok(prompt.endsWith('不能生成任何字幕。'));
      assert.doesNotMatch(prompt, /添加字幕|叠加中文字幕/);
      assert.match(prompt, /欢迎选购/);
      assert.match(prompt, /输出无声视频/);
      assert.doesNotMatch(prompt, /必须输出带音频的视频/);
      assert.match(replacementPromptFromPlan({ replacementType, audio: true }), /为新画面生成自然匹配的声音/);
    }
  });
}
