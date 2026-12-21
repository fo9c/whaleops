import React from 'react';
import {Composition,registerRoot} from 'remotion';
import {WhaleFilm} from './Film.jsx';
import {FPS,DURATION} from './timeline.mjs';
function Root(){return <>
  <Composition id="WhaleAICompanyFilm" component={WhaleFilm} durationInFrames={FPS*DURATION} fps={FPS} width={1920} height={1080} defaultProps={{music:true,reducedMotion:false}}/>
  <Composition id="WhaleAICompanyFilmReduced" component={WhaleFilm} durationInFrames={FPS*DURATION} fps={FPS} width={1920} height={1080} defaultProps={{music:true,reducedMotion:true}}/>
</>}
registerRoot(Root);
