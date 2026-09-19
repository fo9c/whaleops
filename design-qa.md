# Digital Human Workflow Design QA

## 2026-09-18 Audio transcription recognition-mode cards

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-855a88f3-dfd9-4861-bbbb-c34e06b62910.png`, 894 × 380 pixels. The source defines the compact two-column parameter-card anatomy, icon scale, text hierarchy, border treatment, and spacing ratio.
- Previous implementation reference: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-a4996620-d016-4614-b95a-617e3b5687c5.png`, 1916 × 1154 pixels.
- Implementation screenshot: live browser-rendered Edge capture of `http://127.0.0.1:5174/`, emitted inline by the selected browser API at 1504 × 731 CSS pixels; that API did not expose a filesystem path for the capture.
- State: authenticated audio-transcription workspace, basic-parameters tab, classic mode selected. A focused browser comparison inspected the four recognition-mode cards against the source card region.
- Full-view comparison: the mode region remains a balanced 2 × 2 grid in the fixed 430px input column, but no longer dominates the left panel. The upload card and fixed submit area remain visible below it without changing the surrounding workspace.
- Focused-region comparison: all four cards measured 191 × 64px. Each uses fixed `28px / flexible / 18px` columns, a 22px no-backplate library icon, 13px title, 12px description, and a reserved status slot so selection never changes geometry.
- Fonts and typography: the existing application font stack is preserved; title and helper copy now match the compact parameter-card hierarchy and remain single-line with ellipsis protection.
- Spacing and layout rhythm: 10px inter-card gaps, 8px × 12px card padding, and equal column widths reproduce the reference density while fitting four modes cleanly.
- Colors and visual tokens: cold-white/silver surfaces and restrained cobalt selected state remain aligned with the product system; hover and selected states change color/border/shadow only and do not move the cards.
- Image quality and asset fidelity: there are no raster assets in this control. The four meanings use distinct Lucide library icons: headphones, timer, waveform, and radio tower; no CSS-drawn or text-glyph substitute is used.
- Copy and content: mode names, descriptions, model mapping, upload limits, and recognition behavior are unchanged.
- Interaction verification: selected realtime mode and confirmed all four cards stayed visible; selected classic mode again and confirmed the active state returned. Both states retained exactly four cards and stable dimensions.
- Console verification: the first navigation exposed a missing retained `Clock3` import and blanked the page. The import was restored. After reload and both mode switches, no new browser error or warning appeared; the only retained log entries are the earlier pre-fix timestamp.
- Comparison history: pass 1 found the runtime P0 caused by the missing icon import and blocked QA. After restoring the import, pass 2 rendered the complete workspace and found no remaining P0/P1/P2 visual or interaction mismatch.
- Verification: `npm run build`, `git diff --check`, and `node --test tests/audio-transcription-store.test.mjs` passed. Vite's existing large-chunk advisory remains non-blocking.

final result: passed

---

## 2026-09-18 Audio advanced-parameter cleanup

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-b8486197-24d6-4b0a-ade0-53eaec06b562.png` (1146×1138 px); its red boxes identify the provider-parameter fields and provider-adaptation card to remove.
- Implementation screenshot: Codex in-app browser inline capture from `http://127.0.0.1:5174/` at 1280×720 CSS px, device scale 1. The browser provider supplied the rendered capture inline but did not expose a filesystem path.
- State: `音频转文字` → `高级参数`, default `qwen3-asr-flash` model selected.
- Full-view comparison evidence: the input column now contains only the stage tabs, one `识别模型` card, and the fixed submit footer. The right result panel remains fixed and the page has no body overflow.
- Focused-region comparison evidence: DOM inspection returned exactly one advanced input card (`识别模型`); `阿里云百炼参数`, `识别上下文`, `识别语言`, `数字格式转换`, and `服务商适配` are absent.
- Fonts and typography: the retained model card continues to use the established application hierarchy and shared tokens.
- Spacing and layout rhythm: removed sections reserve no blank card or orphaned gap; the model card aligns to the existing 430px input column and the footer remains anchored at the bottom.
- Colors and visual tokens: unchanged cold-white, silver, and cobalt application tokens.
- Image quality and asset fidelity: no raster or brand asset was changed; the existing result-media preview remains contain-fit and unaffected.
- Copy and content: only the requested parameter and adaptation copy was removed. Model name, provider, size/time limits, submit action, history, and transcript result copy remain visible.
- Interaction verification: opened and closed the model menu successfully; stage navigation remained active; browser console returned zero errors.
- Comparison history: the first post-removal capture had no actionable P0/P1/P2 mismatch, so no visual correction loop was required.
- Validation: `npm run build`, `node --test tests/audio-transcription-store.test.mjs`, and `git diff --check` passed. The existing Vite large-chunk advisory is unrelated and non-blocking.

final result: passed

---

## 2026-09-18 Image decomposition uploaded-preview outline repair

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-9fa3e475-2c26-40e6-b15c-55389cb19d5b.png`, 954 × 1050 pixels. The red marks identify double curved outlines at the upper-left corner and a dark exposed strip at the lower-left edge.
- Implementation evidence: live Codex in-app browser captures of `http://127.0.0.1:5174/` at 1280 × 720 CSS pixels. The in-app browser exposed captures inline without a filesystem path.
- State: authenticated image-prompt-decomposition workspace after local upload; verified with a portrait 768 × 1344 PNG and a landscape 865 × 244 PNG without submitting a model request.
- Full-view comparison: the uploaded preview remains a square, fixed-size stage with the complete source image centered over the existing liquid-glass background. Filename, dimensions, file size, image type, and `重新上传` remain below it.
- Focused-region comparison: the outer `.decompose-image-card` now owns the only rounded outline. Its internal `.decompose-media-stage` has no radius, four-sided border, shadow, or pseudo-element inset outline. A single light divider separates the stage from file information.
- Fonts and typography: file metadata and action typography are unchanged.
- Spacing and layout rhythm: the preview, metadata, and full-width reupload action retain their previous sizes and alignment; removing the nested outline introduces no new gap.
- Colors and visual tokens: the card fallback changed from dark `#101216` to the shared surface token, preventing any dark corner or bottom bleed.
- Image quality and asset fidelity: both portrait and extreme landscape images remained fully visible with `object-fit: contain`; no crop or stretch was introduced.
- Copy and content: unchanged.
- Interaction verification: uploaded two local files through the real file chooser, used `重新上传`, scrolled the left input panel back to the preview, and checked recent browser logs. No new console error appeared.
- Comparison history: the initial source state had duplicated inner/outer rounding and black fallback bleed. After consolidating the outline and removing the inset pseudo-border, both tested aspect ratios rendered cleanly with no remaining P0/P1/P2 issue.
- Verification: `node --test tests/image-decomposer.test.mjs tests/upload-dropzone-system-ui.test.mjs` passed 6/6; `npm run build` and `git diff --check` passed. The existing Vite large-chunk advisory remains non-blocking.

final result: passed

---

## 2026-09-18 Image decomposition automatic best-quality mode

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-9f5c1e55-9bc0-40fc-8ecb-eb91741ccbe4.png`, 1010 × 428 pixels. The marked target is the complete `拆解方式` region containing analysis type, analysis depth, and explanatory copy.
- Implementation evidence: live Codex in-app browser capture of `http://127.0.0.1:5174/` at 1280 × 720 CSS pixels. The in-app browser exposed the capture inline but did not provide a screenshot file path.
- State: empty image-prompt-decomposition workspace, authenticated as the local administrator.
- Full-view comparison: the complete marked region is absent. The `分析图片` panel now ends after the upload area and is followed directly by the independent shared submit card; the right result workspace and page proportions are unchanged.
- Focused-region comparison: the left column contains only the feature-introduction card, one upload panel, and one submit card. Accessibility inspection confirms there is no `拆解方式`, `分析类型`, or `分析精度` control in the rendered page.
- Fonts and typography: existing product typography and the shared video-decomposition heading/upload/button hierarchy are unchanged.
- Spacing and layout rhythm: removing the section leaves no empty divider or reserved gap; the upload panel and submit card retain the shared 12px outer rhythm.
- Colors and visual tokens: existing cold-white, silver, and cobalt tokens are unchanged.
- Image quality and asset fidelity: no raster or brand asset was changed; the existing upload and empty-result icon library assets remain intact.
- Copy and content: the redundant manual choices and precision explanation are removed. New requests explicitly submit `analysisType: auto` and `depth: precise`; long images use the full precise slicing path. Existing history continues to display its originally saved depth without rewriting old records.
- Interaction verification: switched from video prompt decomposition to image prompt decomposition in the in-app browser, checked the empty state and disabled pre-upload action, and confirmed no new console error after the final reload. No model request or billing action was triggered.
- Comparison history: the first implementation reload exposed a missing shared `ChevronDown` import and rendered blank. The import was restored; the post-fix capture renders the complete workspace with no new browser errors and no remaining P0/P1/P2 issue.
- Verification: `node --test tests/image-decomposer.test.mjs tests/upload-dropzone-system-ui.test.mjs` passed 5/5; `npm run build` and `git diff --check` passed. The existing Vite large-chunk advisory remains non-blocking.

final result: passed

---

## 2026-09-18 Image and video decomposition left-column parity

- Visual source: the current `视频提示词拆解` left column in the same local product; it is the source of truth for structure, density, spacing, typography, and interaction anatomy.
- Implementation: `http://127.0.0.1:5174/`, inspected in the Codex in-app browser at an approximately 1280 × 720 CSS viewport. The browser evidence was captured inline during this run; the selected in-app browser did not expose a screenshot file path.
- Replaced the image tool's stack of independent white cards with the same three-part structure as video decomposition: `VideoWorkspaceHeading`, one `shot-test-input` panel, and one independent `shot-submit-area` card.
- Both feature-introduction cards measured 430 × 80px. The image input and submit surfaces now use the video's 14px radius, border, shadow, 16px input padding, 14px submit padding, and 12px column rhythm.
- The empty image upload uses the shared `shot-upload` anatomy and measured 396px wide with the same visible height, radius, typography, gap, and padding as the video upload at the tested viewport.
- The uploaded state uses the video's filename/metadata hierarchy and full-width `重新上传` action. Long names truncate without changing the control alignment.
- Image-specific `拆解方式` and `图片信息` remain functional, but are sections inside the single scrolling input panel instead of separate outer cards. Parameter popovers remain visible outside the panel and become internally scrollable on short screens.
- The bottom action directly reuses the video's `shot-recognize` and `shot-generation-caption` styles. New work displays `开始拆解`; saved/history work displays `重新创作`.
- Empty state, uploaded state, and open parameter-menu state were inspected. No model request, deletion, or billing action was triggered during visual QA.
- `npm run build`, the focused image-decomposer test, upload-dropzone UI test, and `git diff --check` passed. The broader input-heading UI test currently fails in an unrelated text-model prompt-footer assertion before reaching image decomposition; the failure is outside the two files changed for this parity update.

No actionable P0, P1, or P2 mismatch remains in the requested left column.

final result: passed

---

## 2026-09-18 Image decomposition parameter controls

- Problem-state source: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-86bdb15a-2fa4-4b36-a648-8943aea2892c.png`.
- Style source: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-daebbae2-567c-4d16-8f0d-d49f55934058.png`, specifically the video-generation `生成参数` card.
- Implementation: `http://127.0.0.1:5174/`, inspected in the Codex in-app browser at a 1280 × 720 CSS viewport.
- Rebuilt `拆解方式` as two equal 64px parameter selectors with the reference anatomy: semantic icon column, current value and description, and right chevron. Browser measurement confirmed both controls are 192 × 64px with identical 28px / flexible / 14px grid columns.
- Both menus now reuse `image-preset-menu`: 12px menu radius, soft shadow, 54px option rhythm, blue selected state, check indicator, and lightweight entrance motion. Long descriptions wrap instead of clipping.
- Interaction verification: opening analysis precision closes analysis type; selecting `精细拆解` updates the trigger and closes the menu; clicking outside closes the menu; the browser was restored to default `快速分析` afterward. Only one menu can exist at a time.
- At the tested 720px viewport height, the menu is no longer clipped by the left scroll container or submit card; it overlays correctly and becomes internally scrollable on short screens.
- Analysis options, depth values, API payload fields, long-image segmentation, and billing behavior were not changed.
- `npm run build` passed; the existing Vite large-chunk advisory remains non-blocking and unrelated.

No actionable P0, P1, or P2 visual or interaction mismatch remains in the requested parameter region.

final result: passed

---

## 2026-09-18 Image-decomposition result header and history

- Source visual: `codex-clipboard-a103a5a2-8e64-4095-aec4-d5bde826ee58.png`; comparison target: the existing Video Prompt Decomposition result workspace.
- Rebuilt the right header with the shared `VideoWorkspaceHeading` anatomy and matched its height, padding, icon treatment, and action density to the left feature-introduction card.
- Added the fixed-width `历史生成记录` menu, stable three-character count slot, selected-record treatment, `重新创作` entry, and disabled/enabled `删除记录` behavior with a custom confirmation dialog.
- Added owner-scoped SQLite persistence for completed image decompositions and a local archived source preview. Reading history does not invoke the model; deleting is a soft delete that keeps model-call and audit lineage.
- Replaced the duplicated long-image explanation in the empty result with the compact video-style `上传图片后开始拆解` state and history-aware guidance.
- Verified the live local page at `http://127.0.0.1:5174/`: top cards align, both result actions remain inside the header, the empty state is centered, the history popover opens correctly, and the restarted API returns an empty persisted history without errors.
- `npm run build`, `git diff --check`, and `node --test tests/image-decomposer.test.mjs tests/image-decompose-history-store.test.mjs` passed. The existing Vite large-chunk advisory remains non-blocking.

No actionable P0, P1, or P2 visual or interaction mismatch remains in the requested right-side workspace.

final result: passed

---

## 2026-09-18 Image prompt-decomposition feature card

- Visual source: the existing `视频提示词拆解` feature card rendered by `VideoWorkspaceHeading` in the same local application.
- Implementation: `http://127.0.0.1:5174/`, inspected in the Codex in-app browser at a 1280 × 720 CSS viewport.
- Added the matching compact feature card at the top of the image prompt-decomposition input column, with the shared `ScanSearch` icon, title, and one-line purpose description.
- The image and video feature cards both measured `430 × 80px` at `x=216, y=14`; both use the same component, spacing, typography, border, radius, icon treatment, and surface tokens.
- The page-level title, introduction, and guide remain removed. Browser inspection confirmed `.page-header` count remains `0`, so the small card does not restore the deleted upper page section.
- The upload, decomposition controls, submit action, and right result panel remain in their existing order and state. No model request or billing action was triggered during QA.
- `npm run build` passed; the existing Vite large-chunk advisory remains non-blocking and unrelated.

No actionable P0, P1, or P2 visual or interaction mismatch remains in the requested feature card.

final result: passed

---

## 2026-09-18 Image and video prompt-decomposition workspace alignment

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-657da53f-6e76-440b-8f1e-5c8f271a39e4.png`.
- Implementation: `http://127.0.0.1:5174/`, inspected in the Codex in-app browser at a 1280 × 720 CSS viewport.
- The image prompt-decomposition page no longer renders the page-level title, introduction, or guide action highlighted in the source. The first input card now begins at the top of the content workspace without a reserved header gap.
- Browser measurement confirmed `.page-header` count is `0`, `.decompose-workspace` begins at `y=14`, and the desktop image-decomposition input column is exactly `430px` wide. The result column absorbs the remaining width; the layout switches to one column at 980px and below.
- The image prompt-decomposition idle action now reads `开始拆解`; the video prompt-decomposition idle action uses the same label. Running and failure states retain their real stage-specific copy.
- Accessibility-tree inspection confirmed both actions are semantic buttons and remain disabled before a valid image or video is supplied. No model request or billing action was triggered during QA.
- `npm run build` and the focused whitespace check passed; the existing Vite large-chunk advisory is non-blocking and unrelated.

No actionable P0, P1, or P2 visual or interaction mismatch remains in the requested regions.

final result: passed

---

## 2026-09-18 Video mode source-asset correction

- Source: authenticated visible menu at https://jimeng.jianying.com/ai-tool/home/?type=video ; original 24-unit SVG paths, rendered at 16px. Full-reference and first/last-frame paths are reused without geometric edits. Text-video and first-frame modes have no corresponding source entry and use Lucide library assets instead.
- Implementation: http://127.0.0.1:5174/ ; live screenshots of source and implementation inspected together in the same browser-tool result. Local viewport 736 x 863, DPR 2, with no viewport override.
- Layout: existing two-column menu and card geometry preserved. Typography: existing title/subtitle hierarchy preserved. Color: intentional cold-white/cobalt adaptation of the dark source. Assets: no gray backplate, clipped edges, or added strokes on filled source paths. Interaction: menu opens, selecting reference updates trigger and checked state, switching back restores text-video; no generation submitted.
- Intentional sizing adaptation: local menu icons 18px, trigger 20px versus source 16px. This is not a full-page clone or a claim that all four assets exist on Jimeng.
- Build and git diff whitespace checks passed. Existing history media playback warnings are outside this icon-only change.

Scoped final result: passed for inspected menu and trigger states; no broader responsive or generation-flow validation claimed.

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

## 2026-09-18 Image-generation mode-note removal

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-f79d9a7b-e090-473f-be0e-9fadc0a9e643.png` (3024 × 1726 source pixels, desktop browser capture).
- Implementation screenshot: Codex in-app browser capture of `http://127.0.0.1:5174/` at the live 1280 × 720 CSS viewport, device scale 1; captured inline during this QA run.
- State: image generation, basic parameters, no reference image selected.
- Full-view comparison: the highlighted `文生图 · 无参考图` explanation card is absent; the reference upload card closes immediately after the upload area and the remaining cards retain their established alignment.
- Focused-region comparison: the reference-image card was inspected in the browser accessibility tree and screenshot; neither `文生图 · 无参考图` nor `上传参考图后自动切换为图像编辑模式` remains visible.
- Fonts and typography: unchanged established application stack and hierarchy.
- Spacing and layout rhythm: removal leaves no reserved gap, orphaned divider, or misaligned card edge.
- Colors and visual tokens: unchanged cold-white/silver/cobalt product tokens.
- Image quality and asset fidelity: existing generated-image thumbnails remain uncropped and unaffected.
- Copy and content: only the requested mode explanation was removed; upload actions and automatic reference-image behavior remain.
- Interaction verification: opened 图像生成 in the running local application; basic/reference/prompt controls remained present; browser console returned no warnings or errors.
- Comparison history: first pass found no actionable P0/P1/P2 issue after removal.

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

---

## 2026-09-18 Data-collection independent input cards

- Source visual: `codex-clipboard-67981947-27d4-4104-8370-53f747a75b19.png`.
- Replaced the left-side nested panel with five sibling regions: compact feature-description card, URL input card, recognition result card, parsing-mode card, and submit card.
- Standardized the sibling-card rhythm to 12px gaps, 14px outer radii, consistent borders/shadows, and 14–16px internal padding without changing URL recognition, login/CDP state, or extraction behavior.
- Kept the paste action inside the URL textarea at the lower-right corner; kept the primary parse action as one full-width button in its own bottom card.
- Updated modal background isolation and responsive selectors to target the new input-column structure.
- Verified the running local page in the Codex in-app browser: the cards are visually separated, the URL and recognition rows do not overflow, the two mode options remain on one row, and the login actions remain usable at the narrow viewport.
- `npm run build` passed. The existing Vite large-chunk advisory remains non-blocking and unrelated to this layout change.

No actionable P0, P1, or P2 visual difference remains in the requested left input area.

final result: passed

---

## 2026-09-18 Data-collection workspace density

- Source visual: `codex-clipboard-2a91b964-a5c6-429e-b3ea-3d408daf6d4a.png`.
- Reduced the desktop input column from 420px to 360px so the result and video area receive the recovered width.
- Removed duplicated helper copy from the input header, URL label, parse-mode heading, mode choices, mode explanation, and submit footer while retaining the URL, normalized-link facts, mode selection, login status, login controls, and primary action.
- Increased the desktop media stage from a 320px minimum to a 390px minimum and a 52vh preferred height. Existing contain behavior preserves the complete portrait video without cropping.
- Verified the live collected-video record in the Codex in-app browser. The narrow responsive state remains single-column, the condensed mode controls stay readable, header actions stay inside the result panel, and the larger video stage renders without horizontal overflow.
- `npm run build` passed.
- No actionable P0, P1, or P2 issue remains in the requested regions.

final result: passed

---

## 2026-09-18 Data-collection detail actions

- Source visual: `codex-clipboard-b20f8be0-e51d-4f74-b0f6-659e516c6493.png`.
- Moved all three record actions from the bottom of the detail body to the right side of the `视频详情` header.
- Confirmed requested order: `查看原作品`, `下载视频`, `删除记录`.
- Preserved the existing external-link, download disabled/loading, and custom delete-confirmation behavior.
- Verified the live result record in the Codex in-app browser. At the narrow 425px viewport, the actions collapse to three ordered 34px icon buttons and remain within the 235px result-header boundary with no horizontal overflow. Desktop retains labels.
- `npm run build` passed after the final responsive adjustment.
- No actionable P0, P1, or P2 difference remains in the requested action area.

final result: passed

---

## 2026-09-18 Video-replacement strict shared submit and integer credits

- Source visual truth: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-3ea27d3c-d68c-4a6e-a0d3-04f59134dbd7.png`.
- Live implementation: `http://127.0.0.1:5174/`, compared between `视频内容替换` and `一键做同款` without a viewport override.
- Both features now consume the same `video-generation-submit`, `video-generation-primary`, and `video-generation-caption` implementation from `src/video-workspace.css`; there is no feature-local approximation.
- Browser-computed values match exactly in both features: 44px button height, `rgb(77, 107, 254)` background, `1px solid rgb(54, 87, 231)` border, 10px radius, `14px / 600 / 20px` label, `10px 14px` padding, 8px icon gap, and 18px Lucide icon.
- Both submit containers compute to 14px padding and 10px gap. Both captions compute to `12px / 400 / 18px` with a 6px internal gap.
- Frontend estimates and backend charges both apply `Math.ceil` to the final video-credit amount. The regression case `13s output + 13.43333s input at 720P` resolves from 264.3333 raw credits to 265 displayed and charged credits.
- `node --test tests/credits.test.mjs` passed 4/4 after the local API restart. `npm run build` passed; the existing Vite large-chunk advisory remains non-blocking.
- The executable standard is recorded in `docs/ui-design-system.md` and mirrored as a durable decision in `AGENTS.md`.

No actionable P0, P1, or P2 difference remains in the requested submit and credit regions.

final result: passed

---

## 2026-09-18 Digital-human left-column refinement

- Source visuals: `codex-clipboard-350e4826-9a70-41e3-8380-100da651b1a7.png`, `codex-clipboard-ce6dafee-0b26-4f80-aec5-63a2b2da0194.png`, and `codex-clipboard-e639c373-e9ad-410b-9b09-aeffecd6cebf.png`.
- Verified in the Codex in-app browser against the running local application at the real desktop viewport.
- The `主体人物` and `口播稿` cards now use the supplied icon-plus-title anatomy instead of numbered headings and secondary heading copy.
- The empty upload area keeps its dashed boundary stable; hover/drag emphasis is inset so the animation no longer paints beyond the dropzone edge. The upload icon no longer has an unrelated tile behind it.
- The storyboard-duration control now matches the video-generation compact timeline: inline current value, 0–30 second visual axis, five-second labels, thin track, small handle, and a transient value bubble only during pointer or keyboard adjustment. The selectable minimum remains 2 seconds.
- Browser inspection confirmed the left column remains inside its 430px workspace, cards align to the same edge, the duration labels fit without clipping, and no horizontal overflow or console-facing rendering failure appeared.
- No actionable P0, P1, or P2 visual difference remains for the requested regions.

final result: passed
# 音频提交区局部调整（2026-09-19）

- Source: /var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-908788b3-0756-4316-a487-caaeb448a5d5.png（966×636，裁剪的已输入状态）。
- Implementation: http://127.0.0.1:5174/ 音频转文字，浏览器截图 874×863，空素材状态。
- 已检查：共享字体、44px按钮、14px留白、白色圆角卡、品牌蓝按钮、绿色状态点、居中的鲸鱼AI；无新增图片资产。
- 首轮发现共享选择器未覆盖音频工具，已把 audio-tool-layout 纳入同一共享样式，复查显示正常白卡/蓝色按钮。
- 空素材按钮禁用，预计积分在有效素材就绪时显示。未调用收费识别接口。浏览器未捕获 error 日志。
- 验证缺口：参考图是已输入状态，本轮未上传素材，尚未完成相同状态下预计积分行的截图比较。
- final result: blocked（完整同状态视觉验收未完成；局部空状态已验证）。

---

## 2026-09-19 Image-generation shared submit area

- Source visual: `/var/folders/1p/3stfp0mx37ldsv_nsqq47wlw0000gn/T/codex-clipboard-fd190c8a-4c7a-4d8f-ace0-2fe9dc743f98.png`.
- Replaced the image-only compound button with the exact video-generation submit anatomy: independent white card, full-width 44px primary button, 18px Zap icon, centered label, and a separate centered caption row.
- Idle copy is `开始生成`; the running state is `正在创建任务`. Removed the old right arrow, provider name, API protocol, and the credit amount embedded inside the button.
- The caption now shows the green status dot and `鲸鱼AI`; when the prompt is valid it adds the shared live estimate, verified as `预计消耗 4 积分` for the default Qwen Image 3.0 settings.
- Compared the supplied screenshot and the running local page in the Codex in-app browser at the same desktop state. The card edge, button alignment, icon/label centering, caption hierarchy, disabled state, and left-column width match the existing video submit component without local approximation.
- `npm run build` and `git diff --check` passed. No model request was submitted during visual QA.

No actionable P0, P1, or P2 difference remains in the requested submit area.

final result: passed
