import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const main = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/upload-dropzone-system.css", import.meta.url), "utf8");
const guide = readFileSync(new URL("../docs/ui-design-system.md", import.meta.url), "utf8");

test("shared upload dropzone styles load after feature and layout styles", () => {
  const uploadImport = main.indexOf('import "./upload-dropzone-system.css"');
  assert.ok(uploadImport > main.indexOf('import "./layout-system.css"'));
  assert.ok(uploadImport > main.indexOf('import "./video-workspace.css"'));
});

test("empty upload states share the remake size and three-level anatomy", () => {
  assert.match(css, /--upload-dropzone-min-height:\s*190px/);
  assert.match(css, /--upload-dropzone-icon-size:\s*26px/);
  assert.match(css, /--upload-dropzone-title-size:\s*14px/);
  assert.match(css, /--upload-dropzone-caption-size:\s*12px/);
  for (const selector of [
    ".text-dropzone",
    ".audio-dropzone",
    ".decompose-dropzone",
    ".dh-avatar-dropzone",
    ".replacement-dropzone:not(.has-file)",
    ".remake-upload:not(.has-image)",
    ".shot-upload",
    ".breakdown-dropzone",
    ".character-upload-preview:not(.has-preview)",
  ]) assert.ok(css.includes(selector), `missing ${selector}`);
});

test("preview states stay outside the empty upload standard", () => {
  assert.match(css, /Preview states keep their feature-specific layout/);
  assert.match(css, /character-upload-preview:not\(\.has-preview\)/);
  assert.doesNotMatch(css, /\.character-upload-preview\s*\{/);
  assert.match(guide, /选择文件后的图片、视频、音频和文件预览继续按各功能的媒体语义展示/);
});
