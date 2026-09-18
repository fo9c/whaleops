import { Clapperboard, Image } from "lucide-react";

// Original filled SVG paths read from Jimeng's visible mode menu, 2026-09-18.
export function ReferenceModeGlyph() {
  return <svg className="video-mode-source-glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path fill="currentColor" d="M4.789 13.926c.393.521.817 1.043 1.272 1.557l-.245.246L4.998 19l3.271-.817.245-.246a26.13 26.13 0 0 0 1.556 1.272l-.583.584a1 1 0 0 1-.464.263l-5.157 1.29a1 1 0 0 1-1.212-1.213l1.289-5.157a.998.998 0 0 1 .263-.465l.583-.584ZM17.263 3a3.738 3.738 0 0 1 3.45 2.305 3.736 3.736 0 0 1-.81 4.07l-7.474 7.472c1.047.755 2.052 1.33 2.945 1.705.85.357 1.503.494 1.939.501.23.004.348-.028.397-.047.02-.05.052-.167.048-.398-.007-.436-.145-1.09-.5-1.938a13.93 13.93 0 0 0-1.136-2.113c.051-.042.102-.085.149-.133l1.302-1.301c2.107 3.131 2.824 6.036 1.557 7.303-1.757 1.757-6.665-.302-10.96-4.597-4.296-4.296-6.354-9.203-4.596-10.96.269-.27.612-.45 1.015-.545-.509 1.776.427 4.553 2.442 7.36l7.592-7.59c.7-.7 1.65-1.094 2.64-1.094Zm0 2c-.46 0-.901.182-1.226.507L8.28 13.263a24.021 24.021 0 0 0 2.452 2.454l7.758-7.756a1.737 1.737 0 0 0 0-2.454A1.737 1.737 0 0 0 17.263 5ZM8.312 2.063a.484.484 0 0 1 .876 0l.468 1.003c.16.343.435.618.778.778l1.003.468a.484.484 0 0 1 0 .876l-1.003.468c-.343.16-.618.435-.778.778l-.468 1.002a.483.483 0 0 1-.876 0l-.468-1.002a1.611 1.611 0 0 0-.778-.778l-1.002-.468a.483.483 0 0 1 0-.876l1.002-.468c.343-.16.618-.435.778-.778l.468-1.003Z"/></svg>;
}

// No matching entry exists in the inspected Jimeng menu: use library assets.
export function TextVideoModeGlyph() { return <Clapperboard aria-hidden="true"/>; }
export function FirstFrameModeGlyph() { return <Image aria-hidden="true"/>; }

export function FirstLastModeGlyph() {
  return <svg className="video-mode-source-glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d="M3 3a1 1 0 1 1 2 0v.01h8.66V3h3.519A3.82 3.82 0 0 1 21 6.821V17.18A3.82 3.82 0 0 1 17.179 21H13.66v-.01H5V21a1 1 0 1 1-2 0V3Zm16 14.22a1.982 1.982 0 0 1-1.972 1.79H15.66v-3.33H19v1.54ZM17.22 5c.941.091 1.69.84 1.78 1.78v1.56h-3.34V5h1.56Zm-3.56-.01v14.02H5V4.99h8.66ZM19 10.34h-3.34v3.34H19v-3.34Z"/></svg>;
}
