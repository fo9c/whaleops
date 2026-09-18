import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

test('remake ledger shares one base fee and balance across users; rejects duplicate and underfunded calls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remake-billing-'));
  const previous = process.env.YINGYAN_DATA_DIR;
  process.env.YINGYAN_DATA_DIR = dir;
  const app = await import('../server/app.mjs');
  const store = await import('../server/store.mjs');
  try {
    store.grantCredits('admin', 1000);
    const project = store.createLongVideoProject({ id: crypto.randomUUID(), ownerUserId: 'admin', record: { workflowType: 'one-click-remake-turbo', source: { duration: 13.9 } } });
    const context = { session: { user: store.getAppUser('admin') }, remakeProjectId: project.id };
    const before = store.getCreditAccount('admin').balance;
    for (const action of ['model.audio.transcribe','model.text.generate','model.image.generate','model.image.generate']) {
      app.recordModelCallStart(context, action, crypto.randomUUID(), 'test', {});
    }
    assert.equal(before - store.getCreditAccount('admin').balance, 20);
    app.recordModelCallStart({...context,session:{user:store.getAppUser('workspace-user')}}, 'model.text.generate', crypto.randomUUID(), 'test', {});
    assert.equal(before - store.getCreditAccount('workspace-user').balance, 20);
    app.recordModelCallStart(context, 'model.video.generate', crypto.randomUUID(), 'test', {mode:'one-click-remake',duration:13.9});
    assert.equal(before - store.getCreditAccount('admin').balance, 160);
    const ledger = store.listCreditLedger('admin').filter(entry => entry.metadata.projectId === project.id);
    assert.equal(ledger.length, 2);
    assert.deepEqual(ledger.map(entry => -entry.delta).sort((a,b) => a-b), [20,140]);
    assert.ok(ledger.every(entry => entry.metadata.pointsPerYuan === 10 && entry.metadata.totalPoints === 160));
    assert.throws(() => app.recordModelCallStart(context, 'model.video.generate', crypto.randomUUID(), 'test', {mode:'one-click-remake',duration:13.9}), /已扣费/);
    assert.equal(before - store.getCreditAccount('admin').balance, 160);
    assert.throws(() => app.recordModelCallStart({...context,session:{user:store.getAppUser('workspace-user')}}, 'model.text.generate', crypto.randomUUID(), 'test', {}), /已扣费/);
    const second = store.createLongVideoProject({id:crypto.randomUUID(),ownerUserId:'admin',record:{workflowType:'one-click-remake-turbo',source:{duration:30}}});
    const secondContext = {...context,remakeProjectId:second.id};
    app.recordModelCallStart(secondContext, 'model.video.generate', crypto.randomUUID(), 'test', {mode:'one-click-remake',duration:30});
    assert.equal(before-store.getCreditAccount('admin').balance,480);
    store.consumeCredits('admin', store.getCreditAccount('admin').balance - 100, {referenceId:'other-workspace-usage'});
    assert.equal(store.getCreditAccount('workspace-user').balance, 100);
    const poor = store.createLongVideoProject({id:crypto.randomUUID(),ownerUserId:'workspace-user',record:{workflowType:'one-click-remake-turbo',source:{duration:30}}});
    const poorContext = {session:{user:store.getAppUser('workspace-user')},remakeProjectId:poor.id};
    assert.throws(() => app.recordModelCallStart(poorContext, 'model.video.generate', crypto.randomUUID(), 'test', {mode:'one-click-remake',duration:30}), /积分余额不足/);
    assert.equal(store.hasCreditCharge('workspace-user', `remake-video:${poor.id}`), false);
  } finally {
    await app.closeApiResources();
    if(previous === undefined) delete process.env.YINGYAN_DATA_DIR; else process.env.YINGYAN_DATA_DIR=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
