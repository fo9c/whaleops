import { GlassVideo } from "./GlassVideo.jsx";
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Columns2, Film, Image as ImageIcon, Layers3, LoaderCircle, RefreshCw, Users } from 'lucide-react';
import { apiRequest, apiUrl } from './api.js';
import { useMediaUrl } from './AssetLibrary.jsx';
import { RemakeVideoComparison } from './RemakeVideoComparison.jsx';

const PERSON_EXAMPLE = {
  type: 'person',
  title: '舞蹈动作 · 人物替换',
  description: '保留原片舞蹈动作、镜头与节奏，只替换主体人物身份与外观。',
  sourceUrl: './assets/inspiration/character-swap-dance-source.mp4',
  targetUrl: './assets/characters/gu-heng-brand-business.png',
  resultUrl: './assets/inspiration/character-swap-dance-result.mp4',
  captions: {
    source: '原视频 · 舞蹈动作与镜头参考',
    target: '替换素材 · 人物身份与外观',
    result: '模仿视频 · 人物替换效果',
  },
};

const TYPES = [
  { key: 'person', label: '人物', icon: Users },
  { key: 'product', label: '产品', icon: Layers3 },
  { key: 'scene', label: '场景', icon: ImageIcon },
];

function resolvedSource(value) {
  return String(value || '').startsWith('/api/') ? apiUrl(value) : String(value || '');
}

function InspirationMedia({ example, active, view }) {
  const sourcePath = resolvedSource(example?.sourceUrl);
  const targetPath = resolvedSource(example?.targetUrl);
  const resultPath = resolvedSource(example?.resultUrl);
  const sourceUrl = useMediaUrl(sourcePath, String(example?.sourceUrl || '').startsWith('/api/'));
  const targetUrl = useMediaUrl(targetPath, String(example?.targetUrl || '').startsWith('/api/'));
  const resultUrl = useMediaUrl(resultPath, String(example?.resultUrl || '').startsWith('/api/'));

  if (!sourceUrl || !targetUrl || !resultUrl) {
    if (view === 'compare') return <div className="replacement-inspiration-comparison"><RemakeVideoComparison loading initialCompare showHeader={false} active={false}/></div>;
    return <div className="replacement-inspiration-empty"><LoaderCircle className="rotating"/><h3>正在载入案例素材</h3><p>原视频、替换素材和生成视频就绪后会自动显示。</p></div>;
  }
  if (view === 'compare') {
    return <div className="replacement-inspiration-comparison">
      <RemakeVideoComparison
        key={`${example.type}:${sourceUrl}:${resultUrl}`}
        sourceUrl={sourceUrl}
        resultUrl={resultUrl}
        active={active}
        forcedView="compare"
        showHeader={false}
        resultCaption="替换效果"
      />
    </div>;
  }
  return <div className="replacement-inspiration-overview">
    <div className="replacement-inspiration-inputs">
      <figure><GlassVideo src={sourceUrl} controls muted preload="metadata" playsInline/><figcaption>{example.captions?.source || '原视频 · 动作与镜头参考'}</figcaption></figure>
      <figure><img className="replacement-inspiration-target" src={targetUrl} alt={`${example.title}替换素材`}/><figcaption>{example.captions?.target || '替换素材 · 目标外观参考'}</figcaption></figure>
    </div>
    <div className="replacement-inspiration-arrow" aria-hidden="true"><ChevronDown/></div>
    <figure className="replacement-inspiration-output"><GlassVideo src={resultUrl} controls muted preload="metadata" playsInline/><figcaption>{example.captions?.result || '模仿视频 · 替换效果'}</figcaption></figure>
  </div>;
}

export function ReplacementInspiration({ active = true }) {
  const [selectedType, setSelectedType] = useState('person');
  const [view, setView] = useState('compare');
  const [remoteExamples, setRemoteExamples] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    apiRequest('/api/video-replacement/inspirations', { timeoutMs: 12000 })
      .then(value => { if (live) setRemoteExamples(Array.isArray(value.inspirations) ? value.inspirations : []); })
      .catch(reason => { if (live) setError(reason.message || '案例读取失败'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [retry]);

  const examples = useMemo(() => new Map([PERSON_EXAMPLE, ...remoteExamples].map(example => [example.type, example])), [remoteExamples]);
  const example = examples.get(selectedType);

  return <div className="replacement-inspiration">
    <div className="replacement-inspiration-list"><article className="replacement-inspiration-card">
      <div className="replacement-inspiration-controls">
        <div className="replacement-inspiration-control">
          <div className="replacement-inspiration-types" role="tablist" aria-label="灵感替换类型">
            {TYPES.map(item => {
              const Icon = item.icon;
              return <button type="button" role="tab" key={item.key} aria-selected={selectedType === item.key} onClick={() => setSelectedType(item.key)}><Icon/><span>{item.label}</span></button>;
            })}
          </div>
        </div>
        <div className="replacement-inspiration-control replacement-inspiration-toolbar">
          <div role="group" aria-label="灵感查看方式">
            <button type="button" aria-pressed={view === 'overview'} onClick={() => setView('overview')}><Film/>素材与结果</button>
            <button type="button" aria-pressed={view === 'compare'} onClick={() => setView('compare')}><Columns2/>原片对比</button>
          </div>
        </div>
      </div>
      {example ? <InspirationMedia key={`${selectedType}:${view}`} example={example} active={active} view={view}/>
        : <div className="replacement-inspiration-empty"><ImageIcon/><h3>{loading ? '正在载入案例' : '这个灵感案例暂不可用'}</h3><p>{error || '案例素材没有完整归档，不影响创建新的视频替换任务。'}</p>{!loading && <button type="button" onClick={() => setRetry(value => value + 1)}><RefreshCw/>重新加载</button>}</div>}
    </article></div>
  </div>;
}
