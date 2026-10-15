import {useEffect,useId,useRef,useState} from 'react';
export function useHomePrefill({request,dirty,busy,onApply,notify}){
  const [pending,setPending]=useState(null),dialog=useRef(null),consumed=useRef(null),latest=useRef(null);
  const titleId=useId();
  latest.current={dirty,busy,onApply,notify};
  useEffect(()=>{
    if(!request||consumed.current===request.id)return;
    consumed.current=request.id;
    const state=latest.current;
    if(state.busy){state.notify?.('当前任务仍在运行，未替换已有内容。请结束任务后从首页重新进入。');return;}
    if(state.dirty)setPending(request);else state.onApply(request.prompt,request.parameters);
  },[request]);
  useEffect(()=>{if(pending)dialog.current?.showModal();else dialog.current?.close();},[pending]);
  const parametersOnly=pending&&typeof pending.prompt!=='string';
  return <dialog ref={dialog} className="home-prefill-confirm" onCancel={()=>setPending(null)} onClose={()=>setPending(null)} aria-labelledby={titleId}><h2 id={titleId}>{parametersOnly?'应用首页参数？':'替换当前创作草稿？'}</h2><p>{parametersOnly?'此工作台已有内容。仅更新首页选定的参数，保留已有提示词和素材，不修改已保存作品。':'此工作台已有内容。使用首页的创作描述与参数会开始新的草稿，不修改已保存作品。'}</p><footer><button onClick={()=>setPending(null)}>保留当前内容</button><button className="home-enter" onClick={()=>{if(pending&&!latest.current.busy){latest.current.onApply(pending.prompt,pending.parameters);setPending(null);}else latest.current.notify?.('任务仍在运行，暂不能替换草稿。');}}>{parametersOnly?'应用首页参数':'使用首页描述'}</button></footer></dialog>;
}
