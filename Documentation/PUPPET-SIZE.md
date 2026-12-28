# Puppet Size

Status: Task 53 Echo-integrated multiplayer rework. App version `0.35.0`, DEV loader `0.23.0`, manifest v2 (minimum loader `0.22.0`), build `63f924ba9360de3a`. Build/test totals are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

Upstream facts below were verified read-only against Bondage Club `origin/master` commit `28690bd9c0e1496cccdc23192416c0d9c83ce463` (2026-12-27, R135), Echo Clothing Ext `main` `4087c47fca57efae584fb35b90c79f1178d99277`, Echo release branch `201c3c88`, and `@sugarch/bc-asset-manager` `1.4.9`. **Live Bondage Club, BCX, BC+, and real two-account verification are NOT TESTED in this environment.** Automated evidence is Node VM tests with mocked game/DOM/network objects; see section 9.

## 1. Feature identity and simplified interface

**Puppet Size** is an independent lazy control in the existing Controls panel (catalogue id `puppet-size`, bundle `dist/Puppet-Client.control-puppet-size.js`, commands `puppetSize.set/clear/get`). It is separate from Position Controller and from the character's native BC Height item.

The workspace contains only the requested simplified controls:

1. **Native BC Height** — the original Bondage Club height read from the native Height item (or Force Full Height baseline); never overwritten by Puppet Size.
2. **Effective Height** — the truthful result after applying the selected adjustment against the current native baseline. When clamped, the value is the actual renderable result and a compact `Echo supports −40 to +40 cm — applied at −40 cm (… selected).` limit note appears. It never shows the impossible requested height as effective.
3. **Adjustment slider** — range `−150` to `+40 cm`, step `10 cm`, with a compact selected-value label. No ±10 cm buttons, requested-change card, large explainer, or duplicate summary values.
4. **Lock Them at That Height** — one independent toggle with that exact label. It reflects `lockEnabled` only; moving the slider never changes it.
5. **Reset** — a small action that returns `{ adjustmentCm: 0, lockEnabled: false }`. The pinned mini uses the same slider/lock/Reset behavior with the label `Reset to 0 cm`.

The UI preserves the existing dark aubergine/purple foundation, raspberry/pink accents, card/shadow/gradient language and shared tokens. No green, orange or red status colours are added. CSS and DOM are created once and updated in place; no `innerHTML`, polling, observers, or animation loops exist.

## 2. Verified Bondage Club appearance pipeline

- **Native Height assets:** `Height` group assets `H0900`..`H1000` have `ZoomModifier` `0.90`..`1.00` in `0.01` steps. Their BC display labels are `155 cm`..`175 cm` in 2 cm steps (`H0950` = 165 cm). `Asset.js` clamps `ZoomModifier` to `[0.9, 1.0]`.
- **Current height lookup:** `Scripts/Character.js` `CharacterGetHeight(C)` reads only `InventoryGet(C, "Height")?.Asset.ZoomModifier` and clamps it to `[0, 1]`. Missing item defaults to `1`.
- **Ready-for-draw calculation:** `CharacterAppearanceSetHeightModifiers(C)` in `Screens/Character/Appearance/Appearance.js` computes `C.HeightModifier`/`C.HeightRatioProportion`, then sets `C.HeightRatio = Player.VisualSettings?.ForceFullHeight ? 1 : CharacterGetHeight(C)`. `CharacterLoadCanvas(C)` calls it once before `CharacterAppearanceBuildCanvas(C)`.
- **Deprecated/dead API:** `CharacterAppearanceGetCurrentValue(C, Group, Type)` is marked `@deprecated` and has **zero call sites** in current BC. Echo's stock height hook in `src/components/工具/缩小.js` overrides that function and is therefore dead on current BC.
- **Refresh vs sync:** `CharacterRefresh(C, Push = true, RefreshDialog = true)` calls `PoseRefresh(C)` and `CharacterLoadCanvas(C)`; the `Push` branch calls the server appearance sync. `CharacterRefresh(Player, false, false)` is a local recompute/redraw only.
- **Server/room sync:** `ServerPlayerAppearanceSync()` sends the account appearance bundle. `ChatRoomCharacterItemUpdate(C, Group)` sends the minimal single-item room update (`ChatRoomCharacterItemUpdate` with the item or `{Group, Name:null}`) only when in a chat room and for the Player/online character.
- **Native item inventory edits:** `InventoryWear(C, AssetName, Group, Color, Difficulty, …, Refresh)` and `InventoryRemove(C, Group, Refresh/options)` support `Refresh = false`, allowing appearance edits without BC's full refresh/sync side effects. `CharacterAppearanceSetItem(C, group, asset, colorOrOptions, difficultyFactor)` is the lower-level fallback.

## 3. Verified Echo integration

Echo Clothing Ext (studied at `main` `4087c47`, release `201c3c88`, Asset Manager `1.4.9`) registers the hidden custom group **`额外身高_Luzi`** with eight hidden step assets:

| Asset | Adjustment | `ZoomModifier` delta |
|---|---|---|
| `身高减40cm` | −40 cm | −0.08 |
| `身高减30cm` | −30 cm | −0.06 |
| `身高减20cm` | −20 cm | −0.04 |
| `身高减10cm` | −10 cm | −0.02 |
| `身高加10cm` | +10 cm | +0.02 |
| `身高加20cm` | +20 cm | +0.04 |
| `身高加30cm` | +30 cm | +0.06 |
| `身高加40cm` | +40 cm | +0.08 |

- Mapping: **0.02 HeightRatio per 10 cm = 0.002/cm**, verified only for the stock **−40..+40 cm** range. There are no stock assets below −40 cm or above +40 cm.
- `缩小地上` / `缩小浮空` use `OverrideHeight`/`OverrideZoom 0.3` and are Echo's separate features. Puppet Size never equips, modifies or interprets them.
- Echo exposes **no public global/API** for height. The only stable observation is asset registration through `AssetGet("Female3DCG", "额外身高_Luzi", name)` and `AssetGroupGet(...)`.
- Echo's own height hook is dead because it targets `CharacterAppearanceGetCurrentValue`; stock Echo does not render the hidden items on current BC.

### Capability detection and fail-safe behavior

Before applying or reporting, Puppet Size probes `AssetGet` for all eight step asset names (and `AssetGroupGet` when present). It also requires the Mod SDK hook API, current `CharacterAppearanceSetHeightModifiers` and `CharacterRefresh`, and the local `Player`. Missing/mismatched Echo or helpers produce a concise unavailable state (`supported:false`, `echoAvailable:false`, `applicationStatus:"unavailable"` when locked), no crash, no tight retry, no console noise and no local-only illusion. The rest of Puppet Client stays operational. Because an Echo update can change asset names or group behavior, the probe runs on apply/snapshot (measured ~6–8 µs) and fails closed rather than corrupting appearance. If Echo arrives after Puppet Size starts, the next explicit `get` reconciles a locked selection and arms the receiver hook for an unlocked client too; the workspace sends one bounded recovery `get` probe per selection/connection/open when its snapshot reports unavailable, and `getRequestedFor` prevents tight retries. No Echo version number is enforced; the tested capability assumptions are the exact group and eight asset names above.

## 4. Implemented representation and multiplayer behavior

### Sender path (Puppet Client + Echo)

1. For a locked selection, the clamped representable adjustment selects one stock Echo step item (`−40..+40 cm`; nonzero only because there is no 0 cm asset). A zero selection uses no Echo item.
2. The adapter captures the user's pre-existing Echo-group item (name, colour, difficulty, property) once before its first write. It equips its own step item with `InventoryWear(Player, name, "额外身高_Luzi", …, false)` (or `CharacterAppearanceSetItem` fallback), never touching the native `Height` item or other groups.
3. It calls `CharacterRefresh(Player, false, false)` once, then `ServerPlayerAppearanceSync()` once, then `ChatRoomCharacterItemUpdate(Player, "额外身高_Luzi")` once. No full `ChatRoomCharacterUpdate` is used.
4. Identical state performs no write, refresh, sync, room update or hook installation. A real change writes one item and sends one sync/room update. Unlock/reset restores the captured pre-existing Echo item (or removes the group item) with one local refresh and one sync; locked-zero suppresses local rendering without deleting a user-owned item.
5. `destroy()`/cleanup restores appearance and removes the one owned hook. Failures during write, refresh, sync or room update attempt rollback of the previous appearance/tracking and fail closed with the fixed error `Puppet Size could not update the appearance; the previous appearance was restored.`

### Rendering and receiver path

One official Mod SDK hook is registered on **`CharacterAppearanceSetHeightModifiers` at priority `1000`**. It calls `next(args)` first, so BC and inner hooks compute the normal height fields. After `next`, if the character wears one of the eight Echo step items (and, for the local Player while locked, it is Puppet Size's owned item), it applies that step's delta to `C.HeightRatio` relative to BC's baseline, clamped to `[0.15, 2.0]`:

- `C.HeightRatio = clamp(currentBase + stepDelta, 0.15, 2.0)` where `stepDelta = cm × 0.002`.
- For the local Player, `currentBase` captures other additive hooks' base when present (`observedBaseRatio`); remote characters use BC's computed ratio. A double-apply guard skips if another hook already produced the exact native-plus-Echo ratio.
- `HeightModifier`, `HeightRatioProportion`, native `Height` items, pose data and unrelated groups are untouched. Poses/refreshes/room reloads re-run the hook normally with no background work.
- The hook stays installed while Echo is available even when unlocked, so this client can render a remote character wearing Echo step items without Puppet Client, and is removed on destroy or lost Echo capability. With Echo absent, no hook is installed.
- A hook or BC refresh failure never throws outward from the render hook.

### What each recipient actually sees (honest matrix)

| Sender | Recipient | Result | Evidence |
|---|---|---|---|
| Puppet Client + Echo | Puppet Client + Echo | **Sees the adjusted size.** The synced Echo item is rendered by the recipient's own Puppet Size hook; no sync/room feedback is sent. | Mocked receiver tests in `Tests/PuppetSizeMultiplayer.test.js`; real BC NOT TESTED. |
| Puppet Client + Echo | Echo only, **no Puppet Client** | **Currently does not see the size change.** The synced Echo hidden item reaches Echo's asset catalog, but stock Echo's only height hook targets dead `CharacterAppearanceGetCurrentValue`; BC's `CharacterGetHeight` reads only native `Height`. Puppet Client cannot execute code on a client that does not have it, and no stock Echo asset or native BC appearance field can represent the change without Echo's hook working. **This is an upstream Echo/BC limitation, not a claimed success.** Fixing it requires Echo to repair its hook (or an Echo-supported size mechanism) and Puppet Size to cooperate with that hook. | Static verification against current Echo and BC; simulated stock-Echo path in multiplayer test. |
| Puppet Client + Echo | Neither addon | **Needs Echo and a working renderer; a recipient with no Echo does not see a size change.** Unknown custom group assets are dropped by BC (`AssetGet` returns null). No supported BC appearance-only workaround exists; swapping native Height was rejected because it alters the native baseline and is clamped to 0.90..1.00 (only ±10 cm at 0.005 display mapping). | BC asset resolution and multiplayer test. |
| Puppet Client **without** Echo | Any | **Unavailable state**, no crash, no local override, no appearance sync, no hook. Command `set` is accepted by Puppet Core but returns `applicationStatus:"unavailable"`, `echoAvailable:false`, `applied:false`; a later `get` retries once lazily (event-driven, no polling) if Echo becomes available. | `Tests/PuppetSize.test.js`, `Tests/PuppetSizeUI.test.js`, `Tests/PuppetSizeMultiplayer.test.js`. |

**Consequence for Task 53:** the requested “Echo without Puppet Client” visibility cannot be delivered with current stock Echo because its render hook is dead. Puppet Size delivers the maximum truthful supported behavior: normal server-synchronised Echo items, full rendering on Puppet Client + Echo receivers, clean unavailable handling, and this explicit limitation. Live verification with two real accounts is still required.

## 5. Size range, mathematics and limitations

### Requested vs representable vs displayed

- Requested range remains `−150..+40 cm` in 10 cm steps for compatibility with the Task 53 UI and persisted/control validation.
- Stock Echo representable range is `−40..+40 cm` in 10 cm steps (0 cm = no item). Requests `−150..−50 cm` are stored/displayed as requested but applied and reported at the highest representable shrink **−40 cm** with `echoClamped:true`, `representableAdjustmentCm:−40`, and the limit note.
- `effectiveRatio` is computed from the Echo mapping and `effectiveHeightCm` is BC's actual display label `heightFromRatio(ratio) = 155 + (ratio − 0.90) × 200` (the native Height label scale, 0.005 ratio per displayed cm). It is not linear with adjustment centimetres; the effective display height changes by 0.4 cm per Echo adjustment cm.
- `applyRatio` is `baseRatio + effectiveAdjustmentCm × 0.002`, where `baseRatio = ForceFullHeight ? 1 : native Height ratio`, clamped to `[0.15, 2.0]` for safety. Stock Echo values stay in `0.82..1.08` for native `0.90..1.00` (e.g. native 0.95 ±0.08 = 0.87..1.03), so the clamp does not bind for normal heights; +40 cm is **not** reduced to +20 cm by BC's native 1.0 clamp because the render hook sets `HeightRatio` after `CharacterGetHeight`.
- Example effective displays for native 165 cm (`0.95`):

| Requested | Applied | Ratio | Effective Height |
|---|---|---|---|
| +40 cm | +40 cm | 1.03 | 181 cm |
| +20 cm | +20 cm | 0.99 | 173 cm |
| 0 cm | 0 cm | 0.95 | 165 cm |
| −10 cm | −10 cm | 0.93 | 161 cm |
| −40 cm | −40 cm | 0.87 | 149 cm |
| −150 cm | **−40 cm (clamped)** | 0.87 | 149 cm (limit note) |

- Native 155 cm (`0.90`): `−40 cm` → `0.82` → 139 cm; `+40 cm` → `0.98` → 171 cm. Native 175 cm (`1.00`): `−40 cm` → `0.92` → 159 cm; `+40 cm` → `1.08` → 191 cm. Native height stays separately identified from the Height asset; ForceFullHeight uses ratio 1 as the base while still reporting native 155..175 cm.
- Validation accepts only integers, multiples of 10, within `−150..+40`, with a strict boolean lock. Stored records keep the requested adjustment, never the clamped effective value as a new baseline.
- **Observed rendering caveat for +40 cm above ratio 1.0:** BC's `CharacterGetHeight` natively clamps to 1.0, and the Puppet Size hook bypasses that clamp only inside the Mod SDK chain. Native BC's `DrawCharacter` can crop/clip when `HeightRatio > 1.0`; Echo's `drawMod.js` widens the canvas to 1000 px for its own 2× drawing path. Whether all combinations of poses, clothing, fixed-position layers and BCX/BC+ render +40 cm cleanly in the real client is **NOT TESTED**. Below ratio 1.0, standard BC scaling applies; fixed-position layer math remains BC's responsibility. This is documented rather than hidden.
- **Echo draw/visibility caveat:** Echo step items are hidden (`Visible:false`, `Random:false`). The synced appearance item is accepted by Echo-enabled clients, but an Echo-only client currently cannot render it (section 4).

## 6. Lock, reset and state model

- Canonical state: `{ adjustmentCm, lockEnabled }`; `lockEnabled === true` is the control's active/enabled flag. Slider movement uses `withAdjustment(state, cm)` and **never** changes `lockEnabled`. `withLock` changes only the lock. A nonzero adjustment may be unlocked; zero may be locked.
- Lock ON applies the currently selected adjustment (clamped truthfully); lock OFF stops enforcement/removes Puppet Size's item without changing `adjustmentCm`; the selection remains as an unlocked preview. Reset sends `{ adjustmentCm: 0, lockEnabled: false }`.
- Persistence uses the existing generic Puppet-Core imposed/requested control record, revisions/history and `ExtensionSettings` path. Enabled locks replay on reconnect/restore through the normal command path. Disabled/unlocked records are not replayed automatically; `loadPersistedSelection()` restores an unlocked readable selection as preview only after verifying tether ownership. Native height is always read fresh, never restored from an old rendered value.
- Snapshot fields (presence metadata `metadata.puppetSize` and command results): `adjustmentCm`, `lockEnabled`, `nativeHeightCm`, `nativeHeightRatio`, `nativeHeightAsset`, `nativeHeightExact`, `forceFullHeight`, `baseRatio`, `targetRatio`, `effectiveRatio`, `effectiveAdjustmentCm`, `effectiveHeightCm`, `effectiveScale`, `representableAdjustmentCm`, `echoClamped`, `clamped`, `clampedAtMax`, `clampedAtMin`, `hookActive`, `supported`, `applied`, `appliedRatio`, `appliedAdjustmentCm`, `appliedHeightCm`, `pending`, `applicationStatus` (`idle|pending|applied|unavailable|error`), `echoAvailable`, `echoReason`, `echoMode`, `synchronised`, `lastApplicationError`.
- If the native Height changes while locked, the hook recalculates from the new native baseline automatically; while unlocked, the preview and effective height use the new baseline. Existing user Echo items (including `缩小浮空`) are captured and restored on unlock/reset/destroy; user-owned Echo step items are suppressed while locked-zero and visible again after unlock. Restore sets the final state and clears ownership tracking before its refresh, so locked-zero/relock/destroy stay truthful even when the user already wears the exact Echo step item Puppet Size selected; `destroy` removes the hook before restoring. A partial sync failure restores locally and makes one best-effort compensating appearance sync + Echo room update; a presence snapshot carrying real state (nonzero, locked or applied) overrides stale saved defaults unless a local write is still pending.

## 7. Slider interaction and scheduling

- Immediate UI intent: pointer/keyboard/input updates the single authoritative selected adjustment, slider value, compact label, effective preview and limit note synchronously without waiting for Puppet confirmation or server responses.
- Bounded scheduling: slider `input` coalesces rapid drag/direction changes to one trailing request (120 ms, created via the existing workspace timer abstraction). Pointer `pointerup`/`pointercancel`/`lostpointercapture`, `change`, lock toggle, Reset, keyboard keyup and menu close finalize/cancel correctly. The final released value is always applied once; intermediate drag values do not spam appearance or network updates.
- Pointer handling uses pointer capture with pointer-ID tracking, handles release outside the slider, touch, pen/mouse and rapid back-and-forth dragging, and ignores events from stale pointer IDs. Keyboard Arrow/Page/Home/End handling snaps to 10 cm steps.
- Latest intent wins: only one request is tracked; superseded request IDs, older control revisions, stale presence during a pending drag, and older failures cannot overwrite newer intent. Reset supersedes pending work. Failed set/unlock reverts to the last confirmed state.
- UI lifecycle closes/cancels timers, pointer capture and global listeners on unmount, selection change or menu close. There is no permanent `requestAnimationFrame`, interval, observer or polling. A bonded Puppet without a snapshot receives one read-only `puppetSize.get` per selection/connect transition.

## 8. Implementation architecture and performance

Runtime modules in `runtime-2`: `Features/Puppet-Size-Shared.js` (pure model/constants/validation/computation/format), `Features/Puppet-Size-BC.js` (Echo probe, appearance adapter, render hook, ownership/rollback/snapshot), `Features/Executors/Puppet-Size.js` (commands, state, apply/rollback, get reconcile, presence, cleanup). Lazy bundle: `Features/Controls/Puppet-Size.js` (catalogue metadata, workspace, declarative mini). No new storage schema, protocol, dependency, transport or background task.

Performance (local Node VM measurements, illustrative and not live browser/game):

- Render hook: ~8.3 µs/call for the local Player, ~0.57 µs/call for an unrelated character with no Echo step item, ~5.3 µs/call for a remote Echo step wearer. Zero refresh/sync/write/item-update calls and no extra hook installs. With Echo missing: zero hooks, refreshes, syncs or writes.
- 2,000 identical locked applies: ~6.8 µs/call, zero refreshes, syncs, writes, room updates or hook installs.
- Snapshot: ~6.9 µs/call over 20,000 reads, non-mutating. `computeSize`: ~5.9 µs/call over 20,000 calls.
- Real changes: 7 adjustments produced exactly 7 refresh/sync/write/room-update calls. 25 lock/unlock cycles produced 50 refresh/sync/room-update calls, 25 writes, 25 removes and zero extra hook installs.
- Slider drag: one bounded 120 ms trailing timer while editing, one command on release/change, no UI work on stale responses. Idle overhead is zero polling/work; the only persistent cost is the single render hook for receiver rendering while Echo is available.

## 9. Compatibility and verification boundary

- Hooks use the official Mod SDK API and chain through `next(args)`. Other Mod SDK hooks cooperate; a higher-priority hook that runs after Puppet Size or a non-SDK replacement can override or bypass rendering — inherent mod coexistence, not fought.
- Appearance writes touch only the Echo group `额外身高_Luzi`, capture/restore the user's prior item, and never modify Echo's assets or other groups. Native `Height`, `HeightModifier` and `HeightRatioProportion` are untouched. Existing Echo `缩小地上/缩小浮空` items are preserved but ignored for sizing.
- Missing Echo, outdated/mismatched Echo assets, missing BC helpers/SDK, refresh/sync errors, malformed payloads, unauthorized/stale commands and destroy/unmount all fail closed as documented above.
- **BCX/BC+ live coexistence is NOT TESTED.** Same function-hook cooperation is expected through Mod SDK, but unverified in a real client.

### Automated coverage (mocked only)

- `Tests/PuppetSize.test.js` (13): shared mapping/validation/independent lock/computeSize; BC capability/Echo items/sync/minimal updates/repeat no-op/clamps; pre-existing Echo item restore/locked-zero suppression; remote render, hook cooperation and pose fields; rollback/missing APIs/lost Echo; executor commands/snapshot/unavailable/lazy reconcile; Core persistence/restore/role-swap/rollback; catalogue/Control-State/Active wiring; static no-polling/override guards.
- `Tests/PuppetSizeUI.test.js` (28): simplified layout/no removed elements, native/effective/clamp/unavailable display, exact lock label and independent toggle, Reset, pointer/keyboard/touch drag, snapping, pointer capture/cancel/lost capture/release outside, menu close/selection change mid-drag, debounce/coalescing/final-value-wins, stale responses and revisions, failure rollback and failed-record reopen, reopening, cleanup, design-token/no status-colour guards.
- `Tests/PuppetSizeMultiplayer.test.js` (5): sender Echo item and minimal sync; PC+Echo receiver rendering with zero feedback; stock Echo-only limitation; no-Echo drop; authenticated command/malformed/unauthorized rejection; rapid latest-intent and stale revision; independent unlock/lock/reset; reconnect restore/unlock persistence; repeated-identity bounded traffic; missing-Echo unavailable state.
- `Tests/PuppetSizePerformance.test.js` (6): hook cost/scope, idempotence, no Echo idle zero work, non-mutating snapshots, computeSize throughput, static runtime guards.

Task 53 totals: **910 tests pass / 0 fail across 93 files**; production build `63f924ba9360de3a` (`0.35.0`, 21 bundles). Full numbers are in `PROGRESS.md` and `AI_STATE.txt`.

### Task 53 audit record

One read-only independent `freebuff-auditor` pass ran alone after implementation. Scores: SPEC 5/10, DESIGN 5/10, CORRECTNESS 5/10, QUALITY 5/10. It independently confirmed 50/50 focused and 908/908 full tests at that point, manifest `e6cd05db0d69d7ec`, clean `git diff --check`, and the stock Echo-only receiver limitation against BC `28690bd9` and Echo `4087c47`. High findings fixed by the lead before delivery:

1. A pre-existing Echo step item matching the locked selection could leave a stale `HeightRatio` after locked-zero, relock or destroy. `restoreOwned` now sets the final state and clears ownership before its refresh; a matching relock refreshes once when the rendered ratio differs; `destroy` removes the hook before restoring. Regression test covers locked-zero, snapshot ratio truth, relock and destroy with a user-owned `身高减40cm`.
2. Late Echo load never armed the receiver hook on an unlocked client, and the UI never sent `get` while unavailable. `get` now reconciles and arms the hook for locked and unlocked clients; the workspace sends one bounded recovery probe per selection/connection/open with `getRequestedFor` preventing repeats. Tests cover late unlocked Echo and the unavailable-state probe.
3. Partial-sync rollback now makes one best-effort compensating appearance sync + Echo room update, and an authoritative presence snapshot with real state overrides stale saved defaults. Regression test added.

Medium quality/UI follow-ups applied: removed the extra selected-target line, second effective-status line and normal-state footer message so only Native BC Height, Effective Height, slider, exact lock label and Reset remain; a compact baseline note appears only under ForceFullHeight; the Effective Height label tooltip states the BC native display scale (`0.01 ratio = 2 cm`); stale fixtures were refreshed and the stock Echo-only test now registers a dead-API hook and proves BC refresh never invokes it. No second audit was run. Post-fix totals: 910 pass / 0 fail across 93 files; build `63f924ba9360de3a`. The stock Echo-only receiver requirement remains unmet because stock Echo hooks the dead `CharacterAppearanceGetCurrentValue` function.

### Real-game checks still required (NOT TESTED here)

1. Sender: Puppet Client + Echo; receiver: Echo but **no** Puppet Client. Confirm the known current limitation (no size change) and retest if Echo fixes its height hook or adds a supported mechanism.
2. Sender and receiver both with Puppet Client + Echo, two separate accounts: verify remote size at +40, +20, −10, −40 and clamped −150/−100; confirm the receiver needs no Puppet Client interaction beyond loading Puppet Client for rendering.
3. Receiver without Echo: confirm no change and no errors.
4. Slider feel with real mouse/touch/keyboard, rapid dragging, releasing outside, opening/closing mid-drag, and lock toggle mid-drag.
5. Confirm native vs effective display at all native heights, Force Full Height, and clamped −150..−50 notices.
6. Verify persistence across reload/reconnect/room transfer, native Height changes while locked/unlocked, pose changes (All Fours, Hogtied, kneeling), clothing/restraint alignment and the +40 cm >1.0 canvas behavior with Echo's drawMod.
7. Verify lock ON/OFF/Reset, pre-existing Echo equipment restore, and coexisting BCX/BC+ mods in a real browser.
