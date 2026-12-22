# File inventory

## Installer and generated delivery

- `Puppet-Client-DEV.user.js` — Development userscript loader v0.23.0 (`Puppet Client DEV`, `@version` 0.28.0), loads only from `https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/`. Resolves the `main` commit with a cache-busted ref lookup, reuses cached validated manifests for unchanged commits, validates manifest v2 (three fixed required startup bundles first, safe optional branding/control paths, required branding bundle, one PNG asset, sizes, SHA-256) and derives the optional bundle list and control-id map from the validated manifest, caches verified bundles/assets by content hash, verifies cached content again before use, provides `PuppetClientRuntime` on-demand branding/control loading, retries bounded network failures and embeds the shared account runtime.
- `Puppet-Client.user.js` — Stable loader mirror kept untouched by DEV work (loader 0.18.0, Stable repository target).
- `dist/manifest.json` — generated manifest v2: manifest version, channel, application version, build ID, minimum loader version (0.22.0), runtime contract, protocol version, 19 ordered bundle entries and the `dist/puppetlogo.png` asset with bytes and SHA-256.
- `dist/Puppet-Client.bootstrap.js` — Mod SDK vendor and Puppet Client registration (minified).
- `dist/Puppet-Client.runtime-1.js`, `runtime-2.js` — required startup bundles (minified, generated; never hand edit).
- `dist/Puppet-Client.branding.js` — optional small branding bundle that installs the verified asset URL.
- `dist/Puppet-Client.control-*.js` — fourteen optional per-control workspace bundles, loaded on demand (includes `control-distortion`, `control-tunnel-vision`, `control-input-scrambler`, `control-chat-scrambler` and `control-text-pulses`).
- `dist/puppetlogo.png` — exact byte copy of the root branding PNG, hash-verified by the loader and cached.
- `scripts/build-config.js` — single authoritative bundle/module/order/version/asset configuration and build/manifest validation.
- `scripts/optimise.js` — esbuild minification wrapper used by the build.
- `scripts/build-bundles.js` — validates configuration, rejects stale files, minifies bundles, copies the exact logo asset, writes bundles and manifest atomically, regenerates all delivery output from source.

## Core

- `Core/Layers.js` — centralized overlay/menu/popup stacking priorities including repeating WATERMARK below the menu.
- `Core/Compatibility.js` — capability probes, safe calls, owned de-duplicated hooks with cleanup, bounded DOM waits and feature states.
- `Core/Contracts.js` — documented internal module contracts, instance validation and structured missing-member errors.
- `Core/Health.js` — privacy-safe startup/runtime health report, essential vs optional checks, concise non-spam summary.
- `Core/Logo.js` — small eager 96×96 real logo PNG data URI (10,146-byte PNG) generated from `puppetlogo.png`; loaded in `runtime-1` before `Puppeteer-Core` so the first minimised control renders the real logo immediately.
- `Core/Control-Catalogue.js` — frozen control metadata (id/title/description/keywords) loaded in `runtime-2` so the Control catalogue is available without loading any control implementation.
- `Core/Branding.js` — small deferred runtime that reads `PuppetClientBrandingAsset` (verified local blob/data URL exposed by the loader) and upgrades existing logo images; the PNG bytes live in `dist/puppetlogo.png`, not in JavaScript.
- `puppetlogo.png` — authoritative supplied Puppet Client logo PNG at the repository root; retained unchanged.
- `Core/Bond-Engine.js` — pure relationship state machine: immediate Yes, three-second Confirm/Transfer/Release gates, Safeword, Swap/Transfer Control, Allow/Block Tether Requests, Dom Client blocking and reconnect reconciliation; legacy Safemode/Forced Speech permission fields are stripped on hydration.
- `Core/Activity-Log.js` — shared DOM/SUB activity event schema, strict validation, readable descriptions, command labels and retention constants; observational only; removed Safemode/permission types are rejected and old entries pruned.
- `Core/Control-State.js` — shared versioned control records, command classification, relationship ownership checks and control status facade.
- `Core/Storage.js` — account-owned ExtensionSettings store (schema 3), additive migration from schema 1/2, unknown-field preservation, write verification/rollback, durable journal, bounded activity log, permissions/block lists, last-controlled peer and per-account control libraries; legacy Safemode/Forced Speech permission fields stripped safely.
- `Core/Transport.js` — versioned `PUPPET/1` room/account-beep transport, supported protocol/version policy, accepted/rejected/malformed counters and server-envelope sender identity.
- `Core/Session.js` — relationship protocol/session, peer verification, journal retry, remembered-peer reconciliation, Safeword propagation and automatic reconciliation; no Safemode expiry or permission actions.
- `Core/Mod-SDK.js`, `Core/Vendor-Mod-SDK.js` — one SDK registration and bundled SDK dependency.
- `Core/Puppeteer-Core.js`, `Core/Puppet-Core.js` — shared local runtime roles, panel, dashboard confirmation controls, remembered selection restoration, atomic `selectParticipantAndOpen`, shared design tokens and logo rendering.
- `Core/Puppeteer-Features.js`, `Core/Puppet-Features.js` — feature composers with error isolation, status reporting and cleanup.

## UI and features

- `UI/Tethering-Panel.js` — Tethering tab, Safety section containing only Safeword, Block/Disable Tether Requests in their intended locations, same-button countdowns, independent request popup and Open Control; no Safemode or Forced Speech permission UI.
- `UI/Control-Panel.js` — compact fixed Control top area (single title row, compact target row, search) above the independently scrollable searchable controls workspace; `getLibrary`/`setLibrary` keyed by control id.
- `UI/Logs-Panel.js` — read-only Logs tab with strict per-pair history isolation and live Session updates.
- `Features/Controls/` — fifteen control surfaces: Luck, Blindness (with Timed Blindness adjustments), Sedate, Speech Controls (neutral `word:replacementword` examples plus Chance/Every-N replacements), Distortion (7 effects/presets/live preview), Tunnel Vision (4 modes/shapes/live preview plus the Focus Blur vision style), Input Scrambler (one toggle + probability slider + preview, no manual mapping), Chat Scrambler (styles/intensity/presets/live original-versus-scrambled preview), Text Pulses (pool editor, scheduling, burst presets, appearance, pulse settings and previews), Text Overlay (multiple messages + Watermark), Orgasm Controller, Position Controller (five accurate upper options, four lower options, All Fours with cached stickman icons and Position Lock), Interface Control (Block Leaving, Block Wardrobe, Block Player Interaction with contextual Also Block Self), Type, Words.
- `Features/Executors/` — local effects and command handlers, including Interface Control (lazy leaving/wardrobe/interaction controllers, red in-game button tags, identity-based self detection and coordinator with rollback), Distortion (SVG canvas filter, cached noise, glitch/haze/colour/vignette layers) and Tunnel Vision (click-through radial-gradient mask, fixed/cursor/offset/dynamic modes, passive pointer tracking), plus Speech Controls enforcement on ordinary room chat and active-tether-authorised Forced Speech delivery, Timed Blindness adjustments/expiry, Orgasm Controller lock/forced/timer/permission workflow, and Position Controller compact independent arm/leg/All Fours application, Position Lock enforcement (six owned hooks including native Safeword release) and persistence rollback.
- `Features/Visual-Effects-Shared.js` — shared pure Distortion/Tunnel Vision schema, strict/lenient validation, presets, deterministic plans, SVG chromatic/warp filter, cached SVG noise, glitch/haze/colour/vignette and tunnel gradient/focus/smoothing/dynamic/breathing helpers (loaded in `runtime-2`).
- `Features/Visual-Effects-UI.js` — shared `.ve-*` styling and DOM builders (`createStyleNode`, `card`, `toggle`, `slider`, `segmented`, `select`, `details`, `button`, `previewStage`, `status`, `info`) loaded once in `runtime-2` for the visual and input-control workspaces, including Task 34 preview and section helpers.
- `Features/Input-Scrambler-Shared.js` — pure Task 34 Input Scrambler schema, defaults, strict/lenient validation, probability selection, case-preserving random replacement and preview helper (`runtime-2`).
- `Features/Chat-Scrambler-Shared.js` — pure Task 34 Chat Scrambler schema, defaults, validation, styles, presets, deterministic scrambling and preview helper shared by the workspace and executor (`runtime-2`).
- `Features/Text-Pulses-Shared.js` — pure Task 34 Text Pulses pool schema, defaults/examples, validation, entry selection, scheduling/burst presets, safe central placement, text/pulse plans and preview helpers (`runtime-2`).
- `Features/Speech-Rules.js` — shared pure Speech Controls rules, validation, chance/every-N replacement selection and forced-speech validation.
- `Features/Text-Overlay-Shared.js` — shared multi-instance overlay/watermark schema, validation, coordinates and complete inline style/positioning model (`position:absolute`, percentage anchors, anchor transform, `width:max-content`, `box-sizing:border-box`) plus SVG watermark helper shared by preview and renderer.
- `Features/Blindness-Timer.js` — shared Timed Blindness validation, presets, adjustment bounds, countdown formatting and timer IDs.
- `Features/Orgasm-Controller-Shared.js` — shared Orgasm Controller config/payload validation, request IDs and countdown formatting.
- `Features/Orgasm-Request-Popup.js` — independent Puppeteer popup for `Puppet Asks Puppeteer` approval requests.
- `Features/Interface-Control-Shared.js` — frozen shared Interface Control schema (`blockLeaving`, `blockWardrobe`, `blockPlayerInteraction`, `blockSelf`), defaults, lenient/strict validation, clone and active/enabled predicate helpers (`runtime-2`).
- `Features/Interface-Control-Marker.js` — shared blocked-button marker helper (`PuppetClientInterfaceMarker.create`) used by Leaving and Wardrobe for one owned scoped style node and the `data-pc-interface-blocked` button tag, with fast-path sync and full release (`runtime-2`).
- `Features/Executors/Interface-Control-Leaving.js`, `Interface-Control-Wardrobe.js`, `Interface-Control-Interaction.js`, `Interface-Control.js` — lazy Interface Control controllers (hooks installed only while active, owned red-button style/tag cleanup, Also Block Self evaluated per call) and the `interface-control.set/clear/get` coordinator (`runtime-2`).
- `Features/Position-Controller-Shared.js` — shared category-accurate Position model: five active `BodyUpper` poses (`BaseUpper`, `Yoked`, `OverTheHead`, `BackBoxTie`, `BackCuffs`), four menu `BodyLower` poses (`BaseLower`, `LegsClosed`, `Kneel`, `KneelingSpread`), `AllFours` (`BodyFull`) Full Pose override, strict canonical `{upperPose,lowerPose,fullPose,lockEnabled,lastUpperPose,lastLowerPose}` validation, `PoseFemale3DCG` catalogue validation, `BackElbowTouch`/legacy `positionId`/old compact migration (`BackElbowTouch` and `elbows` → `BackBoxTie`), and authoritative mapping helpers.
- `Features/Position-Transition.js` — pure transition planner (runtime-2, after Shared and before the executor) for ordered native `PoseSetActive` calls, restore/reset and fresh sync payloads; no DOM/network/timers.
- `Features/Position-Icons.js` — cached lightweight SVG stickman illustrations for the five upper poses, four lower poses and All Fours; loaded at the start of the lazy position-control bundle, no external assets or DOM use.
- `Tests/PositionAllFours.test.js`, `Tests/PositionIcons.test.js`, `Tests/PositionTransition.test.js` — focused regression suites for All Fours availability/transitions, icon geometry/cache and planner semantics.
- `Tests/InterfaceControl.test.js`, `Tests/InterfaceControlUI.test.js`, `Tests/InterfaceLeaving.test.js`, `Tests/InterfaceWardrobe.test.js`, `Tests/InterfaceInteraction.test.js`, `Tests/InterfacePerformance.test.js` — Interface Control schema/coordinator, workspace UI, hook blocking/red tags, self identity/Also Block Self, lazy lifecycle/performance and Control-State/Puppet-Core/Activity-Log wiring coverage.
- `Documentation/INTERFACE-CONTROL.md` — Interface Control architecture, command/payload contract, hook map, cleanup, performance, limitations and verification boundary.
- `Documentation/BC-POSE-RESEARCH.md` — read-only official Bondage Club source research (commit `457b731`) covering pose availability, All Fours, transitions, sync, lock hooks and artwork.
- `Features/Controls/assets/` — Blindness preview images (not bundled).

## Build, tests and documentation

- `package.json` — package metadata (0.28.0), build and test commands (60 test files, 609 tests).
- `Tests/Loader.test.js` — loader contract, manifest/bundle integrity, mocked-browser startup, auto-update and adversarial failure tests.
- `Tests/Build.test.js` — loader/build-config drift, invalid build definitions and manifest validation.
- `Tests/Compatibility.test.js` — capability probes, safe calls, hook lifecycle/error isolation, feature states, DOM waits and transport integration.
- `Tests/Contracts.test.js` — module/instance contract failures and documented coverage.
- `Tests/Migration.test.js` — schema 1/2 preservation, unknown fields, newer schema rejection, failed/corrupt writes and malformed records.
- `Tests/Protocol.test.js` — old/new `PUPPET/1` compatibility, unsupported protocol/version, malformed packets, sender spoofing and limits.
- `Tests/Health.test.js` — pre-login/account health, essential/optional failures and non-spam logging.
- `Tests/FeatureRegression.test.js` — feature/test existence, fail-soft loading, isolated dependency failures and control registration.
- `Tests/Bond-Engine.test.js`, `Tests/Connectivity.test.js`, `Tests/Persistence.test.js`, `Tests/Session-Reconcile.test.js`, `Tests/UI.test.js`, `Tests/Core-DomBlock.test.js`, `Tests/ActivityLog.test.js`, `Tests/Logs-UI.test.js`, `Tests/Layers.test.js`, `Tests/TextOverlay.test.js`, `Tests/VisualEffects.test.js`, `Tests/InputScrambler.test.js`, `Tests/ChatScrambler.test.js`, `Tests/TextPulses.test.js`, `Tests/InteractionUI.test.js`, `Tests/InteractionCore.test.js`, `Tests/ControlState.test.js`, `Tests/ControlPersistence.test.js`, `Tests/ControlSync.test.js`, `Tests/SpeakingEnforcement.test.js`, `Tests/SpeechRules.test.js`, `Tests/SpeechControls.test.js`, `Tests/TimedBlindness.test.js`, `Tests/Words.test.js`, `Tests/FeatureInstaller.test.js`, `Tests/OrgasmController.test.js`, `Tests/OrgasmUI.test.js`, `Tests/FeaturePolishIntegration.test.js`, `Tests/PositionController.test.js`, `Tests/PositionUI.test.js`, `Tests/PositionIntegration.test.js` and the remaining suites listed in `package.json` — feature, subsystem and cross-feature regression coverage (60 test files, 609 tests; `Tests/VisualEffects.test.js` covers Distortion/Tunnel Vision plus Focus Blur inside Tunnel Vision, the Task 34 interaction suites cover Input Scrambler, Chat Scrambler, Text Pulses, shared UI/catalogue and core layer/state/log wiring, and the Task 36 Interface Control suites cover Block Leaving, Block Wardrobe, Block Player Interaction, Also Block Self, UI, lifecycle and performance).
- `AI_STATE.txt` — compact source of truth for future agents.
- `README.md`, `Documentation/PROJECT_SPEC.md`, `Documentation/TETHERING_SPEC.md`, `Documentation/VIOLENTMONKEY_LOADERS.md` — install, loader, architecture and feature documentation.
- `Documentation/VISUAL-EFFECTS.md` — Task 32 architecture and Task 33 Focus Blur expansion: layer order, Distortion/Tunnel Vision schemas, Focus Blur configuration/plan/lifecycle, presets, shared plans, UI helper API and verification boundary.
- `Documentation/INTERACTION-CONTROLS.md` — Task 34 removal record, Input Scrambler, Chat Scrambler and Text Pulses schemas, commands, executor behaviour, DOM/input safety, previews, performance and verification limits.
- `Documentation/UPDATE-ARCHITECTURE.md` — ten compatibility boundaries, version concepts, failure taxonomy and recovery.
- `Documentation/COMPATIBILITY.md` — maintenance guide for modules, bundles, manifest, contracts, capabilities, migrations and protocol changes.
- `Documentation/FEATURE-DEPENDENCIES.md` — dependency map for every core/control feature.
- `Documentation/RELEASE-PROCEDURE.md` — verification, merge, published-file check and rollback procedure.
- `Documentation/AUDIT-BASELINE.md` — recorded pre-change baseline.
- `Documentation/LIVE-VERIFICATION.md` — exact live-game checks not performed and what must be tested.
- `Documentation/QA-REVIEW.md` — final sequential review findings and evidence.
- `Documentation/GUI-REDESIGN/` — before/after screenshots from an earlier local headless-Chrome harness (not live Bondage Club).
