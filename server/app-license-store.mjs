import {verifyLicenseSignature,decodeCanonicalBase64Url} from './license-trust.mjs';
import {readDeviceIdentity} from './device-identity.mjs';
export function createAppLicenseStore(database,getPublicKey,getDevice=readDeviceIdentity){
 database.exec(`CREATE TABLE IF NOT EXISTS software_license_redemptions (id TEXT PRIMARY KEY, days INTEGER NOT NULL, redeemed_by TEXT NOT NULL, redeemed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS software_license_state (id INTEGER PRIMARY KEY CHECK(id=1), expires_at INTEGER NOT NULL);`);
 const fail=(message,code='APP_LICENSE_INVALID',statusCode=400)=>Object.assign(new Error(message),{code,statusCode});
 database.exec('CREATE TABLE IF NOT EXISTS software_license_device (id INTEGER PRIMARY KEY CHECK(id=1), device_id TEXT NOT NULL)');
 let cached=null;
 function status(now=Date.now(),force=false){
  if(!force&&cached&&now>=cached.checkedAt&&now<cached.checkedAt+86400000)return cached;
  const row=database.prepare('SELECT expires_at FROM software_license_state WHERE id=1').get();
  const required=process.env.YINGYAN_REQUIRE_APP_LICENSE==='1'||!!row;
  const device=getDevice();
  const binding=database.prepare('SELECT device_id FROM software_license_device WHERE id=1').get();
  const mismatch=!!binding&&binding.device_id!==device.deviceId;
  return cached={required,active:!required||!!row&&row.expires_at>now&&!mismatch,expiresAt:row?.expires_at>0?new Date(row.expires_at).toISOString():null,checkedAt:now,...device,reason:mismatch?'授权与本机 ID 不匹配':null};
 }
 function redeem(userId,code,now=Date.now()){
 if(typeof userId!=='string'||!userId)throw fail('请先登录','AUTH_REQUIRED',401);
 if(typeof code!=='string'||code.length>2048)throw fail('激活码格式无效');const parts=code.trim().split('.');if(parts.length!==3||parts[0]!=='WHALE-A1')throw fail('请使用软件激活码；积分兑换码不能延长使用期限');let p;
 try{const bytes=decodeCanonicalBase64Url(parts[1]);if(!verifyLicenseSignature(bytes,decodeCanonicalBase64Url(parts[2]),getPublicKey()))throw Error();p=JSON.parse(bytes.toString('utf8'))}catch{throw fail('激活码签名无效或内容已被修改')}
 if(p.v!==1||p.kind!=='software'||p.iss!=='jingyu-ai'||typeof p.jti!=='string'||!p.jti||p.jti.length>128||!Number.isSafeInteger(p.days)||p.days<1||p.days>36500||!Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp)||p.exp<=p.iat||p.iat>now+300000)throw fail('激活码内容无效');
 if(p.exp<=now)throw fail('已超过激活码兑换截止时间','APP_LICENSE_CODE_EXPIRED');
 const device=getDevice();
 const binding=database.prepare('SELECT device_id FROM software_license_device WHERE id=1').get();
 if(p.deviceId!==undefined&&(!/^WO-(MAC|WIN)-1-[A-F0-9]{64}$/.test(p.deviceId)||p.deviceId!==device.deviceId))throw fail('激活码与本机 ID 不匹配','APP_LICENSE_DEVICE_MISMATCH');
 if(binding&&binding.device_id!==device.deviceId)throw fail('原授权不属于本机，请联系管理员','APP_LICENSE_DEVICE_MISMATCH');
 database.exec('BEGIN IMMEDIATE');try{if(database.prepare('SELECT 1 FROM software_license_redemptions WHERE id=?').get(p.jti))throw fail('当前工作台已使用过此激活码','APP_LICENSE_ALREADY_REDEEMED',409);const row=database.prepare('SELECT expires_at FROM software_license_state WHERE id=1').get();const expires=Math.max(now,row?.expires_at||0)+p.days*86400000;if(!Number.isSafeInteger(expires)||expires>8640000000000000)throw fail('累计授权期限超出范围');database.prepare('INSERT INTO software_license_redemptions VALUES (?,?,?,?,?)').run(p.jti,p.days,userId,now,expires);database.prepare('INSERT INTO software_license_state VALUES (1,?) ON CONFLICT(id) DO UPDATE SET expires_at=excluded.expires_at').run(expires);if(p.deviceId)database.prepare('INSERT INTO software_license_device VALUES (1,?) ON CONFLICT(id) DO UPDATE SET device_id=excluded.device_id').run(p.deviceId);database.exec('COMMIT');cached=null;return {...status(now),addedDays:p.days}}catch(error){database.exec('ROLLBACK');throw error}
 }
 function details(){
  return {...status(),records:database.prepare('SELECT id, days, redeemed_at AS redeemedAt, expires_at AS expiresAt FROM software_license_redemptions ORDER BY redeemed_at DESC').all()};
 }
 function clear(now=Date.now()){
  database.exec('BEGIN IMMEDIATE');
  try{
   database.prepare('INSERT INTO software_license_state VALUES (1,0) ON CONFLICT(id) DO UPDATE SET expires_at=0').run();
   database.exec('DELETE FROM software_license_device; COMMIT');
  }catch(error){database.exec('ROLLBACK');throw error}
  cached=null;
  return status(now,true);
 }
 return {status,redeem,details,clear};
}
