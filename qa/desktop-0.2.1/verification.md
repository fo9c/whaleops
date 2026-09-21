# Windows 0.2.1 desktop packaging verification

Verified on macOS arm64 with Electron 44.0.0. This report does not claim Windows execution.

## Reproduced defects

- Old app.asar + app.asar.unpacked copied outside checkout: embedded Electron Node exited 1 with ERR_MODULE_NOT_FOUND for @puppeteer/browsers.
- Actual Electron file renderer omitted Origin. Backend assigned a new device on every request, invalidating login. Fixed explicit desktop header transport; device mismatch remains rejected.

## Passing checks

- Production renderer build and Sites compatibility checks (4/4).
- Desktop collector security and authentication regression (9/9 combined).
- Isolated staged runtime with complete dependency tree: health, null/absent Origin login, member/admin permissions, empty histories.
- SQLite configuration/session persistence across restart.
- Local PNG material upload and exact-byte retrieval before/after restart.
- IPC shutdown and closed loopback port on both starts.
- Real desktop GUI in project-external temporary directory: file renderer, password form login, workspace and image loading. Screenshot: electron-smoke.png.
- Actual Windows resources copied outside checkout after electron-builder: the same runtime checks passed again before EXE compression.
- Final ASAR has 31 entries, no node_modules. Runtime has 25 necessary packages. No Vite/Mac native modules/provider seed/development DB/source maps in shipped payload.
- Embedded Chrome for Testing Windows x64 152.0.7977.54: pinned archive SHA-256 verified, extracted files individually checked against archive.

## Remaining platform acceptance

- Windows executable and bundled Windows Chrome have valid PE x86-64 headers, but this Mac cannot execute them natively.
- No paid model generation or real-platform collection was triggered by these checks.
- New installations need their own provider settings; existing app data is preserved.
