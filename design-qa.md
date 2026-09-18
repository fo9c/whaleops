# Digital Human Workflow Design QA

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-35d35ec1-44c2-4925-ae58-03f588903037.png`
- Home implementation: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/qa/digital-human-home.png`
- Detail implementation: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/qa/digital-human-detail.png`
- Responsive implementation: `/Users/fo9c/Documents/ChatGPT/电商AI视频平台/qa/digital-human-1024.png`
- Source pixels: 2540 × 1684.
- Primary implementation pixels and CSS viewport: 1440 × 900 at deviceScaleFactor 1.
- Responsive implementation pixels and CSS viewport: 1024 × 768 at deviceScaleFactor 1.
- State: digital-human creation form with record list; seeded record detail with storyboard review; confirmed-storyboard state.

## Full-view comparison evidence

The source and 1440 × 900 implementation were opened together in one comparison input. The implementation preserves the source's defining structure: compact creation controls on the left, a light history workspace on the right, bordered white surfaces, a prominent primary action at the bottom of the input column, and a sparse production-focused density. The source's purple accent was intentionally mapped to the product's established cobalt token rather than copied, preserving the shared application shell and the durable direction-3 visual system.

The 1024 × 768 implementation was also inspected. `body.clientWidth` and `body.scrollWidth` both measured 1024px, confirming that the two-column workflow does not introduce horizontal overflow at the supported narrow-desktop breakpoint.

## Focused-region comparison evidence

Focused comparison covered the left upload/script stack, the history record row, and the full-page storyboard review. The supplied screenshot does not define a detail page, so the detail implementation follows the application's existing task-detail language while honoring the user's explicit requirement that detail occupy the workspace rather than a popover.

## Required fidelity surfaces

- Fonts and typography: Uses the established application font stack and the same perceptual scale as the image/video tools. Section labels, helper text, record titles, and task metadata remain readable without sub-10px primary UI copy.
- Spacing and layout rhythm: Left input width, card padding, fixed footer action, record rail, and full-page detail hierarchy are balanced at both tested desktop widths. No viewport-level overflow was observed.
- Colors and visual tokens: Cold white/silver surfaces, near-black type, restrained cobalt selection and action states, and soft semantic green/red statuses match the current product system. The reference purple was not carried over because it conflicts with the selected product direction.
- Image quality and asset fidelity: The supplied model image and generated 2 × 2 fixed-camera storyboard are real raster assets, fitted without distortion. The existing whale lockup is reused for empty/loading fallbacks. No CSS drawings, placeholder emojis, or recreated brand marks are present.
- Copy and content: The UI exposes only the required person image and oral script. Internal prompt organization, natural-action rules, storyboard generation, and future video orchestration are explained without exposing raw model parameters.

## Interaction verification

- Opened the new `数字人口播` navigation item.
- Opened a production record and returned to the record list.
- Confirmed the storyboard and verified the stage/status changed to `分镜已确认`.
- Verified filters, upload affordance, script field, full-rules toggle, and primary actions are represented by semantic controls.
- Checked browser console warnings and errors in the tested states: none.

## Findings

No actionable P0, P1, or P2 differences remain.

## Comparison history

- Pass 1: Home and full-page detail were compared against the supplied workflow reference. No P0/P1/P2 issue was found. The larger blank history region is expected for a single seeded record and fills vertically as new records are created.

## Follow-up polish

- P3: When real business video orchestration is connected, replace the confirmed-boundary information state with live segment-generation and composition progress from the orchestration service.

final result: passed

---

## 2026-09-18 Image-generation parameter card

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-c496119f-0d3a-4d00-872f-ba9e29f6ab02.png`; previous image-tool state: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-27374b1c-073d-4f62-a6dd-688cd6d89247.png`.
- Implementation: `http://127.0.0.1:5174/`, inspected in the Codex in-app browser at the live desktop viewport.
- Renamed `常用输出` to `生成参数` and reused the video parameter-card anatomy: equal two-column controls, 64px compact density, fixed icon/text/arrow columns, no hover displacement, and the shared preset-menu style.
- Added an explicit monitor glyph for image quality. Ratio and quality now use one clear primary value and one concise secondary value; resolved pixel size remains visible without restoring the previous three-line hierarchy.
- Verified both behavior states: intelligent composition leaves image quality disabled as `由模型决定` and omits a fixed `size`; selecting `1:1` enables quality selection and exposes `快速预览`, `标准成图`, and `精细输出` with the correct 1024, 1536, and 2048 square resolutions.
- The quality menu was visually compared open against the supplied video reference. No duration or audio controls were introduced into image generation.
- `npm run build` and `git diff --check` passed. The existing Vite large-chunk advisory remains non-blocking and unrelated.

No actionable P0, P1, or P2 visual or interaction mismatch remains in the requested parameter card.

final result: passed
