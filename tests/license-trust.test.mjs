import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyLicenseSignature, RELEASE_LICENSE_PUBLIC_KEY } from '../server/license-trust.mjs';

test('keeps existing local licenses and rejects altered or unrelated signatures', () => {
  const local = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519');
  const payload = Buffer.from('license-test');
  const signature = crypto.sign(null, payload, local.privateKey);
  assert.equal(verifyLicenseSignature(payload, signature, local.publicKey), true);
  assert.equal(verifyLicenseSignature(Buffer.from('modified'), signature, local.publicKey), false);
  assert.equal(verifyLicenseSignature(payload, signature, other.publicKey), false);
  assert.equal(crypto.createPublicKey(RELEASE_LICENSE_PUBLIC_KEY).asymmetricKeyType, 'ed25519');
});
