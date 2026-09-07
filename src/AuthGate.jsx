import { useEffect, useState } from 'react';
import { apiRequest, getAuthSession, logoutAuthSession, loginWithPassword, AUTH_SESSION_INVALID_EVENT } from './api.js';
export const authRoleLabel = role => role === 'admin' ? '管理员' : '成员';
export const authToneForUser = () => 'cobalt';
export const authUserInitials = name => String(name || '?').slice(-2);

export function AuthGate({children}) {
  const [user,setUser]=useState(null), [loading,setLoading]=useState(true), [mode,setMode]=useState('login');
  const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [adminView,setAdminView]=useState(false);
  useEffect(()=>{ getAuthSession().then(p=>setUser(p.authenticated?p.user:null)).catch(e=>setMessage(e.message)).finally(()=>setLoading(false));
    const invalid=()=>setUser(null); const admin=()=>{setMode('admin');setAdminView(true);setPassword('');};
    window.addEventListener(AUTH_SESSION_INVALID_EVENT,invalid);window.addEventListener('yingyan:admin',admin);
    return ()=>{window.removeEventListener(AUTH_SESSION_INVALID_EVENT,invalid);window.removeEventListener('yingyan:admin',admin);};
  },[]);
  async function submit(e) {
    e.preventDefault();setBusy(true);setMessage('');
    try {
      if(mode==='register') {const p=await apiRequest('/api/auth/register',{method:'POST',body:JSON.stringify({username,password})});setMessage(p.message);setMode('login');setPassword('');}
      else {const p=await loginWithPassword(password,{username,admin:mode==='admin'});setUser(p.user);setPassword('');setAdminView(mode==='admin');}
    } catch(e){setMessage(e.message);} finally{setBusy(false);}
  }
  async function logout(){await logoutAuthSession();setUser(null);setAdminView(false);setMode('login');}
  if(loading)return <div className="auth-screen">正在确认登录状态…</div>;
  if(user && adminView && user.id==='admin')return <AdminView exit={()=>setAdminView(false)} logout={logout}/>;
  if(user && !adminView)return children({currentUser:user,logout,switchIdentity:logout});
  return <div className="auth-screen"><form className="auth-panel" onSubmit={submit}><h1>{mode==='admin'?'管理员登录':mode==='register'?'创建账号':'登录工作台'}</h1>
    {mode!=='admin'&&<label className="password-field">账号<input required autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)}/></label>}
    <label className="password-field">密码<input required type="password" autoComplete={mode==='register'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></label>
    <p role="status">{message}</p><button className="auth-submit" disabled={busy}>{busy?'正在处理…':mode==='register'?'注册并申请开通':'登录'}</button>
    <div style={{display:'flex',gap:16,marginTop:20}}>{[['login','账号登录'],['register','创建账号'],['admin','管理员登录']].map(([key,label])=><button type="button" key={key} onClick={()=>{setMode(key);setMessage('');setPassword('');}}>{label}</button>)}</div>
  </form></div>;
}
function AdminView({exit,logout}){
  const [users,setUsers]=useState([]),[events,setEvents]=useState([]),[error,setError]=useState(''),[filter,setFilter]=useState('');
  const [username,setUsername]=useState(''),[password,setPassword]=useState('');
  async function refresh(){try{const [u,a]=await Promise.all([apiRequest('/api/admin/users'),apiRequest('/api/admin/audit?limit=200')]);setUsers(u.users);setEvents(a.events);}catch(e){setError(e.message);}}
  useEffect(()=>{refresh();},[]);
  async function change(id,status){if(status==='deleted'&&!confirm('删除此账号？历史资产、积分和审计将保留。'))return;try{await apiRequest('/api/admin/status',{method:'POST',body:JSON.stringify({id,status})});await refresh();}catch(e){setError(e.message);}}
  async function create(e){e.preventDefault();try{await apiRequest('/api/admin/users',{method:'POST',body:JSON.stringify({username,password})});setUsername('');setPassword('');await refresh();}catch(e){setError(e.message);}}
  return <main style={{padding:32,height:'100vh',overflow:'auto',background:'#f6f8fc'}}><h1>管理后台</h1><button onClick={exit}>返回工作台</button> <button onClick={logout}>退出登录</button> <button onClick={refresh}>刷新</button><p role="alert">{error}</p>
    <h2>账号管理</h2><form onSubmit={create}><input required placeholder="新账号" value={username} onChange={e=>setUsername(e.target.value)}/><input required type="password" placeholder="至少 8 位密码" value={password} onChange={e=>setPassword(e.target.value)}/><button>添加并开通</button></form>
    <table><thead><tr>{['账号','状态','注册 IP','设备标识','操作'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{users.map(u=><tr key={u.id}><td>{u.username||u.name}</td><td>{({pending:'待审批',approved:'已开通',disabled:'已停用',deleted:'已删除',legacy:'历史身份'})[u.status]}</td><td>{u.ip||'—'}</td><td>{u.deviceId||'—'}</td><td>{u.username&&u.status!=='deleted'&&<><button onClick={()=>change(u.id,'approved')}>允许</button><button onClick={()=>change(u.id,'disabled')}>停用</button><button onClick={()=>change(u.id,'deleted')}>删除</button></>}</td></tr>)}</tbody></table>
    <h2>审计记录（最近 200 条）</h2><input placeholder="搜索账号、操作、IP" value={filter} onChange={e=>setFilter(e.target.value)}/>{events.filter(e=>JSON.stringify(e).includes(filter)).map(e=><details key={e.id}><summary>{e.createdAt} · {e.actorName||'未登录'} · {e.action} · {e.outcome} · {e.ipAddress}</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(e,null,2)}</pre></details>)}
  </main>;
}
