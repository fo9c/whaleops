import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mediaDirectory, managedMediaPath, detectMedia } from "../server/media-security.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6f1sAAAAASUVORK5CYII=", "base64");

test("upload and archived-media trust boundaries preserve ordinary project edits", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "whale-upload-security-"));
  process.env.YINGYAN_DATA_DIR = directory;
  process.env.YINGYAN_PROVIDER_SEED = "";
  process.env.YINGYAN_REQUIRE_APP_LICENSE = "0";
  const { handleApi, closeApiResources } = await import("../server/app.mjs");
  const store = await import("../server/store.mjs");
  const server = http.createServer(handleApi);
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    assert.equal(new URL(url).origin, base, "tests must never call a model or other external server");
    return fetchOriginal(url, options);
  };
  const deviceToken = "d".repeat(48);
  const deviceId = `device_${crypto.createHash("sha256").update(deviceToken).digest("hex").slice(0, 32)}`;
  const token = store.createAuthSession({ userId: "workspace-user", deviceId }).token;
  const headers = { origin: base, cookie: `yingyan_device=${deviceToken}`, "x-session-token": token };
  const request = (route, options = {}) => fetch(base + route, { ...options, headers: { ...headers, ...options.headers } });
  const jsonRequest = async (route, method, body) => {
    const response = await request(route, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const upload = (id, role, bytes, type = "application/octet-stream", mediaId = role === "source" ? "source" : "target-product") => request(`/api/long-video/projects/${encodeURIComponent(id)}/upload`, {
    method: "POST", headers: { "content-type": type, "x-long-video-role": role, "x-long-video-media-id": encodeURIComponent(mediaId), "x-upload-name": "client-label.bin" }, body: bytes,
  });
  const db = new DatabaseSync(store.storageInfo.databasePath || path.join(directory, "whaleops.db"));
  t.after(async () => {
    globalThis.fetch = fetchOriginal;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await closeApiResources();
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await t.test("project IDs are constrained at both API and store boundaries", async () => {
    for (const id of ["../invalid", "invalid/name", "invalid\\name", "", "x".repeat(121), 9, null]) {
      assert.equal((await jsonRequest("/api/long-video/projects", "POST", { id })).status, 400);
      assert.throws(() => store.createLongVideoProject({ id, ownerUserId: "workspace-user" }), { code: "INVALID_LONG_VIDEO_ID" });
    }
    const result = await jsonRequest("/api/long-video/projects", "POST", { id: "legacy.project_1", title: "安全兼容标识", workflowType: "one-click-remake", source: { id: "source", duration: 10, mimeType: "text/html", localFile: "untrusted.html", size: 100 }, materials: [] });
    assert.equal(result.status, 201);
    assert.equal(result.data.project.source.duration, 10);
    for (const key of ["localFile", "mimeType", "size"]) assert.equal(result.data.project.source[key], undefined);
    assert.equal(result.data.project.source.archived, false);
  });

  let archivedSource;
  let archivedMaterial;
  await t.test("real MP4 and PNG upload with server-generated names and canonical MIME", async () => {
    const video = fs.readFileSync(new URL("../public/assets/inspiration/character-swap-dance-source.mp4", import.meta.url));
    const source = await upload("legacy.project_1", "source", video, "application/octet-stream");
    assert.equal(source.status, 200, await source.clone().text());
    const sourcePayload = await source.json();
    assert.equal(sourcePayload.media.mimeType, "video/mp4");
    assert.equal(sourcePayload.media.localFile, undefined);
    archivedSource = store.getLongVideoProject("legacy.project_1", null).source;
    assert.match(archivedSource.localFile, /^media-[a-f0-9-]+\.mp4$/);
    const material = await upload("legacy.project_1", "material", png, "text/plain");
    assert.equal(material.status, 200);
    const materialPayload = await material.json();
    assert.equal(materialPayload.media.mimeType, "image/png");
    assert.equal(materialPayload.media.localFile, undefined);
    archivedMaterial = store.getLongVideoProject("legacy.project_1", null).materials[0];
    const full = await request(materialPayload.media.mediaPath);
    assert.equal(full.headers.get("content-type"), "image/png");
    assert.equal(full.headers.get("x-content-type-options"), "nosniff");
    assert.match(full.headers.get("content-security-policy"), /sandbox/);
    assert.equal(full.headers.get("content-disposition"), null);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), png);
    const partial = await request(sourcePayload.media.mediaPath, { headers: { range: "bytes=0-31" } });
    assert.equal(partial.status, 206);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), video.subarray(0, 32));
    const unsatisfiable = await request(sourcePayload.media.mediaPath, { headers: { range: "bytes=999999999-" } });
    assert.equal(unsatisfiable.status, 416);
  });

  await t.test("client metadata forgery is ignored while draft edits and archived roundtrips survive", async () => {
    const current = (await (await request("/api/long-video/projects/legacy.project_1")).json()).project;
    const saved = await jsonRequest("/api/long-video/projects/legacy.project_1", "PUT", {
      ...current, title: "编辑后的标题", prompt: "继续制作", source: { ...current.source, localFile: "other.html", mimeType: "text/html", size: 1, uploadedAt: "changed" },
      materials: [{ ...current.materials[0], localFile: "other.html", mimeType: "image/svg+xml", size: 2 }, { id: "new-draft", name: "待上传", kind: "keyframe", localFile: archivedSource.localFile, mimeType: "video/mp4", mediaPath: current.source.mediaPath }],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.project.title, "编辑后的标题");
    assert.equal(saved.data.project.prompt, "继续制作");
    const stored = store.getLongVideoProject("legacy.project_1", null);
    for (const key of ["localFile", "mimeType", "size", "uploadedAt"]) {
      assert.equal(stored.source[key], archivedSource[key]);
      assert.equal(stored.materials[0][key], archivedMaterial[key]);
      assert.equal(stored.materials[1][key], undefined);
    }
    assert.equal(stored.source.duration, 10);
    assert.equal(stored.materials[1].kind, "keyframe");
    assert.equal(stored.materials[1].mediaPath, null);
    assert.equal((await request(stored.source.mediaPath)).status, 200);
  });

  await t.test("non-media, active document formats, and wrong source types are rejected without orphan files", async () => {
    const before = fs.readdirSync(store.storageInfo.longVideoDirectory).sort();
    for (const [bytes, type, role] of [[Buffer.from("not media"), "image/png", "material"], [Buffer.from("<!doctype html><title>fixture</title>"), "text/html", "material"], [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), "image/svg+xml", "material"], [png, "video/mp4", "source"]]) {
      const response = await upload("legacy.project_1", role, bytes, type);
      assert.equal(response.status, 415);
      await response.arrayBuffer();
    }
    assert.equal((await upload("legacy.project_1", "material", png, "image/png", "invalid/id")).status, 400);
    assert.deepEqual(fs.readdirSync(store.storageInfo.longVideoDirectory).sort(), before);
  });

  await t.test("shared media detector retains existing raster, audio, and container formats", () => {
    const ftyp = brand => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(12)]);
    const fixtures = [
      [Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]), "audio/wav"],
      [Buffer.from("ID3fixture"), "audio/mpeg"], [Buffer.from([255, 241, 80, 128]), "audio/aac"],
      [Buffer.from("OggSfixture"), "audio/ogg"], [Buffer.from("fLaCfixture"), "audio/flac"], [ftyp("M4A "), "audio/mp4"],
      [ftyp("avif"), "image/avif"], [ftyp("heic"), "image/heic"], [ftyp("mif1"), "image/heif"], [ftyp("qt  "), "video/quicktime"],
      [Buffer.concat([Buffer.from([26, 69, 223, 163]), Buffer.from("webm")]), "video/webm"],
      [Buffer.concat([Buffer.from([26, 69, 223, 163]), Buffer.from("matroska")]), "video/x-matroska"],
    ];
    for (const [bytes, type] of fixtures) {
      const file = path.join(directory, "detector-fixture");
      fs.writeFileSync(file, bytes);
      const fd = fs.openSync(file, "r");
      try { assert.equal(detectMedia(fd)?.mimeType, type); }
      finally { fs.closeSync(fd); }
    }
  });

  await t.test("library uploads share content detection and still support normal image previews", async () => {
    const created = await jsonRequest("/api/materials", "POST", { title: "合法上传", kind: "image" });
    assert.equal(created.status, 201);
    const id = created.data.material.id;
    const uploaded = await request(`/api/materials/${id}/media`, { method: "PUT", headers: { "content-type": "image/png" }, body: png });
    assert.equal(uploaded.status, 200);
    const material = (await uploaded.json()).material;
    assert.equal(material.mimeType, "image/png");
    const media = await request(material.mediaPath);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), png);
    assert.equal(media.headers.get("cache-control"), "private, max-age=3600");
  });

  await t.test("existing unknown archive stays downloadable but cannot be served inline as active content", async () => {
    fs.writeFileSync(path.join(store.storageInfo.longVideoDirectory, "old-archive.html"), "<!doctype html><title>old fixture</title>");
    const now = new Date().toISOString();
    db.prepare("INSERT INTO long_video_projects (id, owner_user_id, record_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("existing-history", "workspace-user", JSON.stringify({ source: { id: "source", localFile: "old-archive.html", mimeType: "text/html" } }), now, now);
    const response = await request("/api/long-video/projects/existing-history/media/source");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/octet-stream");
    assert.match(response.headers.get("content-disposition"), /^attachment;/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    await response.text();
    const oldProject = (await (await request("/api/long-video/projects/existing-history")).json()).project;
    const edit = await jsonRequest("/api/long-video/projects/existing-history", "PUT", { ...oldProject, title: "历史记录仍可编辑" });
    assert.equal(edit.status, 200);
    assert.equal(store.getLongVideoProject("existing-history", null).source.localFile, "old-archive.html");
    assert.ok(fs.existsSync(path.join(store.storageInfo.longVideoDirectory, "old-archive.html")), "history is not deleted or rewritten");
  });

  await t.test("managed files and upload directories refuse symlink escape", async () => {
    const outside = fs.mkdtempSync(path.join(directory, "outside-"));
    fs.writeFileSync(path.join(outside, "fixture.png"), png);
    const link = path.join(store.storageInfo.longVideoDirectory, "linked.png");
    fs.symlinkSync(path.join(outside, "fixture.png"), link);
    const row = store.getLongVideoProject("existing-history", null);
    db.prepare("UPDATE long_video_projects SET record_json = ? WHERE id = ?").run(JSON.stringify({ source: { ...row.source, localFile: "linked.png" } }), "existing-history");
    assert.equal((await request("/api/long-video/projects/existing-history/media/source")).status, 404);
    const managedRoot = mediaDirectory(store.storageInfo.longVideoDirectory);
    assert.throws(() => managedMediaPath(managedRoot, "../fixture.png"), { code: "UNSAFE_MEDIA_PATH" });
    const savedDirectory = `${store.storageInfo.longVideoDirectory}-saved`;
    fs.renameSync(store.storageInfo.longVideoDirectory, savedDirectory);
    fs.symlinkSync(outside, store.storageInfo.longVideoDirectory, "dir");
    try {
      assert.throws(() => managedMediaPath(managedRoot, "new.png"), { code: "UNSAFE_MEDIA_PATH" });
      assert.equal((await upload("legacy.project_1", "material", png, "image/png")).status, 400);
      assert.deepEqual(fs.readdirSync(outside), ["fixture.png"]);
    } finally {
      fs.unlinkSync(store.storageInfo.longVideoDirectory);
      fs.renameSync(savedDirectory, store.storageInfo.longVideoDirectory);
    }
  });
});
