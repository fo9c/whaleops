import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyLicenseSignature, RELEASE_LICENSE_PUBLIC_KEY, decodeCanonicalBase64Url } from '../server/license-trust.mjs';

test('rejects equivalent trailing bits, padding and non-url alphabet',()=>{
 const signature=Buffer.alloc(64).toString('base64url');
 assert.equal(decodeCanonicalBase64Url(signature).length,64);
 const alias=signature.slice(0,-1)+'B';
 assert.deepEqual(Buffer.from(alias,'base64url'),Buffer.from(signature,'base64url'));
 for(const value of [alias,signature+'=',signature+'!', 'AB','a','/w','+w','AA\n'])assert.throws(()=>decodeCanonicalBase64Url(value));
 assert.equal(decodeCanonicalBase64Url('_w').toString('hex'),'ff');
});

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
