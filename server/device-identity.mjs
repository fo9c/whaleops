import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
export function readDeviceIdentity(){
 try {
  const options={encoding:'utf8',timeout:5000,windowsHide:true,maxBuffer:1048576};
  const raw=process.platform==='darwin'?execFileSync('/usr/sbin/ioreg',['-rd1','-c','IOPlatformExpertDevice'],options).match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)?.[1]:process.platform==='win32'?execFileSync('reg.exe',['query','HKLM\\SOFTWARE\\Microsoft\\Cryptography','/v','MachineGuid','/reg:64'],options).match(/MachineGuid\s+REG_SZ\s+(\S+)/i)?.[1]:null;
  const uuid=String(raw||'').trim().toLowerCase();
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(uuid)||/^[0-]+$/.test(uuid)||/^[f-]+$/.test(uuid))throw Error();
  return {deviceId:`WO-${process.platform==='win32'?'WIN':'MAC'}-1-${crypto.createHash('sha256').update(`whaleops-device-v1\n${process.platform}\n${uuid}`).digest('hex').toUpperCase()}`,deviceError:null};
 }catch{return {deviceId:null,deviceError:'无法读取本机 ID，请重试；不会生成随机标识'}}
}
