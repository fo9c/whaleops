# Design QA — 图像历史固定缩略图框、快捷下载与资产详情

## Comparison target

- Source visual truth: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-aspect-progress-final.png`, plus the user's requirement that mixed-ratio outputs never change the Four-grid or List geometry.
- Implementation screenshots:
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-grid.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-list.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-history-header-centered.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-full-contain.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-history-download-hover.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-blurred-prompt.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-light-delete.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-right-close.png`
  - `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-model-stable-tabs.png`
- Combined comparison input: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-frame-comparison.png`.
- Viewport/state: 904 × 863 CSS px, in-app Browser, collapsed global sidebar, Image Playground Basic stage, real 9:16 and 1:1 archived outputs.
- Pixel normalization: source and implementation captures are both 904 × 863 pixels. The combined comparison is 1808 × 863 with neither side rescaled.

## Findings

- No remaining P0, P1, or P2 findings.
- Four-grid now uses one fixed square preview frame for every asset. Browser measurements confirmed both real assets use 284 × 284 frames and identical 340 px card heights.
- List now uses one fixed compact thumbnail and row height. Browser measurements confirmed both real assets use 132 × 102 preview frames and 104 px rows.
- Output media is centered inside the fixed white frame with absolute inset geometry and `object-fit: contain`. The 768 × 1344 output therefore has white side bands; the 2048 × 2048 output fills the square without affecting neighboring cards.
- The history title and `2 张图像 · 2 次调用` count now use center alignment; browser measurements found a 0.004 px center-line difference, effectively exact alignment.
- Asset-detail media now anchors the image to all four stage edges and uses centered contain fitting. The 768 × 1344 original is fully visible with dark stage padding and no crop.
- Completed history cards now show one restrained completed badge and reveal only a standalone download icon on hover. The image itself remains a separate detail-opening button, and a real download event was observed without opening the detail dialog.
- Image detail reuses the real output as a cover-fitted blurred background layer, places the complete original above it with centered contain fitting, and keeps download in the stage lower-right. The right column now prioritizes a bordered prompt card with copy feedback and no manual archive primary action.
- The detail media shell now uses a light-gray translucent glass treatment instead of a dark frame. Storage/output footer labels and the `IMAGE ASSET` eyebrow are absent; the right title begins directly with `图像生成详情`.
- The upstream-link action is replaced by a two-step in-app delete control. The confirmation states that the local original is removed while the model-run audit record remains, and asset tombstones prevent deleted outputs from returning during startup synchronization.
- The image-detail media pane is now completely label-free. Its only close control sits in the information-pane header, aligned opposite `图像生成详情`; browser inspection confirmed zero close controls inside the media pane.
- The image model field is a real popover matching the established selector language. It synchronizes the active provider catalog but exposes only the 10 stable image IDs; dated snapshots are excluded. The stable list is split into two fixed-height five-item tabs, and raw `model` editing remains available.
- `qwen-image-3.0` is the default cost-performance model: it supports both generation and editing, charges the same ¥0.18 output price at 1K and 2K, and supports up to six outputs. `z-image-turbo` is clearly labeled as the lowest-price text-to-image-only alternative rather than the universal default.

## Full-view comparison evidence

- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-frame-comparison.png` shows the previous variable-height portrait card on the left and the fixed Four-grid on the right.
- The implementation keeps the same history header, density switcher, Asset Library entry, footer, typography, colors, and two-column density while removing the uneven masonry-like card heights.
- Both columns now align at their top and bottom edges even though their source ratios differ.

## Focused region evidence

- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-grid.png` clearly shows the complete 9:16 image centered with white pillarboxing inside the same square used by the 1:1 image.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-workspace-fixed-list.png` confirms two equal-height rows and equal thumbnail frames; the portrait receives side whitespace rather than changing row height.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-history-header-centered.png` confirms the title/count header row after center alignment.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-full-contain.png` shows the complete portrait original from top to bottom inside the dark media stage, with balanced side padding.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-history-download-hover.png` shows the fixed four-grid geometry, completed badge, and icon-only hover download affordance.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-blurred-prompt.png` shows the complete portrait centered over its own softly blurred backdrop, the lower-right download control, and the copyable prompt card.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-light-delete.png` shows the final light glass shell, simplified title hierarchy, removed footer labels, and the replacement delete action.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-detail-right-close.png` confirms the label-free media stage and the close button in the right-side title row.
- `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/design-qa-evidence/image-model-stable-tabs.png` shows the final stable-only menu, two compact five-item categories, cost/capability badges, and the selected default.
- A separate crop was not required because the two real assets and their white fit regions are clearly legible in the full-size focused screenshots.

## Required fidelity surfaces

- Fonts and typography: unchanged from the established image workspace; prompt/model metadata truncates consistently in equal-height cards.
- Spacing and layout rhythm: square Four-grid frames, 54 px card footers, 13 px grid gaps, 104 px List rows, and fixed List thumbnail tracks now produce a stable scan rhythm.
- Colors and tokens: cold white/silver surfaces, near-black copy, restrained cobalt selection, and green archive badges remain unchanged. The fit area is pure white as requested.
- Image quality and assets: the two real locally archived model outputs are rendered uncropped with `object-fit: contain`; no placeholder or reconstructed media is used.
- Copy and content: history title, model metadata, view labels, and archive states are unchanged.
- Accessibility and interactions: Four-grid/List pressed states, asset-detail buttons, and full-image detail behavior remain available. Console errors after the final interaction pass: none.

## Comparison history

### Pass 1

- Implemented fixed square and List dimensions while retaining a regular in-flow image with percentage sizing.
- P2 finding: the portrait image element could exceed the aspect-ratio-derived frame height in this layout, causing clipping despite the declared contain fit.
- Fix: anchor the image with `position: absolute; inset: 0; width: 100%; height: 100%` and keep `object-fit: contain`; remove hover scaling that could crop the frame edge.

### Pass 2

- Post-fix evidence: the fixed-grid and fixed-list screenshots listed above.
- Runtime evidence: Four-grid frames 284 × 284 for both assets; List frames 132 × 102 and rows 104 px for both assets; white background; contain fit; no console errors.
- Result: mixed 9:16 and 1:1 outputs no longer change gallery structure, and the portrait is visibly complete with white side bands.

### Pass 3

- User feedback identified a baseline-offset history count and an incompletely displayed portrait in the asset detail stage.
- Fixes: switched the history heading group from baseline to center alignment; made the detail stage a positioned containing block and anchored image media with absolute inset plus centered contain fitting.
- Runtime evidence: title and count centers both measured at the same y coordinate; detail stage and image box measured 654 × 297 at the narrow stacked layout, with natural media 768 × 1344, `object-fit: contain`, absolute positioning, and zero inset.
- Post-fix visual evidence: the centered-header and full-contain screenshots listed above. No console errors remained.

### Pass 4

- User feedback replaced the history hover explanation with a direct download affordance, normalized the status to `已完成`, and requested an image-led detail composition.
- Fixes: split the preview into a detail button and independent download link; replaced the status icon/copy; added blurred-background and foreground image layers, a floating media-stage download control, and a copyable core-prompt card; removed the manual local-archive primary action from detail.
- Runtime evidence: the same-origin local media link emitted a browser download event and left the detail-dialog count at zero. Clicking the image opened `图像生成详情`; the copy control changed to `已复制`; the real 768 × 1344 asset remained fully visible above the blurred duplicate layer.
- Post-fix visual evidence: `image-history-download-hover.png` and `image-detail-blurred-prompt.png`, both captured at 904 × 863 without generating a new model output.

### Pass 5

- User feedback removed the remaining dark outer frame and descriptive labels, and replaced the original-link action with deletion.
- Fixes: moved the media shell to a light-gray translucent glass surface; removed the storage/output footer and asset eyebrow; added a two-step in-app confirmation card; implemented per-asset deletion of SQLite index and local original while retaining model-run audit data; added source-output tombstones so deleted works remain deleted after restart synchronization.
- Isolated storage verification: one temporary image asset was created and deleted; asset counts were `1 → 0`, stayed `0` after a second store initialization, and the image-run audit count stayed `1`.
- Runtime UI verification: opening and canceling the confirmation card kept all six real history cards. The browser console contained no warnings or errors. Final screenshot: `image-detail-light-delete.png` at 904 × 863.

### Pass 6

- User feedback removed the remaining media-pane label, moved close to the right-side title row, and requested a complete catalog-backed image model menu.
- Fixes: removed the media header entirely; moved the only close button beside `图像生成详情`; replaced the native `datalist` with the shared popover anatomy; added live `/api/models` synchronization, stable/snapshot tabs, refresh, and raw-ID compatibility editing.
- Runtime evidence: the configured provider returned 19 image-generation models, including the previously omitted `wan2.7-image-pro`, `wan2.7-image`, and `z-image-turbo`. The intermediate menu rendered 10 stable IDs and 9 dated snapshots. Browser inspection found zero visible `图像资产` labels and zero close buttons in the media pane. No console warnings or errors were present. The snapshot presentation was superseded in Pass 7.
- No asset was deleted and no model-generation request was submitted during this pass.

### Pass 7

- User feedback removed dated regression snapshots and requested a clearer stable list plus a cost-performance default.
- Fixes: filter dated IDs out of the normal menu; replace the long ten-item scroll with `推荐与通用` and `专项与兼容` five-item tabs; use capability-aware badges and descriptions; default to `qwen-image-3.0`; keep `z-image-turbo` marked as the lowest-cost text-to-image-only choice.
- Pricing evidence came from the public Beijing-region Bailian model-market cards on 2026-08-31. `qwen-image-3.0` is ¥0.18/output at both 1K and 2K and supports generation/editing; `z-image-turbo` is ¥0.10 standard or ¥0.20 thinking but lacks editing and is limited to one output.
- Runtime evidence: the menu reported exactly 10 stable models, five items in each tab, no dated IDs, correct default selection, and no browser warnings or errors. No image request was submitted.

## Verification

- Four-grid fixed geometry: passed.
- List fixed geometry: passed.
- White letterbox/pillarbox fit without crop: passed.
- Asset-detail original ratio: unchanged.
- History title/count vertical alignment: passed.
- Detail image complete contain fit: passed.
- Hover download is independent from detail opening: passed.
- Completed badge icon and copy: passed.
- Blurred same-image backdrop and centered original: passed.
- Prompt copy feedback and archive-action removal: passed.
- Light-gray glass detail shell and simplified labels: passed.
- Two-step delete confirmation and cancel path: passed.
- Per-asset tombstone persistence with audit retention: passed.
- Label-free detail media pane and right-header close control: passed.
- Catalog-backed stable-only image model popover, two category tabs, and raw-ID editing: passed.
- Cost-performance default and lowest-cost specialization labels: passed.
- `git diff --check`: passed.
- `npm run build`: passed.
- `npm run test:sites`: 4/4 passed.
- `npm run desktop:smoke`: passed.
- No model request was submitted during QA.

final result: passed
