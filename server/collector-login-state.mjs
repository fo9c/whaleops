import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 512 * 1024;
const AAD = Buffer.from('whaleops:workspace:douyin:login:v1');

export function restorableDouyinCookies(cookies, now = Date.now()) {
  return (Array.isArray(cookies) ? cookies : []).filter(cookie => {
    const domain = String(cookie?.domain || '').replace(/^\./, '').toLowerCase();
    return ['douyin.com', 'iesdouyin.com', 'amemv.com'].some(root => domain === root || domain.endsWith(`.${root}`))
      && typeof cookie.name === 'string' && typeof cookie.value === 'string'
      && cookie.value.length <= 16384
      && (cookie.expires === undefined || Number(cookie.expires) <= 0 || Number(cookie.expires) * 1000 > now);
  }).map(cookie => {
    // Only fields accepted by Network.setCookies; do not serialize CDP/runtime objects.
    const saved = {};
    for (const key of ['name', 'value', 'domain', 'path', 'secure', 'httpOnly', 'sameSite', 'expires', 'priority', 'sourceScheme', 'sourcePort', 'partitionKey']) {
      if (cookie[key] !== undefined) saved[key] = cookie[key];
    }
    if (!(Number(saved.expires) > 0)) delete saved.expires;
    return saved;
  });
}

// Chromium may drop session-only cookies on a controlled visible -> headless
// restart. Keep a bounded, encrypted snapshot in the *owned* profile, never in
// the renderer, audit log, package or the user's everyday browser profile.
export class CollectorLoginState {
  constructor(root, profile) {
    this.keyPath = path.join(root, '.douyin-login.key');
    this.filePath = path.join(profile, 'collector-login.enc');
  }

  key(create = false) {
    try {
      if (!fs.existsSync(this.keyPath) && create) {
        fs.writeFileSync(this.keyPath, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
      }
      const info = fs.lstatSync(this.keyPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== 32) return null;
      return fs.readFileSync(this.keyPath);
    } catch { return null; }
  }

  save(cookies, now = Date.now(), rejected = false) {
    const rows = restorableDouyinCookies(cookies, now);
    if (!rows.length) { this.clear(); return; }
    const key = this.key(true);
    if (!key) throw new Error('采集登录信息无法安全保存，请检查数据目录权限');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(AAD);
    const payload = Buffer.from(JSON.stringify({ version: 1, savedAt: now, cookies: rows, rejected }));
    if (payload.length > MAX_BYTES) throw new Error('采集登录信息超过安全存储限制');
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    const output = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    const temporary = `${this.filePath}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, output, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, this.filePath);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  readRecord(now = Date.now()) {
    try {
      const key = this.key();
      const info = fs.lstatSync(this.filePath);
      if (!key || !info.isFile() || info.isSymbolicLink() || info.size < 29 || info.size > MAX_BYTES + 28) return null;
      const content = fs.readFileSync(this.filePath);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, content.subarray(0, 12));
      decipher.setAAD(AAD);
      decipher.setAuthTag(content.subarray(12, 28));
      const payload = JSON.parse(Buffer.concat([decipher.update(content.subarray(28)), decipher.final()]).toString('utf8'));
      if (payload.version !== 1 || !Number.isFinite(payload.savedAt) || payload.savedAt > now || now - payload.savedAt > MAX_AGE_MS) return null;
      return { ...payload, cookies: restorableDouyinCookies(payload.cookies, now) };
    } catch { return null; }
  }

  read(now = Date.now()) {
    const record = this.readRecord(now);
    return record && !record.rejected ? record.cookies : [];
  }

  isRejected(cookies) {
    const record = this.readRecord();
    if (!record?.rejected) return false;
    const fingerprint = rows => JSON.stringify(rows.filter(cookie => {
      const domain = String(cookie.domain).replace(/^\./, '').toLowerCase();
      return (domain === 'douyin.com' || domain.endsWith('.douyin.com')) && /^(sessionid|sessionid_ss|sid_tt|sid_guard)$/.test(cookie.name);
    })
      .map(cookie => [String(cookie.domain).replace(/^\./, '').toLowerCase(), cookie.name, cookie.value])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    return fingerprint(record.cookies) === fingerprint(restorableDouyinCookies(cookies));
  }

  clear() { fs.rmSync(this.filePath, { force: true }); }
}
