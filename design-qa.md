# Design QA

## Evidence

- Visual target: existing scheme 3 product shell and the previously selected restrained enterprise-tool direction.
- API source: Alibaba Cloud Model Studio WAN3 official API reference and guide.
- Primary viewport: 1480 × 960, matching the Electron window.
- Responsive viewport: 820 × 900.
- State coverage: default text generation, multimodal reference, first-and-last-frame input, create-task request, query-task request, smart duration, model and region changes.

## Full-view review

- The established product shell is preserved: the same sidebar, header, type scale, cold white surfaces, compact radii, cobalt active state, and near-black primary action.
- The new page uses the requested desktop tool layout: all WAN3 choices are in the independently scrollable left panel, history is horizontally scrollable at the top right, and the output/API inspection work area occupies the lower right.
- At 1480 × 960 the full task hierarchy is readable without page-level horizontal overflow. The left panel keeps its primary request-inspection action visible while parameters scroll independently.
- At 820 × 900 settings reflow to two columns and the work area follows below. Document width remains within the viewport and header actions no longer wrap.

## Functional evidence

- Switching to multimodal reference creates an `input.media` entry with `type: reference_image` and the entered URL.
- Region, Workspace ID, and model changes update the request host and `model` field immediately.
- Smart duration maps to `duration: -1`.
- First-and-last-frame mode creates two isolated media inputs: `first_frame` and `last_frame`.
- Query view maps the host to `/api/v1/tasks/{task_id}` and explains the asynchronous task flow.
- History track has verified overflow (`scrollWidth` greater than `clientWidth`) and both arrow controls work.
- Browser console contains no errors or warnings during the verified flow.
- The page never submits a network generation request and never stores or displays an API key input.

## Findings

- P0: none.
- P1: none.
- P2: none.
- P3: history thumbnails are intentionally static demonstration content until real task data is connected.

## Revision history

1. Added the WAN3 tool as a new page without removing or restyling the existing video-replication page.
2. Implemented mode-specific media inputs and prevented incompatible first/last-frame and multimodal/file inputs from coexisting.
3. Added dynamic create/query API inspection and a non-submitting result placeholder.
4. Fixed narrow-window header action wrapping after responsive visual review.
5. Verified desktop, responsive, interaction, and console states in the in-app browser.

final result: passed
