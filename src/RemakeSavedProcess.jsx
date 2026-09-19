import { GlassVideo } from "./GlassVideo.jsx";
import { useEffect, useState } from 'react';
import { FileText, ImagePlus, Layers3, ScanLine } from 'lucide-react';
import { apiUrl } from './api.js';
import { useMediaUrl } from './AssetLibrary.jsx';
import { isLegacyRemake, savedTurboFrames } from './remake-saved-process.js';

const timeLabel = value => Number.isFinite(Number(value)) && value != null ? `${Math.round(Number(value) * 10) / 10} 秒` : '时间未保存';

export function ArchivedRemakeImage({ item, alt }) {
  const url = useMediaUrl(item?.mediaPath ? apiUrl(item.mediaPath) : '', Boolean(item?.mediaPath));
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return url && !failed ? <img src={url} alt={alt} onError={() => setFailed(true)}/> : <span className="remake-missing">{failed ? '归档图片不可用' : '原图未归档'}</span>;
}

function SavedImage({ item, label, onPreview }) {
  return <button type="button" className="turbo-image-button remake-saved-image" disabled={!item?.mediaPath} aria-label={`放大${label}`} onClick={() => onPreview(item)}><ArchivedRemakeImage item={item} alt={label}/></button>;
}

function TextCard({ title, children }) {
  return <section className="remake-report-card remake-saved-text"><header><FileText/><h3>{title}</h3></header><p>{children || '这条记录未保存此内容。'}</p></section>;
}

export function RemakeSavedInputs({ project, stage, sourceUrl, videoRef, onPreview }) {
  const { product, copy } = project.changes;
  const target = project.materials.find(item => item.id === product.materialId);
  if (stage === 1) return <>
    {sourceUrl ? <div className="remake-source-player"><GlassVideo ref={videoRef} src={sourceUrl} controls playsInline preload="metadata"/><div><span title={project.source?.name}>{project.source?.name}</span><small>{timeLabel(project.source?.duration)}</small></div></div> : <p className="remake-note">本条记录的原视频未归档或不可用。</p>}
    <dl className="remake-saved-facts"><div><dt>镜头证据</dt><dd>{project.keyframeIds.length} 张</dd></div><div><dt>主要片段</dt><dd>{project.analysis?.sections?.length ?? '未保存'}</dd></div></dl>
    <p className="remake-note">右侧为这条记录已保存的识别结果与原片截图。</p>
  </>;
  if (stage === 2) return <>
    <section className="remake-saved-input"><h3><ImagePlus/>内容 / 产品</h3><p className="remake-note">{product.enabled ? '已选择替换' : '保留原片内容'}</p>{product.enabled && <>{target ? <SavedImage item={target} label="历史替换素材" onPreview={onPreview}/> : <p className="remake-note">未保存替换图片</p>}<p className="remake-saved-copy">{product.description || '未填写产品描述'}</p></>}</section>
    <section className="remake-saved-input"><h3><FileText/>视频文案</h3><p className="remake-note">{copy.enabled ? '已选择修改文案' : '沿用原片文案'}</p>{copy.enabled && <><dl className="remake-saved-facts"><div><dt>主题</dt><dd>{copy.topic || '未填写'}</dd></div><div><dt>产品名称</dt><dd>{copy.productName || '未填写'}</dd></div></dl><p className="remake-saved-copy">{copy.text || '未填写文案'}</p></>}</section>
  </>;
  const settings = project.settings;
  return <><dl className="remake-saved-facts"><div><dt>生成模型</dt><dd>{settings.model}</dd></div><div><dt>画面比例</dt><dd>{settings.ratio === 'adaptive' ? '跟随原片' : settings.ratio}</dd></div><div><dt>画质</dt><dd>{settings.quality}</dd></div><div><dt>视频时长</dt><dd>{timeLabel(settings.duration)}</dd></div><div><dt>生成声音</dt><dd>{settings.audio ? '开启' : '关闭'}</dd></div></dl><p className="remake-note">以上为记录保存的参数。点击左侧卡片底部步骤可回看识别结果、替换要求与目标分镜。</p>{project.videoTaskId && <p className="remake-note">任务编号：{project.videoTaskId}</p>}</>;
}

export function RemakeSavedEvidence({ project, stage, onPreview }) {
  if (stage === 1) return <div className="remake-saved-process" aria-label="已保存的原片识别过程">
    <section className="remake-report-card"><header><ScanLine/><h3>原片识别结果</h3></header><p>{project.analysis?.summary || '这条记录未保存可展示的识别概括。'}</p></section>
    <TextCard title="原视频文案">{project.transcript}</TextCard>
    <section className="remake-report-card"><header><Layers3/><h3>原片关键帧</h3></header>{project.keyframeIds.length ? <div className="remake-saved-keyframes">{project.keyframeIds.map(id => { const item = project.materials.find(media => media.id === id); return <figure key={id}><SavedImage item={item} label={`${id}原片关键帧`} onPreview={onPreview}/><figcaption>{timeLabel(item?.time)}</figcaption></figure>; })}</div> : <p>这条记录未保存原片关键帧。</p>}</section>
    <section className="remake-report-card remake-prompt"><header><FileText/><h3>识别后的仿制提示词</h3></header><pre className="prompt-content-surface">{project.basePrompt || '这条记录未保存识别提示词。'}</pre></section>
  </div>;
  const frames = savedTurboFrames(project);
  const copyText = project.revision?.copyText ?? (project.changes.copy.enabled ? project.changes.copy.text : project.transcript);
  return <div className="remake-saved-process" aria-label="已保存的替换与分镜过程">
    {isLegacyRemake(project) && !frames.length && <p className="remake-note">原版记录直接使用原片截图的生成流程，未包含目标分镜编辑步骤。已有资料保持不变，不会自动补生成或扣费。</p>}
    <section className="remake-report-card"><header><ImagePlus/><h3>已生成的目标分镜</h3></header><p>原片截图与本条记录保存的目标图对照，点击图片可放大查看。</p>{frames.length ? <div className="turbo-frames">{frames.map((frame, index) => <figure key={frame.id}><figcaption>{index + 1}. {frame.title} · {timeLabel(frame.time)}</figcaption><div className="turbo-comparison"><div><SavedImage item={frame.source} label={`历史原片分镜 ${index + 1}`} onPreview={onPreview}/><small>原片截图</small></div><div><SavedImage item={frame.target} label={`历史目标分镜 ${index + 1}`} onPreview={onPreview}/><small>{frame.target ? '已保存的目标图' : frame.status === 'completed' ? '目标图归档缺失' : '尚无已归档的目标图'}</small></div></div></figure>)}</div> : <p className="remake-note">这条记录未保存目标分镜，不会自动补生成。</p>}</section>
    {project.revision?.changeSummary?.length > 0 && <TextCard title="本次修改">{Array.isArray(project.revision.changeSummary) ? project.revision.changeSummary.join('；') : project.revision.changeSummary}</TextCard>}
    <TextCard title="修改后的口播文案">{copyText || '没有独立的口播文案，具体声音要求见下方已保存提示词。'}</TextCard>
    <section className="remake-report-card remake-prompt"><header><FileText/><h3>修改后的提示词</h3></header><pre className="prompt-content-surface">{project.finalPrompt || '这条记录未保存修改后的提示词。'}</pre></section>
  </div>;
}
