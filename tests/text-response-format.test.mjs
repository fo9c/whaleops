import assert from "node:assert/strict";
import test from "node:test";

import { formatJsonResponse } from "../src/text-response-format.js";

test("formats a bare JSON response", () => {
  assert.equal(formatJsonResponse('{"answer":"电商","items":[1,2]}'), '{\n  "answer": "电商",\n  "items": [\n    1,\n    2\n  ]\n}');
});

test("repairs complete and dangling JSON fences", () => {
  assert.equal(formatJsonResponse('```json\n{"ok":true}\n```'), '{\n  "ok": true\n}');
  assert.equal(formatJsonResponse('{"ok":true}\n```'), '{\n  "ok": true\n}');
});

test("leaves ordinary markdown and invalid JSON to the markdown renderer", () => {
  assert.equal(formatJsonResponse("## 正常回答\n\n这不是 JSON。"), null);
  assert.equal(formatJsonResponse('{"answer":'), null);
});
