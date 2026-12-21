// Locale registry — the single language switch for the film.
// Render with `--props='{"locale":"en-US"}'` (or `npm run render:en`) to switch languages.
import {zhCN, type Copy} from './zh-CN';
import {enUS} from './en-US';

export const LOCALES = {'zh-CN': zhCN, 'en-US': enUS} satisfies Record<string, Copy>;
export type LocaleId = keyof typeof LOCALES;
export const DEFAULT_LOCALE: LocaleId = 'zh-CN';
export type {Copy};

export const getCopy = (locale: string | undefined): Copy =>
  LOCALES[(locale as LocaleId) in LOCALES ? (locale as LocaleId) : DEFAULT_LOCALE];
