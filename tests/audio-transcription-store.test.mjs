import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-audio-store-"));
process.env.YINGYAN_DATA_DIR = dataDirectory;
const store = await import(`../server/store.mjs?audio-store-test=${Date.now()}`);

after(() => fs.rmSync(dataDirectory, { recursive: true, force: true }));

test("persists and updates asynchronous audio transcription states", () => {
  const queued = store.saveAudioTranscriptionRun({
    id: "audio-run-queued",
    ownerUserId: "admin",
    providerKey: "bailian",
    model: "qwen3-asr-flash-filetrans",
    mode: "audio",
    taskStatus: "queued",
    taskId: "task-123",
    queryEndpoint: "https://workspace.example/api/v1/tasks/task-123",
    sourceName: "meeting.mp3",
    sourceMimeType: "audio/mpeg",
    sourceByteSize: 1024,
    response: { transcription_url: "https://signed.example/result.json?token=secret", nested: { downloadUrl: "https://signed.example/file" } },
  });
  assert.equal(queued.taskStatus, "queued");
  assert.equal(queued.taskId, "task-123");
  assert.equal(queued.response.transcription_url, "<temporary URL omitted>");
  assert.equal(queued.response.nested.downloadUrl, "<temporary URL omitted>");

  const completed = store.updateAudioTranscriptionRun(queued.id, {
    taskStatus: "completed",
    transcriptText: "会议记录",
    segments: [{ start: 0, end: 1200, text: "会议记录" }],
  });
  assert.equal(completed.taskStatus, "completed");
  assert.equal(completed.transcriptText, "会议记录");
  assert.equal(completed.segments.length, 1);
  assert.equal(completed.response.transcription_url, "<temporary URL omitted>");
});
