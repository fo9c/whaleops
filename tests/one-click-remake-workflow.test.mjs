import test from "node:test";
import assert from "node:assert/strict";
import { buildTimedReplicaPrompt } from "../server/shot-timeline-prompt.mjs";
import { normalizeRemakeRevision, finalizeRemakeRevision } from "../server/one-click-remake-revision.mjs";
import { effectiveGenerationPrompt, generationPrompt, generationReferences, hasReplacementChanges, outputRatio, replacementChanges, replacementSignature, remakeAnalysisForUse } from "../src/one-click-remake.js";
import { REMAKE_NO_SUBTITLES_PROMPT } from "../server/remake-prompt-policy.mjs";

function projectFixture() {
  const frames = Array.from({ length: 24 }, (_, index) => ({ id: `shot-${index + 1}`, time: index + .5, mediaPath: `/api/materials/shot-${index + 1}`, name: `shot-${index + 1}.jpg` }));
  const sections = Array.from({ length: 4 }, (_, index) => ({
    id: `section-${index + 1}`, start: index * 6, end: (index + 1) * 6,
    shotIds: frames.slice(index * 6, (index + 1) * 6).map(frame => frame.id),
    title: `片段${index + 1}`, visual: `原厨房内展示旧产品，镜头${index + 1}`, prompt: `人物在原厨房演示旧产品，镜头${index + 1}。`, spokenText: `原文案第${index + 1}段。`,
  }));
  const source = { duration: 24, width: 1920, height: 1080 };
  const basePrompt = buildTimedReplicaPrompt({ ...source, sections });
  return {
    source, basePrompt, finalPrompt: basePrompt, analysis: { sections, summary: "先开场，再演示，最后收尾", replicaPrompt: basePrompt },
    transcript: sections.map(section => section.spokenText).join(""),
    materials: [...frames, { id: "target-product", name: "target.png", mediaPath: "/api/materials/target", width: 1080, height: 1920 }],
    keyframeIds: frames.map(frame => frame.id),
    changes: { product: { enabled: false, description: "", materialId: "" }, copy: { enabled: false } },
    settings: { duration: 24, ratio: "adaptive", quality: "720P", audio: true },
  };
}

test("generation keeps the target first and uses at most ten ordered references while covering every section", () => {
  const project = projectFixture();
  project.changes.product = { enabled: true, materialId: "target-product", description: "银色保温杯" };
  const references = generationReferences(project);
  assert.equal(references.length, 10);
  assert.equal(references[0].id, "target-product");
  assert.equal(references[0].purpose, "product");
  const source = references.slice(1);
  assert.equal(source.length, 9);
  assert.ok(source.every(item => item.purpose === "source"));
  assert.deepEqual(source.map(item => item.time), source.map(item => item.time).sort((a, b) => a - b));
  assert.equal(new Set(references.map(item => item.id)).size, references.length);
  for (const section of project.analysis.sections) assert.ok(source.some(item => section.shotIds.includes(item.id)), `${section.id} needs visual evidence`);
  assert.equal(project.keyframeIds.length, 24, "generation selection must not truncate recognition evidence");
  assert.equal(outputRatio(project), "16:9", "a portrait product picture cannot determine the output aspect ratio");
  assert.match(generationPrompt(project), /图1是本次目标产品的唯一外观参考/);
  assert.match(generationPrompt(project), /图2是原片/);
  assert.match(generationPrompt(project), /不复制图片上的字幕、贴字和宣传文字层/);
  assert.equal(generationPrompt(project).split("忽略画面上的字幕、贴字、标题和水印").length - 1, 9, "each original frame explicitly excludes overlay text");
});

test("hidden disabled replacements never enter the signature, image list, or generation prompt", () => {
  const project = projectFixture();
  const unchangedSignature = replacementSignature(project);
  project.changes = {
    product: { enabled: false, materialId: "target-product", description: "禁用产品内容不能泄漏" },
    copy: { enabled: false, topic: "禁用主题", productName: "禁用名字", text: "禁用的改写稿" },
  };
  assert.deepEqual(replacementChanges(project), { product: { enabled: false }, copy: { enabled: false } });
  assert.equal(hasReplacementChanges(project), false);
  assert.equal(replacementSignature(project), unchangedSignature);
  assert.equal(generationReferences(project).length, 10);
  assert.ok(generationReferences(project).every(item => item.purpose === "source"));
  assert.doesNotMatch(generationPrompt(project), /禁用|唯一外观参考|不要继承原产品/);
});

test("unchanged checked copy does not need rewriting, while topic, product name, and explicit empty copy do", () => {
  const project = projectFixture();
  project.changes.copy = { enabled: true, text: project.transcript };
  assert.equal(hasReplacementChanges(project), false);
  for (const patch of [{ topic: "办公室健康饮水" }, { productName: "新款水杯" }, { text: "" }]) {
    assert.equal(hasReplacementChanges({ ...project, changes: { ...project.changes, copy: { ...project.changes.copy, ...patch } } }), true);
  }
  assert.equal(replacementChanges({ ...project, changes: { copy: { enabled: true, text: "" } } }).copy.text, "", "an explicitly empty script must not restore the original copy");
});

test("output settings retime the recognized prompt once, retain original evidence times, and keep reviewed speech intact", () => {
  const project = projectFixture();
  project.settings = { duration: 30, ratio: "9:16", quality: "1080P", audio: true };
  const generated = generationPrompt(project);
  assert.match(generated, /^生成一条总时长 30秒、画幅比例 9:16 的仿制视频。/);
  assert.match(generated, /【0秒–7.5秒】/);
  assert.match(generated, /【22.5秒–30秒】/);
  assert.match(generated, /30秒，9:16，1080P。/);
  assert.doesNotMatch(generated, /总时长 24秒|画幅比例 16:9/);
  for (const section of project.analysis.sections) assert.ok(generated.includes(section.spokenText));
  assert.match(generated, /图\d+是原片 \d+(?:\.\d+)?秒附近的画面/);
  assert.equal(project.finalPrompt, project.basePrompt, "changing settings must not mutate the reviewed prompt and compound time scaling");
  assert.equal(generationPrompt(project), generated);
});

test("output settings also synchronize the actual server-revised prompt header with scaled sections", () => {
  const project = projectFixture();
  project.changes.product = { enabled: true, description: "新银色保温杯", materialId: "" };
  const input = normalizeRemakeRevision({ ...project, prompt: project.basePrompt });
  const revision = finalizeRemakeRevision(input, {
    sections: input.sections.map(section => ({ ...section, visual: section.visual.replace("旧产品", "新银色保温杯"), prompt: section.prompt.replace("旧产品", "新银色保温杯") })),
    copyText: project.transcript, changeSummary: ["将旧产品换为新银色保温杯"],
  });
  project.finalPrompt = revision.prompt;
  project.settings = { duration: 12, ratio: "9:16", quality: "720P", audio: false };
  const generated = generationPrompt(project);
  assert.match(generated, /^生成一条总时长 12秒、画幅比例 9:16 /);
  assert.doesNotMatch(generated, /总时长 24秒|画幅比例 16:9/);
  assert.match(generated, /【0秒–3秒】/);
  assert.match(generated, /【9秒–12秒】/);
  assert.match(generated, /12秒，9:16，720P。不生成音频。/);
  for (const section of project.analysis.sections) assert.ok(generated.includes(section.spokenText));
});

test("missing optional target never crowds out existing source evidence or yields fabricated image references", () => {
  const project = projectFixture();
  project.changes.product = { enabled: true, materialId: "unavailable", description: "按描述更换产品" };
  project.keyframeIds = ["shot-1", "missing-shot", "shot-2"];
  const references = generationReferences(project);
  assert.deepEqual(references.map(item => item.id), ["shot-1", "shot-2"]);
  assert.ok(references.every(item => item.purpose === "source"));
  assert.doesNotMatch(generationPrompt(project), /唯一外观参考|图3/);
});

test("recognition and legacy reuse strip overlay directions but never rewrite OCR evidence or spoken copy", () => {
  const project = projectFixture();
  project.analysis.replicaPrompt += '\n底部白色中文字幕“点下方小黄车直接带走”。';
  project.analysis.sections[0].prompt = '人物拿起产品，叠加促销字幕“今天特价”，镜头推进。';
  project.analysis.sections[0].onScreenText = ["今天特价"];
  project.analysis.sections[0].spokenText = "点下方小黄车直接带走";
  const clean = remakeAnalysisForUse(project.analysis);
  assert.doesNotMatch(clean.replicaPrompt, /底部白色中文字幕/);
  assert.doesNotMatch(clean.sections[0].prompt, /叠加促销字幕|今天特价/);
  assert.match(clean.sections[0].prompt, /人物拿起产品.*镜头推进/);
  assert.equal(clean.sections[0].spokenText, "点下方小黄车直接带走");
  assert.deepEqual(clean.sections[0].onScreenText, ["今天特价"]);
  assert.match(project.analysis.replicaPrompt, /底部白色中文字幕/, "historical source data are not mutated");
});

test("final prompt policy covers editable overrides as well as generated prompts and preserves empty validation", () => {
  const project = projectFixture();
  project.promptOverride = '人物拿起产品，保留原片字幕。\n口播文案：“这个字幕软件很好用”';
  const prompt = effectiveGenerationPrompt(project);
  assert.doesNotMatch(prompt, /保留原片字幕/);
  assert.match(prompt, /口播文案：“这个字幕软件很好用”/);
  assert.ok(prompt.endsWith(REMAKE_NO_SUBTITLES_PROMPT));
  assert.equal(effectiveGenerationPrompt({ ...project, promptOverride: "" }), "");
  assert.ok(generationPrompt({ ...project, promptOverride: null }).endsWith(REMAKE_NO_SUBTITLES_PROMPT));
});
