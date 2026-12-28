# Universal Pinned Mini Controls

Task 37 adds one independent compact floating window for every feature in the
Control catalogue. Configure a feature in its full workspace, pin it, and then
use its everyday controls without keeping the main panel open. All 17 catalogue
controls have a mini; Text Overlay owns a second independent `Watermark` window.
No feature is excluded.

## Principles

- One window per pinned feature or sub-feature. Multiple windows can be open at
  once. Pin, unpin and drag completion persist; dragging does not write until it
  ends.
- Windows drag freely. A window can be dragged completely off-screen; positions
  are never clamped, recentered or auto-restored. The main Puppet Client panel
  and its drag bounds are unchanged.
- Existing feature state, settings, control-state records and commands are
  reused. State sync is bidirectional through the existing settings/command
  pathways plus a synchronous `PuppetClientMiniShared` notification bus.
- Event-driven only. The mini runtime adds no network packets, timers, polling,
  `MutationObserver`/`ResizeObserver`, DOM scans or global `document`/`window`
  listeners. Widget and DOM nodes are reused on updates.
- Palette: dark aubergine/purple foundations with vibrant pink/raspberry
  accents, gradients, rounded cards and focus-visible/reduced-motion support.
  No semantic green/orange/red status colours are used in mini windows.
- A sealed, locally blocked or Dom-blocked client hides the mini layer without
  unpinning or resetting windows.

## Modules and load order

`runtime-2` order after `Core/Control-Catalogue.js` and before
`UI/Control-Panel.js`:

1. `Features/Mini-Controls-Shared.js` -> `window.PuppetClientMiniShared`
2. `Features/Mini-Controls-Drag.js` -> `window.PuppetClientMiniDrag`
3. `Features/Mini-Controls-UI.js` -> `window.PuppetClientMiniUI`
4. `Features/Mini-Controls.js` -> `window.PuppetClientMiniControls`
5. `UI/Control-Panel.js`

`Core/Layers.js` adds `MINI_WINDOWS = 2147483330` (above `PANEL`, below
`TEXT_OVERLAY`). `#pc-mini-layer` is added to the shared design-token selector
in `Core/Puppeteer-Core.js`. Mini CSS is scoped under `#pc-mini-layer` in one
owned `<style id="pc-mini-style">` node.

### `PuppetClientMiniShared`

Pure helpers and a synchronous bus. `cleanMiniWindows(value)` accepts valid
control ids and finite `left`/`top` numbers, rounds to integers, clamps each to
±100000 and keeps at most 64 entries (negative/off-screen values stay valid,
prototype keys are dropped). `defaultPosition(index, width, height)` is for new
pins only. `subscribe(controlId, listener)` and `publish(controlId, peerId,
source, state)` deliver cloned events `{ controlId, peerId, source, state }`
where `source` is `workspace` or `mini`; subscriber failures are isolated.

### `PuppetClientMiniDrag`

`attach({ windowEl, handle, left, top, onStart?, onMove?, onCommit, onCancel?,
threshold? })` returns `{ destroy() }`. Listeners live only on the handle
(`pointerdown`, `pointermove`, `pointerup`, `pointercancel`,
`lostpointercapture`); interactive controls inside the handle are ignored.
Dragging uses pointer capture and one `requestAnimationFrame` per frame with
`translate3d`; no coordinates are clamped. Commit rounds the final `left`/`top`,
clears the transform and calls `onCommit`. Cancel restores the starting
position. `destroy()` removes all listeners, frames and capture.

### `PuppetClientMiniUI`

Owns the layer (`<div id="pc-mini-layer">`), one style node and all window DOM.
`createWindow({ id, title, subtitle?, width?, onUnpin, onOpenFull, onFocus })`
creates a `role="region"` section with a dedicated drag handle, an **Open full
controls** button (`pc-mini-open`), an **Unpin** button (`pc-mini-unpin`), a
body and an `aria-live="polite"` status line. Width is clamped to 200–280 px
(default 232). Icons are created with `createElementNS` when available and a
text glyph otherwise; no `innerHTML`, `eval` or `new Function` is used.

`createWidget(descriptor, handlers)` supports `toggle`, `range`, `select`,
`segmented`, `number`, `text` (optional multiline) and `button`. Widgets update
in place; a focused text/number/range input is not overwritten while the user
types. Widget-change handlers compute the next state (descriptor `set` or dot
path key) and call `api.apply`.

### `PuppetClientMiniControls`

Frozen public API: `registerMini(windowId, meta)`, `pin(windowId)`,
`unpin(windowId)`, `isPinned(windowId)`, `subscribe(listener)`,
`bringToFront(windowId)`, `openFullControls(windowId)`,
`setSuppressed(value)`, `handleRuntimeAttach()`, `handleRuntimeDetach()`,
`hasDefinition(windowId)`, `getMiniIds()`.

- `registerMini` accepts `{ title?, description?, mini, bundleId? }` where
  `mini` has `custom(api, host)` or `controls[]`, plus optional `read`,
  `normalise`, `apply` and `width`. Invalid definitions are ignored with a
  warning. `bundleId` defaults to `windowId` and is used for lazy loading and
  Open Full Controls (`text-overlay-watermark` -> `text-overlay`).
- `pin` is idempotent: an existing window is brought to front and focused
  without resetting its position or settings. A new pin uses the saved position
  on attach, otherwise `defaultPosition`, then creates the window. A missing
  definition lazy-loads its control bundle once through
  `PuppetClientRuntime.loadControl`. A load failure creates a compact fallback
  window with the title, an error line, Open Full Controls and Unpin (no retry
  loop).
- `openFullControls` calls `Puppeteer.openFeature("control")` and then
  `ControlPanel.open(bundleId, section?)`. The Watermark window passes
  `"watermark"` so the Text Overlay workspace opens on the Watermark section.
- `setSuppressed` hides the layer while sealed, blocked or Dom-blocked and
  restores it without resetting pins.
- `handleRuntimeAttach` (called from `Puppeteer-Core.setIdentity` and when a
  transport attaches) reads the account store's saved pins and makes them
  authoritative: live windows that differ are closed and the saved set is
  restored; matching sets are idempotently ensured. This restores pins after a
  same-identity reload or transport reconnect.
- `handleRuntimeDetach` destroys all windows, releases the layer/style and
  removes listeners; live pins clear without rewriting storage, so saved pins
  remain for the next login/account.

The mini `api` exposes `controlId`, `peer`, `peerId`, `bonded`, `get`, `set`,
`send`, `apply`, `refresh`, `getState`, `getControlStatus`, `getControlState`,
`clone`, `setStatus`, `publish`, `onResponse`, `onSync` and `onPeerChange`.
`send` records the request id for automatic mutation status (`Applied.`,
pending/queued/timeout and error text); read-only commands ending in `.get` do
not replace the footer with `Applied.`. `setSetting` auto-publishes workspace
changes and custom renderers publish confirmed state through `api.publish` or
the shared bus.

## Persistence

`Core/Storage.js` keeps schema version 3 and adds the additive top-level
`miniWindows` map. Older records without the field load as `{}`; unknown fields
are preserved; newer unsupported schemas still fail closed. `getMiniWindows()`
returns a cleaned clone and `setMiniWindows(value)` writes through the existing
coalesced `queuePreference` path, including `pagehide` flush. Validation matches
`Shared.cleanMiniWindows` (±100000 clamp, max 64, negative positions allowed).
Panel and bubble position cleaning/clamping stay unchanged.

## Feature coverage

| Control / window id | Mini window contents | Command pathway |
|---|---|---|
| `luck` | Luck control toggle and Luck value number input. | `luck.set` via shared state |
| `sedate` | Block removal & escape, Forbid tying others, Block outgoing chat toggles. | `sedate.set` |
| `blindness` | Blur and Blackout toggles with Blur strength and Blackout opacity sliders; an active timer is preserved while a visual remains on, and `timer: null` is sent when both visuals turn off. | `blindness.set` |
| `speech-controls` | Shouting filter, Max words limit, Min words limit and Word length limit toggles over the saved rule configuration. | `speech-controls.set` |
| `distortion` | Enable toggle, Overall intensity slider and Preset select. | `distortion.set` |
| `tunnel-vision` | Enable toggle, Vision style (Tunnel Vision / Focus Blur), Vision mode, Visible radius slider (disabled in dynamic mode). | `tunnel-vision.set` |
| `input-scrambler` | Enable scrambling toggle and Scramble chance slider (0–100%). | `input-scrambler.set` |
| `chat-scrambler` | Enable scrambling toggle, Intensity slider and Style select. | `chat-scrambler.set` |
| `text-pulses` | Text pulses toggle, Single/Burst mode, Interval number and seconds/minutes unit. | `text-pulses.set` |
| `words` | Words allowed number input, Set allowance and Clear counter buttons; draft limit persists. | `words.set`, `words.clear` |
| `type` | Sentence text input, Repeats number, Blackout and Strict mode toggles, Send task and Clear task buttons; draft text/repeats/toggles persist. | `type.set`, `type.clear` |
| `text-overlay` | Custom window: Show messages toggle and Clear messages button with one-shot `textOverlay.get` when no local record exists; setup notice clears when overlays are known. | `textOverlay.set`, `textOverlay.clear`, `textOverlay.get` |
| `text-overlay-watermark` | Separate custom window: Watermark toggle, Opacity slider (1–100%) and Angle slider (−90–90°), with one-shot `textOverlay.watermark.get`; Open Full Controls opens the Text Overlay workspace on the Watermark section. | `textOverlay.watermark.set`, `textOverlay.watermark.get` |
| `orgasm-controller` | Custom window: Orgasm lock toggle, Auto timer toggle and Approval segmented control (None / Ask Puppet / Puppet Asks); one-shot `orgasmController.get`, capability-aware disabled states and busy state while a change is unconfirmed. | `orgasmController.set`, `orgasmController.get` |
| `position-controller` | Custom window: Position lock toggle, Upper body select, Lower body select and All Fours button; one-shot `positionController.get`, capability/availability-aware disabled states and busy state. | `positionController.set`, `positionController.get` |
| `interface-control` | Block Leaving, Block Wardrobe, Block Player Interaction toggles and contextual Also Block Self toggle shown only while Block Player Interaction is on. | `interface-control.set` |
| `perception` | Clothing Changes and Restraint Changes toggles only. Both individual options are independent and may be enabled simultaneously; obsolete Both is absent from the mini and workspace. | `perception.set` |
| `puppet-size` | Discrete adjustment slider (integer indices 0..23 = −150..+80 cm, 24 values, step 10 cm), independent exact **Lock Them at That Height** toggle and **Reset to 0 cm** button. Moving the slider never changes the lock; selecting equips the matching item in Echo's shared **🍔Height Adjustment** section (`额外身高_Luzi`) immediately and never auto-locks; Reset sends explicit `puppetSize.clear` with `{}`, equips `身高0cm` and unlocks (remove-only fallback if assets are unavailable, leaving Echo tools untouched). | `puppetSize.set`, `puppetSize.clear`, `puppetSize.get` |

Coverage notes:

- Text Overlay registers its workspace mini in the control definition and
  registers the independent Watermark mini at module scope so a saved watermark
  pin can lazy-load the Text Overlay bundle and restore.
- Orgasm Controller, Position Controller, Text Overlay and Watermark use custom
  renderers. Their first state read is one-shot per peer; replies update state
  and controls and clear loading/setup text. Presence refreshes reset stale
  transient status before the renderer decides its contextual status.
- Puppet Size's mini keeps the lock completely independent from the slider: slider changes preserve the current lock state (nonzero unlocked and zero locked are valid), the toggle enforces/stops enforcing the current selection without resetting it, selecting applies immediately whether locked or not through the shared `额外身高_Luzi` Height Adjustment item, Reset sends explicit `puppetSize.clear` with `{}` (equipping `身高0cm` and setting `{ adjustmentCm: 0, lockEnabled: false }`; remove-only fallback if assets are unavailable and Echo tools/unknown items are left untouched), and unchanged payloads send nothing. The slider uses integer indices 0..23 and an independent 120 ms trailing debounce.
- Workspaces subscribe to the shared bus for mini-originated confirmed changes
  and publish workspace changes through `setSetting` auto-publish or explicit
  `publishControlChange`; cleanup unsubscribes. Words and Type persist drafts
  in their existing local settings keys.

## Compatibility and performance

- Manifest v2, lazy per-control bundles, SHA-256 verification, 21 bundles,
  loader 0.23.0, `minLoaderVersion` 0.22.0 and runtime contract/protocol
  versions are unchanged. The Task 37 app version was 0.29.0; Task 38 moved the app to 0.30.0 (build `35c468a777d44233`) with the same 19-bundle layout; Task 42 added Perception and moved the app to 0.31.0 (build `085bc0c1602b567f`) with 20 bundles; Task 43/44/47 kept 0.31.0; Task 45 added Active and Task 48/50 kept 0.32.0/0.33.0; Task 51 introduced Puppet Size in 0.34.0 (build `49e4829264c18c78`, 21 bundles with `control-puppet-size` 30,310 bytes, runtime-2 637,062, required startup 889,610, total 1,371,101; 892 tests/93 files). Task 53 reworked Puppet Size for Echo integration in **0.35.0** (historical). Task 54 replaced the Echo-only implementation with Puppet Client custom height assets in 0.36.0 (historical). Task 55 (historical) repairs Change Clothes registration, immediate selection application, proportional effective height, the discrete 0..23 slider, independent Lock enforcement and explicit `puppetSize.clear` Reset in **0.37.0** (build `bac66434eaeecf02`, 21 bundles, `control-puppet-size` 28,995 bytes, runtime-2 656,895, required startup 909,519, total 1,389,695; 890 tests/93 files); the Puppet Size mini has the independent lock rule above and adds no mini-runtime timer, observer, poll or network call (only its own slider trailing timer exists while editing and is cleared on change/unmount). Task 56 (`0.38.0`) rebuilt it around a separate `PuppetClient_Height` group (historical); Task 57 (`0.39.0`) integrated Puppet Size into Echo's shared `额外身高_Luzi` Height Adjustment section (historical); **Task 58 (current)** extends that unified Echo height lookup for all 24 names in **0.40.0** (build `d5c404c28b708378`, 21 bundles, `control-puppet-size` 26,323 bytes, runtime-2 661,886, required startup 914,510, total 1,392,014; 877 tests/93 files, 19 focused Puppet Size tests).
- No runtime dependencies were added. Existing feature commands, payload
  validation, Puppet executors, control records, layers and UI identity stay
  intact.
- Mini runtime modules use no timers, observers, polling, DOM scans or network
  calls of their own; drag frames are limited to an active drag, and the shared
  runtime only notifies on real events.
- Build 0.29.0 (`61bc82706440ce3e`): runtime-2 is 529,204 bytes (up 64,425 from
  464,779 at 0.28.0); total JS is 1,208,680 bytes (up 103,159); startup required
  bundles are 775,723 bytes; control bundles remain lazy and grew only with
  their mini definitions/hooks.

## Verification and limits

Automated coverage in Node VM/mocks:

- `Tests/MiniControlsStorage.test.js` — cleaning, negative/off-screen clamp,
  schema migration, storage get/set, coalesced persistence.
- `Tests/MiniControlsUI.test.js` — window/widget DOM, ARIA, update reuse,
  style/layer lifecycle, no unsafe HTML.
- `Tests/MiniControlsManager.test.js` — registry, pin/unpin/bring-to-front,
  lazy load/fallback, persistence, suppression, attach/detach, status,
  metadata-aware peer refresh, canonical apply and rejected-response refresh.
- `Tests/MiniControlsIntegration.test.js` — real Control Panel pin button and
  workspace sync, real Luck/Interface/Blindness/Words/Type/Text Overlay/
  Watermark/Orgasm/Position flows, and custom one-shot `.get` handling.
- `Tests/MiniControlsFeatures.test.js` — catalogue/bundle mapping, valid mini
  definitions for all 17 controls and Watermark, guarded globals, real command
  pathways, no timers/observers/DOM scans/network in mini runtime.
- `Tests/MiniControlsCoreIntegration.test.js` — real `Puppeteer-Core` attach,
  off-screen restoration, sealed/blocked/Dom-blocked suppression, token scope,
  `openFeature`, Open Full Controls Watermark section, transport detach and
  same-identity reconnect restore, stop cleanup.

Live Bondage Club, real browser layout/visual review, real userscript manager
installation, BCX and BC+ coexistence and live two-account commands are **NOT
TESTED**. `Documentation/LIVE-VERIFICATION.md` lists the required manual checks.
