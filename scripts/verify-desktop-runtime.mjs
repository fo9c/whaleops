import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import electronExecutable from "electron";

// Exercise the shipped JavaScript with the host Electron's bundled Node.
// This deliberately does not claim to execute a Windows EXE on macOS.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const argumentsList = process.argv.slice(2);
let resourcesDirectory = null;
for (let index = 0; index < argumentsList.length; index += 1) {
  if (argumentsList[index] === "--resources" && argumentsList[index + 1]) {
    resourcesDirectory = path.resolve(argumentsList[++index]);
  } else {
    throw new Error("Usage: node scripts/verify-desktop-runtime.mjs [--resources /path/to/packaged/resources]");
  }
}

function check(condition, message) {
  // Never include API response objects: they may contain session tokens.
  if (!condition) throw new Error(message);
}

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jingyu-desktop-runtime-check-"));
const isolatedRuntime = path.join(fixtureRoot, "runtime");
const isolatedApplication = path.join(fixtureRoot, "app");
const dataDirectory = path.join(fixtureRoot, "data");
let runningApi = null;
let passed = false;

function headersFor(identity, token = "") {
  return {
    Origin: "null",
    "User-Agent": "JingyuDesktopRuntimeCheck Electron/44.0.0",
    "X-Device-ID": `desktop-runtime-check-${identity}`,
    "X-Auth-Transport": "header",
    ...(token ? { "X-Session-Token": token } : {}),
  };
}

async function request(route, {
  identity = "anonymous", token = "", method = "GET", body, binaryBody,
  status = 200, origin = "null", extraHeaders = {}, responseType = "json",
} = {}) {
  check(route.startsWith("/api/"), "Verifier requests must target the isolated API");
  const headers = headersFor(identity, token);
  if (origin === null) delete headers.Origin;
  else headers.Origin = origin;
  const response = await fetch(`${runningApi.url}${route}`, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...extraHeaders,
    },
    ...(binaryBody === undefined ? (body === undefined ? {} : { body: JSON.stringify(body) }) : { body: binaryBody }),
  });
  check(response.status === status, `${method} ${route}: expected HTTP ${status}, received ${response.status}`);
  return responseType === "bytes" ? Buffer.from(await response.arrayBuffer()) : response.json();
}

async function login(identity, options = {}) {
  const result = await request("/api/auth/login", {
    ...options,
    identity,
    method: "POST",
    body: { password: "jingyu123", ...(identity === "admin" ? { admin: true } : {}) },
  });
  check(result.authenticated === true && typeof result.sessionToken === "string" && result.sessionToken.length > 10,
    `${identity} login did not issue a desktop session`);
  check(identity === "admin" ? result.user?.role === "admin" : result.user?.id === "workspace-user",
    `${identity} login returned an unexpected identity`);
  return result.sessionToken;
}

async function stopAndVerify() {
  const api = runningApi;
  if (!api) return;
  // stop() resolves on process exit. Waiting for ChildProcess "close" can
  // remain unsettled when an Electron IPC/stdio stream outlives that event.
  await api.stop();
  if (api.child.exitCode === null && api.child.signalCode === null) {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        api.child.kill("SIGKILL");
        reject(new Error("Bundled API did not exit after its desktop IPC parent disconnected"));
      }, 2000);
      api.child.once("exit", () => { clearTimeout(timeout); resolve(); });
    });
  }
  runningApi = null;
  // Do not reuse fetch's pooled connection after shutting the server down.
  // Its timeout may be unref'ed, allowing Node to exit with an unsettled await.
  const address = new URL(api.url);
  const reachable = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: address.hostname, port: Number(address.port) });
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error("Could not determine whether the bundled API port closed"));
    }, 1500);
    const finish = (connected) => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(connected);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", (error) => {
      if (error.code === "ECONNREFUSED") finish(false);
      else {
        clearTimeout(timeout);
        socket.destroy();
        reject(new Error(`Could not verify closed API port: ${error.code || "socket error"}`));
      }
    });
  });
  check(!reachable, "Bundled API remained reachable after shutdown");
}

try {
  check(!fixtureRoot.startsWith(`${projectRoot}${path.sep}`), "Runtime check must run outside the repository");
  const stageRoot = path.join(projectRoot, "release", "desktop-stage");
  const sourceRuntime = path.join(resourcesDirectory || stageRoot, "runtime");
  check(await exists(path.join(sourceRuntime, "server", "index.mjs")), "Desktop runtime is missing; build the desktop stage first");
  await fs.cp(sourceRuntime, isolatedRuntime, { recursive: true, dereference: true });
  if (resourcesDirectory && await exists(path.join(resourcesDirectory, "app.asar"))) {
    const asar = require("@electron/asar");
    asar.extractAll(path.join(resourcesDirectory, "app.asar"), isolatedApplication);
  } else {
    const sourceApplication = path.join(resourcesDirectory || stageRoot, "app");
    check(await exists(path.join(sourceApplication, "electron", "local-api.cjs")), "Desktop API launcher is missing; regenerate the desktop stage");
    await fs.cp(sourceApplication, isolatedApplication, { recursive: true, dereference: true });
  }
  const launcherPath = path.join(isolatedApplication, "electron", "local-api.cjs");
  check(await exists(launcherPath), "Packaged application does not contain its local API launcher");
  const { launchLocalApi } = require(launcherPath);
  const start = async () => {
    runningApi = await launchLocalApi({
      executable: electronExecutable,
      serverPath: path.join(isolatedRuntime, "server", "index.mjs"),
      dataDirectory,
      packaged: true,
      port: 0,
    });
    const address = new URL(runningApi.url);
    check(address.hostname === "127.0.0.1" && Number(address.port) > 0, "Desktop API did not use an assigned loopback port");
  };
  await start();
  check((await request("/api/health")).ok === true, "Health check failed");
  check((await request("/api/auth/session")).authenticated === false, "Fresh runtime unexpectedly has an authenticated session");
  await request("/api/auth/local-admin-shortcut", { method: "POST", body: {}, status: 403 });
  // A same-origin loopback request would be eligible in development, so this
  // verifies the production guard itself rather than just CORS/file-origin.
  await request("/api/auth/local-admin-shortcut", { method: "POST", body: {}, status: 403, origin: runningApi.url });

  const memberToken = await login("member");
  const member = { identity: "member", token: memberToken };
  check((await request("/api/auth/session", member)).authenticated === true, "Desktop header session was not accepted");
  // Chromium's file:// fetch can omit Origin entirely. Test this independently
  // from the explicit literal "null" Origin to catch real desktop login loops.
  const fileToken = await login("file", { origin: null });
  const fileClient = { identity: "file", token: fileToken, origin: null };
  check((await request("/api/auth/session", fileClient)).authenticated === true, "Origin-less desktop header session was not accepted");
  check(Array.isArray((await request("/api/assets", fileClient)).assets), "Origin-less desktop session could not read assets");
  for (const [route, field] of [
    ["/api/assets", "assets"],
    ["/api/conversations", "conversations"],
    ["/api/image-runs", "runs"],
    ["/api/video-runs", "runs"],
    ["/api/audio-transcription-runs", "runs"],
    ["/api/collector/records", "records"],
    ["/api/video-breakdown/records", "records"],
  ]) {
    const result = await request(route, member);
    check(Array.isArray(result[field]) && result[field].length === 0, `${route} was not an empty, usable history in the clean runtime`);
  }
  // Small, valid PNG tests local media persistence without calling any model.
  const samplePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN2kAAAAASUVORK5CYII=", "base64");
  const materialDraft = await request("/api/materials", {
    ...fileClient,
    method: "POST",
    status: 201,
    body: { kind: "image", title: "Desktop runtime verification image", originalName: "runtime-check.png" },
  });
  check(typeof materialDraft.material?.id === "string", "Local material creation did not return a record");
  const materialId = materialDraft.material.id;
  const mediaRoute = `/api/materials/${encodeURIComponent(materialId)}/media`;
  const uploaded = await request(mediaRoute, {
    ...fileClient,
    method: "PUT",
    binaryBody: samplePng,
    extraHeaders: { "Content-Type": "image/png", "X-Upload-Name": "runtime-check.png", "X-Upload-Size": String(samplePng.length) },
  });
  check(uploaded.material?.byteSize === samplePng.length && uploaded.material?.isLocal === true,
    "Material upload did not report the persisted local file");
  check((await request(mediaRoute, { ...fileClient, responseType: "bytes" })).equals(samplePng), "Stored media bytes did not match the upload");
  await request("/api/admin/users", { ...member, status: 403 });
  const provider = await request("/api/settings/provider", member);
  check(provider.hasApiKey === false, "Clean desktop runtime unexpectedly contains a provider API key");
  const marker = `desktop-runtime-check-${randomUUID()}`;
  const providerUpdate = {
    name: marker,
    // Config persistence only: no provider test/model/generation request is made.
    baseUrl: "https://127.0.0.1:1/desktop-runtime-check",
    workspaceId: "",
    defaultModel: "desktop-runtime-check",
  };
  await request("/api/settings/provider", { ...member, method: "PUT", body: providerUpdate, status: 403 });
  const adminToken = await login("admin");
  const admin = { identity: "admin", token: adminToken };
  const saved = await request("/api/settings/provider", { ...admin, method: "PUT", body: providerUpdate });
  check(saved.name === marker && saved.hasApiKey === false, "Provider configuration did not persist without a key");
  const authenticatedHealth = await request("/api/health", admin);
  check(path.resolve(authenticatedHealth.database || "") === path.join(dataDirectory, "yingyan.db"),
    "Runtime wrote its database outside the isolated fixture");
  check((await fs.stat(path.join(dataDirectory, "yingyan.db"))).size > 0, "Runtime did not create its SQLite database");
  await stopAndVerify();

  await start();
  const restoredSession = await request("/api/auth/session", admin);
  check(restoredSession.authenticated === true && restoredSession.user?.role === "admin", "Saved desktop session did not survive restart");
  const restoredProvider = await request("/api/settings/provider", admin);
  check(restoredProvider.name === marker && restoredProvider.baseUrl === providerUpdate.baseUrl && restoredProvider.hasApiKey === false,
    "Local configuration did not survive runtime restart");
  check(Array.isArray((await request("/api/assets", member)).assets), "Workspace session/database could not be read after restart");
  check((await request("/api/auth/session", fileClient)).authenticated === true, "Origin-less desktop session did not survive restart");
  const restoredMaterials = await request("/api/materials", fileClient);
  check(restoredMaterials.materials?.length === 1 && restoredMaterials.materials[0].id === materialId,
    "Local material record did not survive restart");
  check((await request(mediaRoute, { ...fileClient, responseType: "bytes" })).equals(samplePng), "Local media file did not survive restart");
  await stopAndVerify();
  passed = true;
  process.stdout.write("DESKTOP_RUNTIME_OK: isolated payload startup, loopback port, desktop login with null/absent Origin, empty histories, permissions, SQLite/config/session/media persistence, and IPC shutdown passed.\n");
  process.stdout.write(`Verified with host Electron on ${process.platform}/${process.arch}; Windows EXE and bundled Windows browser execution are not covered. No paid or external provider calls were made.\n`);
} catch (error) {
  // API bodies, tokens and passwords are intentionally never logged here.
  process.stderr.write(`DESKTOP_RUNTIME_FAILED: ${error.message}\nDiagnostics retained: ${fixtureRoot}\n`);
  process.exitCode = 1;
} finally {
  if (runningApi) {
    try { await stopAndVerify(); } catch (error) {
      process.stderr.write(`Runtime cleanup failed: ${error.message}\n`);
      process.exitCode = 1;
      passed = false;
    }
  }
  if (passed) await fs.rm(fixtureRoot, { recursive: true, force: true });
}
