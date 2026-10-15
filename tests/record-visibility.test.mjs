import { DESKTOP_ORIGIN_HEADERS, enableDesktopOriginFixture } from "./helpers/desktop-origin-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRecordVisibilityStore } from "../server/record-visibility-store.mjs";

function temporaryDirectory(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-record-visibility-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("explicit workflow links backfill internal history without guessing from other records", context => {
  const dataDirectory = temporaryDirectory(context);
  const db = new DatabaseSync(path.join(dataDirectory, "whaleops.db"));
  db.exec(`
    CREATE TABLE digital_human_records (id TEXT PRIMARY KEY, record_json TEXT);
    CREATE TABLE long_video_projects (id TEXT PRIMARY KEY, record_json TEXT);
    CREATE TABLE video_breakdown_records (id TEXT PRIMARY KEY, asr_run_id TEXT);
    CREATE TABLE shot_timeline_records (id TEXT PRIMARY KEY, record_json TEXT);
  `);
  db.prepare("INSERT INTO digital_human_records VALUES (?,?)").run("digital-parent", JSON.stringify({
    imageRunId: "digital-image",
    analysisConversationId: "digital-analysis",
    actionConversationId: "digital-action",
    videoPromptConversationId: "digital-prompt",
    videoRunId: "digital-final-video",
  }));
  db.prepare("INSERT INTO digital_human_records VALUES (?,?)").run("broken-legacy", "{invalid-json");
  db.prepare("INSERT INTO long_video_projects VALUES (?,?)").run("remake-parent", JSON.stringify({
    transcriptionRunId: "remake-asr",
    turbo: { frames: [{ imageRunId: "remake-frame-1" }, { imageRunId: "remake-frame-2" }, {}] },
    videoRunId: "remake-final-video",
  }));
  db.prepare("INSERT INTO video_breakdown_records VALUES (?,?)").run("breakdown-parent", "breakdown-asr");
  db.prepare("INSERT INTO shot_timeline_records VALUES (?,?)").run("shot-parent", JSON.stringify({ transcriptionRunId: "shot-asr" }));
  const expected = [
    ["image_run", "digital-image", "digital-parent", "digital-human"],
    ["conversation", "digital-analysis", "digital-parent", "digital-human"],
    ["conversation", "digital-action", "digital-parent", "digital-human"],
    ["conversation", "digital-prompt", "digital-parent", "digital-human"],
    ["audio_transcription_run", "remake-asr", "remake-parent", "one-click-remake"],
    ["image_run", "remake-frame-1", "remake-parent", "one-click-remake"],
    ["image_run", "remake-frame-2", "remake-parent", "one-click-remake"],
    ["audio_transcription_run", "breakdown-asr", "breakdown-parent", "video-breakdown"],
    ["audio_transcription_run", "shot-asr", "shot-parent", "shot-timeline"],
  ];
  for (let pass = 0; pass < 2; pass++) {
    const visibility = createRecordVisibilityStore({ dataDirectory });
    try {
      for (const [type, id, parentRecordId, workflowType] of expected) {
        const metadata = visibility.get(type, id);
        assert.equal(metadata.recordVisibility, "internal");
        assert.equal(metadata.parentRecordId, parentRecordId);
        assert.equal(metadata.workflowType, workflowType);
        assert.equal(metadata.originType, "workflow");
      }
      for (const id of ["unknown-run", "digital-final-video", "remake-final-video"]) {
        assert.equal(visibility.get("video_run", id).recordVisibility, "workspace");
      }
      assert.equal(visibility.get("conversation", "unknown-conversation").recordVisibility, "workspace");
      const asset = visibility.annotate("asset", { id: "asset-1", kind: "image", sourceRunId: "digital-image", ownerUserId: "workspace-user" });
      assert.equal(asset.recordVisibility, "internal");
      assert.equal(asset.parentRecordId, "digital-parent");
      assert.equal(asset.ownerUserId, "workspace-user");
      assert.equal(visibility.get("video_run", "digital-final-video").workflowStage, "口播成片");
      assert.equal(visibility.get("video_run", "remake-final-video").originType, "workflow");
      assert.equal(visibility.get("video_run", "unknown-run").originType, "unknown");
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM record_visibility").get().count, expected.length + 2);
    } finally { visibility.close(); }
  }
  assert.equal(db.prepare("SELECT record_json FROM digital_human_records WHERE id='broken-legacy'").get().record_json, "{invalid-json");
  db.close();
});

test("first classification wins and history visibility depends on viewer role, not original owner", context => {
  const dataDirectory = temporaryDirectory(context);
  const visibility = createRecordVisibilityStore({ dataDirectory });
  try {
    visibility.set("conversation", "public-member", { recordVisibility: "workspace" });
    visibility.set("conversation", "public-member", { recordVisibility: "internal", parentRecordId: "unexpected-reclassification" });
    assert.equal(visibility.get("conversation", "public-member").recordVisibility, "workspace");
    visibility.set("conversation", "internal-admin", { recordVisibility: "internal", workflowType: "test", parentRecordId: "parent" });
    visibility.set("conversation", "internal-admin", { recordVisibility: "workspace" });
    assert.equal(visibility.get("conversation", "internal-admin").recordVisibility, "internal");
    visibility.set("conversation", "internal-member", { recordVisibility: "internal", workflowType: "test", parentRecordId: "parent" });
    const records = [
      { id: "public-admin", ownerUserId: "admin" },
      { id: "public-member", ownerUserId: "workspace-user" },
      { id: "internal-admin", ownerUserId: "admin" },
      { id: "internal-member", ownerUserId: "workspace-user" },
    ];
    assert.deepEqual(visibility.list("conversation", records).map(row => row.id), ["public-admin", "public-member"]);
    assert.equal(visibility.list("conversation", records, { visibility: "internal" }).length, 0);
    assert.deepEqual(visibility.list("conversation", records, { isAdmin: true, visibility: "internal" }).map(row => row.id), ["internal-admin", "internal-member"]);
    assert.deepEqual(visibility.list("conversation", records, { isAdmin: true, visibility: "workspace" }).map(row => row.id), ["public-admin", "public-member"]);
    assert.equal(visibility.list("conversation", records, { isAdmin: true }).length, 4);
    assert.equal(visibility.get("conversation", "internal-admin").parentRecordId, "parent");
  } finally { visibility.close(); }
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

const close = server => new Promise(resolve => server.close(resolve));

test("failed internal chat archiving keeps successful answers, never leaks partial records and does not repeat paid calls", async context => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "jingyu-visibility-api-"));
  const previous = Object.fromEntries(["YINGYAN_DATA_DIR", "YINGYAN_USER_PASSWORD", "YINGYAN_INITIAL_CREDITS"].map(key => [key, process.env[key]]));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  enableDesktopOriginFixture(context);
  process.env.YINGYAN_USER_PASSWORD = "visibility-test-password";
  process.env.YINGYAN_INITIAL_CREDITS = "100";
  let upstreamCalls = 0;
  const upstream = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    upstreamCalls++;
    if (input.stream) {
      response.setHeader("content-type", "text/event-stream");
      response.end('data: ' + JSON.stringify({ choices: [{ delta: { content: "successful internal answer" } }], usage: { prompt_tokens: 8, completion_tokens: 4 } }) + '\n\ndata: [DONE]\n\n');
    } else {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content: "successful internal answer" } }], usage: { prompt_tokens: 8, completion_tokens: 4 } }));
    }
  });
  let api;
  let app;
  let db;
  context.after(async () => {
    if (api?.listening) await close(api);
    if (upstream.listening) await close(upstream);
    if (app) await app.closeApiResources();
    db?.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const upstreamPort = await listen(upstream);
  app = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  store.saveProvider({ name: "Mock internal archive test", baseUrl: `http://127.0.0.1:${upstreamPort}/v1`, apiKey: "test-only-key", defaultModel: "test-model" });
  api = http.createServer(app.handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;
  const headers = {
    ...DESKTOP_ORIGIN_HEADERS, "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header", "x-device-id": "visibility-test-device", "content-type": "application/json",
  };
  const login = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers, body: JSON.stringify({ password: "visibility-test-password" }) });
  assert.equal(login.status, 200);
  headers["x-session-token"] = (await login.json()).sessionToken;
  db = new DatabaseSync(path.join(dataDirectory, "whaleops.db"));
  const body = JSON.stringify({ prompt: "internal task", model: "test-model", recordVisibility: "internal", workflowType: "test", parentRecordId: "test-parent" });
  const consumedCount = () => store.listCreditLedger("admin").filter(row => row.entryType === "consume").length;
  const initialChargeCount = consumedCount();

  // Fail after the conversation/messages are saved: even partial data must
  // already be internal before any of it is visible to normal history.
  db.exec("CREATE TRIGGER test_fail_model_run BEFORE INSERT ON model_runs BEGIN SELECT RAISE(ABORT, 'simulated internal archive failure'); END");
  const first = await fetch(baseUrl + "/api/chat", { method: "POST", headers, body });
  const firstPayload = await first.json();
  assert.equal(first.status, 200, JSON.stringify(firstPayload));
  assert.equal(firstPayload.answer, "successful internal answer");
  assert.equal(firstPayload.conversation, null);
  assert.match(firstPayload.archiveWarning, /不要.*重复生成/);
  assert.equal(upstreamCalls, 1);
  assert.equal(consumedCount(), initialChargeCount + 1);
  assert.equal(store.listConversations(null, { includeInternal: false }).length, 0);
  assert.equal(store.listConversations(null, { includeInternal: true, recordVisibility: "internal" }).length, 1);
  db.exec("DROP TRIGGER test_fail_model_run");

  // Fail classification itself: no unclassified conversation may be saved.
  db.exec("CREATE TRIGGER test_fail_visibility BEFORE INSERT ON record_visibility BEGIN SELECT RAISE(ABORT, 'simulated metadata archive failure'); END");
  const second = await fetch(baseUrl + "/api/chat", { method: "POST", headers, body });
  const secondPayload = await second.json();
  assert.equal(second.status, 200, JSON.stringify(secondPayload));
  assert.equal(secondPayload.answer, "successful internal answer");
  assert.ok(secondPayload.archiveWarning);
  assert.equal(upstreamCalls, 2);
  assert.equal(consumedCount(), initialChargeCount + 2);
  assert.equal(store.listConversations(null, { includeInternal: true }).length, 1);
  assert.equal(store.listConversations(null, { includeInternal: false }).length, 0);
  db.exec("DROP TRIGGER test_fail_visibility");

  // Streaming must finish with the usable answer even without a conversation.
  db.exec("CREATE TRIGGER test_fail_stream_archive BEFORE INSERT ON model_runs BEGIN SELECT RAISE(ABORT, 'simulated stream archive failure'); END");
  const streamed = await fetch(baseUrl + "/api/chat/stream", { method: "POST", headers, body });
  const events = await streamed.text();
  assert.equal(streamed.status, 200);
  const done = events.split("\n\n").find(event => event.startsWith("event: done\n"));
  assert.ok(done, events);
  const donePayload = JSON.parse(done.split("\ndata: ")[1]);
  assert.equal(donePayload.message.content, "successful internal answer");
  assert.equal(donePayload.conversationId, null);
  assert.ok(donePayload.archiveWarning);
  assert.equal(upstreamCalls, 3);
  assert.equal(consumedCount(), initialChargeCount + 3);
  const memberHistory = await fetch(baseUrl + "/api/conversations", { headers });
  assert.deepEqual((await memberHistory.json()).conversations, []);
  assert.equal(store.listConversations(null, { includeInternal: true, recordVisibility: "internal" }).length, 2);
  assert.equal(upstreamCalls, 3, "reading history never retries a paid operation");
});
