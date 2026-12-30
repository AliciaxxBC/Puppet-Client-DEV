# Dependency Map — Ordering, Shared Primitives and Hooks

Purpose: show what depends on what before editing modules, bundles or hooks. Authority is `../scripts/build-config.js` (source order and bundles) plus the source files. If this map and source disagree, source wins; update this map.

Related: [ARCHITECTURE.md](ARCHITECTURE.md), [FEATURE-MAP.md](FEATURE-MAP.md), [COMPATIBILITY-MATRIX.md](COMPATIBILITY-MATRIX.md), [../Documentation/FEATURE-DEPENDENCIES.md](../Documentation/FEATURE-DEPENDENCIES.md).

## 1. Bundle and load-order constraints

All source modules are in `../scripts/build-config.js` `BUNDLES`. The build validates duplicates, unsafe paths and allow-list drift; `Tests/Build.test.js` checks manifest/config/loader/catalogue agreement.

| Load step | Required earlier modules | Why |
|---|---|---|
| `bootstrap` | — | `Core/Vendor-Mod-SDK.js` must define `bcModSdk` before `Core/Mod-SDK.js` registers `PuppetClient` once. |
| `runtime-1` | bootstrap | `Layers` before modules reading priorities; `Compatibility` before modules calling `registerHook` (Storage, Transport, Puppet-Core); `Contracts` before `Health`; `Storage`/`Puppet-Core`/`Puppeteer-Core`/`Transport`/`Bond-Engine` before `Session`; `Core/Logo.js` before `Core/Puppeteer-Core.js` (eager minimised-control logo). |
| `runtime-2` (shell/UI) | runtime-1 | `Core/Session.js`; `UI/Tethering-Panel.js`; `Puppeteer-Features`; `Control-Catalogue` before `UI/Control-Panel.js`; `Mini-Controls-Shared` → `Mini-Controls-Drag` → `Mini-Controls-UI` → `Mini-Controls` before `UI/Control-Panel.js`; `Active-Model` → `Active-Actions` → `Active-Sync` → `UI/Active-Panel.js`; `UI/Logs-Panel.js`; `Puppet-Features` before executors. |
| `runtime-2` (shared models) | `Puppet-Features` | `Speech-Rules` before the Speech-Controls executor; `Text-Overlay-Shared` before the Text-Overlay executor; `Blindness-Timer` before Blindness executor usage; `Visual-Effects-Shared` → `Visual-Effects-UI` → `Input/Chat/Text-Pulses` shared models → their executors; `Interface-Control-Shared` + `Interface-Control-Marker` before Interface executors; `Perception-*` in listed order (Shared → Clothing → Restraint → Pose → Presentation → Buttons → Indicators → Audio → Chat) before `Executors/Perception.js`; `Puppet-Size-Shared` → `Puppet-Size-Wardrobe` → `Puppet-Size-BC` → `Executors/Puppet-Size.js`; then `Tarot-Cards-Shared` → `Tarot-Cards-Overlay` → `Executors/Tarot-Cards.js` (appended after Puppet Size; overlay and executor read the shared model at load time). |
| `runtime-2` (Sedate/Speech/Words) | `Puppet-Features` | `Executors/Sedate.js` before `Executors/Speech-Controls.js` and `Executors/Words.js`: Sedate sets `window.PuppetClientSedateIntegration`, which Speech Controls (optional check) and Words (declared dependency) use at install time. |
| `branding` (optional) | runtime-1 | `Core/Branding.js` reads the loader-verified `PuppetClientBrandingAsset` and `Core/Logo.js` fallback. |
| `control-<id>` (optional, 18) | runtime-2 + loader | One workspace each in `Features/Controls/`; `control-position-controller` additionally bundles `Features/Position-Icons.js` before its workspace. The control registers its mount/mini with `UI/Control-Panel.js`; the workspace may use shared models already in runtime-2. `control-tarot-cards` bundles only `Features/Controls/Tarot-Cards.js` and relies on the runtime-2 Tarot shared/overlay/executor modules. |

Rule: never move a module across bundles or change order without editing `../scripts/build-config.js`, running `npm run build:bundles`, and running `Tests/Build.test.js` / the relevant feature tests. Ordinary new or renamed control bundles need no loader change (the DEV loader derives optional bundles and control ids from the validated manifest).

## 2. Runtime module dependencies

| Module | Depends on | Notes |
|---|---|---|
| `Features/Executors/Words.js` | `sedate` module (declared `dependencies: ["sedate"]`) | `Puppet-Features` installs Sedate first; if Sedate fails, Words fails with a reason and is not installed. |
| `Features/Executors/Speech-Controls.js` | `Features/Speech-Rules.js`, `PuppetClientSedateIntegration` (optional communication-block check), Mod SDK `ChatRoomSendChat`, `ServerSend` | Rules apply to ordinary room chat only; Forced Speech uses active tether authority. Speech Presets are pure functions in `Features/Speech-Rules.js` (seven dedicated linguistic translators with shared protected-token tokenizer, static compiled dictionaries, shared `isOrdinarySpeechChat` exclusion used by the executor and preview, and same-engine preview) applied after replacements and existing checks; no extra module or bundle. |
| `Features/Executors/Blindness.js` | `Features/Blindness-Timer.js`, `Core/Control-State.js`, Storage/Control context | Timer is Puppet-authoritative; expiry tombstones advance control revision. |
| `Features/Executors/Distortion.js`, `Tunnel-Vision.js` | `Features/Visual-Effects-Shared.js`, `Core/Layers.js` | Shared plans produce the exact preview/executor settings. |
| `Features/Executors/Input-Scrambler.js`, `Chat-Scrambler.js`, `Text-Pulses.js` | Their `Features/*-Shared.js`, `Core/Layers.js` (Text Pulses) | Local effects only; no per-event network traffic. |
| `Features/Executors/Interface-Control*.js` | `Features/Interface-Control-Shared.js`, `Interface-Control-Marker.js`, Mod SDK hooks | `Interface-Control.js` coordinates Leaving/Wardrobe/Interaction sub-controllers and removes all hooks when no restriction is active. |
| `Features/Executors/Orgasm-Controller.js` | `Features/Orgasm-Controller-Shared.js`, `Core/Control-State.js`, BC arousal/orgasm APIs via Mod SDK hooks | Permission popups use `Features/Orgasm-Request-Popup.js`. |
| `Features/Executors/Position-Controller.js` | `Features/Position-Controller-Shared.js`, `Features/Position-Transition.js`, BC pose APIs | `Features/Position-Icons.js` is UI-only in the lazily loaded control bundle. |
| `Features/Executors/Perception.js` (+ 9 `Perception-*` helpers) | `Features/Perception-Shared.js` and sibling helpers, Mod SDK hooks | Local-only shadow presentation; real `Player` never changed. |
| `Features/Executors/Puppet-Size.js` | `Features/Puppet-Size-Shared.js`, `Puppet-Size-Wardrobe.js`, `Puppet-Size-BC.js` | Shared Echo group `额外身高_Luzi` is the only height source; 24-item table in Shared; receiver hooks from runtime-2 load are adopted, not duplicated. |
| `Features/Executors/Text-Overlay.js` | `Features/Text-Overlay-Shared.js` | Owns overlay and watermark commands/state; watermark has its own feature key. |
| `Features/Executors/Tarot-Cards.js` | `Features/Tarot-Cards-Shared.js`, `Features/Tarot-Cards-Overlay.js`, `Core/Puppet-Core.js` (`getControlInfo`, `applyControlLocally`), `Core/Control-State.js`, `Core/Storage.js`, and the registered executors of the nine supported controls | Orchestrator only: applies/restores existing controls locally through their real handlers (no duplicated control logic, no game hooks), persists authoritative active/terminal records, emits compact `tarotCards` presence, and mounts/owns the independent overlay. Missing executor support fails closed at offer/selection time; it declares no static composer dependencies. |
| `Features/Mini-Controls.js` | `Mini-Controls-Shared.js`, `Mini-Controls-Drag.js`, `Mini-Controls-UI.js`, `UI/Control-Panel.js`, `Core/Storage.js`, `Core/Layers.js` | Registers minis from control bundles and lazy-loads them on pin restore; uses `miniWindows` storage map. |
| `UI/Active-Panel.js` + `Features/Active-*.js` | `Core/Control-Catalogue.js`, `PuppetClientPuppeteer` APIs, `PuppetClientMiniShared`, `PuppetClientMiniControls` | Active state is derived from existing records/settings/metadata; no new storage or protocol. |
| All controls | `Core/Control-State.js`, `Core/Storage.js`, `Core/Puppet-Core.js` / `Core/Puppeteer-Core.js`, `Core/Session.js`, `Core/Transport.js` | Commands use generic control revisions, operation IDs, requested/imposed control records, journal and presence; do not add a second storage/state path. |
| `Core/Session.js` | `Core/Storage.js`, `Core/Transport.js`, `Core/Bond-Engine.js`, `Core/Activity-Log.js`, `Core/Compatibility.js`, `Core/Puppet-Core.js` | One owned `ChatRoomCharacterUpdate` Mod SDK hook (priority 0, 30 ms debounce). |
| `Core/Transport.js` | `Core/Compatibility.js`, `Core/Mod-SDK.js` | Owned room/beep hooks; envelope sender only; `PUPPET/1`. |

## 3. Shared primitives (reuse, do not duplicate)

- `Core/Layers.js` — all stacking priorities (`GAME`, `DISTORTION`, `TUNNEL_VISION`, `BLINDNESS`, `WORDS`, `WATERMARK`, `TEXT_PULSES`, `PANEL`, `MINI_WINDOWS`, `TEXT_OVERLAY`, `POPUP`, `TYPE_OVERLAY`, `ERROR_BADGE`).
- `Core/Compatibility.js` — capability probes, safe calls, owned hooks, bounded DOM waits, feature states.
- `Core/Contracts.js` — module interface validation; `Core/Health.js` — diagnostics.
- `Core/Control-State.js` — canonical control IDs/aliases, command classification, validated record/status facade; `Core/Storage.js` — only canonical persistence path.
- `Core/Activity-Log.js` — one observational activity schema; `Core/Session.js` — the only cross-account session/orchestration layer.
- `Core/Puppeteer-Core.js` — shared design tokens/classes and Puppeteer APIs; `UI/Control-Panel.js` — workspace mounting/library/minis.
- `Features/Mini-Controls-Shared.js` — one event bus between full workspaces, minis, Active and control state.
- `Features/Visual-Effects-UI.js` — shared `.ve-*` builders/styles for Distortion and Tunnel Vision.
- `Features/Text-Overlay-Shared.js`, `Features/Speech-Rules.js`, `Features/Blindness-Timer.js`, `Features/Position-Transition.js`, `Features/Tarot-Cards-Shared.js` — pure shared logic; never copy rules into UI or executor. `Features/Tarot-Cards-Overlay.js` is the independent viewport-aware visual layer for Puppet card selection, using `POPUP`, its own scoped style/cleanup, one optional active-only ResizeObserver on its root, passive window/`visualViewport` resize fallback listeners and document keydown/focusin/mousedown capture listeners for modal focus containment, all removed on close.

## 4. Hook ownership and verified priorities

All hooks go through `window.PuppetClientModSDK.api.hookFunction` (preferred via `Core/Compatibility.js` or the module's owned wrapper) and must be removed on cleanup. Do not overwrite game functions directly. BCX/BC+ overlaps are handled by chaining `next(args)`; Interface Control uses priority 100 so BCX hooks still chain while unblocked.

| Owner | Hook(s) | Priority | Lifecycle |
|---|---|---|---|
| `Core/Session.js` | `ChatRoomCharacterUpdate` | 0 | Installed on session start; removed on stop; 30 ms debounce; fallback polling if unavailable. |
| `Core/Transport.js` | room/beep hooks via Compat | owned wrapper | Installed on transport start; removed on stop; `reinstall()` supported. |
| `Features/Executors/Sedate.js` | chat/menu hooks (`InterfaceTextGet`, `DrawGetImage`, `DialogMenuButtonBuild`, `ChatRoomSendChat`, etc.) | 0 for menu build/click; 100 for text/image/chat/beep gates | Installed while Sedate config active; all removers run on cleanup. |
| `Features/Executors/Interface-Control-*.js` | Leaving/Wardrobe/Interaction BC hooks | 100 (some menu-sync at 0) | Installed only for active restrictions; removed on disable/clear/untether/destroy; zero idle hooks. |
| `Features/Executors/Position-Controller.js` | `PoseSetActive` guard and pose APIs | 100 | Installed only while locked/active; removed on cleanup. |
| `Features/Executors/Orgasm-Controller.js` | `ActivityOrgasmPrepare` / `ActivityOrgasmStart` | 100 | Installed only with lock active; inert/removed otherwise. |
| `Features/Executors/Speech-Controls.js` | `ChatRoomSendChat` | 100 | Installed while Speech Controls active; removed on cleanup. |
| `Features/Perception-*.js` | `DrawCharacter` 10; `CharacterRefresh` 0; `DrawArousalMeter` `Number.MAX_SAFE_INTEGER`; `ChatRoomRegisterMessageHandler` 320; audio/buttons/indicators 0; leave/sync hooks while active | mixed | Lazy per active option/snapshot; all removers tracked and removed on disable/cleanup. |
| `Features/Puppet-Size-Wardrobe.js` | `AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild` | 1000 | Installed at runtime-2 module load (pre-login) and re-installed if absent; adopted by the controller; removed on destroy; assets stay registered. |
| `Features/Puppet-Size-BC.js` | `CharacterAppearanceGetCurrentValue` (lookup), `CharacterAppearanceSetHeightModifiers`, `CharacterLoadCanvas` (observer) | 1000 / 1000 / 900 | Lookup + height installed at runtime-2 module load (pre-login); observer installed by controller compose; adopted without duplicates; all removed on destroy; re-arm performs one quiet local refresh if a recognised height item is worn; no timers/polling. |
| `Features/Executors/Tarot-Cards.js` | None directly; delegates to existing control executors and their hooks | — | Offer timer only while awaiting selection; deadline timeout + 1 s ticker + `visibilitychange` only while active; all removed on end/expiry/reset/cleanup. Overlay owns its card click listeners, document focus-containment capture listeners, optional ResizeObserver and resize listeners only while open and removes them on close. |

(Confirm exact function names/priorities in the owning source before changing them; this table is an orientation aid, not a substitute.)

## 5. Verification commands

```bash
node scripts/check-ai-infra.js            # AI/skills/docs drift check
node --test Tests/Build.test.js           # config/manifest/loader/catalogue agreement
node --test Tests/FeatureInstaller.test.js
node --test Tests/Layers.test.js
node --test Tests/TarotCards.test.js Tests/TarotCardsBalance.test.js Tests/TarotCardsCore.test.js Tests/TarotCardsLifecycle.test.js Tests/TarotCardsLifecycleRefinement.test.js Tests/TarotCardsUI.test.js Tests/TarotCardsWorkspaceUX.test.js Tests/TarotCardsResponsive.test.js Tests/TarotCardsPerformance.test.js Tests/TarotCardsControls.test.js Tests/TarotCardsControlIntegration.test.js
npm run build:bundles                     # after source/order edits
git diff --exit-code -- dist              # generated output must match source
```

When changing a feature, also run its focused tests plus `ControlPersistence`, `ControlSync`, `FeatureRegression` and `Layers` where relevant. Live Bondage Club behaviour remains **NOT TESTED**.
