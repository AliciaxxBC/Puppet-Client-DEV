---
name: feature-development
description: "Use when implementing or changing a Puppet Client feature: a control workspace, Puppet-side executor, shared model, pinned mini, persistence or UI wiring. Follows the existing architecture and avoids duplicate systems."
metadata:
  category: engineering
---

# Feature development

## When to use

- Adding a new control/feature or extending an existing one.
- Changing shared models, command payloads, persistence, UI wiring or mini controls.

## Before writing code

1. Read `AGENTS.md`, `AI/CURRENT-STATE.md`, `AI/FEATURE-MAP.md`, `AI/DEPENDENCY-MAP.md` and `AI/CODING-STANDARDS.md`.
2. Pick the nearest existing template: simple toggle/state (`Features/Controls/Luck.js` and `Features/Executors/Luck.js`), shared-model visual effect (`Distortion`/`Tunnel-Vision`), or multi-option stateful control (`Speech-Controls`, `Interface-Control`, `Perception`, `Puppet-Size`).
3. Verify current metadata in `Core/Control-Catalogue.js` and bundle wiring in `scripts/build-config.js` (`BUNDLES`, `CONTROL_BUNDLES`, `REQUIRED_BUNDLES`, `OPTIONAL_BUNDLES`, `ALLOWED_BUNDLES`).
4. Search for existing helpers before adding new ones: `Core/Control-State.js`, the `Core/Puppeteer-Core.js` feature API, `UI/Control-Panel.js` (`getLibrary`/`setLibrary`), `Features/Mini-Controls-Shared.js`, `Core/Layers.js`, `Core/Compatibility.js`, `Features/Visual-Effects-UI.js`, `Features/Speech-Rules.js`, `Core/Storage.js`.
5. Map changed files to existing tests (see `AI/FEATURE-MAP.md`); plan focused tests before coding.

## Standard feature shape

- Control workspace: `Features/Controls/<Name>.js`, lazy `dist/Puppet-Client.control-<id>.js` bundle. It calls `PuppetClientControlPanel.registerControl({ id, title, description, keywords, mini, mount(context, workspace) })`; `mount` returns its cleanup. The catalogue strings in `Core/Control-Catalogue.js` must match the workspace source because `Tests/Build.test.js` checks it.
- Puppet executor: `Features/Executors/<Name>.js` in `runtime-2`. It calls `PuppetClientPuppetFeatures.registerModule({ id, dependencies: [...], register(Puppet) { ... return cleanup; } })` and registers commands with `Puppet.registerCommand("<feature>.<action>", payload => ...)`. A module may return a cleanup function or `{ unmount() }`.
- Shared model and validation: `Features/<Name>-Shared.js` in `runtime-2` with pure functions, strict `normalise`/`sanitise`, defaults, ranges and JSON caps. No DOM, network, timers or storage.
- Mini controls: the workspace's `mini: { title, read, normalise, apply, controls }` must mirror the full workspace state and send the same commands. Keep it event-driven; no timers, observers, polls, DOM scans or global listeners.
- UI: use shared `pc-*` classes and `--pc-*` tokens from `Core/Puppeteer-Core.js`, scoped CSS and `textContent`; see the `ui-development` skill.
- Commands and persistence: reuse Control-State, Storage, Puppet-Core and Puppeteer-Core paths (revisions, `operationId`, restore, tombstones, `control` response channel). Do not add a second state store or storage key unless a deliberate additive schema change is designed and tested.

## Add a new control: checklist

1. Add catalogue metadata to `Core/Control-Catalogue.js`.
2. Add `Features/Controls/<Name>.js`; add the bundle to `CONTROL_BUNDLES` and its source list to `BUNDLES` in `scripts/build-config.js` (`ALLOWED_BUNDLES` and `OPTIONAL_BUNDLES` derive from `CONTROL_BUNDLES`).
3. Add shared modules and the executor to `runtime-2` in dependency order; declare composer `dependencies` when an executor needs another module.
4. If the control is user-facing stateful, check Active support: `Features/Active-Model.js`, `Features/Active-Actions.js` and `Tests/ActiveWorkspace.test.js`.
5. Add focused tests under `Tests/` and register the test file in the `test` script in `package.json` (the lead owns `package.json` unless delegated).
6. Run `npm run build:bundles`, `npm test` and `git diff --exit-code -- dist`; run `node scripts/check-ai-infra.js` if AI docs changed.
7. Update `AI/FEATURE-MAP.md` and `AI/DEPENDENCY-MAP.md`, plus the relevant `Documentation/` spec, when architecture, bundles, hooks or state change. Update `AI/CURRENT-STATE.md` for substantial work.

## Safety rules

- Keep authorization and validation in `Core/Bond-Engine.js`, `Core/Session.js` and the executor, never only in the GUI.
- Fail closed. A missing capability gives an honest `unsupported`/`degraded` state with a clear reason. Do not fake success and do not swallow errors in empty catches.
- Remove every listener, timer, observer, hook, style and DOM node on disable, clear, unmount, reconnect and stop.
- Use owned Mod SDK hooks (through `Core/Compatibility.js` or the direct frozen API with a saved remover) and pass through `next(args)` when unblocked.
- Do not bump the application, loader, protocol or storage schema versions casually; see `AI/COMPATIBILITY-MATRIX.md`.
- Do not add runtime dependencies, external services or duplicate systems.

## Completion criteria

- The feature works through the real command path (UI or mini, Puppet executor, persistence, response and presence) and cleans up completely.
- Strict payload/range validation and fail-closed behaviour are covered by tests.
- Build, focused tests, full tests and the dist check pass; new tests are wired into `package.json`.
- Maps and docs are updated; live Bondage Club behaviour is stated as **NOT TESTED** unless actually observed.
