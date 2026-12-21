import { useEffect, useRef, useState } from "react";
import "./settings-surface.css";
import { StorageSettings } from './StorageSettings.jsx';
import { DesktopDataManager } from './DesktopDataManager.jsx';
import { SoftwareLicenseSettings } from './SoftwareLicenseSettings.jsx';
import { creditLedgerLabel } from "../shared/credit-ledger-label.mjs";
import {
  AudioLines, BadgeCheck, Check, CircleHelp, Database, ExternalLink,
  Image as ImageIcon, KeyRound, LoaderCircle, LockKeyhole, MessageSquareText,
  RefreshCw, Save, Server, ShieldCheck, Sparkles, Video, Coins, Ticket,
} from "lucide-react";
import {
  apiRequest, getProvider, getCredits, redeemCreditCode,
} from "./api.js";

const EMPTY_PROVIDER = {
  name: "阿里云百炼",
  baseUrl: "https://ws-oqhnp6f6zytzcq63.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  workspaceId: "ws-oqhnp6f6zytzcq63",
  defaultModel: "qwen3.8-flash",
  apiKey: "",
  hasApiKey: false,
};

const SECTION_META = {
  license: { title: '软件授权', description: '查看本机 ID、授权期限与激活记录，添加新的激活证明。' },
  storage: { title: "存储占用与清理", description: "查看服务端存储占用，清理不再使用的本地文件。" },
  local: { title: "本地数据", description: "查看当前服务保存的对话、消息与生成记录。" },
  credits: { title: "积分与激活码", description: "查看工作台积分余额、兑换激活码与积分流水。" },
};


function formatBytes(value) {
  if (!Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

export function ProviderAdminPanel() {
  const [provider, setProvider] = useState(EMPTY_PROVIDER);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    getProvider().then((data) => setProvider({ ...EMPTY_PROVIDER, ...data, apiKey: "" }))
      .catch((error) => setTestResult({ ok: false, error: error.message }));
  }, []);

  function update(field, value) {
    setProvider((current) => ({ ...current, [field]: value }));
  }

  async function save() {
    setSaving(true);
    setTestResult(null);
    try {
      const result = await apiRequest("/api/settings/provider", { method: "PUT", body: JSON.stringify(provider) });
      setProvider((current) => ({ ...current, ...result, apiKey: "" }));
      setTestResult({ ok: true, kind: "saved" });
    } catch (error) {
      setTestResult({ ok: false, error: error.message });
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await apiRequest("/api/settings/provider/test", { method: "POST", body: JSON.stringify(provider) });
      setTestResult(result);
    } catch (error) {
      setTestResult({ ok: false, error: error.message });
    } finally {
      setTesting(false);
    }
  }

  return <div className="admin-provider-panel"><ProviderSettings
    provider={provider} update={update} saving={saving} testing={testing}
    testResult={testResult} save={save} testConnection={testConnection}
  /></div>;
}

export function SettingsPage({ notify }) {
  const [activeSection, setActiveSection] = useState("local");
  const [localData, setLocalData] = useState(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [showDataManager, setShowDataManager] = useState(false);
  const dataManagerHost = useRef(null), dataManagerEntry = useRef(null), dataManagerOpened = useRef(false);
  const canManageDesktopData = window.location.protocol === 'file:' && typeof window.desktopApp?.storage?.apply === 'function';
  async function openDataFolder() {
    setOpeningFolder(true);
    try {
      const result = canManageDesktopData
        ? await window.desktopApp.storage.open()
        : await apiRequest('/api/storage/open-folder', { method: 'POST' });
      if (result?.error) throw new Error(result.error);
    } catch (error) { notify(error.message || '无法打开数据文件夹'); }
    finally { setOpeningFolder(false); }
  }
  const [credits, setCredits] = useState(null);
  const [creditsLoading, setCreditsLoading] = useState(false);
  const [redeemCode, setRedeemCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);

  useEffect(() => {
    refreshLocalData(false);
    refreshCredits(false);
  }, []);

  useEffect(() => {
    if (activeSection !== "local") return;
    if (showDataManager) {
      dataManagerOpened.current = true;
      const heading = dataManagerHost.current?.querySelector('.desktop-data-heading h2');
      if (heading) { heading.tabIndex = -1; heading.focus(); }
    } else if (dataManagerOpened.current) {
      dataManagerEntry.current?.focus();
      dataManagerOpened.current = false;
    }
  }, [activeSection, showDataManager]);

  async function refreshLocalData(showNotice = true) {
    setLocalLoading(true);
    try {
      const result = await apiRequest("/api/health");
      setLocalData(result);
      if (showNotice) notify("本地数据统计已刷新");
    } catch (error) {
      if (showNotice) notify(error.message);
    } finally {
      setLocalLoading(false);
    }
  }

  async function refreshCredits(showNotice = true) {
    setCreditsLoading(true);
    try {
      const result = await getCredits(30);
      setCredits(result);
      if (showNotice) notify("积分余额已刷新");
    } catch (error) {
      if (showNotice) notify(error.message);
    } finally {
      setCreditsLoading(false);
    }
  }

  async function redeem() {
    if (!redeemCode.trim()) return notify("请输入激活码");
    setRedeeming(true);
    try {
      const result = await redeemCreditCode(redeemCode);
      setRedeemCode("");
      setCredits((current) => ({ ...(current || {}), account: result.account, ledger: [
        ...(current?.ledger || []),
      ] }));
      await refreshCredits(false);
      notify(result.amount < 0 ? `兑换成功，扣减 ${Math.abs(result.amount)} 积分` : `兑换成功，到账 ${result.amount} 积分`);
    } catch (error) {
      notify(error.message);
    } finally {
      setRedeeming(false);
    }
  }

  const meta = SECTION_META[activeSection];
  const stats = localData?.stats || {};
  const databasePath = localData?.database || '';
  const dataDirectory = databasePath.replace(/[^\\/]+$/, '');
  const displayDirectory = /[\\/]AppData[\\/]Roaming[\\/]whaleops[\\/]$/i.test(dataDirectory)
    ? '%APPDATA%\\whaleops\\' : dataDirectory;

  return <div className="settings-page-layout">
    <aside className="settings-nav-panel">
      <div><h2>应用设置</h2><p>数据与工作台积分</p></div>
      <nav>
        <button className="settings-admin-entry" onClick={() => window.dispatchEvent(new Event('yingyan:admin'))}><LockKeyhole/><span><b>管理员登录</b><small>账号、服务商与审计</small></span></button>
        <button className={activeSection === 'license' ? 'active' : ''} onClick={() => setActiveSection('license')}><ShieldCheck/><span><b>软件授权</b><small>本机 ID 与使用期限</small></span></button>
        <button className={activeSection === "local" ? "active" : ""} onClick={() => setActiveSection("local")}><Database/><span><b>本地数据</b><small>对话与运行数据</small></span></button>
        <button className={activeSection === "storage" ? "active" : ""} onClick={() => setActiveSection("storage")}><Database/><span><b>存储占用与清理</b><small>文件占用与安全清理</small></span></button>
        <button className={activeSection === "credits" ? "active" : ""} onClick={() => setActiveSection("credits")}><Coins/><span><b>积分与激活码</b><small>余额与兑换记录</small></span></button>
      </nav>
      <div className="settings-local-note"><Database/><p><b>数据存储</b><small>配置与记录保存在当前服务的 SQLite 数据库。</small></p></div>
    </aside>

    <section className="settings-content-panel">
      <header>
        <div><h2>{meta.title}</h2><p>{meta.description}</p></div>
        {activeSection === "local" && <button type="button" disabled={localLoading} onClick={() => refreshLocalData()}>{localLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}刷新统计</button>}
        {activeSection === "credits" && <button type="button" disabled={creditsLoading} onClick={() => refreshCredits()}>{creditsLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}刷新余额</button>}
      </header>

      {activeSection === "storage" && <StorageSettings notify={notify}/>}
      {activeSection === 'license' && <SoftwareLicenseSettings/>}
      {activeSection === "local" && <div className="local-data-view">
        <article className="local-database-card">
          <header><span><Database/></span><div><h3>SQLite 数据库</h3><p>模型调用记录由本地 API 实时写入。</p></div><b className={localData?.ok ? "ready" : ""}>{localData?.ok ? "运行正常" : "等待连接"}</b></header>
          <div className="local-path-row"><span>数据目录</span><code title={dataDirectory}>{displayDirectory || "正在读取本地存储位置…"}</code><small title="数据库文件大小">{formatBytes(stats.databaseBytes)}</small><button type="button" className="local-open-folder" disabled={openingFolder} onClick={openDataFolder} title="打开当前服务的数据文件夹">{openingFolder ? <LoaderCircle size={16} /> : <ExternalLink size={16} />}{openingFolder ? '正在打开…' : '打开文件夹'}</button></div>
        </article>
        {canManageDesktopData && <section className="settings-data-management" ref={dataManagerHost}>
          {showDataManager ? <DesktopDataManager onClose={() => setShowDataManager(false)} onChanged={() => { refreshLocalData(false); notify('数据目录已更新'); }}/>
            : <div className="settings-data-management-entry"><div><h3>数据目录与旧版迁移</h3><p>迁移是可选操作。原目录可继续使用，不会自动合并不同数据库。</p></div><button type="button" ref={dataManagerEntry} onClick={() => setShowDataManager(true)}><Database aria-hidden="true"/>管理数据目录</button></div>}
        </section>}

        <section className="local-stats-grid" aria-label="本地记录统计">
          <StatCard icon={<MessageSquareText/>} label="文字对话" value={stats.conversations} table={`包含 ${stats.messages ?? "—"} 条消息`}/>
          <StatCard icon={<Sparkles/>} label="文字调用" value={stats.modelRuns} table="次调用记录"/>
          <StatCard icon={<AudioLines/>} label="音频转写" value={stats.audioTranscriptionRuns} table="条识别记录"/>
          <StatCard icon={<ImageIcon/>} label="图像调用" value={stats.imageRuns} table="次调用记录"/>
          <StatCard icon={<Video/>} label="视频调用" value={stats.videoRuns} table="次调用记录"/>
        </section>

        <section className="local-policy-grid">
          <article><Database/><div><b>统一保存</b><p>记录保存在运行服务的设备上；通过局域网访问时，不会保存到访问设备。</p></div></article>
          <article><ShieldCheck/><div><b>记录与文件</b><p>删除记录不会删除账单或自动退款。本地文件是否删除，以删除时确认的选项为准。</p></div></article>
          <article><RefreshCw/><div><b>实时统计</b><p>刷新后直接读取当前 SQLite，不使用前端模拟数据或缓存数字。</p></div></article>
        </section>
      </div>}

      {activeSection === "credits" && <CreditsSettings
        credits={credits} redeemCode={redeemCode} setRedeemCode={setRedeemCode}
        redeeming={redeeming} redeem={redeem} refreshCredits={refreshCredits}
      />}
    </section>
  </div>;
}

function CreditsSettings({ credits, redeemCode, setRedeemCode, redeeming, redeem }) {
  const account = credits?.account;
  const ledger = credits?.ledger || [];
  return <div className="credits-settings-view">
    <section className="credit-balance-card">
      <div className="credit-balance-icon"><Coins/></div>
      <div><span>工作台共享积分</span><strong>{account ? account.balance.toLocaleString(undefined, { maximumFractionDigits: 6 }) : "—"}</strong></div>
      <div className="credit-redeem-form"><label><Ticket aria-hidden="true"/><input aria-label="积分激活码或礼品卡" name="credit-code" autoComplete="off" spellCheck={false} value={redeemCode} onChange={(event) => setRedeemCode(event.target.value)} placeholder="输入产品激活码 / 礼品卡"/></label><button type="button" className="primary-action" disabled={redeeming} onClick={redeem}>{redeeming ? <LoaderCircle className="rotating"/> : <Check/>}兑换</button></div>
    </section>
    <section className="credit-columns credit-ledger-only">
      <article className="credit-panel"><header><div><h3>最近积分流水</h3><p>模型调用、初始赠送和激活码兑换都会记录在这里。</p></div></header>{ledger.length ? <div className="credit-ledger-list">{ledger.map((entry) => <div className="credit-ledger-row" key={entry.id}><span className={`credit-ledger-sign ${entry.delta >= 0 ? "positive" : "negative"}`}>{entry.delta >= 0 ? "+" : "−"}{Math.abs(entry.delta).toLocaleString(undefined, { maximumFractionDigits: 6 })}</span><div><b>{creditLedgerLabel(entry)}</b><small>{new Date(entry.createdAt).toLocaleString()} · 余额 {entry.balanceAfter}</small></div></div>)}</div> : <div className="credit-empty">暂无流水记录</div>}</article>
    </section>
  </div>;
}

function StatCard({ icon, label, value, table }) {
  return <article><span>{icon}</span><p><b>{label}</b><strong>{value ?? "—"}</strong><small>{table}</small></p></article>;
}

function ProviderSettings({ provider, update, saving, testing, testResult, save, testConnection }) {
  return <>
    <article className="provider-card">
      <div className="provider-card-head">
        <span className="provider-logo"><Sparkles/></span>
        <div><h3>{provider.name || "阿里云百炼"}</h3><p>服务商适配模板 · 华北 2（北京）</p></div>
        <span className={`provider-status ${provider.hasApiKey ? "ready" : ""}`}>{provider.hasApiKey ? <><BadgeCheck/>已配置</> : <><CircleHelp/>待配置</>}</span>
      </div>
      <div className="provider-form">
        <label><span>服务商名称</span><input value={provider.name} onChange={(event) => update("name", event.target.value)} placeholder="例如：阿里云百炼"/></label>
        <label><span>Workspace ID</span><input value={provider.workspaceId} onChange={(event) => update("workspaceId", event.target.value)} placeholder="ws-xxxxxxxxxxxxxxxx"/></label>
        <label className="full"><span>OpenAI 兼容地址</span><div className="input-with-icon"><Server/><input value={provider.baseUrl} onChange={(event) => update("baseUrl", event.target.value)} placeholder="https://.../compatible-mode/v1"/></div></label>
        <label><span>默认文字模型</span><input value={provider.defaultModel} onChange={(event) => update("defaultModel", event.target.value)} placeholder="qwen3.8-flash"/></label>
        <label><span>API Key</span><div className="input-with-icon"><KeyRound/><input type="password" autoComplete="new-password" value={provider.apiKey} onChange={(event) => update("apiKey", event.target.value)} placeholder={provider.hasApiKey ? "已配置 · 留空将保留原 Key" : "请输入 API Key"}/></div></label>
      </div>
      <div className="provider-security-note"><LockKeyhole/><p><b>Key 保存后不会回传到前端</b><small>保存时使用本机随机密钥和 AES-256-GCM 加密，只由本地 API 服务在请求模型时解密。</small></p></div>
      {testResult && <div className={`provider-test-result ${testResult.ok ? "success" : "error"}`}>
        {testResult.ok ? <Check/> : <CircleHelp/>}
        <p><b>{testResult.ok ? (testResult.kind === "saved" ? "服务商设置已保存" : "服务连接正常") : "连接测试失败"}</b><small>{testResult.ok ? (testResult.kind === "saved" ? "API Key 已加密存储，新的模型调用将使用当前配置。" : `检测到 ${testResult.modelCount} 个模型；默认模型 ${testResult.defaultModelAvailable ? "可用" : "未在列表中"}。`) : testResult.error}</small></p>
      </div>}
      <footer>
        <a href="https://bailian.console.aliyun.com/cn-beijing#/api-key" target="_blank" rel="noreferrer">百炼控制台<ExternalLink/></a>
        <div><button type="button" className="secondary" disabled={testing || saving} onClick={testConnection}>{testing ? <LoaderCircle className="rotating"/> : <RefreshCw/>}测试连接</button><button type="button" className="primary-action" disabled={saving || testing} onClick={save}>{saving ? <LoaderCircle className="rotating"/> : <Save/>}保存设置</button></div>
      </footer>
    </article>
    <section className="settings-summary-grid">
      <article><span><Sparkles/></span><p><b>默认模型</b><strong>{provider.defaultModel || "qwen3.8-flash"}</strong><small>文字工具默认选中；音频等工具使用各自模板中的模型目录。</small></p></article>
      <article><span><Database/></span><p><b>数据位置</b><strong>本机 SQLite</strong><small>聊天记录与服务配置保存在应用数据目录。</small></p></article>
      <article><span><ShieldCheck/></span><p><b>安全状态</b><strong>{provider.hasApiKey ? "Key 已加密" : "等待配置 Key"}</strong><small>页面和日志均不会显示完整密钥。</small></p></article>
    </section>
  </>;
}
