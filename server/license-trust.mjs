import crypto from 'node:crypto';

// Public verification material only. The signing private key stays with the issuer.
export const RELEASE_LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA7cgyDzPNhmKLAOfaswDH3HHesS19fQCwYSJlypuHwug=
-----END PUBLIC KEY-----`;

export function verifyLicenseSignature(payload, signature, localPublicKey) {
  return [RELEASE_LICENSE_PUBLIC_KEY, localPublicKey].filter(Boolean).some(key => {
    try { return crypto.verify(null, payload, key, signature); } catch { return false; }
  });
}
