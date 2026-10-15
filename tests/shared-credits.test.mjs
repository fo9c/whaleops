import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

function runStoreScript(directory, script) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, YINGYAN_DATA_DIR: directory, YINGYAN_INITIAL_CREDITS: '100', YINGYAN_PROVIDER_SEED: '' },
    encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
}

function temporaryDirectory(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-shared-credit-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('two fixed users share one opening balance, debit, refund, redemption and actor-aware ledger', (context) => {
  const directory = temporaryDirectory(context);
  runStoreScript(directory, `
    import assert from 'node:assert/strict';
    const store = await import('./server/store.mjs');
    assert.equal(store.getCreditAccount('admin').balance, 100);
    assert.equal(store.getCreditAccount('workspace-user').balance, 100);
    assert.equal(store.listCreditLedger('admin').length, 1);
    assert.equal(store.getCreditAccount('admin').scope, 'workspace');
    assert.equal(store.getCreditAdminSummary().balance, 100);
    assert.equal(store.getCreditAdminSummary().accountCount, 2);
    store.consumeCredits('admin', 11.25, {referenceId:'admin-action'});
    store.consumeCredits('workspace-user', 3.75, {referenceId:'member-action'});
    assert.equal(store.getCreditAccount('admin').balance, 85);
    assert.equal(store.getCreditAccount('workspace-user').balance, 85);
    store.grantCredits('workspace-user', 3.75, {entryType:'refund', referenceId:'member-action', metadata:{actorUserId:'spoof'}});
    assert.equal(store.getCreditAccount('admin').balance, 88.75);
    const license = store.createCreditActivationCode({amount:12.5,maxRedemptions:2,createdByUserId:'admin'});
    store.redeemCreditActivationCode('workspace-user', license.code);
    assert.equal(store.getCreditAccount('admin').balance, 101.25);
    assert.throws(() => store.redeemCreditActivationCode('admin',license.code), error => error.code === 'CREDIT_CODE_ALREADY_REDEEMED');
    assert.equal(store.getCreditAccount('workspace-user').balance, 101.25);
    const sharedLedger = store.listCreditLedger('workspace-user');
    assert.deepEqual(sharedLedger, store.listCreditLedger('admin'));
    assert.ok(sharedLedger.some(entry => entry.referenceId === 'admin-action' && entry.userId === 'admin'));
    const refund = sharedLedger.find(entry => entry.entryType === 'refund');
    assert.equal(refund.metadata.actorUserId, 'workspace-user');
    assert.equal(refund.metadata.creditScope, 'workspace');
    const summary = store.getCreditAdminSummary();
    assert.equal(summary.balance, 101.25);
    assert.equal(summary.consumed, 15);
    const accounts = store.listCreditAdminAccounts();
    assert.equal(accounts.length, 2);
    assert.ok(accounts.every(account => account.balance === 101.25 && account.scope === 'workspace'));
    assert.equal(accounts.find(account => account.userId === 'admin').consumed, 11.25);
    assert.equal(accounts.find(account => account.userId === 'workspace-user').consumed, 3.75);
  `);
});

test('cross-user duplicate charges and insufficient balances cannot debit twice', (context) => {
  const directory = temporaryDirectory(context);
  runStoreScript(directory, `
    import assert from 'node:assert/strict';
    const store = await import('./server/store.mjs');
    store.consumeCredits('admin',20,{referenceId:'remake-base:shared',duplicatePolicy:'ignore'});
    assert.equal(store.hasCreditCharge('workspace-user','remake-base:shared'),true);
    const repeated = store.consumeCredits('workspace-user',20,{referenceId:'remake-base:shared',duplicatePolicy:'ignore'});
    assert.equal(repeated.duplicate,true);
    assert.equal(repeated.amount,0);
    assert.equal(store.getCreditAccount('workspace-user').balance,80);
    assert.throws(() => store.consumeCredits('workspace-user',20,{referenceId:'remake-base:shared',duplicatePolicy:'reject'}), error => error.code === 'REMAKE_ALREADY_CHARGED');
    const count = store.listCreditLedger('admin').length;
    assert.throws(() => store.consumeCredits('workspace-user',81), error => error.code === 'CREDIT_INSUFFICIENT_BALANCE' && error.creditBalance === 80);
    assert.equal(store.listCreditLedger('admin').length,count);
    assert.equal(store.getCreditAccount('admin').balance,80);
    store.consumeCredits('workspace-user',80);
    assert.equal(store.getCreditAccount('admin').balance,0);
  `);
});

test('legacy balances consolidate once across restart while original ledgers and snapshots remain intact', (context) => {
  const directory = temporaryDirectory(context);
  runStoreScript(directory, `
    import {DatabaseSync} from 'node:sqlite';
    import path from 'node:path';
    const store = await import('./server/store.mjs');
    store.consumeCredits('admin',30,{referenceId:'legacy-use'});
    const db = new DatabaseSync(path.join(process.env.YINGYAN_DATA_DIR,'whaleops.db'));
    db.exec('DROP TABLE workspace_credit_account');
    const now = new Date().toISOString();
    db.prepare("INSERT INTO app_users(id,display_name,role,avatar_color,is_active,created_at) VALUES('archived-user','Archived','member','#4D6BFE',0,?)").run(now);
    for (const [userId, amount] of [['admin',70],['workspace-user',20],['archived-user',7]]) {
      db.prepare('INSERT INTO credit_accounts(user_id,balance_micros,updated_at) VALUES(?,?,?)').run(userId,amount*1000000,now);
      if (userId !== 'admin') db.prepare("INSERT INTO credit_ledger(id,user_id,delta_micros,balance_after_micros,entry_type,description,metadata_json,created_at) VALUES(?,?,?,?,'grant','Legacy credits','{}',?)").run('legacy-'+userId,userId,amount*1000000,amount*1000000,now);
    }
    db.exec('CREATE TABLE credit_migration_test_snapshot AS SELECT * FROM credit_ledger');
    db.close();
  `);
  runStoreScript(directory, `
    import assert from 'node:assert/strict';
    const store = await import('./server/store.mjs');
    assert.equal(store.getCreditAccount('admin').balance,97);
    assert.equal(store.getCreditAccount('workspace-user').balance,97);
    assert.equal(store.getCreditAdminSummary().balance,97);
    assert.equal(store.listCreditLedger('admin').length,4);
    store.grantCredits('admin',3,{referenceId:'after-migration'});
    assert.equal(store.getCreditAccount('workspace-user').balance,100);
  `);
  runStoreScript(directory, `
    import assert from 'node:assert/strict';
    import {DatabaseSync} from 'node:sqlite';
    import path from 'node:path';
    const store = await import('./server/store.mjs');
    assert.equal(store.getCreditAccount('admin').balance,100);
    assert.equal(store.getCreditAccount('workspace-user').balance,100);
    assert.equal(store.getCreditAdminSummary().balance,100);
    assert.equal(store.listCreditLedger('admin').length,5);
    const db = new DatabaseSync(path.join(process.env.YINGYAN_DATA_DIR,'whaleops.db'));
    const wallet = db.prepare('SELECT * FROM workspace_credit_account').get();
    assert.equal(wallet.migration_version,'shared-workspace-credits-v1');
    assert.equal(JSON.parse(wallet.legacy_accounts_json).reduce((sum,row) => sum + row.balanceMicros,0),97000000);
    assert.equal(db.prepare('SELECT SUM(balance_micros) AS total FROM credit_accounts').get().total,97000000);
    assert.equal(db.prepare('SELECT COUNT(*) AS missing FROM (SELECT * FROM credit_migration_test_snapshot EXCEPT SELECT * FROM credit_ledger)').get().missing,0);
    assert.equal(store.listCreditAdminAccounts().length,2);
    db.close();
  `);
});

test('a zero legacy balance stays zero rather than receiving a new welcome grant', (context) => {
  const directory = temporaryDirectory(context);
  runStoreScript(directory, `
    import {DatabaseSync} from 'node:sqlite';
    import path from 'node:path';
    await import('./server/store.mjs');
    const db = new DatabaseSync(path.join(process.env.YINGYAN_DATA_DIR,'whaleops.db'));
    db.exec('DROP TABLE workspace_credit_account');
    db.prepare("INSERT INTO credit_accounts(user_id,balance_micros,updated_at) VALUES('admin',0,?)").run(new Date().toISOString());
    db.close();
  `);
  runStoreScript(directory, `
    import assert from 'node:assert/strict';
    const store = await import('./server/store.mjs');
    assert.equal(store.getCreditAccount('admin').balance,0);
    assert.equal(store.getCreditAccount('workspace-user').balance,0);
    assert.equal(store.listCreditLedger('admin').length,1);
  `);
});
