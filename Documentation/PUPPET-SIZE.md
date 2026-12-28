# Puppet Size

Status: Task 58 — unified Echo height-lookup extension. App version `0.40.0`, DEV loader `0.23.0` unchanged, manifest v2 (minimum loader `0.22.0`), build `d5c404c28b708378`, 21 bundles (3 required startup + branding + 17 lazy controls). 19 focused Puppet Size tests and 877 full-suite tests pass in Node; totals are also in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

Upstream facts were verified read-only against Bondage Club R135 source (bondageeurope R135 live files and gitgud `origin/master` `28690bd9c0e1496cccdc23192416c0d9c3c83ce463`) and Echo Clothing Ext `main` `4087c47fca57efae584fb35b90c79f1178d99277` (release `201c3c88`, same `缩小.js`). Echo Clothing Ext is CC BY-NC-SA 4.0 (Echo, 炉子, dynilath, 星涟, 折叠的爱, 爱丽丝, DaBai, Berry, 王木木). Puppet Client reuses only the shared group id, Echo's existing asset names/label convention, group definition fields and the 10 cm = 0.02 ratio convention for compatibility; it copies no Echo source code or image assets. **Live Bondage Club, Echo, BCX, BC+, browser layout and two-account verification are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM/SDK objects only; see section 11.

## 1. Why the custom items did not behave like Echo's originals

- Echo's working reference is private in `src/components/工具/缩小.js`: `assetAdjustments` maps its 8 height names (`身高加/减10..40cm`) to `ZoomModifier` ±0.02..±0.08, and its only height application code is a `HookManager.progressiveHook("CharacterAppearanceGetCurrentValue")` (default priority 1) that returns `ret + ZoomModifier` when `args[1] === "Height" && args[2] === "Zoom" && typeof ret === "number"`. Echo's lookup never contained the 16 added Puppet Client names.
- **The key live fact:** in Bondage Club R135, `CharacterAppearanceGetCurrentValue` exists only as a definition in `Screens/Character/Appearance/Appearance.js`; a scan of all 279 live JS files found **zero call sites** (upstream changelog #6471 removed all uses in R131). Echo's hook is therefore dormant in live R135. Live `CharacterGetHeight(C)` reads only `InventoryGet(C, "Height")?.Asset.ZoomModifier ?? 1` (clamped 0..1), and `CharacterAppearanceSetHeightModifiers(C)` sets `C.HeightRatio` from it (or 1 under `ForceFullHeight`).
- Echo's 8 assets carry only `{ Name, Visible: false, Random: false }`; they have no `Zoom`/`ZoomModifier` metadata. Current BC `AssetAdd` maps `AssetDef.Zoom` to `ZoomModifier` clamped to `0.9..1.0`, and only the native `Height` group's `ZoomModifier` is read by `CharacterGetHeight`. Adding a `ZoomModifier` field to custom assets is not a supported mechanism.
- The previous Task 57 adapter applied a separate Puppet Client delta on `CharacterAppearanceSetHeightModifiers` for all 24 names, but it did not participate in Echo's effective `CharacterAppearanceGetCurrentValue` lookup. On BC ≤ R130 (or a fork that still calls that function) the 16 custom names had no modifier in that lookup, while Echo's original 8 received Echo's private modifier; any consumer of that lookup saw different results. That divergence is the precise source-level cause addressed here.
- On live R135, Echo's own height hook does nothing. Puppet Client's live hook is the height stage for all 24 names (Node VM verified; live NOT TESTED). If an Echo original appears to work in live R135 while a custom item does not, the difference must come from registration/visibility, another mod, or an older BC client — not from Echo's dead hook. This is stated honestly rather than claiming an unverified live reproduction.
- **Scope of this change:** Task 58 aligns the legacy/fork `CharacterAppearanceGetCurrentValue` path and hardens the live stage; it does not reproduce or prove a live R135 custom-vs-Echo difference. If a custom item still fails on live R135 where Echo originals work, inspect asset registration/`findItem` identity and the change path next, not this dead lookup.

## 2. Architecture and one authoritative mapping

```
Echo's shared Height Adjustment group: 额外身高_Luzi
  ├─ 16 added values: −150..−50 cm, 0 cm, +50..+80 cm
  ├─ Echo's existing 8 values: −40..−10 cm, +10..+40 cm
  └─ Echo's 缩小地上 / 缩小浮空 when Echo is present (untouched)
        ↓ one worn item = authoritative adjustment; Shared.HEIGHT_ASSETS is the only table
Stage 1 (Echo's effective lookup, legacy BC ≤ R130): CharacterAppearanceGetCurrentValue(C,"Height","Zoom")
  priority-1000 hook → native Height ZoomModifier + shared zoomModifier (all 24 names, unclamped)
        ↓
Stage 2 (live BC R135): CharacterAppearanceSetHeightModifiers(C)
  priority-1000 post-hook → Shared.resolveHeightRatio(base, name) once, only if Stage 1 did not already apply
        ↓
CharacterLoadCanvas draws at C.HeightRatio
```

`Features/Puppet-Size-Shared.js` entries now carry `zoomModifier = adjustmentCm × 0.002` (and the identical `deltaRatio` alias): `-150 → -0.30` … `-10 → -0.02`, `0 → 0`, `+10 → +0.02` … `+80 → +0.16`. It exports `NATIVE_HEIGHT_GROUP = "Height"`, `zoomModifierForAssetName(name)`, `withZoomModifier(baseZoom, name)` (unclamped `base + modifier`, `null` for unknown/non-finite) and `resolveHeightRatio(baseRatio, name)` (clamped `0.15..2.0`). There is no second formula; both stages call these helpers.

| File | Role |
| --- | --- |
| `Features/Puppet-Size-Shared.js` | Single authoritative 24-entry table (`index`, `adjustmentCm`, `assetName`, `description`, `zoomModifier`, `deltaRatio`), modifier lookup/resolver helpers, strict state validation, clamping, formatting, snapshot sanitiser. Loaded in `runtime-2`. |
| `Features/Puppet-Size-Wardrobe.js` | Adopts/registers the shared Echo group, adds only the 16 missing assets, reconciles Echo-first/Echo-late duplicates, preserves Echo tools, repairs labels/order/maps, empty-path previews, Change Clothes restore. Loaded in `runtime-2` before the adapter. |
| `Features/Puppet-Size-BC.js` | Bondage Club adapter: Echo-compatible `CharacterAppearanceGetCurrentValue` extension, `CharacterAppearanceSetHeightModifiers` height hook, stateless `read`/`equip`/`remove`, guarded `CharacterLoadCanvas` observer, minimal sync. |
| `Features/Executors/Puppet-Size.js` | Executor `puppet-size`: single logical state `{ adjustmentCm, lockEnabled }`, commands `puppetSize.set/clear/get`, presence provider, imposed-record alignment, startup adoption, `get` reconciliation. |
| `Features/Controls/Puppet-Size.js` | Lazy `control-puppet-size` bundle: compact 24-tick workspace and mini. |

## 3. Exact 24-value mapping and added assets

`adjustmentCm = -150 + index * 10`; Echo's convention is 10 cm = 0.02 Zoom / HeightRatio (`0.002` per cm).

| Index | Adjustment | Asset name | Status | zoomModifier |
|---:|---:|---|---|---:|
| 0..10 | −150..−50 cm | `身高减150cm`..`身高减50cm` | **added** (11) | −0.30..−0.10 |
| 11..14 | −40..−10 cm | `身高减40cm`..`身高减10cm` | Echo original | −0.08..−0.02 |
| 15 | 0 cm | `身高0cm` | **added** (1) | 0.00 |
| 16..19 | +10..+40 cm | `身高加10cm`..`身高加40cm` | Echo original | +0.02..+0.08 |
| 20..23 | +50..+80 cm | `身高加50cm`..`身高加80cm` | **added** (4) | +0.10..+0.16 |

Total: 8 Echo originals + 16 added = exactly 24 height assets in the one shared group, 10 cm steps, labels `-150cm`..`0cm`..`+80cm`, `DialogSortOverride` `"00:".."23:"`. No per-asset `Zoom`/`ZoomModifier` fields are set on custom assets (current BC clamps and only reads them for the native `Height` group); the effective modifier comes from the Shared table by asset name. The modifiers are Echo-style Zoom units, not literal centimetre values.

**Wardrobe behaviour (`Features/Puppet-Size-Wardrobe.js`):**

- **Echo absent:** registers an Echo-compatible `额外身高_Luzi` group (`BodyCosplay: true`, `Priority: 10`, `Default: false`, `Random: false`, `AllowNone: true`, `AllowCustomize: true`, `AllowColorize: false`, `Clothing: false`, description `🍔Height Adjustment`) and all 24 height assets.
- **Echo first:** adopts Echo's group object and its 8 height asset objects by identity, adds only the 16 missing assets, leaves `缩小地上` / `缩小浮空` untouched.
- **Echo late:** `ensureRegistered()` picks the live group returned by `AssetGroupGet` (Echo's newest group) or the last matching group. It moves unique assets and non-height extras into that canonical group, keeps one asset per height name (preferring the newest/Echo object so Echo's registry stays live), removes duplicate height objects from global `Asset` and duplicate groups from `AssetGroup`, repairs `AssetGroupMap`/`AssetMap`, and orders the section as Echo extras first, then the 24 height assets ascending. Failed partial registration rolls back created assets from global `Asset`, `AssetMap` and every group's `Asset` list.
- **Asset definitions:** `{ Name, DialogSortOverride, Value: 0, Visible: false, Random: false, Wear: true, AllowLock: false }`. Existing Echo height assets keep their object and other fields; Puppet Client only sets `DialogSortOverride`, `Description` and repairs attachments.
- **Availability:** exactly one live shared group with the 24 height assets in ascending order, live in global `Asset` once, resolving through `AssetGroupGet`/`AssetGet`, with correct descriptions/sort and a non-missing label. Echo's extra non-height assets are allowed.
- **Five priority-1000 wardrobe hooks (all removed on `destroy()`):** `AssetLoadAll` (re-register after catalog reset), `AssetBuildDescription` (restore 24 labels/sort and a missing group label), `DrawAssetPreview` (empty tile for the 24 only), `AppearanceLoad` (ensure/reconcile before `next`), `DialogInventoryBuild` (ensure before `next`, then restore missing height rows for the shared group in sorted order with the real worn flag after Echo's custom-asset filter; skips permissions/locks and Echo tools).

## 4. Unified height resolution and duplicate-application prevention

### Stage 1 — extended Echo lookup (`CharacterAppearanceGetCurrentValue`, priority 1000)

- Installed only when the global function exists (live R135 defines it; optional, not required for `supported`/`hooksActive`). Removed on `destroy()`. Echo's hook remains at priority 1; higher priority runs first and outermost post-code runs last.
- Handler calls `next(args)` first. It acts only when `args[1] === "Height" && args[2] === "Zoom"`, the character is an object, `ForceFullHeight` is not true, and the character wears a recognised shared-group height asset (`known === true`).
- Base = the native `Height` group item's `Asset.ZoomModifier` (via `InventoryGet(character, "Height")`, falling back to an `Appearance` scan; when no numeric native zoom exists the base is `1`, matching BC `CharacterGetHeight`'s default). The handler never reuses `next(args)`'s numeric result as the base, because Echo's priority-1 hook may already have added its modifier there. It returns `Shared.withZoomModifier(base, assetName)` — **unclamped**, matching Echo's `ret + ZoomModifier`.
- Because ours is outermost, for all 24 recognised names this return value replaces Echo's private sum; Echo's 8 originals still receive native base + the same ±0.08..0.02 value once, and the 16 custom names now resolve through the same lookup. They can never add together.
- Echo's tools (`缩小地上`, `缩小浮空`), unknown occupants, other groups/types and non-wearers return `next(args)`'s result unchanged, so Echo's `OverrideZoom: 0.3` for its tools is preserved.
- `ForceFullHeight` returns the original result.

### Stage 2 — live BC R135 height stage (`CharacterAppearanceSetHeightModifiers`, priority 1000)

- Handler calls `next(args)` first while marking `computing` for the character. BC sets `C.HeightRatio` from the native Height item (or 1 under `ForceFullHeight`).
- If the Stage 1 lookup ran during this computation, the handler records the value it returned. After `next`, it skips only if `C.HeightRatio` matches BC's 0..1-clamped consumption of that value **and differs from BC's native-only result** (native `Height` zoom clamped 0..1, default 1). If both coincide (native base 1.0 with a positive modifier), consumption cannot be distinguished from a third-party inspection call, so Stage 2 applies the shared resolver; an inspection call therefore cannot suppress the modifier. In that ambiguous legacy base-1.0 positive case Stage 2 yields the full modifier (e.g. 1.02 for +10 cm) instead of BC's legacy 0..1 clamp.
- Otherwise, for a recognised height asset with `adjustmentCm !== 0`, it computes `Shared.resolveHeightRatio(base, assetName)` from the BC-produced base ratio (clamp `0.15..2.0`) and writes `C.HeightRatio` once. `ForceFullHeight` leaves ratio 1; `0 cm`, Echo tools and unknown occupants are untouched.
- Result: exactly one application per render on both paths — legacy BC consumes Stage 1 and Stage 2 skips; live R135 never calls Stage 1 and Stage 2 applies once. No accumulation on item switches; removing the item restores the native base on the next render; no local cache stores a ratio.

### Clamping, range and rendering limits

- **Live R135 (no 0..1 clamp in the height hook):** native Height base is 0.9..1.0, so −150 cm gives 0.60..0.70 and +80 cm gives 1.06..1.16; the Shared clamp 0.15..2.0 is never reached by valid combinations. Removing the item restores the native base.
- **BC chat-room viewport:** BC R135 `DrawCharacter` forces `YCutOff` in chat rooms; taller-than-1.0 avatars are top-cropped by BC's fixed 1000 px body area (about 138 px at 1.16). Non-chat views scale the full body around the floor. This is BC's rendering design, not a modifier clamp, and is NOT TESTED visually here.
- **Legacy BC ≤ R130:** `CharacterGetHeight` clamps the lookup result to 0..1, so positive totals above 1.0 are clamped as Echo's original items were, except the ambiguous native-base-1.0 + positive case where Stage 2 applies the full value (see above). Legacy behaviour is inferred from the R131 changelog removal and modeled in the harness; R130 source was not available to verify it live.
- `ForceFullHeight` keeps 1 for both stages.

## 5. Executor, lock, reset and state

`Features/Executors/Puppet-Size.js` registers feature module `puppet-size` and owns the only logical state `{ adjustmentCm, lockEnabled }`.

- **Startup:** reads the worn item. A recognised height asset is adopted with `lockEnabled: false` in memory only — no item write, delete, or imposed-record rewrite, because Puppet-Core `restorePersistedCommands()` runs immediately after composition and must replay any saved enabled record (including a saved lock) from its original payload. Empty slot or Echo tools/unknown stay neutral and are never removed.
- **Commands:** `puppetSize.set` (strict exact 24-value validation, replaces the shared-group occupant, never auto-locks; lock toggle on the already-worn item writes nothing), `puppetSize.clear` (Reset: equips `身高0cm` and unlocks when assets are available; unavailable fallback calls `remove()` which removes only a recognised height asset), `puppetSize.get` (re-arms hooks, enforces a locked target, adopts unlocked external changes, returns the snapshot).
- **Lock (unlocked):** Change Clothes changes/removals and Echo tool selections are adopted. The priority-900 `CharacterLoadCanvas` post-hook acts only for local `Player` outside controller refreshes, compares the worn key with the last observed/own-write key, and calls `onExternalChange` once: `selected` adopts the known value with the lock off; `removed`/`unknown` adopts neutral 0 cm lock-off. Alignment of persisted imposed records now touches only verified **enabled** records whose saved payload does not lock the height; disabled records (puppeteer Reset/stop) are never resurrected. Adoption sends no wardrobe writes or extra network packets.
- **Lock (locked):** `CharacterLoadCanvas` re-asserts the selected height asset through the normal write + refresh + sync path whenever the worn item differs, including over Echo's `缩小地上`/`缩小浮空` or removal. State stays locked at the target; no `onExternalChange` fires and self-refreshes are suppressed so no loop occurs. Other clothing groups are unaffected.
- **Unlock:** stops enforcement immediately; the item stays worn and normal Change Clothes changes are adopted again. Reset equips `身高0cm` and unlocks (Active predicate `adjustmentCm !== 0 || lockEnabled` becomes false; Active quick-off sends `puppetSize.clear {}`).
- **Snapshot:** `adjustmentCm, lockEnabled, assetName, equipped, applied, wornAssetName, wornAdjustmentCm, hasForeignItem, assetsAvailable, assetsReason, supported, hookActive, applicationStatus` (`"applied" | "not-applied" | "unavailable"`).

## 6. Control panel and slider

`Features/Controls/Puppet-Size.js` is the lazy `control-puppet-size` workspace plus mini, retaining the dark aubergine/purple and raspberry/pink style. It has only one compact card: selected value, slider, independent **Lock Them at That Height** toggle and **Reset**. The panel never calculates or applies height math; it sends `puppetSize.set` for the selected shared asset.

- **Slider:** reads only `Shared.HEIGHT_ASSETS`. Native range integer index `0..23`, step `1`; `adjustmentCm = -150 + index * 10`; endpoints `−150 cm` and `+80 cm`; no arbitrary values. Each step equips the exact matching asset through `puppetSize.set`.
- **Tick marks:** 24 visible clickable tick buttons aligned with the native range thumb travel; one highlighted active tick; clicking selects that exact item. The range, and both WebKit and Firefox thumb pseudo-elements now use `box-sizing: border-box` so the 2 px-bordered 16 px thumb has an exact 16 px outer width and its centre travel matches the tick formula `calc(var(--ps-thumb)/2 + (100% - var(--ps-thumb)) * index/23)`. Labels/titles use Echo-style option labels; selected value uses the U+2212 formatted label. Keyboard ±1/±5/Home/End; drag updates the preview and sends after a 120 ms trailing debounce.
- **Independence:** moving the slider keeps the current lock state (never auto-locks); lock toggle sends the current selection with the new lock value and does not reset the selection; Reset sends `puppetSize.clear {}`.
- **Status/copy:** unavailable message is `Height Adjustment assets are unavailable on the Puppet.`; a non-blocking note `Another item is equipped in the Height Adjustment slot.` shows when a valid snapshot has `hasForeignItem` and is not equipped. Mini keeps index slider `0..23`, independent lock and explicit Reset.

## 7. Multiplayer and compatibility

- Only stock Bondage Club appearance synchronisation is used: `ServerPlayerAppearanceSync()` + `ChatRoomCharacterItemUpdate(Player, "额外身高_Luzi")` on real changes. No private protocol, no messages for unchanged selection, lock-only toggles, adoption or remote rendering.
- Puppet Client receivers (with or without Echo) register all 24 assets and resolve height by shared-table asset name, so they render synced height items (Echo originals and custom names alike). Receivers without Puppet Client stay at native scale unless they install the separate [Echo Puppet Size Compat](ECHO-COMPAT.md) userscript (`Echo-Compat/Echo-Puppet-Size-Compat.user.js`), which registers the 16 missing height assets for Echo-only receivers and applies the same shared height table without Puppet Client state; receivers with neither addon stay native and BC may drop unknown custom items. This is **NOT TESTED** live.
- Echo's group is `Clothing: false`, `BodyCosplay: true`. Self Change Clothes always lists it; a non-self editor needs the target's `AllowFullWardrobeAccess` and `BlockBodyCosplay !== true`. Under `BlockBodyCosplay` BC blocks these items.
- Echo's `DialogInventoryBuild` custom-asset filter can hide its 8 original items (and tools) for non-Echo-tagged Puppet targets; Puppet Client's post-hook restores all 24 height items in sorted order with the real worn flag. Echo's `缩小地上`/`缩小浮空` are intentionally left to Echo's own filter/validation on that view. Echo's `enableFromModUserValidation` can still reject removing/swapping Echo's 8 registered items when the source character is not Echo-tagged; that is Echo's own behaviour and cannot be fixed from outside.
- `AssetLoadAll` rebuilds Puppet Client's 24 height items; Echo's two tools are Echo's responsibility to re-register. If Echo finishes loading after Change Clothes is already open, reopen Change Clothes (or panel `get`) so the merge runs.
- On R135 `缩小地上` is only `Effect: [E.Slow]`; Echo's `OverrideZoom: 0.3` for tools is reachable only where `CharacterAppearanceGetCurrentValue` is still called (preserved by our pass-through), not in stock R135. `缩小浮空` still works natively via its `OverrideHeight` metadata.
- Higher-priority third-party hooks on either function can still change results; BCX/BC+ coexistence is NOT TESTED.
- Echo licence/attribution: CC BY-NC-SA 4.0.

## 8. Performance and idle cost

- **8 hooks total**, all removed on `destroy()`: 5 in `Puppet-Size-Wardrobe.js` (`AssetLoadAll`, `AssetBuildDescription`, `DrawAssetPreview`, `AppearanceLoad`, `DialogInventoryBuild`, all priority 1000) and 3 in `Puppet-Size-BC.js` (`CharacterAppearanceGetCurrentValue` 1000, `CharacterAppearanceSetHeightModifiers` 1000, `CharacterLoadCanvas` 900).
- No dependency added; no polling, loop, permanent timer, DOM observer, rAF, global listener or new network protocol. The only timer is the control's 120 ms trailing slider debounce. WeakSet/WeakMap markers are per-character and never retained.
- Lazy per-feature bundle, manifest v2, SHA-256 verification, deferred loading, schema 3, protocol `PUPPET/1` and runtime contract 1 are preserved. Build `d5c404c28b708378` (`0.40.0`): bootstrap 8,493; runtime-1 244,131; runtime-2 661,886; `control-puppet-size` 26,323; required startup 914,510; total bundles 1,392,014; 21 bundles.

## 9. Build and tests

- Focused suites: `Tests/PuppetSize.test.js` 10, `Tests/PuppetSizeUI.test.js` 5, `Tests/PuppetSizeMultiplayer.test.js` 2, `Tests/PuppetSizePerformance.test.js` 2 = 19 tests (shared harnesses `Tests/PuppetSizeHarness.js`, `Tests/PuppetSizeUIHarness.js`). They cover the shared Echo group alone, Echo-first adoption and Echo-late merge, Echo tools, dialog restore, all 24 exact modifiers, live-R135 application once, a non-consuming `CharacterAppearanceGetCurrentValue` inspection call during `CharacterAppearanceSetHeightModifiers` (including the native-base-1.0 collision), switch/removal non-accumulation, the BC ≤ R130 legacy `CharacterAppearanceGetCurrentValue` path with a simulated priority-1 Echo hook (all 24 names once, no double for Echo originals, Echo `OverrideZoom` preserved), unknown/tool pass-through, `ForceFullHeight`, imposed-record startup/adoption guards, lock over Echo tools, `身高0cm` Reset, unavailable fallback, single-group sync, UI ticks/lock/foreign note, 8-hook lifecycle and static no-polling guards.
- Full `npm test`: **912 pass / 0 fail** across 97 test files, including the 35 Task 59 Echo-compat tests (`Tests/EchoPuppetSizeCompat*.test.js`, not Puppet Client feature tests). All automated tests use Node VM, mocked Bondage Club/Mod SDK/network objects and a fake DOM; they do not prove assets appear or render in live Bondage Club.

## 10. Changes in Task 58

- `Features/Puppet-Size-Shared.js`: added per-entry `zoomModifier` (identical `deltaRatio` alias), `NATIVE_HEIGHT_GROUP`, `zoomModifierForAssetName`, `withZoomModifier`, `resolveHeightRatio`; header updated.
- `Features/Puppet-Size-BC.js`: added the optional priority-1000 `CharacterAppearanceGetCurrentValue` extension, removed local delta/clamp math in favour of Shared, added the per-character consumed-lookup check to prevent double application on legacy BC while ensuring an inspection call cannot suppress the modifier (skip only when BC's ratio matches the clamped pending value and differs from native-only), fixed the lookup base to native zoom with default 1 (never Echo-modified `next` result), kept R135 `CharacterAppearanceSetHeightModifiers` single application, updated lifecycle/cleanup and header.
- `Features/Puppet-Size-Wardrobe.js`: failed partial registration now also removes created asset objects from every group's `Asset` list.
- `Features/Executors/Puppet-Size.js`: startup no longer rewrites imposed records (restore ordering); runtime adoption aligns only enabled unlocked records.
- `Features/Controls/Puppet-Size.js`: `box-sizing: border-box` on the range and both thumb pseudo-elements to match the 24-tick geometry.
- `Tests/PuppetSizeHarness.js`: mock `CharacterAppearanceGetCurrentValue`, optional `legacyLookup` mode, simulated Echo priority-1 hook; tests and hook-count assertions updated.

## 11. Real-game checks still required (NOT TESTED here)

1. **Echo shared section:** open Appearance → Change Clothes with Echo installed (and without Echo). Confirm exactly one **🍔Height Adjustment** section (no duplicate, no separate **Puppet Size** group), all 24 height tiles `-150cm` … `0cm` … `+80cm` appear exactly once in order, Echo's original 8 are not duplicated, Echo's `缩小地上`/`缩小浮空` remain present, and no preview placeholder/console error appears.
2. **Puppet-target Change Clothes:** with a Puppeteer opening the Puppet's Change Clothes (non-Echo-tagged target, with/without `AllowFullWardrobeAccess` and `BlockBodyCosplay`), confirm all 24 height items remain visible after Echo's filter, selecting one replaces only the shared-group occupant, and other clothing/restraints remain untouched.
3. **Height:** in live R135 confirm every one of the 24 items visibly scales the character by 10 cm = 0.02 HeightRatio on top of native height; neutral `0cm` leaves native height; removing the item or equipping `缩小地上`/`缩小浮空` restores baseline; `ForceFullHeight` stays 1.0; positive values above +40 cm are not clamped in `C.HeightRatio` (note BC chat-room top-crop; check room and non-chat views); other clothing and native Height items are unaffected. If testing a BC ≤ R130 client/fork, confirm Echo originals and custom names both apply once through `CharacterAppearanceGetCurrentValue` and Echo tools keep `OverrideZoom`.
4. **Panel/slider:** drag, click every tick, keyboard/touch; confirm 24 tick marks align with the thumb, one active tick is highlighted, only the 24 values are produced, and labels read `−150 cm`, `0 cm`, `+80 cm`. Confirm the panel adopts Change Clothes selections/removals and shows the non-height Echo occupant note.
5. **Lock/reset:** Lock ON re-asserts the selected height item after Change Clothes replacement/removal, Echo tool selection or room sync while other clothing still changes; Lock OFF stops enforcement and adopts external changes; Reset equips `身高0cm` and unlocks; a locked Echo tool occupant is replaced by the locked target; a re-login restores a saved locked record rather than rewriting it at startup.
6. **Multiplayer:** two accounts (Puppet Client with/without Echo, Echo-only and no-addon receivers) confirm synced appearance renders and no feedback loops; Echo-only/no-addon receivers stay at native height; only real changes emit one account sync and one shared-group room update.
7. **Lifecycle/Echo timing:** Echo loaded before and after Puppet Client, `AssetLoadAll` reload, `AssetBuildDescription` pass, reload/reconnect, character switch, role swap/logout cleanup, Active workspace quick-off, idle console/CPU, and real-browser tick alignment/contrast at narrow and wide widths.
8. **Echo-only receiver (Task 59):** on a receiver with Echo Clothing Ext + the separate [Echo Puppet Size Compat](ECHO-COMPAT.md) userscript and **no** Puppet Client, confirm the shared group shows all 24 heights plus Echo tools, a Puppet Client sender's selected height renders remotely and locally at the expected scale, removal restores native height, and repeated changes do not accumulate. With both extensions installed, confirm the userscript stays inactive/dormant and Puppet Client applies height once. **NOT TESTED** live.
