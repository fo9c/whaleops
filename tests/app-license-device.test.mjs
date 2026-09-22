import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createAppLicenseStore} from '../server/app-license-store.mjs';
test('signed device licenses persist binding, reject other device and preserve renewal',()=>{
 const db=new DatabaseSync(':memory:');const pair=crypto.generateKeyPairSync('ed25519');
 const deviceId='WO-WIN-1-'+'A'.repeat(64),now=Date.now();
 const store=createAppLicenseStore(db,()=>pair.publicKey,()=>({deviceId}));
 const sign=(id,days=30)=>{const bytes=Buffer.from(JSON.stringify({v:1,kind:'software',iss:'jingyu-ai',jti:crypto.randomUUID(),iat:now,exp:now+3600000,days,deviceId:id}));return `WHALE-A1.${bytes.toString('base64url')}.${crypto.sign(null,bytes,pair.privateKey).toString('base64url')}`};
 try{
 const code=sign(deviceId);assert.equal(Date.parse(store.redeem('test',code,now).expiresAt),now+30*86400000);
 assert.throws(()=>store.redeem('test',code,now),/已使用/);
 assert.throws(()=>store.redeem('test',sign('WO-MAC-1-'+'B'.repeat(64)),now),/不匹配/);
 assert.equal(Date.parse(store.redeem('test',sign(deviceId,7),now).expiresAt),now+37*86400000);
 assert.equal(createAppLicenseStore(db,()=>pair.publicKey,()=>({deviceId:'other'})).status(now,true).active,false);
 }finally{db.close()}
});
