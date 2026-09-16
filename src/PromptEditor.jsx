import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, X } from 'lucide-react';

// One controlled value backs both views. Opening or closing the large editor
// never saves a record or dispatches a model request.
export function PromptEditor({ label, value, onChange, placeholder, onPaste, onKeyDown, maxLength, countLimit, hint, minHeight = 150, disabled = false, readOnly = false }) {
  const inline = useRef(null);
  const dialog = useRef(null);
  const expandedInput = useRef(null);
  const selection = useRef([0, 0]);
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const count = `${value.length}${maxLength || countLimit ? ` / ${maxLength || countLimit}` : ' 字符'}`;

  const resize = useCallback(() => {
    const input = inline.current;
    if (!input || !input.getBoundingClientRect().width) return;
    const viewport = input.closest('.text-input-scroll');
    const previousScroll = viewport?.scrollTop;
    const maxHeight = Math.max(minHeight, Math.min(420, Math.round(window.innerHeight * .55)));
    const style = getComputedStyle(input);
    const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    input.style.height = '0px';
    const contentHeight = input.scrollHeight + border;
    input.style.height = `${Math.max(minHeight, Math.min(maxHeight, contentHeight))}px`;
    input.style.overflowY = contentHeight > maxHeight ? 'auto' : 'hidden';
    if (viewport) viewport.scrollTop = previousScroll;
  }, [minHeight]);

  useLayoutEffect(resize, [resize, value]);
  useLayoutEffect(() => {
    const input = inline.current;
    let previousWidth = -1;
    const observer = new ResizeObserver(() => {
      const width = input.getBoundingClientRect().width;
      if (!width) { previousWidth = 0; dialog.current?.close(); return; }
      if (width !== previousWidth) { previousWidth = width; resize(); }
    });
    observer.observe(input);
    window.addEventListener('resize', resize);
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); };
  }, [resize]);

  useLayoutEffect(() => {
    if (!expanded) return;
    const modal = dialog.current;
    modal.showModal();
    expandedInput.current.focus({ preventScroll: true });
    expandedInput.current.setSelectionRange(...selection.current);
    return () => { if (modal.open) modal.close(); };
  }, [expanded]);
  useLayoutEffect(() => { if (disabled) dialog.current?.close(); }, [disabled]);

  function openEditor() {
    selection.current = [inline.current.selectionStart, inline.current.selectionEnd];
    setExpanded(true);
  }
  function closeEditor() { dialog.current?.close(); }
  function finishClosing() {
    if (expandedInput.current && inline.current) inline.current.setSelectionRange(expandedInput.current.selectionStart, expandedInput.current.selectionEnd);
    setExpanded(false);
  }

  return <div className="prompt-editor">
    <textarea ref={inline} className="prompt-editor-inline" aria-label={label} value={value} onChange={onChange}
      onPaste={onPaste} onKeyDown={onKeyDown} maxLength={maxLength} placeholder={placeholder}
      style={{ minHeight }} disabled={disabled} readOnly={readOnly}/>
    <div className="prompt-editor-footer">
      {hint && <span className="prompt-editor-hint">{hint}</span>}
      <b className="prompt-editor-count">{count}</b>
      <button type="button" className="prompt-editor-expand" aria-label={`展开编辑${label}`} aria-haspopup="dialog" aria-expanded={expanded} disabled={disabled} onClick={openEditor}><Maximize2/>展开编辑</button>
    </div>
    {createPortal(<dialog ref={dialog} className="prompt-editor-dialog" aria-label={`${label}展开编辑`} aria-labelledby={titleId}
      onClose={finishClosing} onClick={event => { if (event.target === event.currentTarget) closeEditor(); }}>
      <header><div><h2 id={titleId}>{label}展开编辑</h2><p>修改实时同步到原输入框</p></div><button type="button" className="prompt-editor-close" aria-label="关闭提示词编辑" onClick={closeEditor}><X/></button></header>
      <div className="prompt-editor-dialog-body"><textarea ref={expandedInput} className="prompt-editor-expanded-input" aria-label={`${label}大窗口编辑`}
        value={value} onChange={onChange} onPaste={onPaste} maxLength={maxLength} placeholder={placeholder} disabled={disabled} readOnly={readOnly}
        onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } }}/></div>
      <footer><b>{count}</b><button type="button" className="prompt-editor-done" onClick={closeEditor}>完成编辑</button></footer>
    </dialog>, document.body)}
  </div>;
}
