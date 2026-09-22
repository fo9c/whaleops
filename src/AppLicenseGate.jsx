import {useEffect,useRef,useState} from 'react';
import {apiRequest} from './api.js';
import './app-license.css';
import {ShieldCheck,Copy,Mail,LogOut} from 'lucide-react';
import {ActivationProviderSetup} from './ActivationProviderSetup.jsx';
export function AppLicenseGate({children,user,logout}){
 const [status,setStatus]=useState(null),[error,setError]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false);
 const [providerBusy,setProviderBusy]=useState(false);
 const activating=useRef(false);
 async function refresh(){try{const next=await apiRequest('/api/software-license');if(!activating.current){setStatus(next);setError('')}}catch(e){if(!activating.current)setError(e.message)}}
 useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer)},[]);
 useEffect(()=>{const update=(event)=>{if(activating.current)return;if(event.detail)setStatus(event.detail);else refresh()};window.addEventListener('whaleops:license-changed',update);return()=>window.removeEventListener('whaleops:license-changed',update)},[]);
 async function redeem(event){event.preventDefault();if(activating.current)return;activating.current=true;setBusy(true);setError('');try{await apiRequest('/api/software-license/redeem',{method:'POST',body:JSON.stringify({code})});setCode('');await logout()}catch(e){activating.current=false;setError(e.message)}finally{setBusy(false)}}
 if(!status)return <div className="auth-screen"><div role="status">{error||'正在检查软件授权…'}{error&&<button onClick={refresh}>重试</button>}</div></div>;
 const blocked=status.required&&!status.active;
 if(!blocked)return children;
 return <div className="auth-screen license-screen"><form className="license-panel" onSubmit={redeem}>
 <header className="license-heading"><span><ShieldCheck size={24}/></span><div className="license-heading-copy"><h1>{blocked?'激活鲸鱼 AI':'软件授权与续期'}</h1><p>{status.expiresAt?`授权到期：${new Date(status.expiresAt).toLocaleString()}`:'输入激活证明，开始使用工作台。'}</p></div><a className="license-contact-button" href="mailto:Chengfo9c@163.com" title="Chengfo9c@163.com"><Mail size={16}/>联系管理员</a></header>
 <div className="license-device"><span>本机 ID</span><code>{status.deviceId||status.deviceError}</code><button type="button" disabled={!status.deviceId} onClick={async()=>{try{await navigator.clipboard.writeText(status.deviceId);setError('本机 ID 已复制')}catch{setError('复制失败，请手动选择本机 ID')}}}><Copy size={16}/>复制 ID</button></div>
 <label htmlFor="software-license-code">软件激活码</label><textarea id="software-license-code" required value={code} onChange={e=>setCode(e.target.value)} placeholder="粘贴 WHALE-A1 软件激活码"/>
 <p className="license-timing">首次激活后计时，续期自动累加剩余期限。</p>{error&&<p className="license-feedback" role="status">{error}</p>}
 <div className="license-actions"><button type="submit" className="license-primary" disabled={busy||providerBusy||!code.trim()}><ShieldCheck size={16}/>{busy?'正在验证…':'激活 / 续期'}</button><button type="button" disabled={busy||providerBusy} onClick={logout}><LogOut size={16}/>退出登录</button></div>
 <ActivationProviderSetup disabled={busy} onBusyChange={setProviderBusy}/>
 </form></div>;
}
