import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { createTextTaskSessions } from "../src/text-task-sessions.mjs";

const source = fs.readFileSync(new URL("../src/TextWorkspace.jsx", import.meta.url), "utf8");
const compiled = transformSync(source, { loader: "jsx", format: "cjs", jsx: "automatic", target: "node22" }).code;
const defer = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const archived = (id, title, messages = [{ id: `${id}-answer`, role: "assistant", content: `${title} old answer` }]) => ({
  id, title, model: "qwen3.8-flash", systemPrompt: "Archived system", messages,
  runs: [{ parameters: { temperature: 0.1, enable_thinking: false } }],
});

// The real TextWorkspace component, its effects, event handlers and session
// registry execute here. Hooks render into a plain tree; FileReader, HTTP and
// streams are controlled. No browser, database or paid provider is involved.
function createWorkspace({ savedSession, history = [], holdInitialList = false } = {}) {
  const slots = [], calls = [], streams = [], readers = [], notices = [], storage = new Map();
  const user = { id: "isolated-text-binding", role: "admin" };
  const storageKey = `yingyan.text-workspace-session.${user.id}`;
  if (savedSession) storage.set(storageKey, JSON.stringify(savedSession));
  let cursor = 0, nextId = 0, clock = 100, tree, pendingEffects = [], registry, firstList = true;
  const remote = new Map(history.map(item => [item.id, item]));
  const slot = init => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = init();
    return [index, slots[index]];
  };
  const react = {
    useState(initial) {
      const [index, value] = slot(() => typeof initial === "function" ? initial() : initial);
      return [value, next => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useRef(initial) { return slot(() => ({ current: initial }))[1]; },
    useEffect(effect, deps = []) {
      const [index, previous] = slot(() => null);
      if (!previous || deps.some((value, at) => value !== previous.deps[at])) {
        pendingEffects.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: effect() }; });
      }
    },
  };
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  const api = {
    createClientId: prefix => `${prefix || ""}${++nextId}`,
    getProvider: async () => ({ hasApiKey: true, defaultModel: "qwen3.8-flash" }),
    apiRequest(route, options) {
      const pending = defer();
      const call = { route, options, ...pending };
      calls.push(call);
      if (route === "/api/models") pending.resolve({ models: [] });
      if (route.startsWith("/api/conversations?")) {
        if (!(firstList && holdInitialList)) pending.resolve({ conversations: [...remote.values()] });
        firstList = false;
      }
      return pending.promise;
    },
    streamApiRequest(route, body, onEvent, options) {
      const pending = defer();
      const stream = { route, body, options, emit: onEvent, ...pending };
      streams.push(stream);
      return pending.promise;
    },
  };
  const imports = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "lucide-react": new Proxy({}, { get: (_, name) => `icon-${String(name)}` }),
    "./api.js": api,
    "./useHomePrefill.jsx": { useHomePrefill: () => null },
    "react-markdown": { default: "ReactMarkdown" },
    "remark-gfm": { default: () => {} },
    "./text-response-format.js": { formatJsonResponse: () => null },
    "./text-message-time.mjs": { formatMessageRecordTime: () => ({ text: "fixture" }) },
    "./text-task-sessions.mjs": { createTextTaskSessions(...args) { registry = createTextTaskSessions(...args); return registry; } },
    "./credit-preview.jsx": { CreditCost: "CreditCost" },
    "./PromptEditor.jsx": { PromptEditor: "PromptEditor" },
    "./ModelResultHeader.jsx": { ModelResultHeader: "ModelResultHeader" },
    "./VideoWorkspaceHeading.jsx": { VideoWorkspaceHeading: "VideoWorkspaceHeading" },
    "./InputCardHeading.jsx": { InputCardHeading: "InputCardHeading" },
    "./RecordSource.jsx": { RecordSourceFilter: "RecordSourceFilter" },
    "./RecordDeleteDialog.jsx": { default: "RecordDeleteDialog" },
  };
  class Reader {
    readAsText(file) { this.read(file, file.content || `Contents of ${file.name}`); }
    readAsDataURL(file) { this.read(file, "data:image/png;base64,YQ=="); }
    read(file, result) { readers.push({ file, resolve: () => { this.result = result; this.onload(); }, reject: () => this.onerror() }); }
  }
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports,
    require(name) { assert.ok(imports[name], `Unexpected import: ${name}`); return imports[name]; },
    window: {
      sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
      matchMedia: () => ({ matches: true }),
    },
    document: { addEventListener() {}, removeEventListener() {} },
    FileReader: Reader, performance: { now: () => ++clock },
    structuredClone, Date, Map, Set,
  });
  const render = () => {
    cursor = 0;
    tree = module.exports.TextWorkspace({ currentUser: user, notify: notice => notices.push(notice), openSettings() {} });
    const effects = pendingEffects;
    pendingEffects = [];
    effects.forEach(effect => effect());
    return tree;
  };
  const walk = (node, predicate, found = []) => {
    if (Array.isArray(node)) node.forEach(child => walk(child, predicate, found));
    else if (node && typeof node === "object") {
      if (predicate(node)) found.push(node);
      walk(node.props?.children, predicate, found);
    }
    return found;
  };
  const text = node => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text(node.props?.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
  const find = predicate => walk(tree, predicate);
  const button = label => {
    const value = find(node => node.type === "button" && (node.props["aria-label"] === label || text(node) === label))[0];
    assert.ok(value, `Missing button: ${label}; rendered: ${text(tree)}`);
    return value;
  };
  const editor = () => find(node => node.type === "PromptEditor" && node.props.label === "用户消息")[0];
  const flush = async () => { for (let i = 0; i < 4; i++) { for (let turn = 0; turn < 5; turn++) await Promise.resolve(); render(); } };
  const type = value => { editor().props.onChange({ target: { value } }); render(); };
  const historyButton = title => {
    const value = find(node => node.type === "button" && walk(node, item => item.type === "b" && item.props.title === title).length)[0];
    assert.ok(value, `Missing history: ${title}; rendered: ${text(tree)}`);
    return value;
  };
  const complete = async (index, id, content) => {
    const stream = streams[index];
    const prior = remote.get(id);
    const userMessage = { id: `${id}-user-${index}`, role: "user", content: stream.body.prompt };
    const message = { id: `${id}-assistant-${index}`, role: "assistant", content };
    remote.set(id, archived(id, prior?.title || stream.body.prompt, [...(prior?.messages || []), userMessage, message]));
    stream.emit("done", { conversationId: id, message });
    stream.resolve();
    await flush();
  };
  render();
  return {
    render, flush, calls, streams, readers, notices, remote, storage,
    find, button, type, historyButton, complete,
    current: () => registry.current(),
    prompt: () => editor().props.value,
    messages: () => find(node => typeof node.type === "function" && node.type.name === "Message").map(node => node.props.message),
    text: () => text(tree),
    addFile(file) { return find(node => node.type === "input" && node.props.type === "file")[0].props.onChange({ target: { files: [file] } }); },
  };
}

test("A completing after new B cannot give B A's archive ID, messages or continuation history", async () => {
  const panel = createWorkspace();
  await panel.flush();
  panel.type("Question A");
  const sendingA = panel.button("开始生成").props.onClick();
  panel.render();
  panel.button("新对话").props.onClick();
  panel.render();
  panel.type("Question B");
  await panel.complete(0, "archive-A", "Answer A");
  await sendingA;
  assert.equal(panel.current().conversationId, null);
  assert.equal(panel.prompt(), "Question B");
  assert.deepEqual(panel.messages(), []);
  const sendingB = panel.button("开始生成").props.onClick();
  assert.equal(panel.streams[1].body.conversationId, null);
  assert.deepEqual(panel.streams[1].body.history, []);
  assert.equal(panel.streams[1].body.prompt, "Question B");
  await panel.complete(1, "archive-B", "Answer B");
  await sendingB;
  panel.type("Continue B");
  const continuation = panel.button("开始生成").props.onClick();
  assert.equal(panel.streams[2].body.conversationId, "archive-B");
  assert.deepEqual(panel.streams[2].body.history, [{ role: "user", content: "Question B" }, { role: "assistant", content: "Answer B" }]);
  await panel.complete(2, "archive-B", "B continuation");
  await continuation;
});

test("B completing before A keeps B's confirmed server ID and displayed messages", async () => {
  const panel = createWorkspace();
  await panel.flush();
  panel.type("Question A");
  const sendingA = panel.button("开始生成").props.onClick();
  panel.render();
  panel.button("新对话").props.onClick();
  panel.render();
  panel.type("Question B");
  const sendingB = panel.button("开始生成").props.onClick();
  await panel.complete(1, "archive-B", "Answer B");
  await sendingB;
  await panel.complete(0, "archive-A", "Answer A");
  await sendingA;
  assert.equal(panel.current().conversationId, "archive-B");
  assert.deepEqual(panel.messages().map(message => message.content), ["Question B", "Answer B"]);
  panel.type("Next B");
  const continuation = panel.button("开始生成").props.onClick();
  assert.equal(panel.streams[2].body.conversationId, "archive-B");
  assert.deepEqual(panel.streams[2].body.history.map(message => message.content), ["Question B", "Answer B"]);
  await panel.complete(2, "archive-B", "Another B answer");
  await continuation;
});

test("A failure cannot stop B's active stream or write A's error into B", async () => {
  const panel = createWorkspace();
  await panel.flush();
  panel.type("Question A");
  const sendingA = panel.button("开始生成").props.onClick();
  panel.render();
  panel.button("新对话").props.onClick();
  panel.render();
  panel.type("Question B");
  const sendingB = panel.button("开始生成").props.onClick();
  panel.streams[1].emit("delta", { content: "B live content" });
  panel.streams[0].reject(new Error("A provider rejection"));
  await sendingA;
  await panel.flush();
  assert.equal(panel.current().task.status, "running");
  assert.equal(panel.find(node => node.type === "button" && node.props.className === "video-generation-primary")[0].props.disabled, true);
  assert.equal(panel.messages().at(-1).content, "B live content");
  assert.equal(panel.messages().at(-1).pending, true);
  assert.ok(panel.messages().every(message => !message.content.includes("A provider rejection")));
  await panel.complete(1, "archive-B", "Answer B");
  await sendingB;
  assert.equal(panel.current().conversationId, "archive-B");
});

test("late historical detail success or failure cannot replace a new draft", async () => {
  for (const failed of [false, true]) {
    const prior = archived("archive-C", "History C");
    const panel = createWorkspace({ history: [prior] });
    await panel.flush();
    const readingC = panel.historyButton("History C").props.onClick();
    panel.render();
    const detail = panel.calls.find(call => call.route === "/api/conversations/archive-C");
    panel.button("新对话").props.onClick();
    panel.render();
    panel.type("New draft B");
    if (failed) detail.reject(new Error("C detail failed"));
    else detail.resolve(prior);
    await readingC;
    await panel.flush();
    assert.equal(panel.prompt(), "New draft B");
    assert.equal(panel.current().conversationId, null);
    assert.deepEqual(panel.messages(), []);
    assert.equal(panel.current().loadError, null);
    assert.equal(panel.button("开始生成").props.disabled, false);
  }
});

test("saved-session restoration keeps the original archive and its unsent draft and parameters", async () => {
  const prior = archived("archive-A", "History A");
  const panel = createWorkspace({
    history: [prior],
    savedSession: { conversationId: "archive-A", prompt: "Unsent original draft", model: "qwen3.8-max", temperature: "0.7", systemPrompt: "Saved original system" },
  });
  await panel.flush();
  assert.equal(panel.button("开始生成").props.disabled, true, "restored archive must load before continuation");
  const detail = panel.calls.find(call => call.route === "/api/conversations/archive-A");
  assert.ok(detail);
  detail.resolve(prior);
  await panel.flush();
  assert.equal(panel.current().conversationId, "archive-A");
  assert.equal(panel.prompt(), "Unsent original draft");
  assert.equal(panel.current().draft.model, "qwen3.8-max");
  assert.equal(panel.current().draft.temperature, "0.7");
  assert.equal(panel.current().draft.systemPrompt, "Saved original system");
  assert.deepEqual(panel.messages().map(message => message.content), ["History A old answer"]);
  const sending = panel.button("开始生成").props.onClick();
  assert.equal(panel.streams[0].body.conversationId, "archive-A");
  assert.equal(panel.streams[0].body.prompt, "Unsent original draft");
  assert.equal(panel.streams[0].body.model, "qwen3.8-max");
  assert.equal(panel.streams[0].body.temperature, "0.7");
  await panel.complete(0, "archive-A", "New archived answer");
  await sending;
});

test("a delayed initial history list cannot restore an old archive over a newly created draft", async () => {
  const prior = archived("archive-A", "History A");
  const panel = createWorkspace({ history: [prior], holdInitialList: true, savedSession: { conversationId: "archive-A", prompt: "Saved draft" } });
  await panel.flush();
  const listing = panel.calls.find(call => call.route.startsWith("/api/conversations?"));
  panel.button("新对话").props.onClick();
  panel.render();
  panel.type("New draft B");
  listing.resolve({ conversations: [prior] });
  await panel.flush();
  assert.equal(panel.prompt(), "New draft B");
  assert.equal(panel.current().conversationId, null);
  assert.equal(panel.calls.some(call => call.route === "/api/conversations/archive-A"), false);
});

test("late FileReader data returns to the conversation that selected the file", async () => {
  const panel = createWorkspace();
  await panel.flush();
  panel.type("Draft A");
  const reading = panel.addFile({ name: "A.txt", type: "text/plain", size: 8, content: "Source A" });
  panel.button("新对话").props.onClick();
  panel.render();
  panel.type("Draft B");
  panel.readers[0].resolve();
  await reading;
  await panel.flush();
  assert.equal(panel.prompt(), "Draft B");
  assert.equal(panel.current().draft.attachments.length, 0);
  const sendingB = panel.button("开始生成").props.onClick();
  assert.deepEqual(panel.streams[0].body.attachments, []);
  await panel.complete(0, "archive-B", "Answer B");
  await sendingB;
  panel.historyButton("Draft A").props.onClick();
  await panel.flush();
  assert.equal(panel.prompt(), "Draft A");
  assert.equal(panel.current().draft.attachments[0].name, "A.txt");
  assert.equal(panel.current().draft.attachments[0].content, "Source A");
  assert.equal(panel.find(node => node.type === "button" && node.props["aria-label"] === "移除 A.txt").length, 1);
});

test("a button handler reentered before repaint creates only one task for its session", async () => {
  const panel = createWorkspace();
  await panel.flush();
  panel.type("Question A");
  const handler = panel.button("开始生成").props.onClick;
  const sending = handler();
  await handler();
  assert.equal(panel.streams.length, 1);
  await panel.complete(0, "archive-A", "Answer A");
  await sending;
});
