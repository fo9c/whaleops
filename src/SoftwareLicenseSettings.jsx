import {useEffect,useRef,useState} from 'react';
import {Copy,ShieldCheck,RefreshCw,Trash2,ChevronDown} from 'lucide-react';
import {apiRequest} from './api.js';
import './software-license-settings.css';

const date=value=>value ? new Date(value).toLocaleString('zh-CN') : '—';
export function SoftwareLicenseSettings(){
 const [data,setData]=useState(null),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[confirm,setConfirm]=useState(false);
 const dialog=useRef(null);
 async function load(){try{setData(await apiRequest('/api/software-license/details'))}catch(e){setMessage(e.message)}}
 useEffect(()=>{load()},[]);
 useEffect(()=>{if(confirm)dialog.current?.showModal();else dialog.current?.close()},[confirm]);
 async function redeem(event){
  event.preventDefault();setBusy(true);setMessage('');
  try{const result=await apiRequest('/api/software-license/redeem',{method:'POST',body:JSON.stringify({code})});setCode('');await load();setMessage('激活证明已生效，授权期限已更新');window.dispatchEvent(new CustomEvent('whaleops:license-changed',{detail:result}))}catch(e){setMessage(e.message)}finally{setBusy(false)}
 }
 async function clear(){
  setBusy(true);setMessage('');
  try{const result=await apiRequest('/api/software-license/clear',{method:'POST',body:JSON.stringify({confirm:true})});setConfirm(false);window.dispatchEvent(new CustomEvent('whaleops:license-changed',{detail:result}))}catch(e){setMessage(e.message);setConfirm(false)}finally{setBusy(false)}
 }
 return <div className="software-settings">
  <section className="software-summary"><header><ShieldCheck/><div><h3>当前许可</h3><p>{data ? data.active ? data.expiresAt ? '授权有效' : '当前环境未要求激活' : '未激活或已到期' : '正在读取…'}</p></div><button disabled={busy} onClick={load} aria-label="刷新授权"><RefreshCw size={16}/></button></header>
   <div className="software-expiry"><span>到期时间</span><strong>{data?.expiresAt && new Date(data.expiresAt).getTime()>0 ? date(data.expiresAt) : '暂无有效许可'}</strong></div>
   <div className="software-machine"><span>本机 ID</span><code>{data?.deviceId || data?.deviceError || '正在读取…'}</code><button disabled={!data?.deviceId} onClick={async()=>{try{await navigator.clipboard.writeText(data.deviceId);setMessage('本机 ID 已复制')}catch{setMessage('复制失败，请选择 ID 手动复制')}}}><Copy size={16}/>复制</button></div>
  </section>
  <form className="software-card software-activation-form" onSubmit={redeem}><header className="software-activation-heading"><h3>添加激活证明</h3><button className="primary-action" disabled={busy||!code.trim()}>{busy?'正在处理…':'验证并激活'}</button></header><textarea aria-label="软件激活证明" id="settings-license-code" value={code} onChange={e=>setCode(e.target.value)} placeholder="粘贴 WHALE-A1 激活证明" required maxLength={2048}/></form>
  {message&&<p role="status" className="software-message">{message}</p>}
  <details className="software-card software-history"><summary><h3>激活证明记录</h3><ChevronDown size={18}/></summary>{data?.records?.length ? <div className="software-records">{data.records.map(record=><article key={record.id}><code>{record.id}</code><span>增加 {record.days} 天</span><small>激活于 {date(record.redeemedAt)} · 当次累计到期 {date(record.expiresAt)}</small></article>)}</div>:<p>暂无激活记录</p>}</details>
  <section className="software-danger"><span className="software-danger-icon"><Trash2 size={20}/></span><div className="software-danger-copy"><h3>清除当前许可</h3><p>清除后需重新激活，剩余授权期限将失效。<span>积分、账单与作品保留。</span></p></div><button disabled={busy||!data} onClick={()=>setConfirm(true)}><Trash2 size={16}/>清除许可</button></section>
  <dialog ref={dialog} className="software-confirm" onCancel={e=>{e.preventDefault();if(!busy)setConfirm(false)}} onClick={e=>{if(e.target===dialog.current&&!busy)setConfirm(false)}} aria-labelledby="clear-license-title"><div><h3 id="clear-license-title">确认清除当前许可？</h3><p>当前剩余使用期限将被撤销，工作台会返回激活首页，需要新的激活证明才能继续使用。</p><p>积分、审计、作品不会删除。已兑换的证明无法再次兑换，此操作无法撤销。</p><footer><button autoFocus disabled={busy} onClick={()=>setConfirm(false)}>取消</button><button className="software-destructive" disabled={busy} onClick={clear}>{busy?'正在清除…':'确认清除'}</button></footer></div></dialog>
 </div>;
}
