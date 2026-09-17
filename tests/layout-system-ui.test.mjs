import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const main = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/layout-system.css", import.meta.url), "utf8");
const guide = readFileSync(new URL("../docs/ui-design-system.md", import.meta.url), "utf8");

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
