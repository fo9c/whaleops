import fs from 'node:fs';

// Only license amounts become signed. Wallets remain non-negative, and normal
// grant/consume operations retain their positive-only validation.
export function migrateSignedCreditCodes(database, databasePath) {
  const schema = database.prepare("SELECT sql FROM sqlite_master WHERE name='credit_activation_codes'").get()?.sql || '';
  if (!/amount_micros\s*>\s*0/.test(schema)) return false;
  // SQLite creates a consistent snapshot, including committed WAL contents.
  // If backup fails, do not start the migration.
  if (databasePath) {
    const backup = `${databasePath}.before-signed-credits-${Date.now()}.bak`;
    fs.closeSync(fs.openSync(backup, 'wx', 0o600));
    database.prepare('VACUUM INTO ?').run(backup);
  }
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(`
      CREATE TABLE credit_activation_codes_signed (
        id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, code_hint TEXT NOT NULL DEFAULT '',
        amount_micros INTEGER NOT NULL CHECK (amount_micros != 0),
        max_redemptions INTEGER NOT NULL DEFAULT 1 CHECK (max_redemptions > 0),
        redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
        expires_at TEXT, created_by_user_id TEXT REFERENCES app_users(id), created_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
      );
      INSERT INTO credit_activation_codes_signed SELECT * FROM credit_activation_codes;
      CREATE TABLE credit_redemptions_signed (
        id TEXT PRIMARY KEY, code_id TEXT NOT NULL REFERENCES credit_activation_codes_signed(id),
        user_id TEXT NOT NULL REFERENCES app_users(id),
        amount_micros INTEGER NOT NULL CHECK (amount_micros != 0), redeemed_at TEXT NOT NULL,
        UNIQUE(code_id, user_id)
      );
      INSERT INTO credit_redemptions_signed SELECT * FROM credit_redemptions;
      DROP TABLE credit_redemptions;
      DROP TABLE credit_activation_codes;
      ALTER TABLE credit_activation_codes_signed RENAME TO credit_activation_codes;
      ALTER TABLE credit_redemptions_signed RENAME TO credit_redemptions;
      CREATE INDEX idx_credit_codes_hash ON credit_activation_codes(code_hash);
    `);
    if (database.prepare('PRAGMA foreign_key_check').all().length) throw new Error('积分码升级校验失败，已回滚');
    database.exec('COMMIT');
    return true;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
