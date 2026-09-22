import {useEffect,useState} from 'react';
import {apiRequest} from './api.js';
import './app-license.css';
export function AppLicenseGate({children,user,logout}){
 const [status,setStatus]=useState(null),[error,setError]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false);
 async function refresh(){try{setStatus(await apiRequest('/api/software-license'));setError('')}catch(e){setError(e.message)}}
 useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer)},[]);
 async function redeem(event){event.preventDefault();setBusy(true);setError('');try{setStatus(await apiRequest('/api/software-license/redeem',{method:'POST',body:JSON.stringify({code})}));setCode('');setOpen(false)}catch(e){setError(e.message)}finally{setBusy(false)}}
 if(!status)return <div className="auth-screen"><div role="status">{error||'正在检查软件授权…'}{error&&<button onClick={refresh}>重试</button>}</div></div>;
 const blocked=status.required&&!status.active;
 if(!blocked&&!open)return <>{children}<button type="button" onClick={()=>setOpen(true)} style={{position:'fixed',bottom:12,right:18,zIndex:1000,border:'1px solid #ddd',borderRadius:6,padding:'7px 10px',background:'#fff',color:'#667',fontSize:11}}>{status.expiresAt?`授权至 ${new Date(status.expiresAt).toLocaleDateString()}`:'软件授权'} · 续期</button></>;
 return <div className="auth-screen license-screen"><form className="license-panel" onSubmit={redeem}>
 <h1>{blocked?'激活鲸鱼 AI':'软件授权与续期'}</h1><p>{status.expiresAt?`授权到期：${new Date(status.expiresAt).toLocaleString()}`:'输入软件激活码，开通工作台使用期限。'}</p>
 <div className="license-device"><span>本机 ID</span><code>{status.deviceId||status.deviceError}</code><button type="button" disabled={!status.deviceId} onClick={async()=>{try{await navigator.clipboard.writeText(status.deviceId);setError('本机 ID 已复制')}catch{setError('复制失败，请手动选择本机 ID')}}}>复制 ID</button></div>
 <label htmlFor="software-license-code">软件激活码</label><textarea id="software-license-code" required value={code} onChange={e=>setCode(e.target.value)} placeholder="粘贴 WHALE-A1 软件激活码"/>
 <p>首次激活后开始计时；续期接着剩余期限累加。积分兑换请前往设置。</p>{error&&<p role="status">{error}</p>}
 <button className="auth-submit" disabled={busy}>{busy?'正在验证…':'激活 / 续期'}</button><div className="license-actions">{!blocked&&<button type="button" disabled={busy} onClick={()=>setOpen(false)}>返回工作台</button>}<button type="button" disabled={busy} onClick={logout}>退出登录</button></div></form></div>;
}
