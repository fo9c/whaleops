import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("software verification does not mint a signing key and avatar replacement preserves shared media", async () => {
  const previousDataDirectory = process.env.YINGYAN_DATA_DIR;
  const previousRequireLicense = process.env.YINGYAN_REQUIRE_APP_LICENSE;
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "whale-security-followup-"));
  process.env.YINGYAN_DATA_DIR = dataDirectory;
  process.env.YINGYAN_REQUIRE_APP_LICENSE = "1";
  try {
    const store = await import(`../server/store.mjs?security-followup=${Date.now()}`);
    store.getSoftwareLicenseStatus();
    assert.equal(fs.existsSync(path.join(dataDirectory, "license-signing-private.pem")), false);

    const oldName = "shared-avatar.png";
    const newName = "replacement-avatar.png";
    fs.writeFileSync(path.join(store.storageInfo.digitalHumanDirectory, oldName), Buffer.from("old-avatar"));
    fs.writeFileSync(path.join(store.storageInfo.digitalHumanDirectory, newName), Buffer.from("new-avatar"));
    store.createDigitalHumanRecord({ id: "avatar-followup-1", ownerUserId: "workspace-user", record: { id: "avatar-followup-1" } });
    store.createDigitalHumanRecord({ id: "avatar-followup-2", ownerUserId: "workspace-user", record: { id: "avatar-followup-2" } });
    store.setDigitalHumanAvatar("avatar-followup-1", { localFile: oldName, mimeType: "image/png", byteSize: 10 });
    store.setDigitalHumanAvatar("avatar-followup-2", { localFile: oldName, mimeType: "image/png", byteSize: 10 });
    store.setDigitalHumanAvatar("avatar-followup-1", { localFile: newName, mimeType: "image/png", byteSize: 10 });

    assert.equal(fs.existsSync(path.join(store.storageInfo.digitalHumanDirectory, oldName)), true);
    assert.equal(fs.existsSync(path.join(store.storageInfo.digitalHumanDirectory, newName)), true);
  } finally {
    if (previousDataDirectory === undefined) delete process.env.YINGYAN_DATA_DIR;
    else process.env.YINGYAN_DATA_DIR = previousDataDirectory;
    if (previousRequireLicense === undefined) delete process.env.YINGYAN_REQUIRE_APP_LICENSE;
    else process.env.YINGYAN_REQUIRE_APP_LICENSE = previousRequireLicense;
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
