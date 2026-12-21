import {AppLicenseGate, SoftwareActivationForm} from "./AppLicenseGate.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronLeft, ChevronRight, FolderOpen,
  CircleAlert, Clock3, Cloud, Coins, Copy, Eye, FileClock, KeyRound, LayoutDashboard,
  LoaderCircle, LockKeyhole, LogOut, Menu, RefreshCw, Search, ShieldCheck,
  Ticket, TrendingDown, UserCheck, UserRound, UsersRound, WalletCards, X,
} from "lucide-react";
import { apiRequest, getAuthSession, logoutAuthSession, loginWithPassword, AUTH_SESSION_INVALID_EVENT } from "./api.js";
import { ProviderAdminPanel } from "./SettingsPage.jsx";
import { DesktopDataManager } from "./DesktopDataManager.jsx";
import { DesktopStartupPanel } from "./DesktopStartupPanel.jsx";

const STATUS_META = {
  admin: ["管理员", "admin"],
  pending: ["待审批", "warning"], approved: ["已开通", "success"],
  disabled: ["已停用", "muted"], deleted: ["已删除", "danger"], legacy: ["历史身份", "neutral"],
};
const AUDIT_CATEGORIES = [
  ["all", "全部日志"], ["login", "登录日志"], ["model", "模型调用"],
  ["accounts", "账号管理"], ["data", "资产 / 数据"], ["credits", "积分操作"], ["other", "其他"],
];

export const authRoleLabel = (role) => role === "admin" ? "管理员" : "工作台用户";
export const authToneForUser = () => "cobalt";
export const authUserInitials = (name) => String(name || "?").trim().slice(-2);
const Brand = () => <div className="auth-brand"><img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" width="1997" height="500"/></div>;
function defaultLicenseExpiry() {
  const date = new Date(Date.now() + 10 * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function AuthForm({ mode, setMode, password, setPassword, message, busy, submit, onAdminShortcut, dataInfo, openDataManager, connectionPending, loginUnavailable, continueCurrentData, focusDataEntry, retryConnection }) {
  const messageRef = useRef(null), dataEntryRef = useRef(null);
  useEffect(() => {
    if (focusDataEntry) dataEntryRef.current?.focus();
    else if (message) messageRef.current?.focus();
  }, [message, focusDataEntry]);
  const copy = mode === "admin"
    ? ["管理员登录", "输入管理员密码进入审计与系统管理后台"]
    : ["工作台登录", "输入工作台密码进入鲸鱼 AI"];
  return <div className="auth-screen"><div className="auth-ambient auth-ambient-one"/><div className="auth-ambient auth-ambient-two"/><section className="auth-shell">
    <aside className="auth-intro"><Brand/><div><span className="auth-kicker">INTERNAL AI WORKSPACE</span><h2>让每一次创作<br/>都有迹可循</h2><p>统一管理模型、素材与生成资产，并保留完整的账号与操作记录。</p></div><footer><ShieldCheck/><span>企业内部访问 · 审计记录已启用</span></footer></aside>
    <form className="auth-panel auth-account-panel" onSubmit={submit}><div className="auth-mobile-brand"><Brand/></div><header className="auth-heading">{mode === "admin" ? <button type="button" className="auth-admin-dev-trigger" aria-label="管理员登录" disabled={busy} onClick={onAdminShortcut}><LockKeyhole/></button> : <span><UserRound/></span>}<h1>{copy[0]}</h1><p>{copy[1]}</p></header>
      <label className="password-field"><span>{mode === "admin" ? "管理员密码" : "工作台密码"}</span><div><KeyRound aria-hidden="true"/><input required autoFocus={window.matchMedia('(min-width: 721px)').matches} name={mode === "admin" ? "administrator-password" : "workspace-password"} type="password" autoComplete="current-password" aria-describedby={message ? 'auth-login-feedback' : undefined} placeholder="请输入密码…" value={password} onChange={(event) => setPassword(event.target.value)}/></div></label>
      {message && <div id="auth-login-feedback" ref={messageRef} tabIndex={-1} className={`auth-message ${/成功|联系管理员/.test(message) ? "success" : "error"}`} role="status" aria-live="polite">{/成功|联系管理员/.test(message) ? <CheckCircle2 aria-hidden="true"/> : <CircleAlert aria-hidden="true"/>}<span>{message}</span></div>}
      <button className="auth-submit" disabled={busy || loginUnavailable}>{busy ? <><LoaderCircle aria-hidden="true" className="auth-spin"/>正在处理…</> : <>登录<ArrowRight aria-hidden="true"/></>}</button>
      {retryConnection && <button type="button" className="storage-continue" disabled={busy || connectionPending} onClick={retryConnection}><RefreshCw aria-hidden="true"/>重新检查连接</button>}
      {openDataManager && <div className="auth-data-entry">
        <p role="status">{connectionPending ? '正在连接本机服务，数据迁移可稍后处理。' : dataInfo?.status === 'needs-selection' ? '发现多份历史数据。请选择要使用的一份，无需先迁移。' : dataInfo?.status === 'new' ? '尚未建立工作台。可选择旧数据，或确认创建新工作台。' : loginUnavailable ? '本机服务尚未就绪，可以先查看和选择数据目录。' : '继续使用现有数据；迁移可在设置中稍后处理。'}</p>
        <div><button type="button" ref={dataEntryRef} onClick={openDataManager}><FolderOpen aria-hidden="true"/>管理数据目录</button>{continueCurrentData && <button type="button" disabled={busy || connectionPending} onClick={continueCurrentData}>继续使用当前数据</button>}</div>
      </div>}
      <div className="auth-mode-actions">{mode === "admin" ? <button type="button" onClick={() => setMode("login")}><ArrowLeft/>返回工作台登录</button> : <button type="button" onClick={() => setMode("admin")}>管理员登录</button>}</div>
    </form>
  </section></div>;
}

function DesktopStoragePanel({ onClose, onChanged }) {
  const panelRef = useRef(null);
  useEffect(() => {
    const heading = panelRef.current?.querySelector('.desktop-data-heading h2');
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  }, []);
  return <div className="auth-screen"><div className="auth-ambient auth-ambient-one"/><div className="auth-ambient auth-ambient-two"/><section className="auth-shell provider-setup-shell">
    <aside className="auth-intro"><Brand/><div><h2>数据留在本机<br/>迁移由你决定</h2><p>可以继续使用原来的工作台，也可以在方便时备份并迁移。不同数据库不会自动合并。</p></div><footer><ShieldCheck/><span>保留历史数据与回滚材料</span></footer></aside>
    <section className="auth-panel auth-account-panel auth-data-panel" ref={panelRef}>
      <h1 className="sr-only">管理本地数据</h1>
      <DesktopDataManager onClose={onClose} onChanged={onChanged}/>
    </section>
  </section></div>;
}

export function AuthGate({ children }) {
  const [user, setUser] = useState(null), [loading, setLoading] = useState(true), [mode, setModeState] = useState("login");
  const [password, setPassword] = useState(""), [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false), [adminView, setAdminView] = useState(false), [storageReady, setStorageReady] = useState(null), [storageInfo, setStorageInfo] = useState(null), [startupError, setStartupError] = useState("");
  const [showDataManager, setShowDataManager] = useState(false);
  const [focusDataEntry, setFocusDataEntry] = useState(false);
  const [desktopLicense, setDesktopLicense] = useState(null);
  const refreshEpoch = useRef(0), storageAction = useRef(false);
  const desktopStorage = window.location.protocol === 'file:' && window.desktopApp?.storage;
  const shortcutClicks = useRef(0), shortcutTimer = useRef(null);
  const resetShortcut = () => { shortcutClicks.current = 0; if (shortcutTimer.current) clearTimeout(shortcutTimer.current); shortcutTimer.current = null; };
  const setMode = (next) => { resetShortcut(); setModeState(next); setMessage(""); setPassword(""); setFocusDataEntry(false); };

  async function refreshSession(info, signedOut = false) {
    const epoch = ++refreshEpoch.current;
    setStartupError(''); setLoading(true);
    if (info) setStorageInfo(info);
    if (info?.canManage && !info.running) {
      setStorageReady(false); setUser(null); setDesktopLicense(null); setLoading(false);
      if (info.error) setStartupError(info.error);
      return;
    }
    setStorageReady(true);
    try {
      if (desktopStorage && info?.canManage) {
        const license = await apiRequest('/api/desktop-setup/software-license', { timeoutMs: 12000 });
        if (epoch !== refreshEpoch.current) return;
        setDesktopLicense(license);
        if (license.required && !license.active && license.setupAllowed) { setUser(null); return; }
      }
      const payload = signedOut ? { authenticated: false } : await getAuthSession();
      if (epoch === refreshEpoch.current) setUser(payload.authenticated ? payload.user : null);
    } catch (error) {
      if (epoch !== refreshEpoch.current) return;
      setUser(null);
      if (error.status !== 401) setStartupError(error.message || "无法连接本地服务");
    } finally { if (epoch === refreshEpoch.current) setLoading(false); }
  }
  async function retryStartup() {
    const epoch = ++refreshEpoch.current;
    setLoading(true); setStartupError('');
    let timeout;
    try {
      const info = desktopStorage ? await Promise.race([
        desktopStorage.getInfo(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('读取本机数据状态超时，请重试或重新启动程序。')), 15000); }),
      ]) : undefined;
      if (epoch === refreshEpoch.current) await refreshSession(info);
    } catch (error) {
      if (epoch === refreshEpoch.current) { setStorageReady(false); setLoading(false); setStartupError(error.message || '无法读取本地数据目录'); }
    } finally { clearTimeout(timeout); }
  }
  useEffect(() => {
    retryStartup();
    const invalid = () => {
      setUser(null);
      setAdminView(false);
      setModeState("login");
      setPassword("");
      setMessage("登录状态已失效，请重新登录");
    };
    const admin = () => { setMode("admin"); setAdminView(true); };
    window.addEventListener(AUTH_SESSION_INVALID_EVENT, invalid);
    window.addEventListener("yingyan:admin", admin);
    return () => { refreshEpoch.current += 1; window.removeEventListener(AUTH_SESSION_INVALID_EVENT, invalid); window.removeEventListener("yingyan:admin", admin); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (loading || !storageReady || startupError) return;
    setFocusDataEntry(false);
    setBusy(true); setMessage("");
    try {
      const payload = await loginWithPassword(password, { admin: mode === "admin" });
      setUser(payload.user); setPassword(""); setAdminView(mode === "admin");
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }

  async function onAdminShortcut() {
    const hostname = window.location.hostname.replace(/^\[|\]$/g, "");
    if (hostname !== "localhost" && !/^127(?:\.\d{1,3}){3}$/.test(hostname)) return;
    shortcutClicks.current += 1;
    if (shortcutClicks.current < 5) {
      if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
      shortcutTimer.current = setTimeout(resetShortcut, 2500);
      return;
    }
    resetShortcut(); setBusy(true); setMessage("");
    try {
      const payload = await apiRequest("/api/auth/local-admin-shortcut", { method: "POST", timeoutMs: 10000 });
      setUser(payload.user); setPassword(""); setAdminView(true);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }

  async function logout() {
    try { await logoutAuthSession(); }
    finally { setUser(null); setAdminView(false); setModeState("login"); setPassword(""); }
  }
  const canManageData = Boolean(desktopStorage?.apply && storageInfo?.canManage !== false);
  async function dataChanged(info) { setFocusDataEntry(false); setShowDataManager(false); setUser(null); setPassword(''); setMessage(''); await refreshSession(info); }
  async function createWorkspace() {
    if (storageAction.current || loading || !storageInfo?.canApply || storageInfo.status !== 'new') return;
    storageAction.current = true; setBusy(true); setStartupError('');
    try { await dataChanged(await desktopStorage.apply({ action: 'create' })); }
    catch (error) { setStartupError(error.message || '创建工作台失败，请重新检查数据目录。'); }
    finally { storageAction.current = false; setBusy(false); }
  }
  async function desktopActivated() {
    // Redemption never authenticates a user. Discard any stale file-session
    // token as well, then explicitly show the password form.
    try { await logoutAuthSession(); } catch { /* Local session token is cleared in finally by the API helper. */ }
    setUser(null); setAdminView(false); setModeState('login'); setPassword('');
    setMessage('软件激活成功，请输入工作台密码登录。');
    await refreshSession(storageInfo, true);
  }
  async function continueCurrentData() {
    if (storageAction.current) return;
    const candidate = storageInfo?.candidates?.find(item => item.directory === storageInfo.dataDirectory && !item.problem);
    if (!candidate) return setShowDataManager(true);
    setFocusDataEntry(false);
    storageAction.current = true; setBusy(true); setMessage('');
    try { await dataChanged(await desktopStorage.apply({ id: candidate.id, action: 'use' })); }
    catch (error) { setStartupError(error.message); }
    finally { storageAction.current = false; setBusy(false); }
  }
  if (showDataManager && canManageData) return <DesktopStoragePanel onClose={() => { setFocusDataEntry(true); setShowDataManager(false); }} onChanged={dataChanged}/>;
  if (desktopStorage && (loading || !storageReady || startupError)) return <DesktopStartupPanel info={storageInfo} loading={loading} busy={busy} error={startupError}
    onCreate={createWorkspace} onRetry={retryStartup}
    onContinue={!storageInfo?.running && storageInfo?.status === 'ready' ? continueCurrentData : undefined}
    onManage={canManageData ? () => setShowDataManager(true) : undefined}/>;
  if (desktopStorage && desktopLicense?.required && !desktopLicense.active && desktopLicense.setupAllowed) return <SoftwareActivationForm status={desktopLicense} desktopSetup onActivated={desktopActivated} onSecondary={() => setShowDataManager(true)}/>;
  if ((loading || storageReady === null) && !desktopStorage) return <div className="auth-screen auth-loading"><div><Brand/><LoaderCircle className="auth-spin"/><span>正在检查本地运行环境…</span></div></div>;
  if (user && adminView && user.role === "admin") return <AdminView currentUser={user} exit={() => setAdminView(false)} logout={logout}/>;
  if (user && !adminView) return <AppLicenseGate user={user} logout={logout}>{children({ currentUser: user, logout, switchIdentity: logout })}</AppLicenseGate>;
  return <AuthForm {...{ mode, setMode, password, setPassword, busy, submit, onAdminShortcut }}
    message={message || startupError} dataInfo={storageInfo}
    focusDataEntry={focusDataEntry}
    connectionPending={loading} loginUnavailable={loading || !storageReady || Boolean(startupError)}
    retryConnection={startupError ? retryStartup : undefined}
    openDataManager={canManageData ? () => { setFocusDataEntry(false); setShowDataManager(true); } : undefined}
    continueCurrentData={canManageData && !loading && !storageInfo?.running && storageInfo?.status === 'ready' ? continueCurrentData : undefined}/>;
}

function StatusBadge({ status }) { const [label, tone] = STATUS_META[status] || [status || "未知", "neutral"]; return <span className={`admin-status ${tone}`}><i/>{label}</span>; }
function EmptyState({ title, description }) { return <div className="admin-empty"><FileClock/><b>{title}</b><span>{description}</span></div>; }
function PageHeading({ eyebrow, title, description, action }) { return <header className="admin-page-heading"><div><span>{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</header>; }
function SearchBox({ value, onChange, placeholder }) { return <label className="admin-search"><Search/><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder}/>{value && <button onClick={() => onChange("")}><X/></button>}</label>; }

function AdminView({ currentUser, exit, logout }) {
  const [users, setUsers] = useState([]), [events, setEvents] = useState([]);
  const [credits, setCredits] = useState({ summary: {}, accounts: [], ledger: [] }), [activationCodes, setActivationCodes] = useState([]);
  const [error, setError] = useState(""), [loading, setLoading] = useState(true), [section, setSection] = useState("overview"), [query, setQuery] = useState("");
  const [status, setStatus] = useState("all"), [outcome, setOutcome] = useState("all"), [auditCategory, setAuditCategory] = useState("all"), [detail, setDetail] = useState(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [editUser, setEditUser] = useState(null), [editName, setEditName] = useState(""), [editPassword, setEditPassword] = useState(""), [updating, setUpdating] = useState(false);
  const [activationForm, setActivationForm] = useState({ amount: "10", maxRedemptions: "1", expiresAt: defaultLicenseExpiry(), password: "" });
  const [creatingActivation, setCreatingActivation] = useState(false), [newActivationCode, setNewActivationCode] = useState(null);

  async function refresh() {
    setLoading(true); setError("");
    try {
      const [usersPayload, auditPayload, creditPayload, codesPayload] = await Promise.all([
        apiRequest("/api/admin/users"), apiRequest("/api/admin/audit?limit=500"),
        apiRequest("/api/admin/credits?limit=250"), apiRequest("/api/admin/activation-codes?limit=200"),
      ]);
      setUsers(usersPayload.users || []); setEvents(auditPayload.events || []); setCredits(creditPayload); setActivationCodes(codesPayload.codes || []);
    } catch (caught) { setError(caught.message); } finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);

  function beginEdit(user) {
    setEditUser(user); setEditName(user.name || user.username || ""); setEditPassword(""); setError("");
  }
  async function updateUser(event) {
    event.preventDefault();
    if (!editUser) return;
    setUpdating(true); setError("");
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(editUser.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ name: editName, ...(editPassword ? { password: editPassword } : {}) }),
      });
      setEditUser(null); setEditPassword(""); await refresh();
    } catch (caught) { setError(caught.message); } finally { setUpdating(false); }
  }
  async function createActivation(event) {
    event.preventDefault(); setCreatingActivation(true); setNewActivationCode(null); setError("");
    try {
      const created = await apiRequest("/api/admin/activation-codes", { method: "POST", body: JSON.stringify(activationForm) });
      setNewActivationCode(created);
      setActivationForm((current) => ({ ...current, password: "" }));
      const payload = await apiRequest("/api/admin/activation-codes?limit=200"); setActivationCodes(payload.codes || []);
    } catch (caught) { setError(caught.message); } finally { setCreatingActivation(false); }
  }

  const userRows = useMemo(() => users.filter((user) => (status === "all" || user.status === status) && `${user.username || ""} ${user.name || ""} ${user.ip || ""}`.toLowerCase().includes(query.toLowerCase())), [users, status, query]);
  const eventRows = useMemo(() => events.filter((event) => (outcome === "all" || event.outcome === outcome) && (auditCategory === "all" || auditCategoryFor(event.action) === auditCategory) && `${event.actorName || ""} ${event.action || ""} ${event.ipAddress || ""} ${event.targetType || ""}`.toLowerCase().includes(query.toLowerCase())), [events, outcome, auditCategory, query]);
  const creditRows = useMemo(() => (credits.accounts || []).filter((account) => `${account.name || ""} ${account.username || ""}`.toLowerCase().includes(query.toLowerCase())), [credits.accounts, query]);
  const metrics = { total: users.length, admins: users.filter((user) => user.role === "admin").length, workspace: users.filter((user) => user.role !== "admin").length, failed: events.filter((event) => event.outcome === "failure").length };
  const go = (value) => { setSection(value); setQuery(""); setMobileNav(false); };

  return <div className="admin-app"><aside className={`admin-sidebar ${mobileNav ? "is-open" : ""}`}><header><Brand/><button className="admin-mobile-close" onClick={() => setMobileNav(false)}><X/></button><small>管理中心</small></header><nav>
    <button className={section === "overview" ? "active" : ""} onClick={() => go("overview")}><LayoutDashboard/><span>工作台概览</span></button>
    <button className={section === "accounts" ? "active" : ""} onClick={() => go("accounts")}><UsersRound/><span>账号管理</span></button>
    <button className={section === "audit" ? "active" : ""} onClick={() => go("audit")}><FileClock/><span>审计记录</span></button>
    <button className={section === "credits" ? "active" : ""} onClick={() => go("credits")}><WalletCards/><span>积分使用</span></button>
    <button className={section === "activation" ? "active" : ""} onClick={() => go("activation")}><Ticket/><span>激活码管理</span></button>
    <button className={section === "provider" ? "active" : ""} onClick={() => go("provider")}><Cloud/><span>模型服务商</span></button>
  </nav><footer><button onClick={exit}><ArrowLeft/><span>返回工作台</span></button><button onClick={logout}><LogOut/><span>退出登录</span></button><div><span className="admin-avatar">{authUserInitials(currentUser?.name)}</span><p><b>{currentUser?.name || "管理员"}</b><small>Administrator</small></p></div></footer></aside>
    {mobileNav && <button className="admin-sidebar-scrim" onClick={() => setMobileNav(false)} aria-label="关闭导航"/>}
    <main className="admin-main"><header className="admin-topbar"><button className="admin-menu" onClick={() => setMobileNav(true)}><Menu/></button><div><span>鲸鱼 AI</span><i/>管理后台</div><div><span className="admin-live"><i/>服务运行正常</span><button onClick={refresh} disabled={loading}><RefreshCw className={loading ? "auth-spin" : ""}/></button></div></header><div className="admin-content">
      {error && <div className="admin-error"><CircleAlert/><span>{error}</span><button onClick={() => setError("")}><X/></button></div>}
      {section === "overview" && <Overview {...{ metrics, users, events, go, loading }}/>}
      {section === "accounts" && <Accounts {...{ users: userRows, query, setQuery, status, setStatus, loading, beginEdit }}/>}
      {section === "audit" && <Audit {...{ events: eventRows, allEvents: events, query, setQuery, outcome, setOutcome, category: auditCategory, setCategory: setAuditCategory, loading, setDetail }}/>}
      {section === "credits" && <AdminCredits data={credits} accounts={creditRows} query={query} setQuery={setQuery} loading={loading}/>}
      {section === "activation" && <ActivationCodes {...{ codes: activationCodes, form: activationForm, setForm: setActivationForm, creating: creatingActivation, createActivation, newCode: newActivationCode }}/>}
      {section === "provider" && <><PageHeading eyebrow="PROVIDER CONNECTION" title="模型服务商" description="配置模型访问密钥、服务地址与默认模型"/><ProviderAdminPanel/></>}
    </div></main>
    {editUser && <div className="admin-modal-layer" onMouseDown={(event) => event.target === event.currentTarget && !updating && setEditUser(null)}><form className="admin-modal" onSubmit={updateUser}><header><div><span><KeyRound/></span><h2>编辑工作台账号</h2><p>修改固定工作台账号的显示名称或登录密码。</p></div><button type="button" disabled={updating} onClick={() => setEditUser(null)}><X/></button></header><label>登录账号<input readOnly value={editUser.username || "user"}/></label><label>显示名称<input required autoFocus value={editName} onChange={(event) => setEditName(event.target.value)} placeholder="请输入显示名称"/></label><label>新密码<input type="password" value={editPassword} onChange={(event) => setEditPassword(event.target.value)} placeholder="留空表示不修改"/><small>修改密码后，该账号已登录的会话将失效。</small></label><footer><button type="button" className="admin-modal-cancel" disabled={updating} onClick={() => setEditUser(null)}><X/>取消</button><button className="primary" disabled={updating || !editName.trim()}>{updating ? <LoaderCircle className="auth-spin"/> : <Check/>}{updating ? "正在保存" : "保存修改"}</button></footer></form></div>}
    {detail && <AuditDetail detail={detail} close={() => setDetail(null)}/>}
  </div>;
}

function Overview({ metrics, users, events, go, loading }) {
  const cards = [["固定账号", metrics.total, UsersRound, "blue"], ["管理员", metrics.admins, ShieldCheck, "amber"], ["工作台账号", metrics.workspace, UserCheck, "green"], ["失败操作", metrics.failed, CircleAlert, "red"]];
  return <><PageHeading eyebrow="OVERVIEW" title="工作台概览" description="查看固定账号状态与近期操作情况"/><section className="admin-metrics">{cards.map(([label, value, Icon, tone]) => <article key={label} className={tone}><span><Icon/></span><div><small>{label}</small><strong>{loading ? "—" : value}</strong></div></article>)}</section><section className="admin-overview-grid"><article className="admin-panel"><header><div><h2>固定访问账号</h2><p>系统仅保留管理员与一个工作台账号</p></div><button onClick={() => go("accounts")}>账号管理<ChevronRight/></button></header>{users.map((user) => <div className="admin-compact-row" key={user.id}><span className="admin-user-avatar">{authUserInitials(user.name || user.username)}</span><div><b>{user.name || user.username}</b><small>{user.role === "admin" ? "可访问管理后台与工作台" : "仅使用工作台功能"}</small></div><StatusBadge status={user.status}/></div>)}</article><article className="admin-panel"><header><div><h2>近期审计</h2><p>最近发生的登录与业务操作</p></div><button onClick={() => go("audit")}>查看全部<ChevronRight/></button></header>{events.slice(0, 6).map((event) => <div className="admin-compact-row audit" key={event.id}><span className={event.outcome === "success" ? "ok" : "fail"}>{event.outcome === "success" ? <Check/> : <CircleAlert/>}</span><div><b>{actionLabel(event.action)}</b><small>{event.actorName || "未登录用户"} · {formatDate(event.createdAt)}</small></div></div>)}{!events.length && <EmptyState title="暂无审计记录" description="账号和模型操作会显示在这里"/>}</article></section></>;
}

function Accounts({ users, query, setQuery, status, setStatus, loading, beginEdit }) {
  return <><PageHeading eyebrow="ACCOUNT MANAGEMENT" title="账号管理" description="系统固定使用一个管理员账号和一个工作台账号；工作台账号无法进入管理后台。"/><div className="admin-toolbar"><SearchBox value={query} onChange={setQuery} placeholder="搜索账号或显示名称"/><div className="admin-segments">{[["all", "全部"], ["admin", "管理员"], ["approved", "工作台账号"]].map(([value, label]) => <button className={status === value ? "active" : ""} onClick={() => setStatus(value)} key={value}>{label}</button>)}</div></div><section className="admin-table-shell"><div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>账号信息</th><th>状态</th><th>初始 IP</th><th>设备标识</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}><td><div className="admin-account-cell"><span>{authUserInitials(user.name || user.username)}</span><div><b>{user.name || user.username}</b><small>{user.role === "admin" ? "admin · Administrator" : "user · Workspace"}</small></div></div></td><td><StatusBadge status={user.status}/></td><td><code>{user.ip || "—"}</code></td><td><code className="admin-device-code" title={user.deviceId}>{user.deviceId || "—"}</code></td><td>{user.createdAt ? formatDate(user.createdAt) : "—"}</td><td><div className="admin-row-actions">{user.id === "workspace-user" ? <button onClick={() => beginEdit(user)}><KeyRound/>编辑资料与密码</button> : <span>内置管理员</span>}</div></td></tr>)}</tbody></table></div>{!loading && !users.length && <EmptyState title="没有匹配的账号" description="调整搜索词或筛选条件后再试"/>}</section></>;
}

function Audit({ events, allEvents, query, setQuery, outcome, setOutcome, category, setCategory, loading, setDetail }) {
  const [page, setPage] = useState(1), size = 25, total = Math.max(1, Math.ceil(events.length / size)), safePage = Math.min(page, total), rows = events.slice((safePage - 1) * size, safePage * size);
  const search = (value) => { setQuery(value); setPage(1); }, filterOutcome = (value) => { setOutcome(value); setPage(1); }, filterCategory = (value) => { setCategory(value); setPage(1); };
  return <><PageHeading eyebrow="AUDIT LOG" title="审计记录" description="按日志类型、结果、用户、IP 和操作目标组合筛选"/><div className="admin-audit-filters"><div className="admin-category-filters">{AUDIT_CATEGORIES.map(([value, label]) => <button className={category === value ? "active" : ""} onClick={() => filterCategory(value)} key={value}><span>{label}</span><em>{value === "all" ? allEvents.length : allEvents.filter((event) => auditCategoryFor(event.action) === value).length}</em></button>)}</div><div className="admin-toolbar"><SearchBox value={query} onChange={search} placeholder="搜索用户、操作、IP 或目标"/><div className="admin-segments">{[["all", "全部结果"], ["success", "成功"], ["failure", "失败"]].map(([value, label]) => <button className={outcome === value ? "active" : ""} onClick={() => filterOutcome(value)} key={value}>{label}</button>)}</div></div></div><section className="admin-table-shell"><div className="admin-table-scroll"><table className="admin-table admin-audit-table"><thead><tr><th>时间</th><th>分类</th><th>操作用户</th><th>操作事件</th><th>来源 IP</th><th>结果</th><th/></tr></thead><tbody>{rows.map((event) => <tr key={event.id} onClick={() => setDetail(event)}><td>{formatDate(event.createdAt)}</td><td><span className={`admin-category ${auditCategoryFor(event.action)}`}>{auditCategoryLabel(event.action)}</span></td><td><div className="admin-actor"><span>{authUserInitials(event.actorName || "系统")}</span><b>{event.actorName || "未登录用户"}</b></div></td><td><div><b>{actionLabel(event.action)}</b><small>{event.action}</small></div></td><td><code>{event.ipAddress || "—"}</code></td><td><span className={`admin-outcome ${event.outcome}`}><i/>{event.outcome === "success" ? "成功" : "失败"}</span></td><td><button aria-label="查看详情"><Eye/></button></td></tr>)}</tbody></table></div>{!loading && !events.length && <EmptyState title="没有匹配的审计记录" description="调整日志分类、搜索词或结果筛选后再试"/>}{events.length > 0 && <footer className="admin-pagination"><span>共 {events.length} 条 · 第 {safePage}/{total} 页</span><div><button disabled={safePage === 1} onClick={() => setPage(safePage - 1)}><ChevronLeft/></button><button disabled={safePage === total} onClick={() => setPage(safePage + 1)}><ChevronRight/></button></div></footer>}</section></>;
}

function AdminCredits({ data, accounts, query, setQuery, loading }) {
  const summary = data.summary || {};
  const cards = [["工作台共享积分", formatCredits(summary.balance), Coins, "blue"], ["累计消耗", formatCredits(summary.consumed), TrendingDown, "red"], ["今日消耗", formatCredits(summary.todayConsumed), Clock3, "amber"], ["操作账号", summary.accountCount ?? "—", WalletCards, "green"]];
  return <><PageHeading eyebrow="CREDIT USAGE" title="积分使用" description="所有账号共用同一余额，按实际操作人查看消耗、入账与流水"/><section className="admin-metrics admin-credit-metrics">{cards.map(([label, value, Icon, tone]) => <article className={tone} key={label}><span><Icon/></span><div><small>{label}</small><strong>{loading ? "—" : value}</strong></div></article>)}</section><div className="admin-toolbar admin-credit-toolbar"><SearchBox value={query} onChange={setQuery} placeholder="搜索姓名或账号"/><small>10 积分 = 1 元 · 共享余额不按账号重复汇总</small></div><section className="admin-table-shell"><div className="admin-table-scroll"><table className="admin-table admin-credit-table"><thead><tr><th>账号</th><th>账号状态</th><th>共享余额</th><th>该账号消耗</th><th>该账号入账</th><th>流水数量</th><th>最近变动</th></tr></thead><tbody>{accounts.map((account) => <tr key={account.userId}><td><div className="admin-account-cell"><span>{authUserInitials(account.name || account.username)}</span><div><b>{account.name || account.username}</b><small>{account.username || account.role}</small></div></div></td><td><StatusBadge status={account.status}/></td><td><strong className="admin-credit-balance">{formatCredits(account.balance)}</strong></td><td className="admin-credit-negative">−{formatCredits(account.consumed)}</td><td className="admin-credit-positive">+{formatCredits(account.credited)}</td><td>{account.ledgerCount}</td><td>{formatDate(account.lastActivityAt || account.updatedAt)}</td></tr>)}</tbody></table></div>{!loading && !accounts.length && <EmptyState title="没有匹配的操作账号" description="调整搜索词后再试"/>}</section><section className="admin-panel admin-ledger-panel"><header><div><h2>近期积分流水</h2><p>模型调用扣费、兑换、赠送和调整均保留来源记录</p></div></header><div className="admin-global-ledger">{(data.ledger || []).slice(0, 40).map((entry) => <div key={entry.id}><span className={entry.delta >= 0 ? "positive" : "negative"}>{entry.delta >= 0 ? "+" : "−"}{formatCredits(Math.abs(entry.delta))}</span><p><b>{entry.description || "积分变动"}</b><small>{entry.userName || entry.username || entry.userId} · {formatDate(entry.createdAt)}</small></p><em>余额 {formatCredits(entry.balanceAfter)}</em></div>)}{!loading && !(data.ledger || []).length && <EmptyState title="暂无积分流水" description="模型调用或积分兑换后会显示在这里"/>}</div></section></>;
}

function ActivationCodes({ codes, form, setForm, creating, createActivation, newCode }) {
  return <><PageHeading eyebrow="SIGNED LICENSES" title="激活码管理" description="生成带数字签名的积分许可证；客户端可在本地验签，无需查询签发数据库"/><form className="admin-activation-builder" onSubmit={createActivation}><header><span><ShieldCheck/></span><div><h2>签发积分许可证</h2><p>正数充值，负数扣减（如 -2000）；余额不足时不扣减。旧版客户端须更新后才能兑换负数码。</p></div></header><div><label>积分数量<input required type="text" name="credit-amount" autoComplete="off" spellCheck={false} aria-describedby="credit-amount-help" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} placeholder="例如 100 或 -2000…"/><small id="credit-amount-help" role="status">{Number(form.amount) < 0 ? `兑换后扣减 ${formatCredits(Math.abs(Number(form.amount)))} 积分` : "正数增加积分，负数扣回积分"}</small></label><label>可兑换次数<input required type="number" min="1" max="100000" value={form.maxRedemptions} onChange={(event) => setForm((current) => ({ ...current, maxRedemptions: event.target.value }))}/></label><label>有效期<input required type="datetime-local" value={form.expiresAt} onChange={(event) => setForm((current) => ({ ...current, expiresAt: event.target.value }))}/></label><label>签发密码<input required type="password" autoComplete="current-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} placeholder="每次签发均需验证"/></label><button className="admin-primary" disabled={creating}>{creating ? <LoaderCircle className="auth-spin"/> : <ShieldCheck/>}签发许可证</button></div></form>{newCode && <section className="admin-new-code"><div><CheckCircle2/><span><b>签名许可证已生成</b><small>请立即复制保存；关闭或刷新后无法再次查看完整内容。</small></span></div><code title={newCode.code}>{newCode.code}</code><button type="button" onClick={() => navigator.clipboard?.writeText(newCode.code)}><Copy/>复制</button><em>{newCode.amount < 0 ? "扣减 " : "增加 "}{formatCredits(Math.abs(newCode.amount))} 积分 · 最多 {newCode.maxRedemptions} 次 · 有效至 {formatDate(newCode.expiresAt)}</em></section>}<section className="admin-table-shell admin-code-table"><div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>许可证</th><th>积分额度</th><th>本机兑换进度</th><th>有效期</th><th>状态</th><th>签发时间</th></tr></thead><tbody>{codes.map((code) => { const expired = code.expiresAt && new Date(code.expiresAt) <= new Date(), exhausted = code.redeemedCount >= code.maxRedemptions, active = code.active && !expired && !exhausted, signed = String(code.codeHint || "").length > 4; return <tr key={code.id}><td><code>{signed ? "WHALE-L1.••••." : "WHALE-••••-"}{code.codeHint}</code></td><td><strong className={code.amount < 0 ? "admin-credit-negative" : "admin-credit-balance"}>{code.amount < 0 ? "扣减 " : "+"}{formatCredits(Math.abs(code.amount))}</strong></td><td>{code.redeemedCount} / {code.maxRedemptions}</td><td>{code.expiresAt ? formatDate(code.expiresAt) : "长期有效"}</td><td><span className={`admin-status ${active ? "success" : "muted"}`}><i/>{active ? "可兑换" : expired ? "已过期" : exhausted ? "已兑完" : "已停用"}</span></td><td>{formatDate(code.createdAt)}</td></tr>; })}</tbody></table></div>{!codes.length && <EmptyState title="暂无许可证" description="签发记录会显示在这里"/>}</section></>;
}

function AuditDetail({ detail, close }) {
  return <div className="admin-drawer-layer" onMouseDown={(event) => event.target === event.currentTarget && close()}><aside className="admin-drawer"><header><div><span>审计详情</span><h2>{detail.action}</h2></div><button onClick={close}><X/></button></header><div className="admin-drawer-body"><span className={`admin-outcome ${detail.outcome}`}><i/>{detail.outcome === "success" ? "成功" : "失败"}</span><dl><dt>日志分类</dt><dd>{auditCategoryLabel(detail.action)}</dd><dt>发生时间</dt><dd>{formatDate(detail.createdAt)}</dd><dt>操作用户</dt><dd>{detail.actorName || "未登录用户"}</dd><dt>来源 IP</dt><dd>{detail.ipAddress || "—"}</dd><dt>设备标识</dt><dd>{detail.deviceId || "—"}</dd><dt>目标类型</dt><dd>{detail.targetType || "—"}</dd><dt>目标 ID</dt><dd>{detail.targetId || "—"}</dd></dl>{detail.errorMessage && <section className="admin-drawer-error"><b>失败原因</b><p>{detail.errorMessage}</p></section>}<section><b>安全参数摘要</b><pre>{JSON.stringify(detail.details || {}, null, 2)}</pre></section></div></aside></div>;
}

function auditCategoryFor(action = "") {
  if (action.startsWith("auth.")) return "login";
  if (action.startsWith("model.")) return "model";
  if (action.startsWith("account.") || action.startsWith("admin.account.") || action === "user.create" || action.startsWith("device.identity.")) return "accounts";
  if (action.startsWith("credits.")) return "credits";
  if (/^(asset|material|character|data_collection|long_video|digital_human|video_run|image_run|audio_transcription_run|conversation)\./.test(action) || action === "video.material.upload") return "data";
  return "other";
}
function auditCategoryLabel(action) { return AUDIT_CATEGORIES.find(([value]) => value === auditCategoryFor(action))?.[1] || "其他"; }
function actionLabel(action = "") {
  const map = {
    "auth.login": "账号登录", "auth.logout": "退出登录", "auth.login.denied": "登录被拒绝",
    "auth.admin.local_shortcut": "本机快捷登录", "auth.admin.local_shortcut.denied": "快捷登录被拒绝",
    "account.register": "账号注册", "admin.account.create": "管理员创建账号",
    "admin.account.approved": "批准账号", "admin.account.disabled": "停用账号", "admin.account.deleted": "删除账号", "admin.account.update": "修改账号资料",
    "credits.redeem": "兑换激活码", "credits.activation_code.create": "生成激活码",
    "model.text.generate": "文本模型调用", "model.image.generate": "图像模型调用",
    "model.video.generate": "视频模型调用", "model.audio.transcribe": "音频转文字",
  };
  return map[action] || action.replaceAll(".", " / ");
}
function formatCredits(value) { return Number(value || 0).toLocaleString("zh-CN", { maximumFractionDigits: 6 }); }
function formatDate(value) { if (!value) return "—"; try { return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(value)); } catch { return value; } }
