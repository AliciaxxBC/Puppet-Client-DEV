# Puppet Client — Architecture Reference

Purpose: give AI agents a short, accurate mental model before reading source. This file summarises the real architecture; it does not replace source. Verify versions in `../package.json` and `../dist/manifest.json`, and read `../scripts/build-config.js` before changing bundles or module order.

Related: [FEATURE-MAP.md](FEATURE-MAP.md), [DEPENDENCY-MAP.md](DEPENDENCY-MAP.md), [COMPATIBILITY-MATRIX.md](COMPATIBILITY-MATRIX.md), [../mindmap.md](../mindmap.md), [../Documentation/UPDATE-ARCHITECTURE.md](../Documentation/UPDATE-ARCHITECTURE.md), [../Documentation/FEATURE-DEPENDENCIES.md](../Documentation/FEATURE-DEPENDENCIES.md), [../Documentation/MODSDK-INTEGRATION.md](../Documentation/MODSDK-INTEGRATION.md).

## 1. What the system is

Puppet Client is one Bondage Club userscript. Every player installs the same client and can be a Puppeteer, a Puppet, or both. The client runs in the Bondage Club page context, uses the official Mod SDK, and exchanges versioned packets between two accounts through hidden room messages and account beeps.

This repository is the Development copy (`AliciaxxBC/Puppet-Client-DEV`). The separate Stable repository `AliciaxxBC/Puppet-Client` and its `Puppet-Client.user.js` loader are kept untouched here. Install URL: `https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/Puppet-Client-DEV.user.js`.

## 2. Runtime flow at a glance

1. The userscript loader (`../Puppet-Client-DEV.user.js`) resolves the latest `main` commit, downloads and validates `dist/manifest.json`, downloads and hash-verifies the required startup bundles, then executes them.
2. Bootstrap registers the single Mod SDK identity `PuppetClient` and exposes `window.PuppetClientModSDK`.
3. Runtime-1 loads core systems (layers, compatibility, contracts, health, control state, storage, panel, puppet core, transport, bond engine).
4. Runtime-2 loads session orchestration, UI workspaces, feature composers, shared feature models and Puppet executors.
5. Optional bundles load on demand through `PuppetClientRuntime`: one small branding bundle and 18 per-control workspace bundles.
6. The loader's `startRuntime()` account monitor waits for game globals after login, attaches account storage/session/transports/executors, and cleans up on logout, account switch, pagehide or error. The panel exists before login.

## 3. Loader, manifest and delivery

- Version concepts (DEV loader, application/package, manifest format, `minLoaderVersion`, runtime contract, protocol, storage schema) are separate; verified current values live in [CURRENT-STATE.md](CURRENT-STATE.md) and version rules in [COMPATIBILITY-MATRIX.md](COMPATIBILITY-MATRIX.md).
- The loader resolves the current `main` commit with a cache-busted GitHub API lookup (fallback: cache-busted `main` URLs). Manifest and bundles are fetched from the same commit so builds never mix.
- Manifest validation accepts only:
  - three fixed required startup bundles first and in order: `dist/Puppet-Client.bootstrap.js`, `dist/Puppet-Client.runtime-1.js`, `dist/Puppet-Client.runtime-2.js`;
  - safe optional paths: `dist/Puppet-Client.branding.js` and `dist/Puppet-Client.control-<id>.js` (id `[a-z0-9][a-z0-9-]*`);
  - one asset `dist/puppetlogo.png`.
- Every bundle is checked for UTF-8 byte size, minimum length, absence of HTML, minified-safe IIFE wrapper and SHA-256 before execution. Verified content is cached by content hash when `CacheStorage` is available, and re-verified before use. The loader derives allowed optional/control bundles from the validated manifest.
- Required startup bundles execute in order (bootstrap, runtime-1, runtime-2). Branding and control bundles are loaded on demand through `PuppetClientRuntime` (deduplicated, cached, retries only for network failures, fail-closed on integrity/execution failures).
- Failure categories are recorded in `__PUPPET_CLIENT_REMOTE_LOADER__` (`network`, `manifest`, `incompatible-loader`, `incompatible-runtime`, `integrity`, `execution`, `initialisation`). No partial or mixed-commit release is executed. A page reload retries the latest release.
- Loader changes (`../Puppet-Client-DEV.user.js`) are rare: ordinary features and control-bundle changes need no loader edit or version bump. See [../Documentation/RELEASE-PROCEDURE.md](../Documentation/RELEASE-PROCEDURE.md).

## 4. Bundle model (source of truth: `../scripts/build-config.js`)

| Bundle | Allocation | Role |
|---|---|---|
| `bootstrap` | required | `Core/Vendor-Mod-SDK.js` (vendored official Mod SDK) then `Core/Mod-SDK.js` (one `PuppetClient` registration). |
| `runtime-1` | required | Core systems: `Layers`, `Compatibility`, `Contracts`, `Health`, `Activity-Log`, `Control-State`, `Storage`, `Logo`, `Puppeteer-Core`, `Puppet-Core`, `Transport`, `Bond-Engine`. |
| `runtime-2` | required | `Session`, UI workspaces, feature composers, control catalogue, shared models, Puppet executors, Perception, Puppet Size and Tarot Cards (shared engine, overlay, executor) subsystems. |
| `branding` | optional | `Core/Branding.js`; loaded once when the full panel first opens. |
| `control-<id>` (18) | optional | One lazy control workspace each (`Features/Controls/<Name>.js`); `control-position-controller` also includes `Features/Position-Icons.js`. |

- Module order inside each bundle is fixed in `../scripts/build-config.js`. `Tests/Build.test.js` rejects drift between build config, manifest, loader rules and catalogue metadata.
- `../dist/*` and `../dist/manifest.json` are generated. Never hand-edit them. `npm run build:bundles` minifies with esbuild, validates config, rejects stale extra `dist/` files, copies the exact logo asset, and writes bundles + deterministic manifest atomically. `buildId` is the first 16 hex characters of SHA-256 over ordered `path:sha256` lines.
- `../.gitattributes` marks `dist/** -text` so generated files stay LF on Windows.

## 5. Mod SDK and hook ownership

- `Core/Vendor-Mod-SDK.js` vendors the official Mod SDK. `Core/Mod-SDK.js` registers exactly one identity named `PuppetClient` (identity version separate from the app version; current value in [CURRENT-STATE.md](CURRENT-STATE.md)), exposes a frozen `api`, and refuses a duplicate registration.
- Features reuse `window.PuppetClientModSDK.api`. `Core/Compatibility.js` provides `registerHook(owner, functionName, priority, handler)`: de-duplicated by owner/function, wraps callback errors so `next(args)` still chains, returns `{ installed, reused, dispose }`. Caveat: the Compat wrapper can call `next(args)` again after a post-`next` throw, so `Core/Session.js` uses the direct frozen SDK API for its single `ChatRoomCharacterUpdate` hook; do not "fix" Session to use Compat.
- `Core/Session.js` owns the only direct `ChatRoomCharacterUpdate` SDK hook (priority 0, 30 ms debounce, remover on stop; fallback polling without overwriting game functions). `Core/Transport.js` hooks room chat and account beeps through Compat. Feature executors install hooks only while active and remove them on disable/cleanup.
- `Core/Health.js` reports versions, SDK registration, contracts, capabilities, storage/migration, hooks, transport counters and feature states without account data.

## 6. Cores, UI and layers

- `Core/Puppeteer-Core.js`: Puppeteer role panel, Dashboard, target selection, remembered selection, `selectParticipantAndOpen`, design tokens (`pc-*` classes, `--pc-*` tokens), shared CSS (scoped), feature registry, `openFeature`, control-setting and command APIs, mini attach/detach hooks.
- `Core/Puppet-Core.js`: Puppet-side command registry, request/response handling, response cache/idempotency, presence providers, authorization hook (`authorizePuppeteer` provided by Session), control apply/persist/ack/rollback and control epoch invalidation.
- UI workspaces (`UI/*.js`, all in runtime-2): left nav order Dashboard, Tethering, Control, Active, Logs. `UI/Tethering-Panel.js` (Safety, requests, Puppets, popups); `UI/Control-Panel.js` (searchable catalogue; loads lazy control bundle on open/hover; `getLibrary`/`setLibrary`); `UI/Active-Panel.js` (active-only rows with quick OFF and shortcut); `UI/Logs-Panel.js` (read-only per-pair activity).
- `Features/Mini-Controls-*.js` (runtime-2): shared state bus, drag controller, compact window UI and manager for pinned mini controls. Minis are event-driven and use existing control commands.
- `Core/Layers.js` is the single stacking source: `GAME` 0 < `DISTORTION` 2147482800 < `TUNNEL_VISION` 2147482950 < `BLINDNESS` 2147483000 < `WORDS` 2147483100 < `WATERMARK` 2147483200 < `TEXT_PULSES` 2147483250 < `PANEL` 2147483300 < `MINI_WINDOWS` 2147483330 < `TEXT_OVERLAY` 2147483360 < `POPUP` 2147483400 < `TYPE_OVERLAY` 2147483600 < `ERROR_BADGE` 2147483647. Tarot Cards uses `POPUP` for the independent Puppet card overlay and `TEXT_OVERLAY` for its compact active/terminal status chip.

## 7. Feature modules, composers and lifecycle

- Catalogue IDs and metadata live in `Core/Control-Catalogue.js` (frozen; loaded before `UI/Control-Panel.js`) so the Control workspace renders before any control bundle loads. Each control workspace registers its mount and mini definition with `UI/Control-Panel.js` when its lazy bundle runs.
- Puppet executors register with `window.PuppetClientPuppetFeatures.registerModule({ id, dependencies?, register(puppet) })`. `Core/Puppet-Features.js` installs in deterministic topological order; a missing, failed or circular dependency fails only dependent modules; cleanup runs in reverse order; failures are reported with a reason.
- Puppeteer/UI features register with `window.PuppetClientPuppeteerFeatures.registerModule({ id, register(puppeteer) })` (or `puppeteer.registerFeature` for tabs). Both composers isolate failures and report status through `PuppetClientCompat`.
- Each executor registers commands (`<control>.set/get/clear` or aliases), validates payloads strictly, persists through generic control context (`Puppet-Core` + `Core/Control-State.js` + `Core/Storage.js`), applies to the game, and returns cleanup from `register`. Shared models (pure validation/defaults/presets/planning) live in `Features/*-Shared.js` and are reused by control UI and executor.
- **Tarot Cards orchestrator:** `Features/Tarot-Cards-Shared.js` is the pure weighted generation/validation engine (nine supported controls, four difficulty profiles, tier weights, conflict rules, strict payload/baseline validation, applied-state comparison). `Features/Tarot-Cards-Overlay.js` mounts the independent viewport-aware Puppet selection overlay directly on the document body using `POPUP`; `computeLayout` selects equal-height `row`, `two-one` or `stack` layouts plus compact density from the visible viewport, cards scroll settings internally while the choice footer stays visible, and the overlay is driven only by validated offers. It removes its DOM, style, card listeners, document modal-focus capture listeners, optional active-only ResizeObserver and passive resize listeners, and timer on close. `Features/Executors/Tarot-Cards.js` registers `tarot-cards.set` (`offer`/`end`) and `tarot-cards.clear`, validates offers including same-session replays, applies the chosen card's controls in `CONTROL_ORDER` through `Puppet-Core.applyControlLocally`, re-checks authorization after application, starts the card deadline only after successful persistence, persists authoritative active/terminal payloads and presence, and runs a single deadline timer plus 1 s ticker only while active. `Core/Puppet-Core.js` exposes `getControlInfo` and `applyControlLocally` (persisted revision/history, relation/epoch checks, rollback) and restores `tarot-cards` records after the individual controls they own. `Features/Controls/Tarot-Cards.js` is the lazy, session-first Puppeteer workspace and pinned mini (`SEND TAROT CARDS`, config summary/disclosure, countdown, adjusted markers, `END TAROT CARD`). `Core/Control-State.js`, `Features/Active-Model.js` and `Features/Active-Actions.js` treat live offer/active phases as active and end sessions through `tarot-cards.set {phase:"end", sessionId}` or `tarot-cards.clear`. See [../Documentation/TAROT-CARDS.md](../Documentation/TAROT-CARDS.md).
- Feature-specific modules and dependencies are mapped in [FEATURE-MAP.md](FEATURE-MAP.md) and [DEPENDENCY-MAP.md](DEPENDENCY-MAP.md).

## 8. State, storage and persistence

- Canonical store: `Player.ExtensionSettings.PuppetClient` via `ServerPlayerExtensionSettingsSync`; schema version `3` (`Core/Storage.js`). No authoritative state in `localStorage`.
- Migrations are additive and repeat-safe from schema 1/2; unknown fields are preserved; a newer unsupported schema is rejected untouched; failed/corrupted writes restore the previous data. Writes are verified by read-back with 3 attempts and rollback.
- Stored sections include relationship graph/peers, permissions and block lists, controls/controlRequests/controlHistory, control libraries, bounded activity log (80/tether, 240 total), `miniWindows` pin/position map (±100000 clamp), durable journal (bounded; hard cap 400; acknowledged-ID memory), `lastControlledPeer`, panel positions and settings.
- Presentation preferences (`setControlSettings`, `setPanelPositions`) are coalesced by a 250 ms bounded timer; critical writes stay immediate. Pending preference writes merge into critical writes and fail/roll back consistently.

## 9. Communication, protocol and session

- `Core/Transport.js`: `PUPPET/1` message version `1`; hidden room messages (`Content: "PuppetClient"`) and account beeps (`PuppetClient` namespace). Inbound sender identity comes only from the game envelope (`ChatRoomMessage.Sender` / `ServerAccountBeep.MemberNumber`); packet-body sender claims are deleted. Unsupported protocol/version and malformed packets are counted and dropped, never reinterpreted.
- Routing: `sendTargeted` uses a hidden room message when the target is in the room, falls back to account beep. Packets carry route-independent `messageId`, `sentAt`, and Session adds `to`. Duplicate cache is bounded (512 entries / 120 s), except transaction-idempotent handshakes and re-acked journaled events.
- `Core/Bond-Engine.js` is a pure relationship/consent/permission state machine (no DOM, network, timers, storage). It owns validation and authorization for tether, release, Safeword, Dom block, transfer/swap, control-restriction permission, Safeword-block permission, and relationship/permission revision and operation ID rules. Generic control-record revisions, requested/imposed records, clear tombstones and bounded history live in `Core/Control-State.js`, `Core/Puppet-Core.js` and `Core/Storage.js`, coordinated by `Core/Session.js`. `Core/Session.js` connects engine, storage, transport and UI: peer verification, consent transactions, journal retries with bounded backoff (4 s → 120 s), reconciliation, presence/snapshot, one owned `ChatRoomCharacterUpdate` hook, online/offline handling, cleanup on release/Safeword/Disconnect.
- Control path: Puppeteer UI sends validated command → Session journals/persists requested control → Transport → Puppet Session/`Puppet-Core` authorizes via active verified tether/engine → executor applies → generic control persistence with revision → response `ok` or structured error. Stale revisions, duplicate operation IDs and superseded responses are rejected/ignored; failed writes roll back.
- Per-account identity: `Core/Activity-Log.js` defines the shared observational activity log schema; `log-event` packets sync entries for the exact tether pair only. Logging never changes permissions or state.

## 10. Diagnostics and build integration

- `Core/Compatibility.js`: capability probes, `safeCall`, owned hooks, bounded DOM waits and feature states (`available`, `initialising`, `active`, `degraded`, `unsupported`, `failed`, `stopped`).
- `Core/Contracts.js`: required/optional interfaces for core modules; structured missing-member errors; never fake methods.
- `Core/Health.js`: `PuppetClientHealth.report()/format()`; essential failures set `ready:false`; optional feature failures degrade only that feature.
- `../scripts/build-config.js` is the single source for bundle allow-list, source order, manifest/loader/runtime-contract/protocol versions and asset mapping. `npm run build:bundles` rebuilds `dist/`; CI (`.github/workflows/bond-engine.yml`) rebuilds, checks `git diff --exit-code -- dist`, and runs `npm test`.

## 11. Lifecycle and cleanup rules

- Pre-login panel stays alive; account runtime attaches after game globals exist and detaches on logout, account switch, pagehide or error without throwing away saved data.
- Every feature registration returns cleanup (or `{ unmount }`) that removes hooks, commands, timers, listeners, observers, DOM nodes, styles and presence entries. Feature installers run cleanup in reverse order on stop/switch.
- Timers and observers in executors are installed only while the feature is active (or the workspace is mounted) and paused/removed on hidden document, disable, clear, release or unmount. Tarot Cards installs an offer timer only while awaiting selection, an exact deadline timeout + 1 s countdown ticker + `visibilitychange` check only while a card is active, and one 1 s countdown ticker only while the active workspace is mounted; the open overlay uses at most one ResizeObserver on its root (or a passive window resize fallback) plus an optional passive `visualViewport` resize listener. Modal focus is contained with document-level keydown/focusin/mousedown capture listeners while the overlay is open (no `inert` mutation of the game DOM). Every timer, listener, observer, overlay node and style is removed on end, expiry, reset, close or cleanup.
- `Core/Session.js` owns the room hook lifecycle and timer maintenance; `Core/Storage.js` owns storage lifecycle (coalescing flush on hide/pagehide, destroy on detach).

## 12. Verification boundary

All automated coverage uses Node (`node:test`, `node:vm`) with mocked game/DOM/SDK/network environments. Real Bondage Club rendering, live room/beep delivery, ExtensionSettings server sync, BCX/BC+ coexistence and real two-account flows are **NOT TESTED** unless explicitly observed in the live game. Never report a live behaviour as verified from a build or unit test alone.
