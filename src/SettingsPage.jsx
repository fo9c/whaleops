import { useEffect, useState } from "react";
import {
  AudioLines, BadgeCheck, Check, CircleHelp, Cloud, Database, ExternalLink, FileText,
  Image as ImageIcon, KeyRound, LoaderCircle, LockKeyhole, MessageSquareText,
  Plus, RefreshCw, Save, Server, ShieldCheck, Sparkles, Video, Coins, Ticket,
} from "lucide-react";
import {
  apiRequest, getProvider, getCredits, redeemCreditCode,
  createCreditActivationCode, getCreditActivationCodes, getAuthSession,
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
  provider: { eyebrow: "PROVIDER CONNECTION", title: "模型服务商", description: "统一配置访问密钥；各工具按当前服务商加载专属接口、模型与参数模板。" },
  local: { eyebrow: "LOCAL STORAGE", title: "本地数据", description: "查看本机数据库位置，以及对话、消息和各类模型调用记录。" },
  security: { eyebrow: "SECURITY & PRIVACY", title: "安全与隐私", description: "了解密钥、本地记录和外部模型请求的存储边界。" },
  credits: { eyebrow: "CREDITS & BILLING", title: "积分与激活码", description: "查看当前余额、兑换激活码，并了解本地模型调用的计费规则。" },
};

const CREDIT_LABELS = {
  "model.text.generate": "文本模型",
  "model.audio.transcribe": "音频 / 视频转写",
  "model.audio.realtime.start": "实时听写",
  "model.image.generate": "图像生成",
  "model.image.decompose": "图片拆解",
  "model.video.generate": "视频生成",
};

function creditRuleSummary(item) {
  const modelOverrides = Object.keys(item.modelOverrides || {});
  const overrideNote = modelOverrides.length ? ` · 已配置 ${modelOverrides.length} 个模型覆盖` : "";
  if (item.perSecondPoints != null) return `${item.perSecondPoints} 积分/秒，按分辨率倍率计算${overrideNote}`;
  if (item.perProviderCallPoints != null) return `${item.perProviderCallPoints} 积分/次视觉调用${overrideNote}`;
  if (item.perMinutePoints != null) return `最低 ${item.basePoints} 积分，${item.perMinutePoints} 积分/分钟${overrideNote}`;
  if (item.basePoints != null) return `${item.basePoints} 积分/次${overrideNote}`;
  return `${item.description || "按实际参数计费"}${overrideNote}`;
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

export function SettingsPage({ notify }) {
  const [provider, setProvider] = useState(EMPTY_PROVIDER);
  const [activeSection, setActiveSection] = useState("provider");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [localData, setLocalData] = useState(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [credits, setCredits] = useState(null);
  const [creditsLoading, setCreditsLoading] = useState(false);
  const [redeemCode, setRedeemCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [activationCodes, setActivationCodes] = useState([]);
  const [activationForm, setActivationForm] = useState({ amount: "10", maxRedemptions: "1", expiresAt: "" });
  const [creatingActivation, setCreatingActivation] = useState(false);
  const [newActivationCode, setNewActivationCode] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);

  useEffect(() => {
    getProvider().then((data) => setProvider({ ...EMPTY_PROVIDER, ...data, apiKey: "" }))
      .catch((error) => notify(`设置服务暂不可用：${error.message}`));
    refreshLocalData(false);
    refreshCredits(false);
    getAuthSession().then((data) => setCurrentUser(data.user || null)).catch(() => {});
  }, []);

  function update(field, value) {
    setProvider((current) => ({ ...current, [field]: value }));
  }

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
      if (result?.account?.userId) {
        getCreditActivationCodes(20).then((payload) => setActivationCodes(payload.codes || [])).catch(() => setActivationCodes([]));
      }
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
      notify(`兑换成功，到账 ${result.amount} 积分`);
    } catch (error) {
      notify(error.message);
    } finally {
      setRedeeming(false);
    }
  }

  async function createActivation() {
    setCreatingActivation(true);
    setNewActivationCode(null);
    try {
      const result = await createCreditActivationCode(activationForm);
      setNewActivationCode(result);
      setActivationCodes((current) => [{ ...result, redeemedCount: 0, active: true, createdAt: new Date().toISOString() }, ...current]);
      notify("激活码已生成；明文只在这里显示一次");
    } catch (error) {
      notify(error.message);
    } finally {
      setCreatingActivation(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const result = await apiRequest("/api/settings/provider", { method: "PUT", body: JSON.stringify(provider) });
      setProvider({ ...provider, ...result, apiKey: "" });
      setTestResult(null);
      notify("服务商设置已保存，API Key 已加密存储");
    } catch (error) {
      notify(error.message);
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
      notify(`连接成功，共读取 ${result.modelCount} 个可用模型`);
    } catch (error) {
      setTestResult({ ok: false, error: error.message });
      notify(error.message);
    } finally {
      setTesting(false);
    }
  }

  const meta = SECTION_META[activeSection];
  const stats = localData?.stats || {};

  return <div className="settings-page-layout">
    <aside className="settings-nav-panel">
      <div><span>SETTINGS</span><h2>应用设置</h2><p>管理本地应用与外部服务连接。</p></div>
      <nav>
        <button className="settings-admin-entry" onClick={() => window.dispatchEvent(new Event('yingyan:admin'))}><LockKeyhole/><span><b>管理员登录</b><small>账号审批与审计记录</small></span></button>
        <button className={activeSection === "provider" ? "active" : ""} onClick={() => setActiveSection("provider")}><Cloud/><span><b>模型服务商</b><small>API Key 与默认模型</small></span></button>
        <button className={activeSection === "local" ? "active" : ""} onClick={() => setActiveSection("local")}><Database/><span><b>本地数据</b><small>对话与运行数据</small></span></button>
        <button className={activeSection === "security" ? "active" : ""} onClick={() => setActiveSection("security")}><ShieldCheck/><span><b>安全与隐私</b><small>本机加密存储</small></span></button>
        <button className={activeSection === "credits" ? "active" : ""} onClick={() => setActiveSection("credits")}><Coins/><span><b>积分与激活码</b><small>余额与兑换记录</small></span></button>
      </nav>
      <div className="settings-local-note"><Database/><p><b>本地运行模式</b><small>配置和记录保存在本机 SQLite，不上传到平台服务器。</small></p></div>
    </aside>

    <section className="settings-content-panel">
      <header>
        <div><span>{meta.eyebrow}</span><h2>{meta.title}</h2><p>{meta.description}</p></div>
        {activeSection === "provider" && <button type="button" onClick={() => notify("当前版本支持一个激活服务商，后续可扩展多服务商路由")}><Plus/>添加服务商</button>}
        {activeSection === "local" && <button type="button" disabled={localLoading} onClick={() => refreshLocalData()}>{localLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}刷新统计</button>}
        {activeSection === "credits" && <button type="button" disabled={creditsLoading} onClick={() => refreshCredits()}>{creditsLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}刷新余额</button>}
      </header>

      {activeSection === "provider" && <ProviderSettings
        provider={provider} update={update} saving={saving} testing={testing}
        testResult={testResult} save={save} testConnection={testConnection}
      />}

      {activeSection === "local" && <div className="local-data-view">
        <article className="local-database-card">
          <header><span><Database/></span><div><h3>SQLite 数据库</h3><p>模型调用记录由本地 API 实时写入。</p></div><b className={localData?.ok ? "ready" : ""}>{localData?.ok ? "运行正常" : "等待连接"}</b></header>
          <div className="local-path-row"><span>数据库文件</span><code>{localData?.database || "正在读取本地存储位置…"}</code><small>{formatBytes(stats.databaseBytes)}</small></div>
        </article>

        <section className="local-stats-grid" aria-label="本地记录统计">
          <StatCard icon={<MessageSquareText/>} label="对话" value={stats.conversations} table="conversations"/>
          <StatCard icon={<FileText/>} label="消息" value={stats.messages} table="messages"/>
          <StatCard icon={<Sparkles/>} label="文字调用" value={stats.modelRuns} table="model_runs"/>
          <StatCard icon={<AudioLines/>} label="音频转写" value={stats.audioTranscriptionRuns} table="audio_transcription_runs"/>
          <StatCard icon={<ImageIcon/>} label="图像调用" value={stats.imageRuns} table="image_runs"/>
          <StatCard icon={<Video/>} label="视频调用" value={stats.videoRuns} table="video_runs"/>
        </section>

        <section className="local-policy-grid">
          <article><Database/><div><b>完整运行记录</b><p>对话消息、原始请求、响应摘要、Token 与耗时指标均保存在本机。</p></div></article>
          <article><ShieldCheck/><div><b>关联删除</b><p>在文字工具删除对话时，对应消息和模型运行记录会一并删除。</p></div></article>
          <article><RefreshCw/><div><b>实时统计</b><p>刷新后直接读取当前 SQLite，不使用前端模拟数据或缓存数字。</p></div></article>
        </section>
      </div>}

      {activeSection === "security" && <div className="security-settings-view">
        <section className="settings-summary-grid">
          <article><span><LockKeyhole/></span><p><b>API Key</b><strong>AES-256-GCM</strong><small>密钥加密后写入本机，保存后不再回传前端。</small></p></article>
          <article><span><Database/></span><p><b>业务记录</b><strong>仅保存在本机</strong><small>对话与运行记录不会同步到平台服务器。</small></p></article>
          <article><span><Cloud/></span><p><b>模型请求</b><strong>发送至所选服务商</strong><small>只有调用模型时，当前请求内容才会发送到配置的接口。</small></p></article>
        </section>
        <article className="security-boundary-card"><ShieldCheck/><div><h3>数据边界</h3><p>应用配置与历史记录由本地后端管理；前端看不到已保存的完整 API Key。模型输入、附件和历史消息仍会按你的请求发送给当前选中的模型服务商，请避免提交不应外发的敏感数据。</p></div></article>
      </div>}

      {activeSection === "credits" && <CreditsSettings
        credits={credits} redeemCode={redeemCode} setRedeemCode={setRedeemCode}
        redeeming={redeeming} redeem={redeem} refreshCredits={refreshCredits}
        isAdmin={currentUser?.role === "admin"} activationCodes={activationCodes}
        activationForm={activationForm} setActivationForm={setActivationForm}
        creatingActivation={creatingActivation} createActivation={createActivation}
        newActivationCode={newActivationCode}
      />}
    </section>
  </div>;
}

function CreditsSettings({ credits, redeemCode, setRedeemCode, redeeming, redeem, isAdmin, activationCodes, activationForm, setActivationForm, creatingActivation, createActivation, newActivationCode }) {
  const account = credits?.account;
  const pricing = Array.isArray(credits?.pricing) ? credits.pricing : (credits?.pricing?.pricing || []);
  const ledger = credits?.ledger || [];
  return <div className="credits-settings-view">
    <section className="credit-balance-card">
      <div className="credit-balance-icon"><Coins/></div>
      <div><span>当前可用积分</span><strong>{account ? account.balance.toLocaleString(undefined, { maximumFractionDigits: 6 }) : "—"}</strong><small>{account?.currency || "CNY"} · 1 积分 = 1 元</small></div>
      <div className="credit-redeem-form"><label><Ticket/><input value={redeemCode} onChange={(event) => setRedeemCode(event.target.value)} onKeyDown={(event) => event.key === "Enter" && redeem()} placeholder="输入产品激活码 / 礼品卡"/></label><button type="button" className="primary-action" disabled={redeeming} onClick={redeem}>{redeeming ? <LoaderCircle className="rotating"/> : <Check/>}兑换</button></div>
    </section>
    <section className="credit-columns">
      <article className="credit-panel"><header><div><h3>最近积分流水</h3><p>模型调用、初始赠送和激活码兑换都会记录在这里。</p></div></header>{ledger.length ? <div className="credit-ledger-list">{ledger.map((entry) => <div className="credit-ledger-row" key={entry.id}><span className={`credit-ledger-sign ${entry.delta >= 0 ? "positive" : "negative"}`}>{entry.delta >= 0 ? "+" : "−"}{Math.abs(entry.delta).toLocaleString(undefined, { maximumFractionDigits: 6 })}</span><div><b>{entry.description || "积分变动"}</b><small>{new Date(entry.createdAt).toLocaleString()} · 余额 {entry.balanceAfter}</small></div></div>)}</div> : <div className="credit-empty">暂无流水记录</div>}</article>
      <article className="credit-panel"><header><div><h3>计费说明</h3><p>价格规则由后端统一执行，前端不会绕过余额检查。规则版本：{credits?.pricingVersion || pricing[0]?.pricingVersion || "—"} · 来源：{credits?.pricingSource || pricing[0]?.pricingSource || "—"}</p></div></header><div className="credit-pricing-list">{pricing.map((item) => <div key={item.action || item.ruleKey}><span>{item.label || CREDIT_LABELS[item.ruleKey] || item.ruleKey}</span><b>{creditRuleSummary(item)} · {item.description || "按实际参数计费"}</b></div>)}</div></article>
    </section>
    {isAdmin && <section className="credit-panel credit-admin-panel"><header><div><h3>管理员激活码</h3><p>生成后明文只展示一次，请及时复制保存。</p></div></header><div className="activation-form"><label>积分数量<input value={activationForm.amount} onChange={(event) => setActivationForm((current) => ({ ...current, amount: event.target.value }))}/></label><label>可兑换次数<input value={activationForm.maxRedemptions} onChange={(event) => setActivationForm((current) => ({ ...current, maxRedemptions: event.target.value }))}/></label><label>有效期（可选）<input type="datetime-local" value={activationForm.expiresAt} onChange={(event) => setActivationForm((current) => ({ ...current, expiresAt: event.target.value }))}/></label><button type="button" className="primary-action" disabled={creatingActivation} onClick={createActivation}>{creatingActivation ? <LoaderCircle className="rotating"/> : <Plus/>}生成激活码</button></div>{newActivationCode && <div className="activation-once"><b>新激活码</b><code>{newActivationCode.code}</code><span>{newActivationCode.amount} 积分 · 最多 {newActivationCode.maxRedemptions} 次</span></div>}<div className="activation-list">{activationCodes.map((code) => <div key={code.id}><code>••••{code.codeHint}</code><span>{code.amount} 积分 · {code.redeemedCount}/{code.maxRedemptions} 次</span><small>{code.expiresAt ? `截止 ${new Date(code.expiresAt).toLocaleDateString()}` : "长期有效"}</small></div>)}</div></section>}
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
        <p><b>{testResult.ok ? "服务连接正常" : "连接测试失败"}</b><small>{testResult.ok ? `检测到 ${testResult.modelCount} 个模型；默认模型 ${testResult.defaultModelAvailable ? "可用" : "未在列表中"}。` : testResult.error}</small></p>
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
