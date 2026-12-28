# Echo Puppet Size Compat

Status: Task 59 — standalone receiver compatibility extension for **Echo Clothing Ext** users who do **not** have Puppet Client installed. Deliverable version `1.0.0`; built userscript `Echo-Compat/Echo-Puppet-Size-Compat.user.js` (29,302 bytes at the last build). Puppet Client itself is unchanged (app `0.40.0`, build `d5c404c28b708378`, `dist/` untouched). See [PUPPET-SIZE.md](PUPPET-SIZE.md) for Puppet Size's own slider, lock, reset and sender behaviour.

**Live Bondage Club, live Echo, two-account multiplayer, browser layout and visual checks are NOT TESTED in this environment.** All evidence is source-level verification against published Bondage Club R135 and Echo Clothing Ext code plus Node VM tests with mocked game/Mod SDK objects. See section 9.

## 1. Purpose and scope

Puppet Client's Puppet Size feature gives the Puppet 24 height adjustments in Echo Clothing Ext's shared **🍔Height Adjustment** group (`额外身高_Luzi`): −150 cm through +80 cm in 10 cm steps. The controller keeps using Puppet Client's existing slider, Lock and Reset. This extension exists only because standard Echo Clothing Ext receivers cannot see or render the extended values on live Bondage Club R135.

The extension is a small, separately distributed receiver patch. It:

- registers the 16 missing height assets in Echo's existing group and keeps Echo's 8 original height assets and its utility items (`缩小地上`, `缩小浮空`) intact;
- renders all 24 height values for local and remote characters using the shared height table;
- backs off when Puppet Client is installed so exactly one system applies height modifiers;
- needs no Puppet Client UI, executor, storage, state, hooks or control messages on the receiver. The equipped appearance asset alone determines the height.

It is **not** an Echo release, does **not** modify Echo, and adds no new network protocol.

## 2. Root cause of the Echo-only receiver limitation

- Echo Clothing Ext registers only its 8 original height assets (`身高减40cm`..`身高减10cm`, `身高加10cm`..`身高加40cm`) and 2 utility items (`缩小地上`, `缩小浮空`) in group `额外身高_Luzi`. Its only height code is a priority-1 `CharacterAppearanceGetCurrentValue` hook adding `ZoomModifier` for those 8 names and `OverrideZoom: 0.3` for tools.
- In Bondage Club R135, `CharacterAppearanceGetCurrentValue` exists only as a definition in `Screens/Character/Appearance/Appearance.js` and has **zero call sites**. Echo's only height hook is therefore dormant. Live `CharacterAppearanceSetHeightModifiers(C)` sets `C.HeightRatio = Player.VisualSettings.ForceFullHeight ? 1 : CharacterGetHeight(C)`, and `CharacterGetHeight(C)` reads only the native `Height` item's `ZoomModifier` clamped to `0..1` (default `1`). Stock Echo cannot render any height item on R135, including its own originals.
- The 16 extended height assets are not registered at all by stock Echo. In stock appearance sync, `ServerBundledItemToAppearanceItem` returns `null` when `AssetGet(family, group, name)` fails; the receiver marks the item `unknownAsset`, rejects the add/change, and drops it (or turns the diff into a removal).

Echo upstream facts verified read-only: repository `SugarChain-Studio/echo-clothing-ext`, `main`/`beta` commit `4087c47fca57efae584fb35b90c79f1178d99277`, release commit `201c3c88d385023daaad4610fc546bf9c0e31859`, live bundle `bc-cloth.js` → `main-B2W5UY4F.js` with mod name `服装拓展` version `1.136.13`; `@sugarch/bc-asset-manager` 1.4.9, `@sugarch/bc-mod-hook-manager` 0.3.5, `bondage-club-mod-sdk` 1.2.0. Bondage Club R135 source was checked at bondage-europe (`R135/BondageClub`).

## 3. Deliverable files and build

| File | Role |
| --- | --- |
| `Echo-Compat/src/shared.js` | Standalone 24-entry table and O(1) helpers (`window.EchoPuppetSizeCompatShared`): `zoomModifier = cm × 0.002` (−0.30..+0.16), `withZoomModifier`, `resolveHeightRatio`, lookup helpers. Mirrors `Features/Puppet-Size-Shared.js`. |
| `Echo-Compat/src/compat.js` | Compatibility guard (`window.EchoPuppetSizeCompatGuard`): Mod SDK identity, Puppet Client detection, live hook-active inspection, Echo detection, idempotent registration. No hooks or timers. |
| `Echo-Compat/src/assets.js` | Echo-compatible asset registration (`window.EchoPuppetSizeCompatAssets`): 5 priority-1000 wardrobe hooks, Echo group/asset adoption, add missing 16, reconcile, labels/sort/preview/dialog restore. |
| `Echo-Compat/src/height.js` | Receiver height rendering (`window.EchoPuppetSizeCompatHeight`): priority-1000 `CharacterAppearanceSetHeightModifiers` hook and optional priority-1000 `CharacterAppearanceGetCurrentValue` legacy extension. |
| `Echo-Compat/src/main.js` | Startup orchestrator (`window.EchoPuppetSizeCompat`): bounded wait, Puppet Client backoff, module install and teardown. |
| `Echo-Compat/Echo-Puppet-Size-Compat.user.js` | Generated Tampermonkey/Violentmonkey userscript (v1.0.0). Do not edit by hand. |
| `scripts/build-echo-compat.js` | Concatenates the 5 modules in order, validates version literals, minifies with `scripts/optimise.js` and writes the userscript atomically. It does not read or write `dist/` or `dist/manifest.json`. |

Build: `node scripts/build-echo-compat.js` (zero new dependencies; uses the existing esbuild dev dependency). The userscript is a separate distribution from Puppet Client's `dist/` bundles.

## 4. Asset registration (`assets.js`)

The module adapts the proven Puppet Client wardrobe behaviour to Echo-only receivers, without touching Puppet Client state or globals.

- **Echo-first:** adopts Echo's existing `额外身高_Luzi` group and its 8 height asset objects by identity, adds only the 16 missing height assets (index 0..10, 15 and 20..23), preserves Echo's group fields/localized label and keeps `缩小地上` / `缩小浮空` untouched.
- **Echo absent / not yet loaded:** creates an Echo-compatible `额外身高_Luzi` group with `Group: "额外身高_Luzi"`, `AllowNone: true`, `AllowCustomize: true`, `AllowColorize: false`, `Category: "Appearance"`, `Clothing: false`, `BodyCosplay: true`, `Default: false`, `Random: false`, `HasPreviewImages: false`, `Priority: 10`, description `🍔Height Adjustment`, and all 24 height assets.
- **Echo-late:** reconciles duplicate groups, asset objects and maps into one canonical group (preferring Echo's objects for height names), keeps extras first then the 24 height assets ascending, repairs `AssetGroupMap`/`AssetMap` and the live global `Asset` array, and never leaves duplicate height names. When Echo's manager registers directly with `callOriginal` (bypassing Mod SDK hooks), reconciliation also runs from `AssetLoadAll`, `AppearanceLoad` and `DialogInventoryBuild`.
- **Added asset definitions:** `{ Name, DialogSortOverride: "00:".."23:", Value: 0, Visible: false, Random: false, Wear: true, AllowLock: false }` with descriptions `-150cm`..`0cm`..`+80cm`. Existing Echo objects keep their other fields. No per-asset `Zoom`/`ZoomModifier` metadata is set (BC clamps and reads it only for the native `Height` group).
- **Labels/sort/preview/dialog:** restores descriptions and `DialogSortOverride` after `AssetBuildDescription` (and repairs a missing group label, without overwriting a valid Echo label); draws an empty preview tile via `DrawPreviewBox` for the 24 height assets only (no missing PNG requests); after Echo's custom-asset filter hides its original 8 for non-Echo-tagged targets, restores any missing height rows for the shared group in sorted order with the real worn flag (skips lock-picker/permissions calls and never adds Echo tools). Added assets are not in Echo's custom-asset registry, so Echo's filter does not hide them.
- **Idempotence and rollback:** re-running registration is a no-op when all 24 are present; failed partial registration rolls created assets/groups back out of global `Asset`, `AssetMap` and group asset lists. `AssetLoadAll` rebuilds the group and 24 height assets after a catalog reset.
- **Five priority-1000 hooks** (all removed by `destroy()`): `AssetLoadAll` (post-next ensure), `AssetBuildDescription` (post-next restore), `DrawAssetPreview`, `AppearanceLoad` (pre-next ensure), `DialogInventoryBuild` (pre-next ensure, post-next restore). Every hook passes straight through `next(args)` when suppression is active.

Group contents on a normal Echo-present receiver: Echo's 2 utility items + 24 height assets, with the original 8 and the 16 added values, one shared group only.

## 5. Receiver height rendering (`height.js`)

The worn item in `额外身高_Luzi` is the only input. Both local `Player` and remote characters follow the same stateless rule; no Puppet Client state, storage, UI, hooks or network writes are involved.

### Live Bondage Club R135 — `CharacterAppearanceSetHeightModifiers` (priority 1000)

- A priority-1000 post-next hook runs for every character after BC sets `C.HeightRatio` from native `Height` (`CharacterGetHeight`: native `Height` `ZoomModifier`, default `1`, clamped `0..1`).
- For a wearer of one of the 24 recognised names (except neutral `0cm`), it computes `Shared.resolveHeightRatio(base, assetName)` from the BC-produced `C.HeightRatio` and writes `C.HeightRatio` once (returning the numeric ratio when the original result was numeric). `Shared.resolveHeightRatio` = `round6(clamp(base + zoomModifier, 0.15, 2.0))`.
- `ForceFullHeight` keeps ratio `1`; `身高0cm`, Echo tools (`缩小地上`, `缩小浮空`), unknown names and missing items are untouched.
- Native `Height` base is `0.9..1.0`, so −150 cm yields `0.60..0.70` and +80 cm yields `1.06..1.16`; the `0.15..2.0` clamp is not reached by valid combinations.
- Removing the item restores the native base on the next render; switching or repeating updates recomputes from BC's fresh ratio each time (no accumulation, no cached multiplier). BC's chat-room `YCutOff` top-crop for avatars above 1.0 is BC's normal rendering behaviour (same as [PUPPET-SIZE.md](PUPPET-SIZE.md)).

### Legacy Bondage Club — `CharacterAppearanceGetCurrentValue` (priority 1000, optional)

- Installed only when the global function exists. Echo's priority-1 hook remains; ours runs outermost, calls `next(args)` first, and for `args[1] === "Height" && args[2] === "Zoom"` returns `Shared.withZoomModifier(base, assetName)` — **unclamped** — for all 24 recognised names, where `base` is the **native** `Height` item's `ZoomModifier` (default 1), never Echo's modified `next` result. This replaces Echo's private sum for the original 8 and extends the same lookup to the 16 added names, so both sets resolve once.
- Echo's tools, unknown names, other groups/types and non-wearers return `next(args)`'s result, preserving Echo's `OverrideZoom: 0.3` for tools.
- A per-character `computing` WeakSet / `lookupValue` WeakMap guard records what the lookup returned while `CharacterAppearanceSetHeightModifiers` is computing. Stage 2 skips only when BC's resulting `C.HeightRatio` matches the `0..1`-clamped lookup value **and differs from BC's native-only ratio**; otherwise Stage 2 applies the shared resolver once. An inspection call cannot suppress the modifier, and legacy BC that consumed Stage 1 does not get a second modifier. This mirrors Puppet Client's Task 58 logic (legacy behaviour is modeled, not live-verified).

### Lifecycle and failures

- Both height hooks are priority 1000 and are removed by `destroy()`. `install` fails closed when the Mod SDK hook API or `CharacterAppearanceSetHeightModifiers` is missing. If the optional lookup hook cannot be installed, the R135 height hook still works.
- No timers, polling, observers, rAF, storage or network calls exist in this module. Weak markers never retain characters.

## 6. The 24 shared height values

Group: `额外身高_Luzi` (family `Female3DCG`). Modifiers are established Puppet Size / Echo height-ratio units (`cm × 0.002`), **not literal centimetres**; they are not stored on the assets themselves but resolved by asset name from the shared table.

| Index | Adjustment | Asset name | zoomModifier | Label | DialogSortOverride | Origin |
|---:|---:|---|---:|---|---|---|
| 0 | −150 cm | `身高减150cm` | −0.30 | `-150cm` | `00:` | added |
| 1 | −140 cm | `身高减140cm` | −0.28 | `-140cm` | `01:` | added |
| 2 | −130 cm | `身高减130cm` | −0.26 | `-130cm` | `02:` | added |
| 3 | −120 cm | `身高减120cm` | −0.24 | `-120cm` | `03:` | added |
| 4 | −110 cm | `身高减110cm` | −0.22 | `-110cm` | `04:` | added |
| 5 | −100 cm | `身高减100cm` | −0.20 | `-100cm` | `05:` | added |
| 6 | −90 cm | `身高减90cm` | −0.18 | `-90cm` | `06:` | added |
| 7 | −80 cm | `身高减80cm` | −0.16 | `-80cm` | `07:` | added |
| 8 | −70 cm | `身高减70cm` | −0.14 | `-70cm` | `08:` | added |
| 9 | −60 cm | `身高减60cm` | −0.12 | `-60cm` | `09:` | added |
| 10 | −50 cm | `身高减50cm` | −0.10 | `-50cm` | `10:` | added |
| 11 | −40 cm | `身高减40cm` | −0.08 | `-40cm` | `11:` | Echo original |
| 12 | −30 cm | `身高减30cm` | −0.06 | `-30cm` | `12:` | Echo original |
| 13 | −20 cm | `身高减20cm` | −0.04 | `-20cm` | `13:` | Echo original |
| 14 | −10 cm | `身高减10cm` | −0.02 | `-10cm` | `14:` | Echo original |
| 15 | 0 cm | `身高0cm` | 0.00 | `0cm` | `15:` | added |
| 16 | +10 cm | `身高加10cm` | +0.02 | `+10cm` | `16:` | Echo original |
| 17 | +20 cm | `身高加20cm` | +0.04 | `+20cm` | `17:` | Echo original |
| 18 | +30 cm | `身高加30cm` | +0.06 | `+30cm` | `18:` | Echo original |
| 19 | +40 cm | `身高加40cm` | +0.08 | `+40cm` | `19:` | Echo original |
| 20 | +50 cm | `身高加50cm` | +0.10 | `+50cm` | `20:` | added |
| 21 | +60 cm | `身高加60cm` | +0.12 | `+60cm` | `21:` | added |
| 22 | +70 cm | `身高加70cm` | +0.14 | `+70cm` | `22:` | added |
| 23 | +80 cm | `身高加80cm` | +0.16 | `+80cm` | `23:` | added |

Echo's utility items `缩小地上` and `缩小浮空` stay in the same group untouched; they are not height rows and never receive a height modifier from this extension.

## 7. Compatibility with Puppet Client and Echo

### Puppet Client (`compat.js` + `main.js` + hook suppression)

- The extension registers its own Mod SDK identity `EchoPuppetSizeCompat` / `Echo Puppet Size Compatibility` v1.0.0, and only when Puppet Client is **not** loaded. Registration is idempotent; a duplicate script load or a second registration returns the existing API or refuses without installing hooks.
- Puppet Client detection checks the Mod SDK mod list for name `PuppetClient` and the runtime globals `PuppetClientModSDK`, `PuppetClientPuppetSizeShared`, `PuppetClientPuppetSizeWardrobe`, `PuppetClientPuppetSizeBC`, `PuppetClientPuppetSize` and `PuppetClientPuppetFeatures`.
- **Puppet Client loaded at startup:** `main.js` goes `inactive` immediately with zero hooks, zero timers and no asset registration. Puppet Client remains the sole height handler.
- **Puppet Client installed or loaded later:** before each height hook pass, `compat.js` checks whether `sdk.getPatchingInfo().get("CharacterAppearanceSetHeightModifiers").hookedByMods` (or legacy `hooks`) contains `"PuppetClient"`. If hook inspection is unavailable it conservatively falls back to loaded-state detection. When active, both extension height hooks are pure pass-throughs and asset hooks are suppressed, so exactly one effective modifier (Puppet Client's) is applied, regardless of hook priority/order (modern and legacy paths). When Puppet Client disappears, normal handling resumes.
- **Performance:** hook-time suppression first checks the cheap runtime-global presence; Echo-only renders and preview tiles make no Mod SDK allocation calls (`getPatchingInfo`/`getModsInfo`).
- No Puppet Client hook, global or API is modified. Puppet Client does not depend on this extension or on Echo internals.
- Echo detection (`服装拓展` / `Echo的服装拓展` mod name, shared-group presence) is diagnostic; the extension relies only on Bondage Club globals and Echo's group/asset data, not Echo APIs.

### Echo Clothing Ext compatibility

- Verified against Echo `main`/`beta` `4087c47` and release `201c3c88` (live bundle `main-B2W5UY4F.js`, mod `服装拓展` v`1.136.13`, AssetManager 1.4.9, HookManager 0.3.5, Mod SDK 1.2.0). Future Echo versions may change internals; this extension uses only BC globals plus Echo's group/asset identity, and falls back to registering the group and all 24 itself when Echo is absent.
- Echo's validation hooks (`ValidationResolveRemoveDiff`/`SwapDiff`) and `DialogInventoryBuild` filter only special-case assets in Echo's own custom-asset registry; added assets are handled by stock BC validation, and the extension restores Echo's original 8 height rows in Change Clothes where Echo's filter would hide them.
- Login `CharacterAppearanceValidate` keeps worn items whose `Value === 0` and group `Category === "Appearance"` via stock `InventoryAvailable`; added assets use `Value: 0`, and Echo's remove-at-login list does not include the height assets.
- Standard BC appearance sync is used end to end (`ServerPlayerAppearanceSync` / `ChatRoomCharacterItemUpdate` on the sender; `ChatRoomSyncItem` / `ServerAppearanceLoadFromBundle` → `CharacterRefresh` → `CharacterLoadCanvas` → `CharacterAppearanceSetHeightModifiers` on the receiver). No new protocol. On the receiver, all 24 assets must resolve via `AssetGet` and be members of the live global `Asset` array (BC's `InventoryWearItems`/`Asset.includes` check), which registration and reload reconciliation maintain.
- Both load orders (Echo before/after the extension, Puppet Client before/after) are supported. If Echo loads after Change Clothes is already open, the next Change Clothes open/adoption reconciles the groups.

### Original Echo options

Echo's original 8 height assets keep their names, objects and behaviour (now rendered on R135 by this extension). Echo's `缩小地上` and `缩小浮空` keep their definitions and Echo behaviour; on R135 `缩小地上` is only `Effect: [E.Slow]`, while its legacy `OverrideZoom: 0.3` lookup is preserved where `CharacterAppearanceGetCurrentValue` is still called. Echo's group label/translations, existing sorting/descriptions and other Echo features are untouched.

## 8. Installation and updates

1. Install **Echo Clothing Ext** in Bondage Club as usual.
2. Install the userscript in Tampermonkey or Violentmonkey from the DEV raw URL:

   `https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/Echo-Compat/Echo-Puppet-Size-Compat.user.js`

3. Open/reload Bondage Club. On an Echo-only client the extension logs `ready (v1.0.0)` and registers all 24 height assets. Puppet Client is **not** required on that receiver.
4. If Puppet Client is also installed, keep both or disable this userscript; the extension detects Puppet Client and stays dormant so height is handled once by Puppet Client.

Userscript metadata: `@name Echo Puppet Size Compat`, `@version 1.0.0`, `@run-at document-end`, `@inject-into page`, `@grant none`, `@noframes`, `@downloadURL`/`@updateURL` pointing at the same DEV raw URL (userscript managers update from `main`). It uses no storage, no network requests and no UI.

If the extension cannot find the Mod SDK or required BC APIs within 240 attempts at 250 ms (60 seconds), it stops waiting and fails closed with a console error/warning; no hooks remain.

## 9. Verification status

Keep these categories separate:

- **Source-level verification (done, read-only):** Bondage Club R135 appearance sync (`ServerAppearanceBundle`, `ServerBundledItemToAppearanceItem`, `ChatRoomSyncItem`, `ValidationResolveAppearanceDiff`, `CharacterRefresh` → `CharacterLoadCanvas` → `CharacterAppearanceSetHeightModifiers`, `CharacterGetHeight`, `InventoryAvailable`) and Echo `缩小.js`, AssetManager, validation/dialog filters, live bundle version/commit identifiers. Confirms stock Echo's dead height hook on R135, that unregistered assets are dropped, that registration in the live `Asset` array is accepted, and that no new network protocol is needed.
- **Automated mock tests:** `Tests/EchoPuppetSizeCompatHarness.js` (Node VM with mocked Bondage Club/Mod SDK/Echo/Puppet Client hooks and fake timers) with focused suites `Tests/EchoPuppetSizeCompat.test.js`, `Tests/EchoPuppetSizeCompatCompatibility.test.js`, `Tests/EchoPuppetSizeCompatMultiplayer.test.js` and `Tests/EchoPuppetSizeCompatPerformance.test.js`, run by `node --test Tests/EchoPuppetSizeCompat*.test.js` and included in `npm test`. They cover:
  - the 24-value table and parity with `Features/Puppet-Size-Shared.js`; extremes −150, −100, −40, 0, +40, +80 and all intermediate values for local and remote characters;
  - Echo-first, Echo-absent and Echo-late registration, original Echo asset identity, tools preserved, labels/sort/preview/dialog restore, `AssetLoadAll` re-registration;
  - item removal/restore, repeated updates and switches without accumulation, `ForceFullHeight`, Echo tools/unknown names neutral, legacy `CharacterAppearanceGetCurrentValue` path without double application;
  - Echo-only receiver, Echo + Puppet Client receiver (both hook orders/priorities on modern and legacy paths, single modifier source), startup backoff, late Puppet Client suppression, duplicate registration refusal;
  - strict `AssetGet`/`Asset.includes` sync acceptance, unknown-asset baseline drop, remove/change/repeat sync updates, reload consistency, login availability;
  - static no-polling/no-rAF/no-observer/no-network guards, bounded startup wait, hook lifecycle/teardown, zero Mod SDK allocations on hot paths, built-userscript smoke load.

  These are mocked tests, not live-game proof. Run them with `node --test Tests/EchoPuppetSizeCompat*.test.js`; full-suite and build results are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and the task commit.
- **NOT TESTED live:** real two-account Bondage Club room with a Puppet Client sender and an Echo-only receiver; actual remote appearance sync in a live room; visual height rendering/cropping in a browser; live Echo UI/Change Clothes dialog, previews and click behaviour; live Puppet Client + Echo + this extension coexistence; BCX/BC+; legacy BC ≤ R130 clients or forks.

Build and check commands:

```bash
node --check Echo-Compat/src/shared.js Echo-Compat/src/compat.js Echo-Compat/src/assets.js Echo-Compat/src/height.js Echo-Compat/src/main.js
node scripts/build-echo-compat.js
node --test Tests/EchoPuppetSizeCompat*.test.js
npm test
npm run build:bundles && git diff --exit-code -- dist   # Puppet Client dist must stay unchanged
```

## 10. Known limitations and requirements

- **The extension is required on every Echo-only receiver.** Echo Clothing Ext alone (without Puppet Client and without this userscript) still cannot register the 16 assets or render any height on live R135. Installing the userscript on receivers is part of the setup, not automatic.
- **Requires live height API:** `CharacterAppearanceSetHeightModifiers` must exist for startup (R135-style BC). On clients without it, the extension fails closed and does not apply height; a client that only calls `CharacterAppearanceGetCurrentValue` is not supported by this release. `CharacterAppearanceGetCurrentValue` is optional and only extends the legacy lookup on clients that provide the R135 height stage and still call the lookup. Puppet Client uses this same supported boundary.
- **Live multiplayer rendering is NOT TESTED.** Passing mock/multiplayer tests does not prove live two-account rendering; perform the real-game checks in section 11.
- **Legacy BC ≤ R130 is modeled, not live-verified.** No R130 source was available for independent verification; the design mirrors Puppet Client's Task 58 logic and harness.
- **Mid-session `AssetLoadAll` catalog reset:** BC R135 calls `AssetLoadAll` once at startup. Echo's AssetManager does not re-register its own assets/tools on a later catalog reset, so Echo's `缩小地上`/`缩小浮空` would be lost until reload; this extension re-registers the shared group and all 24 height assets after `AssetLoadAll`.
- **Receiver setup:** the Mod SDK and Echo's SDK import (`bc-cloth.js` loading `bondage-club-mod-sdk` from jsdelivr/its bundle) must work; if Echo's SDK import fails, Echo itself is broken too and this extension times out after 60 seconds.
- **Wardrobe permissions:** Echo's group is `Clothing: false`, `BodyCosplay: true`. Self Change Clothes always shows it; a non-self editor depends on the target's normal BC settings (`AllowFullWardrobeAccess`, `BlockBodyCosplay`), the same as Echo's existing group.
- **No validation bypass:** the extension does not alter BC's or Echo's validation/anti-cheat behaviour. Third-party hooks with higher priority can still change rendering results; BCX/BC+ coexistence is not verified.
- **Chat-room top crop:** avatars taller than 1.0 are cropped at the top in BC R135's chat-room view by BC's fixed body area (about 138 px at +80 cm); non-chat views scale the full body. This is BC rendering design and has not been visually tested here.
- **Echo updates:** verified against Echo up to `1.136.13`; the extension depends only on BC globals and Echo's shared group/asset names, so internal Echo changes should be low risk, but future versions are not verified.

## 11. Real-game checks still required (NOT TESTED here)

1. **Echo-only receiver, Change Clothes:** with Echo + this userscript and no Puppet Client, open Appearance → Change Clothes and confirm one **🍔Height Adjustment** section with all 24 height tiles `-150cm` … `0cm` … `+80cm` in order, Echo's original 8 not duplicated, `缩小地上`/`缩小浮空` still present, and no preview placeholder or console error.
2. **All 24 heights, remote and local:** wear each value (extremes −150, −100, −40, 0, +40, +80 first) and confirm the 10 cm = 0.02 HeightRatio scaling on both remote and local characters, neutral `0cm` leaves native height, removing the item or equipping Echo tools restores baseline, and repeated changes do not accumulate.
3. **Multiplayer:** two accounts — Puppet Client + Echo sender, Echo-only receiver (and Echo + Puppet Client receiver) — confirm synchronized height display over join/full sync and single-item updates, no item drop/unknown-asset removal on the receiver, and no feedback loops or extra packets.
4. **Both addons receiver:** Echo + Puppet Client + this userscript, both load orders, confirm Puppet Client's slider/Lock/Reset work as before, the userscript is dormant/`inactive` (no duplicate modifier), and height is applied exactly once.
5. **Wardrobe dialogs and reload:** non-Echo-tagged target Change Clothes visibility, `AssetLoadAll`/reconnect/reload, Echo loaded before/after the extension, and login with an extended height item worn.
6. **Legacy client (if available):** on BC ≤ R130 or a fork that still calls `CharacterAppearanceGetCurrentValue`, confirm Echo originals and extended names resolve once and Echo tools keep `OverrideZoom`.

## 12. Attribution and licence

Echo Clothing Ext is by SugarChain-Studio (Echo, 炉子, dynilath, 星涟, 折叠的爱, 爱丽丝, DaBai, Berry, 王木木) and is licensed **CC BY-NC-SA 4.0**. This extension interoperates with Echo's group id, asset names/ordering and label convention (using Puppet Client's existing shared table); it copies no Echo source code or image assets, does not modify the Echo repository and is not published upstream. Do not publish changes to Echo upstream without authorisation. This userscript is distributed as part of the Puppet Client DEV repository only.
