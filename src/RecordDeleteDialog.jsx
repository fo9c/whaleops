import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, FileText, LoaderCircle, Trash2, X } from "lucide-react";
import { apiRequest } from "./api.js";
import "./record-delete-dialog.css";

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3);
  return `${(bytes / 1024 ** unit).toFixed(unit ? 1 : 0)} ${["B", "KB", "MB", "GB"][unit]}`;
}

function OpenRecordDeleteDialog({ type, recordId, title, onClose, onConfirm, defaultDeleteLocalFiles = false }) {
  const headingId = useId();
  const descriptionId = useId();
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const busyRef = useRef(false);
  const callbacksRef = useRef({ onClose });
  callbacksRef.current = { onClose };
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState("");
  const [deleteLocalFiles, setDeleteLocalFiles] = useState(defaultDeleteLocalFiles);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    apiRequest(`/api/record-deletion-preview?${new URLSearchParams({ type, id: recordId })}`, { signal: controller.signal })
      .then(value => {
        if (!Number.isInteger(value.deletableCount) || value.deletableCount < 0 || !Number.isFinite(value.reclaimableBytes) || value.reclaimableBytes < 0) throw new Error("文件信息不完整");
        if (!controller.signal.aborted) setPreview(value);
      })
      .catch(caught => { if (!controller.signal.aborted) setPreviewError(caught.message || "无法读取关联文件"); });
    return () => controller.abort();
  }, [type, recordId]);

  useEffect(() => {
    const trigger = document.activeElement;
    const background = [...document.body.children].filter(element => !element.contains(dialogRef.current) && !["SCRIPT", "STYLE", "LINK"].includes(element.tagName));
    const previousState = background.map(element => ({ element, inert: element.inert, ariaHidden: element.getAttribute("aria-hidden") }));
    background.forEach(element => { element.inert = true; element.setAttribute("aria-hidden", "true"); });
    cancelRef.current?.focus({ preventScroll: true });
    const handleKey = event => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (!busyRef.current) callbacksRef.current.onClose();
      }
      if (event.key !== "Tab") return;
      const controls = [...(dialogRef.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]') || [])];
      const first = controls[0]; const last = controls.at(-1);
      if (!first) { event.preventDefault(); dialogRef.current?.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      previousState.forEach(({ element, inert, ariaHidden }) => {
        element.inert = inert;
        if (ariaHidden == null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      });
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  const canPurge = Boolean(preview && preview.deletableCount > 0 && !previewError);
  async function confirm() {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      await onConfirm({ deleteLocalFiles: deleteLocalFiles && canPurge });
      callbacksRef.current.onClose();
    } catch (caught) {
      setError(caught.message || "删除失败，请重试");
    } finally { busyRef.current = false; setBusy(false); }
  }

  return createPortal(<div className="record-delete-backdrop" onPointerDown={event => { if (event.target === event.currentTarget && !busyRef.current) onClose(); }}>
    <section ref={dialogRef} className="record-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby={headingId} aria-describedby={descriptionId} tabIndex={-1}>
      <button type="button" className="record-delete-close" aria-label="关闭删除确认" disabled={busy} onClick={onClose}><X/></button>
      <span className="record-delete-icon"><Trash2/></span>
      <h2 id={headingId}>删除这条记录？</h2>
      <p id={descriptionId}>记录将从当前历史中移除。账单、模型调用与审计记录保留，不自动退款或退还积分。</p>
      <div className="record-delete-target"><FileText/><b title={title}>{title || "当前记录"}</b></div>
      <label className={`record-delete-option ${!canPurge ? "is-disabled" : ""}`}>
        <input type="checkbox" checked={deleteLocalFiles} disabled={busy || !canPurge} onChange={event => setDeleteLocalFiles(event.target.checked)}/>
        <span><b>同时删除未被其他作品使用的本地文件</b><small>仅清理项目内保存的副本，不处理电脑上的原始上传文件。</small></span>
      </label>
      <div className="record-delete-preview" aria-live="polite">
        {previewError ? <span>暂时无法核对关联文件，仅可删除记录，文件将保留。</span> : !preview ? <span><LoaderCircle className="record-delete-spinner"/>正在核对关联文件…</span> : <>
          <span>{preview.deletableCount ? `可清理 ${preview.deletableCount} 个文件，预计释放 ${formatBytes(preview.reclaimableBytes)}` : "没有可清理的独占本地文件"}</span>
          {preview.retainedCount > 0 && <span>{preview.retainedCount} 个文件仍被其他作品使用，将保留。</span>}
          {!deleteLocalFiles && preview.deletableCount > 0 && <span>未勾选时，关联文件会继续保留。</span>}
        </>}
      </div>
      {error && <p className="record-delete-error" role="alert"><AlertCircle/>{error}</p>}
      <footer><button ref={cancelRef} type="button" disabled={busy} onClick={onClose}>取消</button><button type="button" className="record-delete-confirm" disabled={busy} onClick={confirm}>{busy ? <LoaderCircle className="record-delete-spinner"/> : <Trash2/>}{busy ? "正在删除" : "删除记录"}</button></footer>
    </section>
  </div>, document.body);
}

export default function RecordDeleteDialog(props) {
  return props.open ? <OpenRecordDeleteDialog key={`${props.type}:${props.recordId}`} {...props}/> : null;
}
