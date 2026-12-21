import React, {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, Sequence, continueRender, delayRender, interpolate, staticFile} from 'remotion';
import {getCopy} from '../locales';
import {CopyProvider} from './lib/copy';
import {loadFilmFonts} from './lib/fonts';
import {color, font} from './theme';
import {SCENES, type SceneId} from './timeline';
import {Overlay} from './components/Overlay';
import {Idea, cursor as ideaCursor} from './scenes/Idea';
import {cursor as textCursor} from './scenes/Text';
import {cursor as imageCursor} from './scenes/Image';
import {cursor as videoCursor} from './scenes/Video';
import {cursor as remakeCursor} from './scenes/Remake';
import {cursor as presenterCursor} from './scenes/Presenter';
import {FILM_FRAMES, scene} from './timeline';
import {Text} from './scenes/Text';
import {Image} from './scenes/Image';
import {Video} from './scenes/Video';
import {Remake} from './scenes/Remake';
import {Presenter} from './scenes/Presenter';
import {Outputs} from './scenes/Outputs';
import {End, Opening} from './scenes/Bookends';

// Global click frames = scene start + click frames of that scene's cursor track.
const CLICK_FRAMES = (
  [
    ['idea', ideaCursor],
    ['text', textCursor],
    ['image', imageCursor],
    ['video', videoCursor],
    ['remake', remakeCursor],
    ['presenter', presenterCursor],
  ] as const
).flatMap(([id, track]) => track.clicks.map((c) => scene(id).from + c));

export type FilmProps = {locale: string; music?: boolean};

const SCENE_COMPONENTS: Partial<Record<SceneId, React.FC>> = {
  opening: Opening,
  idea: Idea,
  text: Text,
  image: Image,
  video: Video,
  remake: Remake,
  presenter: Presenter,
  outputs: Outputs,
  end: End,
};

export const Film: React.FC<FilmProps> = ({locale, music = true}) => {
  const [handle] = useState(() => delayRender('Loading film fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    loadFilmFonts().then(() => setReady(true));
  }, []);
  useEffect(() => {
    if (ready) continueRender(handle);
  }, [ready, handle]);
  const copy = getCopy(locale);
  return (
    <AbsoluteFill style={{background: `linear-gradient(180deg, ${color.bgTop} 0%, ${color.bgBottom} 100%)`, fontFamily: font.family, color: color.ink, WebkitFontSmoothing: 'antialiased', textWrap: 'pretty'}} lang={copy.meta.lang}>
      {ready && (
        <CopyProvider value={copy}>
          {SCENES.map((s) => {
            const C = SCENE_COMPONENTS[s.id];
            return C ? (
              <Sequence key={s.id} from={s.from} durationInFrames={s.dur} name={s.id}>
                <C />
              </Sequence>
            ) : null;
          })}
          <Overlay />
          {music && (
            <Audio
              src={staticFile('audio/music.wav')}
              volume={(f) => interpolate(f, [0, 12, FILM_FRAMES - 20, FILM_FRAMES], [0, 0.95, 0.95, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})}
            />
          )}
          {music &&
            CLICK_FRAMES.map((f) => (
              <Sequence key={f} from={f - 1} durationInFrames={6} name={`click ${f}`}>
                <Audio src={staticFile('audio/click.wav')} volume={0.32} />
              </Sequence>
            ))}
        </CopyProvider>
      )}
    </AbsoluteFill>
  );
};
