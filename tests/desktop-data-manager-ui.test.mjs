import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { build, transformSync } from "esbuild";
import puppeteer from "puppeteer-core";

const source = readFileSync(new URL("../src/DesktopDataManager.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/desktop-data-manager.css", import.meta.url), "utf8");
const compiled = transformSync(source, { loader: "jsx", format: "cjs", jsx: "automatic", target: "node22" }).code;

// Exercise component actions with a small hook renderer. All disk operations are mocked.
function createPanel(storage, props = {}) {
  const slots = [];
  let cursor = 0;
  let tree;
  let pending = [];
  const slot = (init) => {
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
    useId() { return slot(() => "desktop-data-test")[1]; },
    useEffect(effect, deps) {
      const [index, previous] = slot(() => null);
      if (!previous || deps.some((value, at) => value !== previous.deps[at])) {
        pending.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: effect() }; });
      }
    },
  };
  const jsx = (type, props, key) => ({ type, props: props || {}, key });
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    window: { desktopApp: storage ? { storage } : undefined },
    require(name) {
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (name === "lucide-react") return new Proxy({}, { get: (_, key) => `icon-${String(key)}` });
      if (name === "./desktop-data-manager.css") return {};
      throw new Error(`Unexpected component dependency: ${name}`);
    },
    setInterval: () => 1,
    clearInterval: () => {},
    Intl,
  });
  const render = () => {
    cursor = 0;
    tree = module.exports.DesktopDataManager(props);
    const effects = pending;
    pending = [];
    effects.forEach(effect => effect());
    return tree;
  };
  const walk = (node, predicate, found = []) => {
    if (Array.isArray(node)) node.forEach(child => walk(child, predicate, found));
    else if (node && typeof node === "object") {
      if (predicate(node)) found.push(node);
      walk(typeof node.type === "function" ? node.type(node.props) : node.props?.children, predicate, found);
    }
    return found;
  };
  const text = (node) => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text(typeof node.type === "function" ? node.type(node.props) : node.props?.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
  const flush = async () => { for (let count = 0; count < 6; count++) await Promise.resolve(); render(); };
  render();
  return {
    render,
    flush,
    text: () => text(tree),
    find: predicate => walk(tree, predicate),
    button(label) {
      const button = walk(tree, node => node.type === "button" && text(node) === label)[0];
      assert.ok(button, `Button not found: ${label}`);
      return button;
    },
    unmount() { slots.forEach(item => item?.cleanup?.()); },
  };
}

const candidate = {
  id: "known-old-workspace",
  directory: "/isolated-fixture/历史工作台/一个完整且不会截断的目录路径",
  databaseName: "yingyan.db",
  byteSize: 14892,
  label: "旧版工作台",
};
const snapshot = (overrides = {}) => ({
  canManage: true,
  status: "needs-selection",
  dataDirectory: "/isolated-fixture/current",
  targetDirectory: "/isolated-fixture/whaleops",
  databaseName: "whaleops.db",
  candidates: [candidate],
  issues: [],
  running: false,
  progress: "",
  error: "",
  canApply: true,
  ...overrides,
});

test("opening or closing the optional panel only reads desktop storage information", async () => {
  const calls = [];
  let closed = 0;
  const panel = createPanel({
    getInfo: async () => { calls.push("getInfo"); return snapshot(); },
    apply: async () => { calls.push("apply"); },
    confirm: async () => { calls.push("confirm"); },
  }, { onClose: () => { closed++; } });
  await panel.flush();
  panel.button("返回").props.onClick();
  assert.deepEqual(calls, ["getInfo"]);
  assert.equal(closed, 1);
  assert.ok(panel.text().includes(candidate.directory));
  assert.match(panel.text(), /迁移可稍后处理/);
  assert.doesNotMatch(source, /apiRequest|fetch\(|localStorage|window\.confirm|window\.alert/);
});

test("using old data needs explicit confirmation and submits only its known id", async () => {
  const calls = [];
  const changed = [];
  const panel = createPanel({
    getInfo: async () => snapshot(),
    apply: async payload => { calls.push(payload); return snapshot({ status: "ready", dataDirectory: candidate.directory }); },
  }, { onChanged: value => changed.push(value) });
  await panel.flush();
  panel.button("使用这份数据（不迁移）").props.onClick();
  panel.render();
  assert.equal(calls.length, 0);
  assert.match(panel.text(), /原目录与原数据库文件名/);
  await panel.button("确认使用").props.onClick();
  await panel.flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { id: candidate.id, action: "use" });
  assert.equal(changed[0].dataDirectory, candidate.directory);
});

test("migration confirms source, destination and backup preservation before applying", async () => {
  const calls = [];
  const panel = createPanel({ getInfo: async () => snapshot(), apply: async payload => { calls.push(payload); return snapshot({ status: "ready" }); } });
  await panel.flush();
  panel.button("备份并迁移到默认目录").props.onClick();
  panel.render();
  assert.equal(calls.length, 0);
  assert.match(panel.text(), /原目录与备份会保留/);
  assert.ok(panel.text().includes(candidate.directory));
  assert.ok(panel.text().includes("/isolated-fixture/whaleops"));
  await panel.button("确认备份并迁移").props.onClick();
  await panel.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { id: candidate.id, action: "migrate" });
});

test("multiple data directories remain unselected and unavailable candidates cannot apply", async () => {
  const panel = createPanel({ getInfo: async () => snapshot({ candidates: [candidate, { ...candidate, id: "other", directory: "/isolated-fixture/other" }] }) });
  await panel.flush();
  assert.ok(panel.find(node => node.type === "input").every(node => node.props.checked === false));
  assert.equal(panel.button("使用这份数据（不迁移）").props.disabled, true);
  assert.match(panel.text(), /请先选择要使用的一份/);
  panel.find(node => node.type === "input")[1].props.onChange();
  panel.render();
  assert.equal(panel.button("使用这份数据（不迁移）").props.disabled, false);

  const invalid = createPanel({ getInfo: async () => snapshot({ candidates: [{ ...candidate, problem: "数据库校验失败" }] }) });
  await invalid.flush();
  invalid.find(node => node.type === "input")[0].props.onChange();
  invalid.render();
  assert.equal(invalid.button("使用这份数据（不迁移）").props.disabled, true);
  assert.equal(invalid.button("备份并迁移到默认目录").props.disabled, true);
});

test("cancelled native folder selection keeps the current directory without creating data", async () => {
  const calls = [];
  const panel = createPanel({
    getInfo: async () => snapshot(),
    choose: async () => ({ cancelled: true }),
    apply: async payload => calls.push(payload),
  });
  await panel.flush();
  await panel.button("选择数据文件夹").props.onClick();
  await panel.flush();
  assert.equal(calls.length, 0);
  assert.ok(panel.text().includes("/isolated-fixture/current"));
  assert.ok(panel.find(node => node.type === "input")[0].props.checked);
});

test("a legacy database in the default folder still offers migration, while a current database does not", async () => {
  for (const databaseName of ["yingyan.db", "whaleops.db"]) {
    const panel = createPanel({ getInfo: async () => snapshot({ candidates: [{ ...candidate, directory: "/isolated-fixture/whaleops", databaseName }] }) });
    await panel.flush();
    assert.equal(panel.button("备份并迁移到默认目录").props.disabled, databaseName === "whaleops.db");
    assert.equal(/无需迁移/.test(panel.text()), databaseName === "whaleops.db");
  }
});

test("running service offers confirmed maintenance restart while keeping folder inspection available", async () => {
  let restarts = 0;
  const panel = createPanel({ getInfo: async () => snapshot({ running: true, canApply: false }), prepareMaintenance: async () => { restarts++; } });
  await panel.flush();
  assert.equal(panel.find(node => node.type === "button" && /使用这份数据|备份并迁移/.test(String(node.props.children))).length, 0);
  assert.equal(panel.button("选择数据文件夹").props.disabled, false);
  panel.button("重启后管理数据").props.onClick();
  panel.render();
  assert.equal(restarts, 0);
  assert.match(panel.text(), /请先保存正在编辑的内容/);
  assert.match(panel.text(), /此次重启不会迁移数据/);
  await panel.button("确认重启").props.onClick();
  await panel.flush();
  assert.equal(restarts, 1);
});

test("new workspace creation is offered only for a confirmed empty target and needs confirmation", async () => {
  const calls = [];
  const panel = createPanel({ getInfo: async () => snapshot({ status: "new", candidates: [] }), apply: async payload => { calls.push(payload); return snapshot({ status: "ready" }); } });
  await panel.flush();
  panel.button("创建新工作台").props.onClick();
  panel.render();
  assert.equal(calls.length, 0);
  panel.button("取消").props.onClick();
  panel.render();
  assert.equal(calls.length, 0);
  panel.button("创建新工作台").props.onClick();
  panel.render();
  await panel.button("确认创建").props.onClick();
  await panel.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { action: "create" });
});

test("closing during an operation keeps it in flight, prevents duplicate requests and reports completion", async () => {
  let complete;
  let calls = 0;
  let changed = 0;
  const panel = createPanel({
    getInfo: async () => snapshot(),
    apply: () => { calls++; return new Promise(resolve => { complete = resolve; }); },
  }, { onClose: () => panel.unmount(), onChanged: () => { changed++; } });
  await panel.flush();
  panel.button("使用这份数据（不迁移）").props.onClick();
  panel.render();
  const confirm = panel.button("确认使用");
  const applying = confirm.props.onClick();
  await confirm.props.onClick();
  panel.render();
  assert.equal(calls, 1);
  assert.equal(panel.button("返回").props.disabled, undefined);
  assert.match(panel.text(), /关闭面板不会中断/);
  panel.button("返回").props.onClick();
  complete(snapshot({ status: "ready" }));
  await applying;
  assert.equal(changed, 1);
});

test("rescan accepts an error snapshot so its updated candidate problems remain inspectable", async () => {
  const panel = createPanel({
    getInfo: async () => snapshot(),
    rescan: async () => snapshot({ canApply: false, error: "目标已存在数据", candidates: [{ ...candidate, problem: "需要核对历史数据库" }] }),
  });
  await panel.flush();
  await panel.button("重新扫描").props.onClick();
  await panel.flush();
  assert.match(panel.text(), /目标已存在数据/);
  assert.match(panel.text(), /需要核对历史数据库/);
  assert.equal(panel.button("使用这份数据（不迁移）").props.disabled, true);
});

test("errors stay inline, live announcements and full path wrapping preserve accessibility", async () => {
  const panel = createPanel({ getInfo: async () => snapshot(), apply: async () => { throw new Error("目标目录已有数据"); } });
  await panel.flush();
  panel.button("备份并迁移到默认目录").props.onClick();
  panel.render();
  await panel.button("确认备份并迁移").props.onClick();
  await panel.flush();
  assert.match(panel.text(), /目标目录已有数据/);
  assert.match(panel.text(), /重新扫描后再试/);
  assert.ok(panel.find(node => node.props["aria-live"] === "polite").length);
  assert.ok(panel.find(node => node.type === "input").every(node => node.props.type === "radio" && node.props.name));
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(css, /transition:\s*all|text-overflow:\s*ellipsis/);
});

test("a browser without the desktop bridge gets a readable optional panel", async () => {
  const panel = createPanel(null, { onClose() {} });
  await panel.flush();
  assert.match(panel.text(), /仅在桌面程序中可用/);
  assert.equal(panel.button("返回").props.disabled, undefined);
});

const executablePath = [process.env.JINGYU_TEST_BROWSER,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/chromium",
].filter(Boolean).find(candidate => existsSync(candidate));

test("rendered panel keeps complete paths, keyboard selection and confirmation usable in narrow windows", { skip: !executablePath, timeout: 30000 }, async () => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "whaleops-data-ui-"));
  const root = fileURLToPath(new URL("../", import.meta.url));
  let browser;
  try {
    const fixture = snapshot({ candidates: [candidate, { ...candidate, id: "second", directory: "/isolated-fixture/另一份历史数据", label: "另一份工作台" }] });
    const bundle = await build({
      stdin: { resolveDir: root, loader: "jsx", contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { DesktopDataManager } from "./src/DesktopDataManager.jsx";
        import "./src/styles.css";
        window.fixtureCalls = [];
        window.fixtureInfo = ${JSON.stringify(fixture)};
        window.desktopApp = { storage: {
          getInfo: async () => window.fixtureInfo,
          choose: async () => ({ cancelled: true }),
          rescan: async () => window.fixtureInfo,
          open: async (value) => { window.fixtureCalls.push({ method: "open", value }); },
          apply: async (value) => { window.fixtureCalls.push({ method: "apply", value }); return window.fixtureInfo; },
          prepareMaintenance: async () => { window.fixtureCalls.push({ method: "prepareMaintenance" }); },
        }};
        createRoot(document.getElementById("root")).render(<DesktopDataManager onClose={() => {}}/>);
      ` },
      bundle: true,
      write: false,
      outdir: scratch,
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: path.join(scratch, "browser"), args: ["--no-sandbox", "--disable-background-networking", "--disable-component-update"] });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width: 1200, height: 900 });
    await page.setContent('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><main id="root" style="width:min(760px,calc(100% - 32px));margin:24px auto;padding:22px;background:#fff;border:1px solid #e0e6ef;border-radius:14px"></main></body></html>');
    for (const output of bundle.outputFiles.filter(file => file.path.endsWith(".css"))) await page.addStyleTag({ content: output.text });
    await page.addStyleTag({ content: "html,body,#root{height:auto;min-width:0;overflow:visible}" });
    for (const output of bundle.outputFiles.filter(file => file.path.endsWith(".js"))) await page.addScriptTag({ content: output.text });
    await page.waitForSelector('.desktop-data-candidate input[type="radio"]');
    const radio = await page.$('.desktop-data-candidate input[type="radio"]');
    await radio.focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.$eval('.desktop-data-candidate.is-selected b', node => node.textContent), "另一份工作台");
    const migrate = await page.$('.desktop-data-actions .desktop-data-primary');
    await migrate.click();
    await page.waitForSelector('.desktop-data-confirmation');
    assert.equal(await page.evaluate(() => window.fixtureCalls.length), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "H3");
    for (const width of [1200, 430, 320]) {
      await page.setViewport({ width, height: 1000 });
      const layout = await page.evaluate(() => ({
        documentFits: document.documentElement.scrollWidth <= innerWidth,
        fullPaths: Array.from(document.querySelectorAll('.desktop-data-candidate code')).map(node => node.textContent),
        buttonsFit: Array.from(document.querySelectorAll('.desktop-data-manager button')).every(node => node.scrollWidth <= node.clientWidth + 1),
        focusedVisible: document.activeElement?.getBoundingClientRect().right <= innerWidth,
      }));
      assert.equal(layout.documentFits, true, `horizontal overflow at ${width}px`);
      assert.equal(layout.buttonsFit, true, `button label clipped at ${width}px`);
      assert.equal(layout.focusedVisible, true);
      assert.ok(layout.fullPaths.includes(candidate.directory));
      if (process.env.JINGYU_TEST_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.JINGYU_TEST_ARTIFACT_DIR, `desktop-data-manager-${width}.png`), fullPage: true });
    }
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    assert.ok(await page.$eval('.desktop-data-manager button', node => getComputedStyle(node).transitionDuration.split(",").every(value => parseFloat(value) <= .001)));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
