# Puppet Size

Status: Task 55 repair of the Puppet Client custom height assets. App version `0.37.0`, DEV loader `0.23.0` unchanged, manifest v2 (minimum loader `0.22.0`), build `bac66434eaeecf02`, 21 bundles. Build/test totals are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

Upstream facts were verified read-only against Bondage Club `origin/master` commit `28690bd9c0e1496cccdc23192416c0d9c83ce463` (2026-12-27) and Echo Clothing Ext `main` `4087c47fca57efae584fb35b90c79f1178d99277`. Puppet Size has no runtime dependency on Echo. **Live Bondage Club, BCX, BC+, and real two-account verification are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM/network objects; see section 10.

## 1. Feature identity and interface

**Puppet Size** is an independent lazy control in the existing Controls panel (catalogue id `puppet-size`, bundle `dist/Puppet-Client.control-puppet-size.js`, commands `puppetSize.set/clear/get`). It is separate from Position Controller and from the character's native BC Height item. Puppet Client owns the appearance group `PuppetClient_Height` and never touches Echo Clothing Ext's group, assets, inventory items or hooks.

The workspace contains only:

1. **Native BC Height** — the original Bondage Club height read from the native Height item (or the Force Full Height baseline); never overwritten by Puppet Size. Unknown native heights show the scale instead of an invented centimetre value.
2. **Effective Height** — derived from the proportional BC scaling model (section 3); shows `≈ 103 cm` style values rounded to the nearest whole centimetre (internal 0.1 cm rounding), or scale only when the native height is unknown, plus a state caption when the observed rendered result differs.
3. **Adjustment slider** — a true discrete slider with exactly **24 positions**. The DOM `input[type=range]` uses integer step indices `min="0"`, `max="23"`, `step="1"`; its displayed value and `aria-valuenow` are the index, and `aria-valuetext` is `−150 cm` … `+80 cm`. `adjustmentCm = -150 + index * 10`; arbitrary intermediate values such as 79, 74 or 73 cannot exist in DOM, state or commands.
4. **Selected adjustment** — the mapped value label (`−150 cm`, `0 cm`, `+10 cm`, …).
5. **Lock Them at That Height** — one independent toggle reflecting `lockEnabled` only. Moving the slider never changes it.
6. **Reset** — returns `{ adjustmentCm: 0, lockEnabled: false }` and removes the Puppet Client appearance item through the explicit `puppetSize.clear` command.

The pinned mini uses the same discrete index slider, independent lock and explicit Reset logic (`Reset to 0 cm`). The existing dark aubergine/purple and raspberry/pink visual language is preserved; no green, orange or red status styling is added. CSS and DOM are created once and updated in place; there is no `innerHTML`, polling, observer or animation loop.

## 2. Verified Bondage Club appearance pipeline

- **Native Height assets:** `Height` group assets `H0900`..`H1000` have `ZoomModifier` `0.90`..`1.00` in `0.01` steps. Their BC display labels are `155 cm`..`175 cm` in 2 cm steps (`H0950` = 165 cm). `Asset.js` clamps `ZoomModifier` to `[0.9, 1.0]`.
- **Height lookup:** `Scripts/Character.js` `CharacterGetHeight(C)` reads only `InventoryGet(C, "Height")?.Asset.ZoomModifier` and clamps it to `[0, 1]`. Missing item defaults to `1`.
- **Ready-for-draw calculation:** `CharacterAppearanceSetHeightModifiers(C)` in `Screens/Character/Appearance/Appearance.js` computes `C.HeightModifier`/`C.HeightRatioProportion`, then sets `C.HeightRatio = Player.VisualSettings?.ForceFullHeight ? 1 : CharacterGetHeight(C)`. `CharacterLoadCanvas(C)` calls it once before `CharacterAppearanceBuildCanvas(C)`. The render hook modifies this ratio.
- **Change Clothes filter:** `AppearanceLoad()` builds `CharacterAppearanceGroups = AssetGroup.filter(g => g.Family === C.AssetFamily && g.IsAppearance() && g.AllowCustomize)`. `AssetGroupAdd` defaults `AllowCustomize` to true, and the group definition also sets it explicitly. `AssetGetAllAppearanceForCharacter` includes every appearance asset where `InventoryAvailable` is true; assets with `Value: 0` are available without inventory. `WardrobeGroupAccessible` returns true for the player and for `Clothing: true` groups.
- **Preview drawing:** `DrawAssetPreview` normally requests `Preview/<Asset>.png`. The empty-path `DrawPreviewBox(x, y, "", description, drawOptions)` call skips image loading and renders only the text label.
- **Deprecated/dead API:** `CharacterAppearanceGetCurrentValue(C, Group, Type)` is deprecated and has zero call sites in current BC. Echo's stock height hook overrides that dead function; Puppet Size does not use it.
- **Refresh vs sync:** `CharacterRefresh(C, Push = true, RefreshDialog = true)` calls `PoseRefresh(C)` and `CharacterLoadCanvas(C)`; the `Push` branch calls the server appearance sync. `CharacterRefresh(Player, false, false)` is a local recompute/redraw only.
- **Server/room sync:** `ServerPlayerAppearanceSync()` sends the account appearance bundle. `ChatRoomCharacterItemUpdate(C, Group)` sends the minimal single-item room update.
- **Inventory edits:** `InventoryWear(C, AssetName, Group, Color, Difficulty, MemberNumber, Craft, Refresh)` and `InventoryRemove(C, Group, Refresh)` support `Refresh = false`. `CharacterAppearanceSetItem` is the lower-level fallback; `InventoryRemove` signature is `(C, Group, Refresh)`.
- **Asset registration:** `AssetGroupAdd(Family, GroupDef)` creates a group; `AssetAdd(Group, AssetDef, ExtendedConfig, GroupDef)` requires the fourth `GroupDef` argument for custom groups. `AssetLoadDescription` is async and `AssetLoadAll` replaces the live `Asset`/`AssetGroup` arrays, so persistent `AssetLoadAll` and `AssetBuildDescription` post-hooks re-register/decorate.
- **Server validation:** `ServerBundledItemToAppearanceItem` resolves the bundle item by `AssetGet(family, group, name)`; a receiver without the PC assets drops the unknown item safely. Self-sent bundles are accepted because `fromSelf` bypasses the non-clothing appearance restriction in `ValidationCanAddItem`; a Puppet Client receiver registers the same assets, so it resolves and renders them.

## 3. Height assets and authoritative proportional model

Puppet Client owns the family/group **`Female3DCG` / `PuppetClient_Height`** and 24 assets:

| Adjustment | Asset name | Adjustment | Asset name |
|---|---|---|---|
| −150 cm | `PuppetClient_Height_M150` | 0 cm | `PuppetClient_Height_0` |
| −140 cm | `PuppetClient_Height_M140` | +10 cm | `PuppetClient_Height_P10` |
| −130 cm | `PuppetClient_Height_M130` | +20 cm | `PuppetClient_Height_P20` |
| −120 cm | `PuppetClient_Height_M120` | +30 cm | `PuppetClient_Height_P30` |
| −110 cm | `PuppetClient_Height_M110` | +40 cm | `PuppetClient_Height_P40` |
| −100 cm | `PuppetClient_Height_M100` | +50 cm | `PuppetClient_Height_P50` |
| −90 cm | `PuppetClient_Height_M90` | +60 cm | `PuppetClient_Height_P60` |
| −80 cm | `PuppetClient_Height_M80` | +70 cm | `PuppetClient_Height_P70` |
| −70 cm | `PuppetClient_Height_M70` | +80 cm | `PuppetClient_Height_P80` |
| −60 cm | `PuppetClient_Height_M60` | | |
| −50 cm | `PuppetClient_Height_M50` | | |
| −40 cm | `PuppetClient_Height_M40` | | |
| −30 cm | `PuppetClient_Height_M30` | | |
| −20 cm | `PuppetClient_Height_M20` | | |
| −10 cm | `PuppetClient_Height_M10` | | |

- **Asset definitions:** `{ Name, Description: "-150 cm".."+80 cm", Visible: false, Random: false, Value: 0, AllowLock: false, Wear: true }`. `Visible: false` keeps the asset non-drawing while the wardrobe still lists it as a selectable appearance option.
- **Group definition:** `{ Group: "PuppetClient_Height", Description: "Puppet Size", Priority: 10, Default: false, Random: false, AllowNone: true, AllowCustomize: true, AllowColorize: false, Category: "Appearance", Clothing: false, BodyCosplay: false, HasPreviewImages: false, Asset: [] }`. It appears in Change Clothes under its own **Puppet Size** group; it does not collide with any native Height slot.
- **Single authoritative model:** `Features/Puppet-Size-Shared.js` exports frozen `HEIGHT_ASSETS` (24 entries `{ index, adjustmentCm, assetName, deltaRatio, description }`) plus `heightAssetForAdjustment`, `heightAssetForIndex`, `adjustmentForHeightAsset`, `isOwnedHeightAsset`, `stepIndexToAdjustment`, `adjustmentToStepIndex`, `snapStepIndex`, `createAssetDefinitions`, `createGroupDefinition`, `effectiveHeightCm` and `computeSize`. Every module uses these helpers.
- **Ratio mapping:** `deltaRatio = adjustmentCm × 0.002 HeightRatio/cm` (10 cm = 0.02, matching Echo's step convention). Range is −0.30..+0.16. `baseRatio = ForceFullHeight ? 1 : native Height ZoomModifier`; `targetRatio = clamp(baseRatio + deltaRatio, 0.15, 2.0)`. Native heights are `H0900`..`H1000` = 155..175 cm in 2 cm steps.
- **Proportional effective height:** BC draws with a linear visual `HeightRatio` scale. The physical height is therefore proportional to the character's native baseline, not a fixed linear centimetre formula: `effectiveHeightCm = nativeHeightCm × targetRatio / baseRatio`. With Force Full Height the baseline is 1 and the reference is `175 × targetRatio`. Unknown native height returns `null`, and the UI shows the scale only rather than inventing a value.
- **Corrected 155 cm / −150 cm example:** native 155 cm = `H0900`, base ratio 0.90. −150 cm = −0.30 → target ratio 0.60 → scale `0.60 / 0.90 = 0.667` → `155 × 0.60 / 0.90 = 103.33 cm`, displayed as **`≈ 103 cm`**. The old linear formula `155 + (ratio − 0.90) × 200` gave 95 cm here and 73 cm in the reported defect; it is removed.
- **Other examples:** native 165 cm (0.95): −150 → `165 × 0.65 / 0.95 = 112.9 cm` (`≈ 113 cm`), 0 → 165 cm, +80 → `165 × 1.11 / 0.95 = 192.8 cm` (`≈ 193 cm`). Native 175 cm (1.00): −150 → 115 cm, +80 → `203 cm`. Normal native heights plus these deltas give ratio 0.60..1.16, all inside `0.15..2.0` with no clamp; unusual synthetic baselines are clamped and reported truthfully.
- **No drift:** the render hook calls `next(args)` first, so BC (and inner hooks) recompute the native base ratio, then adds exactly one delta from the worn PC asset. The delta is never accumulated across frames or stored in save state.

## 4. Registration, rendering hook and lifecycle

- **Module-load registration:** `Features/Puppet-Size-BC.js` registers the group and 24 assets when `runtime-2` loads, and re-checks on controller creation, applies and snapshots.
- **Persistent recovery hooks:** one owned `AssetLoadAll` hook (priority 1000) calls `next(args)` and then re-registers/decorates, so a catalog reload never leaves assets missing. One owned `AssetBuildDescription` hook restores the ASCII descriptions after BC's async description builder would otherwise overwrite custom assets with `MISSING ASSET DESCRIPTION`. Both remain installed for the adapter lifetime.
- **Live-catalog validation:** `liveGroup`/`liveAsset` verify live `AssetGroup` array membership and the live group's own `Asset` array membership through `AssetGroupGet`/`AssetGet`. Stale map entries left by `AssetLoadAll` are never accepted. The fast path validates all 24 live assets; partial catalogs are repaired through `AssetAdd` when possible and fail closed (`assetsAvailable: false`, `supported: false`) when repair fails. A window `load` listener provides one late-recovery attempt when the asset API was not ready at module load.
- **Fail-closed registration:** foreign group conflicts, incomplete assets, missing registration APIs or failed verification report `assetsAvailable: false` with a concise reason and leave foreign/unknown groups and items untouched. Registration never throws into Puppet Client startup.
- **Preview hook:** one owned `DrawAssetPreview` hook (priority 1000) intercepts only `PuppetClient_Height` assets and calls `DrawPreviewBox(x, y, "", description, drawOptions)`, so the wardrobe shows labelled tiles without missing-image requests.
- **Render hook:** one owned Mod SDK hook on `CharacterAppearanceSetHeightModifiers` at priority **1000** calls `next(args)` once first, then inspects the character for a `PuppetClient_Height` item. If it is one of the 24 recognized PC assets, it adds that asset's `deltaRatio` to the current `HeightRatio` (or the native base when absent), rounds to 6 decimals, clamps `0.15..2.0` and writes only `HeightRatio`. Unrelated characters, unlocked wearers without a PC item, unknown items and malformed items chain unchanged. The hook does no writes, refreshes, network calls, timers or logging. It is installed for passive receivers without requiring `Player` or write/sync APIs, so remote PC wearers render after login, and it is removed on `destroy()`.
- **Canvas observer:** one owned `CharacterLoadCanvas` hook (priority 1000) runs after BC's canvas load only for the local `Player` and ignores controller-initiated refreshes. `CharacterLoadCanvas` covers every local appearance path: `CharacterRefresh`, Change Clothes Cancel/Restore (BC's `CharacterAppearanceExit` calls `CharacterAppearanceRestore` then `CharacterLoadCanvas` directly, bypassing `CharacterRefresh`) and direct redraws. While Lock is OFF it adopts external wardrobe selection/removal into state, updates the persisted record and presence, and sends one `ChatRoomCharacterItemUpdate(Player, "PuppetClient_Height")`. While Lock is ON it re-asserts the locked asset instead of adopting; a failed re-assert restores the externally worn recognized item, leaves `lastObservedName` unchanged and retries on the next canvas load.
- **Apply matching already-worn asset:** if the selected PC asset is already worn, `apply()` performs no write, refresh or network update except one quiet refresh only when the observed `Player.HeightRatio` differs from the expected target (for example after login adoption where the render hook was installed after BC's initial canvas load).
- **Supported check for writes:** `supported` requires live assets, active render hook, Mod SDK `hookFunction`, `CharacterAppearanceSetHeightModifiers`, `CharacterRefresh`, `ServerPlayerAppearanceSync`, `ChatRoomCharacterItemUpdate`, a write API (`InventoryWear` or `CharacterAppearanceSetItem`), a remove API (`InventoryRemove` or `CharacterAppearanceSetItem`) and local `Player`. The render hook itself remains active for receivers without these write capabilities.

## 5. Selection, Lock, Reset and synchronisation

- **State:** `{ adjustmentCm, lockEnabled }`; strict validation requires an integer multiple of 10 in −150..+80 and a boolean lock. Slider changes use `withAdjustment` (preserve lock); toggle uses `withLock` (preserve adjustment). Lock is valid at 0 cm and any non-zero adjustment is valid unlocked.
- **Selection always applies:** selecting an adjustment in the panel or in Change Clothes equips exactly that PC asset immediately, whether Lock is ON or OFF. There is no unlocked-preview-only mode. The real `PuppetClient_Height_0` asset is worn at 0 cm when selected (Lock ON at 0 or Reset restores native without a PC item).
- **Wardrobe selection:** choosing any of the 24 assets in Change Clothes equips it through BC's normal appearance path; the Refresh observer adopts the choice into Puppet Size state, updates the panel, persists the adopted state, announces presence, and sends one `ChatRoomCharacterItemUpdate`. Choosing "None" removes the PC item and sets the adjustment to 0 with Lock unchanged (off). Changing selection replaces the prior PC asset; other outfit groups and Echo's group are untouched.
- **Lock ON:** enforces the selected PC asset against external wardrobe replacement or removal by re-asserting it after BC's refresh (remove + wear + one local refresh + sync). The normal selection path already wears the asset. Lock never duplicates items, never stacks deltas, and never changes the selected value.
- **Lock OFF:** stops enforcement; the explicitly selected appearance remains worn. External wardrobe choices are then adopted normally.
- **Reset:** the explicit `puppetSize.clear` command calls `controller.clear()`, which removes only the recognized `PuppetClient_Height` item via `InventoryRemove(player, "PuppetClient_Height", false)` (or `CharacterAppearanceSetItem` null fallback), verifies removal, resets state to `{ adjustmentCm: 0, lockEnabled: false }`, performs one local refresh, one `ServerPlayerAppearanceSync()` and one `ChatRoomCharacterItemUpdate`, and restores native rendering. Reset does not use `set` with zero because zero is a genuine worn 0 cm asset.
- **Unknown PC-group item:** an item in `PuppetClient_Height` whose asset name is not one of the 24 PC assets is never overwritten or removed. Locked apply fails closed with a conflict error; Reset clears PC state but leaves the unknown item untouched.
- **Rollback:** a failed write, refresh, appearance sync or room update restores the previous recognized PC item (or removes the new one), attempts best-effort local refresh/sync, restores the expected ratio if refresh fails, and rethrows a concise error. Snapshot `applied`/`synchronised`/`appliedRatio` reflect observed state; a failed apply never reports applied.
- **Active workspace:** Puppet Size is active when `adjustmentCm !== 0 || lockEnabled`. The Active quick-toggle sends `puppetSize.clear` with payload `{}` and writes `{ adjustmentCm: 0, lockEnabled: false }`; active-status logic in `Core/Control-State.js` and `Core/Puppet-Core.js` uses the same predicate.
- **Snapshot fields:** `adjustmentCm, lockEnabled, assetName, nativeHeightCm, nativeHeightRatio, nativeHeightAsset, nativeHeightExact, forceFullHeight, baseRatio, targetRatio, effectiveRatio, effectiveAdjustmentCm, effectiveHeightCm, effectiveScale, clamped, clampedAtMax, clampedAtMin, hookActive, supported, applied, appliedRatio, appliedAdjustmentCm, appliedHeightCm, localItem, pending, applicationStatus, assetsAvailable, assetsReason, assetsMode, synchronised, lastApplicationError`.
- **Persistence / executor:** commands `puppetSize.set/clear/get` use the generic Puppet-Core imposed-control record, history, revisions and presence metadata. Startup adopts an already-worn recognized PC asset. Reconnect, character switching, duplicate applies and reapply of the same value are idempotent and create no extra appearance items or cumulative scaling. Cleanup removes commands, presence provider and controller hooks without deleting worn appearance.

## 6. Slider and mini behaviour

Workspace and declarative mini share the shared model and command paths. The slider's canonical value is the integer index 0..23; pointer coordinates are converted directly to an index, keyboard Arrow/Page/Home/End keys move by whole indices, and `input`/`change` snap to an integer index before any state or command is built. Rapid dragging coalesces through one bounded 120 ms trailing timer; `change`, keyboard flush, pointer release and Reset flush immediately; intermediate values send nothing. `pointerup` outside, `pointercancel`, `lostpointercapture`, release and panel close finalize once and remove global listeners. Closing the control, changing the selected Puppet or Reset cancels pending work. No permanent timer, poll, rAF, observer or duplicate listener exists.

## 7. Multiplayer recipient visibility (mocked; live NOT TESTED)

Every real change sends one BC appearance bundle sync and one single-item room update for `PuppetClient_Height`; the sender's local appearance item is the only synced state. Receivers need no feedback traffic.

| Receiver | What happens |
|---|---|
| Puppet Client (with or without Echo) | The receiver's Puppet Size module registers the same `PuppetClient_Height` group/assets. Its render hook reads the synced PC item on any character and adds the ratio delta. Remote size renders for all 24 values. |
| Echo only, without Puppet Client | Echo does not know the `PuppetClient_Height` assets/group. BC's unknown-asset handling drops unknown items safely; the character stays native size and Echo's state/group is untouched. |
| No addon or failed/incompatible Puppet Client assets | Same as Echo-only: the unknown custom item is not rendered; the character stays native without errors on the sender. |

## 8. Performance and idle cost

No polling, loop, permanent timer, DOM MutationObserver, rAF, storage schema, transport or dependency is added. The height hook does one O(1) appearance scan for non-wearers and one map lookup for wearers. Assets register once (24 assets); persistent `AssetLoadAll`/`AssetBuildDescription` hooks only act on catalog reload and the async description builder. Only the UI's bounded 120 ms trailing timer exists while editing and is cleared on change/unmount.

## 9. Build and tests

- Version `0.37.0` (package.json, package-lock.json, DEV userscript `@version`, manifest), DEV loader `0.23.0`, `minLoaderVersion` `0.22.0`, storage schema 3, protocol `PUPPET/1`, zero runtime dependencies, 21 bundles (3 required startup + branding + 17 lazy controls). Build `bac66434eaeecf02`: bootstrap 8,493; runtime-1 244,131; runtime-2 656,895; `control-puppet-size` 28,995; required startup 909,519; total bundles 1,389,695.
- Focused suites: `Tests/PuppetSize.test.js` 13 (24 assets/group definitions/mapping/registration/late load/wardrobe labels/height hook/apply/clear/lock/rollback/executor/Core persistence/active semantics/static guards), `Tests/PuppetSizeUI.test.js` 9 (155 cm / −150 cm → `≈ 103 cm`, discrete index slider attributes, snapping/coalescing, keyboard, pointer release outside, lock independence, Reset clear, presence sync, close mid-drag, mini), `Tests/PuppetSizeMultiplayer.test.js` 4 (PC receiver renders all 24 transferred items, receivers without assets fail safely, Echo untouched, bounded duplicate suppression/reset), `Tests/PuppetSizePerformance.test.js` 6 (registration idempotency/recovery, cheap side-effect-free hook, bounded writes, cleanup, snapshot purity, no polling/timers/observers/raw network) = **32 focused tests**. Full `npm test`: **890 pass / 0 fail across 93 files**.
- All tests are Node VM/mocked DOM/game/network tests. They do not prove live BC wardrobe rendering, real two-account server sync or browser layout.

## 10. Real-game checks still required (NOT TESTED here)

1. **Change Clothes:** open Appearance → Change Clothes and confirm the **Puppet Size** group appears with all 24 labelled assets (`-150 cm` … `+80 cm`), no missing-image placeholder or console error, and that selecting one equips it, replaces the previous PC asset, updates the panel, and preserves all other clothing/restraints/Echo items.
2. **Panel and slider:** drag, keyboard and touch the slider; confirm the thumb snaps to exactly 24 positions and no intermediate value (79, 74, 73) can be produced or sent. Confirm selecting in the panel applies immediately whether Lock is ON or OFF.
3. **Effective height:** check native 155 cm / −150 cm shows `≈ 103 cm` and the character renders at 0.60 ratio (two-thirds of native scale), not 73/95 cm; check 165 cm and 175 cm native and Force Full Height; confirm unknown native heights show scale only.
4. **Lock and Reset:** selecting does not enable Lock; Lock ON re-asserts against external wardrobe replacement/removal; Lock OFF stops enforcement and keeps selection; Reset removes only PC's item, restores native appearance, sets 0 and unlocks.
5. **Two PC accounts:** receiver with and without Echo must render the remote PC size at −150, −100, −40, −10, 0, +10, +30, +80 with no feedback traffic. Echo-only/no-addon receivers must stay native with no errors.
6. **Lifecycle:** reload, character switch, reconnect, room transfer, duplicate applies, native Height changes, role swap/logout cleanup, and uninstall while locked.
7. **Registration and performance:** normal/slow/late asset load, `AssetLoadAll` reload, forced registration failure, idle console/CPU.
8. **Visual/browser review:** layout, contrast, focus, reduced motion, canvas/clothing/restraint/fixed-position alignment at ratio 0.60, 1.11 and 1.16, poses (standing, All Fours, Hogtied, kneeling), and horizontal overflow.
