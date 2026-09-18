import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("video and digital-human audio settings share the same control without local overrides", () => {
  for (const file of ["VideoGeneration.jsx", "DigitalHumanWorkspace.jsx"]) {
    const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
    assert.match(source, /<VideoAudioSetting checked=/);
    assert.doesNotMatch(source, /className=\{`dh-audio-setting/);
  }
  const css = readFileSync(new URL("../src/digital-human.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\.dh-audio-setting/);
  const control = readFileSync(new URL("../src/VideoAudioSetting.jsx", import.meta.url), "utf8");
  assert.match(control, /开启生成声音，关闭生成无声视频/);
  assert.match(control, /role="switch"/);
});
