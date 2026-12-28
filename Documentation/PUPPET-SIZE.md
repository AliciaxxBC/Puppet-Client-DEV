# Puppet Size

Status: Task 56 clean rebuild. App version `0.38.0`, DEV loader `0.23.0` unchanged, manifest v2 (minimum loader `0.22.0`), build `c1db09cd9590b538`, 21 bundles (3 required startup + branding + 17 lazy controls). 17 focused Puppet Size tests and 875 full-suite tests pass in Node; build/test totals are also in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

Upstream facts were verified read-only against Bondage Club R135 source (gitgud `origin/master` `28690bd9c0e1496cccdc23192416c0d9c83ce463`, 2026-12-27; identical live R135 `Scripts/Character.js` and `Screens/Character/Appearance/Appearance.js`) and Echo Clothing Ext `main` `4087c47fca57efae584fb35b90c79f1178d99277` plus its live bundle. Puppet Size has no runtime dependency on Echo and copies no Echo code/assets (Echo is CC BY-NC-SA 4.0). **Live Bondage Club, BCX, BC+, browser layout and real two-account verification are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM/SDK objects only; see section 10.

## 1. Architecture

The equipped Bondage Club wardrobe item is the single source of truth for the selected height. The control panel is only a controller for those items.

```
Bondage Club Change Clothes / room sync / scripts
        ↓
PuppetClient_Height group + 24 real appearance assets
        ↓
one worn asset = current adjustment
        ↓
CharacterAppearanceSetHeightModifiers hook adds its HeightRatio delta
        ↓
CharacterLoadCanvas builds/draws the character at the adjusted ratio

Puppet Client panel: 24-position slider → puppetSize.set → executor equips the matching asset
Lock: executor policy → CharacterLoadCanvas observer re-asserts the locked asset
```

| File | Role |
| --- | --- |
| `Features/Puppet-Size-Shared.js` | Pure shared catalogue and helpers: 24-entry `HEIGHT_ASSETS`, constants, strict state validation, formatting, ratio clamp, snapshot sanitiser. Loaded in `runtime-2`. |
| `Features/Puppet-Size-Wardrobe.js` | Owns the real Bondage Club group `Female3DCG/PuppetClient_Height` and its 24 assets: idempotent registration, live-array verification, Change Clothes label/sort metadata, preview, persistent lifecycle hooks. Loaded in `runtime-2` before the adapter. |
| `Features/Puppet-Size-BC.js` | Bondage Club adapter: height hook, stateless `read`/`equip`/`remove`, guarded `CharacterLoadCanvas` observer for unlocked adoption and locked enforcement, minimal sync. |
| `Features/Executors/Puppet-Size.js` | Executor `puppet-size`: single logical state owner `{ adjustmentCm, lockEnabled }`, commands `puppetSize.set/clear/get`, presence provider, imposed-record alignment, startup adoption, `get` reconciliation. |
| `Features/Controls/Puppet-Size.js` | Lazy `control-puppet-size` bundle: compact workspace and declarative mini. |

The old 1,593-line control, 1,144-line adapter, 444-line executor and 532-line shared model were scrapped. Removed: Native/Effective height tiles and derived-centimetre statistics, proportional/effective calculations, rollback caches and duplicate state copies, custom pointer-capture drag code, temporary AssetLoadAll hooks and late window-load recovery, `apply`/`clear`/`snapshot` adapter API, `puppetSize` old snapshot fields. Only the existing Puppet Client integration pieces were kept: the `puppetSize.set/clear/get` command names, `{ adjustmentCm, lockEnabled }` state shape, active predicate (already used by `Core/Control-State.js`, `Features/Active-Model.js`, `Features/Active-Actions.js`), generic control state/settings/presence/mini bus and the dark aubergine/raspberry visual tokens.

## 2. Verified Bondage Club and Echo findings

- **Echo's height mechanism:** Echo Clothing Ext registers hidden items in its own group `额外身高_Luzi` through `@sugarch/bc-asset-manager` `addGroupedAssets`, which wraps `AssetGroupAdd` + `AssetAdd(group, def, extended, groupDef)`. Its items are visible in Change Clothes because it is a default customizable Appearance group with `AllowNone` and zero-value assets. Its ±10..40 cm height effect is a hook on `CharacterAppearanceGetCurrentValue` (`Group === "Height"`, `Type === "Zoom"`), which has **zero call sites** in current BC R135/R136alpha (only its definition remains). Echo's ±cm items therefore cannot be the scaling mechanism in current BC. Echo's `调整高度.js` uses `OverrideHeight` (vertical placement, not scale). Puppet Size uses its own group, asset names and the real height pipeline.
- **Change Clothes listing:** `AppearanceLoad()` sets `CharacterAppearanceGroups = AssetGroup.filter(g => g.Family === C.AssetFamily && g.IsAppearance() && g.AllowCustomize)`. Inside a group, `DialogInventoryBuild` adds every `Asset` with `A.Group.Name === focusGroup.Name && A.DynamicAllowInventoryAdd(C)` and `InventoryAvailable(C, A.Name, A.Group.Name)` (true for `Value === 0`). No inventory item is needed. Group and item labels use `Group.Description` and `Asset.Description`; tiles are ordered by `DialogInventorySort` on `` `${DialogSortOverride}${Description}${craftName}` `` with `localeCompare(..., { numeric: true, sensitivity: "base" })`.
- **Registration lifecycle:** `AssetLoadAll()` resets `Asset`/`AssetGroup` and reloads native assets; async `AssetLoadDescription` later calls `AssetBuildDescription`, overwriting custom `Description` with `MISSING ASSET DESCRIPTION: <group>:<name>`. `AssetMap`/`AssetGroupMap` are not cleared, so live-array membership must be checked, not only map lookups. `AssetGroupAdd` sets `Description` to the raw group name, so the wardrobe sets `group.Description = "Puppet Size"` after adding.
- **Preview:** `DrawAssetPreview(X, Y, A, Options)` normally requests `Assets/Female3DCG/<DynamicGroupName>/Preview/<Name>.png`; `DrawPreviewBox(X, Y, "", description, options)` skips the image fetch and draws the labelled tile.
- **Height pipeline:** `CharacterLoadCanvas(C)` copies draw state, sorts layers, runs hooks, calls `CharacterAppearanceSetHeightModifiers(C)` (sets `C.HeightRatio = Player.VisualSettings?.ForceFullHeight ? 1 : CharacterGetHeight(C)`; `CharacterGetHeight` reads only the native `Height` item's `Asset.ZoomModifier` 0.9..1.0), then builds the canvas. Adding a delta to `HeightRatio` after BC computes it is the working scale path.
- **Writes:** `InventoryWear(C, AssetName, Group, "Default", null, null, null, false)` → `CharacterAppearanceSetItem`, which replaces any previous item in the same group; `InventoryRemove(C, Group, false)` removes the group item without refresh. `CharacterRefresh(Player, false, false)` reloads the canvas without dialog/push; `ServerPlayerAppearanceSync()` saves account appearance; `ChatRoomCharacterItemUpdate(Player, "PuppetClient_Height")` sends one room item update (no-op outside a room).
- **Incoming changes:** `ChatRoomSyncItem` (single-item update) and full character sync apply the bundle and call `CharacterRefresh(target)`. Change Clothes select/remove/strip/naked/cancel paths call `CharacterRefresh` or `CharacterLoadCanvas`. All of them therefore reach a `CharacterLoadCanvas` post-hook on local `Player`.
- **Receivers without the asset:** `ServerBundledItemToAppearanceItem` resolves by `AssetGet(family, group, name)`. A client without the `PuppetClient_Height` definitions drops the unknown item safely; it does not error and the character stays at native height.

## 3. Wardrobe group and 24 assets

Family/group: `Female3DCG` / `PuppetClient_Height`, group label **Puppet Size**.

| Index | Adjustment | Asset name | Index | Adjustment | Asset name |
| ---: | ---: | --- | ---: | ---: | --- |
| 0 | -150 cm | `PuppetClient_Height_M150` | 12 | -30 cm | `PuppetClient_Height_M30` |
| 1 | -140 cm | `PuppetClient_Height_M140` | 13 | -20 cm | `PuppetClient_Height_M20` |
| 2 | -130 cm | `PuppetClient_Height_M130` | 14 | -10 cm | `PuppetClient_Height_M10` |
| 3 | -120 cm | `PuppetClient_Height_M120` | 15 | 0 cm | `PuppetClient_Height_0` |
| 4 | -110 cm | `PuppetClient_Height_M110` | 16 | +10 cm | `PuppetClient_Height_P10` |
| 5 | -100 cm | `PuppetClient_Height_M100` | 17 | +20 cm | `PuppetClient_Height_P20` |
| 6 | -90 cm | `PuppetClient_Height_M90` | 18 | +30 cm | `PuppetClient_Height_P30` |
| 7 | -80 cm | `PuppetClient_Height_M80` | 19 | +40 cm | `PuppetClient_Height_P40` |
| 8 | -70 cm | `PuppetClient_Height_M70` | 20 | +50 cm | `PuppetClient_Height_P50` |
| 9 | -60 cm | `PuppetClient_Height_M60` | 21 | +60 cm | `PuppetClient_Height_P60` |
| 10 | -50 cm | `PuppetClient_Height_M50` | 22 | +70 cm | `PuppetClient_Height_P70` |
| 11 | -40 cm | `PuppetClient_Height_M40` | 23 | +80 cm | `PuppetClient_Height_P80` |

`adjustmentCm = -150 + index * 10`; neutral `0 cm` is index **15**. `deltaRatio = adjustmentCm * 0.002` (10 cm = 0.02 HeightRatio; range -0.30..+0.16).

- **Group definition:** `{ Group: "PuppetClient_Height", AllowNone: true, AllowCustomize: true, AllowColorize: false, Category: "Appearance", Clothing: false, BodyCosplay: false, Default: false, Random: false, HasPreviewImages: false, Priority: 10, Asset: [] }`; after `AssetGroupAdd`, `group.Description = "Puppet Size"`. Like other non-clothing appearance groups, BC's non-self Change Clothes accessibility gate (`WardrobeGroupAccessible`, used by `AppearanceLoad`'s group filter) shows this group to a third-party editor only when the edited character has `AllowFullWardrobeAccess`; the character's own Change Clothes always lists it.
- **Asset definitions:** `{ Name, Description: "-150 cm".."0 cm".."+80 cm", DialogSortOverride: "00:".."23:", Value: 0, Visible: false, Random: false, Wear: true, AllowLock: false }`. `DialogSortOverride` prefixes the sort key so BC's numeric collation lists the 24 tiles in ascending -150..+80 order (plain descriptions would sort as -10, -20, …, -150, +10, …, +80, 0). `Visible: false` keeps the asset non-drawing while it remains a selectable Change Clothes option; `Wear: true` keeps it wearable/valid; `Value: 0` makes it available without an inventory item.
- **Registration (`Features/Puppet-Size-Wardrobe.js`):** `ensureRegistered()` is idempotent, verifies the native catalog is ready, registers the group and 24 assets in ascending order via `AssetGroupAdd`/`AssetAdd(group, freshDef, undefined, groupDef)`, sets the label, restores descriptions, then validates the live arrays (exactly 24 assets in order in `group.Asset` and `Asset`, same objects in `AssetGroupGet`/`AssetGet`, no duplicates/extras). It fails closed on a foreign/conflicting group without modifying it and never throws out of hooks. Module load attempts registration; the persistent `AssetLoadAll` post-hook re-registers after every catalog reset.
- **Persistent hooks (`install(modApi)`, owned by the wardrobe):**
  - `AssetLoadAll` priority 1000: `next(args)` first, then `ensureRegistered()`.
  - `AssetBuildDescription` priority 1000: `next(args)` first, then `restoreDescriptions()`.
  - `DrawAssetPreview` priority 1000: for our assets only, call `DrawPreviewBox(x, y, "", description, options)` (no PNG request); other assets chain to `next(args)`.
- **Queries used by the adapter/executor:** `availability()`/`isAvailable()` (live validation), `findItem(character)` (first `PuppetClient_Height` item on any character: `{ item, assetName, adjustmentCm, index, known }`; unknown names in our group return `known: false`), `asset(adjustmentCm)` (live asset object), `restoreDescriptions()`, `GROUP`, `FAMILY`.

## 4. Height application and the adapter

`Features/Puppet-Size-BC.js` exposes `PuppetClientPuppetSizeBC.create({ modApi, wardrobe, getPolicy, onExternalChange })`; the returned controller has `installHooks()`, `read()`, `equip(adjustmentCm)`, `remove()`, `destroy()`. The adapter keeps no selected-height state: `getPolicy()` reads the executor's `{ adjustmentCm, lockEnabled }` only for lock enforcement.

- **Height hook — `CharacterAppearanceSetHeightModifiers`, priority 1000:** calls `next(args)` first, then looks up a `PuppetClient_Height` item on `args[0]` (any character). If it is one of our recognised assets with non-zero adjustment and `C.HeightRatio` is finite, it sets `C.HeightRatio = clamp(round6(C.HeightRatio + adjustmentCm * 0.002), 0.15, 2.0)`. Zero cm and missing/foreign items change nothing. No state, writes, refresh, network, timers or logging. With Force Full Height, BC sets the base to 1 and the delta still applies. The hook is installed at controller creation and works for remote PC wearers too.
- **Observer — `CharacterLoadCanvas`, priority 900:** calls `next(args)` first; ignores everything except the local `Player` and controller-initiated refreshes (`suppressDepth > 0`). It derives the current key: `__none__`, a recognised asset name, or `__unknown__`:
  - **Locked (`getPolicy().lockEnabled === true`):** if the worn asset is not the target asset for `state.adjustmentCm`, it re-asserts the target through the same write path (silent refresh + sync), never calls `onExternalChange`. A foreign item in our group stays untouched (fail closed).
  - **Unlocked:** if the worn key changed since the last observed/own-write key, it calls `onExternalChange` once with `{ kind: "selected" | "removed" | "unknown", assetName, adjustmentCm, known }`. Passive observation sends no network messages.
- **`read()`:** `{ wornAssetName, wornAdjustmentCm, known, hasForeignItem, applied, assetsAvailable, assetsReason, hookActive, supported }`; `applied` is true when a recognised height asset is worn; `supported = hookActive && assetsAvailable`; `hookActive` requires the two adapter hooks plus the wardrobe hook set.
- **`equip(adjustmentCm)` / `remove()`:**
  - Validate the exact asset entry and live asset availability; a foreign item in our group returns `{ ok: false, changed: false, error: "An unrecognised item occupies the Puppet Size wardrobe slot." }` (never overwritten/removed).
  - **Already in the desired state:** `{ ok: true, changed: false }` — no write, no refresh, no sync, no room message, no presence announcement.
  - **Real change:** `InventoryWear(Player, assetName, "PuppetClient_Height", "Default", null, null, null, false)` (fallback `CharacterAppearanceSetItem` only if `InventoryWear` is missing) or `InventoryRemove(Player, GROUP, false)` (fallback set item null), verify the read-back, then one `CharacterRefresh(Player, false, false)` (inside the suppression guard), one `ServerPlayerAppearanceSync()` and one `ChatRoomCharacterItemUpdate(Player, "PuppetClient_Height")`. Guarded `try/catch` makes each sync best-effort; missing BC APIs return clear error results instead of throwing.
  - Unrelated appearance groups are never touched (only the single `PuppetClient_Height` group is written/removed; `InventoryWear` replaces only the previous item in that same group).
- **`destroy()`:** removes both adapter hooks and the wardrobe's three hooks; idempotent.

## 5. Executor, lock, reset and state

`Features/Executors/Puppet-Size.js` registers feature module `puppet-size`. It owns the only logical state `{ adjustmentCm, lockEnabled }`.

- **Startup:** after creating the adapter it reads the player's worn item; if a recognised height asset is worn, state adopts that adjustment with `lockEnabled: false` (no write, no delete). Later saved imposed-control replay can apply a locked record through `puppetSize.set`.
- **Commands** (same names/metadata as before: `controlId: "puppet-size"`, actions `set`/`clear`/`get`, `defaultPayload: { adjustmentCm: 0, lockEnabled: false }`):
  - `puppetSize.set(payload)`: strict `normaliseState` (must contain one of the exact 24 `adjustmentCm` values; anything else → `TypeError("Puppet Size settings are invalid.")`). Unavailable assets/hooks → `Error` with the reason. `equip(candidate.adjustmentCm)`; on failure → `Error`. Then `state = candidate`; presence is announced only when the asset or the logical state actually changed, and the snapshot is returned. Moving the slider never changes lock; toggling lock on the already-worn asset causes no BC write/refresh/sync/room message (only the state update and its presence announcement). Moving the slider while locked equips the new target and updates the lock target through the same single state.
  - `puppetSize.clear()`: Reset = **equip the neutral `0 cm` (`PuppetClient_Height_0`) asset and unlock**; state becomes `{ adjustmentCm: 0, lockEnabled: false }`. If the wardrobe assets are unavailable, it falls back to `remove()` (which deletes only a recognised PC item; foreign items fail closed) and throws on failure. No writes and no presence announcement when already in default state with `0` worn.
  - `puppetSize.get()`: reconciles first (re-installs inactive hooks; when locked and the target is not worn, equips it once; when unlocked, adopts a differing worn recognised item or a missing item into state), then returns the snapshot.
- **Unlocked external wardrobe change (`onExternalChange`):** `selected` + known → `state = { adjustmentCm, lockEnabled: false }`; `removed`/`unknown` → `{ adjustmentCm: 0, lockEnabled: false }`. If state changed, verified imposed-control records are aligned (`persistAdoptedState`: selected active value → enabled record; removal/default → disabled neutral record) and presence is announced to each puppeteer. No extra network messages, no writes to the wardrobe.
- **Locked external changes:** the adapter re-asserts the target asset and pushes the correction (`ServerPlayerAppearanceSync` + single-group room update); executor state stays locked at the target. Unlocking stops enforcement immediately; the locked item stays worn and normal Change Clothes changes are adopted again.
- **Lock semantics:** never auto-locks; lock can be on at 0 cm as well as any value; lock ON applies/enforces the selected item; lock OFF stops enforcement; foreign items in our group are never overwritten or removed.
- **Snapshot (presence `{ puppetSize: snapshot() }`, command `get`/`set`/`clear` results):** `adjustmentCm, lockEnabled, assetName, equipped, applied, wornAssetName, wornAdjustmentCm, hasForeignItem, assetsAvailable, assetsReason, supported, hookActive, applicationStatus ("applied" | "not-applied" | "unavailable")`; `equipped`/`applied` are true only when the selected asset name equals the worn recognised asset.
- **Active integration:** `Core/Control-State.js`, `Features/Active-Model.js` and `Features/Active-Actions.js` keep the `adjustmentCm !== 0 || lockEnabled` active predicate; the Active quick-off sends `puppetSize.clear` with `{}` (result: neutral `0 cm` item worn, unlocked, inactive).
- **Cleanup:** unregisters commands and presence provider, destroys the adapter, clears state.

## 6. Control panel and slider

One compact card (no Native/Effective height tiles, cards, statistics or duplicate controls):

1. **Header** — `Puppet Size` title and the large selected value (`−150 cm`, `0 cm`, `+10 cm`, …, `+80 cm`; U+2212 minus) with `aria-live="polite"`.
2. **Number-line slider** — one native `<input type="range" min="0" max="23" step="1" data-pc-size-slider>` whose DOM value is the integer index 0..23. Displayed and transmitted cm are derived only as `-150 + index * 10`; the DOM value, `aria-valuenow` (index) and `aria-valuetext` (cm) can never hold an intermediate value. Directly below is a tick strip of **24 real buttons** (`data-pc-size-tick`, `data-index="0".."23"`, `aria-label`/`title` = `-150 cm`..`+80 cm`), each a visible 4 px bump; the active tick grows to 8 px with a raspberry highlight and `is-active` + `aria-pressed="true"` (all others `aria-pressed="false"`). CSS uses a 16 px custom thumb and 4 px track (`-webkit-slider-runnable-track`/`-webkit-slider-thumb` and `-moz-range-track`/`-moz-range-thumb`); both the native thumb centre and the ticks use the same inset geometry `calc(8px + (100% - 16px) * i / 23)`, so the thumb aligns with ticks 0..23. End labels show `−150 cm` and `+80 cm`.
   - **Interaction:** native dragging/clicking emits integer `input`/`change` events; `input` updates local state/UI immediately, saves locally and schedules a single 120 ms trailing timer for `puppetSize.set`; `change` flushes immediately. Clicking a tick selects its exact index and sends immediately. Keyboard (handled explicitly with `preventDefault`): ArrowLeft/Down −1, ArrowRight/Up +1, PageDown −5, PageUp +5, Home 0, End 23, each committing immediately. No arbitrary intermediate value is ever produced or sent.
3. **Lock toggle** — independent `Lock Them at That Height`; changing it preserves the adjustment and sends `set`; moving the slider preserves lock.
4. **Reset** — small ghost button; optimistically sets `{ adjustmentCm: 0, lockEnabled: false }`, cancels pending slider work and sends `puppetSize.clear {}` (which equips the neutral 0 cm item and unlocks). Stays enabled while assets are unavailable (cleanup fallback).
5. **Status line** — hidden when empty; shows only connection/unavailable/pending/failure state, the foreign-item conflict, or when a non-zero selection is not equipped. Neutral, unlocked, no-item state shows no extra text.

The workspace keeps the existing `ctx` integration from the generic Control panel: selected participant/bonded state, control record and saved settings, presence metadata, `sendCommand`, response handling with pending/queued/timeout/failure rollback, latest-intent and stale-revision/requestId/peer checks, one `puppetSize.get` per selection/connection/open, mini-bus sync, participant-status updates and full listener/node cleanup. The pinned mini keeps the same discrete index range (`0..23`, step 1), independent lock toggle and Reset (`puppetSize.clear {}`). Dark aubergine/purple surfaces and vibrant raspberry/pink accents use the existing `--pc-*` tokens; transitions are lightweight, with reduced-motion and forced-colors rules. CSS/DOM are built once and updated in place; no `innerHTML`, polling, observer or animation-frame loop exists.

## 7. Multiplayer and compatibility (mocked; live NOT TESTED)

Every real write sends one BC account appearance sync and one single-item room update for `PuppetClient_Height`. Identical/no-op commands, passive observation and remote rendering send no BC appearance traffic and no presence announcement; lock-only toggles and other real logical state changes send no BC appearance traffic but do announce presence; unlocked adoption sends only the state-change presence announcement.

| Receiver | What happens |
| --- | --- |
| Puppet Client (with or without Echo) | Registers the same group/assets; `ServerBundledItemToAppearanceItem` resolves the bundle; the height hook reads the worn item on any character and renders the delta. Remote PC wearers render all 24 values. |
| Echo only, without Puppet Client | Does not know `PuppetClient_Height`; BC drops the unknown item safely; the character stays native height and Echo's group/assets/state are untouched. |
| No addon or failed/incompatible PC assets | Same as Echo-only: unknown item ignored, character stays native, sender unaffected. |

The equipped custom item is the only synced height state; no private networking protocol is added. Lock enforcement on the Puppet is local to the Puppet's client, so a locked Puppet's item is restored and broadcast through BC's normal account + room sync after an external room/Change Clothes change; a client that ignores broadcast corrections cannot be prevented from changing its local view, and a receiver without the assets shows native height.

## 8. Performance and idle cost

No polling, interval, animation frame, DOM observer or unbounded timer exists. There are exactly five Mod SDK hooks: three wardrobe hooks (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`) and two adapter hooks (`CharacterAppearanceSetHeightModifiers`, `CharacterLoadCanvas`). The height hook is two small scans per character canvas load; the observer runs only for local `Player` canvas loads and does a tiny comparison (plus re-assert only when locked and violated). Registration runs once (24 assets) and on native catalog reload. Real writes perform one refresh, one account sync and one room item update; no-ops and passive observation do zero (and emit no presence announcement). Availability checks use one catalog pass plus `AssetGet` identity checks; the BC adapter checks availability once per write on the happy path. The only timer is the control's 120 ms trailing debounce while dragging, cleared on change/unmount.

## 9. Build and tests

- Version `0.38.0` (`package.json`, `package-lock.json`, `Puppet-Client-DEV.user.js`, manifest); DEV loader `0.23.0`, `minLoaderVersion` `0.22.0`, storage schema 3, protocol `PUPPET/1`, zero runtime dependencies, 21 bundles (3 required startup + branding + 17 lazy controls); Stable `Puppet-Client.user.js` untouched. Build `c1db09cd9590b538`: bootstrap 8,493; runtime-1 244,131; runtime-2 652,073; `control-puppet-size` 26,109; required startup 904,697; total bundles 1,381,987.
- Focused suites (17 tests): `Tests/PuppetSize.test.js` 8 (shared 24-step model/strict rejection, wardrobe registration/Change Clothes ordering/flags, lifecycle hooks/previews/foreign conflict, all 24 values equip exact assets with height delta + one refresh/sync/room update, remote rendering, lock enforcement/unlock adoption, reset equips neutral 0 cm + unlocks + invalid payload rejection, startup/foreign/unavailable/cleanup), `Tests/PuppetSizeUI.test.js` 5 (compact layout + 24 aligned ticks + one active tick, tick clicking for all 24 values, slider drag/debounce/change/keyboard with independent lock, reset/presence/offline/unavailable, mini control), `Tests/PuppetSizeMultiplayer.test.js` 2 (single-group sync only on real writes, no traffic on lock toggle/adoption/remote render, locked correction, unknown items untouched), `Tests/PuppetSizePerformance.test.js` 2 (static no-polling/rAF/observer/global-listener scan, five hooks/cleanup/idempotent install/no-op cost). Shared harnesses: `Tests/PuppetSizeHarness.js`, `Tests/PuppetSizeUIHarness.js`.
- Full `npm test`: **875 pass / 0 fail** across the same 93 test files. All automated tests use Node VM, mocked Bondage Club/Mod SDK/network objects and a fake DOM; they do **not** prove that assets appear or render in live Bondage Club.

## 10. Real-game checks still required (NOT TESTED here)

1. **Change Clothes:** open Appearance → Change Clothes; confirm the **Puppet Size** group is listed with label "Puppet Size", opens to 24 tiles ordered `-150 cm` … `0 cm` … `+80 cm`, shows no missing-image placeholder or console errors, and that selecting one equips it, replaces the previous PC asset, preserves all other clothing/restraints/Echo items, and selecting None removes only the PC item. Also check a non-self editor: a Puppeteer opening the Puppet's Change Clothes sees the group only when the Puppet has `AllowFullWardrobeAccess` (BC's `WardrobeGroupAccessible` gate for non-clothing appearance groups); the Puppet's own Change Clothes always shows it.
2. **Height:** confirm each of the 24 items visibly changes character scale (10 cm = 0.02 HeightRatio; base native Height ratio plus delta), that the native Height item's ratio is preserved, that removing the item restores native scale, and that Force Full Height adds the delta on top of ratio 1.0. Remote PC clients should render the same size; Echo-only/no-addon clients should stay native without errors.
3. **Panel/slider:** drag, click ticks, and use keyboard/touch; confirm the thumb sits on the tick marks, the active tick is highlighted, only the 24 values can be produced, and the value label plus endpoint labels read correctly at −150, 0 and +80.
4. **Panel ↔ wardrobe:** while unlocked, change/remove the item in Change Clothes and confirm the slider/presence updates within the same session; drag the slider and confirm the matching Change Clothes tile becomes worn without touching other clothing.
5. **Lock:** lock at a non-zero value; attempt to replace and remove it in Change Clothes, via Reset/Naked and from a second account; confirm the item is restored and broadcast while other clothing still changes; unlock and confirm normal changes work again; confirm reset equips 0 cm and unlocks.
6. **Lifecycle:** reload/reconnect/character switch, room changes, native asset reload (`AssetLoadAll`), `AssetBuildDescription` completion, Echo coexistence, role swap/logout cleanup, Active workspace quick-off, and idle console/CPU.
7. **Visual review:** real-browser layout at narrow/wide widths, contrast, focus-visible, reduced motion, forced colors, and thumb/tick pixel alignment.
