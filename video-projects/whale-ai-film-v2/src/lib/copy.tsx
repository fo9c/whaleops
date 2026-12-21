import React, {createContext, useContext} from 'react';
import type {Copy} from '../../locales';
import {font} from '../theme';

const Ctx = createContext<Copy | null>(null);
export const CopyProvider = Ctx.Provider;
export const useCopy = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('CopyProvider missing');
  return c;
};

// ---- Deterministic text fitting -------------------------------------------------
// Measures with a canvas once fonts are loaded (the film only mounts after loading),
// shrinking the font size until the text fits the component's fixed width.
let ctx: CanvasRenderingContext2D | null = null;
const memo = new Map<string, number>();

export const fitSize = (
  text: string,
  o: {max: number; min: number; width: number; weight?: number; letterSpacingEm?: number; lines?: number},
) => {
  const key = `${text}|${o.max}|${o.min}|${o.width}|${o.weight}|${o.letterSpacingEm}|${o.lines}`;
  const hit = memo.get(key);
  if (hit) return hit;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  const lines = o.lines ?? 1;
  let size = o.max;
  for (; size > o.min; size -= 0.5) {
    ctx!.font = `${o.weight ?? 600} ${size}px ${font.family}`;
    const w = ctx!.measureText(text).width + (o.letterSpacingEm ?? 0) * size * Array.from(text).length;
    // For multi-line blocks leave 12% slack per line for word-wrap losses.
    if (w <= o.width * lines * (lines > 1 ? 0.88 : 1)) break;
  }
  memo.set(key, size);
  return size;
};

/** Single- or multi-line text that shrinks (within limits) to fit its box. */
export const Fit: React.FC<{
  text: string;
  max: number;
  min: number;
  width: number;
  weight?: number;
  lines?: number;
  style?: React.CSSProperties;
  lineHeight?: number;
}> = ({text, max, min, width, weight = 600, lines = 1, style, lineHeight = 1.3}) => {
  const size = fitSize(text, {max, min, width, weight, lines});
  return (
    <div
      style={{
        width,
        fontSize: size,
        fontWeight: weight,
        lineHeight,
        whiteSpace: lines === 1 ? 'nowrap' : 'normal',
        overflowWrap: 'anywhere',
        wordBreak: 'normal',
        ...style,
      }}
    >
      {text}
    </div>
  );
};

/** Font size for one or more wrapped paragraphs that must fit a fixed box
 *  (width × height). Each item starts on its own line; `gap` is the space between items. */
export const fitBlockSize = (
  items: string[],
  o: {width: number; height: number; max: number; min: number; lineHeight?: number; weight?: number; gap?: number},
) => {
  const key = `block|${items.join('\u0001')}|${o.width}|${o.height}|${o.max}|${o.min}|${o.lineHeight}|${o.weight}|${o.gap}`;
  const hit = memo.get(key);
  if (hit) return hit;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  const lh = o.lineHeight ?? 1.6;
  let size = o.max;
  for (; size > o.min; size -= 0.5) {
    ctx!.font = `${o.weight ?? 400} ${size}px ${font.family}`;
    // 10% slack for word-wrap losses at line ends.
    const lines = items.reduce((n, t) => n + Math.max(1, Math.ceil((ctx!.measureText(t).width * 1.1) / o.width)), 0);
    if (lines * size * lh + (items.length - 1) * (o.gap ?? 0) <= o.height) break;
  }
  memo.set(key, size);
  return size;
};
