import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { runtimeEnvironment } = require("../electron/local-api.cjs");

test("packaged desktop enforces software activation and strips inherited development settings", () => {
  const keys = [
    "YINGYAN_REQUIRE_APP_LICENSE",
    "YINGYAN_API_KEY",
    "ELECTRON_RENDERER_URL",
    "NODE_OPTIONS",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    YINGYAN_REQUIRE_APP_LICENSE: "0",
    YINGYAN_API_KEY: "test-secret-must-not-be-inherited",
    ELECTRON_RENDERER_URL: "http://127.0.0.1:5174",
    NODE_OPTIONS: "--require test-hook",
  });

  try {
    const env = runtimeEnvironment({ packaged: true, dataDirectory: "/tmp/whaleops-test-data", port: 45678 });
    assert.equal(env.YINGYAN_REQUIRE_APP_LICENSE, "1");
    assert.equal(env.YINGYAN_API_KEY, undefined);
    assert.equal(env.ELECTRON_RENDERER_URL, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    assert.equal(env.YINGYAN_API_HOST, "127.0.0.1");
    assert.equal(env.YINGYAN_API_PORT, "45678");
    assert.equal(env.YINGYAN_DATA_DIR, "/tmp/whaleops-test-data");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
test('runtime filename is explicitly provided and cannot be inherited or escape its directory', () => {
  const previous = process.env.YINGYAN_DATABASE_FILENAME;
  process.env.YINGYAN_DATABASE_FILENAME = 'yingyan.db';
  try {
    assert.equal(runtimeEnvironment({packaged:true,dataDirectory:'/tmp/isolated'}).YINGYAN_DATABASE_FILENAME,'whaleops.db');
    assert.equal(runtimeEnvironment({packaged:true,dataDirectory:'/tmp/isolated',databaseName:'yingyan.db'}).YINGYAN_DATABASE_FILENAME,'yingyan.db');
    assert.throws(() => runtimeEnvironment({packaged:true,dataDirectory:'/tmp/isolated',databaseName:'../other.db'}), /不支持/);
  } finally {
    if (previous === undefined) delete process.env.YINGYAN_DATABASE_FILENAME; else process.env.YINGYAN_DATABASE_FILENAME = previous;
  }
});
