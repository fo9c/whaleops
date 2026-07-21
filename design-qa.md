# Design QA — 图像与视频比例选择器

## Comparison target

- Source visual truth: user-provided `Microsoft Edge Appshot 2026-08-31T16-59-17.774Z.png`, focused on the open Jimeng ratio picker. The appshot payload does not expose a local file path or source pixel dimensions; its visible target is a single row of thin proportion frames with ratio labels and an independently highlighted selected state.
- Implementation screenshots:
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-image-ratio.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-video-ratio-final.png`
- Earlier implementation screenshot: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-video-ratio.png`.
- Viewport: 1280 × 720 CSS px in the Codex in-app Browser; screenshots are 1280 × 720 pixels at 1x density.
- State: desktop, expanded global sidebar, Basic stage, image/video ratio menu open, default ratio selected.
- Normalization: comparison is component-focused because the source is a different product shell. The ratio-picker anatomy, shape legibility, label hierarchy, density, and selection state are compared; unrelated page layout is intentionally excluded.

## Findings

- No remaining P0, P1, or P2 findings.
- Image and video now share one lightweight vector-frame component. Square, landscape, portrait, 4:3, 3:4, 16:9, and 9:16 shapes are distinguishable before reading the label.
- The menu uses a compact three-column card grid suitable for the prototype's 430 px input rail. This intentionally adapts Jimeng's wide horizontal strip to the available width without shrinking the targets below a comfortable click size.
- Selected cards use a pale cobalt surface, cobalt outline, and small check mark. Unselected cards remain white with thin neutral frames rather than heavy gray blocks.
- Video reference-driven sizing is renamed `自适应画幅`, supported by `跟随参考素材`, and represented by the icon library's scan-frame mark. The old stacked CSS-box illustration and `自动匹配素材` wording are absent.
- Video cards promote the literal ratio (`9:16`, `16:9`, `1:1`, `4:3`, `3:4`) to the main label and move the usage name to secondary text, matching the source's scan-first hierarchy.

## Full-view comparison evidence

- `design-qa-image-ratio.png` shows all five image ratios, their resolved dimensions, the selected 1:1 state, and the unchanged surrounding image-generation workspace.
- `design-qa-video-ratio-final.png` shows the adaptive option plus five literal ratios in a balanced two-row grid, with the selected adaptive state and no overlap that blocks the generation action.
- The final browser pass reported no console warnings or errors.

## Focused region evidence

- The ratio pickers occupy the central-left portion of both 1280 × 720 screenshots at readable scale, so a separate crop was not required.
- The reference appshot and implementation were judged on the same open-picker state. The implementation keeps the project's cold white/silver and cobalt language instead of copying Jimeng's dark theme.

## Required fidelity surfaces

- Fonts and typography: existing application type scale and weight hierarchy are preserved; literal ratios are the strongest menu labels and supporting usage copy remains legible without wrapping.
- Spacing and layout rhythm: 78 px ratio cards, 6 px gaps, and a three-column grid fit the narrow functional rail while retaining clear frame-to-label spacing.
- Colors and visual tokens: white/silver surfaces, near-black copy, restrained cobalt selection, and neutral unselected outlines match the established shell.
- Image quality and asset fidelity: ratio marks use `lucide-react` vector icons; there are no raster placeholders, hand-drawn SVGs, CSS boxes, or emoji substitutes.
- Copy and content: image labels and resolved sizes remain available; video cards use literal ratio labels; adaptive wording is concise and consistent.
- Accessibility and interaction: menus retain `role="menu"`, `menuitemradio`, `aria-checked`, descriptive trigger labels, click selection, and visible selected state.

## Comparison history

### Pass 1

- Replaced the heavy gray CSS glyphs with shared vector-frame marks, introduced the card grid, and renamed adaptive sizing.
- P2 finding: video option cards still promoted descriptive names such as `竖屏短视频`; compared with the source, employees had to read the secondary line to find the actual ratio.
- Evidence: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-video-ratio.png`.

### Pass 2

- Fix: promoted literal ratios to the primary label and moved the usage name below; also replaced the remaining extend-mode `固定自动匹配` copy with `固定自适应画幅`.
- Post-fix evidence: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-video-ratio-final.png`.
- Result: the source's visual-first ratio hierarchy is preserved within the prototype's narrower workspace, with no remaining actionable P0/P1/P2 mismatch.

## Verification

- `git diff --check`: passed.
- `npm run build`: passed.
- `npm run test:sites`: 4/4 passed.
- Complete local suite `node --test tests/*.test.mjs`: 17/17 passed (rerun outside the restricted sandbox because the API tests require loopback port binding).
- Browser interaction: image picker opened and rendered; video picker opened and rendered; selected-state copy updated through HMR.
- Browser console: no warnings or errors.
- No generation API call or asset mutation was performed during QA.

final result: passed
