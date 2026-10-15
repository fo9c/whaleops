import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,ChevronDown,Image,Pause,Play,Settings2,Type,Video,X} from 'lucide-react';
import {RecordFilterSelect} from './RecordSource.jsx';
import {AspectRatioGlyph} from './AspectRatioGlyph.jsx';
import {HOME_MODES} from './home-content.mjs';
import {HOME_CREATION_DEFAULTS,IMAGE_ASPECT_PRESETS,IMAGE_RESOLUTION_PRESETS,VIDEO_RATIO_OPTIONS,VIDEO_RESOLUTION_OPTIONS,homeCreationRequest} from './home-creation.mjs';
import {useHomeMotion} from './useHomeMotion.mjs';

const icons={generate:Video,'image-call':Image,'text-chat':Type};
const modeOptions=HOME_MODES.map(mode=>({value:mode.id,label:mode.label+'创作'}));

function ParameterChoices({label,options,value,onChange,ratios=false}) {
  return <fieldset className={'home-parameter-group '+(ratios?'home-ratio-group':'')}>
    <legend>{label}</legend><div>{options.map(option=><button type="button" key={option.id}
      aria-pressed={value===option.id}
      aria-label={label+'：'+(option.name||option.label)+(option.id.endsWith('P')?'，'+option.id:'')}
      onClick={()=>onChange(option.id)}>
      {ratios&&<AspectRatioGlyph ratio={option.id}/>}
      <span>{ratios?(option.id==='auto'?'智能':option.id==='adaptive'?'自适应':option.id):option.label}</span>
      {!ratios&&value===option.id&&<Check aria-hidden="true"/>}
    </button>)}</div>
  </fieldset>;
}

export function HomeCreator({active,onNavigate,onPrefill}) {
  const [mode,setMode]=useState('generate'),[prompt,setPrompt]=useState('');
  const [parameters,setParameters]=useState(()=>structuredClone(HOME_CREATION_DEFAULTS));
  const [changed,setChanged]=useState({}),[open,setOpen]=useState(false);
  const [position,setPosition]=useState({});
  const trigger=useRef(null),panel=useRef(null),motionToggle=useRef(null),entry=useRef(null);
  const ambient=useHomeMotion(active);
  const modeInfo=HOME_MODES.find(item=>item.id===mode),Icon=icons[mode];
  const presets=parameters[mode];
  useEffect(()=>{if(!active)setOpen(false);},[active]);
  useLayoutEffect(()=>{
    if(!open)return;
    const place=()=>{
      const rect=trigger.current?.getBoundingClientRect();
      if(!rect)return;
      const width=Math.min(520,window.innerWidth-24);
      const below=window.innerHeight-rect.bottom-20,above=rect.top-20;
      const upwards=below<Math.min(panel.current?.scrollHeight||380,380)&&above>below;
      setPosition({width,left:Math.max(12,Math.min(rect.left,window.innerWidth-width-12)),maxHeight:Math.max(80,Math.min(460,upwards?above:below)),...(upwards?{bottom:window.innerHeight-rect.top+10}:{top:rect.bottom+10})});
    };
    place();
    panel.current?.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    const outside=event=>{if(!panel.current?.contains(event.target)&&!trigger.current?.contains(event.target))setOpen(false);};
    const escape=event=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus({preventScroll:true});}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    document.addEventListener('keydown',escape);
    window.addEventListener('resize',place);
    window.addEventListener('scroll',place,true);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
  },[open]);
  const update=(key,value)=>{
    setParameters(previous=>({...previous,[mode]:{...previous[mode],[key]:value}}));
    setChanged(previous=>({...previous,[mode]:true}));
  };
  const chooseMode=value=>{setMode(value);setOpen(false);};
  const enter=event=>{
    event.preventDefault();
    setOpen(false);
    const request=homeCreationRequest(mode,prompt,presets,changed[mode]);
    if(request)onPrefill(mode,request.prompt,request.parameters);
    else onNavigate(mode);
  };
  const imageAspect=IMAGE_ASPECT_PRESETS.find(item=>item.id===presets?.aspect);
  const imageQuality=IMAGE_RESOLUTION_PRESETS.find(item=>item.id===presets?.resolution);
  const summary=mode==='image-call'
    ?imageAspect?.name+' · '+(presets.aspect==='auto'?'由模型决定':imageQuality?.label)
    :(presets?.ratio==='adaptive'?'自适应':presets?.ratio)+' · '+presets?.resolution+' · '+presets?.duration+'s';
  return <section className={'home-create '+(active?'is-active':'')} aria-labelledby="home-title">
    <header><h1 id="home-title">今天，想创作什么？</h1><p>从一个想法开始，让创作发生。</p></header>
    <form className="home-composer" onSubmit={enter}>
      <div ref={ambient.ambientRef} className="home-composer-ambient" aria-hidden="true" data-running={ambient.running}>
        <span className="home-ambient-cloud home-ambient-cloud-a"/>
        <span className="home-ambient-cloud home-ambient-cloud-b"/>
        <span className="home-ambient-cloud home-ambient-cloud-c"/>
      </div>
      <label className="sr-only" htmlFor="home-prompt">创作想法</label>
      <textarea id="home-prompt" name="creativeIdea" autoComplete="off" maxLength={12000}
        value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder={modeInfo.placeholder}/>
      <div className="home-composer-footer">
        <div className="home-creation-controls">
          <RecordFilterSelect value={mode} onChange={chooseMode} options={modeOptions} ariaLabel="创作类型" icon={Icon}/>
          {presets&&<button ref={trigger} className="home-parameter-trigger" type="button"
            aria-label={'创作参数：'+summary} aria-haspopup="dialog" aria-expanded={open}
            aria-controls={open?'home-parameters':undefined} onClick={()=>setOpen(previous=>!previous)}>
            <Settings2 aria-hidden="true"/><span>{summary}</span><ChevronDown aria-hidden="true"/>
          </button>}
        </div>
        <div className="home-composer-actions">
          {!ambient.reducedMotion&&<button ref={motionToggle} type="button" className="home-motion-toggle" aria-pressed={ambient.paused}
            aria-label="暂停背景动效" title={ambient.paused?'播放背景动效':'暂停背景动效'}
            onClick={ambient.togglePaused}>{ambient.paused?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>}</button>}
          <button ref={entry} className="home-enter" type="submit">进入创作</button>
        </div>
      </div>
      {open&&presets&&createPortal(<div id="home-parameters" ref={panel} className="home-parameters" role="dialog" aria-label="创作参数" style={position}
        onKeyDown={event=>{
          if(event.key==='Tab'){
            const items=[...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled)')];
            const boundary=event.shiftKey?items[0]:items.at(-1);
            if(event.target===boundary){
              event.preventDefault();setOpen(false);
              (event.shiftKey?trigger.current:(motionToggle.current||entry.current))?.focus({preventScroll:true});
            }
            return;
          }
          if(event.target.tagName==='INPUT')return;
          const group=event.target.closest('fieldset');
          if(!group)return;
          const buttons=[...group.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
          const next=['ArrowRight','ArrowDown'].includes(event.key)?(index+1)%buttons.length:['ArrowLeft','ArrowUp'].includes(event.key)?(index-1+buttons.length)%buttons.length:event.key==='Home'?0:event.key==='End'?buttons.length-1:-1;
          if(next>=0){event.preventDefault();buttons[next].focus();}
        }}>
        <header><span>创作参数</span><button type="button" aria-label="收起创作参数" onClick={()=>{setOpen(false);trigger.current?.focus({preventScroll:true});}}><X aria-hidden="true"/></button></header>
        <ParameterChoices label="画面比例" ratios options={mode==='image-call'?IMAGE_ASPECT_PRESETS:VIDEO_RATIO_OPTIONS}
          value={mode==='image-call'?presets.aspect:presets.ratio} onChange={value=>update(mode==='image-call'?'aspect':'ratio',value)}/>
        {mode==='image-call'&&presets.aspect==='auto'
          ?<div className="home-auto-quality"><span>输出画质</span><p>由模型决定</p></div>
          :<ParameterChoices label="输出画质" options={mode==='image-call'?IMAGE_RESOLUTION_PRESETS:VIDEO_RESOLUTION_OPTIONS}
            value={presets.resolution} onChange={value=>update('resolution',value)}/>}
        {mode==='generate'&&<div className="home-duration">
          <div><label htmlFor="home-duration">视频时长</label><output htmlFor="home-duration">{presets.duration} 秒</output></div>
          <input id="home-duration" name="videoDuration" autoComplete="off" type="range" min="2" max="30" step="1"
            value={presets.duration} aria-valuetext={presets.duration+' 秒'} onChange={event=>update('duration',Number(event.target.value))}/>
          <div className="home-duration-markers" aria-hidden="true"><span>2s</span><span>10s</span><span>20s</span><span>30s</span></div>
        </div>}
      </div>,document.body)}
    </form>
  </section>;
}
