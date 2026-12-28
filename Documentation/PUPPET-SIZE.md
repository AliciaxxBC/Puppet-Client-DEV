# Puppet Size

Status: Task 51 feature specification and implementation notes. App version, build ID and test totals are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`. Bondage Club facts below were verified read-only against upstream BC master commit `28690bd9c0e1496cccdc23192416c0d9c83ce463` (`/tmp/pc-size-research/bc`, 2026-12-27). Echo Clothing Ext was inspected at commit `4087c47fca57efae584fb35b90c79f1178d99277` for reference only. **Live Bondage Club, BCX, BC+ and real two-account behaviour are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM I/O.

## 1. Feature identity and interface

**Puppet Size** is an independent control in the existing Controls panel (catalogue id `puppet-size`, its own lazy control bundle). It is not part of Position Controller.

- Adjustment range: **−150 cm to +40 cm** in **10 cm** steps.
- Requested adjustment is stored and displayed separately from the Puppet's native Bondage Club height.
- The interface shows the requested adjustment prominently (for example `−40 cm`), a slider, −10 cm / +10 cm step buttons, a lookup of the native height, the resulting effective height/size, and **Reset to 0 cm**.
- **Lock Them at That Height** is the master enforcement toggle. Slider and step-button changes to a non-zero adjustment turn the lock on; returning the slider to 0 turns it off. Turning the lock off keeps the remembered adjustment visible but immediately removes the visual override and returns normal BC appearance; turning it on reapplies the remembered adjustment. Reset sends `{ adjustmentCm: 0, lockEnabled: false }`.
- The UI uses the existing Puppet Client aubergine/purple and raspberry/pink design tokens, cards, typography, spacing and focus styles. No green/orange/red status palette is introduced.
- A declarative pinned mini is provided with the adjustment slider, the exact **Lock Them at That Height** toggle and **Reset to 0 cm**.

## 2. Native Bondage Club height system

- **Height assets and labels:** `BondageClub/Assets/Female3DCG.js` defines the `Height` group with hidden assets `H0900`..`H1000` and `Zoom` values `0.90`..`1.00` in 0.01 steps. `BondageClub/Assets/Female3DCG.csv` labels those assets `155 cm`..`175 cm` in 2 cm steps (`H0900` = 155 cm, `H0950` = 165 cm, `H1000` = 175 cm). These labels are BC's displayed **visual height convention**, not literal physical centimetres.
- **Asset clamp:** `Scripts/Asset.js` sets `ZoomModifier = CommonClamp(AssetDef.Zoom ?? 1, 0.9, 1.0)`.
- **Height lookup:** `Scripts/Character.js` `CharacterGetHeight(C)` reads `InventoryGet(C, "Height")?.Asset.ZoomModifier` and clamps it to `0..1`; a missing item defaults to `1`.
- **Ready-for-draw value:** `Screens/Character/Appearance/Appearance.js` `CharacterAppearanceSetHeightModifiers(C)` computes `C.HeightModifier` and `C.HeightRatioProportion` from pose/asset/property `OverrideHeight` values and visible asset `HeightModifier` values (clamped `HeightModifier` to `[-700, 150]`, proportion to `[0, 1]`), then sets:
  `C.HeightRatio = Player.VisualSettings?.ForceFullHeight ? 1 : CharacterGetHeight(C)`.
- **Call chain:** `CharacterAppearanceSetHeightModifiers` has one call site: `CharacterLoadCanvas(C)` (`Scripts/Character.js`), which then calls `CharacterAppearanceBuildCanvas(C)`. `CharacterRefresh(C, Push = true, RefreshDialog = true)` calls `PoseRefresh(C)` then `CharacterLoadCanvas(C)`. With `Push = false` the Player branch that calls `ServerPlayerAppearanceSync()` is skipped, so `CharacterRefresh(Player, false, false)` is a local-only recompute and canvas rebuild.
- **Scale versus position:** `HeightRatio` is visual scale. `HeightModifier` is vertical positioning (used heavily by poses, for example `Kneel` `-250`, `AllFours` `-560`, `Hogtied` `-575` in `PoseFemale3DCG`). They must stay separate.
- **Force Full Height:** when the Player's visual setting is on, BC forces `HeightRatio = 1` for every character regardless of the Height item. Puppet Size treats that as its baseline and reports the setting explicitly.
- **Deprecated API:** `CharacterAppearanceGetCurrentValue` (`Appearance.js`) is annotated `@deprecated` and has **no call sites** in current BC (only its definition, a `Typedef.d.ts` reference and changelog entries). Current `CharacterGetHeight` uses `InventoryGet`. Hooking that old function would not affect current characters.

### Echo Clothing Ext reference (not copied)

Echo's `src/components/工具/缩小.js` adds hidden appearance assets `额外身高_Luzi` named ±10..40 cm with `ZoomModifier` ±0.02..0.08 (about 0.002 HeightRatio per cm, demonstrated only for ±40 cm) and a `缩小地上` / `缩小浮空` variant using `OverrideZoom: 0.3`; it hooks `CharacterAppearanceGetCurrentValue` and adds the modifier when `args[1] === "Height" && args[2] === "Zoom"`. That hook target is outdated in current BC, its centimetre labels are not a literal physical conversion, and 0.002/cm cannot sensibly cover −150 cm. Puppet Size therefore uses no hidden items and no appearance-group edits.

## 3. Chosen conversion

Puppet Size uses **BC's own displayed height scale**:

- BC's Height item labels change by 2 cm for each 0.01 `HeightRatio`, so the conversion is **`RATIO_PER_CM = 0.005` HeightRatio per cm**:
  - `ratioFromNative(cm) = 0.90 + (cm − 155) × 0.005`
  - `heightFromRatio(ratio) = 155 + (ratio − 0.90) × 200`
- This preserves the centimetre labels linearly across the full slider range and matches BC's native Height assets exactly (155 cm ↔ 0.90, 165 cm ↔ 0.95, 175 cm ↔ 1.00). It is a visual scale convention, not a claim of literal physical size.
- Native height and adjustment stay independent. The Height item (`InventoryGet(Player, "Height")`) is never modified, so the native height remains recoverable and can still be changed by the Puppet.
- **Effective ratio while locked:**
  `clamp(baseRatio + adjustmentCm × 0.005, 0.15, 1.00)`
  where `baseRatio` is BC's normal ratio for the current appearance (`Player.VisualSettings.ForceFullHeight ? 1 : native Height item ratio`). When unlocked, the effective ratio is the normal BC ratio.
- **Effective height label:** when native height is known, `heightFromRatio(effectiveRatio)` (or the full-height baseline when Force Full Height is on). If BC has no recognised Height item, the UI reports native height as not recognised and shows the effective scale as a percentage of the normal visual size instead of fabricating centimetres.
- Validation: requested adjustments must be integers, multiples of 10, within −150..+40. The stored record keeps the requested adjustment even when rendering clamps the effective result.

### Effective headroom and clamps

| Native height (ratio) | Requested +10 cm | Requested +20 cm | Requested +40 cm | Requested −40 cm | Requested −150 cm |
|---|---|---|---|---|---|
| 155 cm (0.90) | 165 cm (+10) | 175 cm (+20) | **175 cm (+20; clamped at max)** | 135 cm (0.70) | 5 cm (0.15) |
| 165 cm (0.95) | 175 cm (+10) | **175 cm (+10; clamped at max)** | **175 cm (+10; clamped at max)** | 125 cm (0.75) | 15 cm (0.20) |
| 175 cm (1.00) | **175 cm (+0; clamped at max)** | **175 cm (+0; clamped at max)** | **175 cm (+0; clamped at max)** | 135 cm (0.80) | 25 cm (0.25) |

- At native 155 cm, negative adjustments reach the visual minimum ratio `0.15` (the 5 cm label) at −150 cm. Native heights above 155 cm stay above 0.15. The 0.15 floor also protects against zero/negative scale if a modified or future game value produces a lower native ratio.
- **Positive clamping is real:** the tallest selectable/displayed BC height is 175 cm (ratio 1.00). With a 0.005/cm scale, positive requests can only use the remaining visual headroom to 175 cm. The requested +10..+40 cm value is kept in state, and the UI shows both the effective result and a clear "Maximum visual height reached — Bondage Club caps rendering at 175 cm" note (for example `effective +10 cm of +40 cm requested`). It never silently claims the clamped result equals the requested change.

## 4. Extreme-scale validation from `DrawCharacter`

`Scripts/Drawing.js` `DrawCharacter(C, X, Y, Zoom, options, legacyCanvas)` draws the pre-built character canvas using `HeightRatio = respectHeightRatio ? C.HeightRatio : 1`:

- `XOffset = 500 × (1 − HeightRatio) / 2`
- `YOffset = 1000 × (1 − HeightRatio) × (HeightRatioProportion ?? 1) − HeightModifier × HeightRatio`
- `YCutOff = YOffset >= 0 || ServerPlayerIsInChatRoom()`
- `YStart = CanvasUpperOverflow + (YCutOff ? −YOffset / HeightRatio : 0)`
- `SourceHeight = 1000 / HeightRatio + (YCutOff ? 0 : −YOffset / HeightRatio)`
- `DestY = (IsInverted || YCutOff) ? 0 : YOffset`
- destination: `Width = 500 × HeightRatio × Zoom`, `Height = (1000 − DestY) × Zoom`, source rectangle `[0, YStart, 500, SourceHeight]`.

Character canvases are `500 × 1850` (`CanvasDrawWidth = 500`, `CanvasUpperOverflow = 700`, `CanvasLowerOverflow = 150`, `CanvasDrawHeight = 1000 + 700 + 150`). Art is authored in the 500 × 1000 body area starting at source `y = 700`; sampled default head/body art occupies roughly `y ≈ 700..1700` (head opaque pixels start around `y ≈ 787` in a standard head sample). Example geometry with `HeightRatioProportion = 1`, `HeightModifier = 0`, `Zoom = 1`:

| Ratio | Meaning | YOffset | YStart | SourceHeight | Dest size | Result |
|---|---|---|---|---|---|---|
| 1.00 | native 175 cm | 0 | 700 | 1000 | 500 × 1000 | Exact BC canvas mapping. |
| 0.95 | native 165 cm | 50 | 647.4 | 1052.6 | 475 × 1000 | Scaled to 95 %, bottom-anchored, centered. |
| 0.75 | 165 cm − 40 cm | 250 | 366.7 | 1333.3 | 375 × 1000 | Scaled to 75 %, still inside canvas. |
| 0.15 | 155 cm − 150 cm | 850 | −4966.7 | 6666.7 | 75 × 1000 | Character occupies bottom 150 px of the 1000 px area (source `y 700..1700` maps to dest `850..1000`); source rect starts above the canvas and browsers clip/rescale it. Positive finite scale, centered horizontally, bottom on floor. |
| 1.05 | hypothetical > max | −50 | 747.6 | 952.4 | 525 × 1000 | In a chat room `YCutOff` is forced true: the top 47.6 source pixels are cropped and the remaining 952.4 px is stretched to 1000. Width 525 exceeds the 500 px canvas width and clips horizontally. |
| 1.10 | hypothetical > max | −100 | 790.9 | 909.1 | 550 × 1000 | Source crop reaches `y ≈ 791`, clipping the default head top (~787) and earlier-clipping hair/hats/accessories; width 550 exceeds 500. |


### Why maximum ratio is clamped at 1.00

- BC's own Height system (`Asset.js` Zoom clamp, `CharacterGetHeight`, Height labels) supports ratios only up to 1.00 (175 cm).
- In a chat room, `DrawCharacter` forces `YCutOff = true`. For `HeightRatio > 1`, `YStart` moves down into the canvas and crops the top of the character; by ratio ~1.10 the default head top is cut and tall hair, hats and head accessories clip earlier. Width `500 × ratio` also exceeds the 500-pixel canvas width.
- `HeightModifier` from poses (negative values) shifts `YOffset` and can change the crop point further. Large scaling above 1.00 can also overflow screens/thumbnails not covered by the legacy draw path.
- BCX/BC+ and other addons are not verified to compensate for ratios above 1.00. Rendering above BC's own maximum is therefore outside the supported range and unsafe. Puppet Size clamps at **1.00**, documents it, and shows the clamped effective result honestly. Raising this limit would require a verified, comprehensive BC rendering change, not a larger slider value.

### Why minimum ratio is 0.15 and extreme-shrink limitations

- `0.15` is the exact ratio for the shortest native height (155 cm, 0.90) minus the full −150 cm adjustment (0.75), so all valid native heights and the whole negative range stay renderable without a lower clamp. Ratios below 0 would be invalid for BC's scale; 0.15 keeps a positive, usable scale.
- The character canvas and its layers scale with `HeightRatio`, so the character, clothing and restraints shrink together and bottom-anchor correctly in the mathematical layout above.
- **Fixed-position limitation:** `CommonDraw.js` offsets layers marked `asset.FixedPosition || layer.FixedPosition` with
  `fixedYOffset = HeightModifier + 1000 × (1 − HeightRatio) × (1 − (HeightRatioProportion ?? 0)) / HeightRatio`.
  Assets can override `HeightRatioProportion` (some height overrides set it to 0); such layers receive a very large downward offset as `HeightRatio` gets small (at ratio 0.15 and proportion 0, the extra term is about +5667 px on an 1850 px canvas). Those fixed-position layers can move off-position or disappear at extreme negative adjustments. This comes from BC's own fixed-layer math and cannot be corrected safely without modifying BC or each asset. Normal character layers and ordinary clothing/restraints remain scaled. The UI shows the effective height honestly; this limitation is documented rather than hidden.

### Poses and appearance refresh cooperation

- Pose changes (`AllFours`, `Hogtied`, kneeling, etc.) call BC's own pose/refresh pipeline, which recomputes `HeightModifier` and `HeightRatioProportion`, then calls `CharacterAppearanceSetHeightModifiers` and rebuilds the canvas. Puppet Size only adds its delta to `HeightRatio` after BC's own calculation finishes. It never changes `HeightModifier` or `HeightRatioProportion`, so pose vertical positioning and floor anchoring remain BC's responsibility.
- Clothing changes, inventory updates, chat-room sync, forced poses and other appearance refreshes that rebuild the canvas re-run BC's normal calculation and the active override automatically. No background loop is needed.
- Changing native Height in the wardrobe while locked changes the base ratio from the new Height item; the lock keeps applying the same requested adjustment relative to that new native height. Unlocking always returns to whatever native height the character currently has.

## 5. Implementation architecture

Modules load at the end of `runtime-2` in this order; the control workspace is its own lazy bundle:

1. **`Features/Puppet-Size-Shared.js`** — pure shared model and frozen `PuppetClientPuppetSizeShared`: constants/range/step, native Height map, `defaults`, `clone`, lenient `sanitise`, strict `normalise`, `isActive`, `withAdjustment`, `withLock`, `ratioFromNative`, `heightFromRatio`, `nativeFromAsset`, `computeSize`, `sanitiseSnapshot`, and UI formatting helpers (`formatAdjustment` uses U+2212 minus, `formatHeight`, `formatScale`). Strict normalisation rejects malformed payloads; lenient sanitising repairs stored/presentational input.
2. **`Features/Puppet-Size-BC.js`** — BC adapter (`PuppetClientPuppetSizeBC.create`):
   - Reads native Height from `InventoryGet(Player, "Height")` when available, otherwise scans `Player.Appearance` for the `Height` group item; captures asset name and clamped `ZoomModifier`.
   - Installs **one** Mod SDK hook on `CharacterAppearanceSetHeightModifiers` at priority `1000` only while a non-zero adjustment is locked. The callback calls `next(args)` first (cooperating with inner hooks/other mods), then when `args[0] === Player` records the base ratio and sets `C.HeightRatio = clamp(base + adjustmentCm × 0.005, 0.15, 1.00)`. Other characters and unrelated calls pass through. The hook is O(1), allocation-free and never throws outward.
   - On a real target change calls `CharacterRefresh(Player, false, false)` once (local-only, no server appearance sync) so BC recomputes pose/height modifiers and rebuilds the canvas. Repeated identical enforcement is a no-op with no refresh. If refresh throws, the previous hook/delta state is restored and the command fails closed. If the hook did not execute during refresh, a direct clamped `Player.HeightRatio` correction is applied after computing the native base.
   - Unlock/clear removes the hook first, then calls the local refresh (with fallback to `CharacterAppearanceSetHeightModifiers` / native baseline) to restore normal BC appearance. `destroy()` is idempotent and cleanup-safe.
   - `snapshot()` reports support flag, hook state, Force Full Height, native ratio/asset, base ratio and applied ratio without throwing. No game object gets extra properties; only temporary `Player.HeightRatio` is overridden while the feature is active. No network calls, timers, polling, rAF or observers.
3. **`Features/Executors/Puppet-Size.js`** — Puppet feature module `puppet-size`:
   - Registers `puppetSize.set`, `puppetSize.clear`, `puppetSize.get` with control metadata (`controlId: "puppet-size"`, actions `set`/`clear`/`get`, default payload `{ adjustmentCm: 0, lockEnabled: false }`).
   - `set` validates with strict `normalise`, applies through the BC adapter with rollback to the previous state on failure, persists through Puppet-Core's generic imposed-control record/history path, and returns the current snapshot as the command result. `get` returns the snapshot; `clear` resets to defaults and restores native appearance.
   - Registers a presence provider returning `{ puppetSize: snapshot() }`, so controller presence metadata stays consistent with the Puppet's actual state. Cleanup removes the provider, commands and BC hook and is idempotent. No new transport, listeners, timers or logging loops.
4. **`Features/Controls/Puppet-Size.js`** — lazy control bundle (`dist/Puppet-Client.control-puppet-size.js`):
   - Registers the `puppet-size` control metadata matching `Core/Control-Catalogue.js`, a declarative mini, and the workspace.
   - Workspace displays requested adjustment, native height, effective size, clamp/baseline notices, lock toggle, slider, ±10 cm step buttons, Reset and status/target lines. Slider `input` updates optimistically and coalesces to one trailing 120 ms send; `change`, step buttons, toggle and Reset send immediately. Unchanged payloads are skipped. Only one latest request is tracked; superseded request IDs and older control revisions are ignored; presence/result snapshots update native/effective data; while a request is pending, stale presence does not overwrite optimistic state. A bonded Puppet with no snapshot gets one one-shot `get` per selection/connect transition (no polling).
   - All subscriptions and the debounce timer are released on unmount; DOM is built once and updated in place. Buttons/controls disable when no verified Puppet is selected.
   - Mini: adjustment range slider (−150..+40, step 10), exact **Lock Them at That Height** toggle, **Reset to 0 cm** button; applies the same auto-lock rule and strict validation over the existing mini state/command APIs.
5. **Shared wiring:** `Core/Control-Catalogue.js` entry; `Core/Control-State.js` aliases (`puppetSize` ↔ `puppet-size`) and `effectiveEnabled` (`lockEnabled === true`); `Core/Puppet-Core.js` fallback `effectiveEnabled`; `Core/Activity-Log.js` labels ("Puppet Size"); Active workspace model/actions/sync support (active when locked, off action resets to defaults, presence metadata included in activity key and response token mapping); `scripts/build-config.js` runtime-2 and lazy control bundle entries. Storage schema 3, protocol `PUPPET/1` and manifest v2 are unchanged; `minLoaderVersion` stays `0.22.0` and the DEV loader version stays `0.23.0` because the loader already derives controls from the manifest.

## 6. Lock and persistence behaviour

- `lockEnabled === true` is the active/enforced state (also recorded as the generic control's `enabled` flag). Locking at 0 cm is allowed and means "normal height locked" without installing a hook (no visual change to enforce).
- While locked with a non-zero adjustment, the BC hook enforces the target through every `CharacterAppearanceSetHeightModifiers` call; it does not write repeated values or force redraws itself.
- Turning the lock off removes the hook and refreshes once so BC's normal `HeightRatio` is restored. No feature-owned modifier, hook, listener or property remains.
- Persistence uses the existing account control record: `set` stores `{ adjustmentCm, lockEnabled }` through Puppet-Core with revision history; `effectiveEnabled` stores enabled only when locked. On reload/reconnect, `restorePersistedCommands` replays enabled `puppetSize.set` payloads through the executor (which reinstalls the single hook and refreshes once); unlocked/disabled records are skipped, so normal height is preserved. Old/invalid stored values pass through lenient sanitising or fail closed on strict restore as with other controls. No duplicate modifiers can accumulate because the hook is single-instance and idempotent.
- Role swap/reset and control rollback use the generic clear/restore path, which removes the hook and restores native appearance. Safeword/untether semantics follow the existing control lifecycle.
- The stored requested adjustment is not rewritten when BC clamps the effective result; after reconnecting or changing native height, the same target is recalculated against the new base and shown honestly.

## 7. Multiplayer and transport behaviour

- Uses the existing authenticated Puppet Client command transport and verified tether authorisation. No separate transport or persistence path exists. Unauthorised senders are rejected by Puppet-Core before handlers; malformed payloads (non-object, non-integer, non-10 cm step, out-of-range, non-boolean lock) are rejected by strict validation with a `TypeError` and never applied.
- A controller `puppetSize.set` carries `{ adjustmentCm, lockEnabled }` with the generic control id/revision/operation metadata. Puppet-Core validates ownership/relationship/revision, runs the handler (apply + local refresh), atomically saves the imposed record + history, sends the `ok` response containing the new snapshot, then announces presence with `metadata.puppetSize`. A clear follows the same path as a disabled tombstone.
- Controller UI sends only the latest intent: rapid slider movement is coalesced to one trailing request and immediate actions supersede pending ones; responses with superseded request IDs or older control revisions are ignored. The Puppet's revision checks and request cache reject stale/out-of-order commands. The controller updates from the authoritative snapshot and presence metadata, and a missing snapshot is fetched once with `puppetSize.get`.
- Reconnect/reload restores enabled locks on the Puppet and reconciles controller state from records, responses and presence. Unlocking or resetting removes the visual override immediately on the Puppet and publishes updated presence so both sides agree. No messages are sent for unchanged state.

## 8. Compatibility, performance and verification boundary

### Compatibility

- Uses only the official Mod SDK hook API on the current global `CharacterAppearanceSetHeightModifiers`; hooks chain through `next(args)` and add the delta after deeper hooks compute BC's base. Other Mod SDK hooks on the same function cooperate; a hook with higher priority that deliberately runs after ours, or an addon replacing BC globals without the Mod SDK, can override or bypass enforcement — this is inherent to mod coexistence and not fought.
- Does not add appearance items/groups, does not alter `Height` inventory items, colours, clothing or other appearance data, and does not call server appearance sync for local scaling. It therefore does not conflict with wardrobe/outfit addons or Echo Clothing Ext except that both may affect visual height if both are enabled.
- **BCX/BC+ sources were not available in the research workspace and live BCX/BC+ coexistence is NOT TESTED.** Known BC rendering limits above apply. The feature reports unsupported BC API states (missing hook/refresh/Player) as a command error and refuses to pretend the size was applied ("fail closed").

### Performance

- No permanent polling, timers, animation frames or observers. The only runtime hook is installed while a non-zero lock is enforced and is removed on unlock/clear/destroy. Its work is an identity check plus one clamped arithmetic assignment.
- No forced redraws on lock-off when inactive, no refresh when the target is unchanged, and one local-only `CharacterRefresh` per real applied target change. The slider's single trailing timer exists only during editing, is replaced on new input, flushes on change, and is cleared on unmount. The mini sends on `change`.
- No repeated transport messages for unchanged payloads; UI tracker stores only the latest request. Presence snapshot computation is O(1) via `InventoryGet`, with an appearance scan fallback only if that API is unavailable. No new storage key/schema or activity logging changes beyond generic control history. Local Node VM measurements (not live browser/game, varying by run; illustrative): hook hot path roughly 0.2–1.5 µs per Player call and 0.15–0.3 µs for other characters; idempotent repeat apply roughly 1.4–4.2 µs across runs with zero extra refreshes, hooks or transport messages. A failed command reverts the controller UI to the last confirmed state; failed records are ignored on reopen; an unchanged mini action sends no command; the repeat path fails closed if Player/SDK/BC APIs disappear.

### Automated coverage and manual checks

Focused automated coverage is in `Tests/PuppetSize.test.js` (shared conversion/validation/clamping, BC adapter hook/lifecycle/idempotence/rollback, executor commands/persistence/restore/cleanup, static performance invariants), `Tests/PuppetSizeUI.test.js` (workspace controls, labels, native/effective/clamp display, debounce, stale responses, failed set/unlock rollback and failed-record reopen, unsupported-snapshot handling, presence, mini unchanged no-op, cleanup), `Tests/PuppetSizeMultiplayer.test.js` (authenticated transport, latest-intent ordering, reconnect/restore, reset) and `Tests/PuppetSizePerformance.test.js` (5 tests: hook overhead, idempotent apply, zero extra refreshes/hooks and static timer/polling guards). Existing catalogue/loader/build/regression tests are updated for the new control and bundle count. Total focused coverage is 34 tests; the full suite passes 892 tests / 0 fail across 93 files. Test totals and build results are recorded in `PROGRESS.md` and `AI_STATE.txt`.

**Still required in a real game client (NOT TESTED here):** visual confirmation at −150, −120, −100, −50, −10, 0, +10, +20 and +40 cm across standing, All Fours, Hogtied and other restrictive poses; clothing/restraint alignment including fixed-position assets; native height changes while locked; lock persistence across reload and reconnect; two-account controller/Puppet sync and stale-input behaviour; BCX/BC+ coexistence; and real browser layout/keyboard verification.
