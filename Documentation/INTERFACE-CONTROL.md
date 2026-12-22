# Interface Control (Task 36, app 0.28.0)

Interface Control is a lazy Puppet Client control (`interface-control`) that limits selected Bondage Club interface actions on the SUB side. It has three independent restrictions and one contextual sub-setting:

| Control | Payload field | Default | Effect on the SUB |
|---|---|---|---|
| Block Leaving | `blockLeaving` | OFF | Prevents the normal room exit/door action and paints `#chat-room-menu-Exit` red while active. |
| Block Wardrobe | `blockWardrobe` | OFF | Prevents opening or using the wardrobe and paints `#chat-room-menu-Dress` red while active. |
| Block Player Interaction | `blockPlayerInteraction` | OFF | Prevents selecting or opening interaction menus for other players. |
| Also Block Self | `blockSelf` | OFF | Shown only when Block Player Interaction is ON. When ON, player-interaction pathways are also blocked for the SUB's own character. |

The workspace appears in the Control tab catalogue as **Interface Control** and opens as its own lazy bundle (`control-interface-control`). Each card has its own toggle and status; Also Block Self is disclosed inside the Block Player Interaction card only when that card is ON. Changes apply immediately and use the existing control persistence and sync path. Leaving and Wardrobe share `Features/Interface-Control-Marker.js` (`PuppetClientInterfaceMarker.create`) for the owned red-button style node and data-attribute tag; it loads in `runtime-2` before the controllers.

## Commands and state

- Commands: `interface-control.set`, `interface-control.clear`, `interface-control.get`.
- Payload: `{ blockLeaving, blockWardrobe, blockPlayerInteraction, blockSelf }`; only real `true` booleans enable a field during lenient normalisation. Strict command validation rejects non-boolean values.
- `clear` resets all four fields to OFF. `get` returns the applied state without changing it.
- The generic Control-State code treats `interface-control` as enabled when at least one of the three main restrictions is true; `blockSelf` alone is stored but is not an active restriction.
- The record is saved by the existing Puppet-Core control persistence path and restored on reload/reconnect. The UI shows the state from the applied record.
- Coordinator `Features/Executors/Interface-Control.js` creates the three controllers, applies state in order and rolls back earlier controllers if a later `apply` throws. `destroy()` removes all hooks and styles.

## Lazy hooks (no polling, observers or timers)

Hooks are installed only while the related restriction is active. All use the existing `PuppetClientCompat.registerHook` owner list and are disposed on disable, clear, untether or executor destroy.

### Block Leaving — `Features/Executors/Interface-Control-Leaving.js`

- `ChatRoomCanLeave` (priority 100): returns `false` while blocked.
- `ChatRoomAttemptLeave` (priority 100): defensive stop for the attempt helper.
- `ChatRoomMenuPerformAction` (priority 100): stops the `Exit` action.
- `ChatRoomTopMenuSync` (priority 0, after `next`): tags the current `#chat-room-menu-Exit` button with `data-pc-interface-blocked="true"` and one owned style node; cached to avoid repeated DOM work.
- Does not hook `ChatRoomLeave`: server-driven exits, kicks, Safeword relocation and BCX forced transitions must still work.

### Block Wardrobe — `Features/Executors/Interface-Control-Wardrobe.js`

- `ChatRoomOpenWardrobeScreen` (priority 100): stops opening the wardrobe screen.
- `CharacterAppearanceWardrobeLoad`, `WardrobeOpenCharacter`, `WardrobeLoad` (priority 100): block alternative wardrobe entry/load paths.
- `WardrobeRun` (priority 100): if the wardrobe is already open, calls `WardrobeExit()` and stops the frame.
- `ChatRoomTopMenuSync` (priority 0, after `next`): tags `#chat-room-menu-Dress` red with one owned style node. `syncButton()` skips DOM queries while its tracked button and style remain attached and tagged.
- Does not hook `Player.CanChangeClothesOn` and does not block unrelated inventory, character or appearance controls.

### Block Player Interaction — `Features/Executors/Interface-Control-Interaction.js`

- `ChatRoomCharacterViewClickCharacter` (priority 100): blocks character clicks when the target is another player, or self too when Also Block Self is ON.
- `ChatRoomFocusCharacter` (priority 100): blocks focus/dialog requests for blocked characters, including map-view character clicks (BC's `ChatRoomMapViewClick` calls this function). `ChatRoomMapViewClick` is not hooked directly because `ChatRoomViews.Map.Click` stores its function reference at startup, so a Mod SDK global hook would never run.
- `ContextualMenu.show` (priority 100): blocks the `"character"` menu for blocked characters; blocked calls also cancel the event.
- `InformationSheetLoadCharacter` and `ChatRoomAppearanceLoadCharacter` (priority 100): block profile and appearance views for blocked characters only.
- Self identity uses BC identity fields (`C === Player`, `IsPlayer()`, `MemberNumber`, `ID === 0`), never sprite order, screen position or display name alone.
- Chat and whisper input remain usable. Whisper targeting through the visible chat UI and normal interface buttons are not blocked.
- Also Block Self is read at call time, so changing it applies immediately without disabling Block Player Interaction.

## Cleanup and compatibility

- When a restriction is disabled, its hooks are disposed. With all restrictions OFF no Interface Control hook, observer, timer or style node remains.
- The red button tags use owned style nodes and data attributes; original BC button styling is never overwritten. Blocking is enforced at action hooks, not only by colour.
- BCX overlaps on `ChatRoomCanLeave` and `ChatRoomCharacterViewClickCharacter`; Interface Control hooks run at priority 100 and call `next` while unblocked, so unblocked behaviour remains compatible.
- Existing Puppet Client controls and visual effects are independent; no shared chokepoint other than Control-State, Puppet-Core `effectiveEnabled`, Activity-Log labels, catalogue metadata and bundle order changed.

## Performance

- Idle (all OFF): 0 installed hooks, 0 observers, 0 timers, 0 polling, 0 network traffic.
- Fully ON: at most 15 hooks (4 Leaving, 6 Wardrobe, 5 Interaction), one style node per visible blocked button and no continuous hidden messages. State changes use the existing control command transport only, so traffic occurs only when a setting changes or on the existing sync/reconnect path.

## Known limitations

- Direct calls to `ChatRoomLeave` or server-driven room changes are not blocked by design; only the normal SUB exit pathways are restricted.
- Map-view character clicks are stopped at `ChatRoomFocusCharacter`, not at `ChatRoomMapViewClick`. The map view can still update its focus highlight or handle thermometer/teleport-pad UI before the blocked focus call; no character dialog or profile opens.
- Also Block Self blocks the SUB's own click, focus, profile and character context-menu pathways, but the SUB's own appearance editor loading (`ChatRoomAppearanceLoadCharacter` for self) stays under Block Wardrobe so the two restrictions remain independent.
- An already-open character dialog/information sheet stays usable until it is closed; new opening pathways are blocked while Block Player Interaction is active.
- In the Appearance screen, the wardrobe entry is blocked by the underlying hooks but only the chat-room Dress button is recoloured red.
- The `ContextualMenu.show` and other Mod SDK hook names were verified in source and mocked tests; live Bondage Club runtime was not tested.
- With Also Block Self ON, self-targeting pathways are blocked too, including `ChatRoomFocusCharacter` self shortcuts such as expression shortcuts.
- Enabling Block Wardrobe while already inside the wardrobe closes it on the next `WardrobeRun`; a preview overlay may need one more call.

## Verification boundary

Node VM/mocked tests in `Tests/InterfaceControl.test.js`, `Tests/InterfaceControlUI.test.js`, `Tests/InterfaceLeaving.test.js`, `Tests/InterfaceWardrobe.test.js`, `Tests/InterfaceInteraction.test.js` and `Tests/InterfacePerformance.test.js` cover model validation, hooks, red-tag style insertion/removal, self identity, Also Block Self, rollback, cleanup, UI state/payloads and build wiring. Build and full test suite pass. Live Bondage Club behaviour (real door/Wardrobe buttons, real click paths, BCX/BC+ coexistence, reconnect and visual review in a browser) is **NOT TESTED**.
