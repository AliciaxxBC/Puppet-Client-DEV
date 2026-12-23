# Perception — Bondage Club research and appearance architecture

Research-only reference for the **Perception** feature. Perception is an independent Puppet Client feature: it does not copy HypnosisAddon code and does not depend on HypnosisAddon, BCX or BC+.

## Sources inspected

- Bondage Club (`BondageClub/` directory), read-only clone at commit `ecc9e1ded369fd334474fe2cd43b630989837919` (`Beta 3`, 2026-08-14).
- HypnosisAddon, read-only clone at commit `680b74e03b03ddadf6b8b32b5495dc6d6db94592` (2026-12-20), used as a behaviour reference only.
- Project files: `Core/Compatibility.js`, `Core/Vendor-Mod-SDK.js` (Mod SDK 1.2.0), `Documentation/COMPATIBILITY.md`, `Features/Perception-Shared.js`, and the hook usage in `Features/Executors/Interface-Control-*.js` and `Features/Executors/Position-Controller.js`.
- Live Bondage Club, BCX, BC+ and browser visual verification were **not** performed in this research. Compatibility conclusions for BCX/BC+ are based on the Mod SDK contract and project documentation; live coexistence remains **NOT TESTED**.

Line numbers below refer to the commits listed above.

---

## 1. Authoritative character state vs local presentation state

### Authoritative state

- `Player.Appearance` is the authoritative worn-item list used by the game and by network sync. `ChatRoomCharacterUpdate` serialises it with `ServerAppearanceBundle(C.Appearance)` (`Screens/Online/ChatRoom/ChatRoom.js:3672-3682`), and `ServerPlayerAppearanceSync` reads it too. Writing an illusion into `Player.Appearance` would leak to the server and to other players.
- `Player.ActivePose` is **not** a stored array. `CharacterCreate` defines `ActivePose` as a getter/setter over `ActivePoseMapping` (`Scripts/Character.js:181-190`): the getter returns `Object.values(this.ActivePoseMapping)`, and the setter rebuilds `ActivePoseMapping` with `PoseToMapping.Scalar(poses, "Character.ActivePose")`. `PoseMapping` is a separate, derived record rewritten by `PoseRefresh` (`Scripts/Pose.js:253-340`).
- `CharacterRefresh(C, Push = true, RefreshDialog = true)` (`Scripts/Character.js:1582-1635`) runs `AnimationPurge`, `CharacterLoadEffect`, `PoseRefresh`, `CharacterLoadCanvas`, computes `C.RunScripts`/`C.HasScriptedAssets`, updates custom blind background, and **only when `C.IsPlayer() && Push`** calls `ChatRoomRefreshChatSettings()` and `ServerPlayerAppearanceSync()`. Calling `CharacterRefresh(shadow, false, false)` on a non-player shadow does not send anything to the server or server-sync the real Player.

### Render path

- `DrawCharacter(C, X, Y, Zoom, IsHeightResizeAllowed, DrawCanvas)` (`Scripts/Drawing.js:330-503`) is the single rendering funnel used by the room view: `ChatRoomCharacterViewDraw` calls `DrawCharacter(ChatRoomCharacterDrawlist[i])`, then `DrawStatus(...)` and `ChatRoomCharacterViewDrawOverlay(...)` with the **real** room character (`Screens/Online/ChatRoom/ChatRoomCharacterView.js:224-259; 357-430`).
- `DrawCharacter` draws the body from `C.Canvas` / `C.CanvasBlink`; those are built by `CharacterRefresh` → `CharacterLoadCanvas` (`Scripts/Character.js:1504-1534`) → `CharacterAppearanceBuildCanvas` (`Screens/Character/Appearance/Appearance.js:650-683`). `CharacterLoadCanvas` copies the appearance into `C.DrawAppearance` and the pose into `C.DrawPoseMapping` before sorting layers, so hooks and layer building do not alter `C.Appearance` or `C.PoseMapping` references.
- Important: the **nametag is drawn inside `DrawCharacter`** (`Scripts/Drawing.js:489-495`), using `CharacterNickname(C)` and `C.LabelColor`, and only when `C.Name != ""`. `DrawStatus` and the room overlay read the real room character, but the name is not one of them. HypnosisAddon hit the same issue and lends `Name`, `Nickname` and `LabelColor` to its shadow for the duration of one draw call (`HypnosisAddon/src/illusion.ts:33, 559-584`).
- `DrawCharacter` also branches on:
  - `C.IsPlayer()` — visibility when blind, personal tint/darkening, blur skip, and `DrawArousalMeter(C)` conditions (`Scripts/Drawing.js:350-416, 277-324`).
  - `C.FixedImage` — draws that image instead of the character canvas and returns early (`Drawing.js:363-366`).
  - `C.RunScripts` / `C.HasScriptedAssets` — runs `Asset…ScriptDraw` hooks against `C` (`Drawing.js:369-384`).
  - `C.MustDraw` — triggers `CharacterLoadCanvas(C)` if dirty (`Drawing.js:386-389`).
  - `C.BlinkFactor`, `C.Canvas`, `C.CanvasBlink` (`Drawing.js:391-397`).
  - `C.Effect` (VR avatar override check), `CharacterAppearsInverted(C)`/`C.IsInverted()` (`PoseMapping.BodyAddon === "Suspension"`), `C.HeightRatio`, `C.HeightModifier`, `C.HeightRatioProportion` (`Drawing.js:340-345, 424-448`; `Screens/Character/Appearance/Appearance.js:747-767`; `Scripts/Character.js:732-734, 2231-2233`).
  - `C.HasHiddenItems`, `C.FocusGroup` (`Drawing.js:450-470`).

### Local-only shadow character

- `CharacterLoadSimple(CharacterID)` returns an existing `Character` with that `CharacterID` or creates a `CharacterType.SIMPLE` character in the global `Character` array (`Scripts/Character.js:1205-1217`). `CharacterType.SIMPLE` is documented as “generally used internally and not to represent an actual in-game character” (`Scripts/Character.js:50-61`).
- Safe presentation pattern, confirmed by the source and by HypnosisAddon's structure:
  1. Never modify `Player.Appearance`, `Player.ActivePose`, `Player.ActivePoseMapping`, `Player.PoseMapping`, `Player.Inventory` or `Player.Effect`.
  2. Build a `SIMPLE` shadow with a unique Puppet-owned `CharacterID` and its own appearance/pose/canvas.
  3. Hook `DrawCharacter` at priority 10; only when `args[0] === Player` and an illusion is active, substitute `shadow` as the first argument. All other characters pass through untouched. Lend `IsPlayer = () => true` and the identity/name fields only for that one call, restoring them in `finally` (an always-`IsPlayer` shadow would be treated as the player by other game systems).
  4. Rebuild the shadow canvas with `CharacterRefresh(shadow, false, false)` only when needed (activation, snapshot change, or real Player refresh). Per-frame `DrawCharacter` calls reuse `shadow.Canvas` / `CanvasBlink`.
  5. On draw failure, call `next(args)` with the real arguments so a bug never hides the player from themselves.
- Cleanup: retain only one shadow reference. On shutdown use `CharacterDelete(shadow)` (`Scripts/Character.js:1373-1393`) or remove only our own shadow entry from `Character` by exact identity; release cached snapshot/appearance references. Do not call `CharacterRefresh(Player)` merely to release the shadow; when disabling, the next draw uses the real Player and its own canvas. If the real canvas needs a redraw, `CharacterRefresh(Player, false, false)` is local-only (`Push = false`) but must not be used to send or fake server updates.

---

## 2. Remote change paths and object mutation behaviour

Socket registrations are in `Scripts/Server.js:50-61`: `ChatRoomSync`, `ChatRoomSyncCharacter`, `ChatRoomSyncSingle`, `ChatRoomSyncPose`, `ChatRoomSyncItem`.

| Path | What happens to real state | Mutation character | Perception consequence |
|---|---|---|---|
| `ChatRoomSync(data)` (`ChatRoom.js:5059-5142`, async) | Validates room, sets `ChatRoomData`, empties `ChatRoomCharacter`, loops `data.Character` through `CharacterLoadOnline`. Existing `Player` object is reused. `CharacterOnlineRefresh` sets `Char.ActivePose = data.ActivePose ?? []` (setter replaces `ActivePoseMapping`) and `ServerAppearanceLoadFromBundle` replaces `C.Appearance` with a new array (`Scripts/Server.js:675-704`), then calls `CharacterRefresh(Char)` (`Character.js:1223-1277`). | `ActivePoseMapping` replaced; `Appearance` array replaced; `CharacterRefresh(Player)` runs. | Room transition: treat as new context. Release old snapshots/shadow state, then re-capture current visible state for still-enabled options after the new room's Player refresh. `ChatRoomSync` also calls `ChatRoomLeave()` on invalid/already-in-room data (`ChatRoom.js:5067-5078`). |
| `ChatRoomSyncCharacter` (`5147-5155`), `ChatRoomSyncMemberJoin` (`5163+`), `ChatRoomSyncSingle` (`5341-5357`) | All call `CharacterLoadOnline`; if the character is `Player` and changed, `CharacterOnlineRefresh` replaces `ActivePoseMapping` and `Appearance`, then `CharacterRefresh(Player)`. `CharacterLoadOnline` skips refresh when nothing relevant differs. | Replaced state; refresh only on change. | These are normal remote appearance/pose updates, **not** room transitions. Keep snapshots; `CharacterRefresh(Player)` invalidates the shadow so it rebuilds from frozen snapshots plus live body. |
| `ChatRoomSyncPose(data)` (`5402-5420`) | Finds room character, assigns `character.ActivePose = data.Pose` (setter replaces `ActivePoseMapping`), calls `CharacterRefresh(character, false)`, mirrors `ActivePose` into `ChatRoomData.Character`. | `ActivePoseMapping` replaced; refresh runs. | For Player: real pose changes normally; shadow uses frozen pre-restraint pose while Restraint Perception is active with a pose snapshot. |
| `ChatRoomSyncItem(data)` (`5454-5517`) | Resolves diff. `InventoryRemove` splices `C.Appearance` in place (`Scripts/Inventory.js:993-1030`); otherwise `CharacterAppearanceSetItem` edits it, then `targetChar.Appearance = cyclicBlockSanitizationResult.appearance` (new array). Calls `CharacterRefresh(targetChar)` (or correction update if Player and invalid). | Both in-place removal and array replacement; refresh runs. | The key hidden-update path. Shadow must never alias live item objects for frozen categories; snapshot items are cloned. Refresh on Player invalidates shadow. |
| `ChatRoomSyncExpression(data)` (`5363-5398`) | Mutates `item.Property.Expression` in place and calls `CharacterRefresh(character, false)`. | In-place property mutation. | Snapshot `Property` must be cloned (Perception does this) so a live expression change on an item cannot leak into the frozen snapshot. Expression/cosmetic/body changes remain live when those groups are not frozen. |
| Wardrobe edit of another character: `ChatRoomAppearanceLoadCharacter(C)` (`6030-6055`) | Editor's client changes `C.Appearance` via `CharacterAppearanceLoadCharacter`, then calls `ChatRoomCharacterUpdate(C)` (sends `ID`, `ActivePose`, `Appearance` bundle via `ServerSend("ChatRoomCharacterUpdate", …)`, `ChatRoom.js:3672-3682`). For a non-player target, also sends `Type: "Action"`, `Content: "ChangeClothes"` with dictionary `sourceCharacter(Player).destinationCharacter(C)` (`ChatRoom.js:6046-6052`). | Remote wardrobe session bundled in `ChatRoomCharacterUpdate`; target's client receives character data through the sync paths above (server routing is outside this repository). | On the puppet's client the real character updates; frozen clothing/restraint snapshots keep the local view. The single `ChangeClothes` notice covers the whole session and carries no asset/group. |
| `ChatRoomLeave` (`3221-3245`) | Clears `ChatRoomData`, empties `ChatRoomCharacter`, resets UI, sends `ServerSend("ChatRoomLeave", "")`; `clearCharacters` optionally calls `CharacterDeleteAllOnline()`. | Room lists cleared; Player object may remain cached. | Release snapshots/shadow references on leave. Keep option enabled; recapture from the next room once Player is loaded/refreshed. Never block or alter leave (kicks, Safeword relocation and BCX exits use it). |
| Disconnect / relog (`ServerDisconnect`, `Scripts/Server.js:225-260`) | Sets disconnected, moves to Relog screen; `RelogData` remembers room. On reconnect the login/room sync paths reload `Player` state. | Session-level reset. | Puppet runtime/module teardown must release hooks, shadow and snapshots; restored persisted controls replay `perception.set` on the new runtime and capture fresh state (no stale cross-session snapshot). |

Direct action publishers:

- `ChatRoomPublishAction(C, Action, PrevItem, NextItem)` (`ChatRoom.js:3557-3590`): dictionary has `sourceCharacter(Player)`, `destinationCharacter(C)`, `targetCharacter(C)`, optional `PrevAsset`/`NextAsset` asset entries and `focusGroup(groupName)`; then `ChatRoomCharacterItemUpdate(C, groupName)` sends `ChatRoomCharacterItemUpdate` socket with the single item diff (`3597-3630`), then `ServerSend("ChatRoomChat", { Content: Action, Type: "Action", Dictionary })`.
- `ChatRoomPublishCustomAction(msg, LeaveDialog, Dictionary)` (`3654-3663`): sends the supplied `Type: "Action"` dictionary and calls `ChatRoomCharacterItemUpdate(C)` using the character's current focus group.
- `TypedItemPublishAction` (`Scripts/TypedItem.js:226-253`) and `ModularItemPublishAction` (`Scripts/ModularItem.js:795-813`) publish custom actions with `ExtendedItemBuildChatMessageDictionary`. Default `chatTags` for both are `SOURCE_CHAR` + `DEST_CHAR` (`TypedItem.js:204-207`; `ModularItem.js:283-286`), which produce a `SourceCharacter` direct entry and a `DestinationCharacter` reference entry (`ExtendedItem.js:680-698`; `DictionaryBuilder.js:49-66, 364-374`). They carry **no asset or group metadata**; their content is `dialogPrefix.chat` plus the option/module name (`TypedItem.js:238-253`; `ModularItem.js:803-812`). Their label prefixes are how settings changes must be recognised.
- `ChatRoomCharacterItemUpdate(C, Group)` (`ChatRoom.js:3597-3630`) sends only the item socket packet for a single group; `ChatRoomCharacterUpdate` is the full appearance bundle. Neither is a chat message.

---

## 3. Pose mechanics and freezing the pre-restraint pose

### How BC computes the visible pose

- `PoseRefresh(C)` (`Scripts/Pose.js:253-340`):
  1. Resets `C.AllowedActivePoseMapping`.
  2. Iterates `C.Appearance` and reads each item's `AllowActivePose` and `SetPose` properties via `InventoryGetItemProperty`; restraint items can force poses through `SetPose` (for example leg restraints, armbinders, hogties) and restrict allowed active poses through `AllowActivePose`.
  3. Merges the union of `SetPose` values into the pose candidates, then intersects candidates with `AllowedActivePoseMapping`.
  4. `BodyFull` overrides upper/lower. Otherwise missing categories fall back to the previous `C.PoseMapping.BodyUpper`/`BodyLower` and then to `"BaseUpper"`/`"BaseLower"` (`Pose.js:335-338`).
  5. Handles the `TapedHands`/`BodyHands` special case, then assigns `C.PoseMapping = poseMapping` (`Pose.js:335-340`).
- `PoseSetActive(C, poseName, ForceChange, RefreshDialog)` (`Pose.js:201-248`) edits `ActivePoseMapping` and calls `CharacterRefresh(C, false)`; it uses `PoseMapping` defaults for the non-chosen half. `CharacterOnlineRefresh` and `ChatRoomSyncPose` assign `ActivePose` directly and refresh.
- Because `PoseRefresh` **reads the previous `C.PoseMapping` as a fallback**, a reusable shadow must have its `PoseMapping` reset before each refresh. Otherwise a previously drawn forced pose can survive on the shadow even when the new frozen pose is neutral/empty.

### Correct Perception approach

1. At Restraint Perception activation, capture:
   - `activePose`: `Player.ActivePose` values (category→pose-name list produced by the getter), as strings.
   - `poseMapping`: shallow copy of the string values in `Player.PoseMapping` (the pose BC was actually drawing, including any pre-existing restraint or voluntary pose).
2. While the restraint option is active with a pose snapshot:
   - Build shadow appearance from frozen restraint items + frozen clothing (if enabled) + live body/cosmetics.
   - Assign `shadow.ActivePose = frozen.activePose.slice()` through the setter (this replaces `shadow.ActivePoseMapping`).
   - Reset `shadow.PoseMapping = { BodyUpper: "BaseUpper", BodyLower: "BaseLower", ...frozen.poseMapping }` (or at minimum `{}` plus explicit Base defaults) **before** calling `CharacterRefresh(shadow, false, false)`. `PoseRefresh` then recomputes `shadow.PoseMapping` from the shadow's own appearance and frozen active pose; frozen existing restraints still contribute their `SetPose` if they were already worn at activation.
   - Never touch `Player.ActivePose`, `Player.ActivePoseMapping` or `Player.PoseMapping`.
3. When only Clothing Perception is active (restraint option off), the shadow must use the **live** `Player.ActivePose` / live restraints so the puppet's real pose continues to show; only clothing layers are frozen.
4. When Restraint Perception is disabled, the shadow drops the frozen restraint/pose snapshots and uses the real Player state; next draw shows the actual restraints and forced pose immediately. No snapshot is ever restored into the real character.

### Difference from HypnosisAddon

HypnosisAddon hides restraints on the subject's screen but **keeps the forced pose**: its `drawnPoses()` copies `Player.PoseMapping` values (non-base poses) into the shadow's `ActivePose` (`HypnosisAddon/src/illusion.ts:115-126, 289-316`). Perception deliberately differs: the requirement is to preserve the puppet's **pre-restraint apparent pose** as well as hiding the restraint. Therefore Perception freezes the pre-restraint pose snapshot instead of copying the current forced `PoseMapping`.

---

## 4. Shadow character fields required by `DrawCharacter`

Verified accesses in `Scripts/Drawing.js:330-503` and their implications for the shadow:

| Field / method | Use in BC | Shadow handling |
|---|---|---|
| `IsPlayer()` | Visibility gate, tint/darkening gate, blur skip, arousal meter selection (`Drawing.js:350-416`, `277-324`). | Lend `() => true` only inside the draw call; restore original in `finally`. |
| `Name`, `Nickname`, `LabelColor` | Nametag condition and text drawn at the bottom of `DrawCharacter` (`Drawing.js:489-495`); nickname/color via `CharacterNickname`, `CommonIsColor`. | Lend from Player for the draw call; restore in `finally`. A SIMPLE shadow has empty `Name`, so without lending the nametag disappears. |
| `Canvas`, `CanvasBlink`, `MustDraw` | Body pixels and blink canvas; `MustDraw` triggers `CharacterLoadCanvas`. | Maintained by `CharacterRefresh(shadow, false, false)`. |
| `BlinkFactor` | Selects blink canvas (`Drawing.js:392`). | Shadow default is random 10–20 (`Character.js:154`); copy Player's value if blink rhythm must match. |
| `HeightRatio`, `HeightModifier`, `HeightRatioProportion` | X/Y offsets and draw scaling (`Drawing.js:424-448`; `Appearance.js:747-767`). | `CharacterRefresh(shadow)` recomputes height modifier/ratio from shadow appearance and `Player.VisualSettings.ForceFullHeight` (`Appearance.js:600-643`); body/height groups stay live, so it normally matches. Copying Player's computed values before draw is a harmless safeguard. |
| `Effect` | VR avatar override check (`Drawing.js:340-345`). | Recomputed by `CharacterLoadEffect(shadow)` during `CharacterRefresh(shadow)`. No manual copy normally needed. |
| `RunScripts`, `HasScriptedAssets` | Runs per-item `ScriptDraw` functions with `C` (`Drawing.js:369-384`). | Recomputed by `CharacterRefresh` (`Character.js:1582-1620`). HypnosisAddon allows scripts to run against its shadow; keep the same behaviour and guard failures. |
| `FixedImage` | If non-null, draws that image instead of the character and returns (`Drawing.js:363-366`). | SIMPLE shadow has none. In normal chat-room use Player has none; if Player.FixedImage is set in some other screen, the shadow would draw normally instead of the fixed image. Scope draw substitution to the local Player and note this screen case. |
| `FocusGroup` | Draws focus-zone overlays when non-null (`Drawing.js:451-470`). | Shadow is `null`; zone overlays are screen/dialog visuals driven by the real Player, not part of the illusion. |
| `HasHiddenItems` | Draws the hidden-item icon (`Drawing.js:451`). | Computed by `CharacterRefresh(shadow)` from the shadow canvas; this reflects the illusion, which is acceptable because the puppet's view is filtered. |
| `IsInverted()` | `PoseMapping.BodyAddon === "Suspension"` (`Character.js:732-734`). | Derived through `PoseRefresh(shadow)` from shadow appearance/pose. |
| `ArousalSettings` | `DrawArousalMeter(C, …)` checks `C.IsPlayer()`, `PreferenceArousalAtLeast(C, "Manual")`, `C.ArousalSettings.Visible/Progress` (`Drawing.js:277-324`). | SIMPLE shadow has `{}` (no `Active`), so HypnosisAddon lets the shadow's own meter skip; the real character remains available to status/overlay drawing and activity systems. Do not copy the real arousal settings unless intentionally changing meter behaviour; the safer default is the reference behaviour (keep real systems on `Player`). |
| `AssetFamily` | Used by appearance/canvas code. | Set `shadow.AssetFamily = Player.AssetFamily || "Female3DCG"` before refreshing the shadow. |
| `HeightRatio`/`isInverted` | As above. | Rebuilt from shadow state; does not leak to real Player. |

Shadow construction and rebuild notes:

- Use `CharacterLoadSimple("PuppetClientPerceptionShadow")` (unique Puppet-owned ID) so repeated enable/disable reuses the same object and never collides with HypnosisAddon's shadow.
- Rebuild is expensive (full body canvas rebuild). Do it lazily and only when dirty:
  - at activation/deactivation or snapshot state change (apply),
  - when the real Player finishes `CharacterRefresh(Player)` (hook invalidates the shadow; next `DrawCharacter(Player)` rebuilds once),
  - optionally when `Player.Appearance` or `Player.ActivePose` reference changed without a refresh (cheap reference comparison; avoid deep signatures or per-frame serialization).
- `CharacterRefresh(shadow, false, false)` runs all other mods' `CharacterRefresh` hooks for the shadow too. That is consistent with HypnosisAddon (`illusion.ts:289-316`) and must be accounted for in testing (guards so our own hook does not treat shadow refreshes as real Player refreshes).
- Never send a fabricated appearance update. In particular, do not call `ChatRoomCharacterUpdate`, `ChatRoomCharacterItemUpdate`, `ChatRoomSyncPose`, `ServerPlayerAppearanceSync`, or `ServerSend` for presentation.

---

## 5. Chat pipeline, metadata and suppression

### Pipeline and handler API

- `ChatRoomMessage(data)` (`ChatRoom.js:4539-4608`):
  1. Validates `data` (sender number, string content) and finds the sender in `ChatRoomCharacter`.
  2. Runs `"pre"` handlers (`Priority < 0`); a `true` return stops processing.
  3. Drops `Type === "Hidden"`.
  4. Builds metadata through `ChatRoomMessageRunExtractors` (`4466-4482`), whose default extractor is `ChatRoomMessageDefaultMetadataExtractor` (`3737-3739`, `4188-4300`).
  5. Converts Action/ServerMessage/Activity content to text.
  6. Runs `"post"` handlers (`Priority >= 0`) via `ChatRoomMessageRunHandlers` (`4498-4535`), sorted ascending by priority. Handlers return `false`/`undefined` to continue, `true` to stop the whole pipeline, `{ msg }` to rewrite, or `{ skip }` to skip matching later handlers.
- Handler priorities in `ChatRoomMessageHandlers` (`ChatRoom.js:3745-4060`):
  - `-210 … -1`: room reset, ghosted handling, status, hidden messages.
  - `0`: emote formatting.
  - `100`: sensory-deprivation processing.
  - `110`: save chats/whispers to log.
  - `120`: action visual effects.
  - `200`: hide automatic actions not involving the player.
  - `210` (two handlers): stimulation and arousal processing (`ActivityEffect`).
  - `300` / `310`: BC sensory-deprivation hiding and preference hiding; map-room hearing distances.
  - `500` (three handlers): audio, notification, and `ChatRoomMessageDisplay` (`4801`).
- **Priority 320** (HypnosisAddon's choice, `HypnosisAddon/src/suppression.ts:5-21, 339-370`) sits after arousal and BC's own hiders, and before audio/notification/display. Returning `true` for our classified Action message prevents the message reaching `ChatRoomMessageDisplay`, audio or notifications. It does not touch the server or other players' chats.
- `ChatRoomRegisterMessageHandler(handler)` (`ChatRoom.js:4079-4087`) validates `Priority`/`Callback` and simply `ChatRoomMessageHandlers.push(handler)`. **There is no unregister API in BC.**
  - `ChatRoomMessageHandlers` is a mutable global array (`var ChatRoomMessageHandlers = [...]`, line 3745). To remove our handler, remove only the exact handler object we registered (`Array.isArray(ChatRoomMessageHandlers)`, `indexOf(ownHandler)`, `splice(index, 1)`). Never reset, filter or clear other entries.
  - Keep an inert fallback: if the array is unavailable or our object cannot be removed, the callback must check the active Perception state first and return `false` immediately. Never register a second handler if one is already installed.
  - Callback must never throw into the chat pipeline: wrap in `try/catch` and return `false` on error (preserve the message). Request requirement: unclear/unclassified messages stay visible.

### Metadata extraction and dictionary entries

`ChatRoomMessageDefaultMetadataExtractor` (`ChatRoom.js:4188-4300`) reads `data.Dictionary`:

- `IsSourceCharacterDictionaryEntry` (`{ SourceCharacter }`) → `meta.SourceCharacter`.
- `IsTargetCharacterDictionaryEntry` (`{ TargetCharacter, Index? }`) → `meta.TargetCharacter` + `meta.TargetMemberNumber`, or `meta.AdditionalTargets[Index]` when `Index` is set (first target normally has no index; see `DictionaryBuilder.targetCharacter`, `DictionaryBuilder.js:83-97`).
- `IsCharacterReferenceDictionaryEntry` for tags `TargetCharacter`, `TargetCharacterName`, `DestinationCharacter`, `DestinationCharacterName` → resolves the character and sets `meta.TargetCharacter` + `meta.TargetMemberNumber`; `SourceCharacter` tag sets `meta.SourceCharacter` (`ChatRoom.js:4219-4240`; `DictionaryBuilder.js:364-388`).
- Asset reference entries → `meta.Assets[Tag]` (asset object with `.Group` and `.IsRestraint`; e.g. `PrevAsset`, `NextAsset`, `AssetName`).
- Group reference entries → `meta.Groups[Tag]` array of `AssetGroup` objects; `FocusGroupName` or `AssetGroupName` entries → `meta.FocusGroup` and `meta.GroupName`.
- Activity entries (`ActivityName`, `ActivityCounter`, `ActivityAsset`), automatic markers, text/lookup entries.

`DictionaryBuilder` (`Scripts/DictionaryBuilder.js`):

- `sourceCharacter(C)` writes `{ SourceCharacter: C.MemberNumber }` (`49-59`).
- `destinationCharacter(C)` / `destinationCharacterName(C)` write `{ Tag: "DestinationCharacter"|"DestinationCharacterName", MemberNumber }` (`62-78`).
- `targetCharacter(C)` writes `{ TargetCharacter: C.MemberNumber }` (with `Index` after the first) (`83-97`).
- `focusGroup(groupName)` writes the focus-group dictionary entry; `asset(asset, tag, craftName)` writes an asset reference (`DictionaryBuilder.js` group/asset methods).

### Message classes and target detection

- `ChatRoomPublishAction` (e.g. applying/removing/replacing an item, including restraints) includes `sourceCharacter(Player)`, `destinationCharacter(C)` and `targetCharacter(C)`, plus `PrevAsset`/`NextAsset` and a focus group. Metadata on the target's client therefore has `TargetMemberNumber === Player.MemberNumber`, `Assets`, and `FocusGroup`.
- `ChatRoomPublishCustomAction` with extended-item default `chatTags` has only `SourceCharacter` and `DestinationCharacter`; metadata on the target's client has `TargetMemberNumber === Player.MemberNumber` (from the `DestinationCharacter` reference entry) but no `Assets`/`FocusGroup`. The message `Content` begins with `dialogPrefix.chat` plus the option/module name.
- `ChangeClothes` from `ChatRoomAppearanceLoadCharacter` (non-player wardrobe edits) has `sourceCharacter(Player)` and `destinationCharacter(C)`; metadata on the target has `TargetMemberNumber === Player.MemberNumber`, no assets/groups, and content is exactly `"ChangeClothes"`. It represents a whole wardrobe session and can cover multiple garments (and potentially item-slot changes).
- `ChatRoomMessageInvolvesPlayer(data)` (`ChatRoom.js:3717-3724`) considers the player involved if `data.Sender == Player.MemberNumber` or a character-reference/target/source dictionary entry names the player. For remote-notification targeting, the explicit target is better: `metadata.TargetMemberNumber` (or direct `TargetCharacter`/`DestinationCharacter` dictionary entries) equals `Player.MemberNumber`, and `data.Sender !== Player.MemberNumber`. Messages sent by the puppet themselves (self wardrobe/self actions) should remain visible.
- `metadata.FocusGroup` gives the exact BC group object (or `AssetGroupGet("Female3DCG", ret)` in the extractor); its `.Group`/`.Name`, `.Category`, `.Clothing`, `.IsRestraint` flags classify the slot. Asset metadata values are BC `Asset` objects with `.Group` and `.IsRestraint`.
- Conversation (`Chat`, `Whisper`, `Emote`), `Activity`, `Hidden`, `Status` messages are not Action messages and must never be touched by Perception.

### Classification rules verified against BC data

Scanned `Assets/Female3DCG/Female3DCG.js` group blocks (85 asset groups in this checkout):

- `Category: "Item"` groups: **28** — `ItemFeet, ItemLegs, ItemVulva, ItemVulvaPiercings, ItemButt, ItemPelvis, ItemTorso, ItemTorso2, ItemNipples, ItemNipplesPiercings, ItemBreast, ItemArms, ItemHands, ItemHandheld, ItemNeck, ItemNeckAccessories, ItemNeckRestraints, ItemMouth, ItemMouth2, ItemMouth3, ItemHead, ItemNose, ItemHood, ItemEars, ItemMisc, ItemDevices, ItemAddon, ItemBoots`.
  - Only 20 of these carry `IsRestraint: true`; the 8 without it are `ItemVulvaPiercings, ItemPelvis, ItemTorso2, ItemNipples, ItemNipplesPiercings, ItemBreast, ItemNeckAccessories, ItemMisc`. `Category === "Item"` is therefore the broader, canonical BC restraint/item-slot marker (the same rule HypnosisAddon uses at `suppression.ts:257-260` and `illusion.ts:115-117`).
- `Clothing: true` groups: **32** — `ClothOuter, Cloth, Decals, ClothAccessory, Necklace, Suit, SuitLower, ClothLower, Bra, Corset, Panties, Socks, SocksRight, SocksLeft, AnkletRight, AnkletLeft, Garters, Shoes, Hat, HairAccessory3, HairAccessory1, HairAccessory2, Gloves, HandAccessoryLeft, HandAccessoryRight, Bracelet, Glasses, Jewelry, Mask, TailStraps, Wings, EyeShadow`.
  - `Decals` and `EyeShadow` are cosmetics despite `Clothing: true` (see their blocks at `Female3DCG.js:5760-…` and `32148-…`; neither has `Category: "Item"`). Excluding them keeps makeup/body decoration live, as HypnosisAddon does (`illusion.ts:60-78`).
- All other groups are body/cosmetic/non-worn groups (no `Clothing: true` and no `Category: "Item"`). Note that a bare BC group object can have **none** of `Category`, `Clothing`, or `IsRestraint` (for example the `BodyUpper` group block at `Female3DCG.js:29128-29150` has `Group`, `Priority`, `AllowNone`, `PoseMapping`, etc.). Classification code must treat such objects as non-clothing/non-restraint, not fail to recognise them as group objects.
- Setting-change labels: static `dialogPrefix.chat` strings exist in `TypedItemDataLookup`, `ModularItemDataLookup`, `VibratorModeDataLookup`, `VariableHeightDataLookup`, `TextItemDataLookup`, `NoArchItemDataLookup` (see `ExtendedItem.js:917-953`; `TypedItem.js:193-207`; `ModularItem.js:273-285`). Build a longest-first prefix list; drop a label if the same label appears for both clothing and restraint groups; ignore function-valued labels (cannot be precomputed reliably). Restrict prefix matches to labels whose asset group is actually clothing/restraint so body/cosmetic settings stay visible. If no reliable match, preserve the message.

### Residual chat limitations

- Function-valued `dialogPrefix.chat` settings messages carry no asset/group metadata and cannot be precomputed; they stay visible (fail-safe). A future improvement could analyse specific static tag tables only after verifying them against BC.
- `"ChangeClothes"` is a single wardrobe-session notice with no asset/group info. Classifying it as `clothing` means: hidden when Clothing Perception is on; preserved if only Restraint Perception is on (ambiguous message is preserved). This matches the reference rule and the fail-safe requirement, but a restraint added via a wardrobe session with only Restraint Perception active could still produce that generic notice. Documented as a known limitation.
- Self-sent Action messages (`data.Sender === Player.MemberNumber`) are preserved by Perception's target test. This is deliberate (the puppet did the action themselves); if the product wants self-notifications hidden too, that rule would need an explicit decision.

---

## 6. Compatibility and hook safety (Mod SDK, BCX, BC+)

- Mod SDK 1.2.0 is bundled in `Core/Vendor-Mod-SDK.js:34`; project bootstrap registers one identity `PuppetClient` (`Core/Mod-SDK.js`). `modApi.hookFunction(name, priority, hook)` returns a cleanup function that removes only that exact hook record. Hooks from all mods are chained in priority order; **higher priority runs first** (verified in vendor SDK router and Mod SDK docs). Every hook must call `next(args)` with an array to let lower-priority hooks and the original function run.
- `Core/Compatibility.js:106-170` offers `registerHook(owner, functionName, priority, handler)`, which memoises one hook per `owner:functionName` and wraps failures to call `next(args)`. It is suitable for shared owners, but existing executors (Interface Control, Position Controller) call `modApi.hookFunction` directly and keep their own cleanup lists. Perception Presentation/Executor should follow the direct pattern with idempotent install/uninstall and test that repeated enable/disable never duplicates hooks. The project convention is also to document any exposed shared API in `Core/Contracts.js` / `Documentation/FEATURE-DEPENDENCIES.md` (lead follow-up).
- `DrawCharacter` hook at priority 10:
  - Matches HypnosisAddon's priority and behaviour (`HypnosisAddon/src/illusion.ts:542-591`).
  - Must check `args[0] === Player`; all other characters pass through `next(args)` untouched.
  - Must call `next(args)` with the **original** arguments if anything fails (never leave a blank character).
  - Lending `IsPlayer` and name fields must be restored in `finally`; do not leave the shadow claiming player identity outside the call.
  - Compatibility nuance: hooks with higher priority (>10) and hooks registered earlier at the same priority run before Perception and see the real Player; hooks after Perception receive the shadow as `args[0]` (with `IsPlayer()` returning true for that call). BCX/BC+ draw or overlay hooks that assume `args[0] === Player` could therefore see the shadow instead. This is the same chain surface HypnosisAddon uses; BCX has used the Mod SDK since 0.7.7 (BCX CHANGELOG) and hooks chain, but BCX/BC+ appearance/draw interaction for Perception is **NOT TESTED** live. Keep the hook narrowly scoped, preserve chaining, and add a live two-client/BCX/BC+ check to manual verification.
- `CharacterRefresh` hook:
  - Observational only. Call `next(args)` once and preserve its result.
  - React only when `args[0] === Player`; ignore shadow refreshes (use a re-entrancy flag while calling `CharacterRefresh(shadow, false, false)` so other mods' hooks still run once but our own invalidation does not recurse).
  - Do not call `CharacterRefresh(Player)` from inside every refresh; only mark the shadow dirty, and let the next `DrawCharacter` rebuild lazily.
- `ChatRoomSync` / `ChatRoomLeave` hooks (room lifecycle):
  - Install only while Perception is active; remove on deactivation/destroy; priority 0 and call `next(args)` unconditionally to preserve BCX/BC+ chains.
  - `ChatRoomSync` is async: return the result/promise from `next(args)` unchanged; set the pending room-reset flag before `next` (and release old snapshots) so the next real `CharacterRefresh(Player)` during/after the sync re-captures current state.
  - `ChatRoomLeave` is synchronous: release snapshots/shadow references, mark pending reset, then call `next(args)`. Do not block or alter exit; kicks, Safeword relocation and BCX room exits must keep working. Interface Control intentionally never hooks `ChatRoomLeave` (`Documentation/COMPATIBILITY.md` “Task 38” section); Perception's hook is purely observational and must never return early.
  - If the room sync fails validation, BC itself calls `ChatRoomLeave()` (`ChatRoom.js:5067-5078`); releasing state is again safe.
- Chat handler compatibility: one handler at priority 320 registered lazily on first enable; remove only our object from `ChatRoomMessageHandlers` on disable/destroy, and keep an inert state check as fallback. Coexists with HypnosisAddon (also priority 320) and BC's own 300/310/500 handlers; same-priority order is not guaranteed to matter because both only return `true` for their own classified messages.
- Hook lifetime summary for Perception:
  - Inactive: no `DrawCharacter`, `CharacterRefresh`, `ChatRoomSync`, `ChatRoomLeave`, `ChatRoomMenuButtonVisualState` or `ChatRoomTopMenuSync` hooks; no extra chat handler (if removal succeeded); no timers, observers, polling, network traffic, DOM scans or per-frame work.
  - Active: one `DrawCharacter` hook, one `CharacterRefresh` hook, up to two room lifecycle hooks, up to two button presentation hooks while either Perception option is active, one chat handler; shadow canvas rebuilt only on dirty events and only for `Player`; button sync only checks the three covered button ids and writes a tag/style only when the Blocked state or active state changes; chat callback does a cheap state check then structured classification per incoming message only.
  - Destroy/disable: remove every hook via its returned cleanup, remove our chat handler by identity, release snapshots and shadow references, delete or detach the owned shadow. Snapshots are never persisted into game/server state.

---

## 7. Verification of `Features/Perception-Shared.js`

Reviewed the lead-owned shared model against the BC source above.

### Confirmed correct

- **State schema:** only `clothing` and `restraints` are stored; the obsolete `Both` option/helpers are removed (Task 43). Both individual booleans may be true simultaneously. Strict normalisation requires both booleans and ignores extra keys; lenient sanitise accepts only real booleans and ignores any legacy `both` value so it cannot override individual preferences.
- **Group classification:** `Category === "Item" || IsRestraint` matches the 28 BC Item groups; `Clothing: true` minus `EyeShadow`/`Decals` matches the 30 garment groups; body/cosmetic groups stay live. `Asset`/`Group` references are preserved and mutable appearance state (`Color`, `Property`, `Craft`, nested plain data) is deep-cloned; this is important because BC mutates `Property` in place (`ChatRoomSyncExpression`) and splices/replaces `Appearance` arrays (`InventoryRemove`, `ServerAppearanceLoadFromBundle`). Snapshot items are never returned to live game state.
- **Snapshot composition:** an active option with a ready snapshot (including an empty array captured while naked/unrestrained) replaces the entire category; an option that is off or has no snapshot yet keeps the live category. Live body and cosmetic layers remain. `hasActiveIllusion` is true for an empty clothing snapshot (correct: naked is a valid frozen appearance). Duplicate groups are dropped deterministically.
- **Pose snapshot/resolve:** captures `ActivePose` getter values, string `PoseMapping` entries and BC vertical presentation fields (`HeightModifier`, `HeightRatio`, `HeightRatioProportion`); freezes only while the restraints option is active and a pose snapshot exists; live pose is used otherwise. This matches the BC getter/setter architecture. Integration requirement for Presentation: reset `shadow.ActivePose` **and** `shadow.PoseMapping` (default Base entries plus frozen mapping) before `CharacterRefresh(shadow, false, false)` because `PoseRefresh` falls back to the existing `C.PoseMapping` (`Pose.js:335-340`), and keep height fields local to the shadow (Task 43).
- **Chat target detection:** `TargetMemberNumber` first, then `TargetCharacter`, then dictionary tags `TargetCharacter`/`DestinationCharacter` and their name variants; matches `ChatRoomMessageDefaultMetadataExtractor` and `DictionaryBuilder`. Direct `{ TargetCharacter: n }` and `{ Tag: "DestinationCharacter", MemberNumber: n }` entries are both covered. `data.Sender === own` is excluded so the puppet's own actions stay visible.
- **Chat category rules:** only `Type === "Action"` is considered; non-Action/Active/Hidden/Chat/Whisper/Emote preserved. Checks `metadata.Assets` first (with `mixed` if both clothing and restraint assets appear), then `metadata.FocusGroup`, then `metadata.Groups`, then `ChangeClothes` (clothing), then longest-first static setting prefixes. Mixed categories are suppressed only when both options are active. Cosmetic/body focus groups are intended to be preserved; unknown messages return null. This matches the real message publishers and the narrow-suppression requirement.

### Defects / risks found (for lead follow-up; do not edit from this research task)

1. **`resolveGroup(entry)` does not recognise BC group objects that lack `Category`/`Clothing`/`IsRestraint` properties** (`Features/Perception-Shared.js:133-142`). Real body groups such as `BodyUpper` have only `Group`/`Priority`/`AllowNone`/`PoseMapping`/`Color`/`Asset` (`Female3DCG.js:29128-29150`), and at runtime likely a `Name`. For such an object `resolveGroup` returns `null`. Consequences:
   - `classifyMessageCategory` at lines 409-413 intends to return `null` for a known body/cosmetic `FocusGroup`, but `resolveGroup(meta.FocusGroup)` is falsy for a body group, so the guard does not fire and classification can fall through to `Groups` or content prefix matching.
   - `groupName` on a raw group object only works because `entry.Group` is a string; if a runtime object exposes only `Name`, `groupName` returns `""`.
   - Fix suggestion: in `resolveGroup`, after the existing checks, return `entry` itself when it looks group-like (`typeof entry.Name === "string"`, `typeof entry.Group === "string"`, or has group fields such as `AllowNone`/`Family`); alternatively in `classifyMessageCategory`, after checking restraint/clothing `FocusGroup`, return `null` unconditionally whenever `meta.FocusGroup` exists (a non-clothing/non-restraint focus group is not a clothing/restraint message). Add a regression test with a body `FocusGroup` and a content string that begins with a clothing prefix.
2. **“Restraint” includes all 28 `Category: "Item"` groups**, including the 8 without `IsRestraint: true` (`ItemVulvaPiercings, ItemPelvis, ItemTorso2, ItemNipples, ItemNipplesPiercings, ItemBreast, ItemNeckAccessories, ItemMisc`) and general item slots such as `ItemHandheld`. This matches BC's item-slot concept and HypnosisAddon's classification, and catches gags/collars/blindfolds/vibrators that lack `IsRestraint`; however, any non-bondage items in `ItemMisc`/`ItemHandheld` will also be hidden under Restraint Perception. Recommend keeping this canonical BC rule unless the product explicitly wants to exclude those slots; document the scope.
3. **Function-valued `dialogPrefix.chat` labels are not indexed** (`buildSettingPrefixes` only accepts strings of length ≥ 4), and labels are only included for assets whose group is classified clothing/restraint. Extended-item setting messages with a function label and no asset/group metadata are therefore preserved (fail-safe). Add a test and document as a known limitation; do not broaden to text-matching the rendered chat line.
4. **`ChangeClothes` is classified as clothing only.** A wardrobe-session notice covers all changed slots and has no asset/group metadata; with Restraint Perception alone enabled, that generic notice is preserved (fail-safe). If future BC data shows this notice missed after restraint-only wardrobe changes, the decision should be revisited with live evidence rather than guessed text matching.
5. **Pose snapshot default/reset:** `capturePose` copies the current `PoseMapping` strings, which can be `{}` before the first refresh, and `resolvePose` returns that mapping. Presentation must still start from neutral Base poses when the frozen mapping lacks entries (see §3), and `PoseRefresh` must not inherit a previous shadow pose. Add an executor/presentation test for: standing `ActivePose` frozen, forced Kneel applied to real Player, repeated shadow refreshes still draw the standing pose, then disable reveals real Kneel.
6. **Minor cleanup / naming:** `ownMemberNumber` also reads target tags (its name is misleading) and the dictionary fallback loop in `messageTargetsPlayer` after `ownMemberNumber` duplicates some checks; not a functional blocker, but can be simplified when fixing item 1. Keep the `Number(...)` conversions for numeric strings.

### Additional integration checks implied by this research

- Verify Presentation uses the **real** `Player` only as a read source; no `ServerSend`, `ChatRoomCharacterUpdate`, `ChatRoomCharacterItemUpdate`, `ServerPlayerAppearanceSync`, `PoseSetActive`, or `Player.Appearance`/`ActivePose` writes.
- Verify `DrawCharacter` fallback (`next(args)` on error), `IsPlayer`/name restoration in `finally`, single hook on repeated toggles, no hooks when inactive, and shadow rebuilt once per dirty event rather than per frame.
- Verify room-transition re-capture leaves no stale snapshot after `ChatRoomSync`/`ChatRoomLeave` and that `ChatRoomSyncCharacter`/`ChatRoomSyncItem`/`ChatRoomSyncPose` do **not** reset snapshots (they are hidden remote updates).
- Verify cleanup removes all hooks, our chat handler (or leaves it inert), and the shadow reference; no duplicate chat handlers or draw hooks after enable → disable → enable cycles.
- Live verification still required: real BC browser, two clients, remote wardrobe/restraint/pose operations, system chat variants, room change, reconnect, BCX/BC+ coexistence and visual review. All of these are **NOT TESTED**.

---

## 8. Implementation verification (Task 42 final)

Implemented modules (Task 42, extended by Task 43): `Features/Perception-Shared.js`, `Perception-Clothing.js`, `Perception-Restraint.js`, `Perception-Pose.js`, `Perception-Presentation.js`, `Perception-Buttons.js`, `Perception-Chat.js`, `Features/Executors/Perception.js` (runtime-2) and lazy workspace `Features/Controls/Perception.js` (`dist/Puppet-Client.control-perception.js`). App 0.31.0 (version unchanged by the refinement), build `7e9fccf114d3dd98`, 20 bundles, 746 tests across 79 files.

### Research findings resolved during implementation

1. **Body group classification:** runtime BC `AssetGroupAdd` sets `Category` (default `"Appearance"`) and `Name` on every group, so the §7 concern about body groups lacking classification flags does not occur in real BC. `Shared.resolveGroup` was additionally hardened with a `Name` fallback for mock/legacy objects, and `groupIsCosmetic` now checks both `Name` and `Group` names for `EyeShadow`/`Decals`. Cross-realm plain-object cloning in `cloneItem` was also fixed (`Object.prototype.toString` check) so VM test fixtures clone correctly while real BC items keep their `Asset`/`Group` references.
2. **`ActivePose` accessor ordering:** `CharacterCreate` defines `ActivePose` as a getter/setter over `ActivePoseMapping`. `POSE.shadowPose` now sets `shadow.PoseMapping`, clears `shadow.ActivePoseMapping`, then assigns `shadow.ActivePose` last so BC's setter rebuilds `ActivePoseMapping` from the frozen poses. Presentation repeats the `shadow.ActivePose` assignment defensively before `CharacterRefresh(shadow, false, false)`.
3. **Shadow pose reset:** Presentation rebuilds the shadow lazily only when dirty or `Player.Appearance` reference changes, calls `POSE.shadowPose` each rebuild (neutral `BodyUpper`/`BodyLower` defaults merged with frozen `PoseMapping` strings), then `CharacterRefresh(shadow, false, false)`, so a previous force-kneel pose cannot leak through `PoseRefresh`'s fallback. `CharacterRefresh(shadow)` runs under a re-entrancy guard and only for the shadow; real `Player.ActivePose`, `PoseMapping` and `Appearance` are never written.
4. **Item-slot scope:** all 28 Category `"Item"` groups (including the 20 with `IsRestraint: true` and non-restraint item slots such as `ItemMisc`/`ItemHandheld`) are treated as restraint/item-slot layers, matching BC's own group classification and HypnosisAddon. Ordinary clothing, cosmetics `EyeShadow`/`Decals` and body layers remain live. This is an explicit scope decision: non-bondage item-slot items will also be hidden while Restraint Perception is active.
5. **Chat fail-safe limits preserved:** function-valued `dialogPrefix.chat` labels stay visible; `ChangeClothes` is classified clothing only; self-sent Action messages remain visible. Message handler priority 320, lazy single registration, exact-identity removal from `ChatRoomMessageHandlers`, inert inactive short-circuit and error fail-open are implemented in `Features/Perception-Chat.js`.
6. **Lifecycle hooks:** Presentation owns only `DrawCharacter` (priority 10) and `CharacterRefresh` (priority 0) while an active illusion with snapshots exists. Executor owns `ChatRoomLeave`/`ChatRoomSync` only while an option is active; it releases stale snapshots immediately and installs a single `CharacterRefresh(Player)` recapture listener that is removed as soon as fresh snapshots are captured. Because BC `ChatRoomSync` is async and skips `CharacterRefresh(Player)` through `CharacterLoadOnline` when the Puppet's character data is unchanged, the `ChatRoomSync` wrapper also recaptures when its returned promise resolves. It leaves the illusion released after a failed sync (`ChatRoomData` left unset/null) and skips a second teardown when `ChatRoomLeave` and `ChatRoomSync` run back-to-back. Reconnect/runtime teardown removes commands, hooks, the owned chat handler and the private shadow entry by exact identity.
7. **Post-audit fixes:** The read-only audit found the unchanged-character `ChatRoomSync` gap above. It was fixed with the resolution recapture and failed-sync guard, covered by an async/no-refresh regression test; real Puppet-Core persistence/restore/stale-command rejection is also covered by a new integration test. Asset metadata that exists but names only body/cosmetic/unknown slots now preserves the message instead of falling through to content prefixes.

### Verification boundary

- Automated evidence is Node VM/unit and simulated-Bondage-Club integration only: 11 pure model tests, 14 realistic simulated executor/lifecycle/hook/chat/pose-position tests, 4 blocked/limited-button integration tests and 5 workspace/mini tests using real Mini Controls integration. `Tests/PerceptionExecutor.test.js` verifies the shadow illusion, frozen pre-restraint pose and vertical position (kneeling, all fours, hogtie; non-standing baseline; pose switches; disable/re-enable; room sync/reconnect), untouched real Player state, other-player draw passthrough, chat suppression/preservation, room recapture (refresh and async `ChatRoomSync` resolution, failed-sync release), real Puppet-Core persistence/restore/stale-command rejection, reconnect, hook chaining/cleanup, draw rebuild caching and zero idle hooks/handlers. `Tests/PerceptionButtons.test.js` verifies normal-white blocked and Limited button presentation (including yellow Limited Exit/Kneel), slow-leave Cancel preservation, non-cached fallback tooltips, Interface Control coexistence and cached steady-state sync (no per-frame DOM lookups or repeat writes).
- Live Bondage Club browser, two real clients (Puppeteer wardrobe/restraint/pose actions observed from the Puppet and a third-player view), real BC system-chat variants, real DOM/canvas shadow visuals, room transitions/reconnects in the live client, browser layout/visual review and BCX/BC+ coexistence are **NOT TESTED**. Exact manual steps are in `Documentation/LIVE-VERIFICATION.md` item 33.

---

## 9. Task 43 final refinements — Both removal, white blocked buttons and vertical pose position

### 9.1 Both removed everywhere

- `Perception-Shared.js` no longer exports `isBoth`/`setBoth`; `applyChoice` accepts only `clothing` and `restraints`; strict normalisation still requires those two booleans and ignores extra keys; lenient sanitise ignores any saved legacy `both` value (individual booleans win; `{ both: true }` alone is obsolete and yields off/off). Existing saved individual preferences are preserved.
- `Features/Controls/Perception.js` has only the two cards/options (Cannot Notice Clothing Changes and Cannot Notice Restraints). Both may be enabled simultaneously. The pinned mini exposes only Clothing Changes and Restraint Changes toggles and shares the same two-field state with the workspace; Both coupling/CSS/kicker/note/toggle are gone.

### 9.2 Blocked and Limited Leave Room / Wardrobe-Change Clothes / Kneel buttons stay normal white locally

- BC renders the chat-room top menu as DOM buttons (`#chat-room-menu-Exit`, `#chat-room-menu-Dress`, `#chat-room-menu-Kneel`). `ChatRoomMenuButtonVisualState` returns `state: "Blocked"` for a restricted Exit (ChatRoomCanLeave false), Dress (Player.CanChangeOwnClothes false; this single BC button is both the Wardrobe and Change Clothes entry) and Kneel (pose-change status NEVER/NEVER_WITHOUT_AID or active get-up timer). It returns `state: "Limited"` (yellow) for Exit when `Player.IsSlow()` (forced AllFours raises slow) or while leaving slowly (image `Cancel`) and for Kneel when standing up requires struggle (`ALWAYS_WITH_STRUGGLE` with no get-up timer). BC's CSS sets pink for `Blocked` and yellow for `Limited`; disabled/aria-disabled buttons use `--disabled-color` and locked buttons receive BC `disabled`/`aria-disabled` attributes. Interface Control additionally tags Exit/Dress with its `#FFADF2` box-shadow marker.
- `Features/Perception-Buttons.js` is a presentation-only controller created by the Perception executor. While Perception is active with either option it installs two lightweight Mod SDK hooks at priority 0 (removed on disable/destroy): `ChatRoomMenuButtonVisualState` replaces only the blocked Dress restriction-reason tooltip with the normal `TextGet("MenuDress")` tooltip while preserving `state: "Blocked"` (fallback English text is not cached before localization is available; limited Exit/Kneel already use normal tooltips, and slow-leave Cancel keeps its real `Cancel` image/tooltip); `ChatRoomTopMenuSync` calls the original sync then tags only covered buttons whose real `data-color` is `Blocked` or `Limited` with `data-pc-perception-normal="true"` (exact ids only; unrelated buttons and `Default` states are untouched).
- One static scoped style node (`body #chat-room-menu-Exit[data-pc-perception-normal="true"]`, same for Dress/Kneel) restores the normal white variables, white background, `#dedede` hover/active background, pointer cursor, focus-visible halo, disabled pseudo-border reset and `box-shadow:none !important`. Its body-scoped ID+attribute specificity overrides BC's pink `Blocked`, yellow `Limited` and disabled rules and Interface Control's `#id[data-pc-interface-blocked]` marker shadow. Original BC classes, inline styles, dimensions, positioning and real icon (except preserved slow-leave Cancel) are not changed. The sync caches covered button refs, restricted state and successful localized tooltips, runs a cheap comparison path each sync and only writes a tag when state changed, so steady-state sync performs no DOM lookups or attribute writes; no polling, observers, timers, DOM scans or per-frame style rewrites exist.
- The real button state is never bypassed: `data-color` (still `Blocked` or `Limited`), `disabled`, `aria-disabled`, click handlers, BC's permission checks and Interface Control's restrictions are left untouched, so a blocked action stays blocked. Disabling Perception removes every tag, the style node and both hooks immediately, exposing the real blocked/limited button appearance and tooltip again. Interface Control's marker attribute/style lifecycle is independent and remains intact.

### 9.3 Vertical position corrected for forced kneeling / all fours / hogties

- BC positions a character in `DrawCharacter` through `CharacterAppearanceYOffset(C, HeightRatio)` = `1000 * (1 - HeightRatio) * (HeightRatioProportion ?? 1) - HeightModifier * HeightRatio`, using `C.HeightModifier`, `C.HeightRatio` and `C.HeightRatioProportion`. `CharacterLoadCanvas` calls `CharacterAppearanceSetHeightModifiers(C)`, which computes `HeightModifier` from the highest-priority `OverrideHeight` on poses selected by `C.PoseMapping` (Kneel/KneelingSpread -250, AllFours -560, Hogtied -575 in BC's `PoseFemale3DCG`) plus asset/property overrides.
- Root cause of the remaining downward movement: `Perception-Presentation.js` listed `HeightRatio` and `HeightModifier` in `LENT_FIELDS`, so after `CharacterRefresh(shadow)` correctly recomputed the standing shadow's height, the draw-time `lendIdentity(shadow, Player)` overwrote those fields with the real Player's forced-pose values. `DrawCharacter` then drew the standing shadow canvas with the forced pose's vertical offset (for example -250/-560/-575), making the locally rendered character sink.
- Fix: removed `HeightRatio`/`HeightModifier` from the lent draw identity and removed the pre-refresh copy from the live Player. `Perception-Pose.js` now snapshots the visible baseline `heightModifier`, `heightRatio` and `heightRatioProportion` alongside `ActivePose`/`PoseMapping`, seeds them onto the shadow before refresh, and `CharacterRefresh(shadow, false, false)` recomputes them from the shadow's frozen `PoseMapping`/`DrawAppearance`. During drawing the shadow keeps its own frozen-pose height/ratio values; the real Player's forced pose, height, appearance and server state remain untouched, and other characters are never substituted. This preserves whatever pose and position was visible before the forced change (standing or non-standing), prevents snap/flicker because the shadow is rebuilt before substitution on the next draw, and shows the real current pose/position immediately when Restraint Perception is disabled.
- Automated scenarios cover standing → Kneel / AllFours / Hogtied independently, a kneeling baseline forced into all fours/hogtie, pose switching, disable/re-enable, room sync recapture and reconnect baseline, using a realistic BC BodyFull/AllFours/Hogtied priority height model with non-default HeightRatio/HeightRatioProportion and BC's exact Y-offset formula; another character is verified to receive the real forced pose/position. Live BC two-client rendering remains **NOT TESTED**.
