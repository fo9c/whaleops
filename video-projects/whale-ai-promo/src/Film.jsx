import React, {useLayoutEffect,useMemo} from 'react';
import {AbsoluteFill,Audio,Img,Sequence,staticFile,useCurrentFrame,useVideoConfig} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import {useLoader,useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {FileText,Image,Video,ScanSearch,WandSparkles,Mic,RefreshCw,FolderOpen,Layers,Users,Download,AudioLines,Check} from 'lucide-react';
import {FPS,shotAt,groupStart,ease,mix,pointerAt} from './timeline.mjs';
import './film.css';

const FILES = {
  home:'screens/home.jpg',remake:'screens/remake.jpg',presenter:'screens/presenter.jpg',replacement:'screens/replacement.jpg',
  text:'screens/text.jpg',image:'screens/image.jpg',video:'screens/video-modes.jpg',
  'image-analysis':'screens/image-analysis.jpg','video-analysis':'screens/video-analysis.jpg',audio:'screens/audio.jpg',
  collect:'screens/collect.jpg',breakdown:'screens/breakdown.jpg',assets:'screens/assets.jpg',materials:'screens/materials.jpg',characters:'screens/characters.jpg',
  product:'media/result-tumbler.png',reference:'media/reference-tumbler.png',lifestyle:'media/model-tumbler.png',
  portrait:'media/digital-human-model-sample.png',storyboard:'media/digital-human-storyboard-sample.png',logo:'media/whale-ai-logo.png',cursor:'media/cursor.svg',
};
const DIMENSIONS = {
  home:[1584,990],remake:[1584,990],presenter:[1584,990],replacement:[1584,990],
  text:[442,976],image:[454,976],video:[442,976],'image-analysis':[442,976],'video-analysis':[442,976],audio:[442,976],
  collect:[1368,84],breakdown:[1368,84],assets:[1368,84],materials:[1368,84],characters:[1368,84],
  product:[1586,992],reference:[1672,941],lifestyle:[1122,1402],portrait:[768,1344],storyboard:[768,1344],logo:[480,180],cursor:[96,96],
};
const clamp = x=>Math.max(0,Math.min(1,x));
function roundedShape(w,h,r) {
  const s=new THREE.Shape(),x=-w/2,y=-h/2;
  s.moveTo(x+r,y);s.lineTo(x+w-r,y);s.quadraticCurveTo(x+w,y,x+w,y+r);
  s.lineTo(x+w,y+h-r);s.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  s.lineTo(x+r,y+h);s.quadraticCurveTo(x,y+h,x,y+h-r);
  s.lineTo(x,y+r);s.quadraticCurveTo(x,y,x+r,y);return s;
}
function LoadedTextures({children}) {
  const names=Object.keys(FILES);
  const textures=useLoader(THREE.TextureLoader,names.map(n=>staticFile(FILES[n])));
  const mapped=useMemo(()=>Object.fromEntries(names.map((n,i)=>{
    const t=textures[i];t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return [n,t];
  })),[textures]);
  return children(mapped);
}

function Cursor({texture,w,h,pointer,seconds,clicks=[],opacity=1}) {
  const x=(pointer.u-.5)*w,y=(.5-pointer.v)*h;
  const click=clicks.map(c=>seconds-c).find(d=>d>=0&&d<.5);
  const press=click!==undefined ? Math.sin(clamp(click/.22)*Math.PI)*.08 : 0;
  const size=.46;
  return <group position={[x,y,.23-press]}>
    <mesh position={[size*.36,-size*.36,.03]} scale={1-press} renderOrder={100}>
      <planeGeometry args={[size,size]}/>
      <meshBasicMaterial map={texture} transparent opacity={opacity} toneMapped={false} depthWrite={false} depthTest={false}/>
    </mesh>
    {click!==undefined&&<mesh position={[0,0,.015]} scale={.35+click*2.7} renderOrder={99}>
      <ringGeometry args={[.105,.122,48]}/>
      <meshBasicMaterial color="#6488f2" transparent opacity={(1-click/.5)*opacity} side={THREE.DoubleSide} depthWrite={false} depthTest={false}/>
    </mesh>}
  </group>;
}

function Screen({textures,name,width=15.2,position=[0,0,0],rotation=[0,0,0],opacity=1,crop=[0,0,1,1],pointer,seconds=0,clicks=[]}) {
  const [sourceW,sourceH]=DIMENSIONS[name];
  const h=width*(sourceH*crop[3])/(sourceW*crop[2]);
  const texture=useMemo(()=>{
    const t=textures[name].clone();t.repeat.set(crop[2],crop[3]);t.offset.set(crop[0],1-crop[1]-crop[3]);t.needsUpdate=true;return t;
  },[textures,name,...crop]);
  useLayoutEffect(()=>()=>texture.dispose(),[texture]);
  const shape=useMemo(()=>roundedShape(width+.08,h+.08,.13),[width,h]);
  const screenShape=useMemo(()=>roundedShape(width,h,.105),[width,h]);
  const geometry=useMemo(()=>new THREE.ShapeGeometry(screenShape),[screenShape]);
  useMemo(()=>{
    const pos=geometry.attributes.position,uv=geometry.attributes.uv;
    for(let i=0;i<pos.count;i++)uv.setXY(i,(pos.getX(i)+width/2)/width,(pos.getY(i)+h/2)/h);
  },[geometry,width,h]);
  useLayoutEffect(()=>()=>geometry.dispose(),[geometry]);
  return <group position={position} rotation={rotation}>
    <mesh position={[.10,-.12,-.055]}>
      <shapeGeometry args={[shape]}/><meshBasicMaterial color="#030d20" transparent opacity={opacity*.34}/>
    </mesh>
    <mesh position={[0,0,-.055]}>
      <extrudeGeometry args={[shape,{depth:.055,bevelEnabled:true,bevelSize:.018,bevelThickness:.012,bevelSegments:2,steps:1}]}/>
      <meshStandardMaterial color="#8090b0" metalness={.72} roughness={.34} transparent opacity={opacity}/>
    </mesh>
    <mesh geometry={geometry} position={[0,0,.025]}>
      <meshBasicMaterial map={texture} toneMapped={false} transparent opacity={opacity}/>
    </mesh>
    {pointer&&<Cursor texture={textures.cursor} w={width} h={h} pointer={pointer} seconds={seconds} clicks={clicks} opacity={opacity}/>}
  </group>;
}

function Camera({pointer,phase,reducedMotion}) {
  const {camera}=useThree();
  useLayoutEffect(()=>{
    const dx=reducedMotion?0:(pointer.u-.5)*.85;
    const dy=reducedMotion?0:(.5-pointer.v)*.42;
    const pulse=reducedMotion?0:Math.max(...[.95,1.1,2.2].map(t=>Math.max(0,1-Math.abs(phase-t)/.18)));
    camera.position.set(dx,dy,18.4-.30*ease(phase/1.8)-pulse*.18);
    camera.lookAt(dx*.45,dy*.45,0);camera.updateProjectionMatrix();
  },[camera,pointer.u,pointer.v,phase,reducedMotion]);return null;
}

function VideoScreen({width=4.7,position=[0,0,1.5],rotation=[0,0,0]}) {
  const frame=useCurrentFrame();
  const texture=useLoader(THREE.TextureLoader,staticFile(`media/product-frames-${String(Math.max(1,Math.min(180,frame+1))).padStart(3,'0')}.jpg`));
  texture.colorSpace=THREE.SRGBColorSpace;
  const h=width*1280/720;
  return <group position={position} rotation={rotation}>
    <mesh position={[0,0,-.055]}><boxGeometry args={[width+.06,h+.06,.10]}/><meshStandardMaterial color="#91a0bc" metalness={.62} roughness={.4}/></mesh>
    <mesh><planeGeometry args={[width,h]}/><meshBasicMaterial map={texture} toneMapped={false}/></mesh>
  </group>;
}

function SpatialScene({shot,seconds,reducedMotion}) {
  const f=useCurrentFrame(),local=seconds-shot.start;
  const intro=ease(local/.60),exit=1-ease((local-(shot.end-shot.start-.28))/.28);
  const opacity=intro*exit;
  const keyMap={
    home:[[0,.91,.75],[.8,.65,.25],[2.4,.83,.316],[3.3,.83,.316],[4.2,.061,.69]],
    text:[[0,.9,.7],[.8,.47,.32],[1.6,.42,.46]],image:[[0,.9,.7],[.7,.52,.23],[1.6,.48,.38]],
    video:[[0,.82,.62],[.6,.48,.51],[1.1,.48,.51],[1.9,.25,.67],[2.8,.72,.82]],
    'image-analysis':[[0,.8,.8],[.75,.52,.21],[1.8,.45,.55]],'video-analysis':[[0,.4,.55],[.9,.56,.22],[1.9,.51,.5]],
    remake:[[0,.085,.812],[.8,.058,.812],[1.6,.245,.26],[2.8,.22,.85]],
    'remake-replace':[[0,.2,.80],[.8,.39,.82],[1.7,.4,.47],[3.2,.64,.46]],
    'remake-review':[[0,.48,.48],[1.0,.61,.82],[2.2,.79,.44],[4,.83,.77]],
    presenter:[[0,.10,.65],[.9,.47,.24],[2.3,.64,.39],[3.8,.79,.61],[4.8,.83,.78]],
    replacement:[[0,.058,.685],[.7,.54,.15],[1.8,.27,.46],[3.1,.83,.56]],
    support:[[0,.8,.6],[.8,.3,.4],[1.6,.55,.4],[2.7,.8,.4]],libraries:[[0,.8,.5],[.9,.3,.4],[1.7,.55,.4],[2.5,.78,.4]],
    examples:[[0,.84,.63],[1,.50,.52],[2.3,.5,.52],[4.8,.51,.63]],outro:[[0,.6,.5],[1.3,.56,.58],[2.4,.56,.58]],
  };
  const pointer=pointerAt(local,keyMap[shot.kind]);
  const tilt=reducedMotion?[0,0,0]:[(pointer.v-.5)*.085,(pointer.u-.5)*.15,0];
  const float=reducedMotion?0:Math.sin(f/FPS*.5)*.045;
  const pan=reducedMotion?0:(1-intro)*1.2;
  return <>
    <Camera pointer={pointer} phase={local} reducedMotion={reducedMotion}/>
    <ambientLight intensity={1.7}/><directionalLight position={[0,5,8]} intensity={3.5} color="#d5e3ff"/>
    <pointLight position={[-9,-3,3]} intensity={8} color="#6488ef" distance={24}/>
    <LoadedTextures>{textures=><group position={[pan,float,0]}>
      {shot.kind==='home'&&<>
        <Screen textures={textures} name="product" width={4.1} position={[-7,.6,-3]} rotation={[0,.16,-.035]} opacity={opacity*.8}/>
        <Screen textures={textures} name="lifestyle" width={3.2} position={[7.2,-.8,-3.8]} rotation={[0,-.22,.04]} opacity={opacity*.8}/>
        <Screen textures={textures} name="home" width={15.2+intro*.30} position={[0,0,0]} rotation={tilt} opacity={opacity} pointer={pointer} seconds={local} clicks={[2.6]}/>
      </>}
      {['text','image','video','image-analysis','video-analysis'].includes(shot.kind)&&<>
        <Screen textures={textures} name={shot.kind} width={shot.kind==='video'?6.7:4.8} crop={[0,0,1,shot.kind==='video'?.47:.76]} position={[-3.0,0,.7]} rotation={tilt} opacity={opacity} pointer={pointer} seconds={local} clicks={shot.kind==='video'?[1.1,2.1,2.9]:[.95]}/>
        <Screen textures={textures} name={shot.kind.includes('analysis')?'reference':'product'} width={7.2} position={[3.2,.25,-.3]} rotation={[tilt[0]*.5,-.13+tilt[1]*.6,.012]} opacity={opacity}/>
        <Screen textures={textures} name={shot.kind==='text'?'lifestyle':'portrait'} width={2.4} position={[7.3,-2.6,-1.8]} rotation={[0,-.20,.05]} opacity={opacity*.82}/>
      </>}
      {['remake','remake-replace','remake-review'].includes(shot.kind)&&<>
        <Screen textures={textures} name="remake" width={15.7} position={[0,0,-.8]} rotation={tilt} opacity={opacity} pointer={shot.kind==='remake'?pointer:undefined} seconds={local} clicks={[1.15,2.9]}/>
        {shot.kind==='remake-replace'&&<>
          <Screen textures={textures} name="reference" width={6.0} position={[-3.5,-.40,2.3]} rotation={[.02,.11,0]} opacity={opacity}/>
          <Screen textures={textures} name="product" width={6.0} position={[3.3,-.40,2.7]} rotation={[.02,-.09,0]} opacity={opacity} pointer={pointer} seconds={local} clicks={[1.7]}/>
        </>}
        {shot.kind==='remake-review'&&<>
          <Screen textures={textures} name="product" width={6.8} position={[3.4,.6,2.1]} rotation={[.025,-.08,0]} opacity={opacity} pointer={pointer} seconds={local} clicks={[2.2,4.1]}/>
        </>}
      </>}
      {shot.kind==='presenter'&&<>
        <Screen textures={textures} name="presenter" width={15.7} position={[.2,0,-.6]} rotation={tilt} opacity={opacity} pointer={pointer} seconds={local} clicks={[1.2,2.8,4.1]}/>
        <Screen textures={textures} name="portrait" width={3.8} position={[-5.2,-.25,2.2]} rotation={[.025,.11,-.02]} opacity={opacity}/>
      </>}
      {shot.kind==='replacement'&&<Screen textures={textures} name="replacement" width={15.7} rotation={tilt} opacity={opacity} pointer={pointer} seconds={local} clicks={[.9,1.9]}/>} 
      {shot.kind==='support'&&<>
        <Screen textures={textures} name="audio" width={4.35} crop={[0,0,1,.73]} position={[-4.2,0,.8]} rotation={tilt} opacity={opacity} pointer={pointer} seconds={local} clicks={[1.0]}/>
        <Screen textures={textures} name="reference" width={7.8} position={[3.0,.6,-.5]} rotation={[0,-.12,.015]} opacity={opacity}/>
        <Screen textures={textures} name="collect" width={9.1} position={[2.3,-2.95,1.8]} rotation={[0,-.08,0]} opacity={opacity}/>
        <Screen textures={textures} name="breakdown" width={9.1} position={[2.6,-3.78,2]} rotation={[0,-.08,0]} opacity={opacity}/>
      </>}
      {shot.kind==='libraries'&&<>
        <Screen textures={textures} name="lifestyle" width={4.05} position={[-4.9,.9,.4]} rotation={[0,.14,-.03]} opacity={opacity}/>
        <Screen textures={textures} name="portrait" width={3.5} position={[.1,.55,1]} rotation={[0,tilt[1],0]} opacity={opacity}/>
        <Screen textures={textures} name="product" width={5.5} position={[5.1,.8,-.5]} rotation={[0,-.16,.03]} opacity={opacity}/>
        {['assets','materials','characters'].map((name,i)=><Screen key={name} textures={textures} name={name} width={12.8} position={[(i-1)*.1,-2.35-i*.75,1.6+i*.12]} rotation={[0,tilt[1]*.4,0]} opacity={opacity}/>)}
      </>}
      {shot.kind==='examples'&&<>
        <Screen textures={textures} name="product" width={7.2} position={[-5.2,.2,-.6]} rotation={[.015,.19,-.025]} opacity={opacity}/>
        <Screen textures={textures} name="lifestyle" width={4.7} position={[5.4,.05,-1]} rotation={[0,-.18,.03]} opacity={opacity}/>
        <Sequence from={49*FPS} durationInFrames={6*FPS} layout="none">
          <VideoScreen width={4.0} position={[0,0,1.7]} rotation={tilt}/>
        </Sequence>
      </>}
      {shot.kind==='outro'&&<>
        <Screen textures={textures} name="home" width={mix(15,6,ease(local/1.5))} position={[0,0,mix(-2,-12,ease(local/1.5))]} rotation={[0,local<1.6?local*.12:0,0]} opacity={Math.max(0,1-local/1.4)}/>
      </>}
    </group>}</LoadedTextures>
  </>;
}

const ModeIcon = {text:FileText,image:Image,video:Video};
function FeatureText({shot,seconds}) {
  const local=seconds-shot.start;
  const reveal=ease(local/.5);
  const style={opacity:reveal,transform:`translateY(${(1-reveal)*12}px)`};
  if(['text','image','video'].includes(shot.kind)) {
    return <div className="mode-labels" style={style}>{['text','image','video'].map(n=>{
      const Icon=ModeIcon[n];return <div key={n} className={n===shot.kind?'selected':''}><Icon size={29}/><span>{{text:'文字',image:'图像',video:'视频'}[n]}</span></div>;
    })}</div>;
  }
  if(shot.group===3) {
    const selected={remake:0,'remake-replace':1,'remake-review':2}[shot.kind];
    return <div className="workflow-labels" style={style}>{['识别原片','替换内容','设置与生成'].map((name,i)=><React.Fragment key={name}><div className={selected===i?'current':''}>{selected>i?<Check size={24}/>:<WandSparkles size={24}/>}<span>{name}</span></div>{i<2&&<span className="workflow-link"/>}</React.Fragment>)}</div>;
  }
  if(shot.kind==='support')return <div className="function-labels" style={style}><span><Download/>抖音视频采集</span><span><ScanSearch/>爆款视频拆解</span><span><AudioLines/>音频转文字</span></div>;
  if(shot.kind==='libraries')return <div className="function-labels" style={style}><span><FolderOpen/>资产库</span><span><Layers/>素材库</span><span><Users/>角色库</span></div>;
  if(shot.kind==='replacement')return <div className="function-labels" style={style}><span><RefreshCw/>人物</span><span>产品</span><span>场景</span></div>;
  return null;
}

export function WhaleFilm({music=true,reducedMotion=false}) {
  const frame=useCurrentFrame(),seconds=frame/FPS;
  const shot=shotAt(frame),groupTime=seconds-groupStart(shot.group);
  const titleReveal=ease(groupTime/.65);
  const closing=shot.kind==='outro';
  const footOpacity=closing?1-ease((groupTime-.65)/.45):1;
  return <AbsoluteFill className="film">
    <AbsoluteFill className="film-backdrop"/>
    {music&&<Audio src={staticFile('music.wav')} volume={1}/>}
    {!closing&&<div className="brand-bug"><Img src={staticFile('media/whale-ai-logo.png')}/></div>}
    {!closing&&<div className="film-heading" style={{opacity:titleReveal,transform:`translateY(${(1-titleReveal)*18}px)`}}><h1>{shot.title}</h1></div>}
    <div className="spatial-stage" style={{opacity:closing?1-ease(groupTime/1.8):1}}>
      <ThreeCanvas width={1920} height={740} camera={{fov:32,position:[0,0,18.4],near:.1,far:100}} gl={{antialias:true,alpha:true,powerPreference:'high-performance'}} dpr={1}>
        <SpatialScene shot={shot} seconds={seconds} reducedMotion={reducedMotion}/>
      </ThreeCanvas>
    </div>
    {!closing&&<FeatureText shot={shot} seconds={seconds}/>}
    {shot.kind==='remake-replace'&&<div className="choice-notes"><span>产品选择</span><span>文案选择</span></div>}
    {shot.kind==='remake-review'&&<div className="review-notes"><span><Check size={26}/>确认目标分镜</span><span><Video size={26}/>设置输出参数</span><span><WandSparkles size={26}/>提交生成</span></div>}
    <div className="film-caption" style={{opacity:footOpacity}}>{shot.caption}</div>
    {['home','replacement','remake','remake-replace','remake-review','examples'].includes(shot.kind)&&<div className="sample-note">内置展示示例</div>}
    {closing&&<div className="closing" style={{opacity:ease((groupTime-.3)/.7),transform:`translateY(${(1-ease((groupTime-.3)/.7))*24}px)`}}>
      <div className="closing-logo"><Img src={staticFile('media/whale-ai-logo.png')}/></div>
      <h1>多样选择，复合创作</h1><p>让电商内容创作更顺手。</p>
    </div>}
  </AbsoluteFill>;
}
