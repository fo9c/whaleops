import { Scan, Square } from "lucide-react";

const RATIO_DIMENSIONS = {
  "1:1": [24, 24],
  "4:3": [30, 22.5],
  "3:4": [22.5, 30],
  "16:9": [32, 18],
  "9:16": [18, 32],
  "21:9": [34, 14.5],
};

export function AspectRatioGlyph({ ratio, className = "" }) {
  if (ratio === "adaptive") {
    return <span className={`aspect-ratio-glyph adaptive ${className}`} aria-hidden="true"><Scan/></span>;
  }
  if (ratio === "auto") {
    return <span className={`aspect-ratio-glyph adaptive auto ${className}`} aria-hidden="true"><Scan/></span>;
  }
  const [width, height] = RATIO_DIMENSIONS[ratio] || [27, 21];
  const [ratioWidth, ratioHeight] = ratio.split(":").map(Number);
  const orientation = ratioWidth > ratioHeight ? "landscape" : ratioWidth < ratioHeight ? "portrait" : "square";
  return <span
    className={`aspect-ratio-glyph ${orientation} ratio-${ratio.replace(":", "-")} ${RATIO_DIMENSIONS[ratio] ? "" : "custom"} ${className}`}
    style={{ "--aspect-glyph-width": `${width}px`, "--aspect-glyph-height": `${height}px` }}
    aria-hidden="true"
  ><Square preserveAspectRatio="none"/></span>;
}
