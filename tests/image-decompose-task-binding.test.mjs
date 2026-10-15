import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";

const componentSource = fs.readFileSync(new URL("../src/ImageDecomposer.jsx", import.meta.url), "utf8");
const compiled = transformSync(componentSource, { loader: "jsx", format: "cjs", jsx: "automatic", target: "node22" }).code;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const saved = (name, id = `saved-${name}`) => ({
  id, createdAt: "2026-10-11T12:00:00.000Z", input: { depth: "precise" },
  source: { name, type: "image/png", width: 1, height: 1, size: 8, url: `/api/image-decompose/records/${id}/source` },
  result: { summary: `Result for ${name}`, prompt: `Prompt for ${name}`, meta: {} },
});

// Runs the real component, handlers and state transitions with a small hook
// renderer. File decoding and HTTP responses are controlled; no browser,
// production database or paid provider is involved.
function createPanel() {
  const slots = [], calls = [], readers = [], timers = new Map(), notices = [];
  let cursor = 0, sequence = 0, tree;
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
    useMemo(make) { return make(); },
    useEffect() {},
  };
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  const module = { exports: {} };
  const dependencies = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "lucide-react": new Proxy({}, { get: (_, key) => `icon-${String(key)}` }),
    "./api.js": {
      createClientId: prefix => `${prefix}${++sequence}`,
      apiUrl: value => value,
      apiRequest(route, options) {
        const pending = deferred();
        calls.push({ route, options, body: options?.body ? JSON.parse(options.body) : null, ...pending });
        return pending.promise;
      },
    },
    "./useRecordNavigation.js": { useRecordNavigation() {}, requireNavigableRecord: value => value },
    "./RecordDeleteDialog.jsx": { default: "RecordDeleteDialog" },
    "./AssetLibrary.jsx": { useMediaUrl: value => value },
    "./credit-preview.jsx": { CreditCost: "CreditCost" },
    "./InputCardHeading.jsx": { InputCardHeading: "InputCardHeading" },
    "./VideoWorkspaceHeading.jsx": { VideoWorkspaceHeading: "VideoWorkspaceHeading" },
    "../shared/task-model-routing.mjs": { imageDecomposeModels: () => ({ visionModel: "qwen3-vl-plus", textModel: "qwen3.8-flash" }) },
  };
  class Reader {
    readAsDataURL(file) {
      readers.push({ file, resolve: () => { this.result = file.dataUrl || "data:image/png;base64,YQ=="; this.onload(); }, reject: () => this.onerror() });
    }
  }
  class Image {
    naturalWidth = 1;
    naturalHeight = 1;
    set src(value) { this.value = value; this.onload(); }
  }
  vm.runInNewContext(compiled, {
    module, exports: module.exports, require: name => {
      assert.ok(dependencies[name], `Unexpected import: ${name}`);
      return dependencies[name];
    },
    FileReader: Reader, Image,
    document: { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,/9j/" }) },
    navigator: { clipboard: { writeText: async () => {} } },
    setTimeout: callback => { const id = ++sequence; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame: callback => callback(),
    Map, Set, Date,
  });
  const render = () => { cursor = 0; tree = module.exports.ImageDecomposer({ notify: notice => notices.push(notice) }); return tree; };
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
    const result = find(node => node.type === "button" && text(node) === label)[0];
    assert.ok(result, `Button not found: ${label}; rendered: ${text(tree)}`);
    return result;
  };
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); render(); };
  const pick = name => {
    const file = { name, type: "image/png", size: 8 };
    find(node => node.type === "input" && node.props.type === "file")[0].props.onChange({ target: { files: [file], value: name } });
    render();
    return readers.at(-1);
  };
  const accept = async name => { pick(name).resolve(); await flush(); };
  const openHistory = async () => {
    find(node => node.type === "button" && node.props["aria-label"] === "历史生成记录")[0].props.onClick();
    render();
    calls.at(-1).resolve({ records: [...savedRecords] });
    await flush();
  };
  const savedRecords = [];
  render();
  return { render, flush, calls, readers, timers, notices, find, text: () => text(tree), button, pick, accept, openHistory, savedRecords,
    source: () => find(node => node.type === "b" && node.props.title && node.props.children)[0]?.props.children,
    report: () => find(node => typeof node.type === "function" && node.type.name === "AnalysisResult")[0]?.props.result,
    loading: () => find(node => typeof node.type === "function" && node.type.name === "LoadingResult")[0],
    archivedSource: () => find(node => typeof node.type === "function" && node.type.name === "ArchivedSourceStage")[0]?.props.source,
  };
}

test("a successful A task is archived to A without replacing the newer B draft", async () => {
  const panel = createPanel();
  await panel.accept("A.png");
  const submit = panel.button("开始拆解").props.onClick;
  const pending = submit();
  // Even reentry before React rerenders cannot create another submitted task.
  await submit();
  assert.equal(panel.calls.length, 1);
  assert.equal(panel.calls[0].body.image.name, "A.png");
  assert.ok(panel.calls[0].body.clientTaskId.startsWith("image-decompose-"));
  await panel.accept("B.png");
  assert.equal(panel.source(), "B.png");
  assert.equal(panel.loading(), undefined);
  assert.equal(panel.button("等待上一张拆解").props.disabled, true);
  for (const callback of panel.timers.values()) callback();
  panel.render();
  assert.equal(panel.loading(), undefined, "A progress cannot appear as B progress");
  const record = saved("A.png");
  panel.calls[0].resolve({ result: record.result, record });
  await pending;
  await panel.flush();
  assert.equal(panel.source(), "B.png");
  assert.equal(panel.report(), undefined);
  assert.equal(panel.button("开始拆解").props.disabled, false);
  // A history request returning an older empty snapshot must not drop A.
  await panel.openHistory();
  const historyButton = panel.find(node => node.type === "button" && node.props.className?.includes("shot-history-item"))[0];
  assert.ok(historyButton);
  const reading = historyButton.props.onClick();
  panel.calls.at(-1).resolve({ record });
  await reading;
  await panel.flush();
  assert.equal(panel.archivedSource().name, "A.png");
  assert.equal(panel.report().summary, "Result for A.png");
});

test("A failure does not mark the newer B draft as failed, and A remains selectable", async () => {
  const panel = createPanel();
  await panel.accept("A.png");
  const pending = panel.button("开始拆解").props.onClick();
  await panel.accept("B.png");
  panel.calls[0].reject(new Error("Upstream failure for A"));
  await pending;
  await panel.flush();
  assert.equal(panel.source(), "B.png");
  assert.doesNotMatch(panel.text(), /Upstream failure for A/);
  assert.equal(panel.button("开始拆解").props.disabled, false);
  await panel.openHistory();
  panel.find(node => node.type === "button" && node.key === panel.calls[0].body.clientTaskId)[0].props.onClick();
  panel.render();
  assert.equal(panel.source(), "A.png");
  assert.match(panel.text(), /Upstream failure for A/);
});

test("the pending A task can be reopened while B is selected without sending a new request", async () => {
  const panel = createPanel();
  await panel.accept("A.png");
  const pending = panel.button("开始拆解").props.onClick();
  await panel.accept("B.png");
  await panel.openHistory();
  panel.find(node => node.type === "button" && node.key === panel.calls[0].body.clientTaskId)[0].props.onClick();
  panel.render();
  assert.equal(panel.source(), "A.png");
  assert.ok(panel.loading());
  assert.equal(panel.calls.filter(call => call.route === "/api/images/decompose").length, 1);
  const record = saved("A.png");
  panel.calls[0].resolve({ result: record.result, record });
  await pending;
  await panel.flush();
  assert.equal(panel.archivedSource().name, "A.png");
  assert.equal(panel.report().summary, "Result for A.png");
});

test("A completion cannot replace a history record opened during its request", async () => {
  const panel = createPanel();
  const prior = saved("Earlier.png");
  panel.savedRecords.push(prior);
  await panel.accept("A.png");
  const pending = panel.button("开始拆解").props.onClick();
  await panel.openHistory();
  const historyButton = panel.find(node => node.type === "button" && node.key === prior.id)[0];
  const reading = historyButton.props.onClick();
  panel.calls.at(-1).resolve({ record: prior });
  await reading;
  await panel.flush();
  const record = saved("A.png");
  panel.calls[0].resolve({ result: record.result, record });
  await pending;
  await panel.flush();
  assert.equal(panel.archivedSource().name, "Earlier.png");
  assert.equal(panel.report().summary, "Result for Earlier.png");
});

test("late file decoding cannot replace a newer file selection or a chosen history record", async () => {
  const panel = createPanel();
  const first = panel.pick("A.png");
  const second = panel.pick("B.png");
  second.resolve();
  await panel.flush();
  first.resolve();
  await panel.flush();
  assert.equal(panel.source(), "B.png");
  const late = panel.pick("C.png");
  const prior = saved("Earlier.png");
  panel.savedRecords.push(prior);
  await panel.openHistory();
  const reading = panel.find(node => node.type === "button" && node.key === prior.id)[0].props.onClick();
  panel.calls.at(-1).resolve({ record: prior });
  await reading;
  late.resolve();
  await panel.flush();
  assert.equal(panel.archivedSource().name, "Earlier.png");
  assert.equal(panel.report().summary, "Result for Earlier.png");
});

test("late history success or failure cannot replace a newly selected source", async () => {
  for (const failed of [false, true]) {
    const panel = createPanel();
    const prior = saved("Earlier.png");
    panel.savedRecords.push(prior);
    await panel.openHistory();
    const reading = panel.find(node => node.type === "button" && node.key === prior.id)[0].props.onClick();
    const request = panel.calls.at(-1);
    await panel.accept("B.png");
    if (failed) request.reject(new Error("Late history read failed"));
    else request.resolve({ record: prior });
    await reading;
    await panel.flush();
    assert.equal(panel.source(), "B.png");
    assert.equal(panel.report(), undefined);
    assert.equal(panel.loading(), undefined);
    assert.doesNotMatch(panel.text(), /Late history read failed/);
  }
});

test("an unarchived A result retains its own source and can be reopened without charging again", async () => {
  const panel = createPanel();
  await panel.accept("A.png");
  const pending = panel.button("开始拆解").props.onClick();
  await panel.accept("B.png");
  panel.calls[0].resolve({ result: saved("A.png").result, archiveError: "Fixture disk failure" });
  await pending;
  await panel.flush();
  assert.equal(panel.source(), "B.png");
  assert.equal(panel.report(), undefined);
  await panel.openHistory();
  assert.match(panel.text(), /当前结果未归档，关闭应用后无法恢复/);
  panel.find(node => node.type === "button" && node.key === panel.calls[0].body.clientTaskId)[0].props.onClick();
  panel.render();
  assert.equal(panel.source(), "A.png");
  assert.equal(panel.report().summary, "Result for A.png");
  assert.equal(panel.calls.filter(call => call.route === "/api/images/decompose").length, 1);
});
