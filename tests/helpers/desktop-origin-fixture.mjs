import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";

const fixtureToken = "d".repeat(64);
export const DESKTOP_ORIGIN_HEADERS = Object.freeze({ origin: "null", "x-desktop-origin-token": fixtureToken });

// Test-only equivalent of the trusted Electron main process's header injection.
// Refuse to configure it for a workspace or customer's persistent database.
export function enableDesktopOriginFixture(context) {
  const dataDirectory = process.env.YINGYAN_DATA_DIR;
  const relative = dataDirectory && path.relative(os.tmpdir(), path.resolve(dataDirectory));
  assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative), "desktop API fixtures require an isolated temporary data directory");
  const previous = [process.env.YINGYAN_ALLOW_FILE_ORIGIN, process.env.YINGYAN_FILE_ORIGIN_TOKEN];
  process.env.YINGYAN_ALLOW_FILE_ORIGIN = "1";
  process.env.YINGYAN_FILE_ORIGIN_TOKEN = fixtureToken;
  context.after(() => {
    for (const [index, key] of ["YINGYAN_ALLOW_FILE_ORIGIN", "YINGYAN_FILE_ORIGIN_TOKEN"].entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  });
}
