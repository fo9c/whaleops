import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test("video source facts use two separated cards matching image facts", () => {
  const styles = fs.readFileSync(path.join(root, "src/shot-timeline.css"), "utf8");
  assert.match(styles, /\.shot-source-facts dl \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);[^}]*gap: 8px;/);
  assert.match(styles, /\.shot-source-facts dl > div \{[^}]*background: #fafbfd;[^}]*border: 1px solid #dfe5ee;[^}]*border-radius: 8px;[^}]*box-shadow:/);
  assert.doesNotMatch(styles, /\.shot-source-facts dl > div::(?:before|after)/);
});
