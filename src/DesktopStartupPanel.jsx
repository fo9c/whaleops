import { useEffect, useRef } from 'react';
import { FolderOpen, HardDrive, RefreshCw, ShieldCheck } from 'lucide-react';

// Startup is not a disabled login form. Creating data is an explicit action;
// discovery and retries never silently create, merge or migrate a workspace.
export function DesktopStartupPanel({ info, loading, busy, error, onCreate, onRetry, onContinue, onManage }) {
  const heading = useRef(null);
  const isNew = info?.status === 'new';
  const pending = loading || busy;
  const title = loading ? '正在连接工作台…' : error ? '本机服务尚未就绪' : isNew ? '首次设置' : '选择工作台数据';
  useEffect(() => { if (!loading) heading.current?.focus(); }, [title, loading]);
  const directory = info?.dataDirectory || info?.targetDirectory;
  return <main className="auth-screen desktop-startup-screen">
    <section className="license-panel desktop-startup-panel" aria-labelledby="desktop-startup-title" aria-busy={pending}>
      <img className="desktop-startup-brand" src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" width="1997" height="500"/>
      <header className="desktop-startup-heading"><HardDrive aria-hidden="true"/><div>
        <h1 id="desktop-startup-title" tabIndex={-1} ref={heading}>{title}</h1>
        <p>{isNew ? '先建立本机工作台，再激活软件并登录。' : '保留已有记录、积分和许可，连接后继续使用。'}</p>
      </div></header>
      {directory && <div className="desktop-startup-directory"><span>{isNew ? '工作台数据保存位置' : '当前工作台数据位置'}</span><code translate="no">{directory}</code></div>}
      {error && <p className="license-feedback desktop-startup-error" role="alert">{error}</p>}
      {!loading && !isNew && !error && <p>{info?.status === 'needs-selection' ? '发现多份历史数据。请选择要继续使用的一份，不需要先迁移。' : '请选择已有工作台，或检查数据目录中的提示。'}</p>}
      <div className="desktop-startup-actions">
        {isNew && !error && <button type="button" className="license-primary" data-action="create-workspace" disabled={pending || !info?.canApply} onClick={onCreate}>{busy ? '正在创建并启动…' : '创建工作台并继续'}</button>}
        {!isNew && onContinue && <button type="button" className="license-primary" disabled={pending} onClick={onContinue}>{busy ? '正在连接…' : '继续使用当前数据'}</button>}
        {onManage && <button type="button" disabled={pending} onClick={onManage}><FolderOpen aria-hidden="true"/>{isNew ? '选择已有工作台' : '管理数据目录'}</button>}
        {(!loading && (!isNew || error)) && <button type="button" data-action="retry-startup" disabled={pending} onClick={onRetry}><RefreshCw aria-hidden="true"/>重新检查连接</button>}
      </div>
      <p className="desktop-startup-notice" role="status">{pending ? (busy ? '正在处理，请保持程序打开…' : '正在检查数据和软件授权…') : isNew ? '点击创建即确认在上方目录建立新工作台。如果已有历史记录，请选择已有工作台。' : '不会自动合并、搬移或删除已有数据。'}</p>
      <footer><ShieldCheck aria-hidden="true"/>程序与工作台数据分开保存，更新安装包不清除数据。</footer>
    </section>
  </main>;
}
