# Compatibility and maintenance guide

Puppet Client is designed to detect, contain and diagnose compatibility failures. It does not guarantee that external changes can never break a feature.

## Version rules

| Version | Where it lives | When to change it |
|---|---|---|
| Loader version | DEV `0.23.0` — `LOADER_VERSION` in `Puppet-Client-DEV.user.js` (Stable `Puppet-Client.user.js` is untouched at loader `0.18.0`) | Only when the installed userscript needs new loader functionality or a security fix. Never for ordinary application releases or control-bundle changes. |
| Userscript `@version` | Header of `Puppet-Client-DEV.user.js` (DEV; Stable `Puppet-Client.user.js` untouched) | Together with `package.json` version so userscript managers offer an update. |
| Application version | `package.json` version → manifest `version` | Every published application release. Does not require a loader reinstall. |
| Manifest format | `MANIFEST_VERSION` in loader and `scripts/build-config.js` | Only when manifest fields change incompatibly; loader and builder must agree. |
| Runtime contract | `RUNTIME_CONTRACT_VERSION` in loader and build config | Only when module globals/contracts change incompatibly. |
| Protocol | `PUPPET/1`, message version `1` in `Transport`, `Puppet-Core`, `Puppeteer-Core`, `Session` | Only for an intentional wire change with a compatibility policy. Do not bump for an app release. |
| Storage schema | `VERSION` in `Core/Storage.js` | Only for an additive, tested account-data migration. |

The manifest's `minLoaderVersion` is the minimum loader that can consume the manifest. Existing installations at or above it load new builds automatically. An older loader shows a clear minimum-loader error; it never executes an incompatible release. For release 0.27.0 the minimum stays at `0.22.0`, because installed loader 0.22.0 can still consume the unchanged 18-bundle manifest. Do not raise it on ordinary application releases; raise it only when an older loader genuinely cannot consume the new manifest.

## Adding or changing a source module

1. Add/edit the file under `Core/`, `UI/` or `Features/`.
2. Add it to the correct bundle and position in `scripts/build-config.js` (`BUNDLES`). `ALLOWED_BUNDLES` and `OPTIONAL_BUNDLES` in the build definition list the bundle paths; control workspaces go in their own `CONTROL_BUNDLES` entry. The loader derives optional bundles and control ids from the validated manifest, so these lists are not hardcoded in the loader. Shared visual-effects/input modules (`Features/Visual-Effects-Shared.js`, `Features/Visual-Effects-UI.js`, `Features/Input-Scrambler-Shared.js`, `Features/Chat-Scrambler-Shared.js`, `Features/Text-Pulses-Shared.js`) live in `runtime-2`; each visual/interaction control bundle contains only its workspace.
3. Respect load order: `Layers`, `Compatibility`, `Contracts`, `Health`, `Activity-Log`, `Control-State`, `Storage`, `Logo`, `Puppeteer-Core`, `Puppet-Core`, `Transport`, `Bond-Engine`; runtime-2 adds Session, Tethering UI, Puppeteer features, `Control-Catalogue` (before Control-Panel), Control/Logs UI, Puppet features, Speech Rules, shared helpers and executors; `branding.js` holds only `Core/Branding.js`; each `control-*.js` holds one `Features/Controls/*.js` module.
4. If the module exposes a shared global API, add or update its contract in `Core/Contracts.js`.
5. Run `npm run build:bundles`, `npm test`, and check `git diff --exit-code -- dist`.
6. Never use one module twice in the same bundle; the builder rejects duplicates, missing modules, unsafe paths and stale `dist/` files.

## Adding a bundle

The loader hardcodes only the three required startup bundle paths and anchored safe patterns for optional bundles, so a compromised manifest cannot redirect execution to an arbitrary URL. Optional bundles must be `dist/Puppet-Client.branding.js` or `dist/Puppet-Client.control-<id>.js` where `<id>` matches `[a-z0-9][a-z0-9-]*`; the manifest must list the three required startup bundles first and in order and must include the branding bundle.

Adding or removing a control bundle is a build-definition change, not a loader change:

1. Add or edit the bundle and modules in `scripts/build-config.js` (`BUNDLES`, `ALLOWED_BUNDLES`, `OPTIONAL_BUNDLES`, `CONTROL_BUNDLES`).
2. Run `npm run build:bundles` to regenerate `dist/` and the manifest, then `npm test`.
3. Do not change `LOADER_VERSION` or `Puppet-Client-DEV.user.js` for an ordinary control-bundle addition. Loader 0.23.0 and later derives optional bundles and control ids from the validated manifest, so installed copies load the new control on demand without a userscript update.
4. `minLoaderVersion` stays `0.22.0` while the manifest bundle list is unchanged, because installed loader 0.22.0 can consume it. Loader 0.22.0 hardcodes the current 18 paths, so a later release that changes the bundle set may set `minLoaderVersion` to `0.23.0` so any not-yet-updated 0.22.0 installation gets a clear compatibility message; loader 0.23.0 and later still need no loader change.

A new required startup bundle, asset type or optional path pattern is a genuine loader capability change. Update the loader, `Tests/Build.test.js` and `Tests/Loader.test.js`, bump `LOADER_VERSION`, and raise `minLoaderVersion` in `scripts/build-config.js` only if older loaders genuinely cannot consume the new manifest. `npm test` fails if the build configuration, committed manifest and loader rules drift.

Prefer adding modules to an existing bundle unless a separate load boundary is truly required.

## Active workspace compatibility notes (Task 45)

- The native Active workspace adds four modules to the existing `runtime-2` bundle in one contiguous dependency-ordered block between `UI/Control-Panel.js` and `UI/Logs-Panel.js`: `Features/Active-Model.js`, `Features/Active-Actions.js`, `Features/Active-Sync.js`, then `UI/Active-Panel.js` (nav order Dashboard, Tethering, Control, Active, Logs). App version remains 0.31.0, loader 0.23.0 and `minLoaderVersion` 0.22.0 are unchanged, manifest v2 still lists 20 bundles, and no new optional bundle, manifest field, protocol packet, storage schema or dependency is introduced. Current Task 47 build `1ab35510fd30fcd9` (Task 46 removed the Task 45 Active nav pink-dot CSS with no JavaScript change; Task 47 changed Perception Presentation): runtime-2 614,618 bytes (+34,684 vs Task 44; −1,624 vs Task 46), runtime-1 240,165 bytes (+88 vs Task 44; the failed-record `readSettings` saved-state rule only), required startup 863,276 bytes (+34,772 vs Task 44), total bundles 1,312,143 bytes (+34,772 vs Task 44); all 16 lazy control bundles are unchanged (`control-perception` 12,151 bytes). Lives in required startup runtime-2 and runtime-1; no lazy bundle was added. Full `npm test` 817 pass / 0 fail across 87 files; Active tests are Node VM/mocked DOM only and live Bondage Club verification is **NOT TESTED**. See `Documentation/ACTIVE-WORKSPACE.md`.

## Perception compatibility notes (Task 42, refined by Tasks 43, 44 and 47)

- Perception adds lazy control bundle `control-perception` and ten `runtime-2` modules (`Features/Perception-Shared.js`, `Perception-Clothing.js`, `Perception-Restraint.js`, `Perception-Pose.js`, `Perception-Presentation.js`, `Perception-Buttons.js`, `Perception-Indicators.js`, `Perception-Audio.js`, `Perception-Chat.js`, `Features/Executors/Perception.js`). Loader 0.23.0 derives the optional control bundle from the validated manifest, so no loader edit or `minLoaderVersion` change was needed. The manifest lists 20 bundles; loader 0.23.0 remains current. Task 43 removed the obsolete Both option from shared state, workspace and mini while ignoring legacy `both` values in favour of saved individual preferences (app 0.31.0, historical build `7e9fccf114d3dd98`). Task 44 keeps the app version at 0.31.0 (build `180cc8e092a9777f`, 20 bundles; runtime-2 579,934 bytes (+10,658), lazy `control-perception` 12,151 bytes unchanged, required startup 828,504 bytes (+10,658), total bundles 1,277,371 bytes (+10,658); full suite 787 pass / 0 fail across 86 files) and adds `Indicators`/`Audio` to the existing runtime-2 list. Task 47 keeps app 0.31.0 (build `1ab35510fd30fcd9`, 20 bundles; runtime-2 614,618 bytes (−1,624 vs Task 46), lazy `control-perception` 12,151 bytes unchanged, required startup 863,276 bytes, total bundles 1,312,143 bytes; full suite 817 pass / 0 fail across 87 files); it adds a highest-priority `DrawArousalMeter` real-Player redirect for the shadow and removes the Task 44 Force-hide view hooks/options forcing so BCX visibility is respected.
- Mod SDK hooks are chained through `modApi.hookFunction` and each cleanup removes only Perception's own record. Either option active: `DrawCharacter` priority 10 (shadow substitution only while snapshots exist) and `DrawArousalMeter` priority `Number.MAX_SAFE_INTEGER` (only replaces the local shadow with the real `Player` before chaining; every other call passes through unchanged); active illusion with snapshots: `CharacterRefresh` priority 0. Option active: `ChatRoomLeave`/`ChatRoomSync` priority 0; either option active: `ChatRoomMenuButtonVisualState`/`ChatRoomTopMenuSync` priority 0. Restraint Perception active: `DrawStatus` priority 0 and `AudioPlaySoundForChatMessage`/`AudioPlaySoundEffect`/`AudioPlaySoundForAsset` priority 0. Existing hooks (including BCX/BC+ and Player-specific self-meter addon hooks) run according to priority after the redirect; for the puppet's meter they receive the real `Player` and lower-priority/original functions are always called through `next(args)`, except the audio suppression paths that intentionally return no result/false/true to mute only classified restraint audio. Draw/refresh wrappers substitute the shadow only for `Player` while snapshots exist; without a shadow the real Player draws normally. The highest-priority `DrawArousalMeter` hook passes the real `Player` instead of the shadow only when `args[0] === shadow` and Perception is active, so stock BC and chained addon/BCX/BC+ meter hooks run at the original call site with the real Player identity, live values and normal call order; no shadow meter is drawn, no meter/options are cloned or forced, and incoming arguments are not mutated. No `ChatRoomCharacterViewDraw`/`ChatRoomMapViewDrawGrid` meter hooks exist: BCX Force-hide levels 2/3 and the room eye toggle hide meters with Perception on exactly as with it off while level 1 keeps normal visibility. `DrawCharacter`'s latest options object and legacy positional signature pass through unchanged. Height/ratio fields are never lent from the live Player, so forced kneeling/all-fours/hogtie height modifiers cannot move the frozen-pose shadow down. Arousal/status fields (`ArousalSettings`, `ArousalZoom`, `AllowItem`, `ID`, `MemberNumber`, `Status`, `StatusTimer`) are lent only per shadow draw and restored in `finally`; BC's own `DrawArousalMeter` runs with the real `Player` and enforces privacy/permission rules; BCX `setting_arousal_meter` changes `Player.ArousalSettings` live, BCX `alt_secret_orgasms` (`C.ID === 0`) and BC+ SecretOrgasms hooks work as with Perception off, and the shadow still lends live arousal/status fields (`ArousalSettings`, `ArousalZoom`, `AllowItem`, `ID=0`, `MemberNumber`, `Status`, `StatusTimer`) only per shadow draw and restores them in `finally`. `Perception-Indicators` hides only `DrawStatus`'s `Struggle` status while Restraint Perception is active (Orgasm precedence and expired-status cleanup preserved). `Perception-Audio` suppresses only restraint Action audio targeting the puppet and the puppet's own restraint-asset struggle sounds; `AudioSettings`/volume/preferences are never modified. Blocked/Limited-button presentation changes only visual attributes/style and caches button refs/state so steady-state sync performs no DOM lookup; real `data-color`, BC/Interface Control disabled state and action checks still block actions, and slow-leave Cancel keeps its real image/tooltip. Hook behavior and BCX/BC+ surface are analysed in `Documentation/PERCEPTION-RESEARCH.md`; live BCX/BC+ coexistence is **NOT TESTED**.
- Chat filtering uses BC's `ChatRoomRegisterMessageHandler` at priority 320. BC has no unregister API, so Perception splices only its own exact handler object from `ChatRoomMessageHandlers` and leaves an inert inactive state check as fallback. Coexists with BC's own 300/310/500 handlers and other mods (including HypnosisAddon at 320); no server chat messages are deleted or changed. Restraint audio suppression is an independent layer on BC's `Scripts/Audio.js` funnels (`AudioPlaySoundForChatMessage` -> `AudioPlaySoundEffect` and `AudioPlaySoundForAsset` in `Struggle.js`): it uses BC metadata/content classification for remote Action messages targeting the puppet and unambiguous restraint sound names for unknown actions, returns `true` for the puppet's own restraint struggle asset so BC's fallback does not play another sound, and passes unrelated/other-character audio through (own-sent actions stay audible by design; priority-0 context covers addons that chain through next, but higher-priority chat hooks playing before/after next or direct audio outside BC funnels are not intercepted). BCX v1.1.26 has no audio playback hooks (static source inspection); arbitrary third-party addons that play audio outside BC's funnels are not intercepted; live audio output is **NOT TESTED**.
- Real `Player.Appearance`, `ActivePose`, `ActivePoseMapping`, `PoseMapping`, height fields, `Player.ArousalSettings`, statuses, restraints, `AudioSettings`/volume/preferences and server state are never modified by Perception; no `ServerSend`, `ChatRoomCharacterUpdate`, `ChatRoomCharacterItemUpdate`, `ServerPlayerAppearanceSync` or `PoseSetActive` calls are made by Perception. The private `PuppetClientPerceptionShadow` uses `CharacterLoadSimple` and is removed by exact identity on destroy. Indicator/audio hooks are removed immediately on disable/destroy and their audio context is cleared.
- Live Bondage Club, BCX/BC+ and browser verification of Perception remain **NOT TESTED** (audio output, arousal-meter/BCX Force-hide/secret-orgasm rules, the unidentified pink-meter addon, Struggle indicator and existing Task 42/43 checks); see `Documentation/PERCEPTION-RESEARCH.md` and `Documentation/LIVE-VERIFICATION.md` items 33, 35 and 36. Task 44 and Task 47 were checked against BC `latest/master` (`c2fb4dc7`, 2026-12-21), live BC R135 `Scripts/Drawing.js`, BCX v1.1.26 (`ca3ba9a4`, 2026-12-17) and (Task 47) BC+ `8360bae` source only; live BCX/BC+/pink-addon coexistence is **NOT TESTED**.

## Changing the manifest format

1. Update `MANIFEST_VERSION` in both the loader and `scripts/build-config.js`.
2. Update `validateManifest` in both places with strict checks for required, optional, unexpected and duplicate fields.
3. Decide whether old loaders must remain supported. If not, raise `minLoaderVersion` and provide a clear update message.
4. Add tests for valid, missing, unexpected, duplicate and incompatible manifests before merging.
5. Update `Documentation/UPDATE-ARCHITECTURE.md` and this guide.

## Maintaining module contracts

- Contract definitions are in `Core/Contracts.js`; the documentation table is in `Documentation/FEATURE-DEPENDENCIES.md`.
- A required method that is removed or renamed is a contract failure reported by `PuppetClientHealth.report()` with the module and missing member.
- When changing an internal API, update all consumers in the same stage, keep compatibility wrappers where an older caller must still work, and add a regression test.
- Never replace a missing method with a fake success. Fail closed or report degraded.
- `validateInstance("PuppetClientStorage", store)` checks the account-store instance.

## Game and Mod SDK compatibility

- Use `PuppetClientCompat.probe()` to inspect required and optional capabilities.
- Use `PuppetClientCompat.safeCall()` for checked calls to external functions.
- Use `PuppetClientCompat.registerHook(owner, functionName, priority, handler)` for SDK hooks. It rejects duplicate owner/function registrations, wraps callback failures so the game's `next(args)` still runs, and exposes `dispose()`.
- Use `PuppetClientCompat.waitForElement(selector, { timeoutMs })` for a bounded DOM wait; it starts one observer and disconnects on resolution or timeout.
- Feature modules use the composers, which catch install errors and record `active`, `failed` or `stopped`. Optional failures are degraded; essential startup failures make health not ready.
- Do not guess capabilities purely from a game version. Probe actual functions/objects.

## Storage migrations

- `Core/Storage.js` owns schema migration and account validation.
- Migrations must be additive, versioned, deterministic, idempotent and tested with realistic fixtures in `Tests/Migration.test.js`.
- Preserve unknown fields when the schema version is supported. Reject a newer schema without writing or resetting it.
- Before writing migrated data, validate the result. Keep the original record for rollback if synchronisation fails or read-back does not match.
- Never clear a whole account because one optional field is missing.

## Protocol changes

- `PUPPET/1` message version 1 is the current protocol. `Core/Transport.js` exposes `supportedProtocols`, `supportedVersions`, `isCompatible()` and accepted/rejected/malformed counters.
- Unsupported protocol names or message versions are ignored and counted; unknown commands are rejected, not treated as success.
- Sender identity always comes from the game envelope (`ChatRoomMessage.Sender` or `ServerAccountBeep.MemberNumber`); packet-body `from`/`sender` claims are removed.
- A future wire change must define compatibility ranges, negotiation or explicit rejection, update `Transport`, `Puppet-Core`, `Puppeteer-Core`, `Session`, and add old/new combination tests. Do not silently reinterpret an old packet as a new command. Authorization stays enforced from verified relationship state.

## Diagnostics

Call `PuppetClientHealth.report()` or `PuppetClientHealth.format()` in the browser console. The loader also exposes `window.__PUPPET_CLIENT_REMOTE_LOADER__` with `status`, `loaderVersion`, `version`/`activeVersion`, `buildId`, `commit`, `failureCategory` and `error`. The loader writes one concise `Puppet Client health:` summary; `logSummary()` avoids repeating an unchanged summary.

Failure categories: `network`, `manifest`, `incompatible-loader`, `incompatible-runtime`, `protocol`, `integrity`, `execution`, `initialisation`.

## Rollback

Puppet Client does not auto-rollback to an unverified cache. To roll back, use the release procedure in `Documentation/RELEASE-PROCEDURE.md`: revert the bad commit or publish a corrective build on `main`. Users pick it up on the next page load without reinstalling the userscript. Account data is never erased by a rollback.

## Task 38 blocking hooks and compatibility (0.30.0)

- Upstream Bondage Club (master source) and Bondage Club Extended (`Jomshir98/bondage-club-extended`, GPL-3.0) were inspected read-only to confirm real action pathways and hook names. No upstream code or assets were copied.
- **Interface Control:** Leaving owns `ChatRoomCanLeave`, `ChatRoomAttemptLeave`, `ChatRoomMenuPerformAction` and `ChatRoomTopMenuSync`; BC's slow-leave check uses `ChatRoomCanLeave`, Shift+Escape uses `ChatRoomAttemptLeave`, and `ChatRoomLeave` stays unhooked so kicks, Safeword relocation and BCX forced exits keep working. Wardrobe owns 11 hooks including `Player.CanChangeClothesOn`, `ChatRoomMenuPerformAction` (`Dress`), `ChatRoomOpenWardrobeScreen`, self-only `ChatRoomAppearanceLoadCharacter`/`CharacterAppearanceLoadCharacter`, alternative wardrobe loaders, `WardrobeRun` cleanup, self-only `CharacterAppearanceReady` commit cancellation and `ChatRoomTopMenuSync`. All blocking hooks run at priority 100 and call `next` while unblocked; BCX overlaps (for example its priority-6 `ChatRoomCanLeave` hook and wardrobe/Change Clothes guards) chain when unrestricted and see the restriction when blocked. Wardrobe cleanup calls `WardrobeExit` up to three bounded times so a preview overlay is dismissed and the screen leaves before closing a self `Appearance` editor returned to via `Wardrobe.returnScreen`. Total maximum is 20 hooks (4 Leaving + 11 Wardrobe + 5 Interaction).
- **Blocked marker compatibility:** the shared marker scopes CSS to `#buttonId[data-pc-interface-blocked="true"]` and uses only inset `box-shadow` with an opaque exact `#FFADF2` fill/ring plus the existing same-pink outer glow. The opaque inset fill visually covers the original button background to display exact `#FFADF2` rather than a faded blend, while the button's CSS `background`/`background-image` properties, shape, border, icon and text are not replaced; it does not use `filter`, does not invert icons and adds no animation/transition. Both Leaving and Wardrobe/Change Clothes use the identical pink.
- **Position Lock:** the new priority-100 `PoseSetActive` guard blocks named-pose calls targeting the locked Player, except Puppet-internal locked applies/reset/clear and Safeword release. A null/empty pose reset is allowed through so Bondage Club's own room/NPC resets (for example `ChatRoomMaidSentOutForDrinks` calling `PoseSetActive(Player, null)`) still run; `CharacterRefresh` reconciliation restores the locked pose while the lock remains active. Other characters pass through and server `ChatRoomSyncPose`/`PoseRefresh` updates are not hooked and remain reconciled by `CharacterRefresh`. BCX named shorthand commands and item/game scripts that directly set the locked Player's pose are blocked before execution by design; this is documented as a limitation for mods that expect to override a deliberate Position Lock.
- **Storage/loader:** `Core/Storage.js` adds optional `setControlSetting(featureId, participant, key, value)`; `Puppeteer-Core.writeSetting` prefers it when present and falls back to `getControlSettings`/`setControlSettings` so existing mocks and older stores still work. `Storage.destroy()` is optional at the loader call site (`accountStore?.destroy?.()`), flushes pending preferences and is idempotent, preserving logout/account-switch cleanup when a store does not implement it.
- **Attention Spotlight:** absent since Task 34; not restored in 0.30.0.
