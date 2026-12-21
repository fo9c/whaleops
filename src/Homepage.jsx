import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Download,X,Play} from 'lucide-react';
import {HOME_FEATURES,HOME_SHOWCASE} from './home-content.mjs';
import {HomeCreator} from './HomeCreator.jsx';
import {homePreviewRuns,pointOutsideRect,useHomeMediaEnvironment} from './home-media.mjs';
import './homepage.css';

function HomeMedia({asset,detail=false,active=true,previewRequested=false,environment}) {
  const holder=useRef(null),video=useRef(null);
  const [visible,setVisible]=useState(detail),[inView,setInView]=useState(false);
  const [failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const element=holder.current;
    const viewportObserver=new IntersectionObserver(([entry])=>setInView(entry.isIntersecting));
    viewportObserver.observe(element);
    const loadObserver=detail?null:new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setVisible(true);loadObserver.disconnect();}
    },{rootMargin:'120px'});
    loadObserver?.observe(element);
    return()=>{viewportObserver.disconnect();loadObserver?.disconnect();};
  },[detail]);
  useEffect(()=>{
    const element=video.current;
    if(!element)return;
    // Detail playback is user-controlled. Returning to the tab never restarts it.
    if(detail){
      if(!active||!inView||!environment.documentVisible)element.pause();
      return()=>element.pause();
    }
    let cancelled=false;
    if(homePreviewRuns({active,inView,previewRequested,...environment})){
      element.play().then(()=>{if(cancelled)element.pause();}).catch(()=>{});
    }else element.pause();
    return()=>{cancelled=true;element.pause();};
  },[active,inView,previewRequested,environment.documentVisible,environment.reducedMotion,visible,detail,failed,retry]);
  const mediaUrl=detail?(asset.mediaUrl||asset.src):(asset.previewSrc||asset.mediaUrl||asset.src);
  return <div ref={holder} className={'home-media '+(detail?'home-media-detail':'')}
    style={{'--media-ratio':asset.width+' / '+asset.height}}>
    {failed?<div className="home-media-fallback" role="status" aria-live="polite">
      <span>预览暂不可用，仍可查看{asset.promptKind==='original'?'原始提示词':'创作描述'}</span>
      {detail&&<button type="button" onClick={()=>{setFailed(false);setRetry(value=>value+1);}}>重新加载预览</button>}
    </div>:visible&&(
      asset.kind==='video'
        ?<video key={retry} ref={video} src={mediaUrl} poster={asset.poster} controls={detail} muted={!detail} playsInline
          preload={detail?'metadata':'none'} aria-label={detail?asset.title:undefined} aria-hidden={!detail} tabIndex={detail?undefined:-1}
          onError={()=>setFailed(true)}/>
        :<img key={retry} src={mediaUrl} alt={detail?asset.title:''} width={asset.width} height={asset.height}
          loading={detail?'eager':'lazy'} decoding="async" onError={()=>setFailed(true)}/>
    )}
    {!detail&&asset.kind==='video'&&<Play aria-hidden="true" className="home-video-mark"/>}
  </div>;
}

function HomeMediaCard({asset,active,environment,className,label,onClick,children}) {
  const [hovered,setHovered]=useState(false),[focused,setFocused]=useState(false);
  useEffect(()=>{if(!active){setHovered(false);setFocused(false);}},[active]);
  return <button type="button" className={className} onClick={onClick} aria-label={label}
    onPointerEnter={event=>{if(event.pointerType!=='touch')setHovered(true);}}
    onPointerLeave={()=>setHovered(false)} onPointerCancel={()=>setHovered(false)}
    onFocus={event=>setFocused(event.currentTarget.matches(':focus-visible'))} onBlur={()=>setFocused(false)}>
    <HomeMedia asset={asset} active={active} environment={environment} previewRequested={hovered||focused}/>
    {children}
  </button>;
}

function HomeReferenceCard({attachment,index}) {
  const [failed,setFailed]=useState(false);
  const name=attachment.name||`参考素材 ${index+1}`;
  return <li className="home-reference">
    <a className="home-reference-preview" href={attachment.mediaUrl} target="_blank" rel="noopener noreferrer"
      aria-label={`查看${name}原图（在新窗口打开）`}>
      {failed?<span>预览暂不可用</span>:<img src={attachment.previewSrc||attachment.mediaUrl} alt={name}
        width={attachment.width} height={attachment.height} loading="lazy" decoding="async" onError={()=>setFailed(true)}/>}
    </a>
    <div className="home-reference-caption"><span>{name}</span>
      <a className="home-reference-download" href={attachment.mediaUrl} download aria-label={`下载${name}`} title={`下载${name}`}>
        <Download aria-hidden="true"/>
      </a>
    </div>
  </li>;
}

function FeatureRail({active,environment,onNavigate}) {
  const rail=useRef(null);
  const [edges,setEdges]=useState({start:true,end:false});
  useEffect(()=>{
    const element=rail.current;
    const update=()=>{
      const next={start:element.scrollLeft<2,end:element.scrollLeft+element.clientWidth>=element.scrollWidth-2};
      setEdges(previous=>previous.start===next.start&&previous.end===next.end?previous:next);
    };
    element.addEventListener('scroll',update,{passive:true});
    const observer=new ResizeObserver(update);
    observer.observe(element);
    update();
    return()=>{element.removeEventListener('scroll',update);observer.disconnect();};
  },[]);
  const scroll=direction=>rail.current?.scrollBy({
    left:direction*rail.current.clientWidth*.85,
    behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',
  });
  return <section className="home-features" aria-labelledby="home-features-title">
    <header><h2 id="home-features-title">最新上新</h2><div>
      <button type="button" aria-label="查看前面的展示" aria-controls="home-feature-rail" disabled={edges.start} onClick={()=>scroll(-1)}>上一组</button>
      <button type="button" aria-label="查看后面的展示" aria-controls="home-feature-rail" disabled={edges.end} onClick={()=>scroll(1)}>下一组</button>
    </div></header>
    <div ref={rail} id="home-feature-rail" className="home-feature-rail" role="region" aria-label="横向上新展示" tabIndex={0}>
      {HOME_FEATURES.map(feature=><HomeMediaCard key={feature.id} asset={feature} active={active} environment={environment} className="home-feature-card"
        onClick={()=>onNavigate(feature.tool)} label={'进入'+feature.title}>
        <span className="home-feature-copy"><b>{feature.title}</b><small>{feature.description}</small></span>
      </HomeMediaCard>)}
    </div>
  </section>;
}

export function Homepage({active,onNavigate,onPrefill}) {
  const [selected,setSelected]=useState(null);
  const dialog=useRef(null),backdropPress=useRef(false),opener=useRef(null);
  const environment=useHomeMediaEnvironment();
  const originalPrompt=selected?.promptKind==='original';
  const references=selected?.attachments||[];
  useEffect(()=>{if(!active)setSelected(null);},[active]);
  useEffect(()=>{
    if(selected&&!dialog.current?.open)dialog.current?.showModal();
    else if(!selected&&dialog.current?.open)dialog.current.close();
  },[selected]);
  return <div className="home-page">
    <a className="home-skip" href="#home-showcase">跳到作品展示</a>
    <HomeCreator active={active&&!selected} onNavigate={onNavigate} onPrefill={onPrefill}/>
    <FeatureRail active={active&&!selected} environment={environment} onNavigate={onNavigate}/>
    <section id="home-showcase" tabIndex={-1} className="home-showcase" aria-label="精选图像与短片展示">
      <div className="home-waterfall">{HOME_SHOWCASE.map(asset=><HomeMediaCard className="home-work" key={asset.id} asset={asset}
        active={active&&!selected} environment={environment}
        onClick={event=>{opener.current=event.currentTarget;setSelected(asset);}} label={'查看'+asset.title+'详情'}>
        <span className="home-work-caption"><span>{asset.title}</span><ArrowUpRight aria-hidden="true"/></span>
      </HomeMediaCard>)}</div>
    </section>
    <dialog ref={dialog} className="home-detail" onCancel={()=>setSelected(null)} onClose={()=>{
      setSelected(null);
      if(active&&opener.current?.isConnected)opener.current.focus({preventScroll:true});
    }} onPointerDown={event=>{
      backdropPress.current=event.target===dialog.current&&pointOutsideRect(event.clientX,event.clientY,dialog.current.getBoundingClientRect());
    }} onClick={event=>{
      if(backdropPress.current&&event.target===dialog.current&&pointOutsideRect(event.clientX,event.clientY,dialog.current.getBoundingClientRect()))setSelected(null);
      backdropPress.current=false;
    }} aria-labelledby="home-detail-title" aria-describedby={selected?'home-detail-description':undefined}>
      {selected&&<>
        <header><h2 id="home-detail-title">{selected.title}</h2><button type="button" aria-label="关闭作品详情" onClick={()=>setSelected(null)}><X aria-hidden="true"/></button></header>
        <div className="home-detail-body">
          <div className="home-detail-media"><HomeMedia key={selected.id} asset={selected} detail active={active} environment={environment}/>
            {references.length>0&&<section className="home-references" aria-labelledby="home-references-title">
              <h3 id="home-references-title">参考素材</h3>
              <ul>{references.map((attachment,index)=><HomeReferenceCard key={attachment.id||attachment.mediaUrl} attachment={attachment} index={index}/>)}</ul>
            </section>}
          </div>
          <div className="home-detail-copy"><span>内置{selected.displayRole || '展示素材'}{!originalPrompt&&' · 创意起点'}</span>
            <h3 id="home-prompt-title">{originalPrompt?'原始提示词':'创作描述'}</h3>
            <p tabIndex={0} aria-labelledby="home-prompt-title">{selected.prompt}</p>
            <small id="home-detail-description">{originalPrompt
              ?'提示词按示例原文保留，展示素材不代表你的生成记录，也不保证复现效果。使用此创意只预填提示词，参数可在工作台继续设置。'
              :'展示素材不代表你的生成记录，创作描述仅作创意起点，不是原始生成参数。使用此创意只预填描述，参考素材与参数可在工作台继续设置。'}
              {references.length>0&&<span className="home-reference-note">参考素材已保存在本地，可下载后在图像生成中上传，不会自动带入。</span>}
            </small>
            <button type="button" className="home-enter" onClick={()=>{
              // Close first so native dialog focus restoration precedes route focus.
              dialog.current?.close();
              onPrefill(selected.kind==='video'?'generate':'image-call',selected.prompt.trim());
              setSelected(null);
            }}>使用此创意<ArrowUpRight aria-hidden="true"/></button>
          </div>
        </div>
      </>}
    </dialog>
  </div>;
}
