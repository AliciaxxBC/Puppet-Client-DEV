# Position Controller

Status: Task 30 body-control rework (app 0.23.0); Position Lock reliability additions are in section 7 (Task 38, app 0.30.0). Live Bondage Club behaviour is **NOT TESTED** in this environment. Verified behaviour comes from the official Bondage Club source snapshot at commit `457b7314b2e75b097d6a539a9d870306bfe0c0ba` (see `Documentation/BC-POSE-RESEARCH.md`) and Node VM tests with mocks that mirror `Pose.js`.

## 1. Native Bondage Club rules used

- `Character.AllowedActivePoseMapping` is `{}` for an unrestricted character. `PoseAvailable(C, category, poseName)` returns `true` when the category entry is `undefined` and returns whether the pose is listed when an explicit array exists (`[]` blocks the category). `Character.AllowedActivePose` is a flattened getter over the mapping, so it is **empty** for an unrestricted character and must not be used as an allow-list.
- `PoseCategoryAvailable(C, category)` is false only when the category exists as an empty array.
- `PoseSetActive(C, poseName, ForceChange = false, RefreshDialog = true)`:
  - a `BodyFull` pose replaces `ActivePoseMapping` with only that category/pose;
  - an individual pose clears `BodyFull`, invalid and non-menu entries, sets its category, and fills missing `BodyUpper`/`BodyLower` with `BaseUpper`/`BaseLower`;
  - it calls `CharacterRefresh(C, false)` (which calls `CharacterLoadCanvas`) only when the mapping changed.
  - `ForceChange=true` is never used by Puppet Client.
- Outgoing sync is one `ServerSend("ChatRoomCharacterPoseUpdate", { Pose: Player.ActivePose })` while `CurrentScreen === "ChatRoom"`. Remote `ChatRoomSyncPose` sets `ActivePose` and calls `CharacterRefresh`.
- No pre-apply `CharacterRefresh` and no separate `CharacterLoadCanvas` are needed: the native `PoseSetActive` call performs both pose refresh and canvas redraw when the mapping changes.

## 2. Options and labels

Upper Body (`BodyUpper`, five options; `allowMenu: true`):

| UI label | Pose | Description | Stickman |
|---|---|---|---|
| Arms Down | `BaseUpper` | Arms rest at the sides with hands folded in front. | Arms hang and bend inward, hands meet at the pelvis. |
| Hands Up | `Yoked` | Elbows bent out to the sides with hands raised beside the head. | Elbows out below shoulders, vertical forearms, hands beside the head (goalpost, not a T-pose). |
| Arms Over Head | `OverTheHead` | Both arms raised above the head with hands together over the crown. | Arms rise past flared elbows and meet above the head. |
| Box Tie | `BackBoxTie` | Upper arms at the sides with elbows slightly out and forearms folded behind the back. | Bright upper arms with slightly out elbows; dimmed hidden forearms fold behind the torso, no front hands. |
| Back Cuffs | `BackCuffs` | Arms held down behind the back with wrists together at the lower back. | Close upper arms, dimmed wrists joining low behind the back with a cuff marker. |

`BackElbowTouch` (old label "Elbows Together") is **retired** from the controller because its arms are hidden behind the torso and look nearly indistinguishable from Box Tie from the front. It remains in the game catalogue for items/other extensions. A retired option is never emitted by new commands; stored `BackElbowTouch` records and legacy `elbows` keys migrate to `BackBoxTie`.

Lower Body (`BodyLower`, four menu options; `Spread` is non-menu and excluded): `BaseLower` (Standing), `LegsClosed` (Legs Closed), `Kneel` (Kneeling, knees close together, shins folded back), `KneelingSpread` (Knees Spread, knees wide, shins folded back).

Full Body (`BodyFull`, one option): `AllFours` (All Fours, `AllowMenuTransient: true`). `Hogtied` is not substituted. Default approval follows `PoseAvailable`: unrestricted characters can use All Fours; item restrictions (`AllowedActivePoseMapping.BodyFull = []` or a list without `AllFours`) block it honestly.

All ten illustrations are generated from `Features/Position-Icons.js` (pure cached SVG data URIs, 64x64, `#ffe0ee`, 4.2 round stroke, dimmed secondary limbs, no external assets/animation). The control bundle loads this module before the workspace; icons are resolved once at tile creation, never rebuilt on render.

## 3. State and migration

Canonical payload/snapshot: `{ upperPose, lowerPose, fullPose, lockEnabled, lastUpperPose, lastLowerPose }` using actual pose names. `fullPose` is `null` or `"AllFours"`; when active, `upperPose`/`lowerPose` are `null`. `lastUpperPose`/`lastLowerPose` are remembered preferences used when leaving All Fours. `mode`/`armPosition`/`legPosition` are never emitted; stored records with those fields, legacy `positionId` values, `BackElbowTouch`, or legacy keys (`down`, `yoked`, `up`, `back`, `elbows`, `wrists`, `stand`, `closed`, `kneel`, `kneelspread`) migrate via `sanitisePayload`/`resolveUpperValue`. New commands reject `BackElbowTouch` and other unsupported values. Restore recognition accepts stored retired values via `isStoredUpperPose`; invalid stored records fail closed; only `lockEnabled === true` records restore.

## 4. Transitions and execution

`Features/Position-Transition.js` is a pure planner (runtime-2, after Shared and before the executor) returning `{ alreadyCurrent, calls, targetMapping }`:

- **Full pose:** one call `[fullPose]` when not already active; `AllFours` → `AllFours` is a no-op.
- **Individual target while individual:** only changed components, lower before upper.
- **Leaving All Fours or an unknown full mapping:** `[target.lowerPose]`, plus `[target.upperPose]` only when the target upper is not `BaseUpper`, because the first individual `PoseSetActive` clears `BodyFull` and restores the default upper pose. Example: All Fours → Arms Down + Kneel uses one call (`Kneel`); All Fours → Hands Up + Knees Spread uses two (`KneelingSpread`, then `Yoked`).
- **Restore:** `planRestore` restores a raw previous snapshot (including unsupported full poses such as `Hogtied`) or valid individual components; `planReset` targets `BaseUpper` + `BaseLower`.
- **Sync:** `syncPayload(activePose)` returns a fresh `{ Pose: [...] }` copy.

`applyTarget()` validates target/catalogue, availability (`PoseCategoryAvailable`, `PoseAvailable`, room/unaided rule), skips matching targets, executes planned native `PoseSetActive` calls, verifies effective `PoseMapping`/`ActivePose`, sends one chat-room sync, and restores the previous mapping on verification or sync failure. All Fours is available through the same path (`PoseAvailable(Player, "BodyFull", "AllFours")`). Lock reconciliation, reset/clear and Safeword restore use the same planner. `Position Lock` remains enforced locally with seven verified hooks (`DialogSelfMenuMapping.Pose._ClickButton`, `ChatRoomToggleKneel`, `ChatRoomAttemptStandMinigameEnd`, `ChatRoomKneelStandAssist`, `CharacterRefresh`, `ChatRoomSafewordRevert`, and the Task 38 Player-targeted `PoseSetActive` guard); Safeword releases the lock with a disabled tombstone.

## 5. Performance and preserved architecture

- Manifest v2 / 13-bundle / lazy-loading / SHA-256 caching architecture is unchanged. `Position-Transition.js` loads with runtime-2; `Position-Icons.js` stays inside the lazy `position-control` bundle.
- Icons are cached once as data URIs; the UI builds tiles once and updates text/classes/attributes incrementally without DOM reconstruction or icon rebuilds.
- Removed per-apply `CharacterRefresh` and all extra `CharacterLoadCanvas` calls; unchanged targets are no-ops and no-op transitions send no pose/sync calls.
- No polling, new timers, observers or additional listeners were added; existing hooks/listeners are cleaned up on stop.
- CSS colours, gradients, shadows, spacing and layout tokens are unchanged.
- Task 38 adds one Player-targeted `PoseSetActive` hook while a lock is active; it is removed with the other six hooks on disable/release/cleanup. Server `ChatRoomSyncPose` updates and reconciliation are unchanged, so remote/forced pose sync still reaches the client and is reconciled normally.

## 6. Verification and limits

`node --check` passes on all changed modules and bundles; `npm run build:bundles` produces app 0.23.0 (manifest v2, 13 bundles); `npm test` passes 489 tests in 48 files, including `PositionAllFours`, `PositionIcons`, `PositionTransition`, `PositionController`, `PositionUI` and `PositionIntegration`. Icons were rendered in a local headless Edge contact sheet and visually checked. **Live Bondage Club appearance, real multiplayer sync, real CacheStorage and hook ordering with other mods are NOT TESTED.** Manual live checks: select each upper/lower option and confirm it matches its label/icon; enter/leave All Fours in both orders; verify upper-only/lower-only changes; test Position Lock and Safeword; test a second client sees the pose sync.

## 7. Task 38 Position Lock reliability (app 0.30.0)

- Position Lock now owns seven hooks: the four manual pose-path stops, `CharacterRefresh` reconciliation, native `ChatRoomSafewordRevert` release, and a priority-100 `PoseSetActive` guard installed only while a lock is active.
- The `PoseSetActive` guard blocks only calls targeting the locked Player (identity via `C === Player` / `IsPlayer()`), returns without running the original, and lets calls for other characters pass through. Puppet-initiated internal applies, reset/clear and Safeword releases bypass the guard; Safeword still clears the lock before restoring the pose.
- Named direct BC/BCX/item script paths that end in `PoseSetActive(Player, poseName)` (including BCX `!arms`, `!legs` and `!allfours`-style commands) are blocked before the pose changes instead of only being reverted after the next `CharacterRefresh`. A null/empty pose reset passes through so Bondage Club's own room/NPC resets (such as `ChatRoomMaidSentOutForDrinks` calling `PoseSetActive(Player, null)`) still run; `CharacterRefresh` reconciliation then restores the locked pose while the lock remains active. Server pose sync (`ChatRoomSyncPose`/`PoseRefresh`) does not call `PoseSetActive` on the Player and remains covered by reconciliation.
- All seven hooks are removed on unlock, disable, untether, Dom block, transfer, account switch and cleanup. No polling, timers, observers or extra network traffic were added.
- Regression coverage: `Tests/PositionController.test.js` (seven-hook lifecycle), `Tests/PositionBlockingReliability.test.js` and `Tests/BlockingReliabilityQA.test.js` (direct pose-route blocking, other-character pass-through, Safeword/internal-apply bypass, BCX-style chaining). Live Bondage Club, BCX and item-script behaviour remains **NOT TESTED**.
