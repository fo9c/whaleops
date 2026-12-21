// Bundled fonts (SIL Open Font License 1.1, see public/fonts/OFL-*.txt).
// Loaded before the film mounts so every frame — and every text measurement — uses them.
import {loadFont} from '@remotion/fonts';
import {staticFile} from 'remotion';

let loading: Promise<unknown> | null = null;

export const loadFilmFonts = () => {
  if (!loading) {
    loading = Promise.all([
      loadFont({family: 'Noto Sans SC Film', url: staticFile('fonts/NotoSansSC-Variable.ttf'), weight: '100 900', format: 'truetype'}),
      loadFont({family: 'Inter Film', url: staticFile('fonts/Inter-Variable.ttf'), weight: '100 900', format: 'truetype'}),
    ]);
  }
  return loading;
};
