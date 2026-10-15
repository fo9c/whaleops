import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, FolderOpen, HardDrive, RefreshCw, ShieldCheck } from "lucide-react";
import "./desktop-data-manager.css";

const getStorage = () => typeof window === "undefined" ? null : window.desktopApp?.storage;
const messageFor = (error) => error?.message || "操作未完成，请重新扫描后再试。";
const candidateList = (info) => Array.isArray(info?.candidates) ? info.candidates.filter(candidate => candidate?.id && candidate.directory) : [];

function formatBytes(value) {
  if (!Number.isFinite(value) || value < 0) return "大小未知";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(units.length - 1, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)));
  return `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: unit ? 1 : 0 }).format(value / 1024 ** unit)}\u00a0${units[unit]}`;
}

function DirectoryValue({ label, directory }) {
  return <div className="desktop-data-directory"><span>{label}</span><code translate="no">{directory || "暂未确认"}</code></div>;
}

/** An optional desktop-only panel. The bridge owns discovery, validation and all disk operations. */
export function DesktopDataManager({ onClose, onChanged }) {
  const [info, setInfo] = useState(null);
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState("read");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const mounted = useRef(true);
  const operation = useRef(false);
  const errorRef = useRef(null);
  const confirmationRef = useRef(null);
  const id = useId();
  const storage = getStorage();
  const candidates = candidateList(info);
  const selected = candidates.find(candidate => candidate.id === selectedId);
  const canApply = Boolean(info?.canManage && info.canApply && !info.running && !busy);
  const selectedUsable = Boolean(selected && !selected.problem);
  const alreadyDefault = Boolean(selectedUsable && selected.directory === info?.targetDirectory && selected.databaseName === "whaleops.db");
  const canMigrate = Boolean(canApply && selectedUsable && info.targetDirectory && (!alreadyDefault && (selected.directory !== info.targetDirectory || selected.databaseName === "yingyan.db")));
  const canCreate = Boolean(canApply && info.status === "new" && info.targetDirectory);
  const supported = Boolean(storage?.getInfo);
  const displayedError = error || info?.error || "";

  function acceptSnapshot(snapshot) {
    if (!snapshot || snapshot.cancelled || !mounted.current) return;
    setInfo(snapshot);
    setSelectedId(previous => {
      const nextCandidates = candidateList(snapshot);
      if (nextCandidates.some(candidate => candidate.id === previous)) return previous;
      const usable = nextCandidates.filter(candidate => !candidate.problem);
      return usable.length === 1 ? usable[0].id : "";
    });
  }

  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (!supported) {
      setBusy("");
      return () => { mounted.current = false; };
    }
    storage.getInfo().then(snapshot => { if (active) acceptSnapshot(snapshot); }).catch(caught => {
      if (active && mounted.current) setError(messageFor(caught));
    }).finally(() => { if (active && mounted.current) setBusy(""); });
    return () => { active = false; mounted.current = false; };
  }, [storage, supported]);

  useEffect(() => {
    if (busy !== "apply" || !storage?.getInfo) return;
    let active = true;
    let reading = false;
    const timer = setInterval(async () => {
      if (reading) return;
      reading = true;
      try {
        const snapshot = await storage.getInfo();
        if (active && operation.current) acceptSnapshot(snapshot);
      } catch { /* The operation promise reports errors; a progress poll does not interrupt it. */ }
      finally { reading = false; }
    }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [busy, storage]);

  useEffect(() => { if (confirmation) confirmationRef.current?.focus(); }, [confirmation]);
  useEffect(() => { if (displayedError) errorRef.current?.focus(); }, [displayedError]);

  async function request(method, payload) {
    if (operation.current || typeof storage?.[method] !== "function") return;
    operation.current = true;
    setBusy(method); setError(""); setNotice(""); setConfirmation("");
    try {
      const result = await storage[method](payload);
      if (result?.cancelled) return;
      if (method !== "open" && method !== "prepareMaintenance") acceptSnapshot(result);
      if (method === "apply") {
        if (mounted.current) setNotice(payload.action === "migrate" ? "数据已备份并迁移，当前目录已更新。" : payload.action === "create" ? "新工作台已创建，可以返回登录。" : "已使用所选数据，可以返回登录。");
        onChanged?.(result);
      }
    } catch (caught) {
      if (mounted.current) setError(messageFor(caught));
      if (method === "apply") {
        try { acceptSnapshot(await storage.getInfo()); } catch { /* Keep the original action error. */ }
      }
    } finally {
      operation.current = false;
      if (mounted.current) setBusy("");
    }
  }

  function confirmAction() {
    if (confirmation === "maintenance") return request("prepareMaintenance");
    if (confirmation === "create" && canCreate) return request("apply", { action: "create" });
    if (confirmation === "use" && canApply && selectedUsable) return request("apply", { id: selected.id, action: "use" });
    if (confirmation === "migrate" && canMigrate) return request("apply", { id: selected.id, action: "migrate" });
  }

  const statusText = busy === "apply" ? info?.progress || "正在处理数据，请等待完成…"
    : busy === "choose" ? "正在选择数据文件夹…"
    : busy === "rescan" || busy === "read" ? "正在检查数据目录…"
    : busy === "open" ? "正在打开文件夹…"
    : busy === "prepareMaintenance" ? "正在检查运行任务并重启…"
    : notice || info?.progress || "";
  const confirmationCopy = {
    use: ["确认使用这份数据", "程序将继续使用原目录与原数据库文件名，不搬移文件。确认后，请使用这份工作台的密码登录。", "确认使用"],
    migrate: ["确认备份并迁移", "程序会完整备份并校验数据库、密钥、许可和媒体，再切换到默认目录。原目录与备份会保留，不合并不同数据库，不覆盖已有数据。", "确认备份并迁移"],
    create: ["确认创建新工作台", "仅在已确认的空默认目录创建工作台。已有数据不会导入、合并或删除；如果你要保留历史记录，请取消并选择旧数据。", "确认创建"],
    maintenance: ["重启后管理数据", "请先保存正在编辑的内容。程序会检查运行任务，停止自己启动的本地服务并重启到数据管理模式。此次重启不会迁移数据；重启后仍可返回登录。", "确认重启"],
  }[confirmation];

  return <section className="desktop-data-manager" aria-labelledby={`${id}-title`}>
    <header className="desktop-data-heading">
      <div><HardDrive aria-hidden="true"/><h2 id={`${id}-title`}>本地数据位置</h2></div>
      {onClose && <button type="button" className="desktop-data-back" onClick={onClose}><ArrowLeft aria-hidden="true"/>返回</button>}
    </header>
    <p className="desktop-data-intro">迁移可稍后处理。你可以查看本地数据位置，选择已有工作台，或将旧数据备份并迁移到默认目录。</p>

    {!supported ? <p className="desktop-data-empty">此功能仅在桌面程序中可用。当前网页的数据由运行服务管理。</p> : <>
      <div className="desktop-data-current" aria-busy={Boolean(busy)}>
        <DirectoryValue label="当前数据目录" directory={info?.dataDirectory}/>
        <div className="desktop-data-current-actions">
          {info?.databaseName && <span className="desktop-data-file" translate="no">{info.databaseName}</span>}
          <button type="button" disabled={Boolean(busy) || !info?.dataDirectory} onClick={() => request("open")}><FolderOpen aria-hidden="true"/>打开文件夹</button>
        </div>
      </div>
      <DirectoryValue label="默认迁移目录" directory={info?.targetDirectory}/>
      <div className="desktop-data-tools">
        <button type="button" disabled={Boolean(busy) || !info?.canManage} onClick={() => request("choose")}><FolderOpen aria-hidden="true"/>选择数据文件夹</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => request("rescan")}><RefreshCw aria-hidden="true"/>重新扫描</button>
      </div>
      {candidates.length > 0 ? <fieldset className="desktop-data-candidates" disabled={Boolean(busy)}>
        <legend>已发现的数据</legend>
        {candidates.map((candidate, index) => <div className={`desktop-data-candidate${selectedId === candidate.id ? " is-selected" : ""}`} key={candidate.id}>
          <label className="desktop-data-candidate-label" htmlFor={`${id}-candidate-${index}`}>
            <input id={`${id}-candidate-${index}`} type="radio" name={`${id}-candidate`} autoComplete="off" checked={selectedId === candidate.id} onChange={() => { setSelectedId(candidate.id); setConfirmation(""); setNotice(""); }}/>
            <span className="desktop-data-candidate-content"><b>{candidate.label || "本地工作台数据"}</b><code translate="no">{candidate.directory}</code><span className="desktop-data-candidate-meta"><span translate="no">{candidate.databaseName || "数据库文件待确认"}</span><span>{formatBytes(candidate.byteSize)}</span></span>{candidate.problem && <span className="desktop-data-candidate-problem">{candidate.problem}</span>}</span>
          </label>
          <button type="button" aria-label={`打开 ${candidate.label || "本地工作台数据"} 的文件夹`} onClick={() => request("open", { id: candidate.id })}><FolderOpen aria-hidden="true"/>打开</button>
        </div>)}
      </fieldset> : !busy && info && <p className="desktop-data-empty">{info.status === "new" ? "尚未发现已有工作台。可选择旧数据文件夹，或确认创建新工作台。" : "暂未发现可选择的数据。请使用“选择数据文件夹”指定旧工作台目录，再重新检查。"}</p>}
      {Array.isArray(info?.issues) && info.issues.length > 0 && <div className="desktop-data-issues"><CircleAlert aria-hidden="true"/><div><b>需要先处理</b><ul>{info.issues.map((issue, index) => <li key={index}>{String(issue)}</li>)}</ul></div></div>}
      {info?.running ? <div className="desktop-data-maintenance"><p>本地服务正在运行。请先保存工作内容，再重启到数据管理模式；数据切换和迁移需在服务停止后进行。</p><button type="button" className="desktop-data-primary" disabled={Boolean(busy) || !info.canManage || !storage?.prepareMaintenance} onClick={() => setConfirmation("maintenance")}>重启后管理数据</button></div> : <>
        <div className="desktop-data-actions">
          {candidates.length > 0 && <>
            <button type="button" disabled={!canApply || !selectedUsable} onClick={() => setConfirmation("use")}>使用这份数据（不迁移）</button>
            <button type="button" className="desktop-data-primary" disabled={!canMigrate} onClick={() => setConfirmation("migrate")}>备份并迁移到默认目录</button>
          </>}
          {info?.status === "new" && <button type="button" disabled={!canCreate} onClick={() => setConfirmation("create")}>创建新工作台</button>}
        </div>
        {candidates.length > 1 && !selected && <p className="desktop-data-help">发现多份数据，请先选择要使用的一份。程序不会自动合并。</p>}
        {selected?.problem && <p className="desktop-data-help">所选目录暂不可使用，请处理上方问题或选择其他数据。</p>}
        {alreadyDefault && <p className="desktop-data-help">所选数据已位于默认目录，无需迁移。</p>}
        {info && !info.canApply && <p className="desktop-data-help">当前无法切换数据。请处理提示的问题后重新扫描。</p>}
      </>}
      {confirmationCopy && <section className="desktop-data-confirmation" aria-labelledby={`${id}-confirmation-title`}>
        <h3 id={`${id}-confirmation-title`} ref={confirmationRef} tabIndex={-1}>{confirmationCopy[0]}</h3>
        <p>{confirmationCopy[1]}</p>
        {confirmation !== "maintenance" && <div className="desktop-data-confirmation-paths">
          {selected && confirmation !== "create" && <DirectoryValue label="所选数据目录" directory={selected.directory}/>}
          {confirmation !== "use" && <DirectoryValue label="目标数据目录" directory={info?.targetDirectory}/>}
        </div>}
        <div className="desktop-data-confirmation-actions"><button type="button" onClick={() => setConfirmation("")}>取消</button><button type="button" className="desktop-data-primary" onClick={confirmAction}>{confirmationCopy[2]}</button></div>
      </section>}
      <div className="desktop-data-feedback" aria-live="polite" aria-atomic="true">
        {displayedError && <p className="desktop-data-error" ref={errorRef} tabIndex={-1}><CircleAlert aria-hidden="true"/><span>{displayedError} 请检查提示，或重新扫描后再试。</span></p>}
        {statusText && <p className="desktop-data-status">{statusText}</p>}
        {busy === "apply" && <p className="desktop-data-help">关闭面板不会中断正在进行的数据操作。请保持程序运行。</p>}
      </div>
      <p className="desktop-data-preservation"><ShieldCheck aria-hidden="true"/><span>迁移保留原目录与备份。不自动合并、覆盖或删除已有数据；选择文件夹和取消操作都不会创建新工作台。</span></p>
    </>}
  </section>;
}
