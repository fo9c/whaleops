import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function setCookieLines(response) {
  return typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
}

test("invalid browser sessions are cleared without blocking the login bootstrap", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-stale-session-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;

  const { handleApi, closeApiResources } = await import(`../server/app.mjs?stale-session=${Date.now()}`);
  const api = http.createServer(handleApi);
  const port = await listen(api);
  const baseUrl = `http://127.0.0.1:${port}`;

  context.after(async () => {
    await close(api);
    await closeApiResources();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
  });

  const response = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: "yingyan_session=expired-or-unknown-token" },
  });
  const payload = await response.json();
  const sessionCookie = setCookieLines(response).find((line) => line.startsWith("yingyan_session="));

  assert.equal(response.status, 200);
  assert.equal(payload.authenticated, false);
  assert.match(sessionCookie || "", /^yingyan_session=;/);
  assert.match(sessionCookie || "", /Max-Age=0/);
  assert.match(sessionCookie || "", /Expires=/);
});
