import {useEffect,useRef,useState} from 'react';

export function homeMotionRuns({active,inView,documentVisible,paused,reducedMotion}) {
  return Boolean(active&&inView&&documentVisible&&!paused&&!reducedMotion);
}

// React updates only on visibility/preferences changes, never on animation frames.
export function useHomeMotion(active) {
  const ambientRef=useRef(null);
  const [inView,setInView]=useState(false);
  const [documentVisible,setDocumentVisible]=useState(()=>typeof document!=='undefined'&&!document.hidden);
  const [reducedMotion,setReducedMotion]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [paused,setPaused]=useState(false);
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>setInView(entry.isIntersecting),{threshold:0});
    if(ambientRef.current)observer.observe(ambientRef.current);
    const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
    const visibility=()=>setDocumentVisible(!document.hidden);
    const motion=()=>setReducedMotion(preference.matches);
    document.addEventListener('visibilitychange',visibility);
    preference.addEventListener('change',motion);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',visibility);preference.removeEventListener('change',motion);};
  },[]);
  return {
    ambientRef,paused,reducedMotion,
    running:homeMotionRuns({active,inView,documentVisible,paused,reducedMotion}),
    togglePaused:()=>setPaused(previous=>!previous),
  };
}
