# Interface Control (Task 36; reliability and visuals in Task 38; final exact #FFADF2 colour update in Task 41, app 0.30.0)

Interface Control is a lazy Puppet Client control (`interface-control`) that limits selected Bondage Club interface actions on the SUB side. It has three independent restrictions and one contextual sub-setting:

| Control | Payload field | Default | Effect on the SUB |
|---|---|---|---|
| Block Leaving | `blockLeaving` | OFF | Prevents the normal room exit/door action and marks `#chat-room-menu-Exit` with the shared exact opaque `#FFADF2` blocked pink while active. |
| Block Wardrobe | `blockWardrobe` | OFF | Prevents opening or using the wardrobe and Change Clothes pathways and marks `#chat-room-menu-Dress` with the same shared blocked pink while active. |
| Block Player Interaction | `blockPlayerInteraction` | OFF | Prevents selecting or opening interaction menus for other players. |
| Also Block Self | `blockSelf` | OFF | Shown only when Block Player Interaction is ON. When ON, player-interaction pathways are also blocked for the SUB's own character. |

The workspace appears in the Control tab catalogue as **Interface Control** and opens as its own lazy bundle (`control-interface-control`). Each card has its own toggle and status; Also Block Self is disclosed inside the Block Player Interaction card only when that card is ON. Changes apply immediately and use the existing control persistence and sync path. Leaving and Wardrobe share `Features/Interface-Control-Marker.js` (`PuppetClientInterfaceMarker.create`) for the owned scoped style node and data-attribute tag; it loads in `runtime-2` before the controllers. The marker uses static 999px inset box-shadow layers, a 1px inset ring and a soft outer glow scoped to `#buttonId[data-pc-interface-blocked="true"]`. Both Leaving (`#chat-room-menu-Exit`) and Wardrobe/Change Clothes (`#chat-room-menu-Dress`) use the same opaque `#FFADF2` fill and ring; the existing 10px (14px on hover) outer glow uses the same pink RGB `255, 173, 242` at its existing alpha (`0.37` base, `0.44` hover). The opaque fill makes the blocked surface display exact `#FFADF2` instead of a faded blend and visually covers the original BC background gradient, while the button's classes, inline styles, shape, dimensions, border, icon and text stay intact. It never overrides the `background`/`background-image` properties, never uses `filter`, does not invert icons, adds no animations or transitions, and keeps the existing slightly stronger hover glow. Legacy `styleText` callers remain supported as a fallback. Body Control is historical (now Position Controller / Position Lock) and has no blocked-button indicator; only the existing Leaving and Wardrobe/Change Clothes buttons carry the shared marker.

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

- `ChatRoomCanLeave` (priority 100): returns `false` while blocked. BC's `ChatRoomProcessSlowLeave` inside `ChatRoomRun` also checks this function, so a pending slow leave is cancelled. BCX's priority-6 `ChatRoomCanLeave` hook chains cleanly: while unblocked this hook calls `next`, and while blocked it returns `false` before BCX's override runs.
- `ChatRoomAttemptLeave` (priority 100): stops the direct attempt helper, including the Shift+Escape keybinding path.
- `ChatRoomMenuPerformAction` (priority 100): stops the `Exit` action from the room menu.
- `ChatRoomTopMenuSync` (priority 0, after `next`): marks the current `#chat-room-menu-Exit` button with `data-pc-interface-blocked="true"` and one owned style node; the marker is cached and re-applied after every menu rebuild without repeated DOM queries while attached.
- Does not hook `ChatRoomLeave`: server-driven exits, kicks, Safeword relocation and BCX forced transitions must still work.

### Block Wardrobe — `Features/Executors/Interface-Control-Wardrobe.js`

- `Player.CanChangeClothesOn` (priority 100): returns `false` for the SUB only, so native Change Clothes checks and BCX-style guards see the restriction.
- `ChatRoomMenuPerformAction` (priority 100): stops the `Dress` (Change Clothes) room-menu action.
- `ChatRoomOpenWardrobeScreen` (priority 100): stops opening the wardrobe screen.
- `ChatRoomAppearanceLoadCharacter` and `CharacterAppearanceLoadCharacter` (priority 100, self only): block loading the SUB's appearance editor.
- `CharacterAppearanceWardrobeLoad`, `WardrobeOpenCharacter`, `WardrobeLoad` (priority 100): block alternative wardrobe entry/load paths; `WardrobeOpenCharacter` and `WardrobeLoad` return a resolved promise to async callers.
- `WardrobeRun` (priority 100): if the wardrobe is already open, calls `WardrobeExit()` (up to three bounded times while still in Wardrobe so a preview overlay is dismissed first), then closes a self `Appearance` editor if `Wardrobe.returnScreen` is `Appearance`, and stops the frame.
- `CharacterAppearanceReady` (priority 100, self only): cancels an already-open editor commit and calls `CharacterAppearanceExit` for the SUB; enabling the restriction also closes an already-open self Appearance editor through `CharacterAppearanceExit`.
- `ChatRoomTopMenuSync` (priority 0, after `next`): marks `#chat-room-menu-Dress` through the shared marker. `syncButton()` skips DOM queries while its tracked button and style remain attached and tagged.
- Other players' characters, appearances and unrelated inventory, character or appearance controls are not hooked.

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
- The blocked button markers use owned style nodes, scoped selectors and data attributes; original BC button classes, inline styles, background properties and icons are never overwritten, though the opaque `#FFADF2` inset fill visually covers the original background while the shape, icon and text remain visible. Blocking is enforced at real action hooks, not only by colour.
- BCX overlaps on `ChatRoomCanLeave`, `ChatRoomCharacterViewClickCharacter` and wardrobe/Change Clothes routes such as `Player.CanChangeClothesOn`; Interface Control hooks run at priority 100 and call `next` while unblocked, so unblocked BCX and BC behaviour chains normally. BC/BCX source was inspected read-only for hook names and paths; no code was copied.
- Existing Puppet Client controls and visual effects are independent; no shared chokepoint other than Control-State, Puppet-Core `effectiveEnabled`, Activity-Log labels, catalogue metadata and bundle order changed.

## Performance

- Idle (all OFF): 0 installed hooks, 0 observers, 0 timers, 0 polling, 0 network traffic, 0 style nodes.
- Fully ON: at most 20 hooks (4 Leaving, 11 Wardrobe, 5 Interaction), one style node per visible blocked button and no continuous hidden messages. The shared marker adds no observers, timers, animations, transitions, filters, background-property overrides, gradient generation or network traffic; its exact pink fill is static CSS generated once per active variant. State changes use the existing control command transport only, so traffic occurs only when a setting changes or on the existing sync/reconnect path.

## Known limitations

- Direct calls to `ChatRoomLeave` or server-driven room changes are not blocked by design; only the normal SUB exit pathways are restricted.
- Map-view character clicks are stopped at `ChatRoomFocusCharacter`, not at `ChatRoomMapViewClick`. The map view can still update its focus highlight or handle thermometer/teleport-pad UI before the blocked focus call; no character dialog or profile opens.
- Also Block Self blocks the SUB's own click, focus, profile and character context-menu pathways, but the SUB's own appearance editor loading (`ChatRoomAppearanceLoadCharacter` for self) stays under Block Wardrobe so the two restrictions remain independent.
- An already-open character dialog/information sheet stays usable until it is closed; new opening pathways are blocked while Block Player Interaction is active.
- In the Appearance screen, the wardrobe entry and commit are blocked by the underlying hooks; only the chat-room Dress button gets the shared blocked marker.
- The `ContextualMenu.show` and other Mod SDK hook names were verified in source and mocked tests; live Bondage Club runtime was not tested.
- With Also Block Self ON, self-targeting pathways are blocked too, including `ChatRoomFocusCharacter` self shortcuts such as expression shortcuts.
- Enabling Block Wardrobe while already inside the wardrobe dismisses an open preview overlay and then leaves the wardrobe screen within the same hook/enable pass (bounded `WardrobeExit` calls); when `Wardrobe.returnScreen` is `Appearance`, the self Appearance editor is closed immediately with `CharacterAppearanceExit`. If another pathway re-enters the blocked wardrobe, `WardrobeRun` repeats the cleanup.
- Forced/server-driven exits through `ChatRoomLeave` and other players' appearance/wardrobe actions are not blocked by design.

## Verification boundary

Node VM/mocked tests in `Tests/InterfaceControl.test.js`, `Tests/InterfaceControlUI.test.js`, `Tests/InterfaceLeaving.test.js`, `Tests/InterfaceWardrobe.test.js`, `Tests/InterfaceInteraction.test.js`, `Tests/InterfacePerformance.test.js`, `Tests/LeavingBlockingReliability.test.js`, `Tests/BlockingReliabilityQA.test.js`, `Tests/BlockedIndicatorVisuals.test.js` and `Tests/BlockedIndicatorVisualQA.test.js` cover model validation, 20-hook lifecycle, real BC/BCX-style hook chains, slow-leave cancellation, self-only wardrobe/appearance blocking, shared blocked marker CSS/lifecycle, self identity, Also Block Self, rollback, cleanup, UI state/payloads and build wiring. Build and full test suite pass. Live Bondage Club behaviour (real door/Wardrobe buttons, real click paths, BCX/BC+ coexistence, reconnect and visual review in a browser) is **NOT TESTED**.

## Task 39 — blocked-button raspberry/magenta colour refinement

- Colour-only refinement in `Features/Interface-Control-Marker.js` `VARIANTS` (leaving and wardrobe): deeper, richer, more saturated raspberry-magenta glass/glow tints, deeper aubergine-purple shade layers, and rich raspberry-pink 1px edge rings with deeper hover highlights. No blocking logic, hooks, action interception, selectors, shadow layers, dimensions, UI copy, layout, JavaScript, dependencies or unrelated colours changed. App version stays 0.30.0; loader 0.23.0 and `minLoaderVersion` 0.22.0 are unchanged; build `ab401e9641b93a9f`, 19 bundles (runtime-2 533,147 bytes, -4 vs Task 38).
- The palette uses only translucent `rgba()` values and remains well below solid coverage: combined glass+shade alpha is about 0.31 (leaving) / 0.34 (wardrobe) at rest and 0.40 / 0.42 on hover. Glass HSV saturation rises to ~0.95 with lightness ~0.42-0.44 (was ~0.60-0.64); edge rings are saturated raspberry-pink (~0.56-0.58 lightness, HSV saturation ~0.77-0.79) instead of pale pink (~0.80-0.83 lightness, HSV saturation ~0.33-0.36); purple shades sit at hue ~273-281° with deeper lightness ~0.40-0.44. Original BC gradients, textures, icons and text remain intact through the same four-shadow stack.
- Verification: `node --check Features/Interface-Control-Marker.js`; focused tests 53 pass / 0 fail across marker/controller/performance suites; full `npm test` = 712 pass / 0 fail across 75 files; `npm run build:bundles` produces build `ab401e9641b93a9f`. Regression assertions in `Tests/BlockedIndicatorVisuals.test.js` now enforce the deeper, richer non-pale bounds (glass/glow HSV saturation >= .85 and lightness <= .50; edge rings HSV saturation >= .65 and lightness <= .68; purple shades lightness <= .46). A synthetic headless-Chrome preview rendered the actual old and new marker rules on simulated dark BC-style gradient Exit/Dress buttons (base and simulated hover): the new palette is visibly deeper and more magenta/raspberry with a rich edge ring and softer deeper glow, while the original gradient and white icon/text remain readable and unchanged; this is not a live game screenshot. Live Bondage Club/browser visual review, real hover/focus states, BCX/BC+ coexistence and real button artwork remain **NOT TESTED**.

## Task 40 — exact blocked-button pink #FF83E6

- Colour-only correction in `Features/Interface-Control-Marker.js`: `BLOCKED_PINK` is the literal `#FF83E6`; both `leaving` and `wardrobe` reference the same frozen `BLOCKED_PALETTE`. The two 999px inset fill layers and the 1px inset ring use opaque `#FF83E6` in base and hover rules. The existing outer glow keeps its 10px/14px blur and alpha (`rgba(255, 131, 230, 0.37)` base, `rgba(255, 131, 230, 0.44)` hover) using the exact same pink RGB. No blocking logic, hooks, action interception, selectors, shadow layer count/blur, dimensions, positioning, UI copy, layout, JavaScript, dependencies, animations, transitions, filters, other colours or version changed. App 0.30.0 version unchanged; loader 0.23.0 and `minLoaderVersion` 0.22.0 unchanged; build `abcd838d3756d0a1`, 19 bundles (runtime-2 532,723 bytes, -424 vs Task 39).
- Coverage: only the two existing shared-marker buttons carry blocked-button visuals — Leaving (`#chat-room-menu-Exit`) and Wardrobe/Change Clothes (`#chat-room-menu-Dress`), with identical pink. The historical Body Control feature is now Position Controller / Position Lock and has no blocked-button indicator; Block Player Interaction, Sedate and other controls are unchanged.
- Existing four-layer shadow structure, hover rule, lazy style/tag lifecycle, cached fast-path sync, full release and legacy `styleText` fallback are preserved. The opaque fill hides the original BC button background gradient visually (required so the surface displays exact `#FF83E6` rather than a faded composite); shape, border, icon, text and dimensions are untouched and no background CSS property is overridden.
- Verification: `node --check Features/Interface-Control-Marker.js` and `Features/Executors/Interface-Control-Leaving.js`; focused marker/controller/performance suites 53 pass / 0 fail; full `npm test` = 712 pass / 0 fail across 75 files; `npm run build:bundles` produces build `abcd838d3756d0a1`. `Tests/BlockedIndicatorVisuals.test.js`, `Tests/BlockedIndicatorVisualQA.test.js` and `Tests/PerformanceQA.test.js` now assert exact whole-CSS equality for both variants (opaque `#FF83E6` fill/ring, same-RGB existing glow alpha 0.37/0.44, no other hex or rgba palette), opaque fill, and unchanged scoped structure/lifecycle. A synthetic headless-Chrome preview rendered the actual marker CSS on simulated dark BC-style gradient Exit/Dress buttons (base and simulated hover): the blocked surface showed exact `#FF83E6` with the original shape/icon/text intact; this is not a live game screenshot. Live Bondage Club/browser visual review, real hover/focus states, real BC button artwork, BCX/BC+ coexistence and real frame cost remain **NOT TESTED**.

## Task 41 — final blocked-button pink #FFADF2

- Strict colour-only update in `Features/Interface-Control-Marker.js`: `BLOCKED_PINK` is the literal `#FFADF2` and `BLOCKED_PINK_RGB` is `255, 173, 242`; both `leaving` and `wardrobe` reference the same frozen `BLOCKED_PALETTE`. The two 999px inset fill layers and the 1px inset ring use opaque `#FFADF2` in base and hover rules, so the visible button surface displays exact selected Option 4 pink `#FFADF2`. The existing outer glow keeps its 10px/14px blur and alpha (`rgba(255, 173, 242, 0.37)` base, `rgba(255, 173, 242, 0.44)` hover) using the exact same pink RGB. No blocking logic, hooks, action interception, selectors, shadow layer count/blur, dimensions, positioning, UI copy, layout, JavaScript, dependencies, animations, transitions, filters, other colours or version changed. App 0.30.0 version unchanged; loader 0.23.0 and `minLoaderVersion` 0.22.0 unchanged; build `53e29fffffc610ac`, 19 bundles (runtime-2 532,723 bytes, same size as Task 40).
- Coverage: only the two existing shared-marker buttons carry blocked-button visuals — Leaving (`#chat-room-menu-Exit`) and Wardrobe/Change Clothes (`#chat-room-menu-Dress`), with identical pink. The historical Body Control feature is now Position Controller / Position Lock and has no blocked-button indicator; Block Player Interaction, Sedate, Safeword-block and other controls are unchanged.
- Existing four-layer shadow structure, hover rule, lazy style/tag lifecycle, cached fast-path sync, full release and legacy `styleText` fallback are preserved. The opaque fill hides the original BC button background gradient visually (required so the surface displays exact `#FFADF2` rather than a faded composite); shape, border, icon, text and dimensions are untouched and no background CSS property is overridden.
- Verification: `node --check Features/Interface-Control-Marker.js` and `Features/Executors/Interface-Control-Leaving.js`; focused marker/controller/performance suites 53 pass / 0 fail; full `npm test` = 712 pass / 0 fail across 75 files; `npm run build:bundles` produces build `53e29fffffc610ac`. `Tests/BlockedIndicatorVisuals.test.js`, `Tests/BlockedIndicatorVisualQA.test.js` and `Tests/PerformanceQA.test.js` now assert exact whole-CSS equality for both variants (opaque `#FFADF2` fill/ring, same-RGB existing glow alpha 0.37/0.44, no other hex or rgba palette), opaque fill, and unchanged scoped structure/lifecycle. A synthetic headless-Chrome preview rendered the actual marker CSS on simulated dark BC-style gradient Exit/Dress buttons (base and simulated hover): the blocked surface showed exact `#FFADF2` (`rgb(255, 173, 242)`) with the original shape/icon/text intact; this is not a live game screenshot. Live Bondage Club/browser visual review, real hover/focus states, real BC button artwork, icon/text contrast on the lighter selected pink, BCX/BC+ coexistence and real frame cost remain **NOT TESTED**.
