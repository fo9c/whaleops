import test from "node:test";
import assert from "node:assert/strict";
import { createTextTaskSessions } from "../src/text-task-sessions.mjs";

function submit(sessions, key, id, prompt = key, overrides = {}) {
  return sessions.beginTask(key, {
    id, streamMessageId: `${id}-stream`, startedAt: 100, createdAt: "2026-10-11T00:00:00.000Z",
    body: { prompt, model: "test-model", attachments: [], history: [], ...overrides },
  });
}
function done(sessions, task, id, content) {
  return sessions.complete(task, { conversationId: id, message: { id: `${task.id}-answer`, role: "assistant", content } });
}

test("A completes after selecting B; B's next request still has B's ID and history", () => {
  const sessions = createTextTaskSessions("A");
  const a = submit(sessions, "A", "a-task");
  sessions.newSession("B", { prompt: "B draft" });
  const b = submit(sessions, "B", "b-task");
  sessions.delta(a, "A partial", 110);
  done(sessions, b, "archive-B", "B answer");
  done(sessions, a, "archive-A", "A answer");
  assert.equal(sessions.current().key, "B");
  assert.equal(sessions.current().conversationId, "archive-B");
  assert.deepEqual(sessions.current().messages.map(item => item.content), ["B", "B answer"]);
  const continuation = submit(sessions, "B", "b-next", "continue B", {
    history: sessions.current().messages.map(({ role, content }) => ({ role, content })),
  });
  assert.equal(continuation.body.conversationId, "archive-B");
  assert.deepEqual(continuation.body.history.map(item => item.content), ["B", "B answer"]);
  sessions.select("A");
  assert.deepEqual(sessions.current().messages.map(item => item.content), ["A", "A answer"]);
});

test("per-session synchronous lock rejects rapid repeats and lets B generate independently", () => {
  const sessions = createTextTaskSessions("A");
  const a = submit(sessions, "A", "a-task");
  assert.equal(submit(sessions, "A", "duplicate"), null);
  sessions.newSession("B");
  const b = submit(sessions, "B", "b-task");
  sessions.fail(a, "A rejected");
  assert.equal(sessions.current().task, b);
  assert.equal(b.status, "running");
  assert.equal(sessions.current().messages.at(-1).pending, true);
  assert.match(sessions.get("A").messages.at(-1).content, /A rejected/);
});

test("task input is copied at click, including attachments and prior conversation history", () => {
  const sessions = createTextTaskSessions("A");
  const attachments = [{ name: "source-A.txt", type: "text/plain", size: 1, kind: "text", content: "A source" }];
  const history = [{ role: "user", content: "original" }];
  const task = submit(sessions, "A", "task", "A", { attachments, history });
  attachments[0].content = "B source";
  history[0].content = "changed";
  assert.equal(task.body.attachments[0].content, "A source");
  assert.equal(task.body.history[0].content, "original");
  sessions.newSession("B", { attachments });
  assert.equal(task.sessionKey, "A");
  assert.equal(sessions.get("A").messages[0].attachments[0].name, "source-A.txt");
});

test("local pending history permits returning to A without loading a nonexistent archive ID", () => {
  const sessions = createTextTaskSessions("A");
  const a = submit(sessions, "A", "a-task", "original A");
  sessions.newSession("B");
  const item = sessions.history([])[0];
  assert.equal(item.sessionKey, "A");
  assert.equal(item.local, true);
  assert.equal(item.running, true);
  sessions.select(item.sessionKey);
  sessions.delta(a, "still streaming", 120);
  assert.equal(sessions.current().messages.at(-1).content, "still streaming");
  assert.equal(sessions.current().conversationId, null);
});

test("late detail reads update only their own session and cannot replace a newer detail read", () => {
  const sessions = createTextTaskSessions("new");
  const { ticket: old } = sessions.beginLoad("archived-C", "C", "user");
  sessions.newSession("B", { prompt: "B draft" });
  const record = { id: "archived-C", title: "C", messages: [{ role: "assistant", content: "C old" }] };
  sessions.applyLoad(old, record, { model: "C model" });
  assert.equal(sessions.current().key, "B");
  assert.equal(sessions.current().draft.prompt, "B draft");
  const { ticket: first } = sessions.beginLoad("archived-C", "unused", "user");
  const { ticket: second } = sessions.beginLoad("archived-C", "unused", "user");
  assert.equal(sessions.applyLoad(first, record, {}), null);
  sessions.applyLoad(second, { ...record, messages: [{ role: "assistant", content: "C latest" }] }, {});
  assert.equal(sessions.current().messages[0].content, "C latest");
});

test("loading blocks submission, then a running cached session ignores archived detail reloads", () => {
  const sessions = createTextTaskSessions("new");
  const { ticket } = sessions.beginLoad("archive-A", "A", "user");
  assert.equal(submit(sessions, "A", "too-early"), null);
  sessions.applyLoad(ticket, { id: "archive-A", messages: [{ role: "assistant", content: "old" }] }, {});
  const a = submit(sessions, "A", "a-task");
  assert.equal(sessions.beginLoad("archive-A", "unused", "user").ticket, null);
  sessions.delta(a, "live", 200);
  assert.equal(sessions.applyLoad(ticket, { messages: [] }, {}), null);
  assert.equal(sessions.current().messages.at(-1).content, "live");
});

test("old failure or delta cannot change a newer attempt on the same session", () => {
  const sessions = createTextTaskSessions("A");
  const old = submit(sessions, "A", "old");
  sessions.fail(old, "first failure");
  const next = submit(sessions, "A", "new");
  assert.equal(sessions.fail(old, "late failure"), false);
  assert.equal(sessions.delta(old, "late delta", 200), false);
  assert.equal(next.status, "running");
  assert.equal(sessions.current().messages.at(-1).content, "");
});

test("missing archive ID remains local and never sends an invented ID on retry", () => {
  const sessions = createTextTaskSessions("A");
  const a = submit(sessions, "A", "a-task");
  done(sessions, a, null, "unsaved answer");
  assert.equal(sessions.current().conversationId, null);
  assert.equal(sessions.history([])[0].local, true);
  assert.ok(sessions.history([])[0].archiveWarning);
  assert.equal(submit(sessions, "A", "next").body.conversationId, null);
});

test("draft and attachments return to the original conversation after navigation", () => {
  const sessions = createTextTaskSessions("A", { prompt: "A draft", attachments: [] });
  sessions.newSession("B", { prompt: "B draft" });
  const a = sessions.get("A");
  sessions.saveDraft("A", { ...a.draft, attachments: [{ name: "A.txt" }] });
  assert.equal(sessions.current().draft.prompt, "B draft");
  sessions.select("A");
  assert.equal(sessions.current().draft.prompt, "A draft");
  assert.equal(sessions.current().draft.attachments[0].name, "A.txt");
  assert.equal(sessions.history([]).length, 2);
});

test("restoring a saved conversation retains its unsent draft and parameters on the same session", () => {
  const sessions = createTextTaskSessions("restored", { prompt: "A unsent", model: "saved-model", temperature: "0.7" }, "archive-A");
  assert.equal(submit(sessions, "restored", "premature"), null);
  const { session, ticket } = sessions.beginLoad("archive-A", "unused", "user");
  assert.equal(session.key, "restored");
  sessions.applyLoad(ticket, { id: "archive-A", messages: [{ role: "assistant", content: "archived" }] }, { model: "archived-model", temperature: "0.1" });
  assert.equal(sessions.current().draft.prompt, "A unsent");
  assert.equal(sessions.current().draft.model, "saved-model");
  assert.equal(sessions.current().draft.temperature, "0.7");
  assert.equal(sessions.current().conversationId, "archive-A");
});

test("a missing saved archive becomes an unsubmitted local draft rather than a stale continuation", () => {
  const sessions = createTextTaskSessions("restored", { prompt: "unsent" }, "deleted-A");
  sessions.detachArchive("restored");
  assert.equal(sessions.current().draft.prompt, "unsent");
  assert.equal(submit(sessions, "restored", "new").body.conversationId, null);
});

test("a previously listed completed archive is not resurrected from local cache after removal", () => {
  const sessions = createTextTaskSessions("A");
  const a = submit(sessions, "A", "task");
  done(sessions, a, "archive-A", "A answer");
  assert.equal(sessions.history([]).length, 1, "newly completed result remains reachable before list refresh");
  sessions.history([{ id: "archive-A", title: "A" }]);
  assert.equal(sessions.history([]).length, 0, "local cache must not republish a removed server history item");
});
