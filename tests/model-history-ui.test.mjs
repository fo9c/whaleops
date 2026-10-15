import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

test("text assistant header uses the requested product name without changing message roles or avatar", () => {
  const text = read("TextWorkspace.jsx");
  assert.match(text, /const assistant = message\.role === "assistant"/);
  assert.match(text, /assistant \? "鲸鱼AI智能助手" : "User"/);
  assert.match(text, /assistant \? <Bot\/> : <UserRound\/>/);
  assert.doesNotMatch(text, /assistant \? "Assistant"/);
  assert.doesNotMatch(text, /assistant \? "金鱼AI"/);
});

test("model history defaults to user grouping and text does not show source badges", () => {
  for (const file of ["TextWorkspace.jsx", "ImageWorkspace.jsx", "VideoGeneration.jsx"]) {
    assert.match(read(file), /\[sourceScope, setSourceScope\] = useState\("user"\)/);
  }
  assert.doesNotMatch(read("TextWorkspace.jsx"), /RecordSourceBadge/);
  assert.match(read("RecordSource.jsx"), /value: "all", label: "全部记录", root: true/);
  assert.match(read("RecordSource.jsx"), /value: "user", label: "用户生成记录", child: true/);
  assert.match(read("RecordSource.jsx"), /value: "generated_internal", label: "内部生成记录", child: true/);
});

test("model asset queries explicitly opt into grouped history without changing library callers", () => {
  assert.match(read("ImageWorkspace.jsx"), /kind=image&modelHistory=1&sourceScope=/);
  assert.match(read("VideoGeneration.jsx"), /kind=video&modelHistory=1&sourceScope=/);
  assert.doesNotMatch(read("AssetLibrary.jsx"), /modelHistory=1/);
});
