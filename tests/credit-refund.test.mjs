import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("provider rejection refunds a debit once and an idempotency key blocks fast duplicate billing", async (context) => {
  const previous = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-credit-refund-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  const store = await import(`../server/store.mjs?credit-refund=${Date.now()}`);
  const app = await import(`../server/app.mjs?credit-refund=${Date.now()}`);
  context.after(async () => {
    await app.closeApiResources();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
    if (previous === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previous;
  });

  const contextForCall = {
    session: { user: store.getAppUser("workspace-user") },
    idempotencyKey: "rapid-submit-1",
    creditCharges: [],
    remakeProjectId: "",
    videoPromptRecordId: "",
  };
  const before = store.getCreditAccount("workspace-user").balance;
  app.recordModelCallStart(contextForCall, "model.text.generate", "operation-1", "conversation", { model: "qwen3.8-flash" });
  assert.equal(store.getCreditAccount("workspace-user").balance, before - 1);
  assert.equal(contextForCall.creditCharges.length, 1);
  assert.throws(
    () => app.recordModelCallStart(contextForCall, "model.text.generate", "operation-2", "conversation", { model: "qwen3.8-flash" }),
    (error) => error.code === "REMAKE_ALREADY_CHARGED",
  );
  assert.equal(store.getCreditAccount("workspace-user").balance, before - 1);

  const refunded = store.refundCreditCharge("workspace-user", contextForCall.creditCharges[0].referenceId, { reason: "测试：上游明确拒绝" });
  assert.equal(refunded.refunded, true);
  assert.equal(refunded.amount, 1);
  assert.equal(store.getCreditAccount("workspace-user").balance, before);
  const repeated = store.refundCreditCharge("workspace-user", contextForCall.creditCharges[0].referenceId, { reason: "测试：重复退款" });
  assert.equal(repeated.duplicate, true);
  assert.equal(store.getCreditAccount("workspace-user").balance, before);
  const ledger = store.listCreditLedger("workspace-user");
  assert.equal(ledger.filter((entry) => entry.entryType === "refund").length, 1);
  assert.equal(ledger.find((entry) => entry.entryType === "refund").metadata.originalReferenceId, contextForCall.creditCharges[0].referenceId);
});
