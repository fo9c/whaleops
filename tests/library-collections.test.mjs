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

async function createIdentity(baseUrl, name, deviceId) {
  const deviceHeaders = {
    origin: "null",
    "user-agent": "Mozilla/5.0 Electron/44.0.0",
    "x-auth-transport": "header",
    "x-device-id": deviceId,
  };
  const identityResponse = await fetch(`${baseUrl}/api/auth/users`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ name }),
  });
  assert.equal(identityResponse.status, 201);
  const user = (await identityResponse.json()).user;
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...deviceHeaders },
    body: JSON.stringify({ userId: user.id }),
  });
  assert.equal(loginResponse.status, 200);
  const { sessionToken } = await loginResponse.json();
  assert.ok(sessionToken);
  return {
    user,
    headers: { ...deviceHeaders, "x-session-token": sessionToken },
  };
}

async function jsonRequest(baseUrl, route, headers, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

test("asset filters and owned material and character libraries preserve independent local media", async (context) => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "yingyan-library-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  const originalConsoleError = console.error;
  const errorLogs = [];
  console.error = (...parts) => errorLogs.push(parts.map(String).join(" "));

  const { handleApi } = await import(`../server/app.mjs?library-test=${Date.now()}`);
  const {
    listAssetsBySource,
    listAuditEvents,
    saveImageRun,
    storageInfo,
  } = await import("../server/store.mjs");
  const api = http.createServer(handleApi);
  const apiPort = await listen(api);
  const baseUrl = `http://127.0.0.1:${apiPort}`;
  context.after(async () => {
    console.error = originalConsoleError;
    await close(api);
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const alice = await createIdentity(baseUrl, "Library Alice", "library-alice-device");
  const bob = await createIdentity(baseUrl, "Library Bob", "library-bob-device");
  const charlie = await createIdentity(baseUrl, "Library Charlie", "library-charlie-device");
  assert.equal(alice.user.role, "admin");
  assert.equal(bob.user.role, "member");
  assert.equal(charlie.user.role, "member");

  const generatedBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("generated-library-fixture"),
  ]);
  const run = saveImageRun({
    prompt: "needle campaign image",
    model: "library-test-model",
    mode: "generation",
    protocol: "openai-compatible",
    parameters: { size: "1024x1024" },
    resultImages: [`data:image/png;base64,${generatedBytes.toString("base64")}`],
    ownerUserId: alice.user.id,
  });
  const asset = listAssetsBySource("image", run.id)[0];
  assert.ok(asset);

  const matchingAssets = await jsonRequest(
    baseUrl,
    `/api/assets?kind=image&q=needle&createdFrom=${encodeURIComponent("2020-01-01")}&createdTo=${encodeURIComponent("2099-12-31")}`,
    alice.headers,
  );
  assert.equal(matchingAssets.response.status, 200);
  assert.deepEqual(matchingAssets.payload.assets.map((item) => item.id), [asset.id]);
  const excludedAssets = await jsonRequest(
    baseUrl,
    `/api/assets?q=needle&createdTo=${encodeURIComponent("2020-01-01")}`,
    alice.headers,
  );
  assert.equal(excludedAssets.response.status, 200);
  assert.equal(excludedAssets.payload.assets.length, 0);

  const firstPromotion = await jsonRequest(baseUrl, "/api/materials/from-asset", alice.headers, {
    method: "POST",
    body: { assetId: asset.id, title: "Campaign master", tags: ["campaign", "hero"] },
  });
  assert.equal(firstPromotion.response.status, 201);
  assert.equal(firstPromotion.payload.created, true);
  assert.equal(firstPromotion.payload.material.sourceType, "generated");
  assert.equal(firstPromotion.payload.material.isLocal, true);
  assert.equal("localFile" in firstPromotion.payload.material, false);
  const promotedMaterialId = firstPromotion.payload.material.id;

  const repeatedPromotion = await jsonRequest(baseUrl, "/api/materials/from-asset", alice.headers, {
    method: "POST",
    body: { assetId: asset.id },
  });
  assert.equal(repeatedPromotion.response.status, 200);
  assert.equal(repeatedPromotion.payload.created, false);
  assert.equal(repeatedPromotion.payload.material.id, promotedMaterialId);
  assert.equal(fs.readdirSync(storageInfo.materialsDirectory).length, 1);

  const deleteAssetResponse = await jsonRequest(baseUrl, `/api/assets/${asset.id}`, alice.headers, { method: "DELETE" });
  assert.equal(deleteAssetResponse.response.status, 200);
  const promotedDetail = await jsonRequest(baseUrl, `/api/materials/${promotedMaterialId}`, alice.headers);
  assert.equal(promotedDetail.response.status, 200);
  assert.equal(promotedDetail.payload.material.sourceAssetId, null);
  assert.equal(promotedDetail.payload.material.sourceType, "generated");
  const promotedMedia = await fetch(`${baseUrl}/api/materials/${promotedMaterialId}/media`, { headers: alice.headers });
  assert.equal(promotedMedia.status, 200);
  assert.deepEqual(Buffer.from(await promotedMedia.arrayBuffer()), generatedBytes);
  const generatedFilter = await jsonRequest(baseUrl, "/api/materials?source=generated", alice.headers);
  assert.ok(generatedFilter.payload.materials.some((item) => item.id === promotedMaterialId));

  const materialDraft = await jsonRequest(baseUrl, "/api/materials", alice.headers, {
    method: "POST",
    body: { title: "Range fixture", kind: "video", description: "before update", tags: ["draft"] },
  });
  assert.equal(materialDraft.response.status, 201);
  assert.equal(materialDraft.payload.material.status, "pending");
  const uploadedMaterialId = materialDraft.payload.material.id;
  const videoBytes = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypisom"),
    Buffer.from("RANGE-SECRET-BYTES-0123456789"),
  ]);
  const uploadMaterialResponse = await fetch(`${baseUrl}/api/materials/${uploadedMaterialId}/media`, {
    method: "PUT",
    headers: {
      ...alice.headers,
      "content-type": "video/mp4",
      "x-upload-name": encodeURIComponent("range-fixture.mp4"),
      "x-upload-size": String(videoBytes.length),
    },
    body: videoBytes,
  });
  assert.equal(uploadMaterialResponse.status, 200);
  const uploadedMaterial = (await uploadMaterialResponse.json()).material;
  assert.equal(uploadedMaterial.status, "ready");
  assert.equal(uploadedMaterial.originalName, "range-fixture.mp4");
  assert.equal(uploadedMaterial.mimeType, "video/mp4");
  assert.equal("localFile" in uploadedMaterial, false);

  const fullMedia = await fetch(`${baseUrl}${uploadedMaterial.mediaPath}`, { headers: alice.headers });
  assert.equal(fullMedia.status, 200);
  assert.equal(fullMedia.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(Buffer.from(await fullMedia.arrayBuffer()), videoBytes);
  const rangeMedia = await fetch(`${baseUrl}${uploadedMaterial.mediaPath}`, {
    headers: { ...alice.headers, range: "bytes=4-11" },
  });
  assert.equal(rangeMedia.status, 206);
  assert.equal(rangeMedia.headers.get("content-range"), `bytes 4-11/${videoBytes.length}`);
  assert.equal(rangeMedia.headers.get("content-length"), "8");
  assert.deepEqual(Buffer.from(await rangeMedia.arrayBuffer()), videoBytes.subarray(4, 12));
  const invalidRange = await fetch(`${baseUrl}${uploadedMaterial.mediaPath}`, {
    headers: { ...alice.headers, range: `bytes=${videoBytes.length}-` },
  });
  assert.equal(invalidRange.status, 416);
  assert.equal(invalidRange.headers.get("content-range"), `bytes */${videoBytes.length}`);

  const materialUpdate = await jsonRequest(baseUrl, `/api/materials/${uploadedMaterialId}`, alice.headers, {
    method: "PUT",
    body: { title: "Updated range fixture", description: "after update", tags: ["video", "approved"] },
  });
  assert.equal(materialUpdate.response.status, 200);
  assert.equal(materialUpdate.payload.material.title, "Updated range fixture");
  assert.deepEqual(materialUpdate.payload.material.tags, ["video", "approved"]);
  const bobMaterialUpdate = await jsonRequest(baseUrl, `/api/materials/${uploadedMaterialId}`, bob.headers, {
    method: "PUT",
    body: { title: "Bob must not overwrite" },
  });
  assert.equal(bobMaterialUpdate.response.status, 403);
  assert.equal(bobMaterialUpdate.payload.code, "OWNER_REQUIRED");
  const bobMaterialDelete = await jsonRequest(baseUrl, `/api/materials/${uploadedMaterialId}`, bob.headers, { method: "DELETE" });
  assert.equal(bobMaterialDelete.response.status, 403);

  const bobOwnedDraft = await jsonRequest(baseUrl, "/api/materials", bob.headers, {
    method: "POST",
    body: { title: "Bob owned draft", kind: "image" },
  });
  const bobOwnedId = bobOwnedDraft.payload.material.id;
  const memberCrossWrite = await jsonRequest(baseUrl, `/api/materials/${bobOwnedId}`, charlie.headers, {
    method: "PUT",
    body: { title: "Charlie must not overwrite" },
  });
  assert.equal(memberCrossWrite.response.status, 403);
  assert.equal(memberCrossWrite.payload.code, "OWNER_REQUIRED");
  const adminWrite = await jsonRequest(baseUrl, `/api/materials/${bobOwnedId}`, alice.headers, {
    method: "PUT",
    body: { title: "Admin reviewed draft" },
  });
  assert.equal(adminWrite.response.status, 200);
  assert.equal(adminWrite.payload.material.title, "Admin reviewed draft");
  const ownerDelete = await jsonRequest(baseUrl, `/api/materials/${bobOwnedId}`, bob.headers, { method: "DELETE" });
  assert.equal(ownerDelete.response.status, 200);

  const systemCharacters = await jsonRequest(baseUrl, "/api/characters?scope=system", alice.headers);
  assert.equal(systemCharacters.response.status, 200);
  assert.equal(systemCharacters.payload.characters.length, 3);
  assert.ok(systemCharacters.payload.characters.every((item) => item.isSystem && !("localFile" in item)));
  const systemDelete = await jsonRequest(baseUrl, `/api/characters/${systemCharacters.payload.characters[0].id}`, alice.headers, { method: "DELETE" });
  assert.equal(systemDelete.response.status, 403);
  assert.equal(systemDelete.payload.code, "SYSTEM_CHARACTER_READ_ONLY");

  const characterDraft = await jsonRequest(baseUrl, "/api/characters", alice.headers, {
    method: "POST",
    body: { name: "Ava", category: "Product presenter", description: "Initial", tags: ["presenter"] },
  });
  assert.equal(characterDraft.response.status, 201);
  const characterId = characterDraft.payload.character.id;
  const characterBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("character-fixture"),
  ]);
  const characterUpload = await fetch(`${baseUrl}/api/characters/${characterId}/media`, {
    method: "PUT",
    headers: {
      ...alice.headers,
      "content-type": "image/png",
      "x-upload-name": encodeURIComponent("ava.png"),
      "x-upload-size": String(characterBytes.length),
    },
    body: characterBytes,
  });
  assert.equal(characterUpload.status, 200);
  const uploadedCharacter = (await characterUpload.json()).character;
  assert.equal(uploadedCharacter.status, "ready");
  assert.equal(uploadedCharacter.originalName, "ava.png");
  assert.equal("localFile" in uploadedCharacter, false);
  const characterUpdate = await jsonRequest(baseUrl, `/api/characters/${characterId}`, alice.headers, {
    method: "PUT",
    body: { name: "Ava Studio", description: "Updated", tags: ["presenter", "studio"] },
  });
  assert.equal(characterUpdate.response.status, 200);
  assert.equal(characterUpdate.payload.character.name, "Ava Studio");
  const bobCharacterUpdate = await jsonRequest(baseUrl, `/api/characters/${characterId}`, bob.headers, {
    method: "PUT",
    body: { name: "Forbidden" },
  });
  assert.equal(bobCharacterUpdate.response.status, 403);

  const deleteCharacterResponse = await jsonRequest(baseUrl, `/api/characters/${characterId}`, alice.headers, { method: "DELETE" });
  assert.equal(deleteCharacterResponse.response.status, 200);
  assert.equal(deleteCharacterResponse.payload.localFileRemoved, true);
  const deletedCharacterMedia = await fetch(`${baseUrl}/api/characters/${characterId}/media`, { headers: alice.headers });
  assert.equal(deletedCharacterMedia.status, 404);

  const deleteMaterialResponse = await jsonRequest(baseUrl, `/api/materials/${uploadedMaterialId}`, alice.headers, { method: "DELETE" });
  assert.equal(deleteMaterialResponse.response.status, 200);
  assert.equal(deleteMaterialResponse.payload.localFileRemoved, true);
  const deletedMaterialMedia = await fetch(`${baseUrl}/api/materials/${uploadedMaterialId}/media`, { headers: alice.headers });
  assert.equal(deletedMaterialMedia.status, 404);

  const audits = listAuditEvents({ limit: 500 });
  for (const action of [
    "material.create.from_asset",
    "material.create",
    "material.upload",
    "material.update",
    "material.delete",
    "character.create",
    "character.upload",
    "character.update",
    "character.delete",
  ]) {
    assert.ok(audits.some((event) => event.action === action), `missing audit action ${action}`);
  }
  assert.doesNotMatch(JSON.stringify(audits), /RANGE-SECRET-BYTES/);
  assert.ok(errorLogs.some((line) => line.includes("OWNER_REQUIRED") || line.includes("无权修改")));
});
