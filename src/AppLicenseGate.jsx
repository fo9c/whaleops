import {useEffect,useState} from 'react';
import {apiRequest} from './api.js';
export function AppLicenseGate({children,user,logout}){
 const [status,setStatus]=useState(null),[error,setError]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false);
 async function refresh(){try{setStatus(await apiRequest('/api/software-license'));setError('')}catch(e){setError(e.message)}}
 useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer)},[]);
 async function redeem(event){event.preventDefault();setBusy(true);setError('');try{setStatus(await apiRequest('/api/software-license/redeem',{method:'POST',body:JSON.stringify({code})}));setCode('');setOpen(false)}catch(e){setError(e.message)}finally{setBusy(false)}}
 if(!status)return <div className="auth-screen"><div role="status">{error||'正在检查软件授权…'}{error&&<button onClick={refresh}>重试</button>}</div></div>;
 const blocked=status.required&&!status.active;
 if(!blocked&&!open)return <>{children}<button type="button" onClick={()=>setOpen(true)} style={{position:'fixed',bottom:12,right:18,zIndex:1000,border:'1px solid #ddd',borderRadius:6,padding:'7px 10px',background:'#fff',color:'#667',fontSize:11}}>{status.expiresAt?`授权至 ${new Date(status.expiresAt).toLocaleDateString()}`:'软件授权'} · 续期</button></>;
 return <div className="auth-screen"><form className="auth-panel auth-account-panel" style={{maxWidth:520,width:'100%',background:'#fff',borderRadius:16,padding:32}} onSubmit={redeem}><h1>{blocked?'激活鲸鱼 AI':'软件授权与续期'}</h1><p>{status.expiresAt?`当前授权到期：${new Date(status.expiresAt).toLocaleString()}`:'输入软件激活码，开通使用期限。'}</p><textarea required value={code} onChange={e=>setCode(e.target.value)} placeholder="粘贴 WHALE-A1 软件激活码" aria-label="软件激活码" style={{width:'100%',minHeight:150,resize:'vertical',margin:'20px 0',padding:12,border:'1px solid #ddd',borderRadius:6}}/><p>积分兑换码请在设置中的积分页面使用。续期从当前剩余期限之后累加。</p>{error&&<p role="alert">{error}</p>}<button className="auth-submit" disabled={busy}>{busy?'正在验证…':'激活 / 续期'}</button>{!blocked&&<button type="button" disabled={busy} onClick={()=>setOpen(false)}>返回工作台</button>}<button type="button" disabled={busy} onClick={logout}>退出登录</button></form></div>;
}
