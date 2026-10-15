import {useEffect,useState} from 'react';

export function homePreviewRuns({active,inView,documentVisible,reducedMotion,previewRequested}) {
  return Boolean(active&&inView&&documentVisible&&!reducedMotion&&previewRequested);
}

export function pointOutsideRect(x,y,rect) {
  return x<rect.left||x>rect.right||y<rect.top||y>rect.bottom;
}

// One pair of preference listeners serves all homepage media cards.
export function useHomeMediaEnvironment() {
  const [documentVisible,setDocumentVisible]=useState(()=>!document.hidden);
  const [reducedMotion,setReducedMotion]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(()=>{
    const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
    const visibility=()=>setDocumentVisible(!document.hidden);
    const motion=()=>setReducedMotion(preference.matches);
    document.addEventListener('visibilitychange',visibility);
    preference.addEventListener('change',motion);
    return()=>{
      document.removeEventListener('visibilitychange',visibility);
      preference.removeEventListener('change',motion);
    };
  },[]);
  return {documentVisible,reducedMotion};
}
