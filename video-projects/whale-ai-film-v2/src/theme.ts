// Film design tokens: restrained cold white, silver gray and cobalt blue.
// Derived from the platform's docs/ui-design-system.md (brand-500 rgb(77,107,254), 14px surfaces).

export const W = 1920;
export const H = 1080;
export const FPS = 30;

export const color = {
  bgTop: '#F5F7FB',
  bgBottom: '#E8EDF4',
  canvas: '#EEF2F7',
  surface: '#FFFFFF',
  surfaceSoft: '#F7F9FC',
  surfaceSunken: '#F1F4F9',
  line: '#DFE5EE',
  lineStrong: '#C9D2DF',
  silver: '#AEB8C6',
  ink: '#0F1729',
  inkSoft: '#2A3446',
  muted: '#6A7587',
  faint: '#98A2B3',
  brand: '#4D6BFE',
  brandDeep: '#3657E7',
  brandSoft: '#EEF2FF',
  brandLine: '#C9D4FF',
  ok: '#25AC84',
  okSoft: '#E6F6F0',
  warn: '#C98A1A',
};

export const font = {
  // Inter covers Latin, Noto Sans SC covers CJK; the browser falls back per glyph.
  family: '"Inter Film", "Noto Sans SC Film", system-ui, sans-serif',
  cjkFirst: '"Noto Sans SC Film", "Inter Film", system-ui, sans-serif',
};

// Typography scale in world pixels (before camera zoom).
export const type = {
  display: 76, // opening / end titles
  headline: 46, // scene captions
  kicker: 20,
  windowTitle: 24,
  cardTitle: 20,
  body: 19,
  label: 17,
  meta: 15,
};

export const radius = {surface: 14, control: 10, window: 22, chip: 999};

export const shadow = {
  window: '0 40px 80px -30px rgba(31, 45, 80, 0.30), 0 12px 30px -12px rgba(31, 45, 80, 0.16), 0 0 0 1px rgba(255,255,255,0.7) inset',
  card: '0 1px 2px rgba(20, 30, 60, 0.05), 0 6px 18px -10px rgba(20, 30, 60, 0.14)',
  float: '0 30px 60px -24px rgba(25, 40, 90, 0.35), 0 10px 24px -12px rgba(25, 40, 90, 0.20)',
  menu: '0 24px 48px -18px rgba(25, 40, 90, 0.30), 0 4px 12px -4px rgba(25, 40, 90, 0.12)',
};
