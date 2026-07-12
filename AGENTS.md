# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.

## Durable product design decisions

- Keep one stable product shell across all current and future tools: global sidebar, page header, task-status pattern, typography, color, spacing, radii, and control language stay consistent.
- Individual tools replace only the functional workspace: their inputs, settings, preview, timeline, and result states may differ without redesigning the entire application.
- Use selected direction 3 as the visual source of truth: cold white and silver surfaces, near-black typography and primary actions, restrained cobalt-blue selection states, sparse borders, compact professional density, and no decorative purple AI gradients.
- This is an internal employee production tool, not a chatbot or consumer inspiration gallery. Prioritize selection, input, upload, task status, preview, and output.
- The primary delivery form is a Windows Electron desktop application. Double-clicking the EXE must open a standalone application window rather than launching an external browser. Keep the React/Vite renderer reusable so a web deployment remains possible later without rebuilding the UI.
