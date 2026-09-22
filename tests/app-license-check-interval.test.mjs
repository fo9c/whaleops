import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createAppLicenseStore} from '../server/app-license-store.mjs';
test('login forces expiry check; continuous session rechecks within 24h; database expiry never moves',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const store=createAppLicenseStore(db,()=>null);
  const now=Date.now();
  db.prepare('INSERT INTO software_license_state VALUES (1,?)').run(now+1000);
  assert.equal(store.status(now,true).active,true);
  assert.equal(store.status(now+2000).active,true);
  assert.equal(store.status(now+86400000).active,false);
  store.status(now,true);
  assert.equal(store.status(now+2000,true).active,false);
  assert.equal(db.prepare('SELECT expires_at FROM software_license_state').get().expires_at,now+1000);
  assert.equal(createAppLicenseStore(db,()=>null).status(now+2000).active,false);
 }finally{db.close()}
});
