# Puppet Size

Status: Task 57 — Echo Height Adjustment integration and repair. App version `0.39.0`, DEV loader `0.23.0` unchanged, manifest v2 (minimum loader `0.22.0`), build `3305204f08e28644`, 21 bundles (3 required startup + branding + 17 lazy controls). 17 focused Puppet Size tests and 875 full-suite tests pass in Node; totals are also in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

Upstream facts were verified read-only against Bondage Club R135 source (gitgud `origin/master` `28690bd9c0e1496cccdc23192416c0d9c3c83ce463`), Echo Clothing Ext `main` `4087c47fca57efae584fb35b90c79f1178d99277` and its live bundle. Echo Clothing Ext is CC BY-NC-SA 4.0 (Echo, 炉子, dynilath, 星涟, 折叠的爱, 爱丽丝, DaBai, Berry, 王木木). Puppet Client reuses only the shared group id, Echo's existing asset names/label convention, group definition fields and the 10 cm = 0.02 ratio convention for compatibility; it copies no Echo source code or image assets. **Live Bondage Club, Echo, BCX, BC+, browser layout and two-account verification are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM/SDK objects only; see section 10.

## 1. Why the old implementation failed

- Task 56 created a separate `PuppetClient_Height` group and `PuppetClient_Height_*` assets. Change Clothes therefore showed a separate **Puppet Size** category, not Echo's existing **🍔Height Adjustment** section (`额外身高_Luzi`). The requirement is one shared section.
- The old wardrobe code treated everything in its group as owned and failed closed on foreign items. It could not adopt Echo's existing 8 height assets, could not coexist with Echo's `缩小地上` / `缩小浮空` tools, and did not reconcile the duplicate group Echo can create when its AssetManager loads after Puppet Client.
- Task 57 scraps the old group, asset names and fail-closed foreign-item rules. Height math is still real (section 4); the old separate system is gone.

## 2. Architecture

```
Echo's shared Height Adjustment group: 额外身高_Luzi
  ├─ 16 added values: −150..−50 cm, 0 cm, +50..+80 cm
  └─ Echo's existing 8 values: −40..−10 cm, +10..+40 cm
       (+ Echo's 缩小地上 / 缩小浮空 when Echo is present, untouched)
        ↓ one worn item = authoritative adjustment
CharacterAppearanceSetHeightModifiers hook adds adjustmentCm × 0.002 to HeightRatio
        ↓
CharacterLoadCanvas builds/draws the character at the adjusted ratio

Puppet Client panel: 24-position slider → puppetSize.set → executor equips matching shared-group item
Lock: executor policy → CharacterLoadCanvas observer re-asserts the locked item through the game path
```

| File | Role |
| --- | --- |
| `Features/Puppet-Size-Shared.js` | Pure shared catalogue and helpers: `ASSET_GROUP = 额外身高_Luzi`, `GROUP_DESCRIPTION = 🍔Height Adjustment`, 24-entry `HEIGHT_ASSETS` (Echo-compatible names, descriptions, `00:`..`23:` sort overrides), strict state validation, formatting, ratio clamp, snapshot sanitiser. Loaded in `runtime-2`. |
| `Features/Puppet-Size-Wardrobe.js` | Adopts/registers the shared Echo group, adds only the 16 missing height assets, reconciles Echo-first/Echo-late duplicates, preserves Echo's tools, restores labels/order, draws empty-path tile previews for the 24 height assets and keeps all 24 visible in Change Clothes. Loaded in `runtime-2` before the adapter. |
| `Features/Puppet-Size-BC.js` | Bondage Club adapter: `CharacterAppearanceSetHeightModifiers` height hook, stateless `read`/`equip`/`remove`, guarded `CharacterLoadCanvas` observer for unlocked adoption and locked enforcement, minimal sync. |
| `Features/Executors/Puppet-Size.js` | Executor `puppet-size`: single logical state owner `{ adjustmentCm, lockEnabled }`, commands `puppetSize.set/clear/get`, presence provider, imposed-record alignment, startup adoption, `get` reconciliation. |
| `Features/Controls/Puppet-Size.js` | Lazy `control-puppet-size` bundle: compact 24-tick workspace and declarative mini. |

## 3. Shared Echo Height Adjustment section and added values

**Verified Echo facts.** Echo defines `{ Group: "额外身高_Luzi", Priority: 10, Default: false, Random: false, BodyCosplay: true, Asset: [] }` with description translations `🍔身高调整` / `🍔Height Adjustment` / `🍔Регулировка высоты`. `AssetGroupAdd` defaults give `Category: "Appearance"`, `AllowNone: true`, `AllowCustomize: true`, `Clothing: false`. Echo registers 8 height assets `身高减40cm`..`身高减10cm`, `身高加10cm`..`身高加40cm` (`Visible: false`, `Random: false`, labels `-40cm`..`+40cm`) plus two non-height tools `缩小地上` and `缩小浮空`. Echo's AssetManager registers through `HookManager.invokeOriginal` (`callOriginal`), which bypasses Mod SDK hooks, and resolves the group through `AssetGroupGet`, so a late Echo load after Puppet Client creates a duplicate group and duplicate objects for the 8 overlapping names.

**24 values and which were added** (`adjustmentCm = -150 + index * 10`):

- Indices 0..10 — **added** (11 values): `-150cm`..`-50cm` → `身高减150cm`..`身高减50cm`.
- Indices 11..14 — Echo originals preserved: `-40cm`..`-10cm` → `身高减40cm`..`身高减10cm`.
- Index 15 — **added** (1 value): `0cm` → `身高0cm` (neutral; Echo has no 0 cm asset).
- Indices 16..19 — Echo originals preserved: `+10cm`..`+40cm` → `身高加10cm`..`身高加40cm`.
- Indices 20..23 — **added** (4 values): `+50cm`..`+80cm` → `身高加50cm`..`身高加80cm`.

Total: 8 Echo originals + 16 added = exactly 24 height values, 10 cm steps, no duplicates.

**Wardrobe behaviour (`Features/Puppet-Size-Wardrobe.js`):**

- **Echo absent:** registers an Echo-compatible `额外身高_Luzi` group (`BodyCosplay: true`, `Priority: 10`, `Default: false`, `Random: false`, `AllowNone: true`, `AllowCustomize: true`, `AllowColorize: false`, `Clothing: false`, description `🍔Height Adjustment`) and all 24 height assets.
- **Echo first:** adopts Echo's group object and its 8 height asset objects by identity, adds only the 16 missing assets, and leaves `缩小地上` / `缩小浮空` untouched.
- **Echo late:** `ensureRegistered()` picks the live group returned by `AssetGroupGet` (Echo's newest group) or the last matching group. It moves our unique assets and any non-height extras into that canonical group, keeps one asset per height name (preferring the newest/Echo object so Echo's registry stays live), removes duplicate height objects from global `Asset`, removes duplicate group objects from `AssetGroup`, repairs `AssetGroupMap`/`AssetMap`, and orders the section as Echo extras first, then the 24 height assets ascending.
- **Asset definitions:** `{ Name, DialogSortOverride: "00:".."23:", Value: 0, Visible: false, Random: false, Wear: true, AllowLock: false }`. Existing Echo height assets keep their object and other fields; Puppet Client only sets `DialogSortOverride`, `Description` and repairs attachments. Labels are Echo-style ASCII `-150cm`..`0cm`..`+80cm`.
- **Availability:** exactly one live shared group with the 24 height assets in ascending order, live in global `Asset` once, resolving through `AssetGroupGet`/`AssetGet`, with correct descriptions/sort and a non-missing label (`MISSING ASSETGROUP DESCRIPTION: ...` is treated as missing). Echo's extra non-height assets are allowed.
- **API:** `GROUP`, `FAMILY`, `GROUP_DESCRIPTION`, `ECHO_EXTRA_NAMES`, `HEIGHT_NAMES`, `ensureRegistered()`, `availability()`, `isAvailable()`, `findItem(character)`, `asset(cm)`, `restoreDescriptions()`, `install(modApi)`. `findItem` returns `{ item, assetName, adjustmentCm, index, known }` for the first shared-group item; Echo tools/unknown names return `known: false, adjustmentCm: null`.
- **Five priority-1000 wardrobe hooks (all removed on `destroy()`):**
  - `AssetLoadAll` — `next(args)` first, then `ensureRegistered()` after a native catalog reset.
  - `AssetBuildDescription` — `next(args)` first, then restore the 24 labels and sort overrides (and a missing group label); Echo tool labels are left to Echo.
  - `DrawAssetPreview` — for the 24 height assets only, draw an empty-path tile with `DrawPreviewBox(x, y, "", description, options)`; everything else chains to `next(args)`.
  - `AppearanceLoad` — `ensureRegistered()` before `next(args)`, so Change Clothes builds its group list from one merged group.
  - `DialogInventoryBuild` — if the focus group is `额外身高_Luzi`, ensures registration before `next(args)`, then after `next(args)` re-adds any missing height assets via `DialogInventoryAdd(C, AppearanceItem.fromAsset(asset), isWorn)` (isWorn true only for the worn item) and `DialogInventorySort()`. This restores Echo's original 8 when Echo's custom-asset filter hides them for a non-Echo-tagged Puppet target. Skips permissions/locks, never adds duplicates or Echo tools.

## 4. Actual height application

- **Why the previous height path was fragile:** Echo's height hook targets `CharacterAppearanceGetCurrentValue("Height", "Zoom")`, which has zero call sites in current BC R135 and is therefore dead. The real pipeline is `CharacterRefresh` → `CharacterLoadCanvas` → `CharacterAppearanceSetHeightModifiers(C)` (sets `C.HeightRatio` from the native Height item's `ZoomModifier`, or `1` when `ForceFullHeight` is on) → `CharacterAppearanceBuildCanvas` → `DrawCharacter` uses `C.HeightRatio`.
- **Puppet Size hook:** priority-1000 `CharacterAppearanceSetHeightModifiers`, calls `next(args)` first. If `args[0]` wears any of the 24 height assets in `额外身高_Luzi` (Echo originals and added values alike), it adds `adjustmentCm × 0.002` to `C.HeightRatio` and clamps to `0.15..2.0` via `Shared.clampHeightRatio`. Zero cm adds nothing; no item, Echo's `缩小地上`/`缩小浮空` or unknown occupants leave the native result untouched. When `Player.VisualSettings.ForceFullHeight` is true BC forces ratio `1` and bypasses height modifiers, so the hook leaves it at `1`. Works for any character (local or remote Puppet Client wearer), has no writes or network, and installs for passive receivers too.
- **Authoritative item, baseline restore:** the worn shared-group item is the only height state. Removing it (or equipping `缩小地上`/`缩小浮空`) removes the delta; BC's native height ratio applies again. Other clothing groups and native Height items are never modified or removed. There is no separate local height system.
- **Adapter reads/writes (`Features/Puppet-Size-BC.js`):** `read()` returns `{ wornAssetName, wornAdjustmentCm, known, hasForeignItem, applied, assetsAvailable, assetsReason, hookActive, supported }`. `equip(cm)` validates the exact step, resolves the live shared asset, replaces whatever occupies `额外身高_Luzi` (including Echo tools) via `InventoryWear(Player, name, "额外身高_Luzi", "Default", null, null, null, false)` (fallback `CharacterAppearanceSetItem`), verifies read-back and rolls back best effort, then performs one `CharacterRefresh(Player, false, false)` inside a suppress guard, one `ServerPlayerAppearanceSync()` and one `ChatRoomCharacterItemUpdate(Player, "额外身高_Luzi")`. `remove()` removes only a recognised height asset; Echo tools/unknown occupants return `{ ok: true, changed: false }` untouched with no refresh or network. No-op equips write and send nothing. Missing APIs or failed writes/sync return explicit errors.

## 5. Executor, lock, reset and state

`Features/Executors/Puppet-Size.js` registers feature module `puppet-size` and owns the only logical state `{ adjustmentCm, lockEnabled }`.

- **Startup:** reads the worn item. A recognised height asset is adopted with `lockEnabled: false` (no write, delete or rewrite; verified imposed records are aligned). Empty slot or Echo tools/unknown stay neutral at 0 cm with the lock off and are never removed.
- **Commands:** `puppetSize.set` (strict exact 24-value validation, explicit equip replaces the group occupant, never auto-locks; a lock toggle on the already-worn item writes nothing), `puppetSize.clear` (Reset: equips neutral `身高0cm` and unlocks when assets are available; when unavailable, falls back to `remove()`, which removes only a recognised height asset and leaves Echo tools untouched), `puppetSize.get` (re-arms hooks, enforces a locked target, adopts unlocked external changes, returns the snapshot).
- **Lock (unlocked):** Change Clothes changes/removals and Echo tool selections are adopted. The priority-900 `CharacterLoadCanvas` post-hook acts only for local `Player` outside controller refreshes, compares the worn key with the last observed/own-write key, and calls `onExternalChange` once: `selected` adopts the known value with the lock off; `removed`/`unknown` (including Echo tools) adopts neutral 0 cm with the lock off. Verified imposed records and presence are aligned; no wardrobe writes or extra network packets occur on adoption.
- **Lock (locked):** `CharacterLoadCanvas` re-asserts the selected height asset through the normal write + refresh + sync path whenever the worn item differs, including over Echo's `缩小地上`/`缩小浮空` or removal. The executor state stays locked at the target; no `onExternalChange` fires and self-refreshes are suppressed so there is no loop. Other clothing groups are unaffected.
- **Unlock:** stops enforcement immediately; the item stays worn and normal Change Clothes changes are adopted again. Reset equips `身高0cm` and unlocks (Active predicate `adjustmentCm !== 0 || lockEnabled` becomes false; Active quick-off sends `puppetSize.clear {}`).
- **Snapshot:** `adjustmentCm, lockEnabled, assetName, equipped, applied, wornAssetName, wornAdjustmentCm, hasForeignItem, assetsAvailable, assetsReason, supported, hookActive, applicationStatus` (`"applied" | "not-applied" | "unavailable"`). `hasForeignItem` is true when a non-height occupant (Echo tool/unknown) is in the shared group.

## 6. Control panel and slider

`Features/Controls/Puppet-Size.js` is the lazy `control-puppet-size` workspace plus mini, retaining the dark aubergine/purple and raspberry/pink style. It has only one compact card: selected value, slider, independent **Lock Them at That Height** toggle and **Reset**.

- **Slider:** reads only `Shared.HEIGHT_ASSETS`. Native range integer index `0..23`, step `1`; `adjustmentCm = -150 + index * 10`; endpoints `−150 cm` and `+80 cm`; no arbitrary values, rounding or coercion. Each step equips the exact matching shared-group asset through `puppetSize.set`.
- **Tick marks:** 24 visible clickable tick buttons aligned with the 16 px thumb inset geometry; one highlighted active tick; clicking a tick selects that exact item. Labels/titles use the Echo-style option labels; selected value uses the U+2212 formatted label. Keyboard ±1/±5/Home/End; drag updates the preview and sends after a 120 ms trailing debounce.
- **Independence:** moving the slider keeps the current lock state (never auto-locks); lock toggle sends the current selection with the new lock value and does not reset the selection; Reset sends `puppetSize.clear {}`.
- **Status/copy:** unavailable message is `Height Adjustment assets are unavailable on the Puppet.`; a non-blocking note `Another item is equipped in the Height Adjustment slot.` shows when a valid snapshot has `hasForeignItem` and is not equipped. Description/labels state that the slider equips the matching item in the shared Height Adjustment wardrobe section. Mini keeps index slider `0..23`, independent lock and explicit Reset.

## 7. Multiplayer and compatibility

- Only stock Bondage Club appearance synchronisation is used: `ServerPlayerAppearanceSync()` + `ChatRoomCharacterItemUpdate(Player, "额外身高_Luzi")` on real changes. No private protocol, no messages for slider movement that does not change the worn item, no messages for lock-only toggles, adoption or remote rendering.
- Puppet Client receivers (with or without Echo) register all 24 assets and compute height by group/name, so they render synced height items (including Echo's original names). Receivers without Puppet Client and Echo-only receivers without Puppet Client do not have the height hook and stay at native scale; BC may drop unknown custom items. This is **NOT TESTED** live.
- Echo's group is `Clothing: false`, `BodyCosplay: true`. Self Change Clothes always lists it; a non-self editor (Puppeteer editing a Puppet) needs the target's `AllowFullWardrobeAccess` and `BlockBodyCosplay !== true` (`WardrobeGroupAccessible` and BC's appearance validation). Under `BlockBodyCosplay` the items are blocked by BC.
- Echo's `DialogInventoryBuild` custom-asset filter can hide its 8 original items (and its 2 tools) in Change Clothes for non-Echo-tagged Puppet targets; Puppet Client's post-hook restores all 24 height items in sorted order with the real worn flag. Echo's `缩小地上`/`缩小浮空` are intentionally left to Echo's own filter/validation on that non-tagged-target view (they remain available for self and Echo-tagged targets, and are never modified or removed by Puppet Client). Echo's own `enableFromModUserValidation` can still reject removal/swapping Echo's 8 registered items when the source character is not Echo-tagged; this is Echo's behaviour and cannot be fixed from outside.
- `AssetLoadAll` rebuilds Puppet Client's 24 height items; Echo's two tool assets are Echo's responsibility to re-register. If Echo finishes loading after Change Clothes is already open, reopen Change Clothes (or the panel `get` retry) so the merge runs.
- Future BC versions that revive `CharacterAppearanceGetCurrentValue` would make Echo's own hook add a `ZoomModifier` for Echo's 8 original names while Puppet Client's hook adds the HeightRatio delta, causing double height for those 8; current R135 has zero call sites.
- Echo licence/attribution: CC BY-NC-SA 4.0; see the header of this file.

## 8. Performance and idle cost

- **7 hooks total**, all removed on `destroy()`: 5 in `Puppet-Size-Wardrobe.js` (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild`, all priority 1000) and 2 in `Puppet-Size-BC.js` (`CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900).
- No dependency added; no polling, loop, permanent timer, DOM observer, rAF, global listener or new network protocol. The only timer is the control's 120 ms trailing slider debounce.
- Lazy per-feature bundle, manifest v2, SHA-256 verification, deferred loading, schema 3, protocol `PUPPET/1` and runtime contract 1 are preserved. Build `3305204f08e28644` (`0.39.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 659,973; `control-puppet-size` 26,257; required startup 912,597; total bundles 1,390,035; 21 bundles.

## 9. Build and tests

- Focused suites: `Tests/PuppetSize.test.js` 8, `Tests/PuppetSizeUI.test.js` 5, `Tests/PuppetSizeMultiplayer.test.js` 2, `Tests/PuppetSizePerformance.test.js` 2 = 17 tests (shared harnesses `Tests/PuppetSizeHarness.js`, `Tests/PuppetSizeUIHarness.js`). They cover the shared Echo group alone, Echo-first adoption and Echo-late duplicate merge, Echo tool preservation, dialog restore, all 24 heights (Echo originals included), lock over Echo tools, `身高0cm` Reset, unavailable fallback leaving Echo tools, single-group sync, UI ticks/lock/foreign note, 7-hook lifecycle and static no-polling guards.
- Full `npm test`: **875 pass / 0 fail** across the same 93 test files. All automated tests use Node VM, mocked Bondage Club/Mod SDK/network objects and a fake DOM; they do not prove assets appear or render in live Bondage Club.

## 10. Real-game checks still required (NOT TESTED here)

1. **Echo shared section:** open Appearance → Change Clothes with Echo installed (and without Echo). Confirm there is exactly one **🍔Height Adjustment** section (no duplicate, no separate **Puppet Size** group), all 24 height tiles `-150cm` … `0cm` … `+80cm` appear exactly once in order, Echo's original 8 are not duplicated, Echo's `缩小地上`/`缩小浮空` remain present and work, and no preview placeholder/console error appears.
2. **Puppet-target Change Clothes:** with a Puppeteer opening the Puppet's Change Clothes (target not Echo-tagged, with/without `AllowFullWardrobeAccess` and `BlockBodyCosplay`), confirm all 24 height items remain visible after Echo's custom-asset filter, selecting one replaces only the shared-group occupant, and other clothing/restraints remain untouched.
3. **Height:** confirm each of the 24 items (including Echo's original 8) visibly scales the character by 10 cm = 0.02 HeightRatio on top of native height; neutral `0cm` leaves native height; removing the item or equipping `缩小地上`/`缩小浮空` restores baseline; `ForceFullHeight` stays at 1.0; other clothing and native Height items are unaffected.
4. **Panel/slider:** drag, click every tick, keyboard/touch; confirm 24 tick marks align with the thumb, one active tick is highlighted, only the 24 values are produced, and labels read `−150 cm`, `0 cm`, `+80 cm`. Confirm the panel adopts Change Clothes selections/removals and reflects a non-height Echo occupant with the note.
5. **Lock/reset:** Lock ON must re-assert the selected height item after Change Clothes replacement/removal, Echo tool selection or room sync while other clothing still changes; Lock OFF stops enforcement and adopts external changes; Reset equips `身高0cm` and unlocks; a locked Echo tool occupant is replaced by the locked target.
6. **Multiplayer:** two accounts (Puppet Client with/without Echo, Echo-only and no-addon receivers) confirm synced appearance renders and no feedback loops; Echo-only/no-addon receivers stay at native height; only real changes emit one account sync and one shared-group room update.
7. **Lifecycle/Echo timing:** Echo loaded before and after Puppet Client, `AssetLoadAll` reload, `AssetBuildDescription` pass, reload/reconnect, character switch, role swap/logout cleanup, Active workspace quick-off, idle console/CPU, and real-browser tick alignment/contrast at narrow and wide widths.
