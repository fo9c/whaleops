import { useEffect, useState } from 'react';
import { LoaderCircle, RefreshCw, Sparkles } from 'lucide-react';
import { apiRequest, apiUrl } from './api.js';
import { useMediaUrl } from './AssetLibrary.jsx';
import { RemakeVideoComparison } from './RemakeVideoComparison.jsx';

export function RemakeInspiration({ active }) {
  const [example, setExample] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true); setError('');
    apiRequest('/api/one-click-remake/inspiration', { timeoutMs: 12000 }).then(value => {
      if (live) setExample(value.inspiration || null);
    }).catch(reason => { if (live) setError(reason.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [retry]);
  const sourceUrl = useMediaUrl(example?.sourceUrl ? apiUrl(example.sourceUrl) : '', Boolean(example?.sourceUrl));
  const resultUrl = useMediaUrl(example?.resultUrl ? apiUrl(example.resultUrl) : '', Boolean(example?.resultUrl));
  return <section className="remake-inspiration" aria-label="同款灵感">
    {loading ? <div className="remake-empty"><span><LoaderCircle className="rotating"/></span><h3>正在加载灵感案例</h3></div>
      : sourceUrl && resultUrl ? <RemakeVideoComparison sourceUrl={sourceUrl} resultUrl={resultUrl} active={active} initialCompare statusLabel={example.title} resultCaption="同款效果"/>
        : <div className="remake-empty"><span><Sparkles/></span><h3>灵感案例暂不可用</h3><p>{error || '暂未配置可播放的案例，不影响上传视频制作同款。'}</p><button type="button" className="remake-link" onClick={() => setRetry(value => value + 1)}><RefreshCw/>重新加载</button></div>}
  </section>;
}
