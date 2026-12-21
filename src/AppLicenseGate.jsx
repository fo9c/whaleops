import { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api.js';
import './app-license.css';
import { ShieldCheck, Copy, Mail, LogOut, FolderOpen } from 'lucide-react';
import { ActivationProviderSetup } from './ActivationProviderSetup.jsx';

export function SoftwareActivationForm({ status, onActivated, onSecondary, desktopSetup = false, onActivatingChange }) {
  const [error, setError] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);
  const activating = useRef(false), feedback = useRef(null);
  const endpoint = desktopSetup ? '/api/desktop-setup/software-license' : '/api/software-license';
  useEffect(() => { if (error) feedback.current?.focus(); }, [error]);
  async function redeem(event) {
    event.preventDefault();
    if (activating.current || providerBusy) return;
    activating.current = true; onActivatingChange?.(true); setBusy(true); setError(''); setNeedsStatusCheck(false);
    try {
      await apiRequest(`${endpoint}/redeem`, { method: 'POST', body: JSON.stringify({ code }), timeoutMs: 15000 });
      setCode('');
      await onActivated();
    } catch (caught) {
      // A lost response is not proof that redemption failed. Query only;
      // never automatically redeem again or consume another proof.
      if (desktopSetup && (!caught.status || caught.status >= 500 || caught.payload?.code === 'DESKTOP_SETUP_CLOSED')) {
        try {
          const latest = await apiRequest(endpoint, { timeoutMs: 12000 });
          if (latest.active) { setCode(''); await onActivated(); return; }
        } catch { /* Preserve the original error and offer a read-only retry. */ }
        setNeedsStatusCheck(true);
      }
      setError(caught.message);
    }
    finally { activating.current = false; onActivatingChange?.(false); setBusy(false); }
  }
  async function checkActivation() {
    if (activating.current || providerBusy) return;
    activating.current = true; setBusy(true); setError('正在检查已保存的激活状态…');
    try {
      const latest = await apiRequest(endpoint, { timeoutMs: 12000 });
      if (latest.active) { setCode(''); await onActivated(); }
      else { setError('当前尚未激活，请检查激活码后再提交。'); setNeedsStatusCheck(false); }
    } catch (caught) { setError(caught.message); }
    finally { activating.current = false; setBusy(false); }
  }
  return <main className="auth-screen license-screen"><form className="license-panel" onSubmit={redeem}>
    <header className="license-heading"><span><ShieldCheck size={24} aria-hidden="true"/></span><div className="license-heading-copy"><h1>激活鲸鱼 AI</h1><p>{status.expiresAt ? `授权到期：${new Date(status.expiresAt).toLocaleString()}` : '复制本机 ID 联系管理员，获取激活码。'}</p></div><a className="license-contact-button" href="mailto:Chengfo9c@163.com" title="Chengfo9c@163.com"><Mail size={16} aria-hidden="true"/>联系管理员</a></header>
    <div className="license-device"><span>本机 ID</span><code translate="no">{status.deviceId || status.deviceError || '本机 ID 暂不可用，请重新检查连接'}</code><button type="button" disabled={!status.deviceId} onClick={async () => { try { await navigator.clipboard.writeText(status.deviceId); setError('本机 ID 已复制'); } catch { setError('复制失败，请手动选择本机 ID'); } }}><Copy size={16} aria-hidden="true"/>复制 ID</button></div>
    <label htmlFor="software-license-code">软件激活码</label><textarea id="software-license-code" name="software-license-code" autoComplete="off" spellCheck={false} required value={code} disabled={busy} onChange={event => setCode(event.target.value)} placeholder="粘贴 WHALE-A1 软件激活码…"/>
    <p className="license-timing">{desktopSetup ? '激活成功后进入登录页，不会自动登录。' : '首次激活后计时，续期自动累加剩余期限。'}</p>
    {error && <p className="license-feedback" role="status" tabIndex={-1} ref={feedback}>{error}</p>}
    {needsStatusCheck && <button type="button" className="license-check-status" disabled={busy || providerBusy} onClick={checkActivation}>重新检查激活状态</button>}
    <div className="license-actions"><button type="submit" className="license-primary" disabled={busy || providerBusy}><ShieldCheck size={16} aria-hidden="true"/>{busy ? '正在验证…' : desktopSetup ? '激活并前往登录' : '激活 / 续期'}</button><button type="button" disabled={busy || providerBusy} onClick={onSecondary}>{desktopSetup ? <FolderOpen size={16} aria-hidden="true"/> : <LogOut size={16} aria-hidden="true"/>}{desktopSetup ? '管理数据目录' : '退出登录'}</button></div>
    <ActivationProviderSetup disabled={busy} onBusyChange={setProviderBusy} endpoint={`${endpoint}/provider`}/>
  </form></main>;
}

export function AppLicenseGate({ children, logout }) {
  const [status, setStatus] = useState(null), [error, setError] = useState('');
  const activating = useRef(false);
  async function refresh() {
    try { const next = await apiRequest('/api/software-license', { timeoutMs: 12000 }); if (!activating.current) { setStatus(next); setError(''); } }
    catch (caught) { if (!activating.current) setError(caught.message); }
  }
  useEffect(() => { refresh(); const timer = setInterval(refresh, 30000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    const update = event => { if (activating.current) return; if (event.detail) setStatus(event.detail); else refresh(); };
    window.addEventListener('whaleops:license-changed', update);
    return () => window.removeEventListener('whaleops:license-changed', update);
  }, []);
  if (!status) return <div className="auth-screen"><div role="status">{error || '正在检查软件授权…'}{error && <button onClick={refresh}>重试</button>}</div></div>;
  if (!status.required || status.active) return children;
  return <SoftwareActivationForm status={status} onActivated={logout} onActivatingChange={value => { activating.current = value; }} onSecondary={logout}/>;
}
