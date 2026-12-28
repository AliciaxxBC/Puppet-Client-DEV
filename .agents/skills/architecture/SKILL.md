---
name: architecture
description: "Use when you need to understand Puppet Client's real architecture, trace execution paths, locate feature code, or map dependencies and integration points before planning a change."
metadata:
  category: engineering
---

# Architecture

## When to use

- Before a cross-module change, new feature, refactor, or bug that crosses bundle, runtime, UI or executor boundaries.
- When you need to locate the code for a control or core system without scanning the repository.

## Start from the maintained maps

1. `AI/CURRENT-STATE.md` for the short verified snapshot.
2. `AI/ARCHITECTURE.md` for components, bundles, lifecycle, storage and transport.
3. `AI/FEATURE-MAP.md` for feature to control/executor/shared/test/document mapping.
4. `AI/DEPENDENCY-MAP.md` for load-order constraints, feature dependencies and shared primitives.
5. `mindmap.md` and `Documentation/FEATURE-DEPENDENCIES.md` for the detailed source-linked reference.

Authority order: actual source plus `scripts/build-config.js`, `package.json` and `dist/manifest.json` win over the maps; the maps win over older narrative docs. `AI_STATE.txt`, `PROGRESS.md` and historical sections in `Documentation/` are records, not current truth.

## Project architecture in one screen

- One Bondage Club userscript per repository: `Puppet-Client-DEV.user.js` (DEV loader; current version in `AI/CURRENT-STATE.md`). The Stable `Puppet-Client.user.js` and `AliciaxxBC/Puppet-Client` are off-limits.
- The loader resolves the `main` commit, validates `dist/manifest.json` (format 2) and verifies UTF-8 byte size, SHA-256 and format of every bundle and asset before execution.
- Required startup bundles: `dist/Puppet-Client.bootstrap.js` (`Core/Vendor-Mod-SDK.js`, `Core/Mod-SDK.js`), `dist/Puppet-Client.runtime-1.js` (core systems), `dist/Puppet-Client.runtime-2.js` (Session, UI, shared models, executors).
- Optional on-demand bundles: `dist/Puppet-Client.branding.js` and 17 `dist/Puppet-Client.control-<id>.js` control workspaces.
- `scripts/build-config.js` is the single source of truth for bundles, module order, versions and assets. `Core/Control-Catalogue.js` holds frozen metadata for every control so the Control workspace renders before any control bundle loads.
- `runtime-1` order: `Core/Layers.js`, `Core/Compatibility.js`, `Core/Contracts.js`, `Core/Health.js`, `Core/Activity-Log.js`, `Core/Control-State.js`, `Core/Storage.js`, `Core/Logo.js`, `Core/Puppeteer-Core.js`, `Core/Puppet-Core.js`, `Core/Transport.js`, `Core/Bond-Engine.js`.
- `runtime-2`: `Core/Session.js`, Tethering/Control/Active/Logs UI (plus Mini Controls and Active model/sync), feature composers, shared models and all Puppet-side executors.
- `branding.js` holds only `Core/Branding.js`. Each control bundle holds one `Features/Controls/<Name>.js` workspace (Position Controller also bundles `Features/Position-Icons.js`).
- Shared globals live on `window`: `PuppetClientLayers`, `PuppetClientCompat`, `PuppetClientContracts`, `PuppetClientHealth`, `PuppetClientStorage`, `PuppetBondEngine`, `PuppetClientSession`, `PuppetClientPuppet`, `PuppetClientPuppeteer`, `PuppetClientMiniShared`, `PuppetClientModSDK` and others. Check `Core/Contracts.js` for expected interfaces.

## Execution paths to trace

- Startup: `Puppet-Client-DEV.user.js` loader, manifest and bundle verification, bootstrap (one Mod SDK registration `PuppetClient`), `runtime-1`, `runtime-2`, then `startRuntime()` account attach. The pre-login panel exists from `Core/Puppeteer-Core.js`; cleanup runs on logout, account switch and pagehide.
- Feature command path: Control workspace (`Features/Controls/*.js`) or pinned mini, `Puppeteer-Core` feature API, `sendCommand`, `Core/Transport.js` (PUPPET/1 hidden room message or beep), `Core/Session.js` verification, `Core/Puppet-Core.js` authorization and Control-State persistence, `Puppet-Features` executor (`Features/Executors/*.js`), then response, acknowledgement and presence.
- Relationship path: `Core/Bond-Engine.js` is the pure state machine; `Core/Session.js` orchestrates verification, consent transactions, journal retries and reconciliation. Authorization and validation stay in engine/session/executor, never only in the GUI.
- Persistence: `Core/Storage.js` owns `Player.ExtensionSettings.PuppetClient` (schema 3): additive migrations, unknown-field preservation, read-back verification with rollback, 250 ms coalescing for settings/positions, `miniWindows`, `activityLog`, per-control `libraries` and the journal.
- Hooks: `Core/Compatibility.js` `registerHook(owner, functionName, priority, handler)` gives an owned, de-duplicated handle with `dispose()`. `Core/Session.js` uses the direct frozen `PuppetClientModSDK.api.hookFunction` for its single `ChatRoomCharacterUpdate` hook at priority 0. Always keep and use the remover on stop/cleanup.
- Layers: `Core/Layers.js` is the only stacking source: `GAME` < `DISTORTION` < `TUNNEL_VISION` < `BLINDNESS` < `WORDS` < `WATERMARK` < `TEXT_PULSES` < `PANEL` < `MINI_WINDOWS` < `TEXT_OVERLAY` < `POPUP` < `TYPE_OVERLAY` < `ERROR_BADGE`.

## Investigation method

1. Start with the maps, then open only the files they point to.
2. Use `code_search` for symbols and `read_files` for specific ranges; use `glob` for file lists. Avoid shell `grep`, `cat` and `ls` dumps.
3. Verify each claim in source: exports on `window`, `registerControl`/`registerModule` calls, hook names and priorities, storage keys, UI mount and cleanup functions.
4. Check `scripts/build-config.js` for bundle membership/order and `Core/Contracts.js` for required globals.
5. Trace one real call chain end-to-end (UI, command, transport, session, executor, response) before changing shared behaviour.
6. Note cleanup: every listener, timer, observer, hook, style and DOM node must be released on disable, clear, unmount or stop.

## Rules and common mistakes

- Do not assume old docs match current source; many retain superseded Task sections and old versions.
- Never edit generated `dist/*`; edit source, then run `npm run build:bundles`.
- Do not create a second source of truth for state, storage, control records, layers, timers or UI tokens.
- Do not move modules between bundles without updating `scripts/build-config.js` and rebuilding. Load order matters: Layers/Compat/Storage before consumers, shared models before executors, Sedate before Speech Controls and Words.
- Do not claim live Bondage Club behaviour from static inspection; mark it **NOT TESTED**.
- If a map is wrong or incomplete, fix the map in the same task (`AI/ARCHITECTURE.md`, `AI/FEATURE-MAP.md`, `AI/DEPENDENCY-MAP.md`).

## Completion criteria

- You can name the owning files, bundles, globals, hooks, storage and protocol touchpoints, and cleanup paths for the change.
- Dependencies and load order are verified against `scripts/build-config.js` and source.
- Any stale map or document found is updated, or its staleness is reported.
