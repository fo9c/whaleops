import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { formatMessageRecordTime } from "../src/text-message-time.mjs";

const archivedAt = "2026-09-30T07:26:04.091Z";
const workspaceSource = readFileSync(new URL("../src/TextWorkspace.jsx", import.meta.url), "utf8");
const formatterSource = readFileSync(new URL("../src/text-message-time.mjs", import.meta.url), "utf8");
const messageStyles = readFileSync(new URL("../src/text-tool.css", import.meta.url), "utf8");

function expectedTime(value, timeZone) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(value));
}

test("archived text-message timestamps show the saved instant in UTC", () => {
  const result = formatMessageRecordTime({ createdAt: archivedAt }, { timeZone: "UTC" });
  assert.equal(result.text, expectedTime(archivedAt, "UTC"));
  assert.match(result.text, /07:26/);
  assert.equal(result.dateTime, archivedAt);
  assert.match(result.title, /归档/);
  assert.match(result.title, /UTC/);
});

test("archived text-message timestamps convert to Los Angeles without inventing a new instant", () => {
  const result = formatMessageRecordTime({ createdAt: archivedAt }, { timeZone: "America/Los_Angeles" });
  assert.equal(result.text, expectedTime(archivedAt, "America/Los_Angeles"));
  assert.match(result.text, /00:26/);
  assert.equal(result.dateTime, archivedAt);
  assert.match(result.title, /归档/);
  assert.match(result.title, /America\/Los_Angeles/);
});

test("valid createdAt overrides legacy message.time and exposes canonical ISO datetime", () => {
  const result = formatMessageRecordTime({
    createdAt: "2026-09-30T15:26:04.091+08:00",
    time: "旧版时间 · 不应显示",
  }, { timeZone: "UTC" });
  assert.equal(result.text, expectedTime(archivedAt, "UTC"));
  assert.equal(result.dateTime, archivedAt);
  assert.doesNotMatch(result.text, /旧版时间/);
});

test("missing, empty or invalid createdAt falls back to a nonempty legacy time", () => {
  for (const createdAt of [undefined, null, "", "   ", "not-a-date", "2026-99-99T99:99:99Z"]) {
    const result = formatMessageRecordTime({ createdAt, time: "  昨天 13:20  " }, { timeZone: "UTC" });
    assert.equal(result.text, "昨天 13:20", `createdAt: ${String(createdAt)}`);
    assert.equal(result.dateTime, null);
    assert.equal(typeof result.title, "string");
  }
});

test("records without a saved or legacy time say time was not recorded", () => {
  for (const message of [
    {},
    { createdAt: undefined },
    { createdAt: null, time: null },
    { createdAt: "", time: "" },
    { createdAt: "   ", time: "   " },
    { createdAt: "not-a-date" },
  ]) {
    const result = formatMessageRecordTime(message, { timeZone: "UTC" });
    assert.equal(result.text, "时间未记录");
    assert.equal(result.dateTime, null);
    assert.equal(typeof result.title, "string");
  }
  assert.doesNotMatch(formatterSource, /Date\.now\s*\(/);
  assert.doesNotMatch(formatterSource, /new\s+Date\s*\(\s*\)/);
});

test("formatting frozen archived and legacy messages does not mutate either record", () => {
  for (const original of [
    { createdAt: archivedAt, time: "原始旧时间", content: "原始消息" },
    { createdAt: "invalid", time: "  原始旧时间  ", content: "原始消息" },
  ]) {
    const snapshot = { ...original };
    const message = Object.freeze(original);
    assert.doesNotThrow(() => formatMessageRecordTime(message, { timeZone: "UTC" }));
    assert.deepEqual(message, snapshot);
    assert.ok(Object.isFrozen(message));
  }
});

test("TextWorkspace renders the formatter result in a semantic time element", () => {
  assert.ok(/import\s*\{\s*formatMessageRecordTime\s*\}\s*from\s*["']\.\/text-message-time\.mjs["']/.test(workspaceSource), "TextWorkspace must import the saved-time formatter");
  const binding = workspaceSource.match(/const\s+([\w$]+)\s*=\s*formatMessageRecordTime\(message\)/)?.[1];
  assert.ok(binding, "Message must format the original archived message");
  assert.ok(new RegExp(`<time\\b[^>]*\\bdateTime=\\{${binding}\\.dateTime\\}[^>]*>\\{${binding}\\.text\\}</time>`).test(workspaceSource), "The time element must use the formatter's canonical datetime and text");
  assert.ok(new RegExp(`<(?:small|time)\\b[^>]*\\btitle=\\{${binding}\\.title\\}`).test(workspaceSource), "The timestamp or its immediate label must expose the formatter's title");
  assert.ok(!/message\.time\s*\|\|\s*["']刚刚["']/.test(workspaceSource), "Missing timestamps must not be relabeled as just now");
});

test("message names and timestamps share a text baseline without changing header spacing", () => {
  const headers = [...messageStyles.matchAll(/\.text-message\s*>\s*div\s*>\s*header\s*\{([^}]*)\}/g)].map((match) => match[1]);
  assert.ok(headers.length > 0, "Message header styles must exist");
  assert.match(headers[0], /display:\s*flex/);
  assert.match(headers[0], /align-items:\s*baseline/);
  assert.match(headers[0], /height:\s*27px/);
  assert.match(headers[0], /gap:\s*8px/);
  for (const header of headers) {
    const alignment = header.match(/align-items:\s*([^;]+)/)?.[1]?.trim();
    if (alignment) assert.equal(alignment, "baseline", "Later message styles must not restore top alignment");
  }
});
