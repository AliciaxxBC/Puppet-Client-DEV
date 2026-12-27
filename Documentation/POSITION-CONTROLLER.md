# Position Controller

Status: sections 1–7 are historical Task 30 body-control rework and Task 38 Position Lock reliability notes; sections 8–9 document the current Task 50 responsive-movement overhaul (app version, build ID and test totals are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`). Configuration, pose rules, transitions, icons and the seven lock hooks are unchanged. Live Bondage Club behaviour is **NOT TESTED** in this environment. Verified behaviour comes from the official Bondage Club source snapshot at commit `457b7314b2e75b097d6a539a9d870306bfe0c0ba` (see `Documentation/BC-POSE-RESEARCH.md`) and Node VM tests with mocks that mirror `Pose.js`.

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

## 8. Task 50 — responsive movement pipeline (current source)

### 8.1 What made it slow

- **UI acknowledgement gate:** `Features/Controls/Position-Controller.js` disabled every tile and rejected every click while one `positionController.set` was pending (`hasPendingBlocking()`, `blockingOp()`, `busy` in the mini). The click handler returned `Wait for the current position update to finish.` The controller therefore processed strictly one movement per full round-trip.
- **Verified-write amplification:** each movement performed five verified `ServerPlayerExtensionSettingsSync` writes on the sender (`saveRequestedControl` + `queueControlCommand` journal append, then `acknowledgeControlCommand` + `saveRequestedControl` confirmation + `appendControlHistory`) and three on the Puppet (`saveImposedControl` + `appendControlHistory` + activity log).
- **Response ordering:** `Core/Puppet-Core.js` announced presence metadata before sending the response packet, so the requester waited for the larger presence fan-out before it could reconcile.
- **Executor duplicate work:** `applyTarget()` repeated `stateAvailability()` even when the caller had just validated the same target (`onSet` validated, then `applyTarget` validated again); `snapshot()` rebuilt availability and mapping more than once per call.

### 8.2 New movement lifecycle

**Workspace UI (`Features/Controls/Position-Controller.js`):**

- Valid clicks are accepted immediately even while an earlier `positionController.set` is pending. The initial state read (`getLoading || !remoteKnown`) is still required before sending; disconnected, unverified-capability and verified-unavailable tiles stay blocked.
- `sendSet()` removes every older non-`get` pending operation before recording the new one, so only the newest operation is current intent. `handleSetResponse()` ignores a response when its operation object is no longer the tracked entry (late/superseded responses cannot touch state or status).
- `samePendingRequest()` suppresses a duplicate click on the same still-pending target; clicking the already confirmed active target is still a no-op only when nothing is pending. `pendingActionText()` drives the status pill; tile highlights still come only from the authoritative confirmed snapshot (`confirmed`), never from pending intent. A pending tile marker (`pc-position-tile--pending` / `pos-tile--pending`) and the status text are separate from the selected highlight.
- `intentLockEnabled()` carries the pending lock intent into newer pose payloads (`lockEnabled`), so a pose clicked while a lock change is in flight still preserves the user's lock choice.
- A timeout (`message.status === "timeout"`) keeps the last confirmed state, marks the operation `timedOut`, never disables input, and keeps the operation tracked so a late `ok` confirmation for the latest intent can still reconcile. `queued`/`pending` keeps the operation pending with an honest status. Rejection clears the pending op, sets a failed tile marker on the target and leaves confirmed state unchanged.
- The older `hasPendingBlocking()`/`blockingOp()` gating was removed; `cannotCommand` is now `!connected || getLoading || !remoteKnown`. No timers, polling, observers or listeners were added (listener count unchanged).

**Mini quick controls (same file, `createPositionMini`):**

- The `busy` gate was removed. The mini keeps the latest `lastRequestId`/`pendingPayload`, rejects responses for older request IDs, and validates incoming snapshots with `acceptSnapshot()` (a lower revision never overwrites a newer confirmed snapshot).
- `samePending()` suppresses duplicate pending sends; `intentLockEnabled()` reads the carried lock intent from any active pending payload, so multiple rapid pose clicks after a pending lock change keep the user's lock choice; `applyPendingPayload()` is used only when an `ok` response omits `result`; authoritative snapshots always win. A timeout marks the latest mini request `pendingTimedOut`, keeps it tracked for a late `ok` reconciliation when no newer intent replaced it, and does not block a fresh retry or count as an active duplicate; errors and peer changes clear local pending tracking while keeping confirmed state honest. Mini and workspace still exchange confirmed snapshots through the shared mini bus.

**Executor (`Features/Executors/Position-Controller.js`):**

- `snapshot()` builds one `availabilityMapSnapshot()` and derives current-state availability with `stateAvailabilityFromMap(availability, state)` instead of re-running the game API checks. It reuses the once-computed raw mapping (`rawMapping`) for `pose.mapping`.
- `applyTarget(target, { availabilityValidated: true })` skips repeating the availability sweep inside `applyTarget` when the caller validated the same target in the same synchronous turn. `onSet`, lock reconciliation (`reconcileLockedPose`) and restore still validate once (from the availability map or `stateAvailability`) before applying; an unavailable or invalid target never reaches `PoseSetActive`. Planning, verification, rollback and chat-room sync inside `applyTarget` are unchanged.

**Sender pipeline (`Core/Puppeteer-Core.js`, `Core/Storage.js`, `Core/Session.js`):**

- `sendCommand()` uses the bundled path when the store exposes `saveRequestedControlWithJournal` and the Session exposes `controlCommandQueued`: `Storage.saveRequestedControlWithJournal(record, journalEntry, replaceId)` persists the pending requested record and its durable journal entry in one verified `mutate` write and removes the superseded control journal entry (`ctrl-<previousRequestId>`) in the same write. The old pending timer is cleared and `Session.controlCommandQueued(requestId, previousRequestId, peer)` updates only the in-memory `journalRetryAt` schedule and notifies observers — no second ExtensionSettings write.
- `requestedControlCompleted()` uses the bundled path when `completeRequestedControl` and `controlCommandCompleted` exist: `Storage.completeRequestedControl(requestId, peer, nextRecord, historyEntry)` acknowledges the journal entry, saves the confirmed/failed requested record and appends response history in one verified write; `Session.controlCommandCompleted()` clears the in-memory retry entry and notifies. A stale response (revision or `operationId` mismatch) is acknowledged without overwriting state.
- Mock or older stores/sessions without the new methods use the original multi-step path. If the atomic confirmation write throws, the code logs and falls back to `session.acknowledgeControlCommand()` so the durable journal entry is not retried forever. Validation, revision monotonicity (`existing.revision + 1` per lineage), rollback and the durable journal contract are unchanged.

**Receiver pipeline (`Core/Puppet-Core.js`):**

- When the store exposes `saveImposedControlWithHistory`, the command handler persists the imposed control record and its history entry (`id: "ch-<requestId>"`) in one verified write. Failure still triggers the existing rollback, runtime rollback and `PERSISTENCE_FAILED` response; the executor effect is never reported as saved when the write fails.
- `respond("ok", ...)` now runs before `announcePresence({}, sender)`. The requester gets the authoritative result immediately; the presence packet still carries the same confirmed state/revision. Activity logging and all existing authorization, revision, idempotency and response-cache checks run unchanged.
- The Puppet-side verified writes per movement drop from two (imposed record + history) to one; the remaining receiver write is the observational activity log entry.

### 8.3 Lifecycle invariants and trade-offs

- **Never reintroduce acknowledgement gating:** do not disable Position Controller controls while a set command is pending, and never wait for an old acknowledgement before sending a newer intent. Keep confirmed highlights driven only by authoritative responses, presence or saved confirmed records.
- **Correlation and ordering:** each command carries a request ID (`operationId`) and a monotonic per-control revision. The sender ignores responses for superseded operations; stale/duplicate revisions and operation IDs are rejected before execution; the UI rejects older snapshots. Transport routes are ordered per sender/route; revision guards additionally prevent a late older command or response from overwriting newer state.
- **No receiver-side coalescing:** absolute pose commands are dispatched immediately and only monotonic revisions determine the winner. This reaches the latest intent fastest; intermediate poses may execute briefly. Relative, stateful or non-idempotent commands were not changed.
- **Timeout/lifecycle:** timeouts are status reporting only; they do not retry aggressively or start polling. Queued commands keep the existing bounded journal retry. Disconnect, peer change, role swap and cleanup still cancel pending operations and clear tracking; the mini/workspace request a fresh `get` after reconnect.
- **Unchanged:** permissions, relationship gating, capability checks, availability/room restrictions, lock enforcement and its seven hooks, Safeword, session identity, transport, lazy bundles, schema version and `effectiveEnabled` (lock-only replay). No new dependencies, timers, polling, observers, hooks or network messages were added.

### 8.4 Measured results (local Node benchmark harness, not live BC latency)

| Metric | Before | After |
|---|---|---|
| Sender verified ExtensionSettings writes, single movement (queue + confirmation) | 5 | 2 |
| Sender verified writes, 6 rapid movements total | 20 | 7 (send-phase writes per click: 2,3,3,3,3,3 → 1×6) |
| Receiver verified writes per movement (120 ms/hop end-to-end bench) | 3 | 2 (one remaining activity-log write) |
| Packet order at Puppet | presence → response | response → presence |
| UI rapid clicks accepted (5 clicks before first response) | 1 / 5 | 5 / 5 |
| UI rapid 10 pose changes, commands dispatched | 1 | 10 |
| Final pose after rapid 10 changes | first intent | last intent |
| Executor game API calls per set (bench scenario) | PoseAvailable 28, PoseCategoryAvailable 34, catalogueFind 28, catalogueGets 61 | 22, 28, 22, 49 |
| Sender local scheduling (median, zero-latency harness) | ~1.04 ms single, ~6.23 ms for 6 sends | ~0.83 ms single, ~3.64 ms for 6 sends |
| Response payload size | 1,499 chars | 1,499 chars (unchanged) |

Zero-latency click-to-apply in the harness is ~1.9 ms before and ~1.6 ms after; with 120 ms transport hops, click-to-apply is ~125 ms both before and after because it is network-bound — the improvement is that the UI no longer blocks or drops newer intent while waiting. Source sizes before minification: workspace control 96,885 → 101,422 bytes (1,869 lines; still 0 `setInterval`, 0 `setTimeout`, 5 listeners), executor 67,177 → 69,003 bytes (0 timers/listeners). Final minified bundle sizes and build ID are recorded in [PROGRESS.md](../PROGRESS.md), [AI_STATE.txt](../AI_STATE.txt) and `dist/manifest.json`.

## 9. Task 50 verification

- `Tests/PositionUI.test.js` covers optimistic immediate acceptance of rapid clicks, confirmed-only highlights with pending markers, stale/superseded response suppression, timeout then late confirmation, rejection, lock-intent carry, duplicate suppression and mini quick-control behavior.
- `Tests/PositionPerformance.test.js` is the rapid-input/performance regression suite (single and rapid successive commands, latest-intent end-to-end, delayed/out-of-order/stale responses, constructor path write counts, response-before-presence, persistence failure and bounded pending lifecycle).
- `Tests/StorageCoalesce.test.js` covers the three atomic Storage APIs (requested record + journal with superseded-journal replacement, journal ack + confirmation + history, imposed record + history) including validation and rollback; `Tests/PositionController.test.js` keeps persistence-failure rollback coverage with the failure wrapper applied to both `saveImposedControl` and `saveImposedControlWithHistory`; `Tests/PositionIntegration.test.js`, `Tests/PositionTransition.test.js`, `Tests/PositionAllFours.test.js`, `Tests/PositionBlockingReliability.test.js`, `Tests/MiniControlsFeatures.test.js` and `Tests/ControlSync.test.js` cover execution, lock, Safeword, mini and legacy fallback paths. Full-suite totals and build results are recorded in [PROGRESS.md](../PROGRESS.md) and [AI_STATE.txt](../AI_STATE.txt).
- **NOT TESTED:** live Bondage Club/BCX/BC+ transport ordering and write timing, real `ExtensionSettings` latency, and real browser UI responsiveness with a live Puppet. All measurements come from Node VM/harness simulations.
