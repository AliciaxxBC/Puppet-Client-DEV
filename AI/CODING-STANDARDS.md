# Coding standards

Applies to maintained source in `Core/`, `UI/`, `Features/`, `scripts/` and hand-edited `Puppet-Client-DEV.user.js`.
The code is the final authority; this file summarises verified conventions. Current verified versions are in [CURRENT-STATE.md](CURRENT-STATE.md).
Related: [ARCHITECTURE.md](ARCHITECTURE.md), [FEATURE-MAP.md](FEATURE-MAP.md), [COMPATIBILITY-MATRIX.md](COMPATIBILITY-MATRIX.md), [../AGENTS.md](../AGENTS.md).

## Module shape

- Plain browser JavaScript IIFE modules: `(() => { "use strict"; ... })();`. Zero runtime dependencies; esbuild is the only dev dependency (minification only).
- Use `const ROOT = typeof window !== "undefined" ? window : globalThis;` (or `const ROOT = window;` in page-only modules) and expose one namespaced global handle (`PuppetClient*` or `Puppet*`, listed in `AI_STATE.txt` section B.4 and `Core/Contracts.js`).
- Start feature files with a short header comment that says what the module owns.
- Guard prerequisites at load: log a clear error and return, or throw when the module cannot be safe. Do not invent fake fallbacks. Examples: `if (!ROOT.PuppetClientControlPanel) { console.error(...); return; }`; composers catch install errors, report `failed` status, and keep unrelated modules running.
- Follow the style of the file you edit. Core, UI and shared modules use readable 2-space indentation, double quotes and semicolons; some lazy control workspaces are intentionally dense. Do not reformat unrelated lines.
- There is no lint or typecheck script. Use `node --check <file>` for syntax verification.
- Module ids are kebab-case for controls (`puppet-size`, `speech-controls`) and match `^[a-z0-9][a-z0-9._-]*$` for Puppet feature modules.

## Where code belongs

| Kind of code | Location | Bundle |
|---|---|---|
| Core systems, storage, protocol, engine, session, shared panel | `Core/` | `runtime-1` or `runtime-2` (see `scripts/build-config.js`) |
| Shared pure models/helpers used by executor and control | `Features/*-Shared.js` | `runtime-2` |
| Puppet-side executor and Mod SDK hooks | `Features/Executors/*.js` | `runtime-2` |
| Control workspace (lazy bundle) | `Features/Controls/<Name>.js` | `dist/Puppet-Client.control-<id>.js` |
| Catalogue metadata for every control | `Core/Control-Catalogue.js` | `runtime-2` |
| Panel tabs and shared UI shell | `UI/` | `runtime-2` |
| Build order, bundle allow-list, versions | `scripts/build-config.js` | single source for the build |
| Generated delivery | `dist/*`, `dist/manifest.json` | generated only; never hand-edit |

`Core/` and `UI/` load in fixed order from `scripts/build-config.js`. Do not move modules across bundles without updating that config and rebuilding.

## Validation and fail-closed behaviour

- Validate and normalise at every boundary (incoming packets, commands, stored data, DOM input). Check types and ranges explicitly; reject invalid values instead of coercing them.
- Keep strict normalisers for remote commands and executable settings. Lenient sanitisers are only for legacy or stored payloads, and must still produce safe defaults.
- Keep error handling fail-closed: no empty `catch` blocks that hide failures in new logic, no silent fallbacks that report success when an operation failed. Existing defensive cleanup blocks may ignore DOM removal errors.
- User-controlled and remote text reaches the DOM through `textContent` only. Never use `innerHTML` for untrusted text. Verified `innerHTML` use is limited to internally generated SVG filter markup in the Distortion modules.
- CSS: use shared design tokens and classes from `Core/Puppeteer-Core.js` (`--pc-*` variables, `.pc-button`, `.pc-input`, `.pc-toggle`, `.pc-card`, `.pc-feature-*`, and related classes). Scope selectors under Puppet Client containers or unique `pc-*` classes; never add unscoped global styles.
- Stacking order comes only from `Core/Layers.js` (`PuppetClientLayers`). Do not hardcode z-index values.

## State, storage and protocol

- `Core/Storage.js` is the only account store: `Player.ExtensionSettings.PuppetClient`, synced with `ServerPlayerExtensionSettingsSync`. Schema is `3`. No authoritative state lives in `localStorage`.
- Migrations are additive and repeat-safe. Preserve unknown fields for supported schemas; reject newer unsupported schemas untouched; verify read-back, retry up to 3 times and roll back on failure; restore the original after failed migration.
- Only presentation preferences (`setControlSettings`, `setPanelPositions`) are coalesced (250 ms, flushed on hide/pagehide). Critical writes happen immediately.
- Reuse existing storage sections: `controls`, `controlRequests`, `controlHistory`, `miniWindows`, `activityLog`, `libraries`, peers/relationships and the durable journal. Do not add a second store.
- Control persistence, revision checks, clear tombstones and request confirmation belong to `Core/Control-State.js`, `Core/Puppet-Core.js`, `Core/Puppeteer-Core.js` and `Core/Session.js`. Puppet executors validate, apply, persist, then acknowledge; persistence failure rolls back and returns `PERSISTENCE_FAILED`.
- `PUPPET/1` packets go through `Core/Transport.js`. Sender identity comes only from the server envelope (`ChatRoomMessage.Sender`, `ServerAccountBeep.MemberNumber`); strip packet-body sender claims. Unknown protocol or message versions are consumed and counted, never reinterpreted.
- Authorisation and relationship rules stay in the pure `Core/Bond-Engine.js` and `Core/Session.js`, never in the GUI.

## Hooks and feature lifecycle

- There is one Mod SDK registration: `PuppetClient` (`Core/Mod-SDK.js`) on the vendored Mod SDK (`Core/Vendor-Mod-SDK.js`); current versions are in [CURRENT-STATE.md](CURRENT-STATE.md). Never register a second identity or replace a game function directly.
- Register hooks through `Core/Compatibility.js` `registerHook(owner, functionName, priority, handler)` (owned, deduplicated, wrapped, disposable) and always call `dispose()` on cleanup. Caveat: the Compat error wrapper can call `next(args)` again after a post-`next` throw, so `Core/Session.js` uses the direct frozen SDK API for its single `ChatRoomCharacterUpdate` hook; do not change it to Compat. Keep the agreed priority chain in mind: `Core/Transport.js` uses `100`; `Core/Session.js` owns `ChatRoomCharacterUpdate`; BCX-compatible overlap wrappers call `next(args)` while passive; Perception's shadow-only `DrawArousalMeter` redirect uses `Number.MAX_SAFE_INTEGER`; Puppet Size wardrobe/height hooks use priority `1000` (observer `900`).
- A hook must be inert when its feature is inactive, must not throw into game code, and must restore any lent fields in `finally`.
- Register feature modules through `Core/Puppeteer-Features.js` or `Core/Puppet-Features.js` with `id`, optional `dependencies`, and `register(api)` returning a cleanup function (or object with `unmount`). The composers install in deterministic dependency order, isolate failures and uninstall in reverse.
- Declare real module dependencies (`Features/Executors/Words.js` uses `dependencies: ["sedate"]`) and keep installer order in `scripts/build-config.js` consistent (Sedate before Speech Controls and Words).
- Feature status goes through `Core/Compatibility.js` (`available`, `initialising`, `active`, `degraded`, `unsupported`, `failed`, `stopped`). A missing capability must report `unsupported` or `degraded`, never `active`. `Core/Contracts.js` and `Core/Health.js` own interface validation and diagnostics.

## Adding or changing a control

1. Read [FEATURE-MAP.md](FEATURE-MAP.md) and the closest existing control end to end.
2. Add the lazy workspace in `Features/Controls/<Name>.js`, registered with `PuppetClientControlPanel.registerControl({ id, title, description, keywords, mini, mount })`. `id`, `title`, `description` and every keyword must match `Core/Control-Catalogue.js` string-for-string because `Tests/Build.test.js` asserts equality. `mount(context, workspace)` returns cleanup.
3. Add the executor in `Features/Executors/` and any shared model in `Features/` before it in `runtime-2`, as appropriate.
4. Update `Core/Control-Catalogue.js` and `scripts/build-config.js` (`CONTROL_BUNDLES` and `BUNDLES`) together. A control bundle must contain only its workspace, plus an explicitly allow-listed helper if unavoidable (only `position-controller` uses `Features/Position-Icons.js` today). Put shared pure models in `runtime-2`.
5. Add focused tests in `Tests/` and add the new test file to the `test` script in `package.json`. The lead owns `package.json`, `scripts/build-config.js` and generated output in multi-agent work.
6. Run `npm run build:bundles`, `npm test`, check `git diff --exit-code -- dist`, and update the relevant docs and maps. Ordinary control additions do not bump `LOADER_VERSION` or `MIN_LOADER_VERSION`.

## Tests and documentation

- Tests use `node:test` with `node:vm` and mocked DOM, game and Mod SDK objects. Keep them deterministic and offline. Name tests after observable behaviour.
- Loader or build changes need mocked-browser and integrity coverage in `Tests/Loader.test.js` and `Tests/Build.test.js`.
- Documentation and AI maps must match source. Update [FEATURE-MAP.md](FEATURE-MAP.md), [DEPENDENCY-MAP.md](DEPENDENCY-MAP.md), [PERFORMANCE-RULES.md](PERFORMANCE-RULES.md) and compatibility notes when architecture, hooks, bundles or lifecycle change.
- Never claim live Bondage Club behaviour from tests or builds. State "NOT TESTED" in the live game unless it was actually observed.
