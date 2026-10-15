import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('history excludes internal records before pagination and global tombstones survive cross-user sync', context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-shared-history-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {DatabaseSync} from 'node:sqlite';
    import path from 'node:path';
    const store = await import('./server/store.mjs');
    const {createRecordVisibilityStore} = await import('./server/record-visibility-store.mjs');
    const visibility = createRecordVisibilityStore({dataDirectory:process.env.YINGYAN_DATA_DIR});
    const db = new DatabaseSync(path.join(process.env.YINGYAN_DATA_DIR,'whaleops.db'));
    for (let i = 0; i < 53; i++) {
      const suffix = i === 0 ? 'shared' : 'internal-'+i;
      const ownerUserId = i % 2 ? 'workspace-user' : 'admin';
      store.saveExchange({conversationId:'conversation-'+suffix,title:suffix,model:'test',prompt:'test',answer:'test',ownerUserId});
      store.saveImageRun({id:'image-'+suffix,prompt:suffix,model:'test',mode:'test',protocol:'test',ownerUserId,resultImages:['https://example.invalid/'+suffix+'.png']});
      store.saveAudioTranscriptionRun({id:'audio-'+suffix,ownerUserId,providerKey:'test',model:'test',mode:'test',taskStatus:'SUCCEEDED',sourceName:suffix});
      store.saveVideoRun({id:'video-'+suffix,prompt:suffix,model:'test',mode:'test',region:'test',taskId:suffix,taskStatus:'SUCCEEDED',createEndpoint:'test',queryEndpoint:'test',ownerUserId,videoUrl:'https://example.invalid/'+suffix+'.mp4'});
      if (i > 0) for (const [type, prefix] of [['conversation','conversation'],['image_run','image'],['audio_transcription_run','audio'],['video_run','video']]) {
        visibility.set(type,prefix+'-'+suffix,{recordVisibility:'internal',workflowType:'test',parentRecordId:'parent'});
      }
    }
    for (const [table,column] of [['conversations','updated_at'],['image_runs','created_at'],['audio_transcription_runs','created_at'],['video_runs','created_at'],['assets','created_at']]) {
      db.exec('UPDATE '+table+' SET '+column+" = '2050-01-01T00:00:00.000Z'");
    }
    for (const [table,column,id] of [['conversations','updated_at','conversation-shared'],['image_runs','created_at','image-shared'],['audio_transcription_runs','created_at','audio-shared'],['video_runs','created_at','video-shared']]) {
      db.prepare('UPDATE '+table+' SET '+column+' = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z',id);
    }
    db.exec("UPDATE assets SET created_at = '2000-01-01T00:00:00.000Z' WHERE source_run_id IN ('image-shared','video-shared')");
    for (const [list,expected] of [[store.listConversations,'conversation-shared'],[store.listImageRuns,'image-shared'],[store.listAudioTranscriptionRuns,'audio-shared'],[store.listVideoRuns,'video-shared']]) {
      const publicRows = list(null,{includeInternal:false});
      assert.equal(publicRows.length,1);
      assert.equal(publicRows[0].id,expected);
      assert.equal(list(null,{includeInternal:true}).length,50);
      assert.equal(list(null,{includeInternal:true,recordVisibility:'workspace'})[0].id,expected);
      assert.equal(list('workspace-user',{includeInternal:false}).length,0);
    }
    for (const kind of ['image','video']) {
      const rows = store.listAssets(kind,null,{includeInternal:false,limit:1});
      assert.equal(rows.length,1);
      assert.equal(rows[0].sourceRunId,kind+'-shared');
      assert.equal(store.listAssets(kind,null,{includeInternal:true,recordVisibility:'workspace',limit:1})[0].sourceRunId,kind+'-shared');
    }
    db.exec("UPDATE record_visibility SET visibility='workspace'");
    for (const [type,prefix] of [['conversation','conversation'],['image_run','image'],['audio_transcription_run','audio'],['video_run','video']]) {
      visibility.set(type,prefix+'-shared',{recordVisibility:'internal',workflowType:'test'});
    }
    for (const [list,expected] of [[store.listConversations,'conversation-shared'],[store.listImageRuns,'image-shared'],[store.listAudioTranscriptionRuns,'audio-shared'],[store.listVideoRuns,'video-shared']]) {
      const internalRows = list(null,{includeInternal:true,recordVisibility:'internal'});
      assert.equal(internalRows.length,1);
      assert.equal(internalRows[0].id,expected);
      assert.equal(list(null,{includeInternal:false,recordVisibility:'internal'}).length,0);
    }
    for (const kind of ['image','video']) {
      assert.equal(store.listAssets(kind,null,{includeInternal:true,recordVisibility:'internal',limit:1})[0].sourceRunId,kind+'-shared');
      assert.equal(store.listAssets(kind,null,{includeInternal:false,recordVisibility:'internal',limit:1}).length,0);
    }
    store.saveExchange({conversationId:'conversation-shared',model:'test',prompt:'continued',answer:'yes',ownerUserId:'workspace-user'});
    assert.equal(store.getConversation('conversation-shared').ownerUserId,'admin');
    assert.equal(store.getConversation('conversation-shared').messages.length,4);
    assert.ok(store.getConversation('conversation-shared').runs.some(run => run.ownerUserId === 'workspace-user'));
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM model_runs WHERE conversation_id='conversation-shared' AND owner_user_id='workspace-user'").get().count,1);
    const breakdown = store.saveVideoBreakdownRecord({id:'deleted-shared',ownerUserId:'admin',stableKey:'source',sourceName:'source.mp4'});
    store.deleteVideoBreakdownRecord(breakdown.id,'admin');
    assert.ok(store.listDeletedVideoBreakdownRecordIds(null).includes(breakdown.id));
    assert.throws(() => store.saveVideoBreakdownRecord({...breakdown,ownerUserId:'workspace-user'}), error => error.code === 'BREAKDOWN_RECORD_DELETED');
    const knowledge = store.saveKnowledgeEntry({id:'shared-knowledge',ownerUserId:'admin',title:'test'});
    assert.equal(store.getKnowledgeEntry(knowledge.id,null).ownerUserId,'admin');
    const reviewed = store.updateKnowledgeEntryStatus(knowledge.id,null,'approved','workspace-user');
    assert.equal(reviewed.ownerUserId,'admin');
    assert.equal(reviewed.reviewedByUserId,'workspace-user');
    const sharedSource = store.saveVideoBreakdownRecord({id:'admin-source',ownerUserId:'admin',stableKey:'admin-source',sourceName:'admin.mp4',facts:{duration:12}});
    const derivedKnowledge = store.saveKnowledgeEntry({id:'member-knowledge',ownerUserId:'workspace-user',sourceRecordId:sharedSource.id,title:'Shared source',metadata:{sourceStart:1,sourceEnd:99}});
    assert.equal(derivedKnowledge.sourceRecordId,sharedSource.id);
    assert.equal(derivedKnowledge.ownerUserId,'workspace-user');
    assert.equal(derivedKnowledge.metadata.sourceEnd,12);
    visibility.close();
    db.close();
  `], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, YINGYAN_DATA_DIR: directory, YINGYAN_PROVIDER_SEED: '' },
    encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
});
