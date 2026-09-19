import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Download, FileText, HardDrive, Link2, LoaderCircle, Search, Trash2 } from "lucide-react";
import { apiRequest, fetchAuthenticatedMedia } from "./api.js";
import { RecordSourceBadge, RecordSourceFilter } from "./RecordSource.jsx";
import "./managed-media.css";

function bytes(value) {
  const size = Math.max(0, Number(value) || 0);
  if (!size) return "0 B";
  const unit = Math.min(3, Math.floor(Math.log(size) / Math.log(1024)));
  return `${(size / 1024 ** unit).toFixed(unit ? 1 : 0)} ${["B", "KB", "MB", "GB"][unit]}`;
}

function referenceName(reference) {
  return typeof reference === "string" ? reference : reference.title || reference.name || reference.sourceLabel || reference.label || "关联作品";
}

export function DeleteManagedFile({ file, onClose, onDeleted }) {
  const headingId = useId();
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const busyRef = useRef(false);
  const callbacks = useRef({ onClose });
  callbacks.current = { onClose };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const trigger = document.activeElement;
    const background = [...document.body.children].filter((element) => !element.contains(dialogRef.current) && !["SCRIPT", "STYLE", "LINK"].includes(element.tagName));
    const previous = background.map((element) => ({ element, inert: element.inert, ariaHidden: element.getAttribute("aria-hidden") }));
    background.forEach((element) => { element.inert = true; element.setAttribute("aria-hidden", "true"); });
    cancelRef.current?.focus();
    function keyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (!busyRef.current) callbacks.current.onClose();
      }
      if (event.key !== "Tab") return;
      const controls = [...dialogRef.current.querySelectorAll("button:not(:disabled)")];
      if (!controls.length) { event.preventDefault(); dialogRef.current.focus(); return; }
      if (event.shiftKey && (document.activeElement === controls[0] || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); controls.at(-1).focus(); }
      else if (!event.shiftKey && (document.activeElement === controls.at(-1) || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); controls[0].focus(); }
    }
    document.addEventListener("keydown", keyDown, true);
    return () => {
      document.removeEventListener("keydown", keyDown, true);
      previous.forEach(({ element, inert, ariaHidden }) => { element.inert = inert; if (ariaHidden == null) element.removeAttribute("aria-hidden"); else element.setAttribute("aria-hidden", ariaHidden); });
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);

  async function remove() {
    if (busyRef.current || !file.canDelete) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      await apiRequest(`/api/managed-media/${encodeURIComponent(file.id)}`, { method: "DELETE" });
      onDeleted(file);
    } catch (caught) { setError(caught.message || "文件清理失败，请刷新后重试"); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return createPortal(<div className="managed-media-delete-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && !busyRef.current) onClose(); }}>
    <section ref={dialogRef} className="managed-media-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
      <span className="managed-media-delete-icon"><Trash2/></span><h2 id={headingId}>删除这个本地文件？</h2>
      <p>将清理项目中保存的文件，释放 {bytes(file.byteSize)}。此操作无法撤销；账单和审计保留，不自动退款。</p>
      <strong title={file.name}>{file.name || "未命名文件"}</strong>
      <small>系统会再次检查引用，仍被其他作品使用的文件将保留。</small>
      {error && <div className="managed-media-error" role="alert"><AlertCircle/>{error}</div>}
      <footer><button ref={cancelRef} type="button" disabled={busy} onClick={onClose}>取消</button><button type="button" className="danger" disabled={busy || !file.canDelete} onClick={remove}>{busy ? <LoaderCircle className="rotating"/> : <Trash2/>}{busy ? "正在清理" : "删除本地文件"}</button></footer>
    </section>
  </div>, document.body);
}

export function ManagedMediaPanel({ currentUser, notify }) {
  const [files, setFiles] = useState([]);
  const [sourceScope, setSourceScope] = useState("all");
  const [retainedOnly, setRetainedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState(null);
  const [downloading, setDownloading] = useState("");
  const requestSequence = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    setLoading(true); setError("");
    const search = new URLSearchParams({ sourceScope });
    if (retainedOnly) search.set("retainedOnly", "true");
    apiRequest(`/api/managed-media?${search}`, { signal: controller.signal }).then((result) => {
      if (sequence === requestSequence.current) setFiles(result.files || []);
    }).catch((caught) => {
      if (!controller.signal.aborted && sequence === requestSequence.current) setError(caught.message || "读取本地文件失败");
    }).finally(() => { if (sequence === requestSequence.current) setLoading(false); });
    return () => { controller.abort(); requestSequence.current += 1; };
  }, [sourceScope, retainedOnly, refresh]);

  async function download(file) {
    if (!file.available || !file.mediaPath || downloading) return;
    setDownloading(file.id);
    try {
      const blob = await fetchAuthenticatedMedia(file.mediaPath);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = file.name || "归档文件";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) { notify(caught.message || "下载失败，请稍后重试"); }
    finally { setDownloading(""); }
  }

  const visible = files.filter((file) => !query.trim() || `${file.name || ""} ${file.sourceLabel || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const available = visible.filter((file) => file.available && !file.removedAt);

  return <section className="managed-media-panel" aria-label="本地文件管理">
    <div className="managed-media-toolbar"><RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser} library/><label className="managed-media-retained"><input type="checkbox" checked={retainedOnly} onChange={(event) => setRetainedOnly(event.target.checked)}/>仅看可安全清理的文件</label><label className="managed-media-search"><Search/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索文件名称" aria-label="搜索本地文件"/></label></div>
    <p className="managed-media-summary"><HardDrive/>{available.length} 个本地文件 · {bytes(available.reduce((total, file) => total + (Number(file.byteSize) || 0), 0))}<span>文件按引用统一管理，可单独清理不再使用的文件。</span></p>
    {loading ? <div className="managed-media-empty"><LoaderCircle className="rotating"/>正在读取本地文件</div> : error ? <div className="managed-media-empty" role="alert"><AlertCircle/>{error}<button type="button" onClick={() => setRefresh((value) => value + 1)}>重新读取</button></div> : visible.length ? <div className="managed-media-list">{visible.map((file) => <article className="managed-media-row" key={file.id}>
      <span className="managed-media-file-icon"><FileText/></span><div className="managed-media-file-copy"><b title={file.name}>{file.name || "未命名文件"}</b><div><RecordSourceBadge record={file}/><small>{bytes(file.byteSize)} · {file.removedAt ? "已清理" : file.available ? "本地已保存" : "文件不可用"}</small></div>{file.retainedBy?.length > 0 ? <p><Link2/>仍被 {file.retainedBy.length} 项使用：{file.retainedBy.map(referenceName).join("、")}</p> : <p>当前没有有效作品引用</p>}{file.sources?.length > 0 && <details><summary>查看来源记录</summary><div>{file.sources.map((source, index) => <div key={source.id || index}><span>{referenceName(source)}</span><RecordSourceBadge record={source} link/></div>)}</div></details>}</div>
      <div className="managed-media-file-actions"><button type="button" disabled={!file.available || !file.mediaPath || Boolean(downloading)} aria-label={`下载 ${file.name || "归档文件"}`} title="下载文件" onClick={() => download(file)}>{downloading === file.id ? <LoaderCircle className="rotating"/> : <Download/>}</button><button type="button" className="danger" disabled={!file.canDelete || !file.available || Boolean(file.removedAt)} aria-label={`删除本地文件 ${file.name || "归档文件"}`} title={file.retainedBy?.length ? "仍被其他作品使用，暂不能删除" : "删除本地文件"} onClick={() => setSelected(file)}><Trash2/></button></div>
    </article>)}</div> : <div className="managed-media-empty"><HardDrive/>没有匹配的本地文件</div>}
    {selected && <DeleteManagedFile file={selected} onClose={() => setSelected(null)} onDeleted={(file) => {
      requestSequence.current += 1;
      setFiles((items) => items.filter((item) => item.id !== file.id));
      setSelected(null);
      notify(`已删除本地文件“${file.name || "归档文件"}”，不可恢复；账单与审计保留`);
    }}/>}
  </section>;
}
