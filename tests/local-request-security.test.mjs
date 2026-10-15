import test from "node:test";
import assert from "node:assert/strict";
import { registerLocalUiOrigin, requestOriginPolicy } from "../server/request-security.mjs";

const production = { NODE_ENV: "production" };
function request(headers = {}, socket = {}) {
  return { headers: { host: "127.0.0.1:40123", ...headers }, socket: { remoteAddress: "127.0.0.1", localPort: 40123, ...socket } };
}

test("a matching malicious Host and Origin never authorizes an unconfigured domain", () => {
  for (const origin of [undefined, "http://attacker.example:40123"]) {
    const result = requestOriginPolicy(request({ host: "attacker.example:40123", ...(origin ? { origin } : {}) }), production);
    assert.equal(result.allowed, false);
  }
  assert.equal(requestOriginPolicy(request({ origin: "http://attacker.example:40123" }), production).allowed, false);
});

test("local API accepts only its actual loopback port, including Origin-free health probes", () => {
  for (const host of ["127.0.0.1:40123", "localhost:40123", "[::1]:40123"]) {
    assert.equal(requestOriginPolicy(request({ host }), production).allowed, true);
    const origin = `http://${host}`;
    assert.deepEqual(requestOriginPolicy(request({ host, origin }), production), { allowed: true, origin });
  }
  for (const host of ["127.0.0.1:40124", "localhost", "[::1]:40124"]) {
    assert.equal(requestOriginPolicy(request({ host }), production).allowed, false);
  }
  assert.equal(requestOriginPolicy(request({}, { remoteAddress: "203.0.113.4" }), production).allowed, false);
});

test("malformed authorities and opaque or non-HTTP origins are rejected before authentication", () => {
  for (const host of ["", "127.0.0.1:40123@attacker.example", "127.0.0.1:40123/path", "127.0.0.1:40123\\evil", "127.0.0.1:40123#evil", "127.0.0.1:99999"]) {
    assert.equal(requestOriginPolicy(request({ host }), production).allowed, false);
  }
  for (const origin of ["null", "file://", "https://user:password@example.com", "http://127.0.0.1:40123/", "http://127.0.0.1:40123?x=1"]) {
    assert.equal(requestOriginPolicy(request({ origin }), production).allowed, false);
  }
});

test("Electron User-Agent and opaque browser origins cannot replace the trusted native instance capability", () => {
  const native = request({ origin: "null", "user-agent": "Mozilla/5.0 Electron/44.0.0" });
  assert.equal(requestOriginPolicy(native, production).allowed, false);
  const env = { ...production, YINGYAN_ALLOW_FILE_ORIGIN: "1", YINGYAN_FILE_ORIGIN_TOKEN: "a".repeat(64) };
  assert.equal(requestOriginPolicy(native, { ...production, YINGYAN_ALLOW_FILE_ORIGIN: "1" }).allowed, false);
  assert.equal(requestOriginPolicy(native, env).allowed, false);
  assert.equal(requestOriginPolicy(request({ ...native.headers, "x-desktop-origin-token": "b".repeat(64) }), env).allowed, false);
  for (const token of ["a".repeat(63), "ü".repeat(64), [env.YINGYAN_FILE_ORIGIN_TOKEN]]) {
    assert.equal(requestOriginPolicy(request({ ...native.headers, "x-desktop-origin-token": token }), env).allowed, false);
  }
  native.headers["x-desktop-origin-token"] = env.YINGYAN_FILE_ORIGIN_TOKEN;
  assert.deepEqual(requestOriginPolicy(native, env), { allowed: true, origin: "null" });
  assert.equal(requestOriginPolicy(request(native.headers, { remoteAddress: "192.168.0.12" }), env).allowed, false);
});

test("opaque-origin preflight can return CORS metadata while subsequent requests require a capability", () => {
  const env = { ...production, YINGYAN_ALLOW_FILE_ORIGIN: "1", YINGYAN_FILE_ORIGIN_TOKEN: "b".repeat(64) };
  const preflight = { ...request({ origin: "null" }), method: "OPTIONS" };
  assert.equal(requestOriginPolicy(preflight, env).allowed, true);
  assert.equal(requestOriginPolicy({ ...preflight, method: "GET" }, env).allowed, false);
  assert.equal(requestOriginPolicy({ ...preflight, method: "POST" }, env).allowed, false);
});

test("development permits the known Vite origins through a valid local API authority", () => {
  const origin = "http://127.0.0.1:5174";
  assert.equal(requestOriginPolicy(request({ origin }), {}).allowed, true);
  assert.equal(requestOriginPolicy(request({ origin }), production).allowed, false);
  assert.equal(requestOriginPolicy(request({ origin: "http://127.0.0.1:65530" }), {}).allowed, false);
});

test("explicit exact public origins authorize server domains and cross-origin frontends", () => {
  const env = { ...production, YINGYAN_ALLOWED_ORIGINS: "https://whale.example,http://192.168.1.108:5174" };
  assert.equal(requestOriginPolicy(request({ host: "whale.example", origin: "https://whale.example" }, { remoteAddress: "203.0.113.4" }), env).allowed, true);
  assert.equal(requestOriginPolicy(request({ origin: "https://whale.example" }), env).allowed, true);
  assert.equal(requestOriginPolicy(request({ host: "attacker.example", origin: "https://whale.example" }), env).allowed, false);
  assert.equal(requestOriginPolicy(request({ host: "whale.example", origin: "https://whale.example.attacker.example" }), env).allowed, false);
  assert.equal(requestOriginPolicy(request({ origin: "https://attacker.example" }), { ...production, YINGYAN_ALLOWED_ORIGINS: "*" }).allowed, false);
});

test("trusted proxy headers still require an independently configured public authority", () => {
  const env = { ...production, YINGYAN_TRUST_PROXY: "1", YINGYAN_ALLOWED_ORIGINS: "https://whale.example" };
  const headers = { host: "api:8787", "x-forwarded-host": "whale.example", "x-forwarded-proto": "https", origin: "https://whale.example" };
  assert.equal(requestOriginPolicy(request(headers), env).allowed, true);
  assert.equal(requestOriginPolicy(request({ ...headers, "x-forwarded-host": "attacker.example", origin: "https://attacker.example" }), env).allowed, false);
  assert.equal(requestOriginPolicy(request(headers), { ...production, YINGYAN_TRUST_PROXY: "1" }).allowed, false);
  assert.equal(requestOriginPolicy(request(headers, { remoteAddress: "203.0.113.4" }), env).allowed, false);
  assert.equal(requestOriginPolicy(request(headers, { remoteAddress: "172.18.0.2" }), { ...env, YINGYAN_TRUST_PRIVATE_PROXY: "1" }).allowed, true);
});

test("trusted parent registers an exact HTTP loopback UI origin; arbitrary domains and ports stay blocked", () => {
  for (const origin of ["http://attacker.example:45000", "https://127.0.0.1:45000", "http://127.0.0.1", "http://127.0.0.1:45000/", "http://127.0.0.1:45000?x=1"]) {
    assert.equal(registerLocalUiOrigin(origin), false);
  }
  const origin = "http://127.0.0.1:45000";
  assert.equal(registerLocalUiOrigin(origin), true);
  assert.deepEqual(requestOriginPolicy(request({ origin }), production), { allowed: true, origin });
  assert.equal(requestOriginPolicy(request({ origin: "http://127.0.0.1:45001" }), production).allowed, false);
  assert.equal(requestOriginPolicy(request({ origin }, { remoteAddress: "192.168.0.12" }), production).allowed, false);
});
