import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createImageDecomposeHistoryStore } from "../server/image-decompose-history-store.mjs";

const PNG_HEADER = "iVBORw0KGgo=";

test("image decomposition history supports shared listing while retaining creator attribution", () => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "image-decompose-history-"));
  const store = createImageDecomposeHistoryStore({ dataDirectory });
  const id = "11111111-2222-4333-8444-555555555555";
  try {
    const saved = store.createCompleted({
      id,
      ownerUserId: "owner-a",
      source: { name: "detail.png", type: "image/png", size: 8, width: 900, height: 3200 },
      previewDataUrl: `data:image/png;base64,${PNG_HEADER}`,
      input: { clientTaskId: "image-decompose-fixture-A", analysisType: "ecommerce-long", depth: "precise", sliceCount: 4 },
      result: { summary: "详情长图", prompt: "商品长图提示词", meta: { isLong: true } },
    });

    assert.equal(saved.status, "completed");
    assert.equal(saved.input.clientTaskId, "image-decompose-fixture-A");
    assert.equal(store.list("owner-a").length, 1);
    assert.equal(store.list("owner-b").length, 0);
    assert.equal(store.list(null).length, 1);
    assert.equal(store.list(null)[0].ownerUserId, "owner-a");
    assert.equal(store.publicRecord(store.requireOwner(id, "owner-a")).result.prompt, "商品长图提示词");
    assert.throws(() => store.requireOwner(id, "owner-b"), error => error.statusCode === 403);

    store.remove(id, "owner-a");
    assert.equal(store.list("owner-a").length, 0);
    assert.equal(store.list(null).length, 0);
    assert.deepEqual(store.get(id), saved, "parent archives retain the complete analysis snapshot");
    assert.equal(fs.existsSync(path.join(store.directory, `${id}.png`)), true, "soft delete retains archived media for audit lineage");
  } finally {
    store.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
