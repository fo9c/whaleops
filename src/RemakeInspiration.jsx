import { useEffect, useState } from 'react';
import { LoaderCircle, RefreshCw, Sparkles } from 'lucide-react';
import { apiRequest, apiUrl } from './api.js';
import { useMediaUrl } from './AssetLibrary.jsx';
import { RemakeVideoComparison } from './RemakeVideoComparison.jsx';

const DEFAULT_INSPIRATION = {
  title: '车载香薰 · 产品替换',
  sourceUrl: `${import.meta.env.BASE_URL}assets/inspiration/remake-default-source.mp4`,
  resultUrl: `${import.meta.env.BASE_URL}assets/inspiration/remake-default-result.mp4`,
  bundled: true,
};

export function RemakeInspiration({ active }) {
  const [example, setExample] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true); setError('');
    apiRequest('/api/one-click-remake/inspiration', { timeoutMs: 12000 }).then(value => {
      if (live) setExample(value.inspiration || DEFAULT_INSPIRATION);
    }).catch(() => { if (live) setExample(DEFAULT_INSPIRATION); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [retry]);
  const archivedSourceUrl = useMediaUrl(!example?.bundled && example?.sourceUrl ? apiUrl(example.sourceUrl) : '', Boolean(!example?.bundled && example?.sourceUrl));
  const archivedResultUrl = useMediaUrl(!example?.bundled && example?.resultUrl ? apiUrl(example.resultUrl) : '', Boolean(!example?.bundled && example?.resultUrl));
  const sourceUrl = example?.bundled ? example.sourceUrl : archivedSourceUrl;
  const resultUrl = example?.bundled ? example.resultUrl : archivedResultUrl;
  return <section className="remake-inspiration" aria-label="同款灵感">
    {loading || example?.sourceUrl && example?.resultUrl ? <RemakeVideoComparison sourceUrl={sourceUrl} resultUrl={resultUrl} active={active} loading={!sourceUrl || !resultUrl} initialCompare statusLabel={sourceUrl && resultUrl ? example.title : '正在加载灵感案例…'} resultCaption="同款效果"/>
        : <div className="remake-empty"><span><Sparkles/></span><h3>灵感案例暂不可用</h3><p>{error || '暂未配置可播放的案例，不影响上传视频制作同款。'}</p><button type="button" className="remake-link" onClick={() => setRetry(value => value + 1)}><RefreshCw/>重新加载</button></div>}
  </section>;
}
