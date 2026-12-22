# Bondage Club pose source research (Task 30, Position Controller rework)

Read-only reference investigation for the arm-control/All Fours/illustration rework. Upstream reference: official `BondageProjects/Bondage-College` `master` snapshot cloned to a temporary folder outside the repository. No upstream code is copied here; only behaviour is summarised with local file references.

- Upstream commit: `457b7314b2e75b097d6a539a9d870306bfe0c0ba` (`2026-12-21`, "Merge branch 'feature/newTiles' into 'master'").
- Upstream paths below are relative to that clone's `BondageClub/` directory.
- Limitation: this is current upstream `master`, not a live Bondage Club server/client session. A live game build can lag or differ; live behaviour remains **NOT TESTED**.

## 1. Pose state, availability and refresh semantics

- `Scripts/Character.js:184-202`: `Character.PoseMapping` is the effective drawn pose map (`Character.Pose` returns its values). `Character.ActivePoseMapping` is the selected active map, initialised to `{ BodyLower: "BaseLower", BodyUpper: "BaseUpper" }`. `Character.ActivePose` returns `Object.values(ActivePoseMapping)`; its setter maps an array/string to `ActivePoseMapping = PoseToMapping.Scalar(...)`.
- `Scripts/Character.js:216-228`: `AllowedActivePoseMapping` starts as `{}`. The `AllowedActivePose` getter flattens `Object.values(AllowedActivePoseMapping)` into an array. **For an unrestricted character the getter returns `[]`, even though every pose is allowed.** The setter rebuilds the mapping from an array.
- `Scripts/Pose.js:155-165` (`PoseAvailable`): looks up `C.AllowedActivePoseMapping[category]`; returns `poseList?.includes(poseName) ?? true`. Therefore:
  - category key absent (`undefined`) = **unrestricted (true)**;
  - category key is an explicit array = pose must be in that array (`[]` = nothing allowed).
- `Scripts/Pose.js:169-177` (`PoseCategoryAvailable`): `!poseNames || poseNames.length > 0`. Absent category = available; explicit empty array = unavailable.
- `Scripts/Pose.js:185-192` (`PoseSetByItems`): same lookup but defaults to `false` when the category key is absent (it asks whether items explicitly set the pose).
- `Scripts/Pose.js:243-327` (`PoseRefresh`): rebuilds `AllowedActivePoseMapping = {}` from item `AllowActivePose` intersections, then computes `PoseMapping` as the intersection of `ActivePose` with allowed poses. Important rules:
  - any item allowing `BodyUpper`/`BodyLower` without also allowing `BodyFull` sets `AllowedActivePoseMapping.BodyFull = []` (lines 273-276);
  - `BodyFull` wins over `BodyUpper`/`BodyLower` if both are eligible (lines 317-323);
  - otherwise missing categories default to `BaseUpper`/`BaseLower`; there is a historical `BodyHands`/`TapedHands` replacement rule at lines 326-328.
- `Scripts/Pose.js:109-136` (`PoseCanChangeUnaidedStatus`): returns `NEVER` when the pose is missing or `PoseAvailable` is false; `NEVER_WITHOUT_AID` when `ChatRoomOwnerPresenceRule("BlockChangePose", C)` is true; otherwise `ALWAYS` for every non-`BodyLower` category (including `BodyFull` and `BodyUpper`). Only `BodyLower` standing/kneeling transitions can return `ALWAYS_WITH_STRUGGLE`. `PoseAllKneeling` = `["Kneel","KneelingSpread"]`; `PoseAllStanding` = `["BaseLower","LegsClosed","Spread"]` (`Scripts/Pose.js:7-13`).
- `Screens/Online/ChatRoom/ChatRoom.js:7198-7212` (`ChatRoomOwnerPresenceRule`): `BlockChangePose` returns `true` when the rule is active, the player is fully owned and the owner is inside; `false` otherwise.

## 2. All Fours and why the old gate failed

- `Assets/Female3DCG.js:83695-83809` (`PoseFemale3DCG`): `AllFours` is a `BodyFull` pose with `OverrideHeight: { Height: -560, Priority: 50 }`, `MovePosition` for tail/butt/head, and **`AllowMenuTransient: true`** (lines 83758-83767). `Hogtied` is the other `BodyFull` pose; `Spread` (`BodyLower`) and `TapedHands` (`BodyHands`) exist but have no `AllowMenu` flag.
- `Scripts/Dialog.js:5101-5115`: the self pose menu includes poses where `pose.AllowMenu || pose.AllowMenuTransient`, so `AllFours` is offered. `Dialog.js:5083-5086` checks `PoseAvailable(C, pose.Category, pose.Name)` for its disabled/status text.
- `Scripts/Asset.js:628-689` (`AssetParsePosePrerequisite`): an asset that allows `Kneel` (BodyLower) with **no** `BodyUpper` poses automatically gets `"AllFours"` appended to its `AllowActivePose` list (lines 664-666). Separately, if `Kneel` and/or `BackElbowTouch` are allowed, `"Hogtied"` is auto-added (lines 649-657).
- `Scripts/Inventory.js:285` (`CanAllFours`): prerequisite check is exactly `!PoseAvailable(C, "BodyFull", "AllFours") ? "CannotAllFours" : ""`.
- **Cause of Puppet Client's All Fours failure:** the executor's `allFoursAvailability()` additionally required `Array.isArray(player.AllowedActivePose) && player.AllowedActivePose.includes("AllFours")`. For an unrestricted character, `AllowedActivePoseMapping` is `{}` and the `AllowedActivePose` getter returns `[]`; `PoseAvailable` correctly returns `true`, but the extra `includes` check returned `false`, so the UI and commands reported All Fours unavailable on every default character. Explicit item restrictions (`AllowedActivePoseMapping.BodyFull = []`) must still block it; `PoseAvailable` already expresses that rule. The existing test mocks hid the bug by setting `AllowedActivePose` to an explicit array containing `"AllFours"` instead of deriving it from the mapping.
- `Scripts/Pose.js:201-238` (`PoseSetActive`) handles `AllFours` directly: `newPose.Category === "BodyFull"` replaces `ActivePoseMapping` with `{ BodyFull: "AllFours" }`; it then deletes `BodyUpper`/`BodyLower`. Subsequent `CharacterRefresh` → `PoseRefresh` recomputes `PoseMapping` (BodyFull wins when allowed). Because `PoseSetActive` does not check availability itself, Puppet Client must keep checking `PoseAvailable`/category/room rules first, or an active pose can be silently dropped by `PoseRefresh`.

## 3. Applying poses, transitions and resets

- `Scripts/Pose.js:201-238`:
  - invalid/null `poseName` resets `ActivePoseMapping` to `{ BodyLower: "BaseLower", BodyUpper: "BaseUpper" }`;
  - `newPose.Category === "BodyFull"` **or** `ForceChange === true` sets `ActivePoseMapping = { [category]: name }` only;
  - otherwise it deletes entries whose pose is invalid, lacks `AllowMenu`, or is `BodyFull`; note `AllFours` has `AllowMenuTransient` but no `AllowMenu`, so it is treated as non-menu and cleared by any individual call;
  - then it sets the new category pose and fills missing `BodyUpper`/`BodyLower` with `BaseUpper`/`BaseLower`;
  - only when the mapping actually changed does it call `CharacterRefresh(C, false)`.
- **ForceChange caution:** passing `ForceChange = true` for an individual pose discards the other individual category (e.g. changing only upper would wipe lower). Puppet Client's planner should keep `ForceChange` false and issue ordered `PoseSetActive` calls.
- **Leaving All Fours:**
  - target `{ upperPose: "BaseUpper", lowerPose: "Kneel" }` from `{ BodyFull: "AllFours" }` needs only `PoseSetActive(C, "Kneel")`: the individual branch clears `BodyFull`, sets `BodyLower: "Kneel"` and fills `BodyUpper: "BaseUpper"`.
  - target with a non-default upper pose (e.g. `Yoked` + `Kneel`) needs `PoseSetActive(C, "Kneel")` then `PoseSetActive(C, "Yoked")` (lower then upper, matching LSCG `ForcePose` order used by the existing controller). Either call alone cannot set both categories; no single BC API sets two categories at once.
  - entering All Fours from individual needs one call: `PoseSetActive(C, "AllFours")`.
  - switching between individual poses needs only the changed category call(s), lower first if both change. If current mapping is an unknown full pose (e.g. `Hogtied`), the first individual call clears it and fills defaults, so the planner can use the same "leaving full" path.
- `Scripts/Dialog.js:5302-5312` (`_DialogPoseMenu._ClickButton`) is the native reference sequence: skip if `C.PoseMapping[pose.Category] === pose.Name`; `PoseSetActive(C, pose.Name, undefined, false)`; then, only when `CurrentScreen === "ChatRoom"`, `ServerSend("ChatRoomCharacterPoseUpdate", { Pose: C.ActivePose })`.
- `Scripts/Character.js:1750-1756` (`CharacterRefresh`): calls `AnimationPurge`, `CharacterLoadEffect`, `PoseRefresh`, `CharacterLoadCanvas`. `PoseSetActive` already calls `CharacterRefresh(C, false)` on a mapping change, so:
  - the executor's previous pre-apply `CharacterRefresh(player, false)` is not required for normal current availability data (BC refreshes on appearance changes) and adds a full refresh;
  - a separate `CharacterLoadCanvas` after `PoseSetActive`/sync is redundant because `CharacterRefresh` already loaded the canvas.
  - `Push = false` in `PoseSetActive` means no `ServerPlayerAppearanceSync`; pose sync is still the explicit `ChatRoomCharacterPoseUpdate` send.
- Reset: `PoseSetActive(C, null)` resets both categories to base in one call. Equivalently, planning to `BaseUpper` + `BaseLower` from a full or base pose can use a single `PoseSetActive(C, "BaseLower")`; the planner's reset-to-defaults result is correct either way.

## 4. Multiplayer pose synchronisation

- `Scripts/Messages.d.ts:1126-1132`: `ServerCharacterPoseUpdate { Pose: AssetPoseName | readonly AssetPoseName[] | null }`; `ServerCharacterPoseResponse { MemberNumber: number; Pose: readonly AssetPoseName[] }`. Outgoing payload uses `Player.ActivePose` (an array such as `["BaseUpper","BaseLower"]` or `["BaseUpper","Kneel"]` or `["AllFours"]`). `ChatRoomCharacterPoseUpdate` is declared at `Messages.d.ts:1242`.
- `Screens/Online/ChatRoom/ChatRoom.js:5593-5610` (`ChatRoomSyncPose`, registered in `Scripts/Server.js:59`): finds the room character by `data.MemberNumber`, sets `character.ActivePose = data.Pose` (setter validates/maps it), calls `CharacterRefresh(character, false)` (which recomputes `PoseMapping` from the receiving character's own `AllowedActivePoseMapping` and redraws canvas), then copies `character.ActivePose` into `ChatRoomData.Character`.
- Implication: send `{ Pose: player.ActivePose.slice() }` after a successful local change, only in `ChatRoom`; remote clients apply it through normal `PoseRefresh`. The server envelope supplies `MemberNumber`; no extra payload fields are needed. Avoid sending pose updates when no mapping changed, and avoid calling `CharacterLoadCanvas` locally after the native refresh.

## 5. Position Lock hook targets (verified present upstream)

All hook paths used by the current executor exist in upstream `master` with compatible argument positions:

| Hook path | Upstream location | Signature / Puppet Client use |
|---|---|---|
| `DialogSelfMenuMapping.Pose._ClickButton` | `Scripts/Dialog.js:5302-5312`, mapping at `5606`; invoked via `dialogMenu._ClickButton(this, dialogMenu.C, clickedObj, equippedItem)` at `2991` | `(button, C, pose)`; character is arg index 1, matching `hookCharacter(args, 1)`. Blocks manual pose-menu changes while locked. |
| `ChatRoomToggleKneel` | `Screens/Online/ChatRoom/ChatRoom.js:2995-3014` | `()` no args; hook returns without calling `next` while locked. |
| `ChatRoomAttemptStandMinigameEnd` | `Screens/Online/ChatRoom/ChatRoom.js:3186-3198` | async `()` no args; blocked while locked. |
| `ChatRoomKneelStandAssist` | `Screens/Online/ChatRoom/ChatRoom.js:5922-5934` | `(C)` character at arg index 0, matching `hookCharacter(args, 0)`. |
| `ChatRoomSafewordRevert` | `Screens/Online/ChatRoom/ChatRoom.js:6806-6825` | `()` no args; wrapper releases lock state before `next(args)`, so Safeword remains available while locked. |
| `CharacterRefresh` | `Scripts/Character.js:1750-1786` | `(C, Push = true, RefreshDialog = true)`; character at arg index 0; reconcile after `next(args)` with `internalApply` guard. |

No upstream rename or signature break was found for these targets at the recorded commit.

## 6. Arm/upper, lower and All Fours artwork audit

Inspected the official `Assets/Female3DCG/{BodyUpper,BodyLower,ArmsLeft,ArmsRight,HandsLeft,HandsRight}` layers for `Normal_White` (front view) and `BodyUpper/AllFours`, plus a temporary composite contact sheet. No upstream art is copied into the repository.

| Pose | Category | Front-view appearance | Assessment |
|---|---|---|---|
| `BaseUpper` | BodyUpper | Arms hang down at the sides; hands meet/fold in front of the pelvis (`ArmsLeft/Right/Normal`, `HandsLeft/Right/Normal`). | Keep. Label "Arms Down"; description should mention hands folded in front (current text does). |
| `Yoked` | BodyUpper | Upper arms angle out/down from the shoulders, elbows bend, forearms rise vertically with open hands beside the head. | Keep, distinct "hands up" pose. "Yoked" alone is not descriptive; label "Hands Up" with tooltip naming Yoked. Icon must show elbows out and hands beside head, not a horizontal T-pose. |
| `OverTheHead` | BodyUpper | Both arms rise and curve over the head; elbows flare outward and hands meet above the crown. | Keep. Distinct from Yoked; label "Arms Over Head" (hands together above head). Icon should show the diamond/arch with hands meeting at the top, not two separate raised arms. |
| `BackBoxTie` | BodyUpper | Arms behind the back; from the front the upper arms hang at the sides, elbows slightly out near the waist, and forearms/hands are hidden behind the torso. | Keep. Label "Box Tie"; icon should show arms going behind the torso with no folded hands in front. |
| `BackElbowTouch` | BodyUpper | Arms folded/tucked tightly behind the back with elbows close; from the front only tiny elbow slivers are visible and hands/forearms are hidden. | **Retire from the controller catalogue.** Visually almost indistinguishable from Box Tie / "arms behind back" in front view, and the current icon invents visible folded forearms. The pose remains in the game catalogue for items/other extensions; stored controller records should migrate (Box Tie is the closest remaining pose). |
| `BackCuffs` | BodyUpper | Arms held down behind the back with wrists together low behind the lower back/hips; from the front an elbow and hand/cuff shape is visible near the hip. | Keep. Distinct from Box Tie (straight-down arms, low wrists vs elbows-out box tie). Label "Back Cuffs"; description should say wrists together behind the lower back, not elbows bent. |
| `BaseLower` | BodyLower | Standing, legs slightly apart. | Keep, icon correct in principle. |
| `LegsClosed` | BodyLower | Standing with legs together. | Keep. |
| `Kneel` | BodyLower | Kneeling with knees and lower legs close together; height lowered by 250. | Keep; icon should show folded lower legs/knees on the ground rather than a standing bend. |
| `KneelingSpread` | BodyLower | Kneeling with knees spread wide and lower legs/feet apart (`MovePosition` shifts lower-body groups outward); height lowered by 250. | Keep; icon should show wide knees with shins/feet apart. |
| `AllFours` | BodyFull | On hands and knees, torso pitched forward, head lowered, hands/arms supporting at the front, hips/knees at the back (`BodyUpper/AllFours` plus `HandsLeft/Right/AllFours`; BodyLower base art is hidden in this pose). | Keep as the one Full Body option. Use a clear side-view stickman facing left: low head, horizontal torso, front arms down to the ground, thigh down from hip and shin folded back along the ground. |

Keeping five upper options (`BaseUpper`, `Yoked`, `OverTheHead`, `BackBoxTie`, `BackCuffs`) is supported by the artwork: each has a meaningfully different front silhouette or wrist/elbow placement; `BackElbowTouch` is the clear duplicate/hidden pose to remove. Retiring `BackElbowTouch` from the controller does not alter the game's catalogue or item behaviour.

## 7. Review of Puppet Client implementation (observed during concurrent agent work)

The task agents were editing these files while this review ran; findings below are against the observed working tree and should be rechecked after integration.

- **Fixed in observed executor:** `allFoursAvailability()` no longer checks `AllowedActivePose.includes("AllFours")`; it relies on `PoseAvailable(player, "BodyFull", "AllFours")`, category availability, catalogue validation and room/unaided checks (`Features/Executors/Position-Controller.js:338-369`). `applyTarget` now uses `PuppetClientPositionTransition.planSet` and `PoseSetActive` per call, verifies effective mapping, and sends only `ChatRoomCharacterPoseUpdate` with `TRANSITION.syncPayload(activePoseList())`; it no longer forces a pre-refresh or extra `CharacterLoadCanvas` (`:424-445`, `:640-735`).
- **Risk to verify (stored-record migration):** the executor's `isStoredUpper` and `recognisedStoredPayload` still use `SHARED.isUpperPose(...)` / legacy keys, not `SHARED.isStoredUpperPose(...)`. A stored new-format record with `upperPose: "BackElbowTouch"` (or old compact `armPosition: "BackElbowTouch"` in the new branch) can be rejected as invalid instead of migrating to `BackBoxTie`, even though `Shared.resolveUpperValue` supports the retired pose. The executor should use `SHARED.isStoredUpperPose` for both storage recognition paths (`Features/Executors/Position-Controller.js:968-1004`).
- **Inaccurate UI copy:** `ALL_FOURS.tooltip` in Shared still says "requires supporting items and AllowedActivePose" (`Features/Position-Controller-Shared.js:108`). All Fours is available by default when unrestricted; it is only blocked by item/room restrictions. Update tooltip/description to describe the hands-and-knees pose and override behaviour.
- **Transition planner contract:** `Features/Position-Transition.js` (lead scaffold, owned by the reliability agent) implements `planSet`, `planRestore`, `planReset` and `syncPayload`. Verified against upstream: `planSet` skips `BaseUpper` after leaving a full/unknown pose because `PoseSetActive` fills defaults; individual changes are ordered lower then upper; restore supports a raw `BodyFull` string such as `Hogtied`; `syncPayload` returns a copied `{ Pose: [...] }`. Tests should confirm unknown/full current mappings and no-op cases.
- **Control integration:** `Features/Controls/Position-Controller.js` now requires `PuppetClientPositionIcons` and resolves icon URIs once at tile creation (`:22-28`, `:509`, `:573`); no local SVG builder remains in the observed tree. The build config must include `Features/Position-Icons.js` before the control module in the control bundle, and UI/Integration test harnesses must load Shared + Icons before the control.
- **Illustration scaffold:** `Features/Position-Icons.js` in the observed tree is still the lead scaffold with rough geometry (T-pose Yoked, generic All Fours, no Box Tie vs Back Cuffs distinction); the illustration agent is replacing it. The style constants (`#ffe0ee`, 4.2 stroke, round caps/joins, 64×64 viewBox, cached data URIs) match the existing aesthetic.
- **Minor performance note:** `availabilityMapSnapshot()` calls `categoryAvailability()` for every pose check (which repeats category calls). This is small but could be reduced to one category read per snapshot; not required for correctness. `snapshot()` still clones availability each time.

## Implementation implications

1. Remove only the incorrect `AllowedActivePose.includes("AllFours")` gate; keep `PoseAvailable` + `PoseCategoryAvailable` + catalogue + room/unaided checks, and use `PoseAvailable` semantics (undefined category = allowed, `[]` = blocked) in tests and mocks.
2. Keep native `PoseSetActive` calls with `ForceChange` false; plan lower-then-upper for individual changes, skip `BaseUpper` when leaving a full pose, and send one `ChatRoomCharacterPoseUpdate { Pose: activePose }` only in `ChatRoom`. Rely on `PoseSetActive`'s internal `CharacterRefresh`/canvas load; do not add pre-refresh or extra canvas loads.
3. Keep `AllFours` as the only BodyFull controller option; fix its tooltip/description; verify storage migration for retired `BackElbowTouch` → `BackBoxTie`.
4. Catalogue: five upper options (`BaseUpper`, `Yoked`/Hands Up, `OverTheHead`, `BackBoxTie`, `BackCuffs`); accurate labels/descriptions/tooltips; icons must reflect front-view arm/wrist placement and a distinct side-view All Fours.
5. Verify registration/loading order: `Position-Controller-Shared.js` → `Position-Transition.js` before `Executors/Position-Controller.js` in runtime-2; `Position-Icons.js` before `Controls/Position-Controller.js` in the position control bundle. Update build config/tests accordingly and keep all previous loading/caching performance work intact.

## 8. Post-integration status (lead update)

The issues flagged in section 7 were resolved in the final task branch: `Features/Executors/Position-Controller.js` now recognises stored `BackElbowTouch` values through `SHARED.isStoredUpperPose` so they migrate to `BackBoxTie`; the `ALL_FOURS` tooltip no longer claims supporting items/`AllowedActivePose` are required; `scripts/build-config.js` loads `Position-Transition.js` in runtime-2 between Shared and the Executor and `Position-Icons.js` before the control workspace; the UI and integration harnesses load the new modules. `Features/Position-Icons.js` was replaced with the final ten cached stickman figures (five upper, four lower, All Fours), and BackBoxTie's hidden forearms were dimmed after visual review so it is distinct from Arms Down. `npm test` = 489 pass, 0 fail (48 files); app 0.23.0 build `b5d578eb3baefa4f`. Live-game verification remains **NOT TESTED**.

**Not verified here:** live Bondage Club rendering/pose application, live CacheStorage/userscript loader, and behaviour of a live game build older or newer than upstream commit `457b731`.
