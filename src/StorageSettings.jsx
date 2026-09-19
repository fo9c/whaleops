import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Trash2, HardDrive, Search } from 'lucide-react';
import { apiRequest } from './api.js';
import { DeleteManagedFile } from './ManagedMediaPanel.jsx';

export function storageBytes(value) {
  if (value == null) return '—';
  const unit = Math.min(3, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)));
  return `${(value / 1024 ** unit).toFixed(unit ? 1 : 0)} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}

export function StorageSettings({ notify }) {
  const [summary, setSummary] = useState(null);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [onlyCleanable, setOnlyCleanable] = useState(true);
  const [selected, setSelected] = useState(null);
  const sequence = useRef(0);
  async function refresh() {
    const request = ++sequence.current;
    setLoading(true); setError('');
    try {
      const [usage, inventory] = await Promise.all([apiRequest('/api/storage-summary'), apiRequest('/api/managed-media')]);
      if (request !== sequence.current) return;
      setSummary(usage); setFiles(inventory.files || []);
    } catch (err) { if (request === sequence.current) setError(err.message); }
    finally { if (request === sequence.current) setLoading(false); }
  }
  useEffect(() => { refresh(); return () => { sequence.current++; }; }, []);
  const cleanable = files.filter(file => file.available && file.canDelete && !file.removedAt);
  const visible = files.filter(file => (!onlyCleanable || cleanable.includes(file)) && file.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.byteSize - a.byteSize);
  return <div className="storage-settings">
    <div className="storage-overview-head"><div><HardDrive/><span>当前服务的数据目录占用</span></div><button disabled={loading} onClick={refresh}><RefreshCw className={loading ? 'rotating' : ''}/>{loading ? '扫描中' : '重新扫描'}</button></div>
    {error && <p role="alert" className="managed-media-error">读取失败：{error}。请重新扫描。</p>}
    <section className="storage-metrics" aria-label="存储占用统计">
      {[
        ['数据目录总占用', summary?.totalBytes, '不是整台设备的磁盘占用'],
        ['媒体目录', summary?.categories.media, '上传素材、生成文件与参考文件'],
        ['数据库', summary?.categories.database, '包含账单、记录与数据库日志'],
        ['其他应用文件', summary?.categories.other, '配置及其他文件，不在此处清理'],
      ].map(([label, value, note]) => <article key={label}><span>{label}</span><strong>{loading ? '—' : storageBytes(value)}</strong><small>{note}</small></article>)}
    </section>
    <div className="storage-cleanup-note"><b>可安全清理 {loading || error ? '—' : cleanable.length} 个文件 · {loading || error ? '—' : storageBytes(cleanable.reduce((sum, file) => sum + file.byteSize, 0))}</b><p>仅允许清理系统确认无有效引用的保留文件。正在使用、引用不明的文件及数据库不会被清理；删除不可恢复，账单、积分与审计保持不变。</p>{summary && <small>扫描时间：{new Date(summary.scannedAt).toLocaleString()}{summary.skipped > 0 ? ` · ${summary.skipped} 项无法统计或为符号链接，已跳过` : ''}</small>}</div>
    <div className="storage-toolbar"><label className="storage-search"><Search/><input aria-label="搜索本地文件" placeholder="搜索文件名称" value={query} onChange={event => setQuery(event.target.value)}/></label><label><input type="checkbox" checked={onlyCleanable} onChange={event => setOnlyCleanable(event.target.checked)}/>仅看可清理文件</label></div>
    <p className="storage-list-caption">受管理的本地文件 · 按大小从大到小排列，不含未建立引用关系的其他文件</p>
    {!loading && !error && <div className="storage-file-list">{visible.length ? visible.map(file => <article key={file.id}><div><b title={file.name}>{file.name}</b><small>{storageBytes(file.byteSize)} · {file.canDelete ? '无有效引用，可清理' : '仍在使用，已保护'}</small></div><button disabled={!file.canDelete} onClick={() => setSelected(file)} aria-label={`清理 ${file.name}`}><Trash2/>清理</button></article>) : <p className="storage-empty">{query ? '没有匹配的文件' : onlyCleanable ? '暂无可清理文件，正在使用的素材已保护。' : '暂无受管理的本地文件。'}</p>}</div>}
    {selected && <DeleteManagedFile file={selected} onClose={() => setSelected(null)} onDeleted={() => { setSelected(null); notify('本地文件已清理，不可恢复；账单与积分未改变'); refresh(); }}/>} 
  </div>;
}
