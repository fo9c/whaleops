import test from "node:test";
import assert from "node:assert/strict";
import { audioResultStatus } from "../shared/audio-result-status.mjs";

test("no-words history displays completion without mutating diagnostics", () => {
  const run = { taskStatus: "failed", errorCode: "ASR_RESPONSE_HAVE_NO_WORDS" };
  assert.equal(audioResultStatus(run), "completed");
  assert.equal(run.taskStatus, "failed");
  assert.equal(audioResultStatus({ taskStatus: "failed", errorMessage: "ASR_RESPONSE_HAVE_NO_WORDS" }), "completed");
});
test("real errors and pending states are preserved", () => {
  for (const status of ["queued", "running", "completed"]) assert.equal(audioResultStatus({ taskStatus: status }), status);
  assert.equal(audioResultStatus({ taskStatus: "failed", errorCode: "InvalidApiKey" }), "failed");
  assert.equal(audioResultStatus({ taskStatus: "failed", errorCode: "NetworkError", errorMessage: "ASR_RESPONSE_HAVE_NO_WORDS" }), "failed");
});
