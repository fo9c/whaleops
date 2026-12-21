import React from 'react';
import {Composition} from 'remotion';
import {Film, type FilmProps} from './Film';
import {FILM_FRAMES} from './timeline';
import {FPS, H, W} from './theme';
import {DEFAULT_LOCALE} from '../locales';

// One composition; the language is a render parameter:
//   npx remotion render src/index.ts WhaleAIFilm out/film.mp4 --props='{"locale":"en-US"}'
// "WhaleAIFilm-en-US" is a convenience preset for the Studio sidebar.
export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="WhaleAIFilm" component={Film} durationInFrames={FILM_FRAMES} fps={FPS} width={W} height={H} defaultProps={{locale: DEFAULT_LOCALE, music: true} satisfies FilmProps} />
    <Composition id="WhaleAIFilm-en-US" component={Film} durationInFrames={FILM_FRAMES} fps={FPS} width={W} height={H} defaultProps={{locale: 'en-US', music: true} satisfies FilmProps} />
  </>
);
