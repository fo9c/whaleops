import assert from "node:assert/strict";
import test from "node:test";

test("desktop requests use the random API URL returned by the readiness handshake", async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.window = {
    location: { protocol: "file:" },
    // Simulate a contextBridge whose exposed apiBaseUrl is still the initial
    // empty value after IPC; waitForApi still returns the actual random port.
    desktopApp: {
      apiBaseUrl: "",
      waitForApi: async () => "http://127.0.0.1:49123",
    },
  };
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    return new Response(JSON.stringify({ hasApiKey: false }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const api = await import(`../src/api.js?desktop-api-readiness=${Date.now()}`);
    const result = await api.apiRequest("/api/bootstrap/provider");
    assert.deepEqual(result, { hasApiKey: false });
    assert.deepEqual(requestedUrls, ["http://127.0.0.1:49123/api/bootstrap/provider"]);
    assert.equal(api.apiUrl("/api/health"), "http://127.0.0.1:49123/api/health");
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});
