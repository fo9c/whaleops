import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const main = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/layout-system.css", import.meta.url), "utf8");
const guide = readFileSync(new URL("../docs/ui-design-system.md", import.meta.url), "utf8");
const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const textCss = source("text-tool.css");
const modelCss = source("model-tool-workspace.css");
const dataCss = source("data-collection.css");

function ruleBody(styles, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const uncommented = styles.replace(/\/\*[\s\S]*?\*\//g, "");
  const matches = uncommented.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g"));
  const match = [...matches].find((candidate) => {
    const preceding = uncommented.slice(0, candidate.index);
    return (preceding.match(/\{/g)?.length || 0) === (preceding.match(/\}/g)?.length || 0);
  });
  assert.ok(match, `Missing CSS rule: ${selector}`);
  return match[1];
}

function assertFullWidth(body) {
  assert.match(body, /\bwidth:\s*100%\s*;/);
  assert.match(body, /\bmax-width:\s*none\s*;/);
}

test("layout system loads after feature and typography styles", () => {
  const layoutImport = main.indexOf('import "./layout-system.css"');
  assert.ok(layoutImport > main.indexOf('import "./typography-system.css"'));
  assert.ok(layoutImport > main.indexOf('import "./input-card-heading.css"'));
});

test("workspace density and card radius use shared semantic tokens", () => {
  assert.match(css, /--workspace-edge-top:\s*14px/);
  assert.match(css, /--workspace-edge-inline:\s*18px/);
  assert.match(css, /--workspace-edge-bottom:\s*18px/);
  assert.match(css, /--surface-card-radius:\s*14px/);
  assert.match(css, /width:\s*100%;\s*\n\s*height:\s*auto/);
  assert.match(css, /\.image-gallery-card/);
  assert.match(css, /\.video-asset-card/);
  assert.match(css, /\.remake-input/);
  assert.match(css, /\.admin-table-shell/);
  assert.doesNotMatch(css, /\*\s*\{[^}]*border-radius/s);
});

test("the documented rules distinguish cards from controls", () => {
  assert.match(guide, /所有同级、带边框或阴影、用于组织内容的卡片与主面板统一为 `14px`/);
  assert.match(guide, /按钮、输入框、下拉菜单、分段控件/);
  assert.match(guide, /禁止使用 `\* \{ border-radius: 14px \}`/);
});

test("text and image model workspaces fill the outer shell without a 1480px cap", () => {
  assert.match(source("TextWorkspace.jsx"), /className="text-tool-layout developer-playground model-tool-workspace"/);
  assert.match(source("ImageWorkspace.jsx"), /className="text-tool-layout developer-playground image-playground model-tool-workspace"/);
  assertFullWidth(ruleBody(textCss, ".text-tool-layout, .settings-page-layout"));
  assert.doesNotMatch(textCss, /\.text-tool-layout[^{}]*\{[^}]*max-width:\s*\d/s);

  const modelShell = ruleBody(modelCss, ".text-tool-layout.developer-playground.model-tool-workspace");
  assert.match(modelShell, /--model-input-width:\s*var\(--tool-input-column-width\)/);
  assert.match(modelShell, /grid-template-columns:\s*var\(--model-input-width\)\s+minmax\(0,\s*1fr\)/);
  assert.match(modelShell, /gap:\s*var\(--tool-workspace-gap\)/);
});

test("video collection and breakdown both use an uncapped outer data workspace", () => {
  const dataComponent = source("DataCollection.jsx");
  assert.match(dataComponent, /return <section className="data-collection-shell"/);
  assert.match(dataComponent, /mode === "breakdown" \? <VideoBreakdown[^\n]+: <section className="data-collection-layout"/);
  assert.match(dataComponent, /return <section className="video-breakdown-workspace video-business-workspace"/);
  assertFullWidth(ruleBody(dataCss, ".data-collection-shell"));
  assertFullWidth(ruleBody(dataCss, ".data-collection-layout"));
  assert.doesNotMatch(dataCss, /\.(?:data-collection-shell|data-collection-layout)\s*\{[^}]*max-width:\s*\d/s);

  for (const selector of [".data-collection-layout", ".video-breakdown-workspace"]) {
    const body = ruleBody(dataCss, selector);
    assert.match(body, /grid-template-columns:\s*var\(--tool-input-column-width\)\s+minmax\(0,\s*1fr\)/);
    assert.match(body, /gap:\s*var\(--tool-workspace-gap\)/);
  }
});

test("uncapping outer workspaces preserves shared columns, gaps and responsive breaks", () => {
  const globalCss = source("styles.css");
  assert.match(globalCss, /--tool-input-column-width:\s*430px/);
  assert.match(globalCss, /--tool-workspace-gap:\s*14px/);
  assert.match(modelCss, /@media\s*\(max-width:\s*980px\)\s*\{\s*\.text-tool-layout\.developer-playground\.model-tool-workspace\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(dataCss, /@media\s*\(max-width:\s*980px\)\s*\{[^@]*\.data-collection-layout\s*\{[^}]*grid-template-columns:\s*1fr/s);
  assert.match(dataCss, /@media\s*\(max-width:\s*980px\)\s*\{[^@]*\.video-breakdown-workspace\s*\{[^}]*grid-template-columns:\s*1fr/s);
  assert.match(css, /@media\s*\(min-width:\s*901px\)/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
});

test("text conversation content fills its right panel as a documented exception", () => {
  for (const selector of [".text-message-list", ".developer-playground .text-message-list"]) {
    const messages = ruleBody(textCss, selector);
    assertFullWidth(messages);
    assert.match(messages, /\bmargin:\s*0\s*;/);
  }
  assert.doesNotMatch(textCss, /\.text-message-list\s*\{[^}]*max-width:\s*\d/s);
  assert.match(ruleBody(textCss, ".text-message-list"), /padding:\s*25px 30px 44px/);
  assert.match(ruleBody(textCss, ".developer-playground .text-message-list"), /padding:\s*28px 34px 48px/);
  assert.match(guide, /文本模型调用[^。\n]*(?:对话|消息)[^。\n]*(?:铺满[^。\n]*右侧|右侧[^。\n]*铺满)/);
});

test("other reading columns, empty states and inspiration lists retain their inner width limits", () => {
  assert.match(ruleBody(textCss, ".developer-empty"), /max-width:\s*560px/);
  assert.match(ruleBody(source("image-tool.css"), ".image-empty-state"), /max-width:\s*840px/);
  assert.match(ruleBody(dataCss, ".data-empty-result"), /max-width:\s*820px/);
  const audioCss = source("audio-transcription.css");
  for (const selector of [".audio-transcript-result", ".audio-live-result"]) {
    const body = ruleBody(audioCss, selector);
    assert.match(body, /max-width:\s*940px/);
    assert.match(body, /margin:\s*0 auto/);
  }
  const inspiration = ruleBody(source("video-replacement.css"), ".replacement-inspiration-list");
  assert.match(inspiration, /max-width:\s*980px/);
  assert.match(inspiration, /margin:\s*0 auto/);
});
