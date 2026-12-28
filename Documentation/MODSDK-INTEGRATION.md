# ModSDK integration reference

Permanent technical reference for how Puppet Client DEV uses the official Bondage Club Mod SDK. Verified from current source on 2026-12-26 during Task 49 and extended in Task 54/55 (app `0.37.0`, build `bac66434eaeecf02`). **Live Bondage Club, BCX and BC+ verification is NOT TESTED**; all automated checks use Node VM/simulated environments.

Related references: [Architecture mind map](../mindmap.md) · [README](../README.md) · [Compatibility guide](COMPATIBILITY.md) · [AI state](../AI_STATE.txt) · [Progress](../PROGRESS.md).

## Contents

- [1. SDK version and vendoring](#1-sdk-version-and-vendoring)
- [2. Bootstrap, load order and registration](#2-bootstrap-load-order-and-registration)
- [3. Verified SDK v1.2.0 hook semantics](#3-verified-sdk-v120-hook-semantics)
- [4. Session `ChatRoomCharacterUpdate` migration (BCX root cause)](#4-session-chatroomcharacterupdate-migration-bcx-root-cause)
- [5. Complete hook inventory](#5-complete-hook-inventory)
- [6. Non-hook and documented exception notes](#6-non-hook-and-documented-exception-notes)
- [7. BCX and BC+ compatibility](#7-bcx-and-bc-compatibility)
- [8. Automated coverage, commands and performance](#8-automated-coverage-commands-and-performance)
- [9. Checklist for future hooks](#9-checklist-for-future-hooks)

## 1. SDK version and vendoring

| Item | Verified value |
|---|---|
| Official repository | `https://github.com/Jomshir98/bondage-club-mod-sdk` |
| Pinned release | **v1.2.0** (`bcModSdk.version === "1.2.0"`, `apiVersion === 1`) |
| Vendored source | [`Core/Vendor-Mod-SDK.js`](../Core/Vendor-Mod-SDK.js) |
| Official release code | 7,335 bytes, SHA-256 `0bd7668ac81a58218aceb723ff72ff7e73b8e31cf0a8ca320d6a7005a576ed88` |
| Vendored file | Same release code wrapped by Puppet Client header/footer comments; whole-file hash differs only because of that wrapper |
| Distribution | Bundled once in [`dist/Puppet-Client.bootstrap.js`](../dist/Puppet-Client.bootstrap.js); bootstrap is 8,493 bytes |
| Network/CDN | None. No runtime CDN download, no duplicate SDK copy in runtime or lazy bundles, no new dependency |
| Load position | First module in bootstrap; [`Core/Mod-SDK.js`](../Core/Mod-SDK.js) runs immediately after it, before login and before runtime-1/runtime-2 |

The SDK is already present in the baseline bootstrap; Task 49 added no bytes to bootstrap. Treat [`Core/Vendor-Mod-SDK.js`](../Core/Vendor-Mod-SDK.js) as pinned third-party code: do not edit it casually. Update only after checking the official release, API compatibility and tests. `patchFunction` is eval-based and is not used in this project.

## 2. Bootstrap, load order and registration

1. The DEV userscript loader validates `dist/manifest.json`, downloads and verifies the three required startup bundles, then executes bootstrap first.
2. [`Core/Vendor-Mod-SDK.js`](../Core/Vendor-Mod-SDK.js) installs `window.bcModSdk`.
3. [`Core/Mod-SDK.js`](../Core/Mod-SDK.js) registers **one** identity through `window.bcModSdk.registerMod(IDENTITY)`:

   | Identity field | Value |
   |---|---|
   | `name` | `PuppetClient` |
   | `fullName` | `Puppet Client` |
   | `version` | `1.31.0` |
   | `repository` | `https://github.com/AliciaxxBC/Puppet-Client-DEV` |

   Identity version `1.31.0` is a separate SDK identity version concept. It is not app/package `0.39.0` and not DEV loader `0.23.0`.
4. Registration exposes frozen `window.PuppetClientModSDK = { api, identity }`; features reuse `PuppetClientModSDK.api`.
5. Duplicate guard: if `__PUPPET_CLIENT_MOD_SDK_REGISTRATION__` already holds an API, the module reuses it. Before registering, it also checks `getModsInfo()` for an existing `PuppetClient` entry and refuses a second registration (`already registered outside this loader`), failing closed. A missing/wrong vendored SDK throws `Bondage Club Mod SDK 1.2.0 is unavailable after the vendor bootstrap.` A returned API without `hookFunction` is rejected.
6. After executing bootstrap, the loader verifies `window.bcModSdk`, `PuppetClientModSDK.api.hookFunction` and the `PuppetClient` entry in `bcModSdk.getModsInfo()` before running runtime-1 and runtime-2.

No feature calls `registerMod` itself. No module adds a second SDK instance.

## 3. Verified SDK v1.2.0 hook semantics

Verified from the vendored source and [`Tests/ModSDK-Integration.test.js`](../Tests/ModSDK-Integration.test.js):

- `api.hookFunction(functionName, priority, hook)` resolves a global target (including dotted paths such as `Player.CanChangeClothesOn` or `DialogMenuMapping.items._ClickButton`). A non-function/missing target throws synchronously. The SDK error path calls `alert` before throwing, so Session checks that `ChatRoomCharacterUpdate` exists before calling `hookFunction`.
- Higher `priority` runs first. Hooks are invoked with the original `this`, an `args` array and a `next` function. `next(args)` runs the next hook or the original function exactly once with the same `this`; return from the first hook becomes the target's return value; return from a hook becomes the return value seen by the previous hook.
- The original function's return, arguments and thrown errors propagate through the chain. Hooks are not caught by the SDK; each hook must call `next(args)` once and must not recurse or call it twice.
- Same-mod/duplicate registration on one target throws unless replacement is explicitly allowed. Puppet Client does not use replacement.
- `hookFunction` returns a remover function. Calling it removes only this mod's hook. The SDK router **remains** on the global after removal and still calls the original and any remaining hooks. Do not assert `window.ChatRoomCharacterUpdate === original` after removal.
- `bcModSdk.getPatchingInfo()` returns entries with `original`, `sdkEntrypoint`, `currentEntrypoint` and `hookedByMods`. While installed through SDK, `currentEntrypoint === sdkEntrypoint` and `hookedByMods` contains the owning mod. After hook removal the router stays and the mod disappears from `hookedByMods`.
- `errorReporterHooks` is available for testing/observability (used by integration tests to count hook entries).
- Equal-priority ordering follows the SDK's own ordering; choose priorities deliberately and test ordering where it matters.

SDK router versus direct overwrite: an SDK hook keeps the shared global pointing at the SDK router (`currentEntrypoint === sdkEntrypoint`). A direct `ROOT.Fn = wrapper` replaces that entrypoint and hides the chain from other mods and BCX detection.

## 4. Session `ChatRoomCharacterUpdate` migration (BCX root cause)

The reported BCX warning was:

```text
Overwritten functions:
  - ChatRoomCharacterUpdate: 7D1869E8
Report signature: 1D395FC2
```

The cause was [`Core/Session.js`](../Core/Session.js): `installRoomHook()` directly assigned `ROOT.ChatRoomCharacterUpdate = wrapper`, and `removeRoomHook()` restored the old function by assignment. That wrapper was the only direct game-function overwrite in maintained source. It bypassed the Mod SDK router, so BCX correctly classified it as an unknown overwrite. BCX detection was not suppressed or modified.

### Migrated implementation

| Part | Current behavior |
|---|---|
| Constants | `ROOM_HOOK_FUNCTION = "ChatRoomCharacterUpdate"`, `ROOM_HOOK_PRIORITY = 0` |
| Hook state | `roomHookInstalled`, `roomHookActive`, `roomHookRemove`, `roomHookRouter`; old `roomHookWrapper` / `roomHookOriginal` are removed |
| Installation | `installRoomHook()` checks the target function first, then `ROOT.PuppetClientModSDK.api.hookFunction(...)`; one hook per Session; stores the returned remover and captures the SDK router from `ROOT.ChatRoomCharacterUpdate` |
| Handler | `try { return next(args); } finally { if (roomHookActive && active && world) { try { scheduleRoomScan(30); } catch {} } }` |
| Preservation | `next(args)` runs exactly once with the original args array; `this`, return value and thrown errors pass through; a scan is still scheduled when the downstream call throws |
| Cleanup | `removeRoomHook()` clears active state, calls only the SDK remover once, tolerates/report cleanup failure, and clears state; SDK router remains on the game function |
| Fallback | Missing target, missing SDK API, throwing `hookFunction`, or non-function remover logs one `[Puppet Client Session]` warning and keeps the existing 2 s polling fallback; never assigns the global directly; no retry loop |
| Router health | `currentRoomScanDelay()` requires active state and `ROOT.ChatRoomCharacterUpdate === roomHookRouter`; a later non-SDK overwrite drops the fallback from 5 s to 2 s |
| Timings | Unchanged: 30 ms event debounce, 5 s hook-active fallback, 2 s no-hook fallback, 15 s hidden tab, immediate visible/online recovery |

### Why Session uses the direct SDK API

Session deliberately calls `PuppetClientModSDK.api.hookFunction` instead of `PuppetClientCompat.registerHook`. The compatibility wrapper's catch path can call `next(args)` after a handler has already called `next`, if the handler throws afterwards. Session's handler calls `next(args)` inside `try/finally` and must never risk a second original call. Existing Transport handlers use `PuppetClientCompat.registerHook` and do not call `next` before a possible throw; that remains unchanged. Do not refactor unrelated Compat consumers without a separate regression scope.

## 5. Complete hook inventory

Verified count: **65 logical SDK hooks across 17 modules** (Task 57 keeps Puppet Size at seven hooks: 5 owned by `Features/Puppet-Size-Wardrobe.js` — `AssetLoadAll` re-register/reconcile, `AssetBuildDescription` labels/sort restore, `DrawAssetPreview` preview, `AppearanceLoad` pre-merge, `DialogInventoryBuild` pre-merge + restore missing height tiles — and 2 owned by `Features/Puppet-Size-BC.js` — `CharacterAppearanceSetHeightModifiers` render at 1000 and `CharacterLoadCanvas` observer at 900; Task 49 recorded 58 across 15, Task 56 had five for Puppet Size) (a module may register several hooks at one priority). Every hook removes only its own record.

| Owner / module | Hook target — priority | Reason and original behavior | Related feature and tests |
|---|---|---|---|
| Transport — [`Core/Transport.js`](../Core/Transport.js) (**2**, via Compat) | `ChatRoomMessage` — 100<br>`ServerAccountBeep` — 100 | Consume only Puppet Client hidden room messages / BCX namespace beeps and dispatch to Session; every other message/beep calls `next(args)`. Envelope sender is authoritative. | Room/beep transport. Compatibility, Connectivity, Session suites. |
| Luck — [`Features/Executors/Luck.js`](../Features/Executors/Luck.js) (**1**) | `ServerSend` — 100 | Intercept the controlled send path for Luck handling; unrelated sends forward through `next(args)`. Removed on cleanup. | Luck control. FeatureRegression, control tests. |
| Sedate — [`Features/Executors/Sedate.js`](../Features/Executors/Sedate.js) (**12**) | `InterfaceTextGet` — 100<br>`DrawGetImage` — 100<br>`DialogMenuButtonBuild` — 0<br>`DialogMenuButtonClick` — 0<br>`DialogMenuMapping.items._ClickButton` — 100<br>`DialogMenuMapping.items.eventListeners._ClickDisabledButton` — 100<br>`ChatRoomSendChat` — 100<br>`CommandParse` — 100<br>`ChatRoomSendAttemptEmote` — 100<br>`ChatRoomSendEmote` — 100<br>`ChatRoomSendWhisper` — 100<br>`ServerSendBeepMessage` — 100 | Item-menu labels/icons, disabled-button feedback and click guards for tying others / self swap; communication-block guards for chat, commands, emotes, whispers and beeps. Allowed calls forward through `next(args)`; Sedate's own hidden transport uses `ServerSend` directly. | Sedate, Words, Speech integration. SpeakingEnforcement, FeatureRegression. |
| Speech Controls — [`Features/Executors/Speech-Controls.js`](../Features/Executors/Speech-Controls.js) (**1**) | `ChatRoomSendChat` — 100 | Apply blocked words, replacements, limits and shouting rules to ordinary room chat before chaining; untouched categories and disabled state call `next(args)`. Forced Speech uses validated `ServerSend`. | Speech Controls. SpeechRules, SpeechControls, SpeakingEnforcement. |
| Orgasm Controller — [`Features/Executors/Orgasm-Controller.js`](../Features/Executors/Orgasm-Controller.js) (**2**) | `ActivityOrgasmPrepare` — 100<br>`ActivityOrgasmStart` — 100 | While Orgasm Lock is active, set progress to 95 / stop completion on the target; otherwise forward through `next(args)`. OrgasmStop is called directly for lock handling. | Orgasm Controller lock/force/timer. OrgasmController, OrgasmUI. |
| Position Controller — [`Features/Executors/Position-Controller.js`](../Features/Executors/Position-Controller.js) (**7**) | `PoseSetActive` — 100<br>`DialogSelfMenuMapping.Pose._ClickButton` — 100<br>`ChatRoomToggleKneel` — 100<br>`ChatRoomAttemptStandMinigameEnd` — 100<br>`ChatRoomKneelStandAssist` — 100<br>`CharacterRefresh` — 100<br>`ChatRoomSafewordRevert` — 100 | Enforce Position Lock on named Player poses and manual kneel/stand paths while locked; pass null/empty resets and Puppet-internal applies; reconcile locked pose on refresh; native Safeword release stays allowed. Allowed calls chain through `next(args)`. | Position Controller. PositionController, PositionIntegration, SafewordRegression. |
| Puppet Size wardrobe — [`Features/Puppet-Size-Wardrobe.js`](../Features/Puppet-Size-Wardrobe.js) (**5**) | `AssetLoadAll` — 1000<br>`AssetBuildDescription` — 1000<br>`DrawAssetPreview` — 1000<br>`AppearanceLoad` — 1000<br>`DialogInventoryBuild` — 1000 | `AssetLoadAll` calls `next(args)` first then idempotently adopts/registers the shared Echo `额外身高_Luzi` group and 24 height assets after any native catalog reset, merging Echo-late duplicate groups/assets and validating live arrays; `AssetBuildDescription` calls `next(args)` first then restores the 24 Echo-style labels and sort overrides (and a missing group label) after BC/Echo description passes; `DrawAssetPreview` draws an empty-path labelled tile via `DrawPreviewBox(x, y, "", description, options)` for the 24 height assets only and chains others (incl Echo tools); `AppearanceLoad` calls `ensureRegistered()` before `next(args)` so Change Clothes lists one merged group; `DialogInventoryBuild` calls `ensureRegistered()` before `next(args)` for the shared group, then after `next(args)` re-adds missing height items via `DialogInventoryAdd`/`DialogInventorySort` (skips permissions/locks/duplicates/Echo tools) to undo Echo's custom-asset filter on non-tagged Puppet targets. Persistent while installed; all removed by `destroy()`. | Puppet Size shared Height Adjustment section registration, labels, preview and visibility. [PuppetSize](../Tests/PuppetSize.test.js), [PuppetSizePerformance](../Tests/PuppetSizePerformance.test.js). Never modifies native BC assets or Echo's non-height tools. |
| Puppet Size adapter — [`Features/Puppet-Size-BC.js`](../Features/Puppet-Size-BC.js) (**2**) | `CharacterAppearanceSetHeightModifiers` — 1000<br>`CharacterLoadCanvas` — 900 | Render hook calls `next(args)` first; for any character wearing any of the 24 recognized `额外身高_Luzi` height assets (Echo originals included), adds `adjustmentCm × 0.002` to `HeightRatio` (clamped 0.15..2.0); leaves ratio 1 when `Player.VisualSettings.ForceFullHeight`; zero cm, Echo tools (`缩小地上`/`缩小浮空`), non-wearers and malformed items chain unchanged; no writes/network; installed once at controller creation for local and remote wearers. Observer calls `next(args)` first, then acts only for local `Player` outside controller refreshes: unlocked adopts external height selection, Echo tool/unknown or removal via `onExternalChange`; locked re-asserts the selected height item through the owned shared-group write path over any occupant including Echo tools; self-refreshes are suppressed so no loop. All hooks removed by `destroy()`. | Puppet Size shared-group rendering, lock enforcement and wardrobe adoption. [PuppetSize](../Tests/PuppetSize.test.js), [PuppetSizeUI](../Tests/PuppetSizeUI.test.js), [PuppetSizeMultiplayer](../Tests/PuppetSizeMultiplayer.test.js). Live BC/Echo/BCX/BC+ **NOT TESTED**. |
| Interface Leaving — [`Features/Executors/Interface-Control-Leaving.js`](../Features/Executors/Interface-Control-Leaving.js) (**4**) | `ChatRoomCanLeave` — 100<br>`ChatRoomAttemptLeave` — 100<br>`ChatRoomMenuPerformAction` — 100<br>`ChatRoomTopMenuSync` — 0 | Block normal room exit/door/Exit menu/Shift+Escape while Block Leaving is active; top-menu sync at 0 re-tags the owned Door marker. Unblocked calls call `next(args)`. | Interface Control — Block Leaving. InterfaceLeaving, InterfaceControl. |
| Interface Wardrobe — [`Features/Executors/Interface-Control-Wardrobe.js`](../Features/Executors/Interface-Control-Wardrobe.js) (**11**) | `Player.CanChangeClothesOn` — 100<br>`ChatRoomMenuPerformAction` — 100<br>`ChatRoomOpenWardrobeScreen` — 100<br>`ChatRoomAppearanceLoadCharacter` — 100<br>`CharacterAppearanceLoadCharacter` — 100<br>`CharacterAppearanceWardrobeLoad` — 100<br>`WardrobeOpenCharacter` — 100<br>`WardrobeLoad` — 100<br>`WardrobeRun` — 100<br>`CharacterAppearanceReady` — 100<br>`ChatRoomTopMenuSync` — 0 | Block opening/using the wardrobe and Change Clothes pathways, close an already-open self wardrobe/editor and cancel self appearance commits while Block Wardrobe is active; top-menu sync re-tags the Dress marker. Unblocked/other-character calls chain through `next(args)`. | Interface Control — Block Wardrobe. InterfaceWardrobe, BlockedIndicatorVisuals. |
| Interface Interaction — [`Features/Executors/Interface-Control-Interaction.js`](../Features/Executors/Interface-Control-Interaction.js) (**5**) | `ChatRoomCharacterViewClickCharacter` — 100<br>`ChatRoomFocusCharacter` — 100<br>`ContextualMenu.show` — 100<br>`InformationSheetLoadCharacter` — 100<br>`ChatRoomAppearanceLoadCharacter` — 100 | Stop selecting or opening interaction menus/info/appearance for other characters while Block Player Interaction is active (self is blocked only when Also Block Self is on). Allowed calls call `next(args)`. | Interface Control — Block Player Interaction. InterfaceInteraction, InterfaceControl. |
| Perception Presentation — [`Features/Perception-Presentation.js`](../Features/Perception-Presentation.js) (**3**) | `DrawCharacter` — 10<br>`DrawArousalMeter` — `Number.MAX_SAFE_INTEGER`<br>`CharacterRefresh` — 0 | Substitute the private local shadow for `Player` while snapshots exist; redirect only a shadow `DrawArousalMeter` call to the real `Player` before lower-priority/original hooks; refresh the frozen pose locally. All other calls forward through `next(args)`. | Perception clothing/restraints presentation. PerceptionMeter, PerceptionPosePosition, PerceptionRegression. |
| Perception Buttons — [`Features/Perception-Buttons.js`](../Features/Perception-Buttons.js) (**2**) | `ChatRoomMenuButtonVisualState` — 0<br>`ChatRoomTopMenuSync` — 0 | Keep locally blocked Leave Room/Wardrobe/Kneel buttons visually normal white while real restrictions remain; tag only owned markers; chain through `next(args)`. | Perception interface concealment. PerceptionButtons, PerceptionInterface. |
| Perception Indicators — [`Features/Perception-Indicators.js`](../Features/Perception-Indicators.js) (**1**) | `DrawStatus` — 0 | Suppress only the Struggle status bubble for restraints the Puppet cannot notice; all other statuses chain through `next(args)`. | Perception — Cannot Notice Restraints. PerceptionIndicators, PerceptionRegression. |
| Perception Audio — [`Features/Perception-Audio.js`](../Features/Perception-Audio.js) (**3**) | `AudioPlaySoundForChatMessage` — 0<br>`AudioPlaySoundEffect` — 0<br>`AudioPlaySoundForAsset` — 0 | Suppress classified restraint audio only for unnoticed restraints; unrelated/other-character audio chains through `next(args)`; own restraint asset may return true to stop fallback audio. | Perception — restraint audio concealment. PerceptionAudio, PerceptionRegression. |
| Perception executor — [`Features/Executors/Perception.js`](../Features/Executors/Perception.js) (**3**) | `ChatRoomLeave` — 0<br>`ChatRoomSync` — 0<br>`CharacterRefresh` — 0 | Release/recapture Perception snapshots on room transitions and refresh recapture lifecycle; all other work chains through `next(args)`. | Perception lifecycle. PerceptionExecutor, PerceptionRegression. |
| Session — [`Core/Session.js`](../Core/Session.js) (**1**) | `ChatRoomCharacterUpdate` — 0 | Passive room-update observer: `next(args)` once, then schedule the existing 30 ms debounced room scan; stop removes only this hook. Missing target/SDK keeps 2 s polling. | Tethering automatic reconciliation. ModSDK-Integration, Session-Reconcile. |

All hooks are installed only while the owning feature/session needs them (unless a module registers a fail-soft guard that immediately forwards), and cleanup removes only owned hook records. No direct shared game-function overwrite remains in maintained source.

## 6. Non-hook and documented exception notes

- **Supported BC chat extension (not an SDK hook):** [`Features/Perception-Chat.js`](../Features/Perception-Chat.js) registers one handler with `ChatRoomRegisterMessageHandler` at priority `320` and removes only its own exact handler object from `ChatRoomMessageHandlers`. BC has no unregister API, so this exact-object removal plus an inert inactive guard is the approved lifecycle. It filters only classified Perception notifications and leaves unrelated conversation intact.
- **Sedate dialog integration:** [`Features/Executors/Sedate.js`](../Features/Executors/Sedate.js) adds/restores the `DialogMenuMapping.items.clickStatusCallbacks["lucy_sedate_tying_others"]` callback and temporarily swaps `DialogMenuButton` entries inside its build hook to show restriction status. Cleanup restores the previous callback or deletes the owned entry and restores button entries. This is the documented pre-existing item-menu integration, not a game-function overwrite.
- **Orgasm scalar exception:** [`Features/Executors/Orgasm-Controller.js`](../Features/Executors/Orgasm-Controller.js) writes `ROOT.ActivityOrgasmGameResistCount = 496.5` inside its local orgasm-lock path. This justified scalar state is not a function replacement and does not hide hooks.
- **Allowed writes:** Puppet Client-owned globals/DOM, its own DOM styles/elements, and normal game API calls (for example `ServerSend`, `PoseSetActive`, `ActivityOrgasmStop`) are calls or owned state, not overwrites. No `eval`, `new Function`, string function patches, prototype modifications, or direct shared game-function assignments exist in maintained source outside the vendored SDK.
- **Puppet Size shared Height Adjustment appearance:** [`Features/Puppet-Size-Wardrobe.js`](../Features/Puppet-Size-Wardrobe.js) integrates with Echo Clothing Ext's existing `Female3DCG/额外身高_Luzi` group (label `🍔Height Adjustment`, `AllowCustomize:true`, `BodyCosplay:true`, `Clothing:false`): it adopts Echo's existing 8 height assets by identity, preserves Echo's `缩小地上`/`缩小浮空`, adds the 16 missing height assets (total 24, names `身高减150cm`..`身高0cm`..`身高加80cm`, labels `-150cm`..`+80cm`, `DialogSortOverride` `"00:".."23:"`, `Value:0`, `Visible:false`, `Wear:true`), merges Echo-late duplicate groups/objects/maps into one canonical group, repairs `MISSING ASSETGROUP DESCRIPTION` labels, and keeps all 24 tiles visible (including after Echo's custom-asset filter). [`Features/Puppet-Size-BC.js`](../Features/Puppet-Size-BC.js) is stateless: `equip` replaces any occupant of `额外身高_Luzi` (including Echo tools) via `InventoryWear`/`InventoryRemove(refresh=false)` (or `CharacterAppearanceSetItem` fallback), no-ops when unchanged, and sends one local `CharacterRefresh(Player,false,false)`, one `ServerPlayerAppearanceSync()` and one `ChatRoomCharacterItemUpdate(Player,"额外身高_Luzi")` per real change; `remove` only removes recognized height items and leaves Echo tools untouched; the priority-900 `CharacterLoadCanvas` observer adopts unlocked wardrobe changes (Echo tools/removal → neutral without removal) and re-asserts while locked over any group occupant; Reset equips `身高0cm` and unlocks (`puppetSize.clear`). Native `Height` items, `HeightModifier`, `HeightRatioProportion` and Echo's tool definitions are never modified. The priority-1000 `CharacterAppearanceSetHeightModifiers` hook adds the worn height asset delta for any wearer (Echo originals included) once BC/other hooks finish, leaving ratio 1 under `ForceFullHeight`.
- **Perception shadow:** the local `PuppetClientPerceptionShadow` is private and removed by exact identity from the local `Character` array; real `Player.Appearance`, poses, audio settings and server state are never changed.

## 7. BCX and BC+ compatibility

**Why the BCX warning should be addressed:** the old direct wrapper replaced `ChatRoomCharacterUpdate` itself (`7D1869E8` wrapper hash). The migrated Session now registers a normal `PuppetClient` Mod SDK hook. The global stays on the SDK router (`getPatchingInfo().get("ChatRoomCharacterUpdate")` has `currentEntrypoint === sdkEntrypoint`, `hookedByMods` includes `PuppetClient`), so BCX should see a recognized SDK modification instead of an unknown overwrite. BCX was not modified, its detection was not suppressed, and no legacy fake registration exists.

**Puppet Size:** `CharacterAppearanceSetHeightModifiers` is hooked through the same SDK API at priority 1000, calls `next(args)` first, and adds the worn shared-group height asset's delta (`adjustmentCm × 0.002`, clamp 0.15..2.0) after inner hooks/BC finish for any wearer of any of the 24 `额外身高_Luzi` height names (Echo originals included). Echo's original `CharacterAppearanceGetCurrentValue` hook is dead in R135 (zero call sites). The hook leaves ratio 1 when `Player.VisualSettings.ForceFullHeight` and ignores Echo's non-height tools. Other SDK hooks on that function cooperate when they chain; a higher-priority hook that runs after ours and overwrites `HeightRatio` without chaining to our priority-1000 entry can override rendering. The hook installs for passive receivers too and provides remote rendering for wearers without requiring Player or write APIs. Live BC/Echo/BCX/BC+ height-appearance coexistence is **NOT TESTED**.

**Other Mod SDK mods (BCX, BC+, and compatible addons):** hooks share one chain ordered by priority. Higher priorities run first; each hook must call `next(args)` once and preserve `this`. Session uses passive priority `0`, calls `next(args)` once in `try/finally`, schedules its scan after chaining, and removes only its own hook on stop. Integration tests prove the real vendored SDK chains multiple mods in priority order and that Session coexists with another mod on `ChatRoomCharacterUpdate`: `OtherMod` (priority 5) runs before `PuppetClient` (0), the original runs once, `this`/args/return survive, and stopping Session leaves `OtherMod` and the SDK router working.

**Live acceptance checks (NOT TESTED here):** in a real Bondage Club session with BCX and the DEV loader, check the console for absence of the `Unknown mod not using ModSDK` / `Overwritten functions: ChatRoomCharacterUpdate` warning; inspect `bcModSdk.getPatchingInfo().get("ChatRoomCharacterUpdate")` for `PuppetClient` in `hookedByMods` and the SDK router as `currentEntrypoint`; stop the session and confirm `PuppetClient` leaves `hookedByMods` while the function still runs. Repeat with BC+ enabled and confirm both mods' hooks and normal room updates. No live BCX, BC+ or browser test was performed in this environment.

**Known limits:** non-SDK mods can still overwrite the global after install; `currentRoomScanDelay` detects that by router identity and falls back to 2 s polling, but Puppet Client cannot prevent another mod's direct overwrite. Equal-priority ordering follows the SDK implementation. A higher-priority hook that returns without calling `next(args)` suppresses lower-priority hooks (including Session's priority-0 hook) while the router still looks valid, so polling stays at 5 s; mods must call `next` on pass-through paths. `Core/Compatibility.js` keeps its existing catch-wrapper caveat; Session avoids it. Real browser/BCX/BC+ behavior, alert timing and game-version differences remain unverified.

## 8. Automated coverage, commands and performance

[`Tests/ModSDK-Integration.test.js`](../Tests/ModSDK-Integration.test.js) adds 10 Node tests: one-time registration/metadata/duplicate refusal; real SDK priority/`this`/args/return/cleanup; Session + coexisting mod chain, debounce and cleanup; missing-SDK fallback; missing-target/throwing-API/no-remover fallback; throw propagation plus debounced scan; stop/recreate without duplicate hooks; later non-SDK router-overwrite fallback from 5 s to 2 s without stop restoring over it; hook cleanup failure reported without throwing or overwriting the game function; static guard against direct `ChatRoomCharacterUpdate` assignment in maintained modules.

[`Tests/Session-Reconcile.test.js`](../Tests/Session-Reconcile.test.js) now loads the real vendored SDK and Mod-SDK by default (`sdk: false` for fallback tests), verifies SDK ownership/router/hook metadata, `this`/args/return forwarding, debounce, and that stop removes only `PuppetClient` while the SDK router still calls the original. [`scripts/benchmark.js`](../scripts/benchmark.js) loads the real SDK and registration for its `withHook` scenario; its hook scenario reports 56 idle room reads per 120 s and 40 ms detection latency.

Commands:

```bash
node --check Core/Session.js Tests/ModSDK-Integration.test.js Tests/Session-Reconcile.test.js scripts/benchmark.js
node --test Tests/ModSDK-Integration.test.js Tests/Session-Reconcile.test.js
node scripts/benchmark.js session
npm test
npm run build:bundles
```

Task 57 keeps Puppet Size at seven hooks, split between the wardrobe module (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild`, all priority 1000) and the BC adapter (`CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900), and updates `Tests/PuppetSize.test.js` (8), `Tests/PuppetSizeUI.test.js` (5), `Tests/PuppetSizeMultiplayer.test.js` (2) and `Tests/PuppetSizePerformance.test.js` (2), with shared harnesses `Tests/PuppetSizeHarness.js` and `Tests/PuppetSizeUIHarness.js`, for 17 focused tests covering Echo group alone/Echo-first/Echo-late merge, Echo tool preservation, dialog restore, all 24 exact equips with height delta, observer adoption, lock enforcement over Echo tools, `身高0cm` Reset + unlock, 24-tick index slider, no-op/no-traffic guards and static performance guards. Full-suite totals are recorded in [PROGRESS](../PROGRESS.md) and [AI_STATE](../AI_STATE.txt). Task 57 build `3305204f08e28644` (app `0.39.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 659,973; `control-puppet-size` 26,257; required startup 912,597; total bundles 1,390,035; 21 bundles; 875 tests pass / 0 fail across 93 files. SDK identity version remains `1.31.0`; vendored SDK code is unchanged.

## 9. Checklist for future hooks

1. Reuse `PuppetClientModSDK.api` (or `PuppetClientCompat.registerHook` when its error-wrapping behavior is safe for that handler). Never register the mod again or overwrite a game global.
2. Choose priority deliberately; remember higher runs first. Use the SDK's documented `hookFunction` signature and respect dotted targets.
3. Call `next(args)` exactly once, preserve `this`, arguments and return value, and let errors propagate. Do not call `next` in a catch/cleanup path after it already ran.
4. Install hooks only while needed where practical and keep an owned remover; clean up only your own hook. Remember the SDK router remains after removal, so test behavior and `getPatchingInfo().hookedByMods`, not global identity restored to the original.
5. Check missing targets before calling the SDK where possible (the SDK error path uses `alert`); fail closed with a clear warning and keep an existing safe fallback if one exists. Avoid retry loops, polling, timers or observers without a measured reason.
6. Add tests for chaining/priority, `this`/args/return, throw propagation, missing target/API, duplicate prevention and cleanup. Test with the real vendored SDK.
7. Update this file and section E of [`mindmap.md`](../mindmap.md), then run `npm run build:bundles` and full validation. Never add a direct overwrite, never suppress BCX, and do not claim live BC/BCX/BC+ success without observing it.
